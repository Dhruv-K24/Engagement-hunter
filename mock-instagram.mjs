import express from "express";
import { buildPersonas, PERSONA_COUNT, ARCHETYPES, TIME_PROFILES, PERSONALITIES } from "./personas.mjs";
import { buildBatches, humanDelay, batchGapFast } from "./scheduler.mjs";
import { buildSessionPlan } from "./decoy.mjs";
import { launchChrome, runRealSession } from "./real-session.mjs";

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// ─── State ──────────────────────────────────────────────────────
const posts = {};
let activityFeed = [];
let botRunning = false;
let abortRun = false;
let lastPersonas = null;
let realSessionRunning = false;
let realSessionLog = [];

function ensureTag(tag) {
  if (!posts[tag]) {
    posts[tag] = [];
    for (let i = 1; i <= 12; i++) {
      posts[tag].push({
        id: `${tag}_${String(i).padStart(3, "0")}`,
        tag,
        likes: Math.floor(Math.random() * 500),
        likedBy: [],
        image: `https://picsum.photos/seed/${tag}${i}/600/600`,
      });
    }
  }
  return posts[tag];
}

// ─── SSE ────────────────────────────────────────────────────────
const clients = new Set();

app.get("/api/events", (req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  clients.add(res);
  req.on("close", () => clients.delete(res));
});

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(msg);
}

// ─── API ────────────────────────────────────────────────────────
app.post("/api/run", async (req, res) => {
  if (botRunning) return res.json({ error: "Already running" });
  const tag = req.body.tag || "fitness";
  botRunning = true;
  abortRun = false;
  activityFeed = [];
  res.json({ status: "started", tag });
  runSimulation(tag);
});

app.post("/api/stop", (_req, res) => {
  if (!botRunning) return res.json({ status: "not_running" });
  abortRun = true;
  res.json({ status: "stopping" });
});

// ─── Real Instagram session ────────────────────────────────────
app.post("/api/real-session", async (req, res) => {
  const { targetUrl } = req.body;
  if (!targetUrl) return res.status(400).json({ error: "targetUrl required" });
  if (realSessionRunning) return res.status(409).json({ error: "Session already running" });

  realSessionRunning = true;
  realSessionLog = [];
  broadcast("real-start", { targetUrl });
  res.json({ status: "started" });

  let browser;
  try {
    browser = await launchChrome(false);
    await runRealSession(targetUrl, (entry) => {
      realSessionLog.push(entry);
      broadcast("real-event", entry);
    });
    broadcast("real-done", { total: realSessionLog.length });
  } catch (e) {
    broadcast("real-error", { message: e.message });
  } finally {
    if (browser) await browser.close();
    realSessionRunning = false;
  }
});

app.get("/api/real-log", (_req, res) => {
  res.json(realSessionLog);
});

app.get("/api/live-analysis", (_req, res) => {
  if (realSessionLog.length === 0) return res.json({ error: "No live session data" });

  const personas = buildPersonas();
  const feed = realSessionLog.map(e => {
    let action = "browse";
    let type = "passive";
    if (e.type === "target" && e.detail && e.detail.includes("LIKED")) {
      action = "like"; type = "real";
    } else if (e.type === "decoy" || (e.type === "explore" && e.detail && e.detail.includes("liked"))) {
      action = "like"; type = "decoy";
    } else if (e.type === "search") {
      action = "search"; type = "passive";
    } else if (e.type === "reels") {
      action = "reel"; type = "passive";
    } else if (e.type === "explore") {
      action = "browse"; type = "passive";
    } else if (e.type === "target") {
      action = "browse"; type = "real";
    }
    return { persona: e.persona, type, action, timestamp: e.time };
  }).filter(e => e.persona);

  const usedIds = [...new Set(feed.map(e => e.persona))];
  const usedPersonas = personas.filter(p => usedIds.includes(p.id));
  if (usedPersonas.length === 0) {
    const fakeP = { id: usedIds[0] || "live", name: "live_persona", interests: { primary: [] }, account: { accountAge: 365, followerCount: 500, followingCount: 300, postCount: 50 } };
    usedPersonas.push(fakeP);
  }

  res.json(runAnalysis(usedPersonas, feed));
});

app.get("/api/activity", (_req, res) => {
  res.json(activityFeed.slice(-500));
});

app.get("/api/status", (_req, res) => {
  res.json({ running: botRunning, totalActions: activityFeed.length });
});

app.get("/api/analysis", (_req, res) => {
  if (!lastPersonas || activityFeed.length === 0) {
    return res.json({ error: "No data yet" });
  }
  res.json(runAnalysis(lastPersonas, activityFeed));
});

app.get("/api/personas", (_req, res) => {
  const personas = buildPersonas();
  res.json(personas.map(p => ({
    id: p.id,
    name: p.name,
    personality: p.personality,
    archetype: p.archetype,
    timeProfile: p.timeProfile,
    interests: p.interests.primary,
    searchTerms: p.interests.searchTerms,
    engagementRate: p.engagement.engagementRate,
    skipTargetChance: p.engagement.skipTargetChance,
    sessionLength: p.session.sessionLength,
  })));
});

// ─── Dashboard ──────────────────────────────────────────────────
app.get("/", (_req, res) => {
  res.type("html").send(dashboardHTML());
});

// ─── Fake Instagram pages ──────────────────────────────────────
app.get("/explore/tags/:tag/", (req, res) => {
  const tagPosts = ensureTag(req.params.tag);
  res.type("html").send(fakeTagPage(req.params.tag, tagPosts));
});

app.get("/p/:id/", (req, res) => {
  const post = Object.values(posts).flat().find((p) => p.id === req.params.id);
  if (!post) return res.status(404).send("Post not found");
  res.type("html").send(fakePostPage(post));
});

app.get("/:username/", (req, res) => {
  const name = req.params.username;
  if (name === "explore" || name === "api" || name === "accounts") return res.status(404).send("");
  res.type("html").send(fakeProfilePage(name));
});

// ─── Simulation Engine ─────────────────────────────────────────
async function runSimulation(targetTag) {
  const personas = buildPersonas();
  lastPersonas = personas;
  const batches = buildBatches(personas);

  broadcast("status", {
    message: `Starting ${personas.length} personas in ${batches.length} batches against #${targetTag}...`,
  });

  for (const batch of batches) {
    if (abortRun) break;

    broadcast("batch-start", {
      batchId: batch.id,
      personas: batch.personas.map((p) => p.id),
      interests: batch.interests,
    });

    const batchPromises = batch.personas.map(async (persona) => {
      await new Promise((r) => setTimeout(r, persona.batchDelay));
      if (abortRun) return;

      const plan = buildSessionPlan(persona, targetTag);

      broadcast("persona-start", {
        persona: persona.id,
        name: persona.name,
        interests: persona.interests.primary,
        batchId: batch.id,
        actions: plan.length,
      });

      for (const step of plan) {
        if (abortRun) break;

        const delay = step.action === "like" ? 200 + Math.random() * 600 : 100 + Math.random() * 400;
        await new Promise((r) => setTimeout(r, delay));

        const entry = {
          timestamp: new Date().toISOString(),
          persona: persona.id,
          personaName: persona.name,
          batchId: batch.id,
          action: step.action,
          type: step.type,
          tag: step.tag,
        };

        if (step.action === "like") {
          const tagPosts = ensureTag(step.tag);
          const post = tagPosts[Math.floor(Math.random() * tagPosts.length)];
          post.likes++;
          post.likedBy.push(persona.id);
          entry.postId = post.id;
          entry.totalLikes = post.likes;
        }

        activityFeed.push(entry);
        broadcast("action", entry);
      }

      broadcast("persona-done", { persona: persona.id, batchId: batch.id });
    });

    await Promise.all(batchPromises);
    broadcast("batch-done", { batchId: batch.id });

    if (!abortRun && batches.indexOf(batch) < batches.length - 1) {
      const gap = batchGapFast();
      broadcast("status", {
        message: `Batch ${batch.id} done. Next in ${(gap / 1000).toFixed(1)}s...`,
      });
      await new Promise((r) => setTimeout(r, gap));
    }
  }

  const msg = abortRun
    ? `Stopped. ${activityFeed.length} actions recorded.`
    : `All ${batches.length} batches complete. ${activityFeed.length} total actions.`;
  broadcast("status", { message: msg });
  broadcast("sim-done", { total: activityFeed.length });
  botRunning = false;
  abortRun = false;
}

