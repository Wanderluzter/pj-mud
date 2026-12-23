import { randomInt, weightedPick, weightedPickFromList, pickOne, pickMany, rollCheck } from "./rng.js";
import { generateEventNarrative } from "./openrouter.js";
import { getCampaign, addMember, appendLog, DIFFICULTY_MULTIPLIERS, formatCustomFacts } from "../store/campaigns.js";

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

const STAT_KEYS = ["STR", "AGI", "VIT", "END"];
const WEATHER_OPTIONS = ["clear", "overcast", "light rain", "heavy fog", "windy"];
const TIME_OPTIONS = ["dawn", "morning", "midday", "dusk", "night"];
const EVENT_WEIGHTS_BY_DANGER = {
  0: { Combat: 0, NPC: 45, Quest: 25, Discovery: 5, Lore: 25, Treasure: 0 },
  1: { Combat: 20, NPC: 25, Quest: 20, Discovery: 15, Lore: 15, Treasure: 5 },
  2: { Combat: 35, NPC: 15, Quest: 15, Discovery: 15, Lore: 10, Treasure: 10 },
  3: { Combat: 45, NPC: 10, Quest: 10, Discovery: 15, Lore: 5, Treasure: 15 },
  4: { Combat: 55, NPC: 5, Quest: 10, Discovery: 10, Lore: 5, Treasure: 15 },
  5: { Combat: 65, NPC: 5, Quest: 5, Discovery: 10, Lore: 5, Treasure: 10 }
};

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function newWorldState() {
  return { weather: pickOne(WEATHER_OPTIONS), time: pickOne(TIME_OPTIONS) };
}

function advanceTime(player) {
  const idx = TIME_OPTIONS.indexOf(player.worldState.time);
  player.worldState.time = TIME_OPTIONS[(idx + 1) % TIME_OPTIONS.length];
  if (Math.random() < 0.4) player.worldState.weather = pickOne(WEATHER_OPTIONS);
}

function campaignMeta(campaign) {
  return {
    name: campaign.name,
    tone: campaign.tone,
    lore: campaign.lore,
    gmNotes: campaign.gmNotes,
    aiTemperature: campaign.aiSettings?.aiTemperature ?? 0.9,
    customFacts: formatCustomFacts(campaign)
  };
}

function announce(campaign, player, text) {
  appendLog(campaign, player.name, text);
}

// ---------------------------------------------------------------------------
// INVENTORY HELPERS — all items are {itemId, qty} stacks referencing campaign.items
// ---------------------------------------------------------------------------
function findStack(player, itemId) {
  return player.inventory.find((i) => i.itemId === itemId);
}

function addItem(player, itemId, qty = 1) {
  if (!itemId || itemId === "Nothing" || qty <= 0) return;
  const stack = findStack(player, itemId);
  if (stack) stack.qty += qty;
  else player.inventory.push({ itemId, qty });
}

function removeItem(player, itemId, qty = 1) {
  const idx = player.inventory.findIndex((i) => i.itemId === itemId);
  if (idx === -1 || player.inventory[idx].qty < qty) return false;
  player.inventory[idx].qty -= qty;
  if (player.inventory[idx].qty <= 0) player.inventory.splice(idx, 1);
  return true;
}

// ---------------------------------------------------------------------------
// HUNGER — decays with almost every action; starvation weakens the player.
// ---------------------------------------------------------------------------
function decayHunger(player, amount) {
  player.hunger = clamp(player.hunger - amount, 0, 100);
  if (player.hunger <= 0) {
    player.starving = true;
    player.hp = Math.max(1, player.hp - 2); // starvation chips HP but never kills outright
  } else {
    player.starving = false;
  }
}

