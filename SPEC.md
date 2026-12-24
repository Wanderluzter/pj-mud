# SPEC — Haze Maze as a Campaign Engine

## Goal

Turn the single hardcoded demo world into a **base system**: anyone can become
a Master, define their own world/lore/regions/items/enemies through a Master
console, share a join code, and have other people create characters and play
in that world together. The AI is always the Game Master at the table, but it
narrates strictly inside whatever the Master defined beforehand — same
"engine owns rules, AI narrates" contract as before, just with the rules now
authored by a user instead of hardcoded in `world/*.js`.

## Core concepts

- **Campaign** — a world. Has a name, lore/tone (free text fed to the AI),
  house-rule notes for the GM, and its own regions/items/enemies/skill tree.
  Created and edited by a **Master** through `/api/campaigns`, gated by a
  `masterKey` returned once at creation (lightweight auth — good enough for
  an MVP, not production security).
- **Join code** — a short code (`ABC123`) other people use to find and join
  a campaign's live party. There is one live "session" per campaign — a
  campaign *is* its own session/table. (A campaign supporting multiple
  concurrent parties is a natural extension, not built here.)
- **Character** — same player model as before (stats, hunger, inventory,
  equipment, skills), now scoped to a `campaignId`. Created via
  `POST /api/campaigns/:id/characters`.
- **Party** — everyone who has created a character in a campaign.
  `GET /api/campaigns/:id/party` returns a live roster (name/level/HP/
  location) for a simple presence panel, polled by the client.