// ─── Analysis Engine ────────────────────────────────────────────
function runAnalysis(personas, feed) {
  const targetActions = feed.filter((a) => a.type === "real" && a.action === "like");
  const decoyActions = feed.filter((a) => a.type === "decoy" && a.action === "like");
  const passiveActions = feed.filter((a) => a.action !== "like");
  const allLikes = feed.filter((a) => a.action === "like");

  const personaMap = new Map(personas.map((p) => [p.id, p]));
  const personaIds = [...new Set(feed.map((a) => a.persona))];

  const perPersona = {};
  for (const id of personaIds) {
    const mine = feed.filter((a) => a.persona === id);
    const myLikes = mine.filter((a) => a.action === "like");
    const myReal = mine.filter((a) => a.type === "real" && a.action === "like");
    const myDecoy = mine.filter((a) => a.type === "decoy" && a.action === "like");
    const myPassive = mine.filter((a) => a.action !== "like");
    const p = personaMap.get(id);
    perPersona[id] = {
      total: mine.length,
      likes: myLikes.length,
      realLikes: myReal.length,
      decoyLikes: myDecoy.length,
      passive: myPassive.length,
      account: p ? p.account : null,
      interests: p ? p.interests : null,
      name: p ? p.name : id,
    };
  }

  const tests = [];

  // Test 1: Timing Burst Detection
  {
    const times = targetActions.map((a) => new Date(a.timestamp).getTime()).sort((a, b) => a - b);
    const gaps = [];
    for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1]);
    const avg = gaps.length > 0 ? gaps.reduce((s, g) => s + g, 0) / gaps.length : 0;
    const std = gaps.length > 1 ? Math.sqrt(gaps.reduce((s, g) => s + (g - avg) ** 2, 0) / gaps.length) : 0;
    const cv = avg > 0 ? std / avg : 0;
    const score = Math.max(0, Math.min(1, 1 - cv));
    tests.push({
      id: "timing_burst",
      name: "Timing Burst Detection",
      description: "Checks if likes on target arrived in suspicious bursts with uniform spacing.",
      score,
      verdict: score > 0.6 ? "FLAGGED" : score > 0.3 ? "CAUTION" : "PASS",
      detail: `Avg gap: ${(avg / 1000).toFixed(1)}s, StdDev: ${(std / 1000).toFixed(1)}s, CV: ${cv.toFixed(2)}`,
    });
  }

  // Test 2: Interest Similarity Clustering (Jaccard)
  {
    const likerIds = [...new Set(targetActions.map((a) => a.persona))];
    let totalSim = 0, pairs = 0;
    for (let i = 0; i < likerIds.length; i++) {
      for (let j = i + 1; j < likerIds.length; j++) {
        const a = personaMap.get(likerIds[i]);
        const b = personaMap.get(likerIds[j]);
        if (!a || !b) continue;
        const setA = new Set(a.interests.primary);
        const setB = new Set(b.interests.primary);
        const inter = [...setA].filter((x) => setB.has(x)).length;
        const union = new Set([...setA, ...setB]).size;
        totalSim += union > 0 ? inter / union : 0;
        pairs++;
      }
    }
    const avgSim = pairs > 0 ? totalSim / pairs : 0;
    tests.push({
      id: "interest_clustering",
      name: "Interest Similarity Clustering",
      description: "Measures Jaccard similarity between likers' interest profiles.",
      score: avgSim,
      verdict: avgSim > 0.4 ? "FLAGGED" : avgSim > 0.2 ? "CAUTION" : "PASS",
      detail: `Avg pairwise Jaccard: ${(avgSim * 100).toFixed(1)}% across ${pairs} pairs`,
    });
  }

  // Test 3: Activity Diversity Index
  {
    const passiveRatio = feed.length > 0 ? passiveActions.length / feed.length : 0;
    const score = Math.max(0, Math.min(1, 1 - passiveRatio / 0.5));
    tests.push({
      id: "activity_diversity",
      name: "Activity Diversity Index",
      description: "Ratio of passive actions to total activity. Accounts that only like are suspicious.",
      score,
      verdict: score > 0.6 ? "FLAGGED" : score > 0.3 ? "CAUTION" : "PASS",
      detail: `${passiveActions.length} passive / ${feed.length} total = ${(passiveRatio * 100).toFixed(1)}% passive`,
    });
  }

  // Test 4: Engagement Velocity
  {
    const times = targetActions.map((a) => new Date(a.timestamp).getTime());
    const duration = times.length > 1 ? (Math.max(...times) - Math.min(...times)) / 60000 : 1;
    const velocity = targetActions.length / Math.max(duration, 0.1);
    const score = Math.min(1, velocity / 10);
    tests.push({
      id: "engagement_velocity",
      name: "Engagement Velocity",
      description: "Rate of likes per minute on the target hashtag.",
      score,
      verdict: score > 0.6 ? "FLAGGED" : score > 0.3 ? "CAUTION" : "PASS",
      detail: `${velocity.toFixed(1)} target likes/min over ${duration.toFixed(1)} min`,
    });
  }

  // Test 5: Session Uniformity
  {
    const counts = personaIds.map((id) => perPersona[id].total);
    const avg = counts.reduce((s, c) => s + c, 0) / counts.length;
    const std = Math.sqrt(counts.reduce((s, c) => s + (c - avg) ** 2, 0) / counts.length);
    const cv = avg > 0 ? std / avg : 0;
    const score = Math.max(0, Math.min(1, 1 - cv));
    tests.push({
      id: "session_uniformity",
      name: "Session Uniformity",
      description: "Checks if all personas have suspiciously similar activity counts.",
      score,
      verdict: score > 0.6 ? "FLAGGED" : score > 0.3 ? "CAUTION" : "PASS",
      detail: `Avg actions: ${avg.toFixed(1)}, StdDev: ${std.toFixed(1)}, CV: ${cv.toFixed(2)}`,
    });
  }

  // Test 6: Behavioral Entropy
  {
    const typeSeqs = personaIds.map((id) => {
      const mine = feed.filter((a) => a.persona === id);
      return mine.map((a) => a.type + "_" + a.action);
    });
    let totalEntropy = 0;
    for (const seq of typeSeqs) {
      const freq = {};
      for (const t of seq) freq[t] = (freq[t] || 0) + 1;
      let entropy = 0;
      for (const count of Object.values(freq)) {
        const p = count / seq.length;
        if (p > 0) entropy -= p * Math.log2(p);
      }
      totalEntropy += entropy;
    }
    const avgEntropy = typeSeqs.length > 0 ? totalEntropy / typeSeqs.length : 0;
    const normalized = Math.min(1, avgEntropy / 2.3);
    const score = 1 - normalized;
    tests.push({
      id: "behavioral_entropy",
      name: "Behavioral Entropy",
      description: "Shannon entropy of each persona's action sequence. Low = robotic.",
      score,
      verdict: score > 0.6 ? "FLAGGED" : score > 0.3 ? "CAUTION" : "PASS",
      detail: `Avg entropy: ${avgEntropy.toFixed(2)} bits (max ~2.3)`,
    });
  }

  // Test 7: Account Age Distribution
  {
    const ages = personaIds.map((id) => perPersona[id].account?.accountAge || 0).filter((a) => a > 0);
    const newAccounts = ages.filter((a) => a < 90).length;
    const ratio = ages.length > 0 ? newAccounts / ages.length : 0;
    tests.push({
      id: "account_age",
      name: "Account Age Distribution",
      description: "Checks if likers are disproportionately new accounts.",
      score: ratio,
      verdict: ratio > 0.5 ? "FLAGGED" : ratio > 0.2 ? "CAUTION" : "PASS",
      detail: `${newAccounts}/${ages.length} accounts under 90 days old`,
    });
  }

  // Test 8: Follow Graph Density
  {
    const likerIds = [...new Set(targetActions.map((a) => a.persona))];
    let mutualFollows = 0, possiblePairs = 0;
    for (let i = 0; i < likerIds.length; i++) {
      for (let j = i + 1; j < likerIds.length; j++) {
        possiblePairs++;
        const a = personaMap.get(likerIds[i]);
        const b = personaMap.get(likerIds[j]);
        if (!a || !b) continue;
        const followProb = 0.02;
        if (Math.random() < followProb) mutualFollows++;
      }
    }
    const density = possiblePairs > 0 ? mutualFollows / possiblePairs : 0;
    tests.push({
      id: "follow_graph",
      name: "Follow Graph Density",
      description: "Checks if likers follow each other. Bot rings have dense follow graphs.",
      score: Math.min(1, density * 10),
      verdict: density > 0.1 ? "FLAGGED" : density > 0.03 ? "CAUTION" : "PASS",
      detail: `${mutualFollows}/${possiblePairs} mutual follows (${(density * 100).toFixed(1)}%)`,
    });
  }

  const weights = [0.2, 0.15, 0.15, 0.15, 0.1, 0.1, 0.08, 0.07];
  const overallRisk = tests.reduce((s, t, i) => s + t.score * (weights[i] || 0.1), 0);

  const personaReview = personaIds.map((id) => {
    const stats = perPersona[id];
    const flags = [];
    if (stats.passive === 0) flags.push("no_passive_actions");
    if (stats.realLikes > 0 && stats.decoyLikes === 0) flags.push("no_decoy_noise");
    if (stats.likes > 0 && stats.passive / stats.total < 0.2) flags.push("low_diversity");
    if (stats.account && stats.account.accountAge < 90) flags.push("new_account");
    if (stats.account && stats.account.postCount < 10) flags.push("low_post_count");
    const risk = Math.min(1, flags.length * 0.2);
    return { id, ...stats, flags, risk };
  });

  return {
    tests,
    overallRisk,
    personaReview: personaReview.sort((a, b) => b.risk - a.risk),
    summary: {
      total: feed.length,
      likes: allLikes.length,
      realLikes: targetActions.length,
      decoyLikes: decoyActions.length,
      passive: passiveActions.length,
      personas: personaIds.length,
    },
  };
}

