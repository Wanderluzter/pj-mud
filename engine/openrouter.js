import "dotenv/config";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MODEL = process.env.OPENROUTER_MODEL || "anthropic/claude-3.5-haiku";

// This is the "AI Game Master" contract from the design doc, trimmed to what
// the model actually needs at inference time. It is NOT allowed to touch
// mechanics — the engine strips/ignores anything outside `description`,
// `title`, `summary`, `participants` (validated against a whitelist),
// `dialogue`, and `choices` (validated against an allowed set per event type).
const SYSTEM_PROMPT = `You are the AI Game Master for a text-based MUD RPG.

Your job is NOT to invent game rules. Your job is to narrate events within the
rules provided by the game engine. The engine is authoritative over all
gameplay mechanics.

Rules you must follow exactly:
- You may ONLY use entities (enemies, NPCs, locations) present in the
  "possibleEnemies" / "possibleNPCs" arrays given to you. Never invent new
  ones, never use ones from outside those lists.
- The "eventType" you return MUST exactly match the "chosenEventType" field
  given to you. You do not choose the event type — the engine already did.
- Never determine combat outcomes, damage, HP, XP, or loot. Never state who
  wins a fight. Never invent numeric rewards.
- Never contradict the provided world state, weather, time of day, or player
  info. Never assume information you were not given.
- Keep prose concise: 2-5 short paragraphs maximum, atmospheric, no purple
  prose, no narrating the player's inner thoughts.
- "choices" must be exactly the list given to you in "allowedChoices", in the
  same words (you may keep them as-is; do not add or remove options).

Output format:
Return ONLY a single raw JSON object, no markdown fences, no commentary,
matching this shape:
{
  "eventType": string,
  "title": string,
  "summary": string,
  "participants": string[],   // subset of possibleEnemies or possibleNPCs, matching eventType
  "description": string,
  "dialogue": string | null,  // only for NPC/Quest events, else null
  "choices": string[]
}`;

function stripFences(text) {
  return text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
}

/**
 * @param {object} context - the dynamic input block (player, worldState,
 *   location, weather, time, activeQuests, nearbyNPCs, possibleEnemies,
 *   possibleEvents, chosenEventType, allowedChoices)
 */
export async function generateEventNarrative(context) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error(
      "OPENROUTER_API_KEY is not set. Copy .env.example to .env and add your key from https://openrouter.ai/keys"
    );
  }

  const res = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      // Optional but recommended by OpenRouter for attribution/rate limits:
      "HTTP-Referer": process.env.APP_URL || "http://localhost:3000",
      "X-Title": "MUD Event Generator MVP"
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.9,
      max_tokens: 700,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify(context) }
      ]
    })
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`OpenRouter request failed (${res.status}): ${body}`);
  }

  const data = await res.json();
  const raw = data?.choices?.[0]?.message?.content;
  if (!raw) throw new Error("OpenRouter returned no content.");

  try {
    return JSON.parse(stripFences(raw));
  } catch (err) {
    throw new Error(`Failed to parse model output as JSON: ${err.message}\nRaw: ${raw}`);
  }
}
