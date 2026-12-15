// Smart bot engine — uses Chrome DevTools Protocol like like.mjs,
// but drives 50 personas with batching, decoy engagement, and passive browsing.
// This exists so we can study the behavior and build a detector that catches it.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { buildPersonas } from "./personas.mjs";
import { buildBatches, humanDelay, batchGap } from "./scheduler.mjs";
import { buildSessionPlan, buildDecoyPlan, shouldBrowseExplore, explorePlan } from "./decoy.mjs";

const BASE = process.env.BASE_URL ?? "https://www.instagram.com";
const DIR = process.env.DATA_DIR ?? import.meta.dirname;
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

// Each persona gets its own Chrome profile so cookies/sessions are isolated
function profileDir(personaId) {
  return join(DIR, "profiles", personaId);
}

function logDir() {
  const d = join(DIR, "logs");
  mkdirSync(d, { recursive: true });
  return d;
}

// ─── Activity Log ───────────────────────────────────────────────
// Everything gets logged so we can analyze patterns later for the detector.
const activityLog = [];

function logActivity(persona, action) {
  const entry = {
    timestamp: new Date().toISOString(),
    persona: persona.id,
    ...action,
  };
  activityLog.push(entry);

  // Append to file in real time
  const file = join(logDir(), "activity.jsonl");
  writeFileSync(file, JSON.stringify(entry) + "\n", { flag: "a" });
}

function saveFullLog() {
  writeFileSync(join(logDir(), "activity-full.json"), JSON.stringify(activityLog, null, 2));
}

// ─── Chrome DevTools Protocol ───────────────────────────────────
// Same approach as like.mjs but wrapped for multi-persona use.

async function launchChrome(personaId) {
  const profile = profileDir(personaId);
  mkdirSync(profile, { recursive: true });

  const portFile = join(profile, "DevToolsActivePort");
  if (existsSync(portFile)) {
    try { readFileSync(portFile, "utf8"); } catch { /* stale */ }
  }
  // Clean stale port file
  try { writeFileSync(portFile, ""); } catch { /* ok */ }
  const { rmSync } = await import("node:fs");
  rmSync(portFile, { force: true });

  const args = [
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-port=0",
    "about:blank",
  ];

  if (process.env.HEADLESS) args.push("--headless=new");

  const proc = spawn(CHROME, args, { stdio: "ignore" });

  // Wait for DevTools port
  const port = await waitFor(
    () => existsSync(portFile) && readFileSync(portFile, "utf8").split("\n")[0].trim(),
    "Chrome DevTools port",
    15000,
  );

  // Connect to the first page tab
  const page = await waitFor(async () => {
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    return tabs.find((t) => t.type === "page");
  }, "Chrome tab", 10000);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, err) => { ws.onopen = ok; ws.onerror = err; });

  let nextId = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  };

  const send = (method, params = {}) => new Promise((ok, err) => {
    const id = ++nextId;
    pending.set(id, { resolve: ok, reject: err });
    ws.send(JSON.stringify({ id, method, params }));
  });

  return { proc, ws, send, nextId: () => ++nextId };
}

async function evaluate(send, expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}

async function navigate(send, path) {
  const url = path.startsWith("http") ? path : BASE + path;
  const r = await send("Page.navigate", { url });
  if (r.errorText) throw new Error(`Nav failed: ${r.errorText}`);
  await sleep(1500 + Math.random() * 1500); // variable load wait
}

async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch { /* still loading */ }
    await sleep(300);
  }
  throw new Error(`Timed out: ${what}`);
}

async function closeBrowser(ws, proc, send, nextId) {
  try {
    ws.send(JSON.stringify({ id: nextId(), method: "Browser.close" }));
    await sleep(1000);
    ws.close();
  } catch {
    proc.kill();
  }
}

// ─── Instagram Actions ──────────────────────────────────────────

const heartXP = (label) =>
  `[...document.querySelectorAll('svg[aria-label="${label}"]')].find(s => s.getBoundingClientRect().height >= 20)`;

async function checkLogin(send) {
  const path = await evaluate(send, "location.pathname");
  if (/\/(accounts\/login|challenge|checkpoint)/.test(path)) {
    throw new Error("Not logged in — run: node smart-bot.mjs login <persona_id>");
  }
}