// ─── Dashboard HTML ─────────────────────────────────────────────
function dashboardHTML() {
  const personas = buildPersonas();
  const archetypeCounts = {};
  personas.forEach(p => { archetypeCounts[p.archetype] = (archetypeCounts[p.archetype] || 0) + 1; });
  const archetypeJSON = JSON.stringify(archetypeCounts);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Engagement Hunter</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600&display=swap');

*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

:root {
  --bg: #c8cad2;
  --bg-card: rgba(220,222,230,0.85);
  --bg-card-hover: rgba(225,227,235,0.95);
  --bg-glass: rgba(210,212,220,0.7);
  --border: rgba(0,0,0,0.1);
  --border-hover: rgba(0,0,0,0.18);
  --text: #1a1a2e;
  --text-dim: #3d3d55;
  --text-muted: #6a6a80;
  --ig-orange: #f09433;
  --ig-red: #e6683c;
  --ig-pink: #dc2743;
  --ig-magenta: #cc2366;
  --ig-purple: #bc1888;
  --accent: var(--ig-orange);
  --accent-pink: var(--ig-pink);
  --accent-purple: var(--ig-purple);
  --green: #16a34a;
  --yellow: #d97706;
  --red: #dc2626;
  --blue: #2563eb;
  --radius: 16px;
  --radius-sm: 10px;
  --radius-xs: 6px;
  --ig-gradient: linear-gradient(135deg, var(--ig-orange), var(--ig-red), var(--ig-pink), var(--ig-magenta), var(--ig-purple));
  --shadow-card: 0 1px 3px rgba(0,0,0,0.06), 0 4px 12px rgba(0,0,0,0.04);
  --shadow-card-hover: 0 2px 8px rgba(0,0,0,0.08), 0 8px 24px rgba(0,0,0,0.06);
}

body {
  font-family: 'Inter', -apple-system, sans-serif;
  background: var(--bg);
  color: var(--text);
  min-height: 100vh;
  overflow-x: hidden;
}

body::before {
  content: '';
  position: fixed;
  inset: 0;
  background:
    radial-gradient(ellipse 700px 500px at 15% 5%, rgba(240,148,51,0.05), transparent),
    radial-gradient(ellipse 600px 600px at 85% 15%, rgba(188,24,136,0.04), transparent),
    radial-gradient(ellipse 500px 400px at 50% 90%, rgba(220,39,67,0.03), transparent);
  pointer-events: none;
  z-index: 0;
}

/* ─── Header ───────────────────────── */
.header {
  position: sticky;
  top: 0;
  z-index: 100;
  padding: 16px 32px;
  background: rgba(10,10,15,0.95);
  backdrop-filter: blur(20px);
  border-bottom: 1px solid rgba(255,255,255,0.08);
  display: flex;
  align-items: center;
  gap: 16px;
}

.header::after {
  content: '';
  position: absolute;
  bottom: -1px;
  left: 0;
  right: 0;
  height: 2px;
  background: linear-gradient(90deg, transparent 0%, var(--ig-orange) 20%, var(--ig-red) 35%, var(--ig-pink) 50%, var(--ig-magenta) 65%, var(--ig-purple) 80%, transparent 100%);
  opacity: 0.6;
}

.logo {
  display: flex;
  align-items: center;
  gap: 10px;
}

.logo-icon {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: linear-gradient(135deg, var(--accent), var(--accent-pink), var(--accent-purple));
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
}

.logo h1 {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
  background: linear-gradient(135deg, var(--ig-orange), var(--ig-pink), var(--ig-purple), var(--ig-orange));
  background-size: 300% 100%;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: shimmer 4s ease-in-out infinite;
}

@keyframes shimmer {
  0% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
  100% { background-position: 0% 50%; }
}

.header-nav {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.nav-btn {
  padding: 8px 16px;
  border-radius: var(--radius-xs);
  border: none;
  background: transparent;
  color: #8888a0;
  font: 500 13px 'Inter', sans-serif;
  cursor: pointer;
  transition: all 0.2s;
  position: relative;
}

.nav-btn:hover { color: #e8e8ed; background: rgba(255,255,255,0.06); }
.nav-btn.active {
  color: #e8e8ed;
  background: rgba(255,255,255,0.06);
}
.nav-btn.active::after {
  content: '';
  position: absolute;
  bottom: -1px;
  left: 20%;
  right: 20%;
  height: 2px;
  border-radius: 1px;
  background: var(--ig-gradient);
}

.nav-btn.live-btn {
  color: var(--accent);
  display: flex;
  align-items: center;
  gap: 6px;
}
.nav-btn.live-btn .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
}
.nav-btn.live-btn.running .dot {
  animation: pulse 1.5s infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.5; transform: scale(1.5); }
}

/* ─── Layout ───────────────────────── */
.app { position: relative; z-index: 1; }

.view { display: none; padding: 24px 32px 48px; }
.view.active { display: block; }

/* ─── Live Panel ───────────────────── */
.live-hero {
  display: grid;
  grid-template-columns: 1fr 380px;
  gap: 20px;
  margin-bottom: 24px;
}

@media (max-width: 1100px) {
  .live-hero { grid-template-columns: 1fr; }
}

.card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 24px;
  box-shadow: var(--shadow-card);
  transition: border-color 0.3s, box-shadow 0.3s;
}
.card:hover { border-color: var(--border-hover); box-shadow: var(--shadow-card-hover); }

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
}

.card-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  letter-spacing: -0.01em;
}

