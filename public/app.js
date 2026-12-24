const API = "/api";

// ---------------- Global state ----------------
let player = null;
let campaign = null; // full campaign object (regions/items/enemies/skillTree) for the active session
let masterCampaign = null; // campaign the Master is currently editing (may differ from `campaign`)
// Storage keys were renamed with the game (Ashwake -> Haze Maze); read the old
// ones once so a Master who already saved a campaign in this browser keeps it.
function readStored(newKey, oldKey) {
  const value = localStorage.getItem(newKey) ?? localStorage.getItem(oldKey);
  if (value !== null && localStorage.getItem(newKey) === null) {
    localStorage.setItem(newKey, value);
    localStorage.removeItem(oldKey);
  }
  return value;
}
let masterKey = readStored("hazemaze_masterKey", "ashwake_masterKey") || null;
let masterCampaignId = readStored("hazemaze_masterCampaignId", "ashwake_masterCampaignId") || null;
let partyPollTimer = null;

// ---------------- Player's own OpenRouter key (optional) ----------------
// Sent only on the requests that ask the AI to narrate (seek event / look).
const AI_KEY_STORAGE = "hazemaze_openrouterKey";
function getAiKey() {
  return localStorage.getItem(AI_KEY_STORAGE) || "";
}
const nativeFetch = window.fetch.bind(window);
window.fetch = (url, options = {}) => {
  const key = getAiKey();
  if (key && typeof url === "string" && url.startsWith(`${API}/player/`) && /\/(event|look)$/.test(url)) {
    options = { ...options, headers: { ...(options.headers || {}), "X-OpenRouter-Key": key } };
  }
  return nativeFetch(url, options);
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function show(id) {
  ["landing", "master", "charCreate", "game"].forEach((s) => document.getElementById(s).classList.toggle("hidden", s !== id));
}

// ================================================================
// BOOT LOG (landing screen)
// ================================================================
const bootLines = [
  "HAZE MAZE CAMPAIGN ENGINE v0.3",
  "loading narrative core .......... ok",
  "awaiting Master or player ....... ok",
  ""
];

async function typeBoot() {
  const el = document.getElementById("bootLog");
  for (const line of bootLines) {
    el.textContent += line + "\n";
    await sleep(90);
  }
}
typeBoot();

function renderAiKeyStatus() {
  document.getElementById("aiKeyToggle").textContent = getAiKey()
    ? "AI narration: your OpenRouter key · change"
    : "AI narration: offline · add your OpenRouter key";
}
renderAiKeyStatus();

function toggleAiKeyForm(open) {
  document.getElementById("aiKeyForm").classList.toggle("hidden", !open);
  document.getElementById("aiKeyRow").classList.toggle("hidden", open);
  document.getElementById("landingChoices").classList.toggle("hidden", open);
  if (open) document.getElementById("aiKeyInput").focus();
}
document.getElementById("aiKeyToggle").addEventListener("click", () => {
  document.getElementById("joinForm").classList.add("hidden");
  toggleAiKeyForm(true);
});
document.getElementById("aiKeyBackBtn").addEventListener("click", () => toggleAiKeyForm(false));
document.getElementById("aiKeySaveBtn").addEventListener("click", () => {
  const value = document.getElementById("aiKeyInput").value.trim();
  if (!/^sk-or-[A-Za-z0-9_-]{10,200}$/.test(value)) {
    alert("That doesn't look like an OpenRouter key (it starts with sk-or-).");
    return;
  }
  localStorage.setItem(AI_KEY_STORAGE, value);
  document.getElementById("aiKeyInput").value = "";
  renderAiKeyStatus();
  toggleAiKeyForm(false);
});
document.getElementById("aiKeyClearBtn").addEventListener("click", () => {
  localStorage.removeItem(AI_KEY_STORAGE);
  document.getElementById("aiKeyInput").value = "";
  renderAiKeyStatus();
  toggleAiKeyForm(false);
});

// ================================================================
// LANDING
// ================================================================
document.querySelectorAll("#landingChoices [data-choice]").forEach((btn) => {
  btn.addEventListener("click", () => handleLandingChoice(btn.dataset.choice));
});

async function handleLandingChoice(choice) {
  if (choice === "quickstart") {
    try {
      const res = await fetch(`${API}/campaigns/by-code/DEMO`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      enterCharacterCreation(data.campaign);
    } catch (err) {
      alert(`Could not load demo campaign: ${err.message}`);
    }
  } else if (choice === "join") {
    document.getElementById("landingChoices").classList.add("hidden");
    document.getElementById("joinForm").classList.remove("hidden");
    document.getElementById("joinCodeInput").focus();
  } else if (choice === "master") {
    show("master");
    renderMasterScreen();
  }
}

document.getElementById("joinBackBtn").addEventListener("click", () => {
  document.getElementById("joinForm").classList.add("hidden");
  document.getElementById("landingChoices").classList.remove("hidden");
});

document.getElementById("joinSubmitBtn").addEventListener("click", submitJoinCode);
document.getElementById("joinCodeInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") submitJoinCode();
});

async function submitJoinCode() {
  const code = document.getElementById("joinCodeInput").value.trim().toUpperCase();
  if (!code) return;
  try {
    const res = await fetch(`${API}/campaigns/by-code/${encodeURIComponent(code)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    enterCharacterCreation(data.campaign);
  } catch (err) {
    alert(err.message);
  }
}

// ================================================================
// CHARACTER CREATION
// ================================================================
let selectedClassId = null;

function enterCharacterCreation(campaignPublic) {
  campaign = campaignPublic;
  selectedClassId = null;
  show("charCreate");
  const regionCount = Object.keys(campaign.regions).length;
  document.getElementById("campaignIntro").innerHTML = `
    <h2>${escapeHtml(campaign.name)}</h2>
    <p>${escapeHtml(campaign.tagline || campaign.lore || "No lore written yet.")}</p>
    ${campaign.tone ? `<span class="tone-tag">${escapeHtml(campaign.tone)}</span>` : ""}
    ${regionCount === 0 ? `<p style="color:var(--red); margin-top:8px;">This campaign has no regions yet — ask the Master to add one before you can start.</p>` : ""}
  `;

  renderClassSelect();

  document.getElementById("charStartBtn").disabled = regionCount === 0;
  document.getElementById("charNameInput").value = "";
  document.getElementById("charNameInput").focus();
}

function renderClassSelect() {
  const classes = Object.values(campaign.classes || {});
  const wrap = document.getElementById("classSelect");
  if (!classes.length) {
    wrap.innerHTML = `<p class="log-line system" style="max-width:440px;">This campaign has no classes defined yet — you'll start with a default loadout. Ask the Master to add classes for more choice.</p>`;
    return;
  }
  wrap.innerHTML = classes
    .map((c) => {
      const bonusText = ["STR", "AGI", "VIT", "END"]
        .filter((k) => c.statBonuses[k] > 0)
        .map((k) => `+${c.statBonuses[k]} ${k}`)
        .join("  ");
      const itemsText = c.startingItems.map((si) => `${campaign.items[si.itemId]?.name || si.itemId}${si.qty > 1 ? ` ×${si.qty}` : ""}`).join(", ") || "no starting items";
      return `<div class="class-card" data-class="${c.id}">
        <div class="class-card-head">
          <span class="class-card-name">${escapeHtml(c.name)}</span>
          ${bonusText ? `<span class="class-card-bonuses">${bonusText}</span>` : ""}
        </div>
        <div class="class-card-desc">${escapeHtml(c.description || "")}</div>
        <div class="class-card-items">Starts with: ${escapeHtml(itemsText)}</div>
      </div>`;
    })
    .join("");

  wrap.querySelectorAll(".class-card").forEach((card) => {
    card.addEventListener("click", () => {
      selectedClassId = card.dataset.class;
      wrap.querySelectorAll(".class-card").forEach((c) => c.classList.toggle("selected", c.dataset.class === selectedClassId));
    });
  });

  // Default to the first class so a player who doesn't click still gets a real loadout.
  selectedClassId = classes[0].id;
  wrap.querySelector(`[data-class="${selectedClassId}"]`)?.classList.add("selected");
}

document.getElementById("charBackBtn").addEventListener("click", () => {
  campaign = null;
  document.getElementById("joinForm").classList.add("hidden");
  document.getElementById("landingChoices").classList.remove("hidden");
  show("landing");
});

document.getElementById("charStartBtn").addEventListener("click", startSession);
document.getElementById("charNameInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") startSession();
});

