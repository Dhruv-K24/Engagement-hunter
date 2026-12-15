// Likes one person's recent posts from your own logged-in Instagram account.
//   node like.mjs login                  open Chrome and log in by hand (once)
//   node like.mjs <username> --dry-run   show what would be liked
//   node like.mjs <username>             like the latest posts
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const BASE = process.env.BASE_URL ?? "https://www.instagram.com";
const DIR = process.env.DATA_DIR ?? import.meta.dirname;
const PROFILE = join(DIR, "chrome-profile"); // holds your login: never share it
const HISTORY = join(DIR, "liked.json");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const MAX_POSTS = 6;

const target = process.argv[2];
const dryRun = process.argv.includes("--dry-run");
if (!target || !/^[A-Za-z0-9._]+$/.test(target)) {
  console.error("Usage: node like.mjs login | node like.mjs <username> [--dry-run]");
  process.exit(1);
}
mkdirSync(PROFILE, { recursive: true });
const chromeArgs = [`--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check"];

if (target === "login") {
  spawn(CHROME, [...chromeArgs, BASE], { detached: true, stdio: "ignore" }).unref();
  console.log("Log in in the Chrome window, then close that window.");
  process.exit(0);
}

const portFile = join(PROFILE, "DevToolsActivePort");
rmSync(portFile, { force: true });
if (process.env.HEADLESS) chromeArgs.push("--headless=new");
const chrome = spawn(CHROME, [...chromeArgs, "--remote-debugging-port=0", "about:blank"], { stdio: "ignore" });

let ws, nextId = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value; } catch { /* page still loading */ }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}

async function open(path) {
  const r = await send("Page.navigate", { url: BASE + path });
  if (r.errorText) throw new Error(`Could not open ${path}: ${r.errorText}`);
  await sleep(1500);
}

async function checkLogin() {
  if (/\/(accounts\/login|challenge|checkpoint)/.test(await evaluate("location.pathname"))) {
    throw new Error("Instagram wants you to log in or verify. Run: node like.mjs login");
  }
}

// Comment hearts are small; the post's own heart is 24px.
const heart = (label) =>
  `[...document.querySelectorAll('svg[aria-label="${label}"]')].find(s => s.getBoundingClientRect().height >= 20)`;
const postState = () => evaluate(`${heart("Unlike")} ? "liked" : ${heart("Like")} ? "unliked" : ""`);

async function run() {
  const port = await waitFor(
    () => existsSync(portFile) && readFileSync(portFile, "utf8").split("\n")[0].trim(),
    "Chrome (close any window left open from the login step)");
  const page = await waitFor(async () =>
    (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"), "a Chrome tab");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data), p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  };

  // Posts already handled are skipped, so a post you unlike by hand stays unliked.
  const done = new Set(existsSync(HISTORY) ? JSON.parse(readFileSync(HISTORY, "utf8")) : []);
  const remember = (id) => { done.add(id); writeFileSync(HISTORY, JSON.stringify([...done], null, 2)); };

  await open(`/${target}/`);
  await checkLogin();
  const ids = await waitFor(async () => {
    const hrefs = await evaluate(`[...document.querySelectorAll("a[href]")].map(a => new URL(a.href).pathname)`);
    const found = hrefs.flatMap((h) => {
      const m = h.match(/^\/(?:([^/]+)\/)?(?:p|reel)\/([^/]+)/);
      return m && (!m[1] || m[1].toLowerCase() === target.toLowerCase()) ? [m[2]] : [];
    });
    return found.length && [...new Set(found)];
  }, `posts on @${target}'s profile`);

  const fresh = ids.slice(0, MAX_POSTS).filter((id) => !done.has(id));
  if (!fresh.length) console.log("Nothing new to like.");
  for (const id of fresh) {
    await open(`/p/${id}/`);
    await checkLogin();
    const state = await waitFor(postState, `the like button on ${id}`);
    if (state === "liked") {
      console.log(`${id}: already liked`);
      if (!dryRun) remember(id);
    } else if (dryRun) {
      console.log(`${id}: would like`);
    } else {
      await evaluate(`(() => { const s = ${heart("Like")}; (s.closest('[role="button"],button') ?? s.parentElement).click(); })()`);
      await waitFor(async () => (await postState()) === "liked", `the like on ${id} to register`);
      await sleep(2000); // let the request finish before leaving the page
      remember(id);
      console.log(`${id}: liked`);
    }
  }
}

try {
  await run();
} catch (e) {
  console.error(`Stopped: ${e.message ?? e}`);
  process.exitCode = 1;
} finally {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ id: ++nextId, method: "Browser.close" }));
    await sleep(1000);
    ws.close();
  } else chrome.kill();
}