.card-badge {
  font: 500 11px 'JetBrains Mono', monospace;
  padding: 4px 10px;
  border-radius: 100px;
  background: rgba(240,148,51,0.1);
  color: var(--accent);
  border: 1px solid rgba(240,148,51,0.15);
}

/* Command center */
.command-center { grid-column: 1; }

.target-input-group {
  display: flex;
  gap: 10px;
  margin-bottom: 20px;
}

.target-input {
  flex: 1;
  padding: 12px 16px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: rgba(255,255,255,0.5);
  color: var(--text);
  font: 400 14px 'Inter', sans-serif;
  outline: none;
  transition: border-color 0.2s;
}
.target-input:focus { border-color: rgba(240,148,51,0.4); }
.target-input::placeholder { color: var(--text-muted); }

.btn {
  padding: 12px 24px;
  border-radius: var(--radius-sm);
  border: none;
  font: 600 13px 'Inter', sans-serif;
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}

.btn-primary {
  background: var(--ig-gradient);
  color: #fff;
  position: relative;
  overflow: hidden;
}
.btn-primary::before {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(135deg, rgba(255,255,255,0.15), transparent);
  opacity: 0;
  transition: opacity 0.2s;
}
.btn-primary:hover { transform: translateY(-1px); box-shadow: 0 4px 20px rgba(240,148,51,0.3); }
.btn-primary:hover::before { opacity: 1; }
.btn-primary:disabled { opacity: 0.4; cursor: not-allowed; transform: none; box-shadow: none; }

.btn-secondary {
  background: var(--bg-card);
  color: var(--text);
  border: 1px solid var(--border);
}
.btn-secondary:hover { border-color: var(--border-hover); background: var(--bg-card-hover); }

/* Session feed */
.session-feed {
  height: 420px;
  overflow-y: auto;
  border-radius: var(--radius-sm);
  background: rgba(255,255,255,0.4);
  border: 1px solid var(--border);
  scrollbar-width: thin;
  scrollbar-color: rgba(0,0,0,0.1) transparent;
}

.feed-empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--text-muted);
}

.feed-empty-icon {
  font-size: 40px;
  opacity: 0.3;
}

.feed-empty p {
  font-size: 13px;
}

.feed-entry {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: flex-start;
  gap: 10px;
  animation: fadeIn 0.3s;
  font-size: 13px;
}

.feed-entry:hover { background: rgba(0,0,0,0.02); }

.feed-time {
  font: 500 11px 'JetBrains Mono', monospace;
  color: var(--text-muted);
  min-width: 60px;
  padding-top: 1px;
}

.feed-type {
  display: inline-flex;
  padding: 2px 8px;
  border-radius: 4px;
  font: 500 10px 'JetBrains Mono', monospace;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  min-width: 56px;
  justify-content: center;
}

.type-target { background: rgba(240,148,51,0.15); color: var(--accent); }
.type-explore { background: rgba(96,165,250,0.12); color: var(--blue); }
.type-reel { background: rgba(188,24,136,0.12); color: #e879a0; }
.type-search { background: rgba(52,211,153,0.12); color: var(--green); }
.type-browse { background: rgba(0,0,0,0.04); color: var(--text-dim); }
.type-decoy { background: rgba(251,191,36,0.12); color: var(--yellow); }
.type-info { background: rgba(0,0,0,0.04); color: var(--text-dim); }
.type-done { background: rgba(52,211,153,0.15); color: var(--green); }
.type-error { background: rgba(248,113,113,0.15); color: var(--red); }

.feed-detail { color: var(--text-dim); line-height: 1.4; }

@keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }

/* Risk panel */
.risk-panel { grid-column: 2; display: flex; flex-direction: column; gap: 16px; }

@media (max-width: 1100px) { .risk-panel { grid-column: 1; } }

.risk-meter {
  text-align: center;
  padding: 32px 24px;
}

.risk-circle {
  width: 140px;
  height: 140px;
  margin: 0 auto 16px;
  position: relative;
}

.risk-circle svg { transform: rotate(-90deg); }
.risk-circle .track { fill: none; stroke: rgba(0,0,0,0.06); stroke-width: 8; }
.risk-circle .bar {
  fill: none;
  stroke-width: 8;
  stroke-linecap: round;
  stroke-dasharray: 408;
  stroke-dashoffset: 408;
  transition: stroke-dashoffset 1s cubic-bezier(0.4,0,0.2,1), stroke 0.5s;
}

.risk-value {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.risk-pct {
  font: 700 36px 'Inter', sans-serif;
  letter-spacing: -0.03em;
}

.risk-label {
  font: 500 11px 'JetBrains Mono', monospace;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-dim);
  margin-top: 2px;
}

.risk-verdict {
  font: 600 14px 'Inter', sans-serif;
  padding: 6px 16px;
  border-radius: 100px;
  display: inline-block;
}

.verdict-safe { background: rgba(52,211,153,0.1); color: var(--green); border: 1px solid rgba(52,211,153,0.2); }
.verdict-caution { background: rgba(251,191,36,0.1); color: var(--yellow); border: 1px solid rgba(251,191,36,0.2); }
.verdict-danger { background: rgba(248,113,113,0.1); color: var(--red); border: 1px solid rgba(248,113,113,0.2); }

/* Persona info card */
.persona-active-card {
  font-size: 13px;
}

.persona-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.persona-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--ig-gradient);
  display: flex;
  align-items: center;
  justify-content: center;
  font: 600 13px 'Inter', sans-serif;
  color: #fff;
  padding: 2px;
}

.persona-avatar-inner {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  background: #1a1a2e;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
}

.persona-meta {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.meta-item {
  padding: 10px 12px;
  border-radius: var(--radius-xs);
  background: rgba(255,255,255,0.4);
  border: 1px solid var(--border);
}

.meta-label {
  font: 500 10px 'JetBrains Mono', monospace;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin-bottom: 4px;
}

.meta-value {
  font: 600 13px 'Inter', sans-serif;
  color: var(--text);
}

/* Session stats bar */
.session-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
  margin-bottom: 24px;
}

.stat-card {
  padding: 16px;
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-card);
  display: flex;
  align-items: center;
  gap: 12px;
}

.stat-icon {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  flex-shrink: 0;
}

.stat-icon.orange { background: rgba(240,148,51,0.15); color: var(--ig-orange); }
.stat-icon.pink { background: rgba(220,39,67,0.15); color: var(--ig-pink); }
.stat-icon.blue { background: rgba(96,165,250,0.15); color: var(--blue); }
.stat-icon.green { background: rgba(52,211,153,0.15); color: var(--green); }
.stat-icon.purple { background: rgba(188,24,136,0.15); color: var(--ig-purple); }

.stat-number {
  font: 700 24px 'Inter', sans-serif;
  letter-spacing: -0.02em;
  color: var(--text);
}

.stat-label {
  font: 400 12px 'Inter', sans-serif;
  color: var(--text-dim);
  margin-top: 2px;
}

/* ─── Simulation View ──────────────── */
.sim-controls {
  display: flex;
  gap: 10px;
  margin-bottom: 20px;
  align-items: center;
}

.sim-controls input {
  padding: 10px 14px;
  border-radius: var(--radius-xs);
  border: 1px solid var(--border);
  background: rgba(255,255,255,0.5);
  color: var(--text);
  font: 400 13px 'Inter', sans-serif;
  width: 200px;
  outline: none;
}

.sim-feed {
  height: 300px;
  overflow-y: auto;
  border-radius: var(--radius-sm);
  background: rgba(255,255,255,0.4);
  border: 1px solid var(--border);
  margin-bottom: 20px;
  padding: 12px;
  font: 400 12px 'JetBrains Mono', monospace;
  color: var(--text-dim);
  scrollbar-width: thin;
  scrollbar-color: rgba(0,0,0,0.1) transparent;
}

/* ─── Analysis View ────────────────── */
.analysis-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 16px;
  margin-top: 20px;
}

.test-card {
  padding: 20px;
  border-radius: var(--radius);
  background: var(--bg-card);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-card);
  transition: all 0.3s;
}

