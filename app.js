import "dotenv/config";
import express from "express";
import { persistenceMiddleware, persistenceEnabled } from "./store/persistence.js";
import { requestKeyMiddleware } from "./engine/requestContext.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPlayer,
  getPlayer,
  publicPlayer,
  movePlayer,
  generateEvent,
  lookSurroundings,
  resolveChoice,
  restPlayer,
  cookItem,
  eatItem,
  equipItem,
  unequipItem,
  allocateStat,
  learnSkill
} from "./engine/gameEngine.js";
import {
  createCampaign,
  getCampaign,
  getCampaignByJoinCode,
  publicCampaign,
  requireMasterKey,
  addRegion,
  updateRegion,
  removeRegion,
  addItem as addCampaignItem,
  removeItem as removeCampaignItem,
  addEnemy,
  removeEnemy,
  addClass,
  removeClass,
  addNpc,
  removeNpc,
  addResourceTemplate,
  removeResourceTemplate,
  updateAiSettings,
  addCustomCollection,
  removeCustomCollection,
  addCustomEntry,
  removeCustomEntry,
  getLogSince,
  seedDemoCampaign
} from "./store/campaigns.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Seeds the DEMO campaign in memory. With a Redis store configured, the
// persistence layer saves this seed the first time DEMO is requested.
seedDemoCampaign();

// A visitor may bring their own OpenRouter key (sent per request, never stored
// on the server). Then the persistence layer loads/saves campaign + player
// state around each request when a Redis store is configured (Vercel).
app.use("/api", requestKeyMiddleware);
app.use("/api", persistenceMiddleware);

function handle(fn) {
  return async (req, res) => {
    try {
      const result = await fn(req);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  };
}

function masterKeyFrom(req) {
  return req.body?.masterKey || req.query?.masterKey || req.headers["x-master-key"];
}

// ---------------------------------------------------------------------------
// CAMPAIGNS (Master console)
// ---------------------------------------------------------------------------
app.post("/api/campaigns", handle((req) => {
  const campaign = createCampaign(req.body || {});
  // masterKey is returned ONCE here — the client must store it to manage the campaign later.
  return { campaign: publicCampaign(campaign), masterKey: campaign.masterKey };
}));

app.get("/api/campaigns/by-code/:code", handle((req) => ({
  campaign: publicCampaign(getCampaignByJoinCode(req.params.code))
})));

app.get("/api/campaigns/:id", handle((req) => ({ campaign: publicCampaign(getCampaign(req.params.id)) })));

app.put("/api/campaigns/:id", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  const { name, tagline, lore, tone, gmNotes } = req.body || {};
  if (name !== undefined) campaign.name = String(name).trim().slice(0, 80);
  if (tagline !== undefined) campaign.tagline = String(tagline).slice(0, 200);
  if (lore !== undefined) campaign.lore = String(lore).slice(0, 4000);
  if (tone !== undefined) campaign.tone = String(tone).slice(0, 200);
  if (gmNotes !== undefined) campaign.gmNotes = String(gmNotes).slice(0, 2000);
  return { campaign: publicCampaign(campaign) };
}));

// --- Regions ---
app.post("/api/campaigns/:id/regions", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  return { region: addRegion(campaign, req.body || {}) };
}));

app.put("/api/campaigns/:id/regions/:regionId", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  return { region: updateRegion(campaign, req.params.regionId, req.body || {}) };
}));

app.delete("/api/campaigns/:id/regions/:regionId", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  removeRegion(campaign, req.params.regionId);
  return { ok: true };
}));

// --- Items ---
app.post("/api/campaigns/:id/items", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  return { item: addCampaignItem(campaign, req.body || {}) };
}));

app.delete("/api/campaigns/:id/items/:itemId", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  removeCampaignItem(campaign, req.params.itemId);
  return { ok: true };
}));

// --- Enemies ---
app.post("/api/campaigns/:id/enemies", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  return { enemy: addEnemy(campaign, req.body || {}) };
}));

app.delete("/api/campaigns/:id/enemies/:name", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  removeEnemy(campaign, req.params.name);
  return { ok: true };
}));

// --- Classes (options offered at character creation) ---
app.post("/api/campaigns/:id/classes", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  return { class: addClass(campaign, req.body || {}) };
}));

app.delete("/api/campaigns/:id/classes/:classId", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  removeClass(campaign, req.params.classId);
  return { ok: true };
}));

// --- Main Characters (NPCs) ---
app.post("/api/campaigns/:id/npcs", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  return { npc: addNpc(campaign, req.body || {}) };
}));

