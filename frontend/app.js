// Visitors see made-up demo data. Add ?live to the address to use the access code.
const params = new URLSearchParams(location.search);
const USE_MOCK =
  location.protocol === "file:" ||
  location.hostname.endsWith("github.io") ||
  params.has("mock") ||
  (!params.has("live") && !sessionStorage.getItem("subguard_code"));

const $ = (id) => document.getElementById(id);
const money = (n) => `$${Number(n).toFixed(2)}`;
let cards = [];
let events = [];
let busy = false;

// ---------- made-up data for the mock demo ----------
const sample = (id, name, price, last4, frozen, free_trial = false) =>
  ({ id, name, monthly_amount: price, last4, frozen, free_trial });
const mock = {
  cards: [
    sample("vc_1", "Netflix", 15, "4821", false),
    sample("vc_2", "Canva trial", 13, "7310", false, true),
    sample("vc_3", "Old gym app", 20, "0964", true),
  ],
  events: [{ id: "tx_0", card_name: "Old gym app", amount_usd: -20, status: "declined", date: new Date().toISOString() }],
};

function mockApi(path, body) {
  if (path === "/api/state") return structuredClone(mock);
  if (path === "/api/cards") {
    mock.cards.unshift({
      id: `vc_${Date.now()}`, name: body.subscription_name, monthly_amount: body.monthly_amount,
      last4: String(Math.floor(1000 + Math.random() * 9000)), frozen: false, free_trial: body.free_trial,
    });
    return {};
  }
  if (path.startsWith("/api/payments/")) {
    const paid = mock.cards.find((c) => path.includes(`pay_demo_${c.id}/`));
    if (paid) mock.events.unshift({
      id: `tx_${Date.now()}`, card_name: paid.name, amount_usd: Math.max(paid.monthly_amount, 5),
      status: "success", date: new Date().toISOString(),
    });
    return {};
  }
  const [, , , id, action] = path.split("/");
  const card = mock.cards.find((c) => c.id === id);
  if (action === "pay-solana") return { id: `pay_demo_${card.id}`, pay_amount: Math.max(card.monthly_amount, 5) };
  if (action === "test-charge") {
    mock.events.unshift({
      id: `tx_${Date.now()}`, card_name: card.name, amount_usd: -card.monthly_amount,
      status: card.frozen ? "declined" : "success", date: new Date().toISOString(),
    });
    if (card.free_trial) card.frozen = true;
  } else {
    card.frozen = action === "freeze";
  }
  return {};
}

// ---------- backend ----------
async function api(path, method = "GET", body) {
  if (USE_MOCK) return mockApi(path, body);
  const code = sessionStorage.getItem("subguard_code") || "";
  const response = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${code}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) openGate(code ? "That code didn't work. Try again." : "");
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

const seenCards = new Map(); // id -> was it frozen last time
const seenEvents = new Set();
let drawnEvents = false;

const isDeclined = (e) => Boolean(e.decline_reason) || /declin|fail/i.test(e.status || "");

function button(label, className, onClick) {
  const b = el("button", `btn ${className}`, label);
  b.type = "button";
  b.disabled = busy;
  b.onclick = onClick;
  return b;
}

function colour(name) {
  return `c${[...name].reduce((sum, ch) => sum + ch.codePointAt(0), 0) % 5}`;
}

function drawCard(card) {
  const before = seenCards.get(card.id);
  const slot = el("article", `slot ${before === undefined ? "new" : ""}`);
  slot.dataset.id = card.id;
  // start in the old state, then switch, so the ice visibly spreads or melts
  const face = el("div", `vcard ${colour(card.name)} ${(before ?? card.frozen) ? "iced" : ""}`);
  face.append(
    el("span", "v-name", card.name),
    el("span", "v-state", card.frozen ? "Frozen" : "Active"),
    el("span", "v-chip"),
    el("span", "v-num", `•••• •••• •••• ${card.last4}`),
    el("span", "frost"),
  );
  if (before !== undefined && before !== card.frozen) {
    requestAnimationFrame(() => requestAnimationFrame(() => face.classList.toggle("iced", card.frozen)));
  }
  seenCards.set(card.id, card.frozen);

  const row = el("div", "row");
  row.append(el("span", "", `${money(card.monthly_amount)} a month`));
  if (card.free_trial) row.append(el("span", "trial", "Free trial: freezes after 1 charge"));
  const actions = el("div", "actions");
  actions.append(
    button(card.frozen ? "Unfreeze" : "Freeze", card.frozen ? "primary" : "freeze", () =>
      act(card.frozen ? "Unfreezing..." : "Freezing...",
        () => api(`/api/cards/${encodeURIComponent(card.id)}/${card.frozen ? "unfreeze" : "freeze"}`, "POST"))),
    button("Test charge", "", () => testCharge(card)),
    button("Pay with Solana", "", () => paySolana(card)),
  );
  slot.append(face, row, actions);
  return slot;
}

