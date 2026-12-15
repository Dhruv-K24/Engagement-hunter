// 50 bot personas — each has a PERSONALITY (what they like) and a
// BEHAVIORAL archetype (how they browse). No two should cluster together.

// ─── Personality Types ──────────────────────────────────────────
// Each persona gets assigned a personality that defines coherent interests.
// Real humans don't have random interest combos — an anime fan also likes
// manga and gaming, a gym bro also follows car pages, etc.

const PERSONALITIES = [
  {
    id: "anime_weeb",
    weight: 0.08,
    core: ["anime", "manga"],
    extras: ["cosplay", "gaming", "japanese_food", "figurines", "fanart", "memes"],
    searchTerms: [
      "anime", "manga", "onepiece", "naruto", "jujutsukaisen", "cosplay",
      "otaku", "animeart", "waifu", "mangapanel", "animeedit", "demonslayer",
      "attackontitan", "dragonball", "myheroacademia", "animememes",
      "tokyoghoul", "bleach", "chainsaw_man", "spy_x_family",
    ],
  },
  {
    id: "gym_bro",
    weight: 0.1,
    core: ["fitness", "gym"],
    extras: ["supplements", "cars", "sports", "sneakers", "protein"],
    searchTerms: [
      "gym", "workout", "gains", "fitnessmotivation", "legday", "preworkout",
      "bulking", "deadlift", "benchpress", "gymlife", "fitfam", "bodybuilding",
      "chestday", "armday", "shredded", "natty", "gymrat", "powerlifting",
    ],
  },
  {
    id: "fashionista",
    weight: 0.08,
    core: ["fashion", "beauty"],
    extras: ["skincare", "travel", "brunch", "photography", "nails"],
    searchTerms: [
      "ootd", "fashion", "style", "outfitinspo", "streetstyle", "fashionista",
      "grwm", "skincare", "makeup", "beautytips", "haul", "zara", "shein",
      "thrifted", "aestheticoutfit", "coquette", "cleangirlmakeup",
    ],
  },
  {
    id: "tech_nerd",
    weight: 0.07,
    core: ["tech", "gadgets"],
    extras: ["coding", "startups", "coffee", "science", "ai"],
    searchTerms: [
      "tech", "coding", "programmer", "developer", "javascript", "python",
      "ai", "machinelearning", "gadgets", "setup", "desksetup", "webdev",
      "startup", "producthunt", "techreview", "iphone", "android",
    ],
  },
  {
    id: "sports_fan",
    weight: 0.1,
    core: ["football", "sports"],
    extras: ["fifa", "basketball", "cricket", "f1", "betting"],
    searchTerms: [
      "football", "soccer", "fifa", "premierleague", "nba", "basketball",
      "messi", "ronaldo", "championsleague", "cricket", "ipl", "f1",
      "ufc", "boxing", "sportsnews", "golazo", "haaland", "mbappe",
    ],
  },
  {
    id: "thirst_follow",
    weight: 0.08,
    core: ["models", "lifestyle"],
    extras: ["beach", "luxury", "nightlife", "fitness_girls", "travel"],
    searchTerms: [
      "model", "fitnessmodel", "bikini", "beach", "baddie", "hotgirl",
      "explorepage", "viral", "reelsinstagram", "influencer", "lifestyle",
      "luxurylife", "nightlife", "poolparty", "summerbody", "glowup",
    ],
  },
  {
    id: "meme_lord",
    weight: 0.1,
    core: ["memes", "comedy"],
    extras: ["gaming", "anime", "pop_culture", "tiktok", "shitposting"],
    searchTerms: [
      "memes", "dankmemes", "funny", "relatable", "memesdaily", "humor",
      "shitpost", "cursedimages", "brainrot", "comedy", "fyp", "viral",
      "genzmemes", "offensivememes", "sarcasm", "deadmemes", "memeaccount",
    ],
  },
  {
    id: "car_guy",
    weight: 0.06,
    core: ["cars", "racing"],
    extras: ["motorcycles", "watches", "tech", "luxury", "drifting"],
    searchTerms: [
      "cars", "supercars", "jdm", "bmw", "mercedes", "porsche", "ferrari",
      "carporn", "carculture", "drift", "turbo", "exhaust", "carmeet",
      "gtr", "supra", "mustang", "hellcat", "modified", "carsofinstagram",
    ],
  },
  {
    id: "foodie",
    weight: 0.07,
    core: ["food", "cooking"],
    extras: ["coffee", "baking", "restaurants", "wine", "travel"],
    searchTerms: [
      "food", "foodie", "instafood", "homemade", "recipe", "cooking",
      "baking", "streetfood", "foodporn", "yummy", "brunch", "coffeelover",
      "pasta", "sushi", "ramen", "dessert", "cheflife", "mukbang",
    ],
  },
  {
    id: "creative",
    weight: 0.06,
    core: ["art", "photography"],
    extras: ["design", "music", "film", "architecture", "tattoos"],
    searchTerms: [
      "art", "artwork", "photography", "digitalart", "illustration",
      "artistsoninstagram", "procreate", "streetphotography", "filmmaking",
      "cinematography", "design", "graphicdesign", "tattooart", "photooftheday",
    ],
  },
  {
    id: "music_head",
    weight: 0.06,
    core: ["music", "hiphop"],
    extras: ["concerts", "vinyl", "streetwear", "sneakers", "festivals"],
    searchTerms: [
      "hiphop", "rap", "music", "newmusic", "beats", "producer", "spotify",
      "drake", "kendricklamar", "travisscott", "concerts", "livemusic",
      "vinyl", "dj", "trap", "rnb", "underground", "freestylerap",
    ],
  },
  {
    id: "traveler",
    weight: 0.06,
    core: ["travel", "nature"],
    extras: ["photography", "hiking", "camping", "surfing", "adventure"],
    searchTerms: [
      "travel", "wanderlust", "travelgram", "backpacking", "explore",
      "nature", "mountains", "beach", "roadtrip", "adventure", "sunset",
      "bali", "japan", "europe", "solotravel", "vanlife", "digitalnomad",
    ],
  },
  {
    id: "pet_parent",
    weight: 0.04,
    core: ["pets", "dogs"],
    extras: ["cats", "cute_animals", "nature", "rescue", "diy"],
    searchTerms: [
      "dogsofinstagram", "puppy", "doggo", "catsofinstagram", "kitten",
      "petsofinstagram", "goldenretriever", "frenchbulldog", "adoptdontshop",
      "cuteanimals", "rescuedog", "petlife", "dogmom", "catmom",
    ],
  },
  {
    id: "student_life",
    weight: 0.04,
    core: ["memes", "coffee"],
    extras: ["books", "study", "campus", "netflix", "budget_food"],
    searchTerms: [
      "studygram", "college", "university", "studymotivation", "coffeelover",
      "studentlife", "finals", "procrastination", "dormroom", "campuslife",
      "studywithme", "bookstagram", "netflix", "relatable", "broke",
    ],
  },
];

