# Ashwake — MUD Event Engine MVP

A minimal text-MUD backend + terminal-style frontend where **the game engine
owns every rule** (regions, valid enemies/NPCs, event weighting, combat math,
loot, XP) and **an LLM via OpenRouter only narrates** — it picks flavor text
inside a shell the engine already built, and never touches numbers.

This matches the "AI Game Master" contract: the model is a creative director,
not a rules engine.

## How it works

```
Player clicks "seek an event"
        │
        ▼
engine/gameEngine.js
  ├─ picks event TYPE (Combat/NPC/Quest/Discovery/Lore/Treasure)
  │    weighted by the current region's danger level (world/regions.js)
  ├─ picks the CANDIDATE POOL (which enemies/NPCs are even possible here)
  ├─ builds a strict JSON context: player, world state, weather, time,
  │    active quests, candidate pools, and the exact allowed choice list
  ▼
engine/openrouter.js
  ├─ sends that context + a system prompt to OpenRouter (JSON mode)
  ├─ model returns: title, summary, description, dialogue, participants,
  │    choices — MUST stay inside the given pools/choices
  ▼
engine/gameEngine.js (sanitizeNarrative)
  ├─ strips anything outside the whitelist (hallucinated enemy? dropped)
  ├─ falls back to a canned event if the API call fails or key is missing
  ▼
Client renders the event card + choice buttons
        │
        ▼ (player picks "Attack" / "Accept Quest" / etc.)
engine/gameEngine.js (resolveChoice)
  ├─ 100% deterministic: dice rolls, HP, XP, loot tables — no AI call here
  ▼
Updated player state returned to client
```

The AI is **never** asked to resolve combat, assign rewards, or decide what
regions/enemies exist — it only fills in the words for choices the engine
already made. If the OpenRouter call fails (no key, rate limit, bad JSON),
the game keeps working via `buildFallbackNarrative()`.

## Project layout

```
world/regions.js      Static world data: regions, danger levels, valid
                       enemy/NPC pools per region, enemy stat table, loot
                       tables. This is the ONLY place that defines what can
                       exist — edit this to add content, not the AI prompt.
engine/rng.js          Deterministic random helpers (engine-only rolls).
engine/openrouter.js   OpenRouter client + system prompt + JSON parsing.
engine/gameEngine.js   Player state, event orchestration, validation/
                       sanitization of AI output, and mechanical resolution.
server.js              Express API.
public/                Terminal-style frontend (vanilla JS, no build step).
```

## Setup

```bash
npm install
cp .env.example .env
# edit .env and paste your OpenRouter key from https://openrouter.ai/keys
npm start
```

Open http://localhost:3000.

Without an API key set, the app still runs — every event just uses the
offline fallback narration instead of calling OpenRouter, so you can develop
the mechanics without burning API calls.

## Extending it

- **Add a region:** add an entry to `REGIONS` in `world/regions.js` with its
  own `possibleEnemies`, `possibleNPCs`, `possibleEvents`, and
  `connectedRegions`. Nothing else needs to change.
- **Add an enemy:** add it to some region's `possibleEnemies` AND to
  `ENEMY_STATS` (hp/damage/xp/loot table). If you forget the stats entry,
  combat will throw — that's intentional, it means the AI can't summon
  enemies the engine doesn't know how to fight.
- **Add an event type:** add it to a region's `possibleEvents`, give it a
  weight in `EVENT_WEIGHTS_BY_DANGER`, add its choice list to
  `CHOICES_BY_EVENT_TYPE` in `gameEngine.js`, and add a `resolveX()` handler
  if it needs mechanical resolution.
- **Swap models:** change `OPENROUTER_MODEL` in `.env`. Any model that
  supports OpenRouter's `response_format: json_object` works; cheap/fast
  options like `anthropic/claude-3.5-haiku` or `openai/gpt-4o-mini` are
  plenty for narration-only calls.

## What's intentionally out of scope for this MVP

- Persistence (player state is in-memory; swap `Map` in `gameEngine.js` for
  a DB when you need it).
- Auth/multiplayer.
- Retry/backoff tuning on the OpenRouter call (there's a single fallback,
  no retry-with-backoff).
- Streaming responses (events return as one JSON blob, not token-by-token).
