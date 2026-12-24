// ---------------------------------------------------------------------------
// CAMPAIGN STORE
// ---------------------------------------------------------------------------
// A Campaign is a user-authored world: lore, tone, regions, items, and
// enemies, all defined through the Master API before anyone plays. It is
// also the "session" other people join by code — one campaign = one live
// party/table. In-memory for this MVP; swap the Map for a DB later.
// ---------------------------------------------------------------------------

import { REGIONS, ENEMY_STATS, LOOT_TABLES } from "../world/regions.js";
import { ITEMS } from "../world/items.js";
import { SKILL_TREE } from "../world/skills.js";
import { randomInt } from "../engine/rng.js";

const campaigns = new Map(); // id -> Campaign
const joinCodes = new Map(); // joinCode -> campaignId

const SHARED_LOG_LIMIT = 150;
const JOIN_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I ambiguity

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function slugify(name, existingKeys = {}) {
  const base = String(name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "item";
  let candidate = base;
  let n = 2;
  while (existingKeys[candidate]) {
    candidate = `${base}_${n++}`;
  }
  return candidate;
}

function generateJoinCode() {
  let code;
  do {
    code = Array.from({ length: 6 }, () => JOIN_CODE_CHARS[randomInt(0, JOIN_CODE_CHARS.length - 1)]).join("");
  } while (joinCodes.has(code));
  return code;
}

function generateMasterKey() {
  return `mk_${Date.now().toString(36)}_${randomInt(100000, 999999)}`;
}

const EVENT_TYPES = ["Combat", "NPC", "Quest", "Discovery", "Treasure", "Lore"];
const DIFFICULTY_PRESETS = ["easy", "normal", "hard", "deadly"];

function defaultAiSettings() {
  return {
    eventTypeWeights: Object.fromEntries(EVENT_TYPES.map((t) => [t, 100])), // % multiplier per type, master-tunable
    difficulty: "normal", // easy | normal | hard | deadly — scales enemy hp/dmg/xp at combat time
    aiTemperature: 0.9 // OpenRouter creativity knob, 0.2 (terse/predictable) - 1.3 (wild)
  };
}

export const DIFFICULTY_MULTIPLIERS = {
  easy: { hp: 0.75, dmg: 0.75, xp: 0.9 },
  normal: { hp: 1, dmg: 1, xp: 1 },
  hard: { hp: 1.3, dmg: 1.25, xp: 1.15 },
  deadly: { hp: 1.6, dmg: 1.5, xp: 1.3 }
};

// ---------------------------------------------------------------------------
// CREATE / READ
// ---------------------------------------------------------------------------
export function createCampaign({ name, tagline = "", lore = "", tone = "", gmNotes = "" }) {
  if (!name || !name.trim()) throw new Error("Campaign name is required.");
  const id = `camp_${Date.now().toString(36)}_${randomInt(1000, 9999)}`;
  const joinCode = generateJoinCode();
  const campaign = {
    id,
    name: name.trim().slice(0, 80),
    tagline: tagline.slice(0, 200),
    lore: lore.slice(0, 4000),
    tone: tone.slice(0, 200),
    gmNotes: gmNotes.slice(0, 2000),
    masterKey: generateMasterKey(),
    joinCode,
    createdAt: Date.now(),
    startRegionId: null,
    regions: {},
    items: {},
    enemies: {},
    npcs: {},
    resourceTemplates: {},
    classes: {},
    skillTree: clone(SKILL_TREE),
    aiSettings: defaultAiSettings(),
    customCollections: {},
    members: [],
    sharedLog: []
  };
  campaigns.set(id, campaign);
  joinCodes.set(joinCode, id);
  return campaign;
}

export function getCampaign(id) {
  const campaign = campaigns.get(id);
  if (!campaign) throw new Error("Unknown campaign id.");
  return campaign;
}

export function getCampaignByJoinCode(code) {
  const id = joinCodes.get(String(code || "").toUpperCase().trim());
  if (!id) throw new Error("No campaign found for that join code.");
  return getCampaign(id);
}

export function requireMasterKey(campaign, key) {
  if (!key || key !== campaign.masterKey) {
    throw new Error("Invalid or missing master key.");
  }
}

// Strips the secret before sending a campaign to a non-master client.
export function publicCampaign(campaign) {
  const { masterKey, ...rest } = campaign;
  return rest;
}

// ---------------------------------------------------------------------------
// REGIONS
// ---------------------------------------------------------------------------
export function addRegion(campaign, input) {
  const id = slugify(input.name, campaign.regions);
  const region = {
    id,
    name: String(input.name).trim().slice(0, 60),
    biome: String(input.biome || "wilderness").trim().slice(0, 40),
    danger: clampInt(input.danger, 0, 5, 1),
    connectedRegions: Array.isArray(input.connectedRegions) ? input.connectedRegions.filter((r) => campaign.regions[r]) : [],
    possibleEnemies: Array.isArray(input.possibleEnemies) ? input.possibleEnemies.filter((e) => campaign.enemies[e]) : [],
    possibleNPCs: Array.isArray(input.possibleNPCs) ? input.possibleNPCs.filter((n) => campaign.npcs[n]) : [],
    possibleEvents: Array.isArray(input.possibleEvents) && input.possibleEvents.length
      ? input.possibleEvents.filter((e) => EVENT_TYPES.includes(e))
      : ["NPC", "Quest", "Lore"],
    factions: Array.isArray(input.factions) ? input.factions.map(String).slice(0, 8) : [],
    ambientTags: Array.isArray(input.ambientTags) ? input.ambientTags.map(String).slice(0, 10) : [],
    resourceNodes: resolveResourceNodes(campaign, input)
  };
  campaign.regions[id] = region;
  // make connections bidirectional-friendly: also let earlier regions link to this one if requested
  if (Array.isArray(input.connectedRegions)) {
    for (const otherId of input.connectedRegions) {
      const other = campaign.regions[otherId];
      if (other && !other.connectedRegions.includes(id)) other.connectedRegions.push(id);
    }
  }
  if (!campaign.startRegionId) campaign.startRegionId = id;
  return region;
}

// A region's resource nodes can come from free-form input (a Master typing
// a one-off node directly) and/or references to reusable Flora templates
// (campaign.resourceTemplates) — both are merged into the same array, since
// the engine just reads region.resourceNodes as plain node objects.
function resolveResourceNodes(campaign, input) {
  const fromInput = Array.isArray(input.resourceNodes) ? input.resourceNodes.map((n) => sanitizeResourceNode(n)) : [];
  const fromTemplates = Array.isArray(input.resourceTemplateNames)
    ? input.resourceTemplateNames
        .map((name) => campaign.resourceTemplates[name])
        .filter(Boolean)
        .map((tpl) => sanitizeResourceNode(tpl))
    : [];
  return [...fromTemplates, ...fromInput];
}

function sanitizeResourceNode(n) {
  return {
    id: slugify(n.name || n.id || "node", {}),
    name: String(n.name || "Resource").slice(0, 60),
    action: String(n.action || "Search").slice(0, 20),
    stat: ["STR", "AGI", "VIT", "END"].includes(n.stat) ? n.stat : "AGI",
    difficulty: clampInt(n.difficulty, 1, 25, 10),
    hungerCost: clampInt(n.hungerCost, 0, 10, 1),
    yields: Array.isArray(n.yields) && n.yields.length
      ? n.yields.map((y) => ({ item: y.item, weight: clampInt(y.weight, 1, 100, 50), qty: clampInt(y.qty, 1, 10, 1) }))
      : [{ item: "Nothing", weight: 100, qty: 1 }]
  };
}

export function updateRegion(campaign, regionId, input) {
  const existing = campaign.regions[regionId];
  if (!existing) throw new Error("Unknown region.");
  const updated = {
    ...existing,
    name: input.name !== undefined ? String(input.name).trim().slice(0, 60) : existing.name,
    biome: input.biome !== undefined ? String(input.biome).slice(0, 40) : existing.biome,
    danger: input.danger !== undefined ? clampInt(input.danger, 0, 5, existing.danger) : existing.danger,
    connectedRegions: input.connectedRegions !== undefined
      ? input.connectedRegions.filter((r) => campaign.regions[r])
      : existing.connectedRegions,
    possibleEnemies: input.possibleEnemies !== undefined
      ? input.possibleEnemies.filter((e) => campaign.enemies[e])
      : existing.possibleEnemies,
    possibleNPCs: input.possibleNPCs !== undefined ? input.possibleNPCs.filter((n) => campaign.npcs[n]) : existing.possibleNPCs,
    possibleEvents: input.possibleEvents !== undefined ? input.possibleEvents : existing.possibleEvents,
    factions: input.factions !== undefined ? input.factions.map(String).slice(0, 8) : existing.factions,
    ambientTags: input.ambientTags !== undefined ? input.ambientTags.map(String).slice(0, 10) : existing.ambientTags,
    resourceNodes: (input.resourceNodes !== undefined || input.resourceTemplateNames !== undefined)
      ? resolveResourceNodes(campaign, input)
      : existing.resourceNodes
  };
  campaign.regions[regionId] = updated;
  return updated;
}

export function removeRegion(campaign, regionId) {
  if (!campaign.regions[regionId]) throw new Error("Unknown region.");
  delete campaign.regions[regionId];
  for (const region of Object.values(campaign.regions)) {
    region.connectedRegions = region.connectedRegions.filter((r) => r !== regionId);
  }
  if (campaign.startRegionId === regionId) {
    campaign.startRegionId = Object.keys(campaign.regions)[0] || null;
  }
}

// ---------------------------------------------------------------------------
// ITEMS
// ---------------------------------------------------------------------------
export function addItem(campaign, input) {
  const id = slugify(input.name, campaign.items);
  const type = ["weapon", "armor", "food", "material", "currency"].includes(input.type) ? input.type : "material";
  const item = { id, name: String(input.name).trim().slice(0, 60), type };

  if (type === "weapon") {
    item.weightClass = input.weightClass === "heavy" ? "heavy" : "light";
    item.slot = "weapon";
    item.dmgBonus = clampInt(input.dmgBonus, 0, 30, 2);
  } else if (type === "armor") {
    item.slot = ["head", "hands"].includes(input.slot) ? input.slot : "head";
    item.defense = clampInt(input.defense, 0, 20, 1);
  } else if (type === "food") {
    item.raw = Boolean(input.raw);
    item.fill = clampInt(input.fill, 1, 100, 10);
    if (item.raw) {
      item.cooksInto = input.cooksInto || `${id}_cooked`;
    }
  }
  campaign.items[id] = item;
  return item;
}

export function removeItem(campaign, itemId) {
  if (!campaign.items[itemId]) throw new Error("Unknown item.");
  delete campaign.items[itemId];
}

// ---------------------------------------------------------------------------
// CLASSES — the options a player picks between at character creation. Each
// class is a starting stat bonus + a fixed starting loadout drawn from the
// campaign's own item catalog (never invented, always validated).
// ---------------------------------------------------------------------------
const STAT_KEYS_LOCAL = ["STR", "AGI", "VIT", "END"];

export function addClass(campaign, input) {
  const id = slugify(input.name, campaign.classes);
  const statBonuses = { STR: 0, AGI: 0, VIT: 0, END: 0 };
  if (input.statBonuses && typeof input.statBonuses === "object") {
    for (const key of STAT_KEYS_LOCAL) {
      if (input.statBonuses[key] !== undefined) statBonuses[key] = clampInt(input.statBonuses[key], 0, 6, 0);
    }
  }
  const startingItems = Array.isArray(input.startingItems)
    ? input.startingItems
        .filter((si) => si && campaign.items[si.itemId])
        .map((si) => ({ itemId: si.itemId, qty: clampInt(si.qty, 1, 20, 1) }))
    : [];

  const cls = {
    id,
    name: String(input.name).trim().slice(0, 40),
    description: String(input.description || "").slice(0, 300),
    statBonuses,
    startingItems
  };
  campaign.classes[id] = cls;
  return cls;
}

export function removeClass(campaign, classId) {
  if (!campaign.classes[classId]) throw new Error("Unknown class.");
  delete campaign.classes[classId];
}

// ---------------------------------------------------------------------------
// ENEMIES
// ---------------------------------------------------------------------------
export function addEnemy(campaign, input) {
  const name = String(input.name).trim().slice(0, 60);
  if (!name) throw new Error("Enemy name is required.");
  const enemy = {
    hp: clampInt(input.hp, 1, 500, 20),
    minDmg: clampInt(input.minDmg, 0, 100, 2),
    maxDmg: clampInt(input.maxDmg, 1, 150, 6),
    xp: clampInt(input.xp, 1, 500, 10),
    loot: Array.isArray(input.loot) && input.loot.length
      ? input.loot.map((l) => ({ item: l.item, weight: clampInt(l.weight, 1, 100, 40), qty: clampInt(l.qty, 1, 10, 1) }))
      : [{ item: "Nothing", weight: 100, qty: 1 }]
  };
  if (enemy.maxDmg < enemy.minDmg) enemy.maxDmg = enemy.minDmg;
  campaign.enemies[name] = enemy;
  return { name, ...enemy };
}

export function removeEnemy(campaign, name) {
  if (!campaign.enemies[name]) throw new Error("Unknown enemy.");
  delete campaign.enemies[name];
  for (const region of Object.values(campaign.regions)) {
    region.possibleEnemies = region.possibleEnemies.filter((e) => e !== name);
  }
}

// ---------------------------------------------------------------------------
// MAIN CHARACTERS (NPCs) — keyed by name, same pattern as enemies. Regions
// reference them by name via possibleNPCs; the AI only ever gets to use
// names present in that whitelist, same enforcement as enemies.
// ---------------------------------------------------------------------------
export function addNpc(campaign, input) {
  const name = String(input.name || "").trim().slice(0, 60);
  if (!name) throw new Error("NPC name is required.");
  const npc = {
    name,
    role: String(input.role || "").slice(0, 60),
    faction: String(input.faction || "").slice(0, 60),
    personality: String(input.personality || "").slice(0, 200),
    description: String(input.description || "").slice(0, 400)
  };
  campaign.npcs[name] = npc;
  return npc;
}

export function removeNpc(campaign, name) {
  if (!campaign.npcs[name]) throw new Error("Unknown NPC.");
  delete campaign.npcs[name];
  for (const region of Object.values(campaign.regions)) {
    region.possibleNPCs = region.possibleNPCs.filter((n) => n !== name);
  }
}

// ---------------------------------------------------------------------------
// FLORA / RESOURCE TEMPLATES — reusable "look surroundings" interaction
// definitions (forage/hunt/mine/fish/etc). Regions pick from these by name
// (cloned into region.resourceNodes) instead of redefining nodes each time.
// ---------------------------------------------------------------------------
export function addResourceTemplate(campaign, input) {
  const tpl = sanitizeResourceNode(input);
  campaign.resourceTemplates[tpl.name] = tpl;
  return tpl;
}

export function removeResourceTemplate(campaign, name) {
  if (!campaign.resourceTemplates[name]) throw new Error("Unknown flora/resource template.");
  delete campaign.resourceTemplates[name];
}

// ---------------------------------------------------------------------------
// AI BEHAVIOR — how the Master tunes encounter mix, difficulty, and the
// model's creativity. Read by engine/gameEngine.js at event-generation and
// combat-resolution time.
// ---------------------------------------------------------------------------
export function updateAiSettings(campaign, input) {
  const current = campaign.aiSettings;
  if (input.eventTypeWeights) {
    for (const type of EVENT_TYPES) {
      if (input.eventTypeWeights[type] !== undefined) {
        current.eventTypeWeights[type] = clampInt(input.eventTypeWeights[type], 0, 300, current.eventTypeWeights[type]);
      }
    }
  }
  if (input.difficulty && DIFFICULTY_PRESETS.includes(input.difficulty)) {
    current.difficulty = input.difficulty;
  }
  if (input.aiTemperature !== undefined) {
    const t = Number(input.aiTemperature);
    if (!Number.isNaN(t)) current.aiTemperature = Math.max(0.1, Math.min(1.5, t));
  }
  return current;
}

// ---------------------------------------------------------------------------
// CUSTOM COLLECTIONS — free-form Master-defined tabs (e.g. "Factions",
// "Deities", "Rumors"). These are lore-reference data folded into the AI's
// system prompt as world facts; unlike regions/items/enemies/NPCs they are
// NOT mechanically whitelisted by the engine — there's no bespoke gameplay
// resolution for an arbitrary custom entity type, so their only job is to
// give the AI (and the Master) more world context to draw on.
// ---------------------------------------------------------------------------
export function addCustomCollection(campaign, name) {
  const id = slugify(name, campaign.customCollections);
  campaign.customCollections[id] = { id, name: String(name).trim().slice(0, 40), entries: {} };
  return campaign.customCollections[id];
}

export function removeCustomCollection(campaign, collectionId) {
  if (!campaign.customCollections[collectionId]) throw new Error("Unknown custom tab.");
  delete campaign.customCollections[collectionId];
}

export function addCustomEntry(campaign, collectionId, input) {
  const collection = campaign.customCollections[collectionId];
  if (!collection) throw new Error("Unknown custom tab.");
  const name = String(input.name || "").trim().slice(0, 60);
  if (!name) throw new Error("Entry name is required.");
  const entryId = slugify(name, collection.entries);
  const fields = {};
  if (input.fields && typeof input.fields === "object") {
    for (const [k, v] of Object.entries(input.fields).slice(0, 12)) {
      fields[String(k).slice(0, 40)] = String(v).slice(0, 400);
    }
  }
  collection.entries[entryId] = { id: entryId, name, fields };
  return collection.entries[entryId];
}

export function removeCustomEntry(campaign, collectionId, entryId) {
  const collection = campaign.customCollections[collectionId];
  if (!collection || !collection.entries[entryId]) throw new Error("Unknown entry.");
  delete collection.entries[entryId];
}

// Formats custom collections into short readable text for the AI system
// prompt (see engine/openrouter.js buildSystemPrompt).
export function formatCustomFacts(campaign) {
  const collections = Object.values(campaign.customCollections);
  if (!collections.length) return "";
  return collections
    .map((col) => {
      const entries = Object.values(col.entries);
      if (!entries.length) return null;
      const lines = entries.map((e) => {
        const fieldText = Object.entries(e.fields).map(([k, v]) => `${k}: ${v}`).join("; ");
        return `- ${e.name}${fieldText ? ` — ${fieldText}` : ""}`;
      });
      return `${col.name}:\n${lines.join("\n")}`;
    })
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// MEMBERSHIP + SHARED LOG (party visibility)
// ---------------------------------------------------------------------------
export function addMember(campaign, playerId, name) {
  campaign.members.push({ playerId, name });
}

export function appendLog(campaign, authorName, text) {
  campaign.sharedLog.push({ ts: Date.now(), authorName, text });
  if (campaign.sharedLog.length > SHARED_LOG_LIMIT) {
    campaign.sharedLog.splice(0, campaign.sharedLog.length - SHARED_LOG_LIMIT);
  }
}

export function getLogSince(campaign, since = 0) {
  return campaign.sharedLog.filter((entry) => entry.ts > Number(since || 0));
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

// ---------------------------------------------------------------------------
// SEED: the built-in "Demo" campaign, join code DEMO, reusing the original
// hardcoded Haze Maze world so Quick Start still works with zero setup.
// ---------------------------------------------------------------------------
export function seedDemoCampaign() {
  const campaign = {
    id: "demo",
    name: "Haze Maze (Demo World)",
    tagline: "A frontier of frost, bandits, and half-forgotten trade roads.",
    lore:
      "Haze Maze is a modest frontier region: a walled trade town (Millhaven), a river road, a wolf-haunted forest, " +
      "and the cold foothills beyond. Nothing grand — no gods, no apocalypse — just a place where hunters, " +
      "merchants, and bandits make their living and travelers occasionally don't come back.",
    tone: "grounded low-fantasy, a little dangerous, understated",
    gmNotes: "Keep descriptions concrete and short. No high fantasy tropes (no dragons, no ancient prophecies).",
    masterKey: generateMasterKey(),
    joinCode: "DEMO",
    createdAt: Date.now(),
    startRegionId: "millhaven_town",
    regions: clone(REGIONS),
    items: clone(ITEMS),
    enemies: {},
    npcs: {},
    resourceTemplates: {},
    classes: {
      wanderer: {
        id: "wanderer",
        name: "Wanderer",
        description: "A balanced traveler, ready for anything. No particular edge, no particular weakness.",
        statBonuses: { STR: 0, AGI: 0, VIT: 0, END: 0 },
        startingItems: [
          { itemId: "hunting_knife", qty: 1 },
          { itemId: "leather_gloves", qty: 1 },
          { itemId: "bread", qty: 2 }
        ]
      },
      bruiser: {
        id: "bruiser",
        name: "Bruiser",
        description: "Built for close-quarters punishment. Slow to tire, hard to put down.",
        statBonuses: { STR: 2, AGI: 0, VIT: 1, END: 0 },
        startingItems: [
          { itemId: "battle_axe", qty: 1 },
          { itemId: "bread", qty: 2 }
        ]
      },
      scout: {
        id: "scout",
        name: "Scout",
        description: "Fast and evasive, handy with a blade in each hand.",
        statBonuses: { STR: 0, AGI: 2, VIT: 0, END: 1 },
        startingItems: [
          { itemId: "rusty_dagger", qty: 1 },
          { itemId: "hunting_knife", qty: 1 },
          { itemId: "bread", qty: 2 }
        ]
      }
    },
    skillTree: clone(SKILL_TREE),
    aiSettings: defaultAiSettings(),
    customCollections: {},
    members: [],
    sharedLog: []
  };

  for (const [name, stats] of Object.entries(ENEMY_STATS)) {
    const table = LOOT_TABLES[stats.lootTable] || [];
    campaign.enemies[name] = {
      hp: stats.hp,
      minDmg: stats.minDmg,
      maxDmg: stats.maxDmg,
      xp: stats.xp,
      loot: table.map((entry) => ({ item: entry.item, weight: entry.weight, qty: entry.qty || 1 }))
    };
  }

  // Main Characters catalog — matches the NPC names already referenced by
  // the seeded regions' possibleNPCs, with a little flavor for each.
  const demoNpcs = [
    { name: "Hunter", role: "Tracker", faction: "Northern Village", personality: "Reserved but kind", description: "Knows every trail in the forest by feel." },
    { name: "Merchant", role: "Trader", faction: "Millhaven Trade Guild", personality: "Shrewd, talkative", description: "Always has something to sell, rarely a fair price." },
    { name: "Lost Child", role: "Traveler", faction: "", personality: "Frightened, trusting", description: "Wandered off the road and can't find the way back." },
    { name: "Woodcutter", role: "Laborer", faction: "Northern Village", personality: "Gruff, practical", description: "Works the treeline at the forest's edge." },
    { name: "Traveler", role: "Wayfarer", faction: "", personality: "Cautious", description: "Passing through, keeps to themself." },
    { name: "Guard", role: "Sentry", faction: "Millhaven Trade Guild", personality: "Dutiful", description: "Watches the road for bandits." },
    { name: "Bard", role: "Entertainer", faction: "", personality: "Charming, gossipy", description: "Trades stories and rumors for a meal." },
    { name: "Hermit", role: "Recluse", faction: "", personality: "Terse, wary of strangers", description: "Lives alone in the foothills, avoids company." },
    { name: "Prospector", role: "Miner", faction: "Frostpeak Clan", personality: "Stubborn, hopeful", description: "Still chasing a vein of ore that isn't there." },
    { name: "Scholar", role: "Researcher", faction: "", personality: "Curious, absent-minded", description: "Studying the region's old ruins and stones." },
    { name: "Blacksmith", role: "Smith", faction: "Millhaven Trade Guild", personality: "Blunt, hardworking", description: "Forges and repairs tools and weapons in Millhaven." },
    { name: "Innkeeper", role: "Innkeeper", faction: "Millhaven Trade Guild", personality: "Warm, watchful", description: "Runs the town's only inn; hears everything." },
    { name: "Guard Captain", role: "Officer", faction: "Millhaven Trade Guild", personality: "Firm, fair", description: "Commands Millhaven's small watch." },
    { name: "Beggar", role: "Beggar", faction: "", personality: "Quiet, observant", description: "Sits by the gate; sees who comes and goes." }
  ];
  for (const npc of demoNpcs) campaign.npcs[npc.name] = npc;

  // Flora/resource templates — mirrors the original inline resource nodes so
  // they're reusable and editable from the Master console's Flora tab.
  const seenTemplates = new Set();
  for (const region of Object.values(REGIONS)) {
    for (const node of region.resourceNodes || []) {
      if (seenTemplates.has(node.name)) continue;
      seenTemplates.add(node.name);
      campaign.resourceTemplates[node.name] = {
        id: slugify(node.name, {}),
        name: node.name,
        action: node.action,
        stat: node.stat,
        difficulty: node.difficulty,
        hungerCost: node.hungerCost,
        yields: clone(node.yields)
      };
    }
  }

  campaigns.set(campaign.id, campaign);
  joinCodes.set(campaign.joinCode, campaign.id);
  return campaign;
}

// Raw in-memory maps, used only by store/persistence.js to load and save
// state around each request when a Redis store is configured.
export function campaignStores() {
  return { campaigns, joinCodes };
}