// ─── Behavioral Archetypes ──────────────────────────────────────
// HOW the persona browses (separate from WHAT they like)
const ARCHETYPES = [
  {
    id: "casual_scroller",
    weight: 0.25,
    sessionLen: [60, 180],
    scrollSpeed: "fast",
    engagementRate: [0.05, 0.15],
    dwellTime: [800, 2500],
    reelWatch: [0, 2],
    decoyLikes: [0, 2],
    exploreScrolls: [2, 6],
    profileVisits: [0, 1],
    searchChance: 0.1,
  },
  {
    id: "engaged_enthusiast",
    weight: 0.2,
    sessionLen: [300, 600],
    scrollSpeed: "slow",
    engagementRate: [0.3, 0.5],
    dwellTime: [2000, 6000],
    reelWatch: [3, 8],
    decoyLikes: [4, 10],
    exploreScrolls: [1, 3],
    profileVisits: [1, 3],
    searchChance: 0.6,
  },
  {
    id: "reel_addict",
    weight: 0.2,
    sessionLen: [180, 400],
    scrollSpeed: "medium",
    engagementRate: [0.1, 0.25],
    dwellTime: [3000, 10000],
    reelWatch: [5, 15],
    decoyLikes: [1, 4],
    exploreScrolls: [0, 2],
    profileVisits: [0, 2],
    searchChance: 0.2,
  },
  {
    id: "lurker",
    weight: 0.15,
    sessionLen: [120, 300],
    scrollSpeed: "slow",
    engagementRate: [0.02, 0.08],
    dwellTime: [1500, 4000],
    reelWatch: [1, 4],
    decoyLikes: [0, 1],
    exploreScrolls: [3, 8],
    profileVisits: [2, 5],
    searchChance: 0.4,
  },
  {
    id: "power_user",
    weight: 0.1,
    sessionLen: [400, 900],
    scrollSpeed: "fast",
    engagementRate: [0.2, 0.4],
    dwellTime: [1000, 3000],
    reelWatch: [2, 6],
    decoyLikes: [5, 15],
    exploreScrolls: [2, 5],
    profileVisits: [2, 4],
    searchChance: 0.7,
  },
  {
    id: "night_owl",
    weight: 0.1,
    sessionLen: [200, 500],
    scrollSpeed: "slow",
    engagementRate: [0.15, 0.3],
    dwellTime: [2000, 5000],
    reelWatch: [3, 10],
    decoyLikes: [2, 6],
    exploreScrolls: [1, 4],
    profileVisits: [1, 3],
    searchChance: 0.3,
  },
];