app.delete("/api/campaigns/:id/npcs/:name", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  removeNpc(campaign, req.params.name);
  return { ok: true };
}));

// --- Fauna & Flora: resource/interaction templates ---
app.post("/api/campaigns/:id/resource-templates", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  return { template: addResourceTemplate(campaign, req.body || {}) };
}));

app.delete("/api/campaigns/:id/resource-templates/:name", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  removeResourceTemplate(campaign, req.params.name);
  return { ok: true };
}));

// --- AI behavior (encounter mix, difficulty, creativity) ---
app.put("/api/campaigns/:id/ai-settings", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  return { aiSettings: updateAiSettings(campaign, req.body || {}) };
}));

// --- Custom tabs (free-form Master-defined lore collections) ---
app.post("/api/campaigns/:id/custom-collections", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  return { collection: addCustomCollection(campaign, req.body?.name) };
}));

app.delete("/api/campaigns/:id/custom-collections/:collectionId", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  removeCustomCollection(campaign, req.params.collectionId);
  return { ok: true };
}));

app.post("/api/campaigns/:id/custom-collections/:collectionId/entries", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  return { entry: addCustomEntry(campaign, req.params.collectionId, req.body || {}) };
}));

app.delete("/api/campaigns/:id/custom-collections/:collectionId/entries/:entryId", handle((req) => {
  const campaign = getCampaign(req.params.id);
  requireMasterKey(campaign, masterKeyFrom(req));
  removeCustomEntry(campaign, req.params.collectionId, req.params.entryId);
  return { ok: true };
}));

// --- Party + shared log (multiplayer visibility, polled by clients) ---
app.get("/api/campaigns/:id/party", handle((req) => {
  const campaign = getCampaign(req.params.id);
  const party = campaign.members.map(({ playerId, name }) => {
    try {
      const p = getPlayer(playerId);
      return { playerId, name, level: p.level, hp: p.hp, maxHp: p.maxHp, location: campaign.regions[p.location]?.name || p.location };
    } catch {
      return { playerId, name, offline: true };
    }
  });
  return { party };
}));

app.get("/api/campaigns/:id/log", handle((req) => {
  const campaign = getCampaign(req.params.id);
  return { log: getLogSince(campaign, req.query.since), now: Date.now() };
}));

// --- Characters (creating a character = starting a session in that campaign) ---
app.post("/api/campaigns/:id/characters", handle((req) => {
  const { name, startRegion, classId } = req.body || {};
  const player = createPlayer({ name, campaignId: req.params.id, startRegion, classId });
  return { player: publicPlayer(player) };
}));

// ---------------------------------------------------------------------------
// CHARACTER GAMEPLAY
// ---------------------------------------------------------------------------
app.get("/api/player/:id", handle((req) => ({ player: publicPlayer(getPlayer(req.params.id)) })));

app.post("/api/player/:id/move", handle((req) => ({
  player: publicPlayer(movePlayer(req.params.id, req.body.regionId))
})));

app.post("/api/player/:id/event", handle(async (req) => ({ event: await generateEvent(req.params.id) })));
app.post("/api/player/:id/event/choice", handle((req) => resolveChoice(req.params.id, req.body?.choice)));
app.post("/api/player/:id/look", handle(async (req) => ({ event: await lookSurroundings(req.params.id) })));

app.post("/api/player/:id/rest", handle((req) => {
  const result = restPlayer(req.params.id);
  return { player: publicPlayer(getPlayer(req.params.id)), result };
}));

app.post("/api/player/:id/cook", handle((req) => {
  const result = cookItem(req.params.id, req.body?.itemId);
  return { player: publicPlayer(getPlayer(req.params.id)), result };
}));

app.post("/api/player/:id/eat", handle((req) => {
  const result = eatItem(req.params.id, req.body?.itemId);
  return { player: publicPlayer(getPlayer(req.params.id)), result };
}));

app.post("/api/player/:id/equip", handle((req) => ({
  player: publicPlayer(equipItem(req.params.id, req.body?.itemId))
})));

app.post("/api/player/:id/unequip", handle((req) => ({
  player: publicPlayer(unequipItem(req.params.id, req.body?.slot))
})));

app.post("/api/player/:id/allocate-stat", handle((req) => ({
  player: publicPlayer(allocateStat(req.params.id, req.body?.stat))
})));

app.post("/api/player/:id/skill", handle((req) => ({
  player: publicPlayer(learnSkill(req.params.id, req.body?.skillId))
})));

export { persistenceEnabled };
export default app;