// ---------------------------------------------------------------------------
// DERIVED STATS — combines base stats + skill bonuses + equipped gear, all
// looked up against the player's campaign (not a global catalog).
// ---------------------------------------------------------------------------
function computeDerived(player, campaign) {
  const bonusStats = { STR: 0, AGI: 0, VIT: 0, END: 0 };
  const flags = {};
  for (const skillId of player.unlockedSkills) {
    const skill = campaign.skillTree[skillId];
    if (!skill) continue;
    if (skill.effect.statBonus) {
      for (const [k, v] of Object.entries(skill.effect.statBonus)) bonusStats[k] += v;
    }
    if (skill.effect.flag) flags[skill.effect.flag] = true;
  }

  const stats = {
    STR: player.stats.STR + bonusStats.STR,
    AGI: player.stats.AGI + bonusStats.AGI,
    VIT: player.stats.VIT + bonusStats.VIT,
    END: player.stats.END + bonusStats.END
  };

  const weaponMain = player.equipment.weaponMain ? campaign.items[player.equipment.weaponMain] : null;
  const weaponOffId = player.equipment.weaponOff;
  const weaponOff = weaponOffId && weaponOffId !== "__occupied__" ? campaign.items[weaponOffId] : null;

  let weaponDmgBonus = 0;
  let dualWielding = false;
  if (weaponMain && weaponMain.weightClass === "heavy") {
    weaponDmgBonus = weaponMain.dmgBonus;
    if (flags.heavyHands) weaponDmgBonus += 4;
  } else {
    if (weaponMain) weaponDmgBonus += weaponMain.dmgBonus;
    if (weaponOff) weaponDmgBonus += weaponOff.dmgBonus;
    if (weaponMain && weaponOff) {
      dualWielding = true;
      if (flags.dualStrike) weaponDmgBonus += 3;
    }
  }

  const headDef = player.equipment.head ? campaign.items[player.equipment.head]?.defense || 0 : 0;
  const handsDef = player.equipment.hands ? campaign.items[player.equipment.hands]?.defense || 0 : 0;
  const armorDefense = headDef + handsDef;

  const maxHp = 20 + stats.VIT * 3 + (player.level - 1) * 5;

  return { stats, weaponDmgBonus, armorDefense, dualWielding, flags, maxHp };
}

function syncDerivedHp(player, campaign) {
  const d = computeDerived(player, campaign);
  player.maxHp = d.maxHp;
  player.hp = Math.min(player.hp, player.maxHp);
  return d;
}

// ---------------------------------------------------------------------------
// PLAYER LIFECYCLE
// ---------------------------------------------------------------------------
export function createPlayer({ name = "Wanderer", campaignId, startRegion, classId } = {}) {
  if (!campaignId) throw new Error("campaignId is required to create a character.");
  const campaign = getCampaign(campaignId);
  const region = startRegion && campaign.regions[startRegion] ? startRegion : campaign.startRegionId;
  if (!region) throw new Error("This campaign has no regions yet — ask the Master to add one first.");

  const chosenClass = classId && campaign.classes[classId] ? campaign.classes[classId] : null;

  const baseStats = { STR: 5, AGI: 5, VIT: 5, END: 5 };
  if (chosenClass) {
    for (const key of STAT_KEYS) baseStats[key] += chosenClass.statBonuses[key] || 0;
  }

  let inventory;
  if (chosenClass && chosenClass.startingItems.length) {
    inventory = chosenClass.startingItems.filter((i) => campaign.items[i.itemId]).map((i) => ({ ...i }));
  } else {
    // No class (or a class with no loadout defined) — fall back to whatever
    // food item the campaign happens to have, so a fresh character isn't
    // guaranteed to starve immediately.
    const fallbackFood = Object.values(campaign.items).find((i) => i.type === "food" && !i.raw);
    inventory = fallbackFood ? [{ itemId: fallbackFood.id, qty: 2 }] : [];
  }

  const id = `p_${Date.now()}_${randomInt(1000, 9999)}`;
  const player = {
    id,
    campaignId,
    name,
    classId: chosenClass ? chosenClass.id : null,
    className: chosenClass ? chosenClass.name : null,
    level: 1,
    xp: 0,
    hp: 35,
    maxHp: 35,
    hunger: 100,
    starving: false,
    stats: baseStats,
    statPoints: 5, // free points to spend at character creation via the Skills panel
    skillPoints: 0,
    unlockedSkills: [],
    equipment: { head: null, hands: null, weaponMain: null, weaponOff: null },
    inventory,
    location: region,
    activeQuests: [],
    completedQuests: [],
    eventLog: [],
    pendingEvent: null,
    lastLevelUp: null,
    worldState: newWorldState()
  };
  syncDerivedHp(player, campaign);
  player.hp = player.maxHp;
  players.set(id, player);

  addMember(campaign, id, player.name);
  announce(campaign, player, `${player.name}${chosenClass ? ` the ${chosenClass.name}` : ""} has joined the campaign in ${campaign.regions[region].name}.`);
  return player;
}