- **Shared log** — a capped, campaign-wide feed ("Kael defeated a Wolf in
  Northern Forest") appended on notable events, polled the same way.

## What "the AI is the GM, but everything is pre-defined" means in practice

Nothing changes about the enforcement model from the original engine: the
AI is only ever asked to narrate inside a shell the *engine* built
(event type, candidate enemies/NPCs/resource nodes, valid choices), and its
output is sanitized against the campaign's own whitelists before being
trusted. What's new is that those whitelists — and the tone/lore coloring
the narration — come from `campaign.regions` / `campaign.items` /
`campaign.enemies` / `campaign.lore` / `campaign.gmNotes` instead of the
static `world/*.js` files. A Master who never adds a "Dragon" to their
campaign will never see the AI produce one, for the same structural reason
combat outcomes can't be hallucinated: the engine won't accept it.

## Data model

```
Campaign {
  id, name, tagline, lore, tone, gmNotes, masterKey, joinCode, createdAt,
  startRegionId,
  regions:   { [regionId]: RegionDef },
  items:     { [itemId]:   ItemDef },
  enemies:   { [name]:     { hp, minDmg, maxDmg, xp, loot: [{item, weight, qty}] } },  // "Fauna"
  npcs:      { [name]:     { name, role, faction, personality, description } },        // "Characters"
  resourceTemplates: { [name]: ResourceNodeDef },                                       // "Flora"
  classes:   { [classId]:  { id, name, description, statBonuses, startingItems } },
  skillTree: { [skillId]:  SkillDef },      // cloned default per campaign
  aiSettings: { eventTypeWeights, difficulty, aiTemperature },
  customCollections: { [collectionId]: { id, name, entries: { [entryId]: {id, name, fields} } } },
  members:  [{ playerId, name }],
  sharedLog: [{ ts, authorName, text }]    // capped ring buffer
}
```

`RegionDef` / `ItemDef` / `SkillDef` keep the exact shapes from the original
`world/regions.js` / `world/items.js` / `world/skills.js` — those files now
only serve as the **seed data for the built-in Demo campaign** (`Quick
Start`), and as the schema reference for what a Master can define.

A region's `possibleEnemies` / `possibleNPCs` are arrays of names that must
exist in `campaign.enemies` / `campaign.npcs` respectively — the Master
console only ever lets you pick from those catalogs (checkboxes), so a
region can't reference something that doesn't exist. `resourceNodes` on a
region are cloned from `campaign.resourceTemplates` (picked by name) and/or
typed directly as one-off nodes; either way the engine reads them as plain
node objects, same as before.

`aiSettings.eventTypeWeights` is a `{Combat, NPC, Quest, Discovery,
Treasure, Lore}` map of percentage multipliers (100 = unchanged) applied on
top of the danger-based base weights before the engine picks an event type.
`aiSettings.difficulty` is one of `easy|normal|hard|deadly`, applied as a
multiplier to a fauna's hp/dmg/xp *at the moment an encounter is generated*
— the authored base numbers in the Fauna & Flora tab never change.
`aiSettings.aiTemperature` is passed straight through as the OpenRouter
`temperature` parameter.

`customCollections` are Master-defined free-form tabs (e.g. "Factions")
with simple name+field entries. Unlike every other catalog here, they are
**not mechanically whitelisted** — there's no generic engine-level
resolution for an arbitrary custom entity type. Their only job is to be
formatted into the AI system prompt as additional world facts (see
`store/campaigns.js#formatCustomFacts` and `engine/openrouter.js`), so the
Master can hand the AI more lore to stay consistent with, without every
custom tab needing bespoke gameplay code.

## What's fully implemented

- Campaign CRUD (create, read, add/delete region, add/delete item, add/
  delete enemy, add/delete NPC, add/delete flora/resource template, add/
  delete class, custom lore collections), master-key gated mutations.
- Join-by-code, character creation scoped to a campaign, with a
  Master-defined class (stat bonuses + starting loadout).
- Full gameplay loop (combat, look/forage, rest, cook/eat, equip, level up,
  skills) now reading from `campaign.*` instead of hardcoded imports.
- AI narration context includes `campaign.tone` / `campaign.lore` /
  `campaign.gmNotes` / custom-collection facts on every call (event
  generation and "look").
- **AI behavior tuning**: per-event-type frequency multipliers, a
  difficulty preset that scales fauna HP/damage/XP at encounter time
  (never mutating the authored base stats), and an AI-creativity
  (temperature) slider — all Master-controlled, all applied at the engine
  level so the AI itself never sees or negotiates these numbers.
- Party roster + shared log endpoints, polled by the client.
- **A tabbed Master console**: World (lore/tone/house-rules + regions),
  Characters (NPC catalog), Fauna & Flora (combat creatures + reusable
  "look surroundings" resource nodes), Items, Classes, AI Behavior, and
  Custom (free-form Master-defined lore collections — factions, deities,
  rumors, whatever a built-in tab doesn't cover). Regions reference
  fauna/characters/flora by checkbox from their respective catalogs rather
  than free text, so the whitelist enforcement described above actually
  has real catalogs behind it.
- A built-in seeded "Demo" campaign (join code `DEMO`) so Quick Start still
  works with zero setup, using the original Haze Maze world (formerly Ashwake) as its content —
  now including a full NPC catalog, flora templates, and 3 starter classes.

## Explicit scope cuts (documented, not built)

- **Real-time sync** — party/log updates are polled (every few seconds),
  not pushed via WebSocket. Fine for a turn-based text MUD, not "everyone
  sees the same combat log update instantly."
- **Synchronous shared combat** — each character still resolves their own
  encounters independently (like an async tabletop where the DM narrates
  everyone's turn separately), not a live multi-player battle against one
  shared enemy pool.
- **Skill tree editing in the Master UI** — the data model supports
  per-campaign skill trees and the API can be extended to edit them, but the
  console only exposes lore/regions/items/enemies. Every new campaign gets
  the same default 6-node tree.
- **Auth** — `masterKey` is a bearer secret returned once, stored
  client-side (localStorage). No accounts, no real permissions system.
- **Persistence** — still in-memory (`Map`s), same as the original engine.
  Restarting the server wipes all campaigns/characters.
- **AI-assisted world generation** — a "draft my world with AI" button in
  the Master console is a natural extension but isn't built; all authoring
  is manual, per the requirement that the Master fully defines the world.
