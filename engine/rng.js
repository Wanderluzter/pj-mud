// Small deterministic RNG utility. All mechanical outcomes (event type,
// enemy stat rolls, loot, combat damage) go through here — never through
// the AI. Swap Math.random() for a seeded PRNG later if you want replayable
// runs; the interface is already isolated for that.

export function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function weightedPick(weightMap) {
  const entries = Object.entries(weightMap).filter(([, w]) => w > 0);
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  if (total <= 0) return null;
  let roll = Math.random() * total;
  for (const [key, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return key;
  }
  return entries[entries.length - 1][0];
}

export function weightedPickFromList(items) {
  // items: [{ item, weight }]
  return weightedPick(Object.fromEntries(items.map((i) => [i.item, i.weight])));
}

export function pickOne(arr) {
  return arr[randomInt(0, arr.length - 1)];
}

export function pickMany(arr, count) {
  const pool = [...arr];
  const result = [];
  while (pool.length && result.length < count) {
    const idx = randomInt(0, pool.length - 1);
    result.push(pool.splice(idx, 1)[0]);
  }
  return result;
}

// d20 + stat vs a static difficulty class. Used for Forage/Hunt/Mine/Fish
// interactions from "Look surroundings" — always engine-side, never the AI.
export function rollCheck(statValue, difficulty) {
  const roll = randomInt(1, 20);
  const total = roll + statValue;
  return { roll, statValue, total, difficulty, success: total >= difficulty };
}
