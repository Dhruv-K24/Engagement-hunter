// Decoy engine — generates noise engagement AND passive browsing sessions.
// Real users don't just like stuff. They watch reels, browse profiles, scroll explore.
// Our bots do that too so the activity pattern looks organic.

import { INTERESTS } from "./personas.mjs";

// Build a full session plan: passive actions + interleaved real/decoy likes.
function buildSessionPlan(persona, targetTag) {
  const actions = [];

  // Phase 1: Pre-engagement passive browsing (reels, explore)
  const preReels = 1 + Math.floor(Math.random() * persona.passive.reelsPerSession);
  for (let i = 0; i < preReels; i++) {
    const topic = persona.interests.primary[Math.floor(Math.random() * persona.interests.primary.length)];
    actions.push({ type: "reel", tag: topic, action: "watch" });
  }

  // Maybe browse a profile before engaging
  if (Math.random() < persona.passive.browseChance) {
    actions.push({ type: "browse", tag: pickRandomTag(persona), action: "profile" });
  }

  // Phase 2: Interleaved real + decoy likes (the engagement part)
  const likeActions = buildDecoyPlan(persona, targetTag);

  // Sprinkle passive actions between likes to break up the pattern
  let likeIdx = 0;
  for (const like of likeActions) {
    actions.push(like);
    likeIdx++;
    // Every 2-4 likes, do something passive
    if (likeIdx % (2 + Math.floor(Math.random() * 3)) === 0) {
      if (Math.random() < 0.5) {
        const topic = persona.interests.decoys[Math.floor(Math.random() * persona.interests.decoys.length)];
        actions.push({ type: "reel", tag: topic, action: "watch" });
      } else {
        actions.push({ type: "scroll", tag: "explore", action: "scroll" });
      }
    }
  }

  // Phase 3: Post-engagement cooldown (more reels, explore)
  const postReels = Math.floor(Math.random() * 3);
  for (let i = 0; i < postReels; i++) {
    const topic = persona.interests.decoys[Math.floor(Math.random() * persona.interests.decoys.length)];
    actions.push({ type: "reel", tag: topic, action: "watch" });
  }

  if (Math.random() < 0.3) {
    actions.push({ type: "scroll", tag: "explore", action: "scroll" });
  }

  return actions;
}

// Build just the like portion — interleaved real + decoy
function buildDecoyPlan(persona, targetTag) {
  const { decoyRatio, likesPerSession } = persona.engagement;
  const totalActions = Math.ceil(likesPerSession / (1 - decoyRatio));
  const decoyCount = totalActions - likesPerSession;

  const decoyTags = [];
  for (let i = 0; i < decoyCount; i++) {
    const pool = persona.interests.decoys;
    decoyTags.push(pool[Math.floor(Math.random() * pool.length)]);
  }

  const actions = [];
  let realLeft = likesPerSession;
  let decoyLeft = decoyCount;

  while (realLeft > 0 || decoyLeft > 0) {
    const total = realLeft + decoyLeft;
    if (total === 0) break;

    if (Math.random() < realLeft / total && realLeft > 0) {
      actions.push({ type: "real", tag: targetTag, action: "like" });
      realLeft--;
    } else if (decoyLeft > 0) {
      actions.push({ type: "decoy", tag: decoyTags[decoyCount - decoyLeft] || pickRandomTag(persona), action: "like" });
      decoyLeft--;
    }
  }

  return actions;
}

function pickRandomTag(persona) {
  const avoid = new Set(persona.interests.primary);
  const candidates = INTERESTS.filter((t) => !avoid.has(t));
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function shouldBrowseExplore() {
  return Math.random() < 0.25;
}

function explorePlan() {
  return {
    scrollDepth: 3 + Math.floor(Math.random() * 8),
    likeProbability: 0.15,
    maxLikes: 2 + Math.floor(Math.random() * 3),
  };
}

export { buildSessionPlan, buildDecoyPlan, pickRandomTag, shouldBrowseExplore, explorePlan };