async function getPostLinks(send, tag, count = 6) {
  await navigate(send, `/explore/tags/${tag}/`);
  await checkLogin(send);

  // Scroll to load more posts
  for (let i = 0; i < 3; i++) {
    await evaluate(send, "window.scrollTo(0, document.body.scrollHeight)");
    await sleep(800 + Math.random() * 1200);
  }

  const hrefs = await evaluate(send,
    `[...document.querySelectorAll('a[href]')]
       .map(a => new URL(a.href).pathname)
       .filter(p => /^\\/(?:[^/]+\\/)?(?:p|reel)\\//.test(p))`,
  );

  const ids = [...new Set(hrefs.map((h) => h.match(/(?:p|reel)\/([^/]+)/)?.[1]).filter(Boolean))];
  return ids.slice(0, count);
}

async function likePost(send, postId) {
  await navigate(send, `/p/${postId}/`);
  await checkLogin(send);

  const state = await waitFor(async () => {
    return evaluate(send,
      `${heartXP("Unlike")} ? "liked" : ${heartXP("Like")} ? "unliked" : ""`);
  }, "like button", 10000);

  if (state === "liked") return "already_liked";

  await evaluate(send,
    `(() => { const s = ${heartXP("Like")}; (s.closest('[role="button"],button') ?? s.parentElement).click(); })()`,
  );

  await waitFor(async () => (await evaluate(send,
    `${heartXP("Unlike")} ? "liked" : ""`)) === "liked", "like to register", 8000);

  return "liked";
}

// ─── Session Runner ─────────────────────────────────────────────
// Run a single persona's session: a mix of real and decoy engagement.

async function runPersonaSession(persona, targetTag, dryRun = false) {
  console.log(`\n[${ persona.id }] Starting session — target: #${targetTag}`);

  const plan = buildDecoyPlan(persona, targetTag);
  const explore = shouldBrowseExplore() ? explorePlan() : null;

  if (dryRun) {
    console.log(`[${ persona.id }] Plan (dry run):`);
    plan.forEach((a, i) => console.log(`  ${i + 1}. ${a.type} — #${a.tag}`));
    if (explore) console.log(`  + Explore detour: scroll ${explore.scrollDepth}x, like up to ${explore.maxLikes}`);
    logActivity(persona, { action: "dry_run", plan: plan.map((a) => `${a.type}:#${a.tag}`) });
    return;
  }

  let browser;
  try {
    browser = await launchChrome(persona.id);
    const { send } = browser;

    for (const step of plan) {
      const delay = humanDelay(2000);
      console.log(`[${ persona.id }] ${step.type} — #${step.tag} (waiting ${(delay / 1000).toFixed(1)}s)`);
      await sleep(delay);

      try {
        const posts = await getPostLinks(send, step.tag, 3);
        if (posts.length === 0) {
          console.log(`[${ persona.id }] No posts found for #${step.tag}, skipping`);
          continue;
        }

        const pick = posts[Math.floor(Math.random() * posts.length)];
        const result = await likePost(send, pick);

        logActivity(persona, {
          action: "like",
          type: step.type,
          tag: step.tag,
          postId: pick,
          result,
        });

        console.log(`[${ persona.id }] ${result}: ${pick} (${step.type})`);
      } catch (err) {
        console.error(`[${ persona.id }] Error on #${step.tag}: ${err.message}`);
        logActivity(persona, { action: "error", tag: step.tag, error: err.message });
      }
    }

    // Optional explore detour
    if (explore) {
      console.log(`[${ persona.id }] Explore detour...`);
      try {
        await navigate(send, "/explore/");
        for (let i = 0; i < explore.scrollDepth; i++) {
          await evaluate(send, "window.scrollTo(0, document.body.scrollHeight)");
          await sleep(humanDelay(1500));
        }
        logActivity(persona, { action: "explore", scrolls: explore.scrollDepth });
      } catch (err) {
        console.error(`[${ persona.id }] Explore error: ${err.message}`);
      }
    }
  } finally {
    if (browser) {
      await closeBrowser(browser.ws, browser.proc, browser.send, browser.nextId);
    }
  }

  console.log(`[${ persona.id }] Session complete.`);
}

export {
  buildPersonas,
  runPersonaSession,
  activityLog,
  saveFullLog,
  launchChrome,
  navigate,
  evaluate,
  closeBrowser,
  buildBatches,
};