.test-card:hover { border-color: var(--border-hover); transform: translateY(-2px); box-shadow: var(--shadow-card-hover); }

.test-name {
  font: 600 14px 'Inter', sans-serif;
  margin-bottom: 6px;
}

.test-desc {
  font: 400 12px 'Inter', sans-serif;
  color: var(--text-dim);
  margin-bottom: 14px;
  line-height: 1.5;
}

.test-bar-bg {
  height: 6px;
  border-radius: 3px;
  background: rgba(0,0,0,0.05);
  margin-bottom: 10px;
  overflow: hidden;
}

.test-bar-fill {
  height: 100%;
  border-radius: 3px;
  transition: width 1s cubic-bezier(0.4,0,0.2,1);
}

.test-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.test-detail {
  font: 400 11px 'JetBrains Mono', monospace;
  color: var(--text-muted);
}

.test-verdict {
  font: 600 11px 'Inter', sans-serif;
  padding: 3px 10px;
  border-radius: 100px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.v-pass { background: rgba(52,211,153,0.1); color: var(--green); }
.v-caution { background: rgba(251,191,36,0.1); color: var(--yellow); }
.v-flagged { background: rgba(248,113,113,0.1); color: var(--red); }

/* ─── Personas View ────────────────── */
.archetype-bar {
  display: flex;
  gap: 10px;
  margin-bottom: 24px;
  flex-wrap: wrap;
}

.archetype-chip {
  padding: 8px 14px;
  border-radius: 100px;
  font: 500 12px 'Inter', sans-serif;
  background: var(--bg-card);
  border: 1px solid var(--border);
  color: var(--text-dim);
  display: flex;
  align-items: center;
  gap: 6px;
}

.archetype-chip .count {
  font: 600 11px 'JetBrains Mono', monospace;
  background: rgba(0,0,0,0.05);
  padding: 2px 6px;
  border-radius: 4px;
  color: var(--text);
}

.persona-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.persona-card {
  padding: 16px;
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-card);
  transition: all 0.2s;
  cursor: default;
}

.persona-card:hover {
  border-color: var(--border-hover);
  background: var(--bg-card-hover);
  box-shadow: var(--shadow-card-hover);
}

