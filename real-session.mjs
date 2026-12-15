// Real Instagram session runner — one throwaway account, one target post.
// Headed Chrome so you can watch. Buries the target like in organic noise.
//
//   node real-session.mjs login            — open Chrome, log in by hand
//   node real-session.mjs <post-url>       — run a session that likes the target
//   Started from the dashboard via POST /api/real-session

import { spawn, execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const BASE = "https://www.instagram.com";
const DIR = import.meta.dirname;
const PROFILE = join(DIR, "chrome-profile");
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";

mkdirSync(PROFILE, { recursive: true });

// --- CDP plumbing (reused from like.mjs) ---

let ws, nextId = 0, eventListeners = [];
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

async function waitFor(fn, what, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch {}
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function evaluate(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}

async function navigate(url) {
  const r = await send("Page.navigate", { url });
  if (r.errorText) throw new Error(`Could not open ${url}: ${r.errorText}`);
  await sleep(2000 + Math.random() * 1500);
}

async function checkLogin() {
  const path = await evaluate("location.pathname");
  if (/\/(accounts\/login|challenge|checkpoint)/.test(path)) {
    throw new Error("Not logged in. Run: node real-session.mjs login");
  }
}

function humanDelay(min = 1500, max = 4000) {
  return sleep(min + Math.random() * (max - min));
}

// --- Session actions ---

const heart = (label) =>
  `[...document.querySelectorAll('svg[aria-label="${label}"]')].find(s => s.getBoundingClientRect().height >= 20)`;
const postState = () => evaluate(`${heart("Unlike")} ? "liked" : ${heart("Like")} ? "unliked" : ""`);

async function likeCurrentPost() {
  const state = await waitFor(postState, "like button", 10000);
  if (state === "liked") return { action: "already_liked" };
  await evaluate(`(() => { const s = ${heart("Like")}; (s.closest('[role="button"],button') ?? s.parentElement).click(); })()`);
  await waitFor(async () => (await postState()) === "liked", "like to register");
  await sleep(1500);
  return { action: "liked" };
}

async function scrollExplore(log) {
  await navigate(BASE + "/explore/");
  await checkLogin();
  log("scroll", "Browsing Explore page");
  const scrolls = 2 + Math.floor(Math.random() * 4);
  for (let i = 0; i < scrolls; i++) {
    await evaluate("window.scrollBy(0, window.innerHeight * 0.7)");
    await humanDelay(1000, 3000);
  }
}

async function watchReels(log) {
  await navigate(BASE + "/reels/");
  await checkLogin();
  const count = 1 + Math.floor(Math.random() * 3);
  for (let i = 0; i < count; i++) {
    log("reel", `Watching reel ${i + 1}/${count}`);
    await humanDelay(3000, 8000);
    await evaluate("window.scrollBy(0, window.innerHeight)");
    await sleep(500);
  }
}

async function browseProfile(log) {
  await navigate(BASE + "/explore/");
  await checkLogin();
  await sleep(1500);
  // Click a random post from explore
  const clicked = await evaluate(`(() => {
    const links = [...document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]')];
    if (!links.length) return false;
    const pick = links[Math.floor(Math.random() * links.length)];
    pick.click();
    return true;
  })()`);
  if (!clicked) { log("browse", "No posts found on Explore"); return; }
  await sleep(2000);
  // Navigate to the poster's profile
  const profileLink = await evaluate(`(() => {
    const a = document.querySelector('header a[href^="/"], a[role="link"][href^="/"]');
    return a ? a.getAttribute("href") : null;
  })()`);
  if (profileLink && profileLink.length > 1) {
    await navigate(BASE + profileLink);
    log("browse", `Browsing profile ${profileLink}`);
    await humanDelay(2000, 5000);
    await evaluate("window.scrollBy(0, 400)");
    await humanDelay(1000, 2000);
  }
}

async function likeRandomFromExplore(log) {
  await navigate(BASE + "/explore/");
  await checkLogin();
  await sleep(1500);
  const clicked = await evaluate(`(() => {
    const links = [...document.querySelectorAll('a[href*="/p/"]')];
    if (!links.length) return false;
    const pick = links[Math.floor(Math.random() * Math.min(links.length, 12))];
    pick.click();
    return true;
  })()`);
  if (!clicked) { log("decoy", "No posts to like on Explore"); return; }
  await sleep(2500);
  try {
    await likeCurrentPost();
    log("decoy", "Liked a random post from Explore");
  } catch {
    log("decoy", "Could not like random post");
  }
  await humanDelay(1500, 3000);
}

// --- Session builder ---

export async function runRealSession(targetUrl, onEvent) {
  const log = (type, detail) => {
    const entry = { time: new Date().toISOString(), type, detail };
    if (onEvent) onEvent(entry);
    console.log(`[${type.toUpperCase()}] ${detail}`);
  };

  // Extract post shortcode from URL
  const match = targetUrl.match(/\/(p|reel)\/([A-Za-z0-9_-]+)/);
  if (!match) throw new Error("Invalid Instagram post URL");
  const postPath = `/${match[1]}/${match[2]}/`;

  // Build a session plan — randomized order with target buried in the middle
  const actions = [];

  // Phase 1: Pre-engagement warmup (look organic)
  actions.push(() => scrollExplore(log));
  if (Math.random() > 0.4) actions.push(() => watchReels(log));
  if (Math.random() > 0.5) actions.push(() => browseProfile(log));
  if (Math.random() > 0.3) actions.push(() => likeRandomFromExplore(log));

  // Phase 2: The target — slipped in after some organic activity
  actions.push(async () => {
    await navigate(BASE + postPath);
    await checkLogin();
    log("target", `Opening target post ${postPath}`);
    await humanDelay(2000, 4000);
    const result = await likeCurrentPost();
    log("target", result.action === "liked" ? "TARGET LIKED" : "Target was already liked");
  });

  // Phase 3: Post-engagement cooldown (don't bounce right after)
  if (Math.random() > 0.3) actions.push(() => likeRandomFromExplore(log));
  if (Math.random() > 0.5) actions.push(() => watchReels(log));
  actions.push(() => scrollExplore(log));

  // Execute
  for (const action of actions) {
    await action();
    await humanDelay(1000, 2500);
  }

  log("done", `Session complete. ${actions.length} actions performed.`);
}

// --- Chrome launcher ---

function killProfileChrome() {
  // Find Chrome processes using our specific profile via WMIC
  try {
    const out = execSync('wmic process where "name=\'chrome.exe\'" get ProcessId,CommandLine /FORMAT:CSV', { encoding: "utf8" });
    const profileNorm = PROFILE.replace(/\\/g, "/").toLowerCase();
    for (const line of out.split("\n")) {
      if (line.toLowerCase().replace(/\\/g, "/").includes(profileNorm)) {
        const pid = line.trim().split(",").pop();
        if (pid && /^\d+$/.test(pid)) {
          try { execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" }); } catch {}
        }
      }
    }
  } catch {
    // WMIC not available — just remove lock files and hope for the best
  }
}

export async function launchChrome(headless = false) {
  const portFile = join(PROFILE, "DevToolsActivePort");

  // Kill any leftover Chrome using our profile (e.g. from login step)
  if (existsSync(join(PROFILE, "lockfile")) || existsSync(join(PROFILE, "SingletonLock"))) {
    console.log("Closing leftover Chrome instance...");
    killProfileChrome();
    await sleep(2000);
  }

  rmSync(portFile, { force: true });
  // Clean up stale lock files
  rmSync(join(PROFILE, "SingletonLock"), { force: true });
  rmSync(join(PROFILE, "SingletonSocket"), { force: true });
  rmSync(join(PROFILE, "SingletonCookie"), { force: true });

  const args = [
    `--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=0", "about:blank"
  ];
  if (headless) args.push("--headless=new");
  console.log("Launching Chrome from:", CHROME);
  const chrome = spawn(CHROME, args, { stdio: "ignore" });
  chrome.on("error", (err) => { console.error("Failed to launch Chrome:", err.message); });

  // Wait for Chrome to write its debug port — can take a while on first launch
  const port = await waitFor(
    () => existsSync(portFile) && readFileSync(portFile, "utf8").split("\n")[0].trim(),
    "Chrome to start (make sure you closed the login window first)", 60000);
  const page = await waitFor(async () =>
    (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === "page"),
    "a Chrome tab");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data), p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  };

  return {
    chrome,
    close: async () => {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ id: ++nextId, method: "Browser.close" }));
        await sleep(1000);
        ws.close();
      } else chrome.kill();
    }
  };
}

// --- CLI mode ---

if (process.argv[1]?.endsWith("real-session.mjs")) {
  const target = process.argv[2];
  if (!target) {
    console.error("Usage:\n  node real-session.mjs login\n  node real-session.mjs <instagram-post-url>");
    process.exit(1);
  }

  if (target === "login") {
    mkdirSync(PROFILE, { recursive: true });
    spawn(CHROME, [`--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check", BASE],
      { detached: true, stdio: "ignore" }).unref();
    console.log("Log in in the Chrome window, then close it.");
    process.exit(0);
  }

  const browser = await launchChrome(false);
  try {
    await runRealSession(target, null);
  } catch (e) {
    console.error(`Session failed: ${e.message}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
