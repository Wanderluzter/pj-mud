// ---------------------------------------------------------------------------
// STATIC ITEM CATALOG
// ---------------------------------------------------------------------------
// Every equippable/consumable thing in the game lives here. The AI never
// invents items — it only narrates around loot the engine already rolled
// from world/regions.js's LOOT_TABLES, which reference these ids.
// ---------------------------------------------------------------------------

export const ITEMS = {
  // --- Weapons: light (one-handed, can dual-wield) ------------------------
  rusty_dagger: { id: "rusty_dagger", name: "Rusty Dagger", type: "weapon", weightClass: "light", slot: "weapon", dmgBonus: 2 },
  hunting_knife: { id: "hunting_knife", name: "Hunting Knife", type: "weapon", weightClass: "light", slot: "weapon", dmgBonus: 3 },
  short_sword: { id: "short_sword", name: "Short Sword", type: "weapon", weightClass: "light", slot: "weapon", dmgBonus: 4 },

  // --- Weapons: heavy (two-handed, occupies both weapon slots) ------------
  battle_axe: { id: "battle_axe", name: "Battle Axe", type: "weapon", weightClass: "heavy", slot: "weapon", dmgBonus: 9 },
  war_hammer: { id: "war_hammer", name: "War Hammer", type: "weapon", weightClass: "heavy", slot: "weapon", dmgBonus: 11 },

  // --- Armor ----------------------------------------------------------------
  leather_cap: { id: "leather_cap", name: "Leather Cap", type: "armor", slot: "head", defense: 2 },
  iron_helm: { id: "iron_helm", name: "Iron Helm", type: "armor", slot: "head", defense: 4 },
  leather_gloves: { id: "leather_gloves", name: "Leather Gloves", type: "armor", slot: "hands", defense: 1 },
  iron_gauntlets: { id: "iron_gauntlets", name: "Iron Gauntlets", type: "armor", slot: "hands", defense: 3 },

  // --- Food: raw (must cook) vs ready-to-eat --------------------------------
  raw_rabbit_meat: { id: "raw_rabbit_meat", name: "Raw Rabbit Meat", type: "food", raw: true, fill: 8, cooksInto: "cooked_rabbit_meat" },
  cooked_rabbit_meat: { id: "cooked_rabbit_meat", name: "Cooked Rabbit Meat", type: "food", raw: false, fill: 22 },
  raw_fish: { id: "raw_fish", name: "Raw Fish", type: "food", raw: true, fill: 8, cooksInto: "cooked_fish" },
  cooked_fish: { id: "cooked_fish", name: "Cooked Fish", type: "food", raw: false, fill: 20 },
  wild_berries: { id: "wild_berries", name: "Wild Berries", type: "food", raw: false, fill: 10 },
  bread: { id: "bread", name: "Bread", type: "food", raw: false, fill: 15 },

  // --- Materials / currency (combat & discovery loot) -----------------------
  cracked_fang: { id: "cracked_fang", name: "Cracked Fang", type: "material" },
  rough_pelt: { id: "rough_pelt", name: "Rough Pelt", type: "material" },
  beast_hide: { id: "beast_hide", name: "Beast Hide", type: "material" },
  venom_sac: { id: "venom_sac", name: "Venom Sac", type: "material" },
  troll_hide: { id: "troll_hide", name: "Troll Hide", type: "material" },
  rare_claw: { id: "rare_claw", name: "Rare Claw", type: "material" },
  frost_shard: { id: "frost_shard", name: "Frost Shard", type: "material" },
  travelers_map: { id: "travelers_map", name: "Traveler's Map", type: "material" },
  copper_coins: { id: "copper_coins", name: "Copper Coins", type: "currency" },
  silver_coins: { id: "silver_coins", name: "Silver Coins", type: "currency" }
};