async function startSession() {
  const name = document.getElementById("charNameInput").value.trim() || "Wanderer";
  try {
    const res = await fetch(`${API}/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, classId: selectedClassId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    // Refresh full campaign data (regions/items/enemies/skillTree) in case the Master edited it after we fetched the intro.
    const campRes = await fetch(`${API}/campaigns/${campaign.id}`);
    campaign = (await campRes.json()).campaign;
    player = data.player;

    show("game");
    document.getElementById("terminalInner").innerHTML = "";
    renderStatus();
    logSystem(`You awaken in ${campaign.regions[player.location].name}${player.className ? ` as a ${player.className}` : ""}. Welcome to ${campaign.name}.`);
    bindActionPanel();
    bindOverlay();
  } catch (err) {
    alert(err.message);
  }
}

// ================================================================
// MASTER CONSOLE
// ================================================================
function saveMasterCreds(id, key) {
  masterCampaignId = id;
  masterKey = key;
  localStorage.setItem("hazemaze_masterCampaignId", id);
  localStorage.setItem("hazemaze_masterKey", key);
}

function clearMasterCreds() {
  masterCampaignId = null;
  masterKey = null;
  localStorage.removeItem("hazemaze_masterCampaignId");
  localStorage.removeItem("hazemaze_masterKey");
}

async function renderMasterScreen() {
  if (masterCampaignId && masterKey) {
    try {
      const res = await fetch(`${API}/campaigns/${masterCampaignId}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      masterCampaign = data.campaign;
      renderMasterDashboard();
      return;
    } catch (err) {
      clearMasterCreds();
    }
  }
  renderMasterCreateForm();
}

function masterInner() {
  return document.getElementById("masterInner");
}

