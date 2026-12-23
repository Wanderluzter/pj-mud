// ---------------------------------------------------------------------------
// OPTIONAL SHARED STORAGE (Redis over REST)
// ---------------------------------------------------------------------------
// Locally the game keeps everything in memory, exactly as before. On Vercel
// each request can land on a different short-lived instance, so memory alone
// would lose campaigns and characters and players would not see each other.
//
// When a Redis store is configured (Upstash Redis from the Vercel Marketplace,
// or the older Vercel KV — both expose a REST URL + token), this middleware:
//   1. loads the campaign and player(s) a request touches into the same
//      in-memory maps the engine already uses,
//   2. lets the route run unchanged,
//   3. saves what a changing request (POST/PUT/DELETE) touched or created.
// Changing requests on the same campaign are serialized with a short Redis
// lock so two players acting at once don't overwrite each other's log lines.
// No new npm dependency: it talks to Redis's REST API with fetch().
// ---------------------------------------------------------------------------

import { campaignStores } from "./campaigns.js";
import { playerStore } from "../engine/gameEngine.js";

const REST_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
const REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";

export const persistenceEnabled = Boolean(REST_URL && REST_TOKEN);

const PREFIX = "hazemaze:";
const TTL_SECONDS = 60 * 60 * 24 * 30; // idle campaigns/characters expire after 30 days
const LOCK_MS = 30000;
const LOCK_WAIT_MS = 15000;

const keyCampaign = (id) => `${PREFIX}campaign:${id}`;
const keyCode = (code) => `${PREFIX}code:${code}`;
const keyPlayer = (id) => `${PREFIX}player:${id}`;
const keyLock = (id) => `${PREFIX}lock:${id}`;

