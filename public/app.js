const API = "/api";
let player = null;
let regionsById = {};

// ---------------- Boot sequence ----------------
const bootLines = [
  "ASHWAKE ENGINE v0.1",
  "loading world tables ......... ok",
  "loading region metadata ...... ok",
  "connecting to narrative core .. ok",
  ""
];

async function typeBoot() {
  const el = document.getElementById("bootLog");
  for (const line of bootLines) {
    el.textContent += line + "\n";
    await sleep(120);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

typeBoot();

document.getElementById("startBtn").addEventListener("click", startGame);
document.getElementById("nameInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") startGame();
});

async function startGame() {
  const name = document.getElementById("nameInput").value.trim() || "Wanderer";
  const res = await fetch(`${API}/player`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name })
  });
  const data = await res.json();
  player = data.player;

  const regionsRes = await fetch(`${API}/regions`);
  const regionsData = await regionsRes.json();
  regionsById = Object.fromEntries(regionsData.regions.map((r) => [r.id, r]));

  document.getElementById("boot").classList.add("hidden");
  document.getElementById("game").classList.remove("hidden");

  renderStatus();
  logSystem(`You awaken on the road to ${regionsById[player.location].name}. Type nothing — just choose.`);
}

// ---------------- Status bar ----------------
function renderStatus() {
  document.getElementById("playerName").textContent = player.name;
  document.getElementById("regionName").textContent = regionsById[player.location]?.name || player.location;
  document.getElementById("statLevel").textContent = player.level;

  const hpPct = Math.max(0, Math.min(100, (player.hp / player.maxHp) * 100));
  document.getElementById("hpFill").style.width = hpPct + "%";
  document.getElementById("hpText").textContent = `${player.hp}/${player.maxHp}`;

  const xpNeeded = player.level * 50;
  const xpPct = Math.max(0, Math.min(100, (player.xp / xpNeeded) * 100));
  document.getElementById("xpFill").style.width = xpPct + "%";
  document.getElementById("xpText").textContent = `${player.xp}/${xpNeeded}`;

  const ws = player.worldState || {};
  document.getElementById("weatherTime").textContent = [ws.time, ws.weather].filter(Boolean).join(" · ");

  document.getElementById("eventBtn").disabled = Boolean(player.hasPendingEvent);
}

// ---------------- Terminal log helpers ----------------
function terminalEl() {
  return document.getElementById("terminalInner");
}

function scrollToBottom() {
  const t = document.getElementById("terminal");
  t.scrollTop = t.scrollHeight;
}

function logSystem(text) {
  const div = document.createElement("div");
  div.className = "log-line system";
  div.textContent = `» ${text}`;
  terminalEl().appendChild(div);
  scrollToBottom();
}

function logCombat(text) {
  const div = document.createElement("div");
  div.className = "log-line combat-log";
  div.textContent = text;
  terminalEl().appendChild(div);
  scrollToBottom();
}

function renderEventCard(event) {
  const card = document.createElement("div");
  card.className = "event-card";
  card.innerHTML = `
    <span class="event-type">${event.eventType}</span>
    <h3 class="event-title">${escapeHtml(event.title)}</h3>
    <p class="event-desc">${escapeHtml(event.description)}</p>
    ${event.dialogue ? `<p class="event-dialogue">${escapeHtml(event.dialogue)}</p>` : ""}
  `;
  terminalEl().appendChild(card);
  scrollToBottom();
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

// ---------------- Event flow ----------------
document.getElementById("eventBtn").addEventListener("click", async () => {
  const btn = document.getElementById("eventBtn");
  btn.disabled = true;
  btn.textContent = "listening to the world…";
  logSystem("You pause and take in your surroundings…");

  try {
    const res = await fetch(`${API}/player/${player.id}/event`, { method: "POST" });
    if (!res.ok) throw new Error((await res.json()).error);
    const { event } = await res.json();
    player.hasPendingEvent = true;
    renderEventCard(event);
    renderChoices(event.choices);
  } catch (err) {
    logSystem(`(error) ${err.message}`);
  } finally {
    btn.textContent = "seek an event";
    renderStatus();
  }
});

function renderChoices(choices) {
  const wrap = document.getElementById("choices");
  wrap.innerHTML = "";
  choices.forEach((choice) => {
    const b = document.createElement("button");
    b.className = "choice-btn";
    b.textContent = choice;
    b.addEventListener("click", () => resolveChoice(choice));
    wrap.appendChild(b);
  });
}

async function resolveChoice(choice) {
  document.querySelectorAll(".choice-btn").forEach((b) => (b.disabled = true));
  try {
    const res = await fetch(`${API}/player/${player.id}/event/choice`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ choice })
    });
    if (!res.ok) throw new Error((await res.json()).error);
    const data = await res.json();
    player = data.player;
    describeOutcome(choice, data.result);
  } catch (err) {
    logSystem(`(error) ${err.message}`);
  } finally {
    document.getElementById("choices").innerHTML = "";
    renderStatus();
  }
}

function describeOutcome(choice, result) {
  logSystem(`You chose: ${choice}`);
  if (result.log) logCombat(result.log);

  if (result.outcome === "victory") {
    logSystem(`Victory. +${result.xp} XP${result.loot?.length ? `, looted: ${result.loot.join(", ")}` : ""}`);
  } else if (result.outcome === "defeat") {
    logSystem("You are badly wounded and barely escape with your life.");
  } else if (result.outcome === "quest_accepted") {
    logSystem("Quest added to your journal.");
  } else if (result.outcome === "found_item") {
    logSystem(`Added to inventory: ${result.loot.join(", ")}`);
  }
}

// ---------------- Travel ----------------
document.getElementById("moveBtn").addEventListener("click", () => {
  const region = regionsById[player.location];
  const optionsEl = document.getElementById("moveOptions");
  optionsEl.innerHTML = "";
  region.connectedRegions.forEach((rid) => {
    const target = regionsById[rid];
    const b = document.createElement("button");
    b.className = "move-option";
    b.textContent = `${target.name}  (${target.biome}, danger ${target.danger})`;
    b.addEventListener("click", () => travelTo(rid));
    optionsEl.appendChild(b);
  });
  document.getElementById("moveMenu").classList.remove("hidden");
});

document.getElementById("moveCancel").addEventListener("click", () => {
  document.getElementById("moveMenu").classList.add("hidden");
});

async function travelTo(regionId) {
  const res = await fetch(`${API}/player/${player.id}/move`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ regionId })
  });
  const data = await res.json();
  if (!res.ok) {
    logSystem(`(error) ${data.error}`);
    return;
  }
  player = data.player;
  document.getElementById("moveMenu").classList.add("hidden");
  document.getElementById("choices").innerHTML = "";
  logSystem(`You travel to ${regionsById[regionId].name}.`);
  renderStatus();
}
