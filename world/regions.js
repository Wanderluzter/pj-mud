// ---------------------------------------------------------------------------
// STATIC WORLD DATA
// ---------------------------------------------------------------------------
// This is the single source of truth for what CAN exist in each region.
// The AI is only ever allowed to pick from these lists — it never invents
// enemies, NPCs, factions, or event types on its own. Adding a new region
// or creature to the game means editing this file, not the prompt.
// ---------------------------------------------------------------------------

export const REGIONS = {
  northern_forest: {
    id: "northern_forest",
    name: "Northern Forest",
    biome: "forest",
    danger: 2, // 1 (safe) - 5 (deadly)
    connectedRegions: ["riverside_road", "frostpeak_foothills"],
    possibleEnemies: ["Wolf", "Goblin", "Giant Spider", "Bandit Scout"],
    possibleNPCs: ["Hunter", "Merchant", "Lost Child", "Woodcutter"],
    possibleEvents: ["Combat", "NPC", "Quest", "Discovery", "Lore"],
    factions: ["Northern Village", "Ashwood Bandits"],
    ambientTags: ["dense canopy", "damp undergrowth", "distant birdsong", "old trail markers"]
  },
  riverside_road: {
    id: "riverside_road",
    name: "Riverside Road",
    biome: "road",
    danger: 1,
    connectedRegions: ["northern_forest", "millhaven_town"],
    possibleEnemies: ["Bandit Scout", "Wild Boar"],
    possibleNPCs: ["Merchant", "Traveler", "Guard", "Bard"],
    possibleEvents: ["NPC", "Quest", "Discovery", "Combat", "Lore"],
    factions: ["Millhaven Trade Guild", "Ashwood Bandits"],
    ambientTags: ["cart ruts", "river mist", "wayside shrine", "packed gravel"]
  },
  frostpeak_foothills: {
    id: "frostpeak_foothills",
    name: "Frostpeak Foothills",
    biome: "mountain",
    danger: 3,
    connectedRegions: ["northern_forest"],
    possibleEnemies: ["Frost Wolf", "Rock Troll", "Ice Wraith"],
    possibleNPCs: ["Hermit", "Prospector", "Scholar"],
    possibleEvents: ["Combat", "Discovery", "Lore", "NPC"],
    factions: ["Frostpeak Clan"],
    ambientTags: ["thin cold air", "loose scree", "wind-carved rock", "distant glacier groan"]
  },
  millhaven_town: {
    id: "millhaven_town",
    name: "Millhaven",
    biome: "town",
    danger: 0,
    connectedRegions: ["riverside_road"],
    possibleEnemies: [],
    possibleNPCs: ["Blacksmith", "Innkeeper", "Guard Captain", "Merchant", "Beggar"],
    possibleEvents: ["NPC", "Quest", "Lore"],
    factions: ["Millhaven Trade Guild"],
    ambientTags: ["market chatter", "woodsmoke", "cobblestone", "creaking sign posts"]
  }
};

// Weighting nudges event selection without ever letting danger-0 towns spawn combat.
export const EVENT_WEIGHTS_BY_DANGER = {
  0: { Combat: 0, NPC: 45, Quest: 25, Discovery: 5, Lore: 25, Treasure: 0 },
  1: { Combat: 20, NPC: 25, Quest: 20, Discovery: 15, Lore: 15, Treasure: 5 },
  2: { Combat: 35, NPC: 15, Quest: 15, Discovery: 15, Lore: 10, Treasure: 10 },
  3: { Combat: 45, NPC: 10, Quest: 10, Discovery: 15, Lore: 5, Treasure: 15 },
  4: { Combat: 55, NPC: 5, Quest: 10, Discovery: 10, Lore: 5, Treasure: 15 },
  5: { Combat: 65, NPC: 5, Quest: 5, Discovery: 10, Lore: 5, Treasure: 10 }
};

export const WEATHER_OPTIONS = ["clear", "overcast", "light rain", "heavy fog", "windy"];
export const TIME_OPTIONS = ["dawn", "morning", "midday", "dusk", "night"];

// Static enemy stat table — the AI never sees or sets these numbers.
// It only picks a NAME from possibleEnemies; the engine looks up the stats.
export const ENEMY_STATS = {
  Wolf: { hp: 18, minDmg: 2, maxDmg: 5, xp: 12, lootTable: "beast_low" },
  "Frost Wolf": { hp: 26, minDmg: 3, maxDmg: 7, xp: 20, lootTable: "beast_mid" },
  Goblin: { hp: 14, minDmg: 1, maxDmg: 4, xp: 10, lootTable: "humanoid_low" },
  "Giant Spider": { hp: 22, minDmg: 2, maxDmg: 6, xp: 16, lootTable: "beast_mid" },
  "Bandit Scout": { hp: 20, minDmg: 3, maxDmg: 6, xp: 15, lootTable: "humanoid_mid" },
  "Wild Boar": { hp: 16, minDmg: 2, maxDmg: 5, xp: 10, lootTable: "beast_low" },
  "Rock Troll": { hp: 40, minDmg: 5, maxDmg: 10, xp: 35, lootTable: "beast_high" },
  "Ice Wraith": { hp: 30, minDmg: 4, maxDmg: 9, xp: 28, lootTable: "elemental_mid" }
};

export const LOOT_TABLES = {
  beast_low: [{ item: "Cracked Fang", weight: 40 }, { item: "Rough Pelt", weight: 40 }, { item: "Nothing", weight: 20 }],
  beast_mid: [{ item: "Beast Hide", weight: 35 }, { item: "Venom Sac", weight: 25 }, { item: "Nothing", weight: 40 }],
  beast_high: [{ item: "Troll Hide", weight: 30 }, { item: "Rare Claw", weight: 20 }, { item: "Nothing", weight: 50 }],
  humanoid_low: [{ item: "Rusty Dagger", weight: 30 }, { item: "Copper Coins", weight: 50 }, { item: "Nothing", weight: 20 }],
  humanoid_mid: [{ item: "Silver Coins", weight: 45 }, { item: "Traveler's Map", weight: 15 }, { item: "Nothing", weight: 40 }],
  elemental_mid: [{ item: "Frost Shard", weight: 35 }, { item: "Nothing", weight: 65 }]
};