async function redis(command) {
  const res = await fetch(REST_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${REST_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(command)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`Storage error: ${data.error || res.status}`);
  return data.result;
}

async function redisPipeline(commands) {
  if (!commands.length) return [];
  const res = await fetch(`${REST_URL.replace(/\/$/, "")}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${REST_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(data)) throw new Error(`Storage error: ${res.status}`);
  const failed = data.find((r) => r.error);
  if (failed) throw new Error(`Storage error: ${failed.error}`);
  return data.map((r) => r.result);
}

const parse = (raw) => (raw ? JSON.parse(raw) : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- what does this request touch? ---------------------------------------
function routeScope(req) {
  // req.path is relative to the /api mount point.
  const parts = req.path.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "campaigns") {
    if (parts[1] === "by-code") return { code: String(parts[2] || "").toUpperCase().trim() };
    if (parts[1]) return { campaignId: parts[1], party: parts[2] === "party" };
    return {}; // POST /campaigns (create)
  }
  if (parts[0] === "player" && parts[1]) return { playerId: parts[1] };
  return {};
}

async function acquireLock(campaignId) {
  const token = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  while (Date.now() < deadline) {
    const ok = await redis(["SET", keyLock(campaignId), token, "NX", "PX", String(LOCK_MS)]);
    if (ok === "OK") return token;
    await sleep(120);
  }
  throw new Error("The table is busy, try again in a moment.");
}

async function releaseLock(campaignId, token) {
  try {
    const current = await redis(["GET", keyLock(campaignId)]);
    if (current === token) await redis(["DEL", keyLock(campaignId)]);
  } catch {
    /* the lock expires by itself */
  }
}

// Replace the local copy (which may be stale on a warm instance) with Redis's.
function putCampaignLocal(id, campaign) {
  const { campaigns, joinCodes } = campaignStores();
  const old = campaigns.get(id);
  if (old) joinCodes.delete(old.joinCode);
  if (campaign) {
    campaigns.set(id, campaign);
    joinCodes.set(campaign.joinCode, id);
  } else {
    campaigns.delete(id);
  }
}

function putPlayerLocal(id, player) {
  const players = playerStore();
  if (player) players.set(id, player);
  else players.delete(id);
}

async function loadCampaign(id) {
  let campaign = parse(await redis(["GET", keyCampaign(id)]));
  if (!campaign && id === "demo") {
    // First visit on a fresh store: save the DEMO world this instance seeded.
    const seeded = campaignStores().campaigns.get("demo");
    if (seeded) {
      await saveCampaigns([seeded]);
      campaign = seeded;
    }
  }
  putCampaignLocal(id, campaign);
  return campaign;
}

async function saveCampaigns(list) {
  const cmds = [];
  for (const c of list) {
    cmds.push(["SET", keyCampaign(c.id), JSON.stringify(c), "EX", String(TTL_SECONDS)]);
    cmds.push(["SET", keyCode(c.joinCode), c.id, "EX", String(TTL_SECONDS)]);
  }
  await redisPipeline(cmds);
}

async function savePlayers(list) {
  await redisPipeline(list.map((p) => ["SET", keyPlayer(p.id), JSON.stringify(p), "EX", String(TTL_SECONDS)]));
}

export async function persistenceMiddleware(req, res, next) {
  if (!persistenceEnabled) return next();

  const changing = req.method !== "GET" && req.method !== "HEAD";
  let lock = null;
  let campaignId = null;
  try {
    const scope = routeScope(req);
    let player = null;

    if (scope.code) {
      campaignId = (await redis(["GET", keyCode(scope.code)])) || (scope.code === "DEMO" ? "demo" : null);
      if (!campaignId) campaignStores().joinCodes.delete(scope.code); // expired: forget a stale local copy
    } else if (scope.campaignId) {
      campaignId = scope.campaignId;
    } else if (scope.playerId) {
      player = parse(await redis(["GET", keyPlayer(scope.playerId)]));
      putPlayerLocal(scope.playerId, player);
      campaignId = player?.campaignId || null;
    }

    if (campaignId && changing) {
      lock = await acquireLock(campaignId);
      // Safety net: if a route ever answers without res.json, still free the lock.
      const heldLock = lock;
      res.on("close", () => releaseLock(campaignId, heldLock));
      // Re-read the player under the lock so a parallel request can't be undone.
      if (scope.playerId) {
        player = parse(await redis(["GET", keyPlayer(scope.playerId)]));
        putPlayerLocal(scope.playerId, player);
      }
    }

    const campaign = campaignId ? await loadCampaign(campaignId) : null;

    if (scope.party && campaign?.members?.length) {
      const ids = campaign.members.map((m) => m.playerId);
      const raws = await redis(["MGET", ...ids.map(keyPlayer)]);
      ids.forEach((id, i) => putPlayerLocal(id, parse(raws?.[i])));
    }

    if (!changing) return next();

    const { campaigns } = campaignStores();
    const players = playerStore();
    const campaignsBefore = new Set(campaigns.keys());
    const playersBefore = new Set(players.keys());

    // Save once the route has answered successfully, then release the lock.
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      res.json = originalJson;
      const done = async () => {
        if (res.statusCode < 400) {
          const toSaveCampaigns = [];
          if (campaignId && campaigns.get(campaignId)) toSaveCampaigns.push(campaigns.get(campaignId));
          for (const id of campaigns.keys()) if (!campaignsBefore.has(id)) toSaveCampaigns.push(campaigns.get(id));
          const toSavePlayers = [];
          if (scope.playerId && players.get(scope.playerId)) toSavePlayers.push(players.get(scope.playerId));
          for (const id of players.keys()) if (!playersBefore.has(id)) toSavePlayers.push(players.get(id));
          await saveCampaigns(toSaveCampaigns);
          await savePlayers(toSavePlayers);
        }
      };
      done()
        .then(() => originalJson(body))
        .catch((err) => res.status(500) && originalJson({ error: err.message }))
        .finally(() => lock && releaseLock(campaignId, lock));
      return res;
    };
    next();
  } catch (err) {
    if (lock) await releaseLock(campaignId, lock);
    res.status(500).json({ error: err.message });
  }
}