export function getPlayer(id) {
  const player = players.get(id);
  if (!player) throw new Error("Unknown player id");
  return player;
}

export function movePlayer(id, regionId) {
  const player = getPlayer(id);
  const campaign = getCampaign(player.campaignId);
  const current = campaign.regions[player.location];
  if (!current.connectedRegions.includes(regionId)) {
    throw new Error(`${regionId} is not reachable from ${current.name}`);
  }
  player.location = regionId;
  player.pendingEvent = null;
  decayHunger(player, 3);
  return player;
}

// ---------------------------------------------------------------------------
// EVENT GENERATION ("seek an event") — engine decides the shell, AI narrates.
// ---------------------------------------------------------------------------
export async function generateEvent(playerId) {
  const player = getPlayer(playerId);
  const campaign = getCampaign(player.campaignId);
  const region = campaign.regions[player.location];
  if (!region) throw new Error("Player is in an unknown region");
  if (player.pendingEvent) throw new Error("Resolve the current event first");

  const weights = EVENT_WEIGHTS_BY_DANGER[region.danger] || EVENT_WEIGHTS_BY_DANGER[1];
  const typeMultipliers = campaign.aiSettings?.eventTypeWeights || {};
  const available = Object.fromEntries(
    Object.entries(weights)
      .filter(([type]) => region.possibleEvents.includes(type))
      .map(([type, w]) => [type, w * ((typeMultipliers[type] ?? 100) / 100)])
  );
  const chosenEventType = weightedPick(available) || pickOne(region.possibleEvents.length ? region.possibleEvents : ["Lore"]);

  const isCombat = chosenEventType === "Combat";
  const candidateEnemies = isCombat ? region.possibleEnemies.filter((e) => campaign.enemies[e]) : [];
  const candidateNPCs = ["NPC", "Quest"].includes(chosenEventType) ? region.possibleNPCs.filter((n) => campaign.npcs[n]) : [];
  const npcDetails = candidateNPCs.map((n) => campaign.npcs[n]).filter(Boolean);
  const allowedChoices = CHOICES_BY_EVENT_TYPE[chosenEventType] || ["Continue"];

  if (isCombat && candidateEnemies.length === 0) {
    // Region claims Combat is possible but has no valid enemies defined — fall back gracefully.
    return generateEventFallbackOnly(player, campaign, region);
  }

  const context = {
    campaign: campaignMeta(campaign),
    player: {
      name: player.name,
      level: player.level,
      hp: player.hp,
      maxHp: player.maxHp,
      hunger: player.hunger,
      starving: player.starving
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
    nearbyNPCDetails: npcDetails,
    possibleEnemies: candidateEnemies,
    possibleEvents: region.possibleEvents,
    chosenEventType,
    allowedChoices,
    recentEvents: player.eventLog.slice(-3)
  };

  let narrative;
  try {
    narrative = await generateEventNarrative(context);
  } catch (err) {
    narrative = buildFallbackNarrative(chosenEventType, region, candidateEnemies, candidateNPCs, allowedChoices);
  }

  const safeEvent = sanitizeNarrative(narrative, {
    chosenEventType,
    candidateEnemies,
    candidateNPCs,
    allowedChoices,
    region
  });

  const difficultyMult = DIFFICULTY_MULTIPLIERS[campaign.aiSettings?.difficulty] || DIFFICULTY_MULTIPLIERS.normal;
  const fullEvent = {
    ...safeEvent,
    id: `evt_${Date.now()}`,
    regionId: region.id,
    mechanics:
      safeEvent.eventType === "Combat"
        ? { enemies: safeEvent.participants.map((name) => scaleEnemy(name, campaign.enemies[name], difficultyMult)) }
        : null
  };

  player.pendingEvent = fullEvent;
  player.eventLog.push(safeEvent.title);
  decayHunger(player, 2);
  return fullEvent;
}

function generateEventFallbackOnly(player, campaign, region) {
  const chosenEventType = "Lore";
  const allowedChoices = CHOICES_BY_EVENT_TYPE.Lore;
  const fullEvent = {
    eventType: chosenEventType,
    title: `Quiet moment in ${region.name}`,
    summary: "",
    participants: [],
    description: `Nothing stirs in ${region.name} right now.`,
    dialogue: null,
    choices: allowedChoices,
    id: `evt_${Date.now()}`,
    regionId: region.id,
    mechanics: null
  };
  player.pendingEvent = fullEvent;
  player.eventLog.push(fullEvent.title);
  decayHunger(player, 2);
  return fullEvent;
}

// Applies the campaign's difficulty preset (see store/campaigns.js
// DIFFICULTY_MULTIPLIERS) to a base enemy definition. Never mutates the
// campaign's own enemy catalog — scaling happens fresh per encounter.
function scaleEnemy(name, base, mult) {
  return {
    name,
    hp: Math.max(1, Math.round(base.hp * mult.hp)),
    minDmg: Math.max(0, Math.round(base.minDmg * mult.dmg)),
    maxDmg: Math.max(1, Math.round(base.maxDmg * mult.dmg)),
    xp: Math.max(1, Math.round(base.xp * mult.xp)),
    loot: base.loot
  };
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

function sanitizeNarrative(raw, { chosenEventType, candidateEnemies, candidateNPCs, allowedChoices, region }) {
  const validPool = chosenEventType === "Combat" ? candidateEnemies : candidateNPCs;

  let participants = Array.isArray(raw?.participants) ? raw.participants.filter((p) => validPool.includes(p)) : [];
  if (chosenEventType === "Combat" && participants.length === 0) {
    participants = [pickOne(candidateEnemies)];
  }
  if (["NPC", "Quest"].includes(chosenEventType) && participants.length === 0 && candidateNPCs.length) {
    participants = [pickOne(candidateNPCs)];
  }

  const choices =
    Array.isArray(raw?.choices) && raw.choices.every((c) => allowedChoices.includes(c)) && raw.choices.length
      ? raw.choices
      : allowedChoices;

  return {
    eventType: chosenEventType,
    title: typeof raw?.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 80) : `${chosenEventType} in ${region.name}`,
    summary: typeof raw?.summary === "string" ? raw.summary.slice(0, 300) : "",
    participants,
    description: typeof raw?.description === "string" ? raw.description.slice(0, 2000) : "",
    dialogue: typeof raw?.dialogue === "string" ? raw.dialogue.slice(0, 1000) : null,
    choices
  };
}

// ---------------------------------------------------------------------------
// LOOK SURROUNDINGS — global action, always available, no encounter roll.
// Surfaces 1-3 interactable resource nodes; AI only narrates what's noticed.
// ---------------------------------------------------------------------------
export async function lookSurroundings(playerId) {
  const player = getPlayer(playerId);
  const campaign = getCampaign(player.campaignId);
  const region = campaign.regions[player.location];
  if (player.pendingEvent) throw new Error("Resolve the current event first");

  const pool = region.resourceNodes || [];
  const nodes = pickMany(pool, Math.min(3, pool.length));
  const nodeLabels = nodes.map((n) => `${n.action}: ${n.name}`);
  const allowedChoices = [...nodeLabels, "Move On"];

  const context = {
    campaign: campaignMeta(campaign),
    player: {
      name: player.name,
      level: player.level,
      hp: player.hp,
      maxHp: player.maxHp,
      hunger: player.hunger,
      starving: player.starving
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
    nearbyNPCs: [],
    possibleEnemies: [],
    resourceOptions: nodes.map((n) => ({ name: n.name, action: n.action })),
    possibleEvents: ["Look"],
    chosenEventType: "Look",
    allowedChoices,
    recentEvents: player.eventLog.slice(-3)
  };

  let narrative;
  try {
    narrative = await generateEventNarrative(context);
  } catch (err) {
    narrative = null;
  }

  const title =
    typeof narrative?.title === "string" && narrative.title.trim()
      ? narrative.title.trim().slice(0, 80)
      : `Surveying ${region.name}`;
  const description =
    typeof narrative?.description === "string" && narrative.description.trim()
      ? narrative.description.slice(0, 2000)
      : nodes.length
      ? `You take stock of your surroundings. You notice: ${nodes.map((n) => n.name.toLowerCase()).join(", ")}.`
      : `You take stock of your surroundings in ${region.name}. Nothing of note stands out right now.`;
  const choices =
    Array.isArray(narrative?.choices) && narrative.choices.length && narrative.choices.every((c) => allowedChoices.includes(c))
      ? narrative.choices
      : allowedChoices;

  const fullEvent = {
    eventType: "Look",
    id: `evt_${Date.now()}`,
    regionId: region.id,
    title,
    description,
    dialogue: null,
    choices,
    mechanics: { nodes }
  };

  player.pendingEvent = fullEvent;
  player.eventLog.push(title);
  decayHunger(player, 1);
  return fullEvent;
}

// ---------------------------------------------------------------------------
// CHOICE RESOLUTION — 100% deterministic, engine-only. AI is never consulted.
// ---------------------------------------------------------------------------
export function resolveChoice(playerId, choice) {
  const player = getPlayer(playerId);
  const campaign = getCampaign(player.campaignId);
  const event = player.pendingEvent;
  if (!event) throw new Error("No pending event to resolve");
  if (!event.choices.includes(choice)) throw new Error("Invalid choice for this event");

  let result;
  switch (event.eventType) {
    case "Combat":
      result = resolveCombat(player, campaign, event, choice);
      break;
    case "Quest":
      result = resolveQuest(player, event, choice);
      break;
    case "Discovery":
    case "Treasure":
      result = resolveLoot(player, campaign, event, choice);
      break;
    case "Look":
      result = resolveLook(player, campaign, event, choice);
      break;
    default:
      result = { outcome: "resolved", steps: [{ type: "system", text: `You ${choice.toLowerCase()}.` }] };
  }

  player.pendingEvent = null;
  return { player: publicPlayer(player), result };
}

function resolveCombat(player, campaign, event, choice) {
  if (choice === "Retreat") {
    return { outcome: "retreat", steps: [{ type: "system", text: "You disengage and retreat safely." }] };
  }
  if (choice === "Observe") {
    return {
      outcome: "observe",
      steps: [{ type: "system", text: `You watch the ${event.participants.join(", ")} from a distance.` }]
    };
  }

  // Attack: deterministic round-by-round resolution. Steps are returned as a
  // structured array (not a joined string) so the client can animate them
  // appearing one at a time instead of dumping the whole fight at once.
  const derived = computeDerived(player, campaign);
  const steps = [];
  let totalXp = 0;
  const loot = [];
  decayHunger(player, 2);

  for (const enemy of event.mechanics.enemies) {
    let enemyHp = enemy.hp;
    steps.push({ type: "encounter", text: `${enemy.name} squares up. (${enemyHp} HP)` });

    while (enemyHp > 0 && player.hp > 0) {
      let playerDmg = randomInt(3, 8) + Math.floor(player.level * 1.5) + derived.weaponDmgBonus + Math.floor(derived.stats.STR / 3);
      if (player.starving) playerDmg = Math.floor(playerDmg * 0.7);
      enemyHp -= playerDmg;
      steps.push({
        type: "playerHit",
        text: `You strike ${enemy.name} for ${playerDmg} damage.`,
        remainingEnemyHp: Math.max(enemyHp, 0)
      });

      if (enemyHp <= 0) {
        steps.push({ type: "enemyDefeated", text: `${enemy.name} is defeated.` });
        break;
      }

      let enemyDmg = Math.max(0, randomInt(enemy.minDmg, enemy.maxDmg) - derived.armorDefense);
      player.hp = Math.max(0, player.hp - enemyDmg);
      steps.push({
        type: "enemyHit",
        text: `${enemy.name} hits you for ${enemyDmg} damage.`,
        remainingPlayerHp: player.hp
      });

      if (player.hp <= 0) {
        steps.push({ type: "playerDown", text: "Your vision fades as you go down..." });
        break;
      }
    }

    if (player.hp <= 0) break;

    totalXp += enemy.xp;
    const dropped = weightedPickFromList(enemy.loot);
    if (dropped && dropped !== "Nothing") loot.push(dropped);
  }

  if (player.hp <= 0) {
    player.hp = 1; // MVP: never actually kill the player, just leave them badly hurt
    announce(campaign, player, `${player.name} was badly wounded by ${event.participants.join(", ")} in ${event.regionId}.`);
    return { outcome: "defeat", steps, xp: 0, loot: [] };
  }

  player.xp += totalXp;
  loot.forEach((itemId) => addItem(player, itemId, 1));
  const leveledUp = maybeLevelUp(player, campaign);

  announce(campaign, player, `${player.name} defeated ${event.participants.join(", ")} in ${campaign.regions[event.regionId]?.name || event.regionId}.`);
  if (leveledUp) announce(campaign, player, `${player.name} reached level ${player.level}!`);

  return { outcome: "victory", steps, xp: totalXp, loot, leveledUp };
}

function resolveQuest(player, event, choice) {
  if (choice === "Accept Quest") {
    const quest = { title: event.title, giver: event.participants[0] || "Unknown", status: "active" };
    player.activeQuests.push(quest);
    return { outcome: "quest_accepted", steps: [{ type: "system", text: `You accept "${event.title}" from ${quest.giver}.` }] };
  }
  if (choice === "Ask for More Detail") {
    return { outcome: "quest_detail", steps: [{ type: "system", text: event.dialogue || event.description }] };
  }
  return { outcome: "quest_declined", steps: [{ type: "system", text: "You decline the offer." }] };
}

function resolveLoot(player, campaign, event, choice) {
  if (choice === "Ignore" || choice === "Leave It") {
    return { outcome: "ignored", steps: [{ type: "system", text: "You leave it undisturbed and move on." }] };
  }
  // MVP default table for generic discoveries/treasure not tied to a specific enemy.
  const fallbackTable = Object.values(campaign.enemies)[0]?.loot || [{ item: "Nothing", weight: 100, qty: 1 }];
  const item = weightedPickFromList(fallbackTable);
  if (item && item !== "Nothing") addItem(player, item, 1);
  return {
    outcome: item && item !== "Nothing" ? "found_item" : "found_nothing",
    steps: [
      {
        type: item && item !== "Nothing" ? "success" : "system",
        text: item && item !== "Nothing" ? `You find: ${campaign.items[item]?.name || item}.` : "You find nothing of value."
      }
    ],
    loot: item && item !== "Nothing" ? [item] : []
  };
}

// Stat-check interaction resolution for "Look surroundings" nodes.
function resolveLook(player, campaign, event, choice) {
  if (choice === "Move On") {
    return { outcome: "moved_on", steps: [{ type: "system", text: "You move on." }] };
  }

  const node = event.mechanics.nodes.find((n) => `${n.action}: ${n.name}` === choice);
  if (!node) throw new Error("Unknown interaction");

  const derived = computeDerived(player, campaign);
  const statValue = derived.stats[node.stat] ?? 5;
  const check = rollCheck(statValue, node.difficulty);
  decayHunger(player, node.hungerCost || 1);

  const steps = [
    {
      type: "system",
      text: `${node.action} check: d20(${check.roll}) + ${node.stat}(${statValue}) = ${check.total} vs DC ${node.difficulty}`
    }
  ];

  if (check.success) {
    const item = weightedPickFromList(node.yields);
    if (item && item !== "Nothing") {
      const yieldEntry = node.yields.find((y) => y.item === item);
      const qty = yieldEntry?.qty || 1;
      addItem(player, item, qty);
      steps.push({ type: "success", text: `Success! You obtain ${qty}x ${campaign.items[item]?.name || item}.` });
      return { outcome: "interact_success", steps, loot: [item] };
    }
    steps.push({ type: "success", text: "Success, but you come away empty-handed this time." });
    return { outcome: "interact_success", steps, loot: [] };
  }

  steps.push({ type: "fail", text: "You fail to find anything useful." });
  return { outcome: "interact_fail", steps, loot: [] };
}

// ---------------------------------------------------------------------------
// GLOBAL ACTIONS — always available regardless of region/danger level.
// ---------------------------------------------------------------------------
export function restPlayer(playerId) {
  const player = getPlayer(playerId);
  const campaign = getCampaign(player.campaignId);
  if (player.pendingEvent) throw new Error("Resolve the current event first");
  const region = campaign.regions[player.location];
  const derived = computeDerived(player, campaign);

  const interruptChance = region.danger * 8; // % chance, 0 in town
  const roll = randomInt(1, 100);

  if (region.danger > 0 && roll <= interruptChance) {
    const healed = Math.floor(player.maxHp * 0.15);
    player.hp = Math.min(player.maxHp, player.hp + healed);
    decayHunger(player, derived.flags.secondWind ? 10 : 15);
    advanceTime(player);
    return {
      interrupted: true,
      steps: [
        { type: "fail", text: "Your rest is cut short — something moves in the dark." },
        { type: "system", text: `You recover ${healed} HP before springing awake.` }
      ]
    };
  }

  const healed = player.maxHp - player.hp;
  player.hp = player.maxHp;
  decayHunger(player, derived.flags.secondWind ? 12 : 20);
  advanceTime(player);
  advanceTime(player);

  return {
    interrupted: false,
    steps: [{ type: "success", text: `You rest and recover ${healed} HP. Time passes: it is now ${player.worldState.time}.` }]
  };
}

export function cookItem(playerId, itemId) {
  const player = getPlayer(playerId);
  const campaign = getCampaign(player.campaignId);
  const itemDef = campaign.items[itemId];
  if (!itemDef || itemDef.type !== "food" || !itemDef.raw) throw new Error("That cannot be cooked.");
  if (!findStack(player, itemId)) throw new Error("You do not have that item.");
  removeItem(player, itemId, 1);
  const cookedId = itemDef.cooksInto;
  const cookedDef = campaign.items[cookedId] || { name: cookedId };
  addItem(player, cookedId, 1);
  return { itemId, cookedInto: cookedId, log: `You cook ${itemDef.name} into ${cookedDef.name}.` };
}

export function eatItem(playerId, itemId) {
  const player = getPlayer(playerId);
  const campaign = getCampaign(player.campaignId);
  const itemDef = campaign.items[itemId];
  if (!itemDef || itemDef.type !== "food") throw new Error("That is not edible.");
  if (!findStack(player, itemId)) throw new Error("You do not have that item.");
  removeItem(player, itemId, 1);
  const before = player.hunger;
  player.hunger = clamp(player.hunger + itemDef.fill, 0, 100);
  if (player.hunger > 0) player.starving = false;
  return { itemId, restored: player.hunger - before, log: `You eat ${itemDef.name}. Hunger +${player.hunger - before}.` };
}

// ---------------------------------------------------------------------------
// EQUIPMENT
// ---------------------------------------------------------------------------
export function equipItem(playerId, itemId) {
  const player = getPlayer(playerId);
  const campaign = getCampaign(player.campaignId);
  const item = campaign.items[itemId];
  if (!item) throw new Error("Unknown item.");
  if (!["weapon", "armor"].includes(item.type)) throw new Error("That cannot be equipped.");
  if (!findStack(player, itemId)) throw new Error("You do not have that item.");

  if (item.type === "armor") {
    const slot = item.slot; // head | hands
    if (player.equipment[slot]) addItem(player, player.equipment[slot], 1);
    removeItem(player, itemId, 1);
    player.equipment[slot] = itemId;
  } else {
    if (item.weightClass === "heavy") {
      if (player.equipment.weaponMain) addItem(player, player.equipment.weaponMain, 1);
      if (player.equipment.weaponOff && player.equipment.weaponOff !== "__occupied__") addItem(player, player.equipment.weaponOff, 1);
      removeItem(player, itemId, 1);
      player.equipment.weaponMain = itemId;
      player.equipment.weaponOff = "__occupied__"; // heavy weapons take both hands
    } else {
      // switching from a heavy weapon to a light one frees both slots first
      if (player.equipment.weaponOff === "__occupied__") {
        addItem(player, player.equipment.weaponMain, 1);
        player.equipment.weaponMain = null;
        player.equipment.weaponOff = null;
      }
      if (!player.equipment.weaponMain) {
        removeItem(player, itemId, 1);
        player.equipment.weaponMain = itemId;
      } else if (!player.equipment.weaponOff) {
        removeItem(player, itemId, 1);
        player.equipment.weaponOff = itemId;
      } else {
        // both hands full of light weapons: replace main hand
        addItem(player, player.equipment.weaponMain, 1);
        removeItem(player, itemId, 1);
        player.equipment.weaponMain = itemId;
      }
    }
  }

  syncDerivedHp(player, campaign);
  return player;
}

export function unequipItem(playerId, slot) {
  const player = getPlayer(playerId);
  const campaign = getCampaign(player.campaignId);
  if (!["head", "hands", "weaponMain", "weaponOff"].includes(slot)) throw new Error("Invalid slot.");

  if (slot === "weaponOff" && player.equipment.weaponOff === "__occupied__") {
    if (player.equipment.weaponMain) addItem(player, player.equipment.weaponMain, 1);
    player.equipment.weaponMain = null;
    player.equipment.weaponOff = null;
  } else if (player.equipment[slot] && player.equipment[slot] !== "__occupied__") {
    addItem(player, player.equipment[slot], 1);
    player.equipment[slot] = null;
  }

  syncDerivedHp(player, campaign);
  return player;
}

// ---------------------------------------------------------------------------
// LEVELING — stat points + skill points, spent via these endpoints.
// ---------------------------------------------------------------------------
function maybeLevelUp(player, campaign) {
  let leveled = false;
  while (player.xp >= player.level * 50) {
    player.xp -= player.level * 50;
    player.level += 1;
    player.statPoints += 3;
    player.skillPoints += 1;
    leveled = true;
  }
  if (leveled) {
    syncDerivedHp(player, campaign);
    player.hp = player.maxHp;
    player.lastLevelUp = player.level;
  }
  return leveled;
}

export function allocateStat(playerId, statKey) {
  const player = getPlayer(playerId);
  const campaign = getCampaign(player.campaignId);
  if (!STAT_KEYS.includes(statKey)) throw new Error("Invalid stat.");
  if (player.statPoints <= 0) throw new Error("No stat points available.");
  player.stats[statKey] += 1;
  player.statPoints -= 1;
  syncDerivedHp(player, campaign);
  return player;
}

export function learnSkill(playerId, skillId) {
  const player = getPlayer(playerId);
  const campaign = getCampaign(player.campaignId);
  const skill = campaign.skillTree[skillId];
  if (!skill) throw new Error("Unknown skill.");
  if (player.unlockedSkills.includes(skillId)) throw new Error("Already learned.");
  if (player.skillPoints <= 0) throw new Error("No skill points available.");
  if (player.level < skill.requiresLevel) throw new Error(`Requires level ${skill.requiresLevel}.`);
  if (skill.prerequisite && !player.unlockedSkills.includes(skill.prerequisite)) {
    throw new Error(`Requires "${campaign.skillTree[skill.prerequisite].name}" first.`);
  }
  player.unlockedSkills.push(skillId);
  player.skillPoints -= 1;
  syncDerivedHp(player, campaign);
  return player;
}

// ---------------------------------------------------------------------------
export function publicPlayer(player) {
  const { pendingEvent, ...rest } = player;
  return { ...rest, hasPendingEvent: Boolean(pendingEvent), pendingEvent };
}

// Raw in-memory player map, used only by store/persistence.js.
export function playerStore() {
  return players;
}