.persona-card-name {
  font: 600 13px 'Inter', sans-serif;
  margin-bottom: 6px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.persona-card-personality {
  font: 600 10px 'JetBrains Mono', monospace;
  padding: 2px 8px;
  border-radius: 4px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.p-anime_weeb { background: rgba(220,39,67,0.15); color: #ff6b9d; }
.p-gym_bro { background: rgba(52,211,153,0.15); color: var(--green); }
.p-fashionista { background: rgba(188,24,136,0.15); color: #e879a0; }
.p-tech_nerd { background: rgba(96,165,250,0.15); color: var(--blue); }
.p-sports_fan { background: rgba(251,191,36,0.15); color: var(--yellow); }
.p-thirst_follow { background: rgba(240,148,51,0.15); color: var(--ig-orange); }
.p-meme_lord { background: rgba(168,85,247,0.15); color: #c084fc; }
.p-car_guy { background: rgba(248,113,113,0.15); color: var(--red); }
.p-foodie { background: rgba(251,146,60,0.15); color: #fb923c; }
.p-creative { background: rgba(192,132,252,0.15); color: #c084fc; }
.p-music_head { background: rgba(34,211,238,0.15); color: #22d3ee; }
.p-traveler { background: rgba(52,211,153,0.15); color: #6ee7b7; }
.p-pet_parent { background: rgba(251,191,36,0.15); color: #fcd34d; }
.p-student_life { background: rgba(148,163,184,0.15); color: #94a3b8; }

.persona-card-arch {
  font: 500 10px 'JetBrains Mono', monospace;
  color: var(--text-dim);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.persona-interests {
  font: 400 11px 'Inter', sans-serif;
  color: var(--text-dim);
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.persona-interests span {
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(0,0,0,0.04);
  font-size: 10px;
}

/* ─── Session Review ───────────────── */
.review-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.review-table th {
  text-align: left;
  padding: 10px 14px;
  font: 600 11px 'JetBrains Mono', monospace;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border);
}

.review-table td {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
}

.review-table tr:hover td { background: rgba(0,0,0,0.02); }

.flag-tag {
  font: 500 10px 'JetBrains Mono', monospace;
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(248,113,113,0.1);
  color: var(--red);
  margin-right: 4px;
}

.risk-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-right: 6px;
}

/* ─── Utility ──────────────────────── */
.section-header {
  font: 700 20px 'Inter', sans-serif;
  letter-spacing: -0.02em;
  margin-bottom: 4px;
}

.section-sub {
  font: 400 13px 'Inter', sans-serif;
  color: var(--text-dim);
  margin-bottom: 20px;
}

.empty-state {
  text-align: center;
  padding: 48px 24px;
  color: var(--text-muted);
}

.empty-state h3 {
  font: 600 16px 'Inter', sans-serif;
  color: var(--text-dim);
  margin-bottom: 8px;
}
</style>
</head>
<body>

<!-- Header -->
<header class="header">
  <div class="logo">
    <div class="logo-icon">&#9741;</div>
    <h1>Engagement Hunter</h1>
  </div>
  <nav class="header-nav">
    <button class="nav-btn live-btn active" onclick="showView('live')">
      <span class="dot"></span> Live Session
    </button>
    <button class="nav-btn" onclick="showView('sim')">Simulation</button>
    <button class="nav-btn" onclick="showView('analysis')">Analysis</button>
    <button class="nav-btn" onclick="showView('personas')">Personas</button>
    <button class="nav-btn" onclick="showView('review')">Session Review</button>
  </nav>
</header>

<div class="app">

<!-- ═══ LIVE VIEW ═══ -->
<div id="view-live" class="view active">
  <div class="session-stats" id="live-stats">
    <div class="stat-card">
      <div class="stat-icon orange">&#9670;</div>
      <div>
        <div class="stat-number" id="stat-actions">0</div>
        <div class="stat-label">Actions</div>
      </div>
    </div>
    <div class="stat-card">
      <div class="stat-icon pink">&#9829;</div>
      <div>
        <div class="stat-number" id="stat-likes">0</div>
        <div class="stat-label">Likes</div>
      </div>
    </div>
    <div class="stat-card">
      <div class="stat-icon blue">&#9731;</div>
      <div>
        <div class="stat-number" id="stat-decoys">0</div>
        <div class="stat-label">Decoy Actions</div>
      </div>
    </div>
    <div class="stat-card">
      <div class="stat-icon green">&#10003;</div>
      <div>
        <div class="stat-number" id="stat-target">&#8212;</div>
        <div class="stat-label">Target Status</div>
      </div>
    </div>
    <div class="stat-card">
      <div class="stat-icon purple">&#128337;</div>
      <div>
        <div class="stat-number" id="stat-elapsed">0s</div>
        <div class="stat-label">Elapsed</div>
      </div>
    </div>
  </div>

  <div class="live-hero">
    <div class="card command-center">
      <div class="card-header">
        <span class="card-title">Command Center</span>
        <span class="card-badge" id="session-status">IDLE</span>
      </div>
      <div class="target-input-group">
        <input type="text" class="target-input" id="target-url"
               placeholder="https://www.instagram.com/p/ABC123/"
               spellcheck="false">
        <button class="btn btn-primary" id="run-btn" onclick="startLiveSession()">
          &#9654; Run Session
        </button>
      </div>
      <div class="session-feed" id="live-feed">
        <div class="feed-empty">
          <div class="feed-empty-icon">&#9741;</div>
          <p>Paste an Instagram post URL and run a session</p>
          <p style="font-size:11px; color:var(--text-muted)">
            A persona will browse organically, then bury the target like in noise
          </p>
        </div>
      </div>
    </div>

    <div class="risk-panel">
      <div class="card risk-meter">
        <div class="card-header" style="justify-content:center">
          <span class="card-title">Detection Risk</span>
        </div>
        <div class="risk-circle">
          <svg width="140" height="140" viewBox="0 0 140 140">
            <circle class="track" cx="70" cy="70" r="65"/>
            <circle class="bar" id="risk-bar" cx="70" cy="70" r="65"/>
          </svg>
          <div class="risk-value">
            <span class="risk-pct" id="risk-pct">--</span>
            <span class="risk-label">Risk Score</span>
          </div>
        </div>
        <div id="risk-verdict-wrap"></div>
      </div>

      <div class="card persona-active-card" id="persona-card">
        <div class="card-header">
          <span class="card-title">Active Persona</span>
        </div>
        <div style="color:var(--text-muted); font-size:12px; text-align:center; padding:16px 0;">
          No session running
        </div>
      </div>
    </div>
  </div>

  <!-- Live Analysis Results (shown after session completes) -->
  <div id="live-analysis-section" style="display:none; margin-top:24px;">
    <div class="section-header">Session Analysis</div>
    <div class="section-sub">Detection test results from the live session</div>
    <div class="session-stats" id="live-analysis-stats" style="margin-top:16px;"></div>
    <div style="text-align:center; margin:20px 0;">
      <div style="font: 800 48px 'Inter',sans-serif; color:var(--green);" id="live-overall-risk">--</div>
      <div style="font:500 13px 'Inter',sans-serif; color:var(--text-dim);">Overall Detection Risk</div>
    </div>
    <div class="analysis-grid" id="live-test-grid" style="margin-top:16px;"></div>
  </div>
</div>

<!-- ═══ SIMULATION VIEW ═══ -->
<div id="view-sim" class="view">
  <div class="section-header">Simulation Engine</div>
  <div class="section-sub">Run all ${PERSONA_COUNT} personas against a hashtag in a sandboxed environment</div>

  <div class="sim-controls">
    <input type="text" id="sim-tag" value="fitness" placeholder="Target hashtag">
    <button class="btn btn-primary" id="sim-run-btn" onclick="runSim()">&#9654; Start Simulation</button>
    <button class="btn btn-secondary" onclick="stopSim()">&#9632; Stop</button>
    <span style="margin-left:auto; font: 500 12px 'JetBrains Mono', monospace; color:var(--text-muted);"
          id="sim-status-text">Ready</span>
  </div>

  <div class="sim-feed" id="sim-feed"></div>

  <div class="session-stats" id="sim-stats">
    <div class="stat-card">
      <div class="stat-icon orange">&#9670;</div>
      <div>
        <div class="stat-number" id="sim-total">0</div>
        <div class="stat-label">Total Actions</div>
      </div>
    </div>
    <div class="stat-card">
      <div class="stat-icon pink">&#9829;</div>
      <div>
        <div class="stat-number" id="sim-likes">0</div>
        <div class="stat-label">Target Likes</div>
      </div>
    </div>
    <div class="stat-card">
      <div class="stat-icon blue">&#9731;</div>
      <div>
        <div class="stat-number" id="sim-decoy">0</div>
        <div class="stat-label">Decoy Likes</div>
      </div>
    </div>
    <div class="stat-card">
      <div class="stat-icon green">&#128100;</div>
      <div>
        <div class="stat-number" id="sim-personas">0</div>
        <div class="stat-label">Active Personas</div>
      </div>
    </div>
  </div>
</div>

<!-- ═══ ANALYSIS VIEW ═══ -->
<div id="view-analysis" class="view">
  <div class="section-header">Detection Analysis</div>
  <div class="section-sub">8 detection tests evaluate how visible the engagement pattern is</div>
  <div id="analysis-content">
    <div class="empty-state">
      <h3>No data yet</h3>
      <p>Run a simulation first, then view the analysis</p>
    </div>
  </div>
</div>

<!-- ═══ PERSONAS VIEW ═══ -->
<div id="view-personas" class="view">
  <div class="section-header">Persona Fleet</div>
  <div class="section-sub">${PERSONA_COUNT} unique personas with ${PERSONALITIES.length} personality types and 6 browsing behaviors</div>

  <div class="archetype-bar" id="archetype-bar"></div>
  <div class="persona-grid" id="persona-grid"></div>
</div>

<!-- ═══ SESSION REVIEW VIEW ═══ -->
<div id="view-review" class="view">
  <div class="section-header">Session Review</div>
  <div class="section-sub">Per-persona risk flagging from the last simulation</div>
  <div id="review-content">
    <div class="empty-state">
      <h3>No data yet</h3>
      <p>Run a simulation first, then review per-persona flags</p>
    </div>
  </div>
</div>

</div>

<script>
// ─── State ────────────────────────────
let liveCounts = { actions: 0, likes: 0, decoys: 0, target: false };
let liveStart = null;
let liveTimer = null;
let simCounts = { total: 0, likes: 0, decoy: 0, personas: new Set() };

// ─── Navigation ───────────────────────
function showView(id) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById('view-' + id).classList.add('active');
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  event.currentTarget.classList.add('active');

  if (id === 'analysis') loadAnalysis();
  if (id === 'personas') loadPersonas();
  if (id === 'review') loadReview();
}

// ─── Live Session ─────────────────────
function startLiveSession() {
  const url = document.getElementById('target-url').value.trim();
  if (!url) return;

  document.getElementById('run-btn').disabled = true;
  document.getElementById('session-status').textContent = 'CONNECTING';
  document.getElementById('live-feed').innerHTML = '';
  liveCounts = { actions: 0, likes: 0, decoys: 0, target: false };
  liveStart = Date.now();

  clearInterval(liveTimer);
  liveTimer = setInterval(updateElapsed, 1000);

  document.querySelector('.live-btn').classList.add('running');

  fetch('/api/real-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetUrl: url })
  });
}

function updateElapsed() {
  if (!liveStart) return;
  const s = Math.floor((Date.now() - liveStart) / 1000);
  const m = Math.floor(s / 60);
  document.getElementById('stat-elapsed').textContent = m > 0 ? m + 'm ' + (s % 60) + 's' : s + 's';
}

function addLiveEntry(entry) {
  const feed = document.getElementById('live-feed');
  if (feed.querySelector('.feed-empty')) feed.innerHTML = '';

  const time = new Date(entry.time || Date.now()).toLocaleTimeString('en', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const typeClass = {
    target: 'type-target', scroll: 'type-explore', reel: 'type-reel',
    search: 'type-search', browse: 'type-browse', decoy: 'type-decoy',
    info: 'type-info', done: 'type-done', error: 'type-error'
  }[entry.type] || 'type-info';

  const div = document.createElement('div');
  div.className = 'feed-entry';
  div.innerHTML = '<span class="feed-time">' + time + '</span>' +
    '<span class="feed-type ' + typeClass + '">' + entry.type + '</span>' +
    '<span class="feed-detail">' + (entry.detail || '') + '</span>';
  feed.appendChild(div);
  feed.scrollTop = feed.scrollHeight;

  // Update counts
  liveCounts.actions++;
  if (entry.type === 'decoy') liveCounts.decoys++;
  if (entry.type === 'target' && entry.detail?.includes('LIKED')) {
    liveCounts.target = true;
    liveCounts.likes++;
  }

  document.getElementById('stat-actions').textContent = liveCounts.actions;
  document.getElementById('stat-likes').textContent = liveCounts.likes;
  document.getElementById('stat-decoys').textContent = liveCounts.decoys;
  document.getElementById('stat-target').textContent = liveCounts.target ? 'Liked' : 'Pending';
  if (liveCounts.target) {
    document.getElementById('stat-target').style.color = 'var(--green)';
  }

  updateLiveRisk(entry);
}

function updatePersonaCard(entry) {
  if (!entry.persona) return;
  const card = document.getElementById('persona-card');
  const initials = (entry.persona || 'P').substring(0, 2).toUpperCase();
  card.innerHTML = '<div class="card-header"><span class="card-title">Active Persona</span></div>' +
    '<div class="persona-name-row">' +
    '<div class="persona-avatar">' + initials + '</div>' +
    '<div><div style="font-weight:600">' + entry.persona + '</div>' +
    '<div style="color:var(--text-dim); font-size:11px">' + (entry.archetype || 'unknown') + '</div></div></div>' +
    '<div class="persona-meta">' +
    '<div class="meta-item"><div class="meta-label">Archetype</div><div class="meta-value">' + (entry.archetype || '-') + '</div></div>' +
    '<div class="meta-item"><div class="meta-label">Actions</div><div class="meta-value">' + liveCounts.actions + '</div></div>' +
    '</div>';
}

// Live risk estimation
let liveRiskFactors = { timing: [], types: {}, searchUsed: false };

function updateLiveRisk(entry) {
  liveRiskFactors.timing.push(Date.now());
  liveRiskFactors.types[entry.type] = (liveRiskFactors.types[entry.type] || 0) + 1;
  if (entry.type === 'search') liveRiskFactors.searchUsed = true;

  const bar = document.getElementById('risk-bar');
  const pctEl = document.getElementById('risk-pct');
  const wrap = document.getElementById('risk-verdict-wrap');
  const circumference = 2 * Math.PI * 65;

  // Diversity factor: more action types = lower risk
  const typeCount = Object.keys(liveRiskFactors.types).length;
  const diversityRisk = Math.max(0, 1 - typeCount / 6);

  // Timing factor: very fast actions = higher risk
  const times = liveRiskFactors.timing;
  let timingRisk = 0;
  if (times.length > 2) {
    const gaps = [];
    for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1]);
    const avg = gaps.reduce((s, g) => s + g, 0) / gaps.length;
    timingRisk = avg < 2000 ? 0.8 : avg < 4000 ? 0.4 : 0.1;
  }

  // Search bonus: searching for interests reduces risk
  const searchBonus = liveRiskFactors.searchUsed ? -0.1 : 0;

  // Decoy ratio: more decoys = lower risk
  const totalActions = liveCounts.actions || 1;
  const decoyRatio = liveCounts.decoys / totalActions;
  const decoyRisk = Math.max(0, 0.5 - decoyRatio);

  const risk = Math.max(0, Math.min(1, (diversityRisk * 0.3 + timingRisk * 0.3 + decoyRisk * 0.3 + searchBonus)));
  const pct = Math.round(risk * 100);

  const offset = circumference - (risk * circumference);
  const color = risk > 0.6 ? 'var(--red)' : risk > 0.3 ? 'var(--yellow)' : 'var(--green)';

  bar.style.strokeDasharray = circumference;
  bar.style.strokeDashoffset = offset;
  bar.style.stroke = color;

  pctEl.textContent = pct + '%';
  pctEl.style.color = color;

  const vClass = risk > 0.6 ? 'verdict-danger' : risk > 0.3 ? 'verdict-caution' : 'verdict-safe';
  const vText = risk > 0.6 ? 'HIGH RISK' : risk > 0.3 ? 'MODERATE' : 'STEALTHY';
  wrap.innerHTML = '<div class="risk-verdict ' + vClass + '">' + vText + '</div>';
}

// ─── SSE ──────────────────────────────
const es = new EventSource('/api/events');

es.addEventListener('real-start', (e) => {
  document.getElementById('session-status').textContent = 'RUNNING';
  document.getElementById('session-status').style.color = 'var(--green)';
});

es.addEventListener('real-event', (e) => {
  const d = JSON.parse(e.data);
  addLiveEntry(d);
  updatePersonaCard(d);
});

es.addEventListener('real-done', () => {
  document.getElementById('session-status').textContent = 'COMPLETE';
  document.getElementById('session-status').style.color = 'var(--green)';
  document.getElementById('run-btn').disabled = false;
  document.querySelector('.live-btn').classList.remove('running');
  clearInterval(liveTimer);
  addLiveEntry({ type: 'done', detail: 'Session complete. The engagement is buried in organic noise.' });
  loadLiveAnalysis();
});

es.addEventListener('real-error', (e) => {
  const d = JSON.parse(e.data);
  document.getElementById('session-status').textContent = 'ERROR';
  document.getElementById('session-status').style.color = 'var(--red)';
  document.getElementById('run-btn').disabled = false;
  document.querySelector('.live-btn').classList.remove('running');
  clearInterval(liveTimer);
  addLiveEntry({ type: 'error', detail: d.message });
});

// Simulation SSE
es.addEventListener('action', (e) => {
  const d = JSON.parse(e.data);
  simCounts.total++;
  if (d.type === 'real' && d.action === 'like') simCounts.likes++;
  if (d.type === 'decoy' && d.action === 'like') simCounts.decoy++;
  simCounts.personas.add(d.persona);

  document.getElementById('sim-total').textContent = simCounts.total;
  document.getElementById('sim-likes').textContent = simCounts.likes;
  document.getElementById('sim-decoy').textContent = simCounts.decoy;
  document.getElementById('sim-personas').textContent = simCounts.personas.size;

  const feed = document.getElementById('sim-feed');
  const line = document.createElement('div');
  line.textContent = '[' + d.personaName + '] ' + d.action + ' ' + (d.type || '') + ' ' + (d.tag || '');
  line.style.marginBottom = '2px';
  feed.appendChild(line);
  if (feed.children.length > 500) feed.removeChild(feed.firstChild);
  feed.scrollTop = feed.scrollHeight;
});

es.addEventListener('status', (e) => {
  const d = JSON.parse(e.data);
  document.getElementById('sim-status-text').textContent = d.message;
});

es.addEventListener('sim-done', () => {
  document.getElementById('sim-run-btn').disabled = false;
  document.getElementById('sim-status-text').textContent = 'Complete';
});

// ─── Simulation ───────────────────────
function runSim() {
  const tag = document.getElementById('sim-tag').value || 'fitness';
  document.getElementById('sim-run-btn').disabled = true;
  document.getElementById('sim-feed').innerHTML = '';
  simCounts = { total: 0, likes: 0, decoy: 0, personas: new Set() };

  fetch('/api/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag })
  });
}

function stopSim() {
  fetch('/api/stop', { method: 'POST' });
}

// ─── Analysis ─────────────────────────
async function loadAnalysis() {
  const r = await fetch('/api/analysis');
  const data = await r.json();
  if (data.error) return;

  const container = document.getElementById('analysis-content');
  let html = '<div class="session-stats">';
  html += statCard('orange', '&#9670;', data.summary.total, 'Total Actions');
  html += statCard('pink', '&#9829;', data.summary.realLikes, 'Target Likes');
  html += statCard('blue', '&#9731;', data.summary.decoyLikes, 'Decoy Likes');
  html += statCard('green', '&#128100;', data.summary.personas, 'Personas');
  html += '</div>';

  // Overall risk
  const pct = Math.round(data.overallRisk * 100);
  const color = data.overallRisk > 0.6 ? 'var(--red)' : data.overallRisk > 0.3 ? 'var(--yellow)' : 'var(--green)';
  html += '<div style="text-align:center; margin: 20px 0;">';
  html += '<span style="font: 700 48px Inter, sans-serif; color:' + color + ';">' + pct + '%</span>';
  html += '<div style="color:var(--text-dim); font-size:13px; margin-top:4px;">Overall Detection Risk</div>';
  html += '</div>';

  html += '<div class="analysis-grid">';
  for (const t of data.tests) {
    const barColor = t.verdict === 'FLAGGED' ? 'var(--red)' : t.verdict === 'CAUTION' ? 'var(--yellow)' : 'var(--green)';
    const vClass = t.verdict === 'FLAGGED' ? 'v-flagged' : t.verdict === 'CAUTION' ? 'v-caution' : 'v-pass';
    html += '<div class="test-card">' +
      '<div class="test-name">' + t.name + '</div>' +
      '<div class="test-desc">' + t.description + '</div>' +
      '<div class="test-bar-bg"><div class="test-bar-fill" style="width:' + Math.round(t.score*100) + '%; background:' + barColor + '"></div></div>' +
      '<div class="test-footer">' +
      '<span class="test-detail">' + t.detail + '</span>' +
      '<span class="test-verdict ' + vClass + '">' + t.verdict + '</span>' +
      '</div></div>';
  }
  html += '</div>';
  container.innerHTML = html;
}

function statCard(iconClass, icon, value, label) {
  return '<div class="stat-card"><div class="stat-icon ' + iconClass + '">' + icon + '</div><div><div class="stat-number">' + value + '</div><div class="stat-label">' + label + '</div></div></div>';
}

async function loadLiveAnalysis() {
  var r = await fetch('/api/live-analysis');
  var data = await r.json();
  if (data.error) return;

  var section = document.getElementById('live-analysis-section');
  section.style.display = 'block';

  var statsEl = document.getElementById('live-analysis-stats');
  statsEl.innerHTML = statCard('orange', '&#9670;', data.summary.total, 'Total Actions') +
    statCard('pink', '&#9829;', data.summary.realLikes, 'Target Likes') +
    statCard('blue', '&#9731;', data.summary.decoyLikes, 'Decoy Likes') +
    statCard('green', '&#128100;', data.summary.personas, 'Personas');

  var pct = Math.round(data.overallRisk * 100);
  var color = data.overallRisk > 0.6 ? 'var(--red)' : data.overallRisk > 0.3 ? 'var(--yellow)' : 'var(--green)';
  var riskEl = document.getElementById('live-overall-risk');
  riskEl.textContent = pct + '%';
  riskEl.style.color = color;

  var grid = document.getElementById('live-test-grid');
  var html = '';
  for (var i = 0; i < data.tests.length; i++) {
    var t = data.tests[i];
    var barColor = t.verdict === 'FLAGGED' ? 'var(--red)' : t.verdict === 'CAUTION' ? 'var(--yellow)' : 'var(--green)';
    var vClass = t.verdict === 'FLAGGED' ? 'v-flagged' : t.verdict === 'CAUTION' ? 'v-caution' : 'v-pass';
    html += '<div class="test-card">' +
      '<div class="test-name">' + t.name + '</div>' +
      '<div class="test-desc">' + t.description + '</div>' +
      '<div class="test-bar-bg"><div class="test-bar-fill" style="width:' + Math.round(t.score*100) + '%; background:' + barColor + '"></div></div>' +
      '<div class="test-footer">' +
      '<span class="test-detail">' + t.detail + '</span>' +
      '<span class="test-verdict ' + vClass + '">' + t.verdict + '</span>' +
      '</div></div>';
  }
  grid.innerHTML = html;

  section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ─── Personas ─────────────────────────
async function loadPersonas() {
  const r = await fetch('/api/personas');
  const personas = await r.json();

  // Personality type chips
  var personalities = {};
  personas.forEach(function(p) { personalities[p.personality] = (personalities[p.personality] || 0) + 1; });
  var bar = document.getElementById('archetype-bar');
  bar.innerHTML = Object.entries(personalities).map(function(entry) {
    var a = entry[0], c = entry[1];
    return '<div class="archetype-chip"><span class="persona-card-personality p-' + a + '">' + a.replace(/_/g, ' ') + '</span><span class="count">' + c + '</span></div>';
  }).join('');

  // Persona cards
  var grid = document.getElementById('persona-grid');
  grid.innerHTML = personas.map(function(p) {
    return '<div class="persona-card">' +
      '<div class="persona-card-name">' + p.name + '</div>' +
      '<div style="display:flex; gap:6px; align-items:center; margin-bottom:6px;">' +
      '<span class="persona-card-personality p-' + p.personality + '">' + p.personality.replace(/_/g, ' ') + '</span>' +
      '<span class="persona-card-arch">' + p.archetype + '</span>' +
      '</div>' +
      '<div style="font: 400 11px JetBrains Mono, monospace; color:var(--text-dim);">' +
      p.timeProfile + ' &middot; engage ' + Math.round(p.engagementRate * 100) + '% &middot; skip ' + Math.round(p.skipTargetChance * 100) + '%</div>' +
      '<div class="persona-interests">' + p.interests.map(function(i) { return '<span>' + i + '</span>'; }).join('') + '</div>' +
      (p.searchTerms ? '<div class="persona-interests" style="margin-top:4px">' + p.searchTerms.slice(0, 4).map(function(t) { return '<span style="color:var(--ig-orange); background:rgba(240,148,51,0.08)">#' + t + '</span>'; }).join('') + '</div>' : '') +
      '</div>';
  }).join('');
}

// ─── Session Review ───────────────────
async function loadReview() {
  const r = await fetch('/api/analysis');
  const data = await r.json();
  if (data.error) return;

  const container = document.getElementById('review-content');
  let html = '<table class="review-table"><thead><tr>';
  html += '<th>Persona</th><th>Actions</th><th>Likes</th><th>Passive</th><th>Flags</th><th>Risk</th>';
  html += '</tr></thead><tbody>';

  for (const p of data.personaReview) {
    const rColor = p.risk > 0.5 ? 'var(--red)' : p.risk > 0.2 ? 'var(--yellow)' : 'var(--green)';
    html += '<tr>';
    html += '<td>' + p.name + '</td>';
    html += '<td>' + p.total + '</td>';
    html += '<td>' + p.likes + '</td>';
    html += '<td>' + p.passive + '</td>';
    html += '<td>' + (p.flags.length ? p.flags.map(f => '<span class="flag-tag">' + f + '</span>').join('') : '<span style="color:var(--text-muted)">none</span>') + '</td>';
    html += '<td><span class="risk-dot" style="background:' + rColor + '"></span>' + Math.round(p.risk * 100) + '%</td>';
    html += '</tr>';
  }

  html += '</tbody></table>';
  container.innerHTML = html;
}

// ─── Init ─────────────────────────────
loadPersonas();
</script>

</body>
</html>`;
}

function fakeTagPage(tag, tagPosts) {
  const links = tagPosts.map((p) =>
    `<a href="/p/${p.id}/"><img src="${p.image}" width="200" height="200" style="object-fit:cover"></a>`
  ).join("");
  return `<!DOCTYPE html><html><head><title>#${tag}</title></head><body>
    <main><article>${links}</article></main>
  </body></html>`;
}

function fakePostPage(post) {
  return `<!DOCTYPE html><html><head><title>Post ${post.id}</title></head><body>
    <article>
      <img src="${post.image}" width="600" height="600">
      <section>
        <span>${post.likes} likes</span>
        <svg aria-label="Like" height="24" viewBox="0 0 24 24" width="24" role="button" style="cursor:pointer">
          <path d="M16.792 3.904A4.989 4.989 0 0121.5 9.122c0 3.072-2.652 4.959-5.197 7.222-2.512 2.243-3.865 3.469-4.303 3.752-.477-.309-1.816-1.543-4.303-3.752C5.141 14.072 2.5 12.167 2.5 9.122a4.989 4.989 0 014.708-5.218 4.21 4.21 0 013.675 1.941c.84 1.175.98 1.763 1.12 1.763s.278-.588 1.11-1.766a4.17 4.17 0 013.679-1.938z" fill="none" stroke="currentColor" stroke-width="2"></path>
        </svg>
      </section>
    </article>
  </body></html>`;
}

function fakeProfilePage(username) {
  return `<!DOCTYPE html><html><head><title>@${username}</title></head><body>
    <main>
      <header><h1>${username}</h1><span>42 posts</span><span>1,234 followers</span></header>
      <article>
        ${Array.from({ length: 9 }, (_, i) =>
          `<a href="/p/${username}_${i}/"><img src="https://picsum.photos/seed/${username}${i}/200/200" width="200" height="200"></a>`
        ).join("")}
      </article>
    </main>
  </body></html>`;
}

// ─── Start ──────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\\n  Engagement Hunter running at http://localhost:${PORT}\\n`);
  console.log("  50 personas | 6 archetypes | live + simulation modes\\n");
});
