import {
  REGIONS,
  EVENT_WEIGHTS_BY_DANGER,
  WEATHER_OPTIONS,
  TIME_OPTIONS,
  ENEMY_STATS,
  LOOT_TABLES
} from "../world/regions.js";
import { randomInt, weightedPick, weightedPickFromList, pickOne, pickMany } from "./rng.js";
import { generateEventNarrative } from "./openrouter.js";

// In-memory store — fine for an MVP, swap for a DB later.
const players = new Map();

const CHOICES_BY_EVENT_TYPE = {
  Combat: ["Attack", "Observe", "Retreat"],
  NPC: ["Talk", "Trade", "Leave"],
  Quest: ["Accept Quest", "Decline", "Ask for More Detail"],
  Discovery: ["Investigate", "Take Item", "Ignore"],
  Treasure: ["Search", "Take Loot", "Leave It"],
  Lore: ["Listen", "Move On"]
};

function newWorldState() {
  return { weather: pickOne(WEATHER_OPTIONS), time: pickOne(TIME_OPTIONS) };
}

export function createPlayer({ name = "Wanderer", startRegion = "millhaven_town" } = {}) {
  const id = `p_${Date.now()}_${randomInt(1000, 9999)}`;
  const player = {
    id,
    name,
    level: 1,
    xp: 0,
    hp: 30,
    maxHp: 30,
    location: startRegion,
    inventory: [],
    activeQuests: [],
    completedQuests: [],
    eventLog: [], // last few event titles, given back to the AI for continuity
    pendingEvent: null,
    worldState: newWorldState()
  };
  players.set(id, player);
  return player;
}

export function getPlayer(id) {
  const player = players.get(id);
  if (!player) throw new Error("Unknown player id");
  return player;
}

export function movePlayer(id, regionId) {
  const player = getPlayer(id);
  const current = REGIONS[player.location];
  if (!current.connectedRegions.includes(regionId)) {
    throw new Error(`${regionId} is not reachable from ${current.name}`);
  }
  player.location = regionId;
  player.pendingEvent = null;
  return player;
}

// ---------------------------------------------------------------------------
// EVENT GENERATION — engine decides the shell, AI narrates inside it.
// ---------------------------------------------------------------------------
export async function generateEvent(playerId) {
  const player = getPlayer(playerId);
  const region = REGIONS[player.location];
  if (!region) throw new Error("Player is in an unknown region");

  // 1. Engine picks the event TYPE. Weighted by region danger. Not the AI.
  const weights = EVENT_WEIGHTS_BY_DANGER[region.danger];
  const available = Object.fromEntries(
    Object.entries(weights).filter(([type]) => region.possibleEvents.includes(type))
  );
  const chosenEventType = weightedPick(available) || pickOne(region.possibleEvents);

  // 2. Engine picks the candidate pool relevant to that type.
  const isCombat = chosenEventType === "Combat";
  const candidateEnemies = isCombat ? region.possibleEnemies : [];
  const candidateNPCs = ["NPC", "Quest"].includes(chosenEventType) ? region.possibleNPCs : [];

  const allowedChoices = CHOICES_BY_EVENT_TYPE[chosenEventType] || ["Continue"];

  // 3. Build the exact dynamic-input contract the AI is allowed to see.
  const context = {
    player: {
      name: player.name,
      level: player.level,
      hp: player.hp,
      maxHp: player.maxHp
    },
    worldState: player.worldState,
    location: {
      region: region.name,
      biome: region.biome,
      danger: region.danger,
      ambientTags: region.ambientTags,
      factions: region.factions
    },
    weather: player.worldState.weather,
    time: player.worldState.time,
    activeQuests: player.activeQuests,
    nearbyNPCs: candidateNPCs,
    possibleEnemies: candidateEnemies,
    possibleEvents: region.possibleEvents,
    chosenEventType,
    allowedChoices,
    recentEvents: player.eventLog.slice(-3)
  };

  // 4. Ask OpenRouter to narrate strictly inside that shell.
  let narrative;
  try {
    narrative = await generateEventNarrative(context);
  } catch (err) {
    // Fallback keeps the game playable even if the AI call fails.
    narrative = buildFallbackNarrative(chosenEventType, region, candidateEnemies, candidateNPCs, allowedChoices);
  }

  // 5. Validate & sanitize — never trust the model's output blindly.
  const safeEvent = sanitizeNarrative(narrative, {
    chosenEventType,
    candidateEnemies,
    candidateNPCs,
    allowedChoices,
    region
  });

  // 6. Engine attaches the mechanical shell the client/combat resolver needs.
  const fullEvent = {
    ...safeEvent,
    id: `evt_${Date.now()}`,
    regionId: region.id,
    mechanics:
      safeEvent.eventType === "Combat"
        ? { enemies: safeEvent.participants.map((name) => ({ name, ...ENEMY_STATS[name] })) }
        : null
  };

  player.pendingEvent = fullEvent;
  player.eventLog.push(safeEvent.title);
  return fullEvent;
}

function buildFallbackNarrative(eventType, region, candidateEnemies, candidateNPCs, allowedChoices) {
  const participant =
    eventType === "Combat" ? [pickOne(candidateEnemies)] : candidateNPCs.length ? [pickOne(candidateNPCs)] : [];
  return {
    eventType,
    title: `${eventType} in ${region.name}`,
    summary: `Something stirs in the ${region.biome}.`,
    participants: participant,
    description: `(Offline fallback) The path ahead in ${region.name} grows quiet. ${
      participant.length ? participant[0] + " is nearby." : "Nothing more is immediately apparent."
    }`,
    dialogue: null,
    choices: allowedChoices
  };
}

