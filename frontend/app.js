// Served by the backend: real Vibed sandbox. Opened as a file, on GitHub Pages
// or with ?mock: made-up data.
const USE_MOCK =
  location.protocol === "file:" ||
  location.hostname.endsWith("github.io") ||
  new URLSearchParams(location.search).has("mock");

const $ = (id) => document.getElementById(id);
const money = (n) => `$${Number(n).toFixed(2)}`;
let cards = [];
let events = [];
let busy = false;

// ---------- made-up data for the mock demo ----------
const mock = {
  cards: [{ id: "vc_1", name: "Netflix", monthly_amount: 15, last4: "4821", frozen: false }],
  events: [],
};

function mockApi(path, body) {
  if (path === "/api/state") return structuredClone(mock);
  if (path === "/api/cards") {
    mock.cards.unshift({
      id: `vc_${Date.now()}`, name: body.subscription_name, monthly_amount: body.monthly_amount,
      last4: String(Math.floor(1000 + Math.random() * 9000)), frozen: false,
    });
    return {};
  }
  const [, , , id, action] = path.split("/");
  const card = mock.cards.find((c) => c.id === id);
  if (action === "test-charge") {
    mock.events.unshift({
      card_name: card.name, amount_usd: -card.monthly_amount,
      status: card.frozen ? "declined" : "success", date: new Date().toISOString(),
    });
  } else {
    card.frozen = action === "freeze";
  }
  return {};
}

// ---------- backend ----------
async function api(path, method = "GET", body) {
  if (USE_MOCK) return mockApi(path, body);
  let code = sessionStorage.getItem("subguard_code");
  if (!code) {
    code = window.prompt("Enter your SubGuard access code") || "";
    sessionStorage.setItem("subguard_code", code);
  }
  const response = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${code}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) sessionStorage.removeItem("subguard_code");
    throw new Error(typeof data.detail === "string" ? data.detail : `HTTP ${response.status}`);
  }
  return data;
}

// ---------- drawing (textContent only, so names can never run as code) ----------
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function render() {
  const frozen = cards.filter((c) => c.frozen).length;
  $("activeCount").textContent = cards.length - frozen;
  $("frozenCount").textContent = frozen;
  $("monthlyTotal").textContent = money(cards.reduce((sum, c) => sum + c.monthly_amount, 0));
  $("totalCardsBadge").textContent = `${cards.length} virtual card${cards.length === 1 ? "" : "s"}`;

  $("virtualCardsList").replaceChildren(...cards.map((card) => {
    const item = el("div", `virtual-card-item ${card.frozen ? "frozen" : ""}`);
    const info = el("div", "card-info");
    const title = el("div", "card-title-row");
    title.append(
      el("span", "card-name", card.name),
      el("span", `status-badge ${card.frozen ? "status-frozen" : "status-active"}`, card.frozen ? "Frozen" : "Active"),
    );
    info.append(title, el("p", "card-meta", `Virtual card ending in •••• ${card.last4}`));
    const actions = el("div", "card-actions");
    const button = el("button", `btn ${card.frozen ? "btn-unfreeze" : "btn-freeze"}`,
      card.frozen ? "Unfreeze Virtual Card" : "Freeze Virtual Card");
    button.type = "button";
    button.disabled = busy;
    button.onclick = () => act(
      card.frozen ? "Unfreezing..." : "Freezing...",
      () => api(`/api/cards/${encodeURIComponent(card.id)}/${card.frozen ? "unfreeze" : "freeze"}`, "POST"),
    );
    actions.append(el("span", "card-amount", `${money(card.monthly_amount)}/mo`), button);
    item.append(info, actions);
    return item;
  }));

  const selected = $("chargeCardSelect").value;
  $("chargeCardSelect").replaceChildren(...cards.map((card) => {
    const option = el("option", "", `${card.name} (${card.frozen ? "Frozen" : "Active"})`);
    option.value = card.id;
    return option;
  }));
  if (cards.some((c) => c.id === selected)) $("chargeCardSelect").value = selected;

  $("activityFeed").replaceChildren(...events.map((event) => {
    const status = String(event.status || "").toLowerCase();
    const declined = Boolean(event.decline_reason) || /declin|fail/.test(status);
    const amount = Number(event.amount_usd) || 0;
    const name = event.card_name || event.description || "Card";
    // Vibed reports purchases as negative amounts and money added as positive.
    const text = declined ? `${name} charge of ${money(Math.abs(amount))} declined`
      : amount > 0 ? `${money(amount)} added to ${name}`
      : `${name} charged ${money(Math.abs(amount))}`;
    const item = el("li", `activity-item ${declined ? "declined" : ""}`);
    const left = el("div");
    const when = event.date ? new Date(event.date).toLocaleString() : "Just now";
    left.append(el("p", "activity-text", text), el("p", "activity-time", when));
    item.append(left, el("span", `activity-tag ${declined ? "tag-declined" : "tag-approved"}`,
      declined ? "Declined" : amount > 0 ? "Added" : "Approved"));
    return item;
  }));
}

// ---------- actions ----------
function setBusy(on, message = "") {
  busy = on;
  $("loadingMessage").textContent = message;
  $("loadingBanner").hidden = !on;
  document.querySelectorAll("button.btn").forEach((b) => (b.disabled = on));
}

async function load() {
  const state = await api("/api/state");
  cards = state.cards;
  events = state.events;
}

async function act(message, action) {
  if (busy) return false;
  $("errorBanner").hidden = true;
  setBusy(true, message);
  let ok = true;
  try {
    await action();
    await load();
  } catch (error) {
    ok = false;
    $("errorMessage").textContent = error.message;
    $("errorBanner").hidden = false;
  }
  setBusy(false);
  render();
  return ok;
}

let createKey = null; // reused if a create has to be retried, so no second card is made
$("createCardForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  createKey ||= crypto.randomUUID();
  const body = {
    subscription_name: $("subName").value.trim(),
    monthly_amount: Number($("subAmount").value),
    idempotency_key: createKey,
  };
  if (await act("Creating your card...", () => api("/api/cards", "POST", body))) {
    createKey = null;
    $("createCardForm").reset();
  }
});
$("createCardForm").addEventListener("input", () => (createKey = null));

$("simulateChargeBtn").addEventListener("click", () => {
  const id = $("chargeCardSelect").value;
  if (id) act("Sending a test charge...", () => api(`/api/cards/${encodeURIComponent(id)}/test-charge`, "POST"));
});

$("dismissErrorBtn").addEventListener("click", () => ($("errorBanner").hidden = true));

$("modeBadge").hidden = !USE_MOCK;
render();
act("Loading your cards...", async () => {});
