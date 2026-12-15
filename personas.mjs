// 50 bot personas — each has unique tastes, engagement rates, and passive browsing habits.
// Reuses interest templates with offset variations so no two are identical.

const INTERESTS = [
  "travel", "food", "fitness", "fashion", "tech", "art", "music", "nature",
  "photography", "gaming", "pets", "diy", "beauty", "sports", "comedy",
  "cars", "architecture", "books", "film", "streetwear", "yoga", "coffee",
  "sneakers", "tattoos", "surfing",
];

const PERSONA_COUNT = 50;

function buildPersonas() {
  const personas = [];

  for (let i = 0; i < PERSONA_COUNT; i++) {
    const primary = pickN(INTERESTS, 2 + (i % 3), i * 3);
    const decoyPool = INTERESTS.filter((t) => !primary.includes(t));
    const decoys = pickN(decoyPool, 3 + (i % 3), i * 7);

    const likesPerSession = 3 + (i % 8);
    const decoyRatio = 0.3 + (i % 4) * 0.1;

    // Passive session behavior — reels, profile browsing, explore scrolling
    const reelsPerSession = 2 + (i % 5); // 2-6 reels per session
    const browseChance = 0.3 + (i % 3) * 0.15; // 30-60%
    const exploreScrolls = 1 + (i % 4); // 1-4 explore scroll sessions

    // Simulated account metadata for analysis
    const seed = hashSeed(i);
    const accountAge = 30 + Math.floor(seed(0) * 1800); // 30-1830 days
    const followerCount = 50 + Math.floor(seed(1) * 5000);
    const followingCount = 100 + Math.floor(seed(2) * 2000);
    const postCount = 5 + Math.floor(seed(3) * 500);

    personas.push({
      id: `persona_${String(i).padStart(2, "0")}`,
      name: generateName(i),
      interests: { primary, decoys },
      engagement: { likesPerSession, decoyRatio },
      passive: { reelsPerSession, browseChance, exploreScrolls },
      account: { accountAge, followerCount, followingCount, postCount },
    });
  }

  return personas;
}

function pickN(arr, n, offset) {
  const result = [];
  const len = arr.length;
  for (let i = 0; i < n && i < len; i++) {
    result.push(arr[(offset + i * 7) % len]);
  }
  return [...new Set(result)];
}

function generateName(index) {
  const firsts = [
    "alex", "jordan", "sam", "casey", "riley", "morgan", "taylor", "jamie",
    "quinn", "avery", "reese", "blake", "drew", "harper", "skyler", "dakota",
    "charlie", "logan", "parker", "emery", "sage", "finley", "rowan", "kai", "nova",
    "river", "miles", "eden", "aria", "leo", "maya", "jude", "iris", "felix", "luna",
    "max", "zoe", "ash", "ivy", "ray", "niko", "piper", "theo", "cleo", "wren",
    "beck", "mila", "dane", "lux", "rain",
  ];
  return firsts[index % firsts.length] + "_" + (1990 + (index % 35));
}

// Deterministic pseudo-random from persona index
function hashSeed(i) {
  return (slot) => {
    let h = (i * 2654435761 + slot * 40503) >>> 0;
    h = ((h ^ (h >> 16)) * 2246822507) >>> 0;
    return (h & 0x7fffffff) / 0x7fffffff;
  };
}

export { buildPersonas, INTERESTS, PERSONA_COUNT };