function renderMasterCreateForm() {
  masterInner().innerHTML = `
    <div class="master-header">
      <span class="master-title">Become the Master</span>
      <button class="ghost-btn small" id="masterBackBtn">back</button>
    </div>
    <div class="master-section">
      <div class="master-section-title">New campaign</div>
      <div class="field"><label>Name</label><input type="text" id="mName" placeholder="e.g. Neon Wastes" /></div>
      <div class="field"><label>Tagline (one line, shown to joining players)</label><input type="text" id="mTagline" placeholder="A cyberpunk salvage sprawl after the Collapse" /></div>
      <div class="field"><label>Tone (colors AI narration)</label><input type="text" id="mTone" placeholder="gritty cyberpunk, terse and cynical" /></div>
      <div class="field"><label>Lore / setting</label><textarea id="mLore" placeholder="Describe your world — geography, factions, history, whatever the AI should know."></textarea></div>
      <div class="field"><label>GM notes (house rules, narration dos/don'ts)</label><textarea id="mGmNotes" placeholder="No magic. Keep descriptions short. Drones patrol at night."></textarea></div>
      <div class="submit-row"><button class="submit-btn" id="mCreateBtn">create campaign</button></div>
      <div id="masterCreateError" class="master-error"></div>
    </div>
  `;
  document.getElementById("masterBackBtn").addEventListener("click", () => show("landing"));
  document.getElementById("mCreateBtn").addEventListener("click", async () => {
    const name = document.getElementById("mName").value.trim();
    if (!name) {
      document.getElementById("masterCreateError").textContent = "Campaign name is required.";
      return;
    }
    try {
      const res = await fetch(`${API}/campaigns`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          tagline: document.getElementById("mTagline").value,
          tone: document.getElementById("mTone").value,
          lore: document.getElementById("mLore").value,
          gmNotes: document.getElementById("mGmNotes").value
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      saveMasterCreds(data.campaign.id, data.masterKey);
      masterCampaign = data.campaign;
      renderMasterDashboard();
    } catch (err) {
      document.getElementById("masterCreateError").textContent = err.message;
    }
  });
}

async function masterMutate(path, body, method = "POST") {
  const res = await fetch(`${API}/campaigns/${masterCampaign.id}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, masterKey })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

async function refreshMasterCampaign() {
  const res = await fetch(`${API}/campaigns/${masterCampaign.id}`);
  masterCampaign = (await res.json()).campaign;
}

const MASTER_TABS = [
  { id: "world", label: "World" },
  { id: "characters", label: "Characters" },
  { id: "fauna_flora", label: "Fauna & Flora" },
  { id: "items", label: "Items" },
  { id: "classes", label: "Classes" },
  { id: "ai", label: "AI Behavior" },
  { id: "custom", label: "Custom" }
];
let masterActiveTab = "world";

function renderMasterDashboard() {
  const c = masterCampaign;
  masterInner().innerHTML = `
    <div class="master-header">
      <span class="master-title">${escapeHtml(c.name)}</span>
      <div style="display:flex; gap:8px;">
        <button class="ghost-btn small" id="masterPlayBtn">play in this world ▸</button>
        <button class="ghost-btn small" id="masterNewBtn">new campaign</button>
        <button class="ghost-btn small" id="masterBackBtn2">back</button>
      </div>
    </div>

    <div class="join-code-card">
      <span>Share this code so others can join:</span>
      <span class="code">${escapeHtml(c.joinCode)}</span>
    </div>

    <div class="tab-bar" id="masterTabBar">
      ${MASTER_TABS.map((t) => `<button class="tab-btn ${t.id === masterActiveTab ? "active" : ""}" data-tab="${t.id}">${t.label}</button>`).join("")}
    </div>

    <div id="masterTabBody"></div>
  `;

  document.getElementById("masterBackBtn2").addEventListener("click", () => show("landing"));
  document.getElementById("masterNewBtn").addEventListener("click", () => {
    if (confirm("Start a different campaign? You'll need this campaign's join code to come back to it (master key stays in this browser only).")) {
      clearMasterCreds();
      renderMasterCreateForm();
    }
  });
  document.getElementById("masterPlayBtn").addEventListener("click", () => enterCharacterCreation(publicCampaignView(c)));

  document.querySelectorAll("#masterTabBar [data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      masterActiveTab = btn.dataset.tab;
      renderMasterDashboard();
    });
  });

  renderMasterTabBody();
}

function renderMasterTabBody() {
  switch (masterActiveTab) {
    case "world": return renderWorldTab();
    case "characters": return renderCharactersTab();
    case "fauna_flora": return renderFaunaFloraTab();
    case "items": return renderItemsTab();
    case "classes": return renderClassesTab();
    case "ai": return renderAiBehaviorTab();
    case "custom": return renderCustomTab();
  }
}

function tabBody() {
  return document.getElementById("masterTabBody");
}

function publicCampaignView(c) {
  const { masterKey: _k, ...rest } = c;
  return rest;
}

// ================================================================
// WORLD TAB — lore/tone/house-rules + the region map
// ================================================================
function renderWorldTab() {
  const c = masterCampaign;
  tabBody().innerHTML = `
    <div class="master-section">
      <div class="master-section-title">World &amp; lore</div>
      <div class="field"><label>Tagline</label><input type="text" id="eTagline" value="${escapeAttr(c.tagline)}" /></div>
      <div class="field"><label>Tone</label><input type="text" id="eTone" value="${escapeAttr(c.tone)}" /></div>
      <div class="field"><label>Lore / setting</label><textarea id="eLore">${escapeHtml(c.lore)}</textarea></div>
      <div class="field"><label>GM notes (house rules, narration dos/don'ts)</label><textarea id="eGmNotes">${escapeHtml(c.gmNotes)}</textarea></div>
      <div class="submit-row"><button class="submit-btn" id="saveLoreBtn">save changes</button></div>
    </div>
    <div class="master-section" id="regionsSection"></div>
    <div class="master-section">
      <div class="master-section-title">Shared campaign log</div>
      <div class="master-log-feed" id="masterLogFeed"><span class="master-empty">No activity yet.</span></div>
    </div>
  `;
  document.getElementById("saveLoreBtn").addEventListener("click", saveLore);
  renderRegionsSection();
  loadMasterLog();
}

async function saveLore() {
  try {
    await masterMutate("", {
      tagline: document.getElementById("eTagline").value,
      tone: document.getElementById("eTone").value,
      lore: document.getElementById("eLore").value,
      gmNotes: document.getElementById("eGmNotes").value
    }, "PUT");
    await refreshMasterCampaign();
    renderMasterDashboard();
  } catch (err) {
    alert(err.message);
  }
}

async function loadMasterLog() {
  try {
    const res = await fetch(`${API}/campaigns/${masterCampaign.id}/log`);
    const data = await res.json();
    const feed = document.getElementById("masterLogFeed");
    if (!feed || !data.log.length) return;
    feed.innerHTML = data.log
      .slice(-30)
      .reverse()
      .map((e) => `<div class="entry"><b>${escapeHtml(e.authorName)}</b> ${escapeHtml(e.text)}</div>`)
      .join("");
  } catch {
    /* non-fatal */
  }
}

// --- Regions manager (lives inside the World tab) ---
function renderRegionsSection() {
  const c = masterCampaign;
  const regions = Object.values(c.regions);
  const cards = regions.length
    ? regions
        .map(
          (r) => `<div class="entity-card">
            <div class="entity-card-main">
              <span class="entity-card-name">${escapeHtml(r.name)} <span style="color:var(--ink-dim); font-weight:400;">(${escapeHtml(r.biome)}, danger ${r.danger})</span></span>
              <span class="entity-card-meta">fauna: ${r.possibleEnemies.join(", ") || "none"} · npcs: ${r.possibleNPCs.join(", ") || "none"} · flora nodes: ${r.resourceNodes.length} · connects: ${r.connectedRegions.map((id) => c.regions[id]?.name || id).join(", ") || "none"}</span>
            </div>
            <button data-del-region="${r.id}">delete</button>
          </div>`
        )
        .join("")
    : `<div class="master-empty">No regions yet — players can't start until you add at least one.</div>`;

  const regionChips = regions.map((r) => `<label class="checkbox-chip"><input type="checkbox" value="${r.id}" class="conn-chip" /> ${escapeHtml(r.name)}</label>`).join("");
  const enemyChips = Object.keys(c.enemies).map((name) => `<label class="checkbox-chip"><input type="checkbox" value="${escapeAttr(name)}" class="enemy-chip" /> ${escapeHtml(name)}</label>`).join("") || `<span class="master-empty">Add fauna in the Fauna &amp; Flora tab first.</span>`;
  const npcChips = Object.keys(c.npcs).map((name) => `<label class="checkbox-chip"><input type="checkbox" value="${escapeAttr(name)}" class="npc-chip" /> ${escapeHtml(name)}</label>`).join("") || `<span class="master-empty">Add characters in the Characters tab first.</span>`;
  const floraChips = Object.keys(c.resourceTemplates).map((name) => `<label class="checkbox-chip"><input type="checkbox" value="${escapeAttr(name)}" class="flora-chip" /> ${escapeHtml(name)}</label>`).join("") || `<span class="master-empty">Add flora in the Fauna &amp; Flora tab first.</span>`;
  const eventChips = ["Combat", "NPC", "Quest", "Discovery", "Treasure", "Lore"]
    .map((ev) => `<label class="checkbox-chip"><input type="checkbox" value="${ev}" class="event-chip" ${["NPC", "Quest", "Lore"].includes(ev) ? "checked" : ""} /> ${ev}</label>`)
    .join("");

  document.getElementById("regionsSection").innerHTML = `
    <div class="master-section-title">Regions</div>
    ${cards}
    <details><summary style="cursor:pointer; color:var(--amber); font-size:12px;">+ add region</summary>
      <div style="display:flex; flex-direction:column; gap:10px; margin-top:10px;">
        <div class="field-row">
          <div class="field"><label>Name</label><input type="text" id="rName" placeholder="Scrapfield Outskirts" /></div>
          <div class="field"><label>Biome</label><input type="text" id="rBiome" placeholder="wasteland" /></div>
          <div class="field"><label>Danger (0-5)</label><input type="number" id="rDanger" min="0" max="5" value="1" /></div>
        </div>
        <div class="field"><label>Connects to</label><div class="checkbox-group">${regionChips || '<span class="master-empty">No other regions yet.</span>'}</div></div>
        <div class="field"><label>Possible fauna (enemies)</label><div class="checkbox-group">${enemyChips}</div></div>
        <div class="field"><label>Possible characters (NPCs)</label><div class="checkbox-group">${npcChips}</div></div>
        <div class="field"><label>Flora / resource nodes (from your Fauna &amp; Flora catalog)</label><div class="checkbox-group">${floraChips}</div></div>
        <div class="field"><label>Ambient tags (comma-separated)</label><input type="text" id="rTags" placeholder="rusted hulls, acid rain" /></div>
        <div class="field"><label>Event types allowed here</label><div class="checkbox-group">${eventChips}</div></div>
        <div class="field">
          <label>One-off resource nodes (optional — one per line, same as Flora catalog format)</label>
          <textarea id="rNodes" placeholder="Scrap Pile | Search | STR | 9 | 1 | scrap_metal:60:1, Nothing:40:1"></textarea>
          <span class="field-hint">Use this only for something unique to this region. For anything reusable, add it to the Flora catalog instead and check it above.</span>
        </div>
        <div class="submit-row"><button class="submit-btn" id="addRegionBtn">add region</button></div>
        <div id="regionError" class="master-error"></div>
      </div>
    </details>
  `;

  document.querySelectorAll("[data-del-region]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm(`Delete region "${btn.dataset.delRegion}"? Characters currently there will need the Master to move them.`)) return;
      try {
        await masterMutate(`/regions/${btn.dataset.delRegion}`, {}, "DELETE");
        await refreshMasterCampaign();
        renderMasterDashboard();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.getElementById("addRegionBtn").addEventListener("click", async () => {
    try {
      const connectedRegions = [...document.querySelectorAll(".conn-chip:checked")].map((el) => el.value);
      const possibleEnemies = [...document.querySelectorAll(".enemy-chip:checked")].map((el) => el.value);
      const possibleNPCs = [...document.querySelectorAll(".npc-chip:checked")].map((el) => el.value);
      const resourceTemplateNames = [...document.querySelectorAll(".flora-chip:checked")].map((el) => el.value);
      const possibleEvents = [...document.querySelectorAll(".event-chip:checked")].map((el) => el.value);
      const ambientTags = document.getElementById("rTags").value.split(",").map((s) => s.trim()).filter(Boolean);
      const resourceNodes = parseResourceNodes(document.getElementById("rNodes").value);
      await masterMutate("/regions", {
        name: document.getElementById("rName").value,
        biome: document.getElementById("rBiome").value,
        danger: Number(document.getElementById("rDanger").value),
        connectedRegions,
        possibleEnemies,
        possibleNPCs,
        resourceTemplateNames,
        possibleEvents,
        ambientTags,
        resourceNodes
      });
      await refreshMasterCampaign();
      renderMasterDashboard();
    } catch (err) {
      document.getElementById("regionError").textContent = err.message;
    }
  });
}

function parseResourceNodes(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, action, stat, difficulty, hungerCost, yieldsStr] = line.split("|").map((s) => s.trim());
      return {
        name,
        action,
        stat,
        difficulty: Number(difficulty),
        hungerCost: Number(hungerCost),
        yields: parseLootString(yieldsStr || "")
      };
    });
}

function parseLootString(text) {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [item, weight, qty] = entry.split(":").map((s) => s.trim());
      return { item, weight: Number(weight) || 50, qty: Number(qty) || 1 };
    });
}

