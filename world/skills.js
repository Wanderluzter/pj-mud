// ---------------------------------------------------------------------------
// STATIC SKILL TREE
// ---------------------------------------------------------------------------
// Purely mechanical, purely engine-side. Leveling up grants skillPoints;
// spending one here applies a flat stat bonus or unlocks a combat flag that
// engine/gameEngine.js's computeDerived() reads. The AI never sees this file.
// ---------------------------------------------------------------------------

export const SKILL_TREE = {
  toughness: {
    id: "toughness",
    name: "Toughness",
    tier: 1,
    requiresLevel: 1,
    prerequisite: null,
    cost: 1,
    effect: { statBonus: { VIT: 2 } },
    description: "+2 VIT (more max HP)."
  },
  iron_grip: {
    id: "iron_grip",
    name: "Iron Grip",
    tier: 1,
    requiresLevel: 1,
    prerequisite: null,
    cost: 1,
    effect: { statBonus: { STR: 2 } },
    description: "+2 STR (more melee damage)."
  },
  quick_feet: {
    id: "quick_feet",
    name: "Quick Feet",
    tier: 1,
    requiresLevel: 1,
    prerequisite: null,
    cost: 1,
    effect: { statBonus: { AGI: 2 } },
    description: "+2 AGI (better foraging/hunting checks)."
  },
  second_wind: {
    id: "second_wind",
    name: "Second Wind",
    tier: 2,
    requiresLevel: 3,
    prerequisite: "toughness",
    cost: 1,
    effect: { flag: "secondWind" },
    description: "Resting restores extra HP and costs less hunger."
  },
  dual_strike: {
    id: "dual_strike",
    name: "Dual Strike",
    tier: 2,
    requiresLevel: 3,
    prerequisite: "quick_feet",
    cost: 1,
    effect: { flag: "dualStrike" },
    description: "+3 bonus damage while dual-wielding two light weapons."
  },
  heavy_hands: {
    id: "heavy_hands",
    name: "Heavy Hands",
    tier: 2,
    requiresLevel: 3,
    prerequisite: "iron_grip",
    cost: 1,
    effect: { flag: "heavyHands" },
    description: "+4 bonus damage while wielding a heavy weapon."
  }
};
