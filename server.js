import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPlayer,
  getPlayer,
  publicPlayer,
  movePlayer,
  generateEvent,
  resolveChoice,
  listRegions
} from "./engine/gameEngine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// --- Session -----------------------------------------------------------
app.post("/api/player", (req, res) => {
  const { name, startRegion } = req.body || {};
  const player = createPlayer({ name, startRegion });
  res.json({ player: publicPlayer(player) });
});

app.get("/api/player/:id", (req, res) => {
  try {
    res.json({ player: publicPlayer(getPlayer(req.params.id)) });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.get("/api/regions", (_req, res) => {
  res.json({ regions: listRegions() });
});

app.post("/api/player/:id/move", (req, res) => {
  try {
    const player = movePlayer(req.params.id, req.body.regionId);
    res.json({ player: publicPlayer(player) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Events --------------------------------------------------------------
app.post("/api/player/:id/event", async (req, res) => {
  try {
    const event = await generateEvent(req.params.id);
    res.json({ event });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/player/:id/event/choice", (req, res) => {
  try {
    const { choice } = req.body || {};
    const outcome = resolveChoice(req.params.id, choice);
    res.json(outcome);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`MUD event MVP running at http://localhost:${PORT}`);
  if (!process.env.OPENROUTER_API_KEY) {
    console.warn(
      "⚠️  OPENROUTER_API_KEY not set — events will use offline fallback narration. See .env.example."
    );
  }
});