function render() {
  const frozen = cards.filter((c) => c.frozen).length;
  $("activeCount").textContent = cards.length - frozen;
  $("frozenCount").textContent = frozen;
  const total = (isFrozen) => cards.filter((c) => c.frozen === isFrozen).reduce((sum, c) => sum + c.monthly_amount, 0);
  countTo($("monthlyTotal"), total(false));
  countTo($("blockedTotal"), total(true));
  $("totalCardsBadge").textContent = `${cards.length} virtual card${cards.length === 1 ? "" : "s"}`;
  $("virtualCardsList").replaceChildren(...(cards.length
    ? cards.map(drawCard)
    : [el("p", "empty", "No cards yet. Add a subscription to create your first one.")]));

  $("activityFeed").replaceChildren(...(events.length ? events.map((event) => {
    const declined = isDeclined(event);
    const amount = Number(event.amount_usd) || 0;
    const name = event.card_name || event.description || "Card";
    // Vibed reports purchases as negative amounts and money added as positive.
    const text = declined ? `${name} charge of ${money(Math.abs(amount))} declined`
      : amount > 0 ? `${money(amount)} added to ${name}`
      : `${name} charged ${money(Math.abs(amount))}`;
    const id = event.id || `${event.date}${amount}`;
    const item = el("li", drawnEvents && !seenEvents.has(id) ? "new" : "");
    seenEvents.add(id);
    const left = el("p", "", text);
    left.append(el("small", "", event.date ? new Date(event.date).toLocaleString() : "Just now"));
    item.append(left, el("span", `tag ${declined ? "no" : ""}`, declined ? "Declined" : amount > 0 ? "Added" : "Approved"));
    return item;
  }) : [el("li", "muted", "Charges will show up here.")]));
}

const shown = new Map(); // element -> value it is heading to
function countTo(node, target) {
  const from = shown.get(node) || 0;
  shown.set(node, target);
  const start = performance.now();
  const step = (now) => {
    const p = Math.max(0, Math.min(1, (now - start) / 600));
    node.textContent = money(from + (target - from) * p);
    if (p < 1 && shown.get(node) === target) requestAnimationFrame(step);
  };
  step(start);
}

async function testCharge(card) {
  const before = new Set(events.map((e) => e.id));
  const ok = await act("Sending a test charge...",
    () => api(`/api/cards/${encodeURIComponent(card.id)}/test-charge`, "POST"));
  const latest = events.find((e) => !before.has(e.id) && Number(e.amount_usd) < 0);
  if (!ok || !latest) return;
  const slot = document.querySelector(`[data-id="${CSS.escape(card.id)}"]`);
  const declined = isDeclined(latest);
  slot.classList.add(declined ? "declined" : "approved");
  const stamp = el("span", `stamp ${declined ? "" : "ok"}`, declined ? "Declined" : "Approved");
  slot.querySelector(".vcard").append(stamp);
  navigator.vibrate?.(declined ? [60, 40, 60] : 30);
  setTimeout(() => { stamp.remove(); slot.classList.remove("declined", "approved"); }, 1900);
}

// ---------- pay with Solana (USDC) ----------
async function paySolana(card) {
  let payment;
  const ok = await act("Creating your Solana checkout...", async () => {
    payment = await api(`/api/cards/${encodeURIComponent(card.id)}/pay-solana`, "POST");
  });
  if (!ok || !payment) return;
  const box = el("div", "gate");
  const panel = el("form");
  panel.onsubmit = (e) => e.preventDefault();
  panel.append(el("h2", "", "Pay with Solana"),
    el("p", "", `Top up ${card.name}${payment.pay_amount ? `: ${payment.pay_amount} USDC` : ""}. Sandbox, no real money.`));
  if (String(payment.checkout_url || "").startsWith("https://")) {
    const link = el("a", "", "Open Vibed checkout");
    link.href = payment.checkout_url;
    link.target = "_blank";
    link.rel = "noopener";
    panel.append(link);
  } else if (!USE_MOCK) {
    panel.append(el("p", "", "Vibed sent no checkout link for this test payment."));
  }
  panel.append(
    button("Simulate payment", "primary", async () => {
      box.remove();
      await act("Simulating the USDC payment...",
        () => api(`/api/payments/${encodeURIComponent(payment.id)}/simulate`, "POST"));
    }),
    button("Close", "", () => box.remove()),
  );
  box.append(panel);
  document.body.append(box);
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
  drawnEvents = true;
  return ok;
}

let createKey = null; // reused if a create has to be retried, so no second card is made
$("createCardForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  createKey ||= crypto.randomUUID();
  const body = {
    subscription_name: $("subName").value.trim(),
    monthly_amount: Number($("subAmount").value),
    free_trial: $("subTrial").checked,
    idempotency_key: createKey,
  };
  if (await act("Creating your card...", () => api("/api/cards", "POST", body))) {
    createKey = null;
    $("createCardForm").reset();
  }
});
$("createCardForm").addEventListener("input", () => (createKey = null));

$("dismissErrorBtn").addEventListener("click", () => ($("errorBanner").hidden = true));

function openGate(message) {
  sessionStorage.removeItem("subguard_code");
  $("gate").hidden = false;
  $("gateError").textContent = message;
}

$("gateForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  sessionStorage.setItem("subguard_code", $("gateCode").value);
  $("gate").hidden = true;
  if (await act("Loading your cards...", async () => {})) $("gateCode").value = "";
});

for (const [name, price] of [["Netflix", 15], ["Spotify", 11], ["ChatGPT", 20], ["Canva", 13]]) {
  const chip = el("button", "", name);
  chip.type = "button";
  chip.onclick = () => {
    $("subName").value = name;
    $("subAmount").value = price;
    createKey = null;
  };
  $("chips").append(chip);
}

$("modeBadge").hidden = !USE_MOCK;
render();
if (USE_MOCK || sessionStorage.getItem("subguard_code")) {
  act("Loading your cards... the first visit can take a minute.", async () => {});
} else {
  openGate("");
}
