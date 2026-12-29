// ============================================================
// CONFIGURATION
// Flip USE_MOCK to false when connecting the real backend API.
// ============================================================
const USE_MOCK = true;

const API_BASE_URL =
  window.SUBGUARD_API_BASE_URL ||
  localStorage.getItem("SUBGUARD_API_BASE_URL") ||
  "http://127.0.0.1:8000";

function getAuthHeaders() {
  const token = localStorage.getItem("SUBGUARD_AUTH_TOKEN");
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function apiRequest(path, { method = "GET", body, headers = {} } = {}) {
  const url = `${API_BASE_URL.replace(/\/+$/, "")}${path}`;
  const response = await fetch(url, {
    method,
    headers: { ...getAuthHeaders(), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const detail =
      data && typeof data === "object" && (data.detail || data.message)
        ? data.detail || data.message
        : `HTTP ${response.status}`;
    const err = new Error(detail);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

// Easy-to-rename virtual card action labels
const CARD_ACTION_LABELS = {
  freeze: "Freeze Virtual Card",
  unfreeze: "Unfreeze Virtual Card",
  close: "Close Card",
};

// ============================================================
// INITIAL MOCK DATA
// ============================================================
let virtualCards = [
  {
    id: "vc_1",
    name: "Netflix",
    monthlyAmount: 15.0,
    last4: "4821",
    status: "Active",
  },
  {
    id: "vc_2",
    name: "ChatGPT Plus",
    monthlyAmount: 20.0,
    last4: "9043",
    status: "Active",
  },
  {
    id: "vc_3",
    name: "Canva Pro",
    monthlyAmount: 13.0,
    last4: "3176",
    status: "Frozen",
  },
];

let activityFeed = [
  {
    id: "tx_1",
    message: "Netflix charged $15.00",
    timestamp: "Today",
    outcome: "Approved",
  },
  {
    id: "tx_2",
    message: "ChatGPT Plus charged $20.00",
    timestamp: "Yesterday",
    outcome: "Approved",
  },
];

// ============================================================
// DOM ELEMENTS
// ============================================================
const modeBadge = document.getElementById("modeBadge");
const activeCountEl = document.getElementById("activeCount");
const frozenCountEl = document.getElementById("frozenCount");
const monthlyTotalEl = document.getElementById("monthlyTotal");
const totalCardsBadgeEl = document.getElementById("totalCardsBadge");
const virtualCardsListEl = document.getElementById("virtualCardsList");
const activityFeedEl = document.getElementById("activityFeed");
const createCardForm = document.getElementById("createCardForm");
const subNameInput = document.getElementById("subName");
const subAmountInput = document.getElementById("subAmount");
const subPhoneInput = document.getElementById("subPhone");
const simulateChargeBtn = document.getElementById("simulateChargeBtn");
const chargeCardSelect = document.getElementById("chargeCardSelect");
const createCardBtn = createCardForm.querySelector('button[type="submit"]');
const loadingBannerEl = document.getElementById("loadingBanner");
const loadingMessageEl = document.getElementById("loadingMessage");
const errorBannerEl = document.getElementById("errorBanner");
const errorMessageEl = document.getElementById("errorMessage");
const dismissErrorBtn = document.getElementById("dismissErrorBtn");

// ============================================================
// HELPERS
// ============================================================
function formatCurrency(amount) {
  return `$${Number(amount).toFixed(2)}`;
}

function generateLast4() {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

function generateUniqueId(prefix) {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return `${prefix}_${window.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

let activeRequests = 0;

function showError(message) {
  if (!errorBannerEl || !errorMessageEl) return;
  errorMessageEl.textContent = message || "Something went wrong. Please try again.";
  errorBannerEl.hidden = false;
}

function clearError() {
  if (!errorBannerEl || !errorMessageEl) return;
  errorMessageEl.textContent = "";
  errorBannerEl.hidden = true;
}

function setLoading(isBusy, message = "Working on it...") {
  activeRequests = Math.max(0, activeRequests + (isBusy ? 1 : -1));
  const busy = activeRequests > 0;

  if (loadingBannerEl && loadingMessageEl) {
    loadingMessageEl.textContent = busy ? message : "";
    loadingBannerEl.hidden = !busy;
  }

  if (createCardBtn) {
    createCardBtn.disabled = busy;
  }
  if (simulateChargeBtn) {
    simulateChargeBtn.disabled = busy;
  }

  const cardActionButtons = virtualCardsListEl.querySelectorAll("button");
  cardActionButtons.forEach((btn) => {
    btn.disabled = busy;
  });
}

function formatErrorMessage(err, fallback) {
  if (!err) return fallback;
  if (err.message === "Failed to fetch") {
    return `${fallback} Could not reach the backend server at ${API_BASE_URL}.`;
  }
  return `${fallback} (${err.message})`;
}

// ============================================================
// BACKEND DATA NORMALIZERS & LOADER
// ============================================================
function normalizeCard(raw = {}) {
  const rawStatus = String(raw.status || "active").toLowerCase();
  let status = "Active";
  if (rawStatus === "frozen" || rawStatus === "paused" || rawStatus === "inactive") {
    status = "Frozen";
  } else if (rawStatus === "closed" || rawStatus === "canceled" || rawStatus === "cancelled") {
    status = "Closed";
  }

  const amountValue =
    raw.monthly_amount ??
    raw.monthlyAmount ??
    raw.estimated_monthly_amount ??
    raw.amount ??
    (raw.monthly_amount_cents != null ? Number(raw.monthly_amount_cents) / 100 : 0);

  return {
    id: String(raw.id ?? raw.card_id ?? raw.provider_card_id ?? ""),
    name: raw.subscription_name || raw.name || raw.label || raw.memo || "Unnamed Card",
    monthlyAmount: Number(amountValue) || 0,
    last4: String(raw.last4 ?? raw.last_4 ?? "0000"),
    status,
    phone: raw.phone || "",
    clientRef: raw.client_ref || "",
  };
}

function normalizeEvent(raw = {}) {
  const rawOutcome = String(
    raw.outcome || raw.status || raw.event_type || raw.type || ""
  ).toLowerCase();
  const isDeclined =
    raw.approved === false ||
    rawOutcome.includes("declin") ||
    rawOutcome.includes("block") ||
    rawOutcome.includes("fail") ||
    rawOutcome.includes("frozen");

  const outcome = isDeclined ? "Declined" : "Approved";

  const rawTime = raw.timestamp || raw.created_at || raw.event_time;
  let timestamp = "Just now";
  if (rawTime) {
    const parsedDate = new Date(rawTime);
    timestamp = Number.isNaN(parsedDate.getTime())
      ? String(rawTime)
      : parsedDate.toLocaleString([], {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
  }

  const amountNum =
    raw.amount != null
      ? Number(raw.amount)
      : raw.amount_cents != null
        ? Number(raw.amount_cents) / 100
        : null;
  const amountText =
    amountNum !== null && !Number.isNaN(amountNum)
      ? ` ${formatCurrency(amountNum)}`
      : "";

  const label = raw.subscription_name || raw.merchant_name || raw.card_name || "Card";
  const fallbackMessage = isDeclined
    ? `${label} charge${amountText} declined`
    : `${label} charged${amountText}`;

  return {
    id: String(raw.id ?? raw.event_id ?? `ev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
    message: raw.message || raw.description || raw.summary || fallbackMessage,
    timestamp,
    outcome,
  };
}

async function loadBackendState() {
  const state = await apiRequest("/api/state");

  const rawCards = Array.isArray(state?.cards) ? state.cards : [];
  const rawEvents = Array.isArray(state?.events)
    ? state.events
    : Array.isArray(state?.webhook_events)
      ? state.webhook_events
      : [];

  virtualCards = rawCards.map(normalizeCard);
  activityFeed = rawEvents.map(normalizeEvent);
}

// ============================================================
// RENDER FUNCTIONS
// ============================================================
function renderStats() {
  const activeCards = virtualCards.filter((card) => card.status === "Active");
  const frozenCards = virtualCards.filter((card) => card.status === "Frozen");
  const totalMonthly = virtualCards
    .filter((card) => card.status !== "Closed")
    .reduce((sum, card) => sum + (Number(card.monthlyAmount) || 0), 0);

  activeCountEl.textContent = activeCards.length;
  frozenCountEl.textContent = frozenCards.length;
  monthlyTotalEl.textContent = formatCurrency(totalMonthly);
  totalCardsBadgeEl.textContent = `${virtualCards.length} virtual card${virtualCards.length === 1 ? "" : "s"}`;
  if (modeBadge) {
    modeBadge.textContent = "Mock Data Mode";
    modeBadge.hidden = !USE_MOCK;
  }
}

function renderVirtualCards() {
  virtualCardsListEl.innerHTML = "";

  virtualCards.forEach((card) => {
    const isFrozen = card.status === "Frozen";
    const isClosed = card.status === "Closed";
    const item = document.createElement("div");
    item.className = `virtual-card-item ${isFrozen || isClosed ? "frozen" : ""}`;

    item.innerHTML = `
      <div class="card-info">
        <div class="card-title-row">
          <span class="card-name">${card.name}</span>
          <span class="status-badge ${isFrozen || isClosed ? "status-frozen" : "status-active"}">
            ${card.status}
          </span>
        </div>
        <p class="card-meta">Virtual card ending in •••• ${card.last4}</p>
      </div>
      <div class="card-actions">
        <span class="card-amount">${formatCurrency(card.monthlyAmount)}/mo</span>
        ${
          isClosed
            ? ""
            : `
              <button
                type="button"
                class="btn ${isFrozen ? "btn-unfreeze" : "btn-freeze"}"
                data-action="toggle"
                data-id="${card.id}"
              >
                ${isFrozen ? CARD_ACTION_LABELS.unfreeze : CARD_ACTION_LABELS.freeze}
              </button>
              <button
                type="button"
                class="btn btn-secondary"
                data-action="close"
                data-id="${card.id}"
              >
                ${CARD_ACTION_LABELS.close}
              </button>
            `
        }
      </div>
    `;

    const toggleBtn = item.querySelector('[data-action="toggle"]');
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => toggleCardStatus(card.id));
    }

    const closeBtn = item.querySelector('[data-action="close"]');
    if (closeBtn) {
      closeBtn.addEventListener("click", () => closeCard(card.id));
    }

    virtualCardsListEl.appendChild(item);
  });
}

function renderActivityFeed() {
  activityFeedEl.innerHTML = "";

  activityFeed.forEach((entry) => {
    const isDeclined = entry.outcome === "Declined";
    const li = document.createElement("li");
    li.className = `activity-item ${isDeclined ? "declined" : ""}`;

    li.innerHTML = `
      <div>
        <p class="activity-text">${entry.message}</p>
        <p class="activity-time">${entry.timestamp}</p>
      </div>
      <span class="activity-tag ${isDeclined ? "tag-declined" : "tag-approved"}">
        ${entry.outcome}
      </span>
    `;

    activityFeedEl.appendChild(li);
  });
}
function renderChargeCardOptions() {
  const previouslySelected = chargeCardSelect.value;
  chargeCardSelect.innerHTML = "";

  virtualCards.forEach((card) => {
    const option = document.createElement("option");
    option.value = card.id;
    option.textContent = `${card.name} (${card.status})`;
    chargeCardSelect.appendChild(option);
  });

  const stillExists = virtualCards.some((card) => card.id === previouslySelected);
  if (stillExists) {
    chargeCardSelect.value = previouslySelected;
  }
}

function renderAll() {
  renderStats();
  renderVirtualCards();
  renderChargeCardOptions();
  renderActivityFeed();
}

// ============================================================
// ACTIONS (MOCK vs. FUTURE API)
// ============================================================
async function toggleCardStatus(cardId) {
  const card = virtualCards.find((c) => c.id === cardId);
  if (!card || card.status === "Closed") return;

  const action = card.status === "Active" ? "freeze" : "unfreeze";

  if (!USE_MOCK) {
    clearError();
    setLoading(true, `${action === "freeze" ? "Freezing" : "Unfreezing"} ${card.name}...`);
    try {
      await apiRequest(`/api/cards/${encodeURIComponent(cardId)}/${action}`, {
        method: "POST",
      });
      await loadBackendState();
      renderAll();
    } catch (err) {
      console.error(`Failed to ${action} virtual card:`, err);
      showError(formatErrorMessage(err, `Failed to ${action} ${card.name}.`));
    } finally {
      setLoading(false);
    }
    return;
  }

  card.status = card.status === "Active" ? "Frozen" : "Active";
  renderAll();
}

async function closeCard(cardId) {
  const card = virtualCards.find((c) => c.id === cardId);
  if (!card || card.status === "Closed") return;

  const confirmed = window.confirm(`Close virtual card for ${card.name}? This cannot be undone.`);
  if (!confirmed) return;

  if (!USE_MOCK) {
    clearError();
    setLoading(true, `Closing ${card.name}...`);
    try {
      await apiRequest(`/api/cards/${encodeURIComponent(cardId)}/close`, {
        method: "POST",
      });
      await loadBackendState();
      renderAll();
    } catch (err) {
      console.error("Failed to close virtual card:", err);
      showError(formatErrorMessage(err, `Failed to close ${card.name}.`));
    } finally {
      setLoading(false);
    }
    return;
  }

  card.status = "Closed";
  renderAll();
}

async function handleCreateVirtualCard(event) {
  event.preventDefault();

  const name = subNameInput.value.trim();
  const amount = parseFloat(subAmountInput.value);
  const phone = subPhoneInput ? subPhoneInput.value.trim() : "";

  if (!name || isNaN(amount) || amount <= 0) {
    showError("Please enter a subscription name and an amount greater than $0.00.");
    return;
  }

  clearError();

  if (!USE_MOCK) {
    const payload = {
      subscription_name: name,
      client_ref: generateUniqueId("sub"),
      idempotency_key: generateUniqueId("idem"),
    };

    if (phone) {
      payload.phone = phone;
    }

    setLoading(true, `Creating virtual card for ${name}...`);
    try {
      await apiRequest("/api/cards", {
        method: "POST",
        body: payload,
      });
      await loadBackendState();
      createCardForm.reset();
      renderAll();
    } catch (err) {
      console.error("Failed to create virtual card:", err);
      showError(formatErrorMessage(err, "Failed to create virtual card."));
    } finally {
      setLoading(false);
    }
    return;
  }

  const newCard = {
    id: `vc_${Date.now()}`,
    name,
    monthlyAmount: amount,
    last4: generateLast4(),
    status: "Active",
    phone,
  };

  virtualCards.unshift(newCard);
  createCardForm.reset();
  renderAll();
}

async function handleSimulateTestCharge() {
  if (virtualCards.length === 0) return;

  const selectedCard =
    virtualCards.find((card) => card.id === chargeCardSelect.value) || virtualCards[0];
  if (!selectedCard) return;

  clearError();

  if (!USE_MOCK) {
    const chargeAmount =
      Number(selectedCard.monthlyAmount) > 0
        ? Number(selectedCard.monthlyAmount)
        : 10;

    setLoading(true, `Simulating test charge on ${selectedCard.name}...`);
    try {
      await apiRequest(
        `/api/sandbox/cards/${encodeURIComponent(selectedCard.id)}/transactions`,
        {
          method: "POST",
          body: {
            amount: chargeAmount,
            merchant_name: selectedCard.name,
          },
        }
      );
      await loadBackendState();
      renderAll();
    } catch (err) {
      console.error("Failed to simulate test charge:", err);
      showError(formatErrorMessage(err, "Failed to simulate test charge."));
    } finally {
      setLoading(false);
    }
    return;
  }

  const isFrozen = selectedCard.status === "Frozen";
  const isClosed = selectedCard.status === "Closed";
  const isBlocked = isFrozen || isClosed;
  const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  let message = `${selectedCard.name} charged ${formatCurrency(selectedCard.monthlyAmount)}`;
  if (isClosed) {
    message = `${selectedCard.name} charge of ${formatCurrency(selectedCard.monthlyAmount)} blocked (virtual card closed)`;
  } else if (isFrozen) {
    message = `${selectedCard.name} charge of ${formatCurrency(selectedCard.monthlyAmount)} blocked (virtual card frozen)`;
  }

  const newTransaction = {
    id: `tx_${Date.now()}`,
    message,
    timestamp: `Just now (${now})`,
    outcome: isBlocked ? "Declined" : "Approved",
  };

  activityFeed.unshift(newTransaction);
  renderActivityFeed();
}

// ============================================================
// INIT
// ============================================================
createCardForm.addEventListener("submit", handleCreateVirtualCard);
simulateChargeBtn.addEventListener("click", handleSimulateTestCharge);

if (dismissErrorBtn) {
  dismissErrorBtn.addEventListener("click", clearError);
}

async function initApp() {
  if (modeBadge) {
    modeBadge.hidden = !USE_MOCK;
  }

  if (!USE_MOCK) {
    virtualCards = [];
    activityFeed = [];
    clearError();
    setLoading(true, "Loading virtual cards and activity...");
    try {
      await loadBackendState();
    } catch (err) {
      console.error("Failed to load backend state:", err);
      showError(formatErrorMessage(err, "Failed to load data from backend."));
    } finally {
      setLoading(false);
    }
  }
  renderAll();
}

initApp();