const TIME_PROFILES = [
  { id: "early_bird",    hours: [5,6,7,8,9,10,11,12],     weight: 0.15 },
  { id: "work_break",    hours: [8,9,12,13,17,18,19],     weight: 0.2  },
  { id: "afternoon",     hours: [11,12,13,14,15,16,17],   weight: 0.15 },
  { id: "evening",       hours: [17,18,19,20,21,22],      weight: 0.25 },
  { id: "night_owl",     hours: [20,21,22,23,0,1,2],      weight: 0.15 },
  { id: "all_day",       hours: [8,9,10,11,12,13,14,15,16,17,18,19,20,21], weight: 0.1 },
];

const PERSONA_COUNT = 50;

function buildPersonas() {
  const personas = [];

  for (let i = 0; i < PERSONA_COUNT; i++) {
    const seed = hashSeed(i);

    // Pick personality type (WHAT they like)
    const personality = pickWeighted(PERSONALITIES, seed(0));
    // Pick behavioral archetype (HOW they browse)
    const archetype = pickWeighted(ARCHETYPES, seed(1));
    const timeProfile = pickWeighted(TIME_PROFILES, seed(2));

    // Build interests from personality — core interests always included,
    // plus 1-2 random extras so same-personality personas still differ
    const nExtras = 1 + Math.floor(seed(3) * 2);
    const extras = pickN(personality.extras, nExtras, i * 7 + Math.floor(seed(4) * 10));
    const primary = [...personality.core, ...extras];

    // Decoy interests — from OTHER personalities to look diverse
    const otherPersonalities = PERSONALITIES.filter(p => p.id !== personality.id);
    const decoySource = otherPersonalities[Math.floor(seed(5) * otherPersonalities.length)];
    const decoys = pickN(decoySource.core, 1, i * 3).concat(
      pickN(decoySource.extras, 1, i * 5 + 3)
    );

    // Search terms — personality-specific, each persona gets a subset
    // so they don't all search the same things
    const nSearchTerms = 3 + Math.floor(seed(6) * 4); // 3-6 search terms
    const searchTerms = pickN(personality.searchTerms, nSearchTerms, i * 11 + Math.floor(seed(7) * 10));

    // Jitter archetype values
    const jit = (range) => range[0] + seed(10 + range[0]) * (range[1] - range[0]);

    const engagement = {
      likesPerSession: Math.round(3 + seed(20) * 8),
      decoyRatio: 0.2 + seed(21) * 0.4,
      engagementRate: jit(archetype.engagementRate),
      skipTargetChance: seed(22) * 0.1,
    };

    const session = {
      scrollSpeed: archetype.scrollSpeed,
      dwellTime: { min: Math.round(jit(archetype.dwellTime) * 0.8), max: Math.round(jit(archetype.dwellTime) * 1.3) },
      sessionLength: { min: Math.round(jit(archetype.sessionLen) * 0.8), max: Math.round(jit(archetype.sessionLen) * 1.2) },
      reelWatch: { min: archetype.reelWatch[0], max: Math.round(jit(archetype.reelWatch)) },
      decoyLikes: { min: archetype.decoyLikes[0], max: Math.round(jit(archetype.decoyLikes)) },
      exploreScrolls: { min: archetype.exploreScrolls[0], max: Math.round(jit(archetype.exploreScrolls)) },
      profileVisits: { min: archetype.profileVisits[0], max: Math.round(jit(archetype.profileVisits)) },
      searchChance: archetype.searchChance * (0.7 + seed(30) * 0.6),
      actionOrder: generateActionOrder(seed(31)),
    };

    const passive = {
      reelsPerSession: session.reelWatch.max || 2,
      browseChance: 0.3 + seed(40) * 0.4,
      exploreScrolls: session.exploreScrolls.max || 2,
    };

    const account = {
      accountAge: 30 + Math.floor(seed(50) * 1800),
      followerCount: 50 + Math.floor(seed(51) * 5000),
      followingCount: 100 + Math.floor(seed(52) * 2000),
      postCount: 5 + Math.floor(seed(53) * 500),
    };

    personas.push({
      id: `persona_${String(i).padStart(2, "0")}`,
      name: generateName(i),
      personality: personality.id,
      archetype: archetype.id,
      timeProfile: timeProfile.id,
      activeHours: timeProfile.hours,
      interests: { primary, decoys, searchTerms },
      engagement,
      session,
      passive,
      account,
    });
  }

  return personas;
}

