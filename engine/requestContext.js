// Per-request context, so a visitor's own OpenRouter key can reach the
// OpenRouter client without threading it through every engine function.
// The key lives only for the duration of the request: it is never stored,
// logged or written to the campaign/player state.
import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage();

const KEY_PATTERN = /^sk-or-[A-Za-z0-9_-]{10,200}$/;

export function requestKeyMiddleware(req, res, next) {
  const raw = req.headers["x-openrouter-key"];
  const key = typeof raw === "string" && KEY_PATTERN.test(raw.trim()) ? raw.trim() : null;
  storage.run({ openrouterKey: key }, () => next());
}

/** The visitor's own key for this request, if they sent a valid one. */
export function getRequestOpenRouterKey() {
  return storage.getStore()?.openrouterKey || null;
}
