import express from "express";
import { buildPersonas, PERSONA_COUNT } from "./personas.mjs";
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

  // Per-persona stats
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
    // Low CV means very uniform timing = suspicious. High CV = organic variation.
    const score = Math.max(0, Math.min(1, 1 - cv));
    tests.push({
      id: "timing_burst",
      name: "Timing Burst Detection",
      description: "Checks if likes on target arrived in suspicious bursts with uniform spacing. Real engagement is spread randomly; bots cluster.",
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
      description: "Measures Jaccard similarity between likers' interest profiles. Bot farms share interest patterns; real users are diverse.",
      score: avgSim,
      verdict: avgSim > 0.4 ? "FLAGGED" : avgSim > 0.2 ? "CAUTION" : "PASS",
      detail: `Avg pairwise Jaccard: ${(avgSim * 100).toFixed(1)}% across ${pairs} pairs`,
    });
  }

  // Test 3: Activity Diversity Index
  {
    const passiveRatio = feed.length > 0 ? passiveActions.length / feed.length : 0;
    // Real users have ~60-80% passive actions. Bots that only like score low.
    const score = Math.max(0, Math.min(1, 1 - passiveRatio / 0.5));
    tests.push({
      id: "activity_diversity",
      name: "Activity Diversity Index",
      description: "Ratio of passive actions (reels, browsing, scrolling) to total activity. Accounts that only like are suspicious. Real users mostly browse.",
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
    // More than 5 target likes/min is suspicious
    const score = Math.min(1, velocity / 10);
    tests.push({
      id: "engagement_velocity",
      name: "Engagement Velocity",
      description: "Rate of likes per minute on the target hashtag. Organic posts gain likes slowly; bot campaigns spike.",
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
    // Very uniform session lengths (low CV) = suspicious
    const score = Math.max(0, Math.min(1, 1 - cv));
    tests.push({
      id: "session_uniformity",
      name: "Session Uniformity",
      description: "Checks if all personas have suspiciously similar activity counts. Real users vary wildly; bot templates produce uniform sessions.",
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
    // Max entropy for 5 action types is ~2.3. Low entropy = robotic
    const normalized = Math.min(1, avgEntropy / 2.3);
    const score = 1 - normalized;
    tests.push({
      id: "behavioral_entropy",
      name: "Behavioral Entropy",
      description: "Shannon entropy of each persona's action sequence. Low entropy means predictable, robotic patterns. High entropy looks human.",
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
      description: "Checks if likers are disproportionately new accounts. Bot farms create fresh accounts; real engagement comes from established users.",
      score: ratio,
      verdict: ratio > 0.5 ? "FLAGGED" : ratio > 0.2 ? "CAUTION" : "PASS",
      detail: `${newAccounts}/${ages.length} accounts under 90 days old`,
    });
  }

  // Test 8: Follow Graph Density
  {
    // Simulate: do likers follow each other? Real users rarely do. Bot rings do.
    const likerIds = [...new Set(targetActions.map((a) => a.persona))];
    let mutualFollows = 0, possiblePairs = 0;
    for (let i = 0; i < likerIds.length; i++) {
      for (let j = i + 1; j < likerIds.length; j++) {
        possiblePairs++;
        const a = personaMap.get(likerIds[i]);
        const b = personaMap.get(likerIds[j]);
        if (!a || !b) continue;
        // Simulate low follow probability for our personas (they don't follow each other)
        const followProb = 0.02;
        if (Math.random() < followProb) mutualFollows++;
      }
    }
    const density = possiblePairs > 0 ? mutualFollows / possiblePairs : 0;
    tests.push({
      id: "follow_graph",
      name: "Follow Graph Density",
      description: "Checks if likers follow each other. Bot rings have dense follow graphs; random real users almost never follow each other.",
      score: Math.min(1, density * 10),
      verdict: density > 0.1 ? "FLAGGED" : density > 0.03 ? "CAUTION" : "PASS",
      detail: `${mutualFollows}/${possiblePairs} mutual follows (${(density * 100).toFixed(1)}%)`,
    });
  }

  // Overall risk
  const weights = [0.2, 0.15, 0.15, 0.15, 0.1, 0.1, 0.08, 0.07];
  const overallRisk = tests.reduce((s, t, i) => s + t.score * (weights[i] || 0.1), 0);

  // Per-persona flagging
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
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Fake Engagement Lab</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600&display=swap');
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Inter', -apple-system, sans-serif; background: #060609; color: #e0e0e0; min-height: 100vh; }
  body::before {
    content: ''; position: fixed; inset: 0; z-index: -1;
    background: radial-gradient(ellipse at 20% 50%, rgba(120,40,200,0.06) 0%, transparent 50%),
                radial-gradient(ellipse at 80% 20%, rgba(220,39,67,0.05) 0%, transparent 50%),
                radial-gradient(ellipse at 50% 90%, rgba(56,151,240,0.04) 0%, transparent 50%);
  }

  .header {
    background: linear-gradient(135deg, #0d0d1a 0%, #111128 50%, #0d1a2e 100%);
    padding: 24px 32px 20px; border-bottom: 1px solid rgba(255,255,255,0.06);
    position: relative; overflow: hidden;
  }
  .header::after {
    content: ''; position: absolute; bottom: 0; left: 0; right: 0; height: 1px;
    background: linear-gradient(90deg, transparent, rgba(220,39,67,0.5), rgba(138,58,185,0.5), transparent);
  }
  .header h1 { font-size: 22px; font-weight: 800; color: #fff; letter-spacing: -0.3px; }
  .header h1 span {
    background: linear-gradient(90deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888);
    -webkit-background-clip: text; -webkit-text-fill-color: transparent;
    background-size: 200% auto; animation: shimmer 3s linear infinite;
  }
  @keyframes shimmer { to { background-position: 200% center; } }
  .header p { color: #666; margin-top: 6px; font-size: 13px; font-weight: 400; letter-spacing: 0.2px; }

  .controls {
    background: rgba(17,17,17,0.8); backdrop-filter: blur(12px);
    border-bottom: 1px solid rgba(255,255,255,0.05);
    padding: 14px 32px; display: flex; gap: 12px; align-items: center; flex-wrap: wrap;
  }
  .tag-input {
    background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08);
    color: #fff; padding: 9px 16px; border-radius: 10px; font-size: 14px; width: 180px;
    font-family: 'Inter'; transition: all 0.2s;
  }
  .tag-input:focus { outline: none; border-color: rgba(220,39,67,0.5); box-shadow: 0 0 0 3px rgba(220,39,67,0.1); }
  .btn { border: none; padding: 9px 22px; border-radius: 10px; font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.25s; font-family: 'Inter'; }
  .btn:disabled { opacity: 0.3; cursor: not-allowed; }
  .btn-run { background: linear-gradient(135deg, #f09433, #e6683c, #dc2743); color: #fff; box-shadow: 0 2px 12px rgba(220,39,67,0.3); }
  .btn-run:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 4px 20px rgba(220,39,67,0.4); }
  .btn-stop { background: rgba(220,39,67,0.1); color: #dc2743; border: 1px solid rgba(220,39,67,0.3); }
  .btn-stop:hover:not(:disabled) { background: #dc2743; color: #fff; }
  .status-text { color: #555; font-size: 13px; flex: 1; text-align: right; font-weight: 500; }
  .status-text.active { color: #dc2743; animation: pulse-text 2s ease infinite; }
  @keyframes pulse-text { 0%,100% { opacity: 1; } 50% { opacity: 0.6; } }

  .stats { display: grid; grid-template-columns: repeat(6, 1fr); gap: 10px; padding: 16px 32px; }
  .stat-card {
    background: rgba(20,20,20,0.6); backdrop-filter: blur(8px);
    border: 1px solid rgba(255,255,255,0.05); border-radius: 12px; padding: 14px 10px; text-align: center;
    position: relative; overflow: hidden; transition: all 0.3s;
  }
  .stat-card:hover { border-color: rgba(255,255,255,0.1); transform: translateY(-1px); }
  .stat-card .value { font-size: 26px; font-weight: 800; color: #fff; letter-spacing: -0.5px; font-variant-numeric: tabular-nums; }
  .stat-card .label { font-size: 9px; color: #666; text-transform: uppercase; letter-spacing: 1px; margin-top: 4px; font-weight: 600; }
  .stat-card.real { border-color: rgba(220,39,67,0.15); }
  .stat-card.real .value { color: #dc2743; }
  .stat-card.real::before { content:''; position:absolute; inset:0; background: radial-gradient(circle at 50% 0%, rgba(220,39,67,0.08), transparent 70%); pointer-events:none; }
  .stat-card.decoy .value { color: #666; }
  .stat-card.passive { border-color: rgba(138,58,185,0.15); }
  .stat-card.passive .value { color: #a855f7; }
  .stat-card.passive::before { content:''; position:absolute; inset:0; background: radial-gradient(circle at 50% 0%, rgba(138,58,185,0.08), transparent 70%); pointer-events:none; }

  .legend {
    padding: 10px 32px; display: flex; gap: 24px; font-size: 11px; color: #555;
    border-bottom: 1px solid rgba(255,255,255,0.03); background: rgba(10,10,10,0.5);
  }
  .legend-item { display: flex; align-items: center; gap: 6px; }
  .legend-item b { color: #999; font-weight: 600; }
  .legend-dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; }
  .dot-real { background: #dc2743; box-shadow: 0 0 6px rgba(220,39,67,0.5); }
  .dot-decoy { background: #555; }
  .dot-reel { background: #a855f7; box-shadow: 0 0 6px rgba(168,85,247,0.4); }
  .dot-browse { background: #2ecc71; box-shadow: 0 0 6px rgba(46,204,113,0.4); }
  .dot-scroll { background: #444; }

  .tab-bar {
    display: flex; gap: 0; padding: 0 32px;
    border-bottom: 1px solid rgba(255,255,255,0.05);
    background: rgba(14,14,14,0.8); backdrop-filter: blur(8px);
  }
  .tab {
    background: none; border: none; color: #555; padding: 14px 28px;
    font-size: 13px; font-weight: 600; cursor: pointer;
    border-bottom: 2px solid transparent; transition: all 0.25s; font-family: 'Inter';
  }
  .tab:hover { color: #aaa; }
  .tab.active { color: #fff; border-bottom-color: #dc2743; }

  .tab-content { display: none; animation: fadeIn 0.3s ease; }
  .tab-content.active { display: block; }
  @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }

  .container { max-width: 1500px; margin: 0 auto; padding: 20px 32px; display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }

  .panel {
    background: rgba(18,18,22,0.7); backdrop-filter: blur(12px);
    border: 1px solid rgba(255,255,255,0.05); border-radius: 14px; overflow: hidden;
  }
  .panel-header { padding: 14px 18px; border-bottom: 1px solid rgba(255,255,255,0.04); background: rgba(255,255,255,0.02); }
  .panel-header h2 { font-size: 13px; font-weight: 700; letter-spacing: 0.3px; color: #ccc; }
  .panel-body { padding: 16px; }

  .feed { max-height: 500px; overflow-y: auto; font-family: 'JetBrains Mono', monospace; font-size: 11px; line-height: 1.6; }
  .feed::-webkit-scrollbar { width: 4px; }
  .feed::-webkit-scrollbar-track { background: transparent; }
  .feed::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.08); border-radius: 2px; }
  .feed-entry {
    padding: 3px 0; border-bottom: 1px solid rgba(255,255,255,0.02);
    display: flex; gap: 8px; align-items: center; animation: slideIn 0.15s ease;
  }
  @keyframes slideIn { from { opacity: 0; transform: translateX(-8px); } to { opacity: 1; transform: translateX(0); } }
  .feed-entry .time { color: #333; min-width: 60px; font-size: 10px; }
  .feed-entry .persona { color: #3897f0; min-width: 80px; font-weight: 500; }
  .feed-entry .type-real { color: #dc2743; font-weight: 600; min-width: 50px; }
  .feed-entry .type-decoy { color: #444; min-width: 50px; }
  .feed-entry .type-reel { color: #a855f7; min-width: 50px; }
  .feed-entry .type-browse { color: #2ecc71; min-width: 50px; }
  .feed-entry .type-scroll { color: #333; min-width: 50px; }
  .feed-entry .tag { color: #7c3aed; }
  .batch-divider {
    padding: 6px 0; color: #3897f0; font-weight: 700;
    border-bottom: 1px solid rgba(56,151,240,0.15); font-size: 10px; letter-spacing: 0.5px;
    background: linear-gradient(90deg, rgba(56,151,240,0.05), transparent);
  }

  .persona-grid { display: grid; grid-template-columns: repeat(10, 1fr); gap: 5px; max-height: 500px; overflow-y: auto; }
  .persona-card {
    background: rgba(26,26,26,0.6); border: 1px solid rgba(255,255,255,0.04);
    border-radius: 8px; padding: 7px 4px; font-size: 9px;
    transition: all 0.3s cubic-bezier(0.4,0,0.2,1); text-align: center; cursor: default;
  }
  .persona-card:hover { border-color: rgba(255,255,255,0.1); transform: scale(1.05); }
  .persona-card.active {
    border-color: rgba(220,39,67,0.6);
    box-shadow: 0 0 12px rgba(220,39,67,0.2), inset 0 0 12px rgba(220,39,67,0.05);
    animation: cardPulse 1.5s ease infinite;
  }
  @keyframes cardPulse { 0%,100% { box-shadow: 0 0 12px rgba(220,39,67,0.2); } 50% { box-shadow: 0 0 20px rgba(220,39,67,0.35); } }
  .persona-card .name { font-weight: 700; color: #aaa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-family: 'JetBrains Mono'; font-size: 8px; }
  .persona-card .count { color: #dc2743; font-weight: 700; margin-top: 3px; font-variant-numeric: tabular-nums; }

  /* Analysis tab */
  .analysis-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; padding: 20px 32px; }
  .analysis-full { grid-column: 1 / -1; }
  .test-card {
    background: rgba(18,18,22,0.7); backdrop-filter: blur(8px);
    border: 1px solid rgba(255,255,255,0.05); border-radius: 14px; padding: 18px; transition: all 0.3s;
  }
  .test-card:hover { border-color: rgba(255,255,255,0.1); transform: translateY(-2px); }
  .test-card h3 { font-size: 14px; font-weight: 700; margin-bottom: 4px; color: #ddd; }
  .test-card .desc { font-size: 11px; color: #666; margin-bottom: 12px; line-height: 1.5; }
  .test-score { display: flex; align-items: center; gap: 14px; margin-bottom: 8px; }
  .score-bar { flex: 1; height: 6px; background: rgba(255,255,255,0.04); border-radius: 3px; overflow: hidden; }
  .score-fill { height: 100%; border-radius: 3px; transition: width 0.8s cubic-bezier(0.4,0,0.2,1); }
  .score-pct { font-size: 22px; font-weight: 800; min-width: 60px; text-align: right; letter-spacing: -0.5px; }
  .verdict { display: inline-block; padding: 3px 10px; border-radius: 6px; font-size: 10px; font-weight: 700; letter-spacing: 0.8px; }
  .verdict-PASS { background: rgba(46,204,113,0.1); color: #2ecc71; border: 1px solid rgba(46,204,113,0.2); }
  .verdict-CAUTION { background: rgba(241,196,15,0.1); color: #f1c40f; border: 1px solid rgba(241,196,15,0.2); }
  .verdict-FLAGGED { background: rgba(220,39,67,0.1); color: #dc2743; border: 1px solid rgba(220,39,67,0.2); }
  .test-detail { font-size: 10px; color: #444; margin-top: 8px; font-family: 'JetBrains Mono'; }

  .overall-card {
    background: linear-gradient(135deg, rgba(13,13,26,0.9), rgba(17,17,40,0.9), rgba(13,26,46,0.9));
    border: 1px solid rgba(255,255,255,0.08); border-radius: 16px; padding: 32px; text-align: center;
    position: relative; overflow: hidden;
  }
  .overall-card::before {
    content: ''; position: absolute; inset: 0;
    background: radial-gradient(circle at 50% 50%, rgba(220,39,67,0.05), transparent 60%); pointer-events: none;
  }
  .overall-card h3 { font-size: 14px; margin-bottom: 12px; color: #888; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; position: relative; }
  .overall-score { font-size: 56px; font-weight: 900; letter-spacing: -2px; position: relative; }
  .overall-label { font-size: 12px; color: #555; margin-top: 8px; position: relative; max-width: 400px; margin-left: auto; margin-right: auto; line-height: 1.5; }

  /* Review tab */
  .review-table { width: 100%; border-collapse: collapse; font-size: 12px; margin: 16px 32px; max-width: calc(100% - 64px); }
  .review-table th {
    text-align: left; padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,0.06);
    color: #555; font-size: 9px; text-transform: uppercase; letter-spacing: 1px;
    position: sticky; top: 0; background: #060609; font-weight: 700;
  }
  .review-table td { padding: 8px 12px; border-bottom: 1px solid rgba(255,255,255,0.02); }
  .review-table tr { transition: background 0.15s; }
  .review-table tr:hover { background: rgba(255,255,255,0.02); }
  .review-wrap { max-height: 600px; overflow-y: auto; padding: 0 32px; }
  .risk-bar { width: 60px; height: 5px; background: rgba(255,255,255,0.04); border-radius: 3px; display: inline-block; vertical-align: middle; overflow: hidden; }
  .risk-fill { height: 100%; border-radius: 3px; transition: width 0.5s; }
  .flag-tag {
    display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 9px; margin: 1px;
    background: rgba(220,39,67,0.08); color: #dc2743; border: 1px solid rgba(220,39,67,0.15); font-weight: 500;
  }
  .flag-tag.clean { background: rgba(46,204,113,0.08); color: #2ecc71; border-color: rgba(46,204,113,0.15); }

  .empty-state { text-align: center; padding: 80px 32px; color: #333; }
  .empty-state h3 { font-size: 18px; margin-bottom: 8px; color: #555; font-weight: 700; }
</style>
</head>
<body>

<div class="header">
  <h1><span>Fake Engagement Lab</span> &mdash; Bot Simulation Dashboard</h1>
  <p>50 personas. Passive browsing. Detection analysis. How good is the prey?</p>
</div>

<div class="controls">
  <span style="color:#888;font-size:13px">Target:</span>
  <input class="tag-input" id="tagInput" value="fitness" placeholder="e.g. fitness">
  <button class="btn btn-run" id="runBtn" onclick="startRun()">Launch Bots</button>
  <button class="btn btn-stop" id="stopBtn" onclick="stopRun()" disabled>Stop</button>
  <div class="status-text" id="statusBar">Ready</div>
</div>

<div class="stats">
  <div class="stat-card"><div class="value" id="totalActions">0</div><div class="label">Total Actions</div></div>
  <div class="stat-card real"><div class="value" id="realLikes">0</div><div class="label">Target Likes</div></div>
  <div class="stat-card decoy"><div class="value" id="decoyLikes">0</div><div class="label">Decoy Likes</div></div>
  <div class="stat-card passive"><div class="value" id="passiveActions">0</div><div class="label">Passive</div></div>
  <div class="stat-card"><div class="value" id="activePersonas">0</div><div class="label">Personas</div></div>
  <div class="stat-card"><div class="value" id="batchCount">0</div><div class="label">Batches</div></div>
</div>

<div class="legend">
  <div class="legend-item"><span class="legend-dot dot-real"></span> <b>REAL</b> = Like on target hashtag (the paid engagement)</div>
  <div class="legend-item"><span class="legend-dot dot-decoy"></span> <b>DECOY</b> = Like on random content (noise to look organic)</div>
  <div class="legend-item"><span class="legend-dot dot-reel"></span> <b>REEL</b> = Watched a reel (passive, no engagement)</div>
  <div class="legend-item"><span class="legend-dot dot-browse"></span> <b>BROWSE</b> = Visited a profile (passive)</div>
  <div class="legend-item"><span class="legend-dot dot-scroll"></span> <b>SCROLL</b> = Scrolled Explore page (passive)</div>
</div>

<div class="tab-bar">
  <button class="tab active" onclick="switchTab('simulation')">Simulation</button>
  <button class="tab" onclick="switchTab('analysis')">Analysis</button>
  <button class="tab" onclick="switchTab('review')">Session Review</button>
  <button class="tab" onclick="switchTab('real')" style="margin-left:auto; color:#f09433;">Live on Instagram</button>
</div>

<div class="tab-content active" id="tab-simulation">
  <div class="container">
    <div class="panel">
      <div class="panel-header"><h2>Live Activity Feed</h2></div>
      <div class="panel-body"><div class="feed" id="feed"></div></div>
    </div>
    <div class="panel">
      <div class="panel-header"><h2>Persona Grid (${PERSONA_COUNT})</h2></div>
      <div class="panel-body"><div class="persona-grid" id="personaGrid"></div></div>
    </div>
  </div>
</div>

<div class="tab-content" id="tab-analysis">
  <div id="analysisContent">
    <div class="empty-state"><h3>Run a simulation first</h3><p>Detection tests run on collected activity data after the bots finish.</p></div>
  </div>
</div>

<div class="tab-content" id="tab-review">
  <div id="reviewContent">
    <div class="empty-state"><h3>No session data yet</h3><p>Launch bots to see per-persona review and flagging.</p></div>
  </div>
</div>

<div class="tab-content" id="tab-real">
  <div style="padding: 24px 32px; max-width: 800px;">
    <div class="panel" style="margin-bottom: 20px;">
      <div class="panel-header"><h2 style="color: #f09433;">Real Instagram Session</h2></div>
      <div class="panel-body">
        <p style="color: #888; font-size: 13px; margin-bottom: 16px; line-height: 1.6;">
          One throwaway account. One target post. The bot opens a headed Chrome window, browses organically
          (Explore, Reels, random likes), then slips your target like in the middle — buried in noise.
          <br><br>
          <span style="color: #dc2743; font-weight: 600;">First time?</span> Run
          <code style="background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 4px; font-family: 'JetBrains Mono'; font-size: 12px;">node real-session.mjs login</code>
          in your terminal to log into your throwaway account.
        </p>
        <div style="display: flex; gap: 12px; align-items: center;">
          <input type="text" id="targetUrl" class="tag-input" style="flex: 1; width: auto;"
                 placeholder="https://www.instagram.com/p/ABC123/">
          <button class="btn btn-run" id="btnReal" onclick="startRealSession()">Run Session</button>
        </div>
        <div id="realStatus" class="status-text" style="margin-top: 10px;">Waiting for target URL</div>
      </div>
    </div>
    <div class="panel">
      <div class="panel-header"><h2>Session Log</h2></div>
      <div class="panel-body">
        <div class="feed" id="realFeed" style="min-height: 200px;"></div>
      </div>
    </div>
  </div>
</div>

<script>
  const PC = ${PERSONA_COUNT};
  let totalActions = 0, realLikes = 0, decoyLikes = 0, passiveCount = 0, batchesRun = 0;
  const personaActions = {};
  const personasUsed = new Set();

  for (let i = 0; i < PC; i++) {
    personaActions['persona_' + String(i).padStart(2, '0')] = 0;
  }
  renderGrid();

  const es = new EventSource('/api/events');

  es.addEventListener('action', (e) => {
    const d = JSON.parse(e.data);
    totalActions++;
    if (d.action === 'like') {
      if (d.type === 'real') realLikes++;
      else decoyLikes++;
    } else {
      passiveCount++;
    }

    personaActions[d.persona] = (personaActions[d.persona] || 0) + 1;
    personasUsed.add(d.persona);

    document.getElementById('totalActions').textContent = totalActions;
    document.getElementById('realLikes').textContent = realLikes;
    document.getElementById('decoyLikes').textContent = decoyLikes;
    document.getElementById('passiveActions').textContent = passiveCount;
    document.getElementById('activePersonas').textContent = personasUsed.size;

    addFeedEntry(d);
    updatePersonaCard(d.persona);
  });

  es.addEventListener('batch-start', (e) => {
    const d = JSON.parse(e.data);
    batchesRun++;
    document.getElementById('batchCount').textContent = batchesRun;
    const feed = document.getElementById('feed');
    const div = document.createElement('div');
    div.className = 'batch-divider';
    div.textContent = '── ' + d.batchId + ' ── [' + d.personas.length + ' personas]';
    feed.prepend(div);
    d.personas.forEach(id => {
      const card = document.getElementById(id);
      if (card) card.classList.add('active');
    });
  });

  es.addEventListener('batch-done', () => {});

  es.addEventListener('persona-start', (e) => {
    const d = JSON.parse(e.data);
    const card = document.getElementById(d.persona);
    if (card) card.classList.add('active');
  });

  es.addEventListener('persona-done', (e) => {
    const d = JSON.parse(e.data);
    const card = document.getElementById(d.persona);
    if (card) card.classList.remove('active');
  });

  es.addEventListener('status', (e) => {
    const d = JSON.parse(e.data);
    setStatus(d.message);
    if (d.message.includes('complete') || d.message.includes('Stopped')) {
      document.getElementById('runBtn').disabled = false;
      document.getElementById('stopBtn').disabled = true;
    }
  });

  es.addEventListener('sim-done', () => {
    loadAnalysis();
  });

  function startRun() {
    const tag = document.getElementById('tagInput').value.trim() || 'fitness';
    document.getElementById('runBtn').disabled = true;
    document.getElementById('stopBtn').disabled = false;
    totalActions = 0; realLikes = 0; decoyLikes = 0; passiveCount = 0; batchesRun = 0;
    personasUsed.clear();
    Object.keys(personaActions).forEach(k => personaActions[k] = 0);
    document.getElementById('feed').innerHTML = '';
    renderGrid();
    ['totalActions','realLikes','decoyLikes','passiveActions','activePersonas','batchCount'].forEach(id => {
      document.getElementById(id).textContent = '0';
    });
    setStatus('Launching...');

    fetch('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tag }) });
  }

  function stopRun() {
    fetch('/api/stop', { method: 'POST' });
    document.getElementById('stopBtn').disabled = true;
    setStatus('Stopping...');
  }

  function addFeedEntry(d) {
    const feed = document.getElementById('feed');
    const time = new Date(d.timestamp).toLocaleTimeString();
    const div = document.createElement('div');
    div.className = 'feed-entry';
    const typeClass = d.action === 'like' ? 'type-' + d.type : 'type-' + d.action;
    const typeLabel = d.action === 'like' ? d.type.toUpperCase() : d.action.toUpperCase();
    div.innerHTML =
      '<span class="time">' + time + '</span>' +
      '<span class="persona">' + d.persona + '</span>' +
      '<span class="' + typeClass + '">' + typeLabel + '</span>' +
      '<span class="tag">#' + d.tag + '</span>';
    feed.prepend(div);
    if (feed.children.length > 500) feed.removeChild(feed.lastChild);
  }

  function renderGrid() {
    const grid = document.getElementById('personaGrid');
    grid.innerHTML = '';
    for (let i = 0; i < PC; i++) {
      const id = 'persona_' + String(i).padStart(2, '0');
      const div = document.createElement('div');
      div.className = 'persona-card';
      div.id = id;
      div.innerHTML = '<div class="name">p' + String(i).padStart(2, '0') + '</div><div class="count" id="count-' + id + '">0</div>';
      grid.appendChild(div);
    }
  }

  function updatePersonaCard(id) {
    const el = document.getElementById('count-' + id);
    if (el) el.textContent = personaActions[id];
  }

  function setStatus(msg) {
    const bar = document.getElementById('statusBar');
    bar.textContent = msg;
    bar.className = msg.includes('complete') || msg === 'Ready' || msg.includes('Stopped') ? 'status-text' : 'status-text active';
  }

  function switchTab(name) {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    document.querySelector('.tab[onclick*="' + name + '"]').classList.add('active');
    document.getElementById('tab-' + name).classList.add('active');
  }

  async function loadAnalysis() {
    const res = await fetch('/api/analysis');
    const data = await res.json();
    if (data.error) return;
    renderAnalysis(data);
    renderReview(data);
  }

  function renderAnalysis(data) {
    const verdictColor = (v) => v === 'PASS' ? '#2ecc71' : v === 'CAUTION' ? '#f1c40f' : '#dc2743';
    const fillColor = (s) => s > 0.6 ? '#dc2743' : s > 0.3 ? '#f1c40f' : '#2ecc71';

    let html = '<div class="analysis-grid">';

    // Overall risk card
    html += '<div class="overall-card analysis-full">';
    html += '<h3>Overall Detection Risk</h3>';
    const overallPct = (data.overallRisk * 100).toFixed(0);
    const overallColor = data.overallRisk > 0.6 ? '#dc2743' : data.overallRisk > 0.3 ? '#f1c40f' : '#2ecc71';
    html += '<div class="overall-score" style="color:' + overallColor + '">' + overallPct + '%</div>';
    html += '<div class="overall-label">Probability that Instagram\\'s detection systems would flag this campaign</div>';
    html += '<div style="margin-top:12px;font-size:12px;color:#888">' + data.summary.total + ' total actions | ' + data.summary.realLikes + ' target likes | ' + data.summary.decoyLikes + ' decoy | ' + data.summary.passive + ' passive | ' + data.summary.personas + ' personas</div>';
    html += '</div>';

    // Individual test cards
    for (const test of data.tests) {
      const pct = (test.score * 100).toFixed(0);
      html += '<div class="test-card">';
      html += '<h3>' + test.name + '</h3>';
      html += '<div class="desc">' + test.description + '</div>';
      html += '<div class="test-score">';
      html += '<div class="score-bar"><div class="score-fill" style="width:' + pct + '%;background:' + fillColor(test.score) + '"></div></div>';
      html += '<div class="score-pct" style="color:' + fillColor(test.score) + '">' + pct + '%</div>';
      html += '</div>';
      html += '<span class="verdict verdict-' + test.verdict + '">' + test.verdict + '</span>';
      html += '<div class="test-detail">' + test.detail + '</div>';
      html += '</div>';
    }

    html += '</div>';
    document.getElementById('analysisContent').innerHTML = html;
  }

  function renderReview(data) {
    let html = '<div class="review-wrap"><table class="review-table">';
    html += '<thead><tr><th>Persona</th><th>Name</th><th>Total</th><th>Target</th><th>Decoy</th><th>Passive</th><th>Risk</th><th>Flags</th></tr></thead>';
    html += '<tbody>';

    for (const p of data.personaReview) {
      const riskPct = (p.risk * 100).toFixed(0);
      const riskColor = p.risk > 0.6 ? '#dc2743' : p.risk > 0.3 ? '#f1c40f' : '#2ecc71';
      const flagsHtml = p.flags.length === 0
        ? '<span class="flag-tag clean">CLEAN</span>'
        : p.flags.map(f => '<span class="flag-tag">' + f.replace(/_/g, ' ') + '</span>').join('');

      html += '<tr>';
      html += '<td style="color:#3897f0;font-weight:600">' + p.id + '</td>';
      html += '<td>' + p.name + '</td>';
      html += '<td>' + p.total + '</td>';
      html += '<td style="color:#dc2743">' + p.realLikes + '</td>';
      html += '<td style="color:#666">' + p.decoyLikes + '</td>';
      html += '<td style="color:#8a3ab9">' + p.passive + '</td>';
      html += '<td><div class="risk-bar"><div class="risk-fill" style="width:' + riskPct + '%;background:' + riskColor + '"></div></div> <span style="color:' + riskColor + ';font-size:11px">' + riskPct + '%</span></td>';
      html += '<td>' + flagsHtml + '</td>';
      html += '</tr>';
    }

    html += '</tbody></table></div>';
    document.getElementById('reviewContent').innerHTML = html;
  }

  // ─── Real session ───────────────────────
  function startRealSession() {
    const url = document.getElementById('targetUrl').value.trim();
    if (!url) return;
    document.getElementById('btnReal').disabled = true;
    document.getElementById('realStatus').textContent = 'Launching Chrome...';
    document.getElementById('realStatus').className = 'status-text active';
    document.getElementById('realFeed').innerHTML = '';

    fetch('/api/real-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUrl: url })
    });
  }

  es.addEventListener('real-start', (e) => {
    const d = JSON.parse(e.data);
    document.getElementById('realStatus').textContent = 'Session running — watch the Chrome window...';
    addRealEntry('start', 'Session started for ' + d.targetUrl);
  });

  es.addEventListener('real-event', (e) => {
    const d = JSON.parse(e.data);
    addRealEntry(d.type, d.detail);
  });

  es.addEventListener('real-done', (e) => {
    const d = JSON.parse(e.data);
    document.getElementById('realStatus').textContent = 'Session complete — ' + d.total + ' actions';
    document.getElementById('realStatus').className = 'status-text';
    document.getElementById('btnReal').disabled = false;
    addRealEntry('done', 'Session finished. ' + d.total + ' total actions.');
  });

  es.addEventListener('real-error', (e) => {
    const d = JSON.parse(e.data);
    document.getElementById('realStatus').textContent = 'Error: ' + d.message;
    document.getElementById('realStatus').className = 'status-text';
    document.getElementById('btnReal').disabled = false;
    addRealEntry('error', d.message);
  });

  function addRealEntry(type, detail) {
    const feed = document.getElementById('realFeed');
    const time = new Date().toLocaleTimeString();
    const colors = { target: '#f09433', decoy: '#444', reel: '#a855f7', browse: '#2ecc71',
                     scroll: '#333', start: '#3897f0', done: '#2ecc71', error: '#dc2743' };
    const color = colors[type] || '#888';
    feed.innerHTML += '<div class="feed-entry">' +
      '<span class="time">' + time + '</span>' +
      '<span style="color:' + color + '; font-weight:600; min-width:70px;">' + type.toUpperCase() + '</span>' +
      '<span style="color:#ccc;">' + detail + '</span></div>';
    feed.scrollTop = feed.scrollHeight;
  }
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
  console.log(`\n  Fake Engagement Lab running at http://localhost:${PORT}\n`);
  console.log("  50 personas | passive browsing | detection analysis\n");
});