// ─── Helpers ────────────────────────────────────────────────────

function pickWeighted(items, rand) {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = rand * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}

function generateActionOrder(rand) {
  const orders = [
    ["explore", "reels", "target", "decoy", "explore"],
    ["reels", "explore", "decoy", "target", "reels"],
    ["explore", "profile", "decoy", "explore", "target", "reels"],
    ["reels", "target", "decoy", "explore"],
    ["explore", "decoy", "reels", "target", "profile", "explore"],
    ["explore", "explore", "target", "reels", "reels"],
    ["profile", "reels", "decoy", "target", "explore"],
    ["reels", "reels", "reels", "target", "explore"],
  ];
  return orders[Math.floor(rand * orders.length)];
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
  const suffixes = ["_x", ".v2", "_real", "", "_", ".life", "_daily", ""];
  const yr = 1988 + (index % 38);
  const suffix = suffixes[index % suffixes.length];
  return firsts[index % firsts.length] + suffix + yr;
}

function hashSeed(i) {
  return (slot) => {
    let h = (i * 2654435761 + slot * 40503) >>> 0;
    h = ((h ^ (h >> 16)) * 2246822507) >>> 0;
    return (h & 0x7fffffff) / 0x7fffffff;
  };
}

// Flatten all interests for backward compat
const INTERESTS = [...new Set(PERSONALITIES.flatMap(p => [...p.core, ...p.extras]))];

export { buildPersonas, INTERESTS, PERSONA_COUNT, ARCHETYPES, TIME_PROFILES, PERSONALITIES };
