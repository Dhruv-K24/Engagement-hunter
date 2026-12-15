// Batch scheduler — groups all 50 personas into waves of 3-5 bots.
// Each batch has deliberately DIFFERENT interests so they don't cluster.
// Within a batch, timing is staggered so they don't all hit at once.

import { setTimeout as sleep } from "node:timers/promises";

// Build batches: groups of 3-5 personas with maximally different interests.
// This is the key — a batch where everyone likes #fitness is a dead giveaway.
// A batch where one likes #fitness, one likes #travel, one likes #food looks like
// unrelated people who happen to also like the target post.
function buildBatches(personas, batchSize = 4) {
  // Sort personas by their primary interest to maximize diversity per batch.
  // We interleave: take one from each interest cluster per batch.
  const byInterest = new Map();
  for (const p of personas) {
    const key = p.interests.primary[0];
    if (!byInterest.has(key)) byInterest.set(key, []);
    byInterest.get(key).push(p);
  }

  const pools = [...byInterest.values()];
  const batches = [];
  let batch = [];
  let poolIdx = 0;

  const used = new Set();
  while (used.size < personas.length) {
    // Round-robin across interest pools to maximize diversity
    const pool = pools[poolIdx % pools.length];
    const pick = pool.find((p) => !used.has(p.id));

    if (pick) {
      used.add(pick.id);
      batch.push(pick);
    }

    poolIdx++;

    if (batch.length >= batchSize || (used.size === personas.length && batch.length > 0)) {
      // Assign staggered delays within the batch
      batches.push({
        id: `batch_${String(batches.length).padStart(2, "0")}`,
        personas: batch.map((p, i) => ({
          ...p,
          batchDelay: i * (800 + Math.random() * 2200), // 0.8-3s stagger between each
        })),
        interests: [...new Set(batch.flatMap((p) => p.interests.primary))],
      });
      batch = [];
    }
  }

  return batches;
}

// Human-like delay between actions — Pareto distribution.
// Most delays are short, some are very long (got distracted).
function humanDelay(baseMs = 2000) {
  const u = Math.random();
  const alpha = 1.5;
  const pareto = baseMs / Math.pow(u, 1 / alpha);
  return Math.min(pareto, 60000);
}

// Gap between batches: 2-10 minutes (shorter than before — batches are the pacing unit now)
function batchGap() {
  return (2 + Math.random() * 8) * 60 * 1000;
}

// For the simulation: fast gaps
function batchGapFast() {
  return 500 + Math.random() * 1500;
}

// Deterministic random from a string seed
function seededRandom(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return ((hash & 0x7fffffff) % 1000) / 1000;
}

export { buildBatches, humanDelay, batchGap, batchGapFast, seededRandom };
