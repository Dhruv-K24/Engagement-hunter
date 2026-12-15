// 50 bot personas — each has a behavioral archetype, unique preferences,
// engagement patterns, and timing profiles. No two should cluster together
// under Instagram's similarity detection.

const INTERESTS = [
  "travel", "food", "fitness", "fashion", "tech", "art", "music", "nature",
  "photography", "gaming", "pets", "diy", "beauty", "sports", "comedy",
  "cars", "architecture", "books", "film", "streetwear", "yoga", "coffee",
  "sneakers", "tattoos", "surfing", "cooking", "hiking", "dance", "gardening",
  "science", "history", "anime", "vintage", "camping", "cycling",
];

// Behavioral archetypes — each persona is assigned one, but values are
// jittered so even same-archetype personas differ.
const ARCHETYPES = [
  {
    id: "casual_scroller",
    weight: 0.25,
    sessionLen: [60, 180],       // seconds of active browsing
    scrollSpeed: "fast",
    engagementRate: [0.05, 0.15], // likes 5-15% of content seen
    dwellTime: [800, 2500],      // ms on each post
    reelWatch: [0, 2],
    decoyLikes: [0, 2],
    exploreScrolls: [2, 6],
    profileVisits: [0, 1],
    searchChance: 0.1,           // rarely searches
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
    dwellTime: [3000, 10000],     // watches reels longer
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
    engagementRate: [0.02, 0.08], // barely likes anything
    dwellTime: [1500, 4000],
    reelWatch: [1, 4],
    decoyLikes: [0, 1],
    exploreScrolls: [3, 8],
    profileVisits: [2, 5],        // browses profiles a lot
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

// Time-of-day profiles — when each persona is naturally "online"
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

    // Assign archetype — weighted random but deterministic
    const archetype = pickWeighted(ARCHETYPES, seed(0));
    const timeProfile = pickWeighted(TIME_PROFILES, seed(1));

    // Interest selection — 2-4 primary, 2-5 decoy, all unique per persona
    const nPrimary = 2 + Math.floor(seed(2) * 3);
    const nDecoy = 2 + Math.floor(seed(3) * 4);
    const primary = pickN(INTERESTS, nPrimary, i * 3 + Math.floor(seed(4) * 10));
    const decoyPool = INTERESTS.filter(t => !primary.includes(t));
    const decoys = pickN(decoyPool, nDecoy, i * 7 + Math.floor(seed(5) * 10));

    // Search terms — derived from interests but with natural variations
    const searchTerms = primary.map(t => searchVariation(t, seed(6 + primary.indexOf(t))));

    // Jitter all archetype values so same-archetype personas still differ
    const jit = (range) => range[0] + seed(10 + range[0]) * (range[1] - range[0]);

    // Engagement profile — unique per persona
    const engagement = {
      likesPerSession: Math.round(3 + seed(20) * 8),
      decoyRatio: 0.2 + seed(21) * 0.4,
      engagementRate: jit(archetype.engagementRate),
      skipTargetChance: seed(22) * 0.1, // 0-10% chance to NOT like target (realistic)
    };

    // Session behavior — unique timing and patterns
    const session = {
      scrollSpeed: archetype.scrollSpeed,
      dwellTime: { min: Math.round(jit(archetype.dwellTime) * 0.8), max: Math.round(jit(archetype.dwellTime) * 1.3) },
      sessionLength: { min: Math.round(jit(archetype.sessionLen) * 0.8), max: Math.round(jit(archetype.sessionLen) * 1.2) },
      reelWatch: { min: archetype.reelWatch[0], max: Math.round(jit(archetype.reelWatch)) },
      decoyLikes: { min: archetype.decoyLikes[0], max: Math.round(jit(archetype.decoyLikes)) },
      exploreScrolls: { min: archetype.exploreScrolls[0], max: Math.round(jit(archetype.exploreScrolls)) },
      profileVisits: { min: archetype.profileVisits[0], max: Math.round(jit(archetype.profileVisits)) },
      searchChance: archetype.searchChance * (0.7 + seed(30) * 0.6),
      actionOrder: generateActionOrder(seed(31)), // randomized phase order
    };

    // Passive browsing config
    const passive = {
      reelsPerSession: session.reelWatch.max || 2,
      browseChance: 0.3 + seed(40) * 0.4,
      exploreScrolls: session.exploreScrolls.max || 2,
    };

    // Simulated account metadata
    const account = {
      accountAge: 30 + Math.floor(seed(50) * 1800),
      followerCount: 50 + Math.floor(seed(51) * 5000),
      followingCount: 100 + Math.floor(seed(52) * 2000),
      postCount: 5 + Math.floor(seed(53) * 500),
    };

    personas.push({
      id: `persona_${String(i).padStart(2, "0")}`,
      name: generateName(i),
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

function pickWeighted(items, rand) {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = rand * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}

function searchVariation(interest, rand) {
  const variations = {
    travel: ["travel", "wanderlust", "travelgram", "explore", "vacation"],
    food: ["food", "foodie", "yummy", "instafood", "foodporn"],
    fitness: ["fitness", "gym", "workout", "fitlife", "gains"],
    fashion: ["fashion", "ootd", "style", "fashionista", "streetstyle"],
    tech: ["tech", "technology", "gadgets", "innovation", "coding"],
    art: ["art", "artwork", "artistsoninstagram", "creative", "illustration"],
    music: ["music", "musician", "newmusic", "beats", "livemusic"],
    nature: ["nature", "outdoors", "naturephotography", "wild", "earth"],
    photography: ["photography", "photo", "photooftheday", "camera", "shotoniphone"],
    gaming: ["gaming", "gamer", "videogames", "twitch", "esports"],
    pets: ["pets", "dogsofinstagram", "catsofinstagram", "puppy", "cute"],
    diy: ["diy", "handmade", "crafts", "maker", "doityourself"],
    beauty: ["beauty", "makeup", "skincare", "glam", "beautytips"],
    sports: ["sports", "athlete", "basketball", "soccer", "nba"],
    comedy: ["comedy", "funny", "memes", "lol", "humor"],
    cars: ["cars", "carporn", "supercar", "automotive", "carsofinstagram"],
    architecture: ["architecture", "design", "building", "interiordesign", "archi"],
    books: ["books", "bookstagram", "reading", "booklover", "literature"],
    film: ["film", "cinema", "movies", "filmmaker", "director"],
    streetwear: ["streetwear", "hypebeast", "supreme", "kicks", "drip"],
    yoga: ["yoga", "meditation", "wellness", "mindfulness", "namaste"],
    coffee: ["coffee", "coffeelover", "barista", "latte", "coffeeshop"],
    sneakers: ["sneakers", "kicks", "sneakerhead", "jordan", "nike"],
    tattoos: ["tattoos", "tattoo", "inked", "tattooart", "bodyart"],
    surfing: ["surfing", "surf", "waves", "ocean", "surfer"],
    cooking: ["cooking", "homemade", "recipe", "chef", "kitchen"],
    hiking: ["hiking", "trails", "mountains", "backpacking", "adventure"],
    dance: ["dance", "dancer", "choreography", "hiphop", "ballet"],
    gardening: ["gardening", "plants", "garden", "plantlife", "greenthumb"],
    science: ["science", "stem", "physics", "space", "research"],
    history: ["history", "historical", "ancient", "museum", "heritage"],
    anime: ["anime", "manga", "otaku", "cosplay", "animeart"],
    vintage: ["vintage", "retro", "thrift", "antique", "oldschool"],
    camping: ["camping", "camplife", "outdoors", "tent", "wilderness"],
    cycling: ["cycling", "bike", "cyclist", "roadbike", "mtb"],
  };
  const opts = variations[interest] || [interest];
  return opts[Math.floor(rand * opts.length)];
}

function generateActionOrder(rand) {
  // Different personas have different session structures
  const orders = [
    ["explore", "reels", "target", "decoy", "explore"],            // warm up → target → cool down
    ["reels", "explore", "decoy", "target", "reels"],              // reel-heavy
    ["explore", "profile", "decoy", "explore", "target", "reels"], // profile browser
    ["reels", "target", "decoy", "explore"],                       // quick session
    ["explore", "decoy", "reels", "target", "profile", "explore"], // long mixed
    ["explore", "explore", "target", "reels", "reels"],            // scroll-heavy
    ["profile", "reels", "decoy", "target", "explore"],            // stalker type
    ["reels", "reels", "reels", "target", "explore"],              // pure reel addict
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

export { buildPersonas, INTERESTS, PERSONA_COUNT, ARCHETYPES, TIME_PROFILES };
