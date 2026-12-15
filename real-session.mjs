// Real Instagram session runner — one throwaway account, one target post.
// Each session uses a persona template for unique behavioral patterns.
// Headed Chrome so you can watch. Buries the target like in organic noise.
//
//   node real-session.mjs login            — open Chrome, log in by hand
//   node real-session.mjs <post-url>       — run a session that likes the target

import { spawn, execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { buildPersonas } from "./personas.mjs";

const BASE = "https://www.instagram.com";
const DIR = import.meta.dirname;
const PROFILE = join(DIR, "chrome-profile");
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";

mkdirSync(PROFILE, { recursive: true });

// --- CDP plumbing ---

let ws, nextId = 0;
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

// Persona-aware delay — uses the persona's dwell time range
function humanDelay(persona, multiplier = 1) {
  const min = (persona?.session?.dwellTime?.min || 1500) * multiplier;
  const max = (persona?.session?.dwellTime?.max || 4000) * multiplier;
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

async function scrollExplore(persona, log) {
  await navigate(BASE + "/explore/");
  await checkLogin();
  log("scroll", "Browsing Explore page");
  const scrolls = (persona.session.exploreScrolls?.min || 2) +
    Math.floor(Math.random() * ((persona.session.exploreScrolls?.max || 5) - (persona.session.exploreScrolls?.min || 2)));
  for (let i = 0; i < scrolls; i++) {
    await evaluate("window.scrollBy(0, window.innerHeight * 0.7)");
    await humanDelay(persona, 0.5);
  }
}

async function searchAndBrowse(persona, log) {
  if (Math.random() > persona.session.searchChance) return;
  const term = persona.interests.searchTerms[Math.floor(Math.random() * persona.interests.searchTerms.length)];
  log("search", `Searching for #${term}`);
  await navigate(BASE + `/explore/tags/${term}/`);
  await checkLogin();
  await humanDelay(persona, 0.8);
  const scrolls = 1 + Math.floor(Math.random() * 3);
  for (let i = 0; i < scrolls; i++) {
    await evaluate("window.scrollBy(0, window.innerHeight * 0.6)");
    await humanDelay(persona, 0.4);
  }
}

async function watchReels(persona, log) {
  await navigate(BASE + "/reels/");
  await checkLogin();
  const count = (persona.session.reelWatch?.min || 1) +
    Math.floor(Math.random() * ((persona.session.reelWatch?.max || 3) - (persona.session.reelWatch?.min || 1)));
  for (let i = 0; i < count; i++) {
    log("reel", `Watching reel ${i + 1}/${count}`);
    // Reel addicts watch longer
    const watchTime = persona.archetype === "reel_addict"
      ? 4000 + Math.random() * 12000
      : 2000 + Math.random() * 6000;
    await sleep(watchTime);
    await evaluate("window.scrollBy(0, window.innerHeight)");
    await sleep(300 + Math.random() * 500);
  }
}

async function browseProfile(persona, log) {
  await navigate(BASE + "/explore/");
  await checkLogin();
  await sleep(1500);
  const clicked = await evaluate(`(() => {
    const links = [...document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]')];
    if (!links.length) return false;
    links[Math.floor(Math.random() * links.length)].click();
    return true;
  })()`);
  if (!clicked) { log("browse", "No posts found on Explore"); return; }
  await sleep(2000);
  const profileLink = await evaluate(`(() => {
    const a = document.querySelector('header a[href^="/"], a[role="link"][href^="/"]');
    return a ? a.getAttribute("href") : null;
  })()`);
  if (profileLink && profileLink.length > 1) {
    await navigate(BASE + profileLink);
    log("browse", `Browsing profile ${profileLink}`);
    await humanDelay(persona, 1);
    // Lurkers scroll more on profiles
    const scrolls = persona.archetype === "lurker" ? 2 + Math.floor(Math.random() * 4) : 1;
    for (let i = 0; i < scrolls; i++) {
      await evaluate("window.scrollBy(0, 400)");
      await humanDelay(persona, 0.3);
    }
  }
}

async function likeRandomFromExplore(persona, log) {
  await navigate(BASE + "/explore/");
  await checkLogin();
  await sleep(1500);
  const clicked = await evaluate(`(() => {
    const links = [...document.querySelectorAll('a[href*="/p/"]')];
    if (!links.length) return false;
    links[Math.floor(Math.random() * Math.min(links.length, 12))].click();
    return true;
  })()`);
  if (!clicked) { log("decoy", "No posts to like on Explore"); return; }
  await sleep(2500);
  // Check engagement rate — persona might not like this post
  if (Math.random() > persona.engagement.engagementRate) {
    log("browse", "Viewed post but didn't engage (low engagement rate)");
    await humanDelay(persona, 0.5);
    return;
  }
  try {
    await likeCurrentPost();
    log("decoy", "Liked a random post from Explore");
  } catch {
    log("decoy", "Could not like random post");
  }
  await humanDelay(persona, 0.7);
}

// --- Session builder (persona-driven) ---

export async function runRealSession(targetUrl, onEvent, personaOverride) {
  // Pick a random persona or use override
  const allPersonas = buildPersonas();
  const persona = personaOverride || allPersonas[Math.floor(Math.random() * allPersonas.length)];

  const log = (type, detail) => {
    const entry = { time: new Date().toISOString(), type, detail, persona: persona.id, archetype: persona.archetype };
    if (onEvent) onEvent(entry);
    console.log(`[${type.toUpperCase()}] [${persona.name}/${persona.archetype}] ${detail}`);
  };

  log("info", `Persona: ${persona.name} | Archetype: ${persona.archetype} | Time: ${persona.timeProfile}`);
  log("info", `Interests: ${persona.interests.primary.join(", ")} | Engagement rate: ${(persona.engagement.engagementRate * 100).toFixed(0)}%`);

  // Extract post shortcode from URL
  const match = targetUrl.match(/\/(p|reel)\/([A-Za-z0-9_-]+)/);
  if (!match) throw new Error("Invalid Instagram post URL");
  const postPath = `/${match[1]}/${match[2]}/`;

  // Build session from persona's action order template
  const actionOrder = persona.session.actionOrder;
  const actions = [];

  for (const phase of actionOrder) {
    switch (phase) {
      case "explore":
        actions.push(() => scrollExplore(persona, log));
        break;
      case "reels":
        actions.push(() => watchReels(persona, log));
        break;
      case "profile":
        actions.push(() => browseProfile(persona, log));
        break;
      case "decoy":
        // Multiple decoy likes based on persona config
        const nDecoy = (persona.session.decoyLikes?.min || 0) +
          Math.floor(Math.random() * ((persona.session.decoyLikes?.max || 2) - (persona.session.decoyLikes?.min || 0)));
        for (let i = 0; i < nDecoy; i++) {
          actions.push(() => likeRandomFromExplore(persona, log));
        }
        break;
      case "target":
        actions.push(async () => {
          // Some personas might skip the target (makes batch runs more realistic)
          if (Math.random() < persona.engagement.skipTargetChance) {
            log("info", "Persona decided to skip target this session (natural behavior)");
            return;
          }
          await navigate(BASE + postPath);
          await checkLogin();
          log("target", `Opening target post ${postPath}`);
          await humanDelay(persona, 1);
          const result = await likeCurrentPost();
          log("target", result.action === "liked" ? "TARGET LIKED" : "Target was already liked");
        });
        break;
    }
  }

  // Maybe add a search action based on persona's search chance
  if (Math.random() < persona.session.searchChance) {
    const insertAt = 1 + Math.floor(Math.random() * (actions.length - 1));
    actions.splice(insertAt, 0, () => searchAndBrowse(persona, log));
  }

  // Execute with persona-appropriate delays between actions
  for (const action of actions) {
    await action();
    await humanDelay(persona, 0.5 + Math.random() * 0.5);
  }

  log("done", `Session complete. ${actions.length} actions, archetype: ${persona.archetype}`);
  return { persona, actionCount: actions.length };
}

// --- Chrome launcher ---

function killProfileChrome() {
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
  } catch {}
}

export async function launchChrome(headless = false) {
  const portFile = join(PROFILE, "DevToolsActivePort");

  if (existsSync(join(PROFILE, "lockfile")) || existsSync(join(PROFILE, "SingletonLock"))) {
    console.log("Closing leftover Chrome instance...");
    killProfileChrome();
    await sleep(2000);
  }

  rmSync(portFile, { force: true });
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
