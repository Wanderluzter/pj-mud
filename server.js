import "dotenv/config";
import app, { persistenceEnabled } from "./app.js";

// Local entry point: `npm start`. On Vercel the same app runs from api/index.js.
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Haze Maze campaign engine running at http://localhost:${PORT}`);
  console.log(`Quick Start demo campaign join code: DEMO`);
  console.log(persistenceEnabled ? "Storage: Redis (shared, survives restarts)" : "Storage: in memory (lost on restart)");
  if (!process.env.OPENROUTER_API_KEY) {
    console.warn(
      "⚠️  OPENROUTER_API_KEY not set — players can paste their own key in the game, otherwise events use offline fallback narration. See .env.example."
    );
  }
});