// Strips/repairs anything the model returned that violates the contract.
function sanitizeNarrative(raw, { chosenEventType, candidateEnemies, candidateNPCs, allowedChoices, region }) {
  const validPool = chosenEventType === "Combat" ? candidateEnemies : candidateNPCs;

  let participants = Array.isArray(raw?.participants) ? raw.participants.filter((p) => validPool.includes(p)) : [];
  if (chosenEventType === "Combat" && participants.length === 0) {
    participants = [pickOne(candidateEnemies)]; // never allow an empty combat encounter
  }
  if (["NPC", "Quest"].includes(chosenEventType) && participants.length === 0 && candidateNPCs.length) {
    participants = [pickOne(candidateNPCs)];
  }

  const choices =
    Array.isArray(raw?.choices) && raw.choices.every((c) => allowedChoices.includes(c)) && raw.choices.length
      ? raw.choices
      : allowedChoices;

  return {
    eventType: chosenEventType, // always trust the engine's choice, never the model's
    title: typeof raw?.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 80) : `${chosenEventType} in ${region.name}`,
    summary: typeof raw?.summary === "string" ? raw.summary.slice(0, 300) : "",
    participants,
    description: typeof raw?.description === "string" ? raw.description.slice(0, 2000) : "",
    dialogue: typeof raw?.dialogue === "string" ? raw.dialogue.slice(0, 1000) : null,
    choices
  };
}

// ---------------------------------------------------------------------------
// CHOICE RESOLUTION — 100% deterministic, engine-only. AI is never consulted.
// ---------------------------------------------------------------------------
export function resolveChoice(playerId, choice) {
  const player = getPlayer(playerId);
  const event = player.pendingEvent;
  if (!event) throw new Error("No pending event to resolve");
  if (!event.choices.includes(choice)) throw new Error("Invalid choice for this event");

  let result;
  switch (event.eventType) {
    case "Combat":
      result = resolveCombat(player, event, choice);
      break;
    case "Quest":
      result = resolveQuest(player, event, choice);
      break;
    case "Discovery":
    case "Treasure":
      result = resolveLoot(player, event, choice);
      break;
    default:
      result = { outcome: "resolved", log: `You ${choice.toLowerCase()}.` };
  }

  player.pendingEvent = null;
  return { player: publicPlayer(player), result };
}

function resolveCombat(player, event, choice) {
  if (choice === "Retreat") {
    return { outcome: "retreat", log: "You disengage and retreat safely." };
  }
  if (choice === "Observe") {
    return { outcome: "observe", log: `You watch the ${event.participants.join(", ")} from a distance.` };
  }

  // Attack: simple deterministic round-robin combat resolved entirely by the engine.
  const log = [];
  let totalXp = 0;
  const loot = [];

  for (const enemy of event.mechanics.enemies) {
    let enemyHp = enemy.hp;
    while (enemyHp > 0 && player.hp > 0) {
      const playerDmg = randomInt(3, 8) + Math.floor(player.level * 1.5);
      enemyHp -= playerDmg;
      log.push(`You hit ${enemy.name} for ${playerDmg}.`);
      if (enemyHp <= 0) break;

      const enemyDmg = randomInt(enemy.minDmg, enemy.maxDmg);
      player.hp = Math.max(0, player.hp - enemyDmg);
      log.push(`${enemy.name} hits you for ${enemyDmg}.`);
      if (player.hp <= 0) break;
    }

    if (player.hp <= 0) break;

    totalXp += enemy.xp;
    const dropped = weightedPickFromList(LOOT_TABLES[enemy.lootTable]);
    if (dropped && dropped !== "Nothing") loot.push(dropped);
  }

  if (player.hp <= 0) {
    player.hp = 1; // MVP: never actually kill the player, just leave them badly hurt
    return { outcome: "defeat", log: log.join(" "), xp: 0, loot: [] };
  }

  player.xp += totalXp;
  player.inventory.push(...loot);
  maybeLevelUp(player);

  return { outcome: "victory", log: log.join(" "), xp: totalXp, loot };
}

function resolveQuest(player, event, choice) {
  if (choice === "Accept Quest") {
    const quest = { title: event.title, giver: event.participants[0] || "Unknown", status: "active" };
    player.activeQuests.push(quest);
    return { outcome: "quest_accepted", log: `You accept "${event.title}" from ${quest.giver}.` };
  }
  if (choice === "Ask for More Detail") {
    return { outcome: "quest_detail", log: event.dialogue || event.description };
  }
  return { outcome: "quest_declined", log: "You decline the offer." };
}

function resolveLoot(player, event, choice) {
  if (choice === "Ignore" || choice === "Leave It") {
    return { outcome: "ignored", log: "You leave it undisturbed and move on." };
  }
  const table = LOOT_TABLES.humanoid_low; // MVP default table for generic discoveries/treasure
  const item = weightedPickFromList(table);
  if (item && item !== "Nothing") player.inventory.push(item);
  return {
    outcome: item && item !== "Nothing" ? "found_item" : "found_nothing",
    log: item && item !== "Nothing" ? `You find: ${item}.` : "You find nothing of value.",
    loot: item && item !== "Nothing" ? [item] : []
  };
}

function maybeLevelUp(player) {
  const xpToLevel = player.level * 50;
  if (player.xp >= xpToLevel) {
    player.level += 1;
    player.xp -= xpToLevel;
    player.maxHp += 5;
    player.hp = player.maxHp;
  }
}

export function publicPlayer(player) {
  const { pendingEvent, ...rest } = player;
  return { ...rest, hasPendingEvent: Boolean(pendingEvent) };
}

export function listRegions() {
  return Object.values(REGIONS).map((r) => ({
    id: r.id,
    name: r.name,
    biome: r.biome,
    danger: r.danger,
    connectedRegions: r.connectedRegions
  }));
}