// ================================================================
// CHARACTERS TAB — Main Characters (NPCs) catalog
// ================================================================
function renderCharactersTab() {
  const c = masterCampaign;
  const npcs = Object.values(c.npcs);
  const cards = npcs.length
    ? npcs
        .map(
          (n) => `<div class="entity-card">
            <div class="entity-card-main">
              <span class="entity-card-name">${escapeHtml(n.name)} ${n.role ? `<span style="color:var(--ink-dim); font-weight:400;">(${escapeHtml(n.role)})</span>` : ""}</span>
              <span class="entity-card-meta">${[n.faction, n.personality].filter(Boolean).map(escapeHtml).join(" · ")}${n.description ? ` — ${escapeHtml(n.description)}` : ""}</span>
            </div>
            <button data-del-npc="${escapeAttr(n.name)}">delete</button>
          </div>`
        )
        .join("")
    : `<div class="master-empty">No characters yet. These are the named people players can meet — merchants, quest givers, hermits, guards, whatever your world needs.</div>`;

  tabBody().innerHTML = `
    <div class="master-section">
      <div class="master-section-title">Main Characters</div>
      ${cards}
      <details><summary style="cursor:pointer; color:var(--amber); font-size:12px;">+ add character</summary>
        <div style="display:flex; flex-direction:column; gap:10px; margin-top:10px;">
          <div class="field-row">
            <div class="field"><label>Name</label><input type="text" id="nName" placeholder="Old Mira" /></div>
            <div class="field"><label>Role</label><input type="text" id="nRole" placeholder="Healer" /></div>
          </div>
          <div class="field-row">
            <div class="field"><label>Faction</label><input type="text" id="nFaction" placeholder="Hollow Circle" /></div>
            <div class="field"><label>Personality</label><input type="text" id="nPersonality" placeholder="Blunt but caring" /></div>
          </div>
          <div class="field"><label>Description</label><textarea id="nDesc" placeholder="Keeper of the village's herb lore."></textarea></div>
          <div class="submit-row"><button class="submit-btn" id="addNpcBtn">add character</button></div>
          <div id="npcError" class="master-error"></div>
        </div>
      </details>
    </div>
  `;

  document.querySelectorAll("[data-del-npc]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm(`Delete character "${btn.dataset.delNpc}"?`)) return;
      try {
        await masterMutate(`/npcs/${encodeURIComponent(btn.dataset.delNpc)}`, {}, "DELETE");
        await refreshMasterCampaign();
        renderMasterTabBody();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.getElementById("addNpcBtn").addEventListener("click", async () => {
    try {
      await masterMutate("/npcs", {
        name: document.getElementById("nName").value,
        role: document.getElementById("nRole").value,
        faction: document.getElementById("nFaction").value,
        personality: document.getElementById("nPersonality").value,
        description: document.getElementById("nDesc").value
      });
      await refreshMasterCampaign();
      renderMasterTabBody();
    } catch (err) {
      document.getElementById("npcError").textContent = err.message;
    }
  });
}

// ================================================================
// FAUNA & FLORA TAB — combat creatures (Fauna = enemies) and
// interactable resource nodes (Flora = resource templates)
// ================================================================
function renderFaunaFloraTab() {
  const c = masterCampaign;

  const enemies = Object.entries(c.enemies);
  const faunaCards = enemies.length
    ? enemies
        .map(
          ([name, e]) => `<div class="entity-card">
            <div class="entity-card-main">
              <span class="entity-card-name">${escapeHtml(name)}</span>
              <span class="entity-card-meta">${e.hp} HP · ${e.minDmg}-${e.maxDmg} dmg · ${e.xp} xp · loot: ${e.loot.map((l) => l.item).join(", ")}</span>
            </div>
            <button data-del-enemy="${escapeAttr(name)}">delete</button>
          </div>`
        )
        .join("")
    : `<div class="master-empty">No fauna yet.</div>`;

  const flora = Object.values(c.resourceTemplates);
  const floraCards = flora.length
    ? flora
        .map(
          (n) => `<div class="entity-card">
            <div class="entity-card-main">
              <span class="entity-card-name">${escapeHtml(n.name)} <span style="color:var(--ink-dim); font-weight:400;">(${escapeHtml(n.action)})</span></span>
              <span class="entity-card-meta">${n.stat} check, DC ${n.difficulty} · yields: ${n.yields.map((y) => y.item).join(", ")}</span>
            </div>
            <button data-del-flora="${escapeAttr(n.name)}">delete</button>
          </div>`
        )
        .join("")
    : `<div class="master-empty">No flora / resource nodes yet. These power the "Look surroundings" action — forage, hunt, mine, fish, etc.</div>`;

  tabBody().innerHTML = `
    <div class="master-section">
      <div class="master-section-title">Fauna (combat creatures)</div>
      ${faunaCards}
      <details><summary style="cursor:pointer; color:var(--amber); font-size:12px;">+ add fauna</summary>
        <div style="display:flex; flex-direction:column; gap:10px; margin-top:10px;">
          <div class="field"><label>Name</label><input type="text" id="eName" placeholder="Scrap Drone" /></div>
          <div class="field-row">
            <div class="field"><label>HP</label><input type="number" id="eHp" value="20" /></div>
            <div class="field"><label>Min dmg</label><input type="number" id="eMinDmg" value="2" /></div>
            <div class="field"><label>Max dmg</label><input type="number" id="eMaxDmg" value="6" /></div>
            <div class="field"><label>XP</label><input type="number" id="eXp" value="12" /></div>
          </div>
          <div class="field">
            <label>Loot (item:weight:qty, item:weight:qty — item ids must already exist)</label>
            <input type="text" id="eLoot" placeholder="scrap_metal:60:2, Nothing:40" />
          </div>
          <div class="submit-row"><button class="submit-btn" id="addEnemyBtn">add fauna</button></div>
          <div id="enemyError" class="master-error"></div>
        </div>
      </details>
    </div>

    <div class="master-section">
      <div class="master-section-title">Flora &amp; resource nodes</div>
      ${floraCards}
      <details><summary style="cursor:pointer; color:var(--amber); font-size:12px;">+ add flora / resource node</summary>
        <div style="display:flex; flex-direction:column; gap:10px; margin-top:10px;">
          <div class="field-row">
            <div class="field"><label>Name</label><input type="text" id="fName" placeholder="Moonpetal Patch" /></div>
            <div class="field"><label>Action</label><input type="text" id="fAction" placeholder="Forage" /></div>
          </div>
          <div class="field-row">
            <div class="field"><label>Stat</label>
              <select id="fStat"><option>STR</option><option selected>AGI</option><option>VIT</option><option>END</option></select>
            </div>
            <div class="field"><label>Difficulty (DC)</label><input type="number" id="fDifficulty" value="10" /></div>
            <div class="field"><label>Hunger cost</label><input type="number" id="fHunger" value="1" /></div>
          </div>
          <div class="field">
            <label>Yields (item:weight:qty, item:weight:qty — item ids must already exist)</label>
            <input type="text" id="fYields" placeholder="moonpetal:60:1, Nothing:40" />
          </div>
          <div class="submit-row"><button class="submit-btn" id="addFloraBtn">add flora</button></div>
          <div id="floraError" class="master-error"></div>
        </div>
      </details>
    </div>
  `;

  document.querySelectorAll("[data-del-enemy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm(`Delete fauna "${btn.dataset.delEnemy}"?`)) return;
      try {
        await masterMutate(`/enemies/${encodeURIComponent(btn.dataset.delEnemy)}`, {}, "DELETE");
        await refreshMasterCampaign();
        renderMasterTabBody();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.getElementById("addEnemyBtn").addEventListener("click", async () => {
    try {
      await masterMutate("/enemies", {
        name: document.getElementById("eName").value,
        hp: Number(document.getElementById("eHp").value),
        minDmg: Number(document.getElementById("eMinDmg").value),
        maxDmg: Number(document.getElementById("eMaxDmg").value),
        xp: Number(document.getElementById("eXp").value),
        loot: parseLootString(document.getElementById("eLoot").value)
      });
      await refreshMasterCampaign();
      renderMasterTabBody();
    } catch (err) {
      document.getElementById("enemyError").textContent = err.message;
    }
  });

  document.querySelectorAll("[data-del-flora]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm(`Delete flora "${btn.dataset.delFlora}"?`)) return;
      try {
        await masterMutate(`/resource-templates/${encodeURIComponent(btn.dataset.delFlora)}`, {}, "DELETE");
        await refreshMasterCampaign();
        renderMasterTabBody();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.getElementById("addFloraBtn").addEventListener("click", async () => {
    try {
      await masterMutate("/resource-templates", {
        name: document.getElementById("fName").value,
        action: document.getElementById("fAction").value,
        stat: document.getElementById("fStat").value,
        difficulty: Number(document.getElementById("fDifficulty").value),
        hungerCost: Number(document.getElementById("fHunger").value),
        yields: parseLootString(document.getElementById("fYields").value)
      });
      await refreshMasterCampaign();
      renderMasterTabBody();
    } catch (err) {
      document.getElementById("floraError").textContent = err.message;
    }
  });
}

// ================================================================
// ITEMS TAB
// ================================================================
function renderItemsTab() {
  const c = masterCampaign;
  const items = Object.values(c.items);
  const cards = items.length
    ? items
        .map(
          (it) => `<div class="entity-card">
            <div class="entity-card-main">
              <span class="entity-card-name">${escapeHtml(it.name)} <span style="color:var(--ink-dim); font-weight:400;">(${it.type})</span></span>
              <span class="entity-card-meta">${itemMetaLine(it)}</span>
            </div>
            <button data-del-item="${it.id}">delete</button>
          </div>`
        )
        .join("")
    : `<div class="master-empty">No items yet.</div>`;

  tabBody().innerHTML = `
    <div class="master-section">
      <div class="master-section-title">Items</div>
      ${cards}
      <details><summary style="cursor:pointer; color:var(--amber); font-size:12px;">+ add item</summary>
        <div style="display:flex; flex-direction:column; gap:10px; margin-top:10px;">
          <div class="field-row">
            <div class="field"><label>Name</label><input type="text" id="iName" placeholder="Pipe Wrench" /></div>
            <div class="field"><label>Type</label>
              <select id="iType">
                <option value="weapon">weapon</option>
                <option value="armor">armor</option>
                <option value="food">food</option>
                <option value="material">material</option>
                <option value="currency">currency</option>
              </select>
            </div>
          </div>
          <div id="iTypeFields"></div>
          <div class="submit-row"><button class="submit-btn" id="addItemBtn">add item</button></div>
          <div id="itemError" class="master-error"></div>
        </div>
      </details>
    </div>
  `;

  document.getElementById("iType").addEventListener("change", renderItemTypeFields);
  renderItemTypeFields();

  document.querySelectorAll("[data-del-item]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm(`Delete item "${btn.dataset.delItem}"?`)) return;
      try {
        await masterMutate(`/items/${btn.dataset.delItem}`, {}, "DELETE");
        await refreshMasterCampaign();
        renderMasterTabBody();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.getElementById("addItemBtn").addEventListener("click", async () => {
    try {
      const type = document.getElementById("iType").value;
      const body = { name: document.getElementById("iName").value, type };
      if (type === "weapon") {
        body.weightClass = document.getElementById("iWeightClass").value;
        body.dmgBonus = Number(document.getElementById("iDmgBonus").value);
      } else if (type === "armor") {
        body.slot = document.getElementById("iSlot").value;
        body.defense = Number(document.getElementById("iDefense").value);
      } else if (type === "food") {
        body.raw = document.getElementById("iRaw").checked;
        body.fill = Number(document.getElementById("iFill").value);
        if (body.raw) body.cooksInto = document.getElementById("iCooksInto").value || undefined;
      }
      await masterMutate("/items", body);
      await refreshMasterCampaign();
      renderMasterTabBody();
    } catch (err) {
      document.getElementById("itemError").textContent = err.message;
    }
  });
}

function itemMetaLine(it) {
  if (it.type === "weapon") return `${it.weightClass} · +${it.dmgBonus} dmg`;
  if (it.type === "armor") return `${it.slot} · +${it.defense} def`;
  if (it.type === "food") return `${it.raw ? "raw" : "ready"} · fills ${it.fill}${it.raw ? ` · cooks into ${it.cooksInto}` : ""}`;
  return it.type;
}

function renderItemTypeFields() {
  const type = document.getElementById("iType").value;
  const el = document.getElementById("iTypeFields");
  if (type === "weapon") {
    el.innerHTML = `<div class="field-row">
      <div class="field"><label>Weight class</label><select id="iWeightClass"><option value="light">light (dual-wieldable)</option><option value="heavy">heavy (two-handed)</option></select></div>
      <div class="field"><label>Damage bonus</label><input type="number" id="iDmgBonus" value="3" /></div>
    </div>`;
  } else if (type === "armor") {
    el.innerHTML = `<div class="field-row">
      <div class="field"><label>Slot</label><select id="iSlot"><option value="head">head</option><option value="hands">hands</option></select></div>
      <div class="field"><label>Defense</label><input type="number" id="iDefense" value="2" /></div>
    </div>`;
  } else if (type === "food") {
    el.innerHTML = `<div class="field-row">
      <div class="field"><label>Fill amount</label><input type="number" id="iFill" value="15" /></div>
      <div class="field"><label><input type="checkbox" id="iRaw" onchange="document.getElementById('cooksIntoWrap').style.display=this.checked?'flex':'none'" /> Raw (needs cooking)</label></div>
    </div>
    <div class="field" id="cooksIntoWrap" style="display:none;"><label>Cooks into (item id — create it first)</label><input type="text" id="iCooksInto" placeholder="cooked_ration" /></div>`;
  } else {
    el.innerHTML = "";
  }
}

// ================================================================
// CLASSES TAB
// ================================================================
function renderClassesTab() {
  const c = masterCampaign;
  const classes = Object.values(c.classes || {});
  const cards = classes.length
    ? classes
        .map((cl) => {
          const bonusText = ["STR", "AGI", "VIT", "END"].filter((k) => cl.statBonuses[k] > 0).map((k) => `+${cl.statBonuses[k]} ${k}`).join(" ") || "no bonuses";
          const itemsText = cl.startingItems.map((si) => `${c.items[si.itemId]?.name || si.itemId}${si.qty > 1 ? ` ×${si.qty}` : ""}`).join(", ") || "none";
          return `<div class="entity-card">
            <div class="entity-card-main">
              <span class="entity-card-name">${escapeHtml(cl.name)}</span>
              <span class="entity-card-meta">${bonusText} · starts with: ${escapeHtml(itemsText)}</span>
            </div>
            <button data-del-class="${cl.id}">delete</button>
          </div>`;
        })
        .join("")
    : `<div class="master-empty">No classes yet — players will get a default loadout at character creation.</div>`;

  const itemChips = Object.values(c.items).length
    ? Object.values(c.items)
        .map(
          (it) => `<label class="checkbox-chip" style="display:flex; align-items:center; gap:6px;">
            <input type="checkbox" value="${escapeAttr(it.id)}" class="class-item-chip" />
            ${escapeHtml(it.name)}
            <input type="number" min="1" max="20" value="1" class="class-item-qty" style="width:42px; background:var(--bg); border:1px solid var(--line); color:var(--ink); font-family:var(--font); font-size:11px;" />
          </label>`
        )
        .join("")
    : `<span class="master-empty">Add items in the Items tab first.</span>`;

  tabBody().innerHTML = `
    <div class="master-section">
      <div class="master-section-title">Classes (character creation options)</div>
      ${cards}
      <details><summary style="cursor:pointer; color:var(--amber); font-size:12px;">+ add class</summary>
        <div style="display:flex; flex-direction:column; gap:10px; margin-top:10px;">
          <div class="field"><label>Name</label><input type="text" id="clName" placeholder="Scavenger" /></div>
          <div class="field"><label>Description</label><textarea id="clDesc" placeholder="Picks fights it can win."></textarea></div>
          <div class="field-row">
            <div class="field"><label>+STR</label><input type="number" id="clStr" min="0" max="6" value="0" /></div>
            <div class="field"><label>+AGI</label><input type="number" id="clAgi" min="0" max="6" value="0" /></div>
            <div class="field"><label>+VIT</label><input type="number" id="clVit" min="0" max="6" value="0" /></div>
            <div class="field"><label>+END</label><input type="number" id="clEnd" min="0" max="6" value="0" /></div>
          </div>
          <div class="field"><label>Starting items</label><div class="checkbox-group">${itemChips}</div></div>
          <div class="submit-row"><button class="submit-btn" id="addClassBtn">add class</button></div>
          <div id="classError" class="master-error"></div>
        </div>
      </details>
    </div>
  `;

  document.querySelectorAll("[data-del-class]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm(`Delete class "${btn.dataset.delClass}"?`)) return;
      try {
        await masterMutate(`/classes/${btn.dataset.delClass}`, {}, "DELETE");
        await refreshMasterCampaign();
        renderMasterTabBody();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.getElementById("addClassBtn").addEventListener("click", async () => {
    try {
      const startingItems = [...document.querySelectorAll(".class-item-chip:checked")].map((chip) => ({
        itemId: chip.value,
        qty: Number(chip.parentElement.querySelector(".class-item-qty").value) || 1
      }));
      await masterMutate("/classes", {
        name: document.getElementById("clName").value,
        description: document.getElementById("clDesc").value,
        statBonuses: {
          STR: Number(document.getElementById("clStr").value),
          AGI: Number(document.getElementById("clAgi").value),
          VIT: Number(document.getElementById("clVit").value),
          END: Number(document.getElementById("clEnd").value)
        },
        startingItems
      });
      await refreshMasterCampaign();
      renderMasterTabBody();
    } catch (err) {
      document.getElementById("classError").textContent = err.message;
    }
  });
}

// ================================================================
// AI BEHAVIOR TAB — encounter mix, difficulty, and creativity
// ================================================================
function renderAiBehaviorTab() {
  const c = masterCampaign;
  const weights = c.aiSettings.eventTypeWeights;
  const eventTypes = ["Combat", "NPC", "Quest", "Discovery", "Treasure", "Lore"];

  const sliderRows = eventTypes
    .map(
      (t) => `<div class="field">
        <label>${t} — <span id="w${t}Val">${weights[t]}</span>%</label>
        <input type="range" min="0" max="300" step="10" value="${weights[t]}" id="w${t}" oninput="document.getElementById('w${t}Val').textContent=this.value" />
      </div>`
    )
    .join("");

  tabBody().innerHTML = `
    <div class="master-section">
      <div class="master-section-title">Encounter mix</div>
      <p class="field-hint" style="margin-bottom:4px;">100% = default weight for that event type at a region's danger level. Turn a type down toward 0 to make it rare, or up past 100 to make it common. Combat is already 0 in danger-0 (town) regions regardless of this slider.</p>
      ${sliderRows}
    </div>

    <div class="master-section">
      <div class="master-section-title">Difficulty</div>
      <p class="field-hint">Scales every fauna's HP/damage/XP at the moment an encounter is generated — doesn't touch the base numbers you set in Fauna &amp; Flora.</p>
      <div class="field">
        <select id="aiDifficulty">
          <option value="easy" ${c.aiSettings.difficulty === "easy" ? "selected" : ""}>Easy — 0.75× HP/dmg, 0.9× XP</option>
          <option value="normal" ${c.aiSettings.difficulty === "normal" ? "selected" : ""}>Normal — 1× (as authored)</option>
          <option value="hard" ${c.aiSettings.difficulty === "hard" ? "selected" : ""}>Hard — 1.3× HP, 1.25× dmg, 1.15× XP</option>
          <option value="deadly" ${c.aiSettings.difficulty === "deadly" ? "selected" : ""}>Deadly — 1.6× HP, 1.5× dmg, 1.3× XP</option>
        </select>
      </div>
    </div>

    <div class="master-section">
      <div class="master-section-title">AI creativity</div>
      <p class="field-hint">Lower = terser, more predictable narration. Higher = more varied, more prone to purple prose. Passed straight through as the model's temperature.</p>
      <div class="field">
        <label>Temperature — <span id="tempVal">${c.aiSettings.aiTemperature}</span></label>
        <input type="range" min="0.2" max="1.3" step="0.1" value="${c.aiSettings.aiTemperature}" id="aiTemp" oninput="document.getElementById('tempVal').textContent=this.value" />
      </div>
    </div>

    <div class="submit-row"><button class="submit-btn" id="saveAiBtn">save AI behavior</button></div>
    <div id="aiError" class="master-error"></div>
  `;

  document.getElementById("saveAiBtn").addEventListener("click", async () => {
    try {
      const eventTypeWeights = Object.fromEntries(eventTypes.map((t) => [t, Number(document.getElementById(`w${t}`).value)]));
      await masterMutate("/ai-settings", {
        eventTypeWeights,
        difficulty: document.getElementById("aiDifficulty").value,
        aiTemperature: Number(document.getElementById("aiTemp").value)
      }, "PUT");
      await refreshMasterCampaign();
      renderMasterTabBody();
    } catch (err) {
      document.getElementById("aiError").textContent = err.message;
    }
  });
}

// ================================================================
// CUSTOM TAB — free-form Master-defined lore collections (Factions,
// Deities, Rumors, whatever your world needs beyond the built-ins).
// These are NOT mechanically enforced — they're fed to the AI as
// reference facts, not whitelisted entities the engine resolves against.
// ================================================================
function renderCustomTab() {
  const c = masterCampaign;
  const collections = Object.values(c.customCollections || {});

  const collectionBlocks = collections.length
    ? collections.map((col) => renderCustomCollectionBlock(col)).join("")
    : `<div class="master-empty">No custom tabs yet. Use this for anything the built-in tabs don't cover — factions, deities, rumors, historical events, whatever your world needs.</div>`;

  tabBody().innerHTML = `
    <div class="master-section">
      <div class="master-section-title">Custom tabs</div>
      <p class="field-hint">These are reference lore, not mechanical entities — the AI reads them for color and consistency but the engine doesn't whitelist against them the way it does regions/fauna/characters/items.</p>
      ${collectionBlocks}
      <div class="field-row" style="align-items:flex-end;">
        <div class="field" style="flex:2;"><label>New tab name</label><input type="text" id="newTabName" placeholder="Factions" /></div>
        <button class="submit-btn" id="addTabBtn">add tab</button>
      </div>
      <div id="customTabError" class="master-error"></div>
    </div>
  `;

  document.getElementById("addTabBtn").addEventListener("click", async () => {
    try {
      const name = document.getElementById("newTabName").value.trim();
      if (!name) throw new Error("Tab name is required.");
      await masterMutate("/custom-collections", { name });
      await refreshMasterCampaign();
      renderMasterTabBody();
    } catch (err) {
      document.getElementById("customTabError").textContent = err.message;
    }
  });

  bindCustomCollectionHandlers();
}

function renderCustomCollectionBlock(col) {
  const entries = Object.values(col.entries);
  const entryCards = entries.length
    ? entries
        .map(
          (e) => `<div class="entity-card">
            <div class="entity-card-main">
              <span class="entity-card-name">${escapeHtml(e.name)}</span>
              <span class="entity-card-meta">${Object.entries(e.fields).map(([k, v]) => `${escapeHtml(k)}: ${escapeHtml(v)}`).join(" · ") || "no fields"}</span>
            </div>
            <button data-del-entry="${col.id}::${e.id}">delete</button>
          </div>`
        )
        .join("")
    : `<span class="master-empty">No entries yet.</span>`;

  return `
    <div style="border:1px solid var(--line); padding:12px; margin-bottom:10px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <span style="color:var(--amber); font-weight:600; font-size:13px;">${escapeHtml(col.name)}</span>
        <button data-del-collection="${col.id}" style="background:none; border:1px solid var(--line); color:var(--ink-dim); padding:4px 9px; font-family:var(--font); font-size:11px; cursor:pointer;">delete tab</button>
      </div>
      ${entryCards}
      <details style="margin-top:8px;"><summary style="cursor:pointer; color:var(--amber); font-size:12px;">+ add entry</summary>
        <div style="display:flex; flex-direction:column; gap:8px; margin-top:8px;">
          <div class="field"><label>Name</label><input type="text" class="entryName" data-collection="${col.id}" placeholder="Hollow Circle" /></div>
          <div class="field"><label>Fields (one per line: key: value)</label><textarea class="entryFields" data-collection="${col.id}" placeholder="role: local healers guild&#10;attitude: wary of outsiders"></textarea></div>
          <div class="submit-row"><button class="submit-btn addEntryBtn" data-collection="${col.id}">add entry</button></div>
        </div>
      </details>
    </div>
  `;
}

function bindCustomCollectionHandlers() {
  document.querySelectorAll("[data-del-collection]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm(`Delete custom tab "${btn.dataset.delCollection}" and all its entries?`)) return;
      try {
        await masterMutate(`/custom-collections/${btn.dataset.delCollection}`, {}, "DELETE");
        await refreshMasterCampaign();
        renderMasterTabBody();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.querySelectorAll("[data-del-entry]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const [collectionId, entryId] = btn.dataset.delEntry.split("::");
      if (!confirm("Delete this entry?")) return;
      try {
        await masterMutate(`/custom-collections/${collectionId}/entries/${entryId}`, {}, "DELETE");
        await refreshMasterCampaign();
        renderMasterTabBody();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.querySelectorAll(".addEntryBtn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const collectionId = btn.dataset.collection;
      const nameInput = document.querySelector(`.entryName[data-collection="${collectionId}"]`);
      const fieldsInput = document.querySelector(`.entryFields[data-collection="${collectionId}"]`);
      try {
        const fields = {};
        fieldsInput.value
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
          .forEach((line) => {
            const idx = line.indexOf(":");
            if (idx === -1) return;
            fields[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
          });
        await masterMutate(`/custom-collections/${collectionId}/entries`, { name: nameInput.value, fields });
        await refreshMasterCampaign();
        renderMasterTabBody();
      } catch (err) {
        alert(err.message);
      }
    });
  });
}


function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}
function escapeAttr(str) {
  return escapeHtml(str).replace(/"/g, "&quot;");
}

// ================================================================
// GAME SCREEN (mechanically unchanged; data now comes from `campaign`)
// ================================================================
function renderStatus() {
  document.getElementById("playerName").textContent = `${player.name} (Lv.${player.level})`;
  document.getElementById("regionName").textContent = campaign.regions[player.location]?.name || player.location;
  document.getElementById("statLevel").textContent = player.level;

  const hpPct = clampPct((player.hp / player.maxHp) * 100);
  document.getElementById("hpFill").style.width = hpPct + "%";
  document.getElementById("hpText").textContent = `${player.hp}/${player.maxHp}`;

  const xpNeeded = player.level * 50;
  const xpPct = clampPct((player.xp / xpNeeded) * 100);
  document.getElementById("xpFill").style.width = xpPct + "%";
  document.getElementById("xpText").textContent = `${player.xp}/${xpNeeded}`;

  const hungerPct = clampPct(player.hunger);
  document.getElementById("hungerFill").style.width = hungerPct + "%";
  document.getElementById("hungerText").textContent = player.hunger;
  document.querySelector(".stat.hunger").classList.toggle("low", player.hunger <= 25);

  const ws = player.worldState || {};
  document.getElementById("weatherTime").textContent = [ws.time, ws.weather].filter(Boolean).join(" · ");

  const points = (player.statPoints || 0) + (player.skillPoints || 0);
  const badge = document.getElementById("pointsBadge");
  if (points > 0) {
    badge.textContent = `${player.statPoints} stat · ${player.skillPoints} skill pt${points > 1 ? "s" : ""} available`;
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }

  document.querySelectorAll(".action-btn").forEach((b) => (b.disabled = false));
  document.querySelector('[data-action="event"]').disabled = Boolean(player.hasPendingEvent);
  document.querySelector('[data-action="look"]').disabled = Boolean(player.hasPendingEvent);
}

function clampPct(n) {
  return Math.max(0, Math.min(100, n));
}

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

function logError(text) {
  const div = document.createElement("div");
  div.className = "log-line combat-log";
  div.textContent = `(error) ${text}`;
  terminalEl().appendChild(div);
  scrollToBottom();
}

async function playSteps(steps) {
  if (!steps || !steps.length) return;
  for (const step of steps) {
    const div = document.createElement("div");
    div.className = `step-line ${step.type || "system"}`;
    div.textContent = step.text;
    terminalEl().appendChild(div);
    scrollToBottom();
    await sleep(380);
  }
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

function bindActionPanel() {
  document.querySelectorAll(".action-btn").forEach((btn) => {
    btn.addEventListener("click", () => handleAction(btn.dataset.action));
  });
}

async function handleAction(action) {
  switch (action) {
    case "look": return doLook();
    case "inventory": return openInventory();
    case "equipment": return openEquipment();
    case "skills": return openSkills();
    case "rest": return doRest();
    case "move": return openTravel();
    case "party": return openParty();
    case "event": return doSeekEvent();
  }
}

async function doSeekEvent() {
  document.querySelector('[data-action="event"]').disabled = true;
  logSystem("You pause and take in your surroundings…");
  try {
    const res = await fetch(`${API}/player/${player.id}/event`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player.hasPendingEvent = true;
    renderEventCard(data.event);
    renderChoices(data.event.choices);
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}

async function doLook() {
  document.querySelector('[data-action="look"]').disabled = true;
  logSystem("You look around…");
  try {
    const res = await fetch(`${API}/player/${player.id}/look`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player.hasPendingEvent = true;
    renderEventCard(data.event);
    renderChoices(data.event.choices);
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}

async function doRest() {
  logSystem("You settle down to rest…");
  try {
    const res = await fetch(`${API}/player/${player.id}/rest`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player = data.player;
    await playSteps(data.result.steps);
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}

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
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player = data.player;

    logSystem(`You chose: ${choice}`);
    await playSteps(data.result.steps);
    describeOutcome(data.result);
  } catch (err) {
    logError(err.message);
  } finally {
    document.getElementById("choices").innerHTML = "";
    renderStatus();
  }
}

function describeOutcome(result) {
  if (result.outcome === "victory") {
    logSystem(`Victory! +${result.xp} XP${result.loot?.length ? `, looted: ${result.loot.map(itemName).join(", ")}` : ""}`);
    if (result.leveledUp) logSystem(`⬆ Level up! Level ${player.level} — spend your points in Skills.`);
  } else if (result.outcome === "defeat") {
    logSystem("You are badly wounded and barely escape with your life.");
  } else if (result.outcome === "quest_accepted") {
    logSystem("Quest added to your journal.");
  } else if (result.outcome === "interact_success" && result.loot?.length) {
    logSystem(`Added to inventory: ${result.loot.map(itemName).join(", ")}`);
  }
}

function itemName(id) {
  return campaign.items[id]?.name || id;
}

function bindOverlay() {
  document.getElementById("overlayClose").addEventListener("click", closeOverlay);
  document.getElementById("overlay").addEventListener("click", (e) => {
    if (e.target.id === "overlay") closeOverlay();
  });
}

function openOverlay(title, bodyHtml) {
  document.getElementById("overlayTitle").textContent = title;
  document.getElementById("overlayBody").innerHTML = bodyHtml;
  document.getElementById("overlay").classList.remove("hidden");
}

function closeOverlay() {
  document.getElementById("overlay").classList.add("hidden");
  if (partyPollTimer) {
    clearInterval(partyPollTimer);
    partyPollTimer = null;
  }
}

// --- Travel ---
function openTravel() {
  const region = campaign.regions[player.location];
  const options = region.connectedRegions
    .map((rid) => {
      const t = campaign.regions[rid];
      if (!t) return "";
      return `<button class="list-option" data-region="${rid}">
        <span>${escapeHtml(t.name)}</span>
        <span class="tag-small">${escapeHtml(t.biome)} · danger ${t.danger}</span>
      </button>`;
    })
    .join("");
  openOverlay("Travel", options || `<p class="log-line system">No roads lead further from here.</p>`);
  document.getElementById("overlayBody").querySelectorAll("[data-region]").forEach((btn) => {
    btn.addEventListener("click", () => travelTo(btn.dataset.region));
  });
}

async function travelTo(regionId) {
  try {
    const res = await fetch(`${API}/player/${player.id}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ regionId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player = data.player;
    closeOverlay();
    document.getElementById("choices").innerHTML = "";
    logSystem(`You travel to ${campaign.regions[regionId].name}.`);
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}

// --- Party (multiplayer roster + shared log) ---
async function openParty() {
  await refreshPartyOverlay();
  document.getElementById("overlay").classList.remove("hidden");
  document.getElementById("overlayTitle").textContent = "Party";
  partyPollTimer = setInterval(refreshPartyOverlay, 5000);
}

async function refreshPartyOverlay() {
  try {
    const [partyRes, logRes] = await Promise.all([
      fetch(`${API}/campaigns/${campaign.id}/party`),
      fetch(`${API}/campaigns/${campaign.id}/log`)
    ]);
    const partyData = await partyRes.json();
    const logData = await logRes.json();

    const rosterHtml = partyData.party
      .map((m) => {
        if (m.offline) return `<div class="list-option"><span>${escapeHtml(m.name)}</span><span class="tag-small">offline</span></div>`;
        const hpPct = clampPct((m.hp / m.maxHp) * 100);
        return `<div class="list-option" style="cursor:default;">
          <span>${escapeHtml(m.name)} ${m.playerId === player.id ? "(you)" : ""} — Lv.${m.level}</span>
          <span style="display:flex; align-items:center; font-size:11px; color:var(--ink-dim);">
            ${m.hp}/${m.maxHp}<span class="party-hp-bar"><span class="party-hp-fill" style="width:${hpPct}%; display:block; height:100%;"></span></span>
            ${escapeHtml(m.location)}
          </span>
        </div>`;
      })
      .join("");

    const logHtml = logData.log
      .slice(-25)
      .reverse()
      .map((e) => `<div class="entry" style="font-size:11.5px; color:var(--ink-dim); padding:2px 0;"><b style="color:var(--amber);">${escapeHtml(e.authorName)}</b> ${escapeHtml(e.text)}</div>`)
      .join("");

    document.getElementById("overlayBody").innerHTML = `
      <div class="overlay-section-title">Roster (${partyData.party.length})</div>
      ${rosterHtml || '<p class="log-line system">No one else has joined yet.</p>'}
      <div class="overlay-section-title">Campaign log</div>
      <div style="display:flex; flex-direction:column; gap:2px; max-height:220px; overflow-y:auto;">${logHtml || '<p class="log-line system">Nothing has happened yet.</p>'}</div>
    `;
  } catch (err) {
    /* silent — polling, don't spam errors */
  }
}

// --- Inventory ---
function openInventory() {
  if (!player.inventory.length) {
    openOverlay("Inventory", `<p class="log-line system">Your pack is empty.</p>`);
    return;
  }
  const rows = player.inventory
    .map(({ itemId, qty }) => {
      const item = campaign.items[itemId];
      if (!item) return "";
      let actionsHtml = "";
      if (item.type === "food") {
        actionsHtml = item.raw
          ? `<button class="list-option-btn" data-cook="${itemId}">cook</button>`
          : `<button class="list-option-btn" data-eat="${itemId}">eat (+${item.fill})</button>`;
      } else if (item.type === "weapon" || item.type === "armor") {
        actionsHtml = `<button class="list-option-btn" data-equip="${itemId}">equip</button>`;
      }
      return `<div class="list-option">
        <span>${escapeHtml(item.name)} ${qty > 1 ? `×${qty}` : ""}</span>
        <span style="display:flex; gap:6px; align-items:center;">
          <span class="tag-small">${item.type}</span>
          ${actionsHtml}
        </span>
      </div>`;
    })
    .join("");
  openOverlay("Inventory", rows);

  document.getElementById("overlayBody").querySelectorAll("[data-eat]").forEach((btn) => btn.addEventListener("click", () => eatItem(btn.dataset.eat)));
  document.getElementById("overlayBody").querySelectorAll("[data-cook]").forEach((btn) => btn.addEventListener("click", () => cookItem(btn.dataset.cook)));
  document.getElementById("overlayBody").querySelectorAll("[data-equip]").forEach((btn) => btn.addEventListener("click", () => equipItemAction(btn.dataset.equip)));
}

async function eatItem(itemId) {
  try {
    const res = await fetch(`${API}/player/${player.id}/eat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player = data.player;
    closeOverlay();
    logSystem(data.result.log);
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}

async function cookItem(itemId) {
  try {
    const res = await fetch(`${API}/player/${player.id}/cook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player = data.player;
    logSystem(data.result.log);
    openInventory();
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}

async function equipItemAction(itemId) {
  try {
    const res = await fetch(`${API}/player/${player.id}/equip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player = data.player;
    logSystem(`Equipped: ${itemName(itemId)}`);
    openInventory();
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}

// --- Equipment ---
function openEquipment() {
  const slots = [["head", "Head"], ["hands", "Hands"], ["weaponMain", "Main hand"], ["weaponOff", "Off hand"]];
  const rows = slots
    .map(([key, label]) => {
      const equippedId = player.equipment[key];
      const display = equippedId === "__occupied__" ? "(two-handed)" : equippedId ? itemName(equippedId) : "— empty —";
      const canUnequip = equippedId && equippedId !== "__occupied__";
      return `<div class="equip-slot-row">
        <span><span class="slot-name">${label}</span><br/><span class="slot-item">${escapeHtml(display)}</span></span>
        ${canUnequip ? `<button data-unequip="${key}">unequip</button>` : ""}
      </div>`;
    })
    .join("");

  const equipable = player.inventory.filter(({ itemId }) => {
    const it = campaign.items[itemId];
    return it && (it.type === "weapon" || it.type === "armor");
  });
  const equipableHtml = equipable.length
    ? equipable
        .map(
          ({ itemId }) =>
            `<button class="list-option" data-equip="${itemId}"><span>${escapeHtml(itemName(itemId))}</span><span class="tag-small">${campaign.items[itemId].weightClass || campaign.items[itemId].slot}</span></button>`
        )
        .join("")
    : `<p class="log-line system">Nothing else in your pack to equip.</p>`;

  openOverlay("Equipment", `<div class="overlay-section-title">Equipped</div>${rows}<div class="overlay-section-title">In pack</div>${equipableHtml}`);

  document.getElementById("overlayBody").querySelectorAll("[data-unequip]").forEach((btn) => btn.addEventListener("click", () => unequipSlot(btn.dataset.unequip)));
  document.getElementById("overlayBody").querySelectorAll("[data-equip]").forEach((btn) => btn.addEventListener("click", () => equipFromEquipmentPanel(btn.dataset.equip)));
}

async function unequipSlot(slot) {
  try {
    const res = await fetch(`${API}/player/${player.id}/unequip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slot })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player = data.player;
    openEquipment();
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}

async function equipFromEquipmentPanel(itemId) {
  try {
    const res = await fetch(`${API}/player/${player.id}/equip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player = data.player;
    openEquipment();
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}

// --- Skills + stat allocation ---
function openSkills() {
  const statRows = ["STR", "AGI", "VIT", "END"]
    .map((stat) => `<div class="stat-alloc-row"><span>${stat} — ${player.stats[stat]}</span><button data-stat="${stat}" ${player.statPoints > 0 ? "" : "disabled"}>+</button></div>`)
    .join("");

  const skillRows = Object.values(campaign.skillTree)
    .map((skill) => {
      const learned = player.unlockedSkills.includes(skill.id);
      const prereqOk = !skill.prerequisite || player.unlockedSkills.includes(skill.prerequisite);
      const levelOk = player.level >= skill.requiresLevel;
      const canLearn = !learned && prereqOk && levelOk && player.skillPoints > 0;
      return `<div class="skill-node ${learned ? "learned" : prereqOk && levelOk ? "" : "locked"}">
        <div class="skill-node-head">
          <span class="skill-node-name">${escapeHtml(skill.name)}${learned ? " ✓" : ""}</span>
          ${learned ? "" : `<button data-skill="${skill.id}" ${canLearn ? "" : "disabled"}>learn (1 pt)</button>`}
        </div>
        <div class="skill-node-desc">${escapeHtml(skill.description)}${skill.prerequisite ? ` · requires ${escapeHtml(campaign.skillTree[skill.prerequisite].name)}` : ""} · Lv.${skill.requiresLevel}+</div>
      </div>`;
    })
    .join("");

  openOverlay("Skills & Stats", `<div class="overlay-section-title">Stat points: ${player.statPoints}</div>${statRows}<div class="overlay-section-title">Skill points: ${player.skillPoints}</div>${skillRows}`);

  document.getElementById("overlayBody").querySelectorAll("[data-stat]").forEach((btn) => btn.addEventListener("click", () => allocateStat(btn.dataset.stat)));
  document.getElementById("overlayBody").querySelectorAll("[data-skill]").forEach((btn) => btn.addEventListener("click", () => learnSkill(btn.dataset.skill)));
}

async function allocateStat(stat) {
  try {
    const res = await fetch(`${API}/player/${player.id}/allocate-stat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stat })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player = data.player;
    openSkills();
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}

async function learnSkill(skillId) {
  try {
    const res = await fetch(`${API}/player/${player.id}/skill`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skillId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    player = data.player;
    logSystem(`Learned skill: ${campaign.skillTree[skillId].name}`);
    openSkills();
  } catch (err) {
    logError(err.message);
  } finally {
    renderStatus();
  }
}
