// ============================================================
// CONFIGURATION
// Flip USE_MOCK to false when connecting the real backend API.
// ============================================================
const USE_MOCK = true;

// Easy-to-rename virtual card action labels
const CARD_ACTION_LABELS = {
  freeze: "Freeze Virtual Card",
  unfreeze: "Unfreeze Virtual Card",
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
const simulateChargeBtn = document.getElementById("simulateChargeBtn");
const chargeCardSelect = document.getElementById("chargeCardSelect");


// ============================================================
// HELPERS
// ============================================================
function formatCurrency(amount) {
  return `$${Number(amount).toFixed(2)}`;
}

function generateLast4() {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

// ============================================================
// RENDER FUNCTIONS
// ============================================================
function renderSummary() {
  const activeCards = virtualCards.filter((card) => card.status === "Active");
  const frozenCards = virtualCards.filter((card) => card.status === "Frozen");
  const totalMonthly = virtualCards.reduce((sum, card) => sum + card.monthlyAmount, 0);

  activeCountEl.textContent = activeCards.length;
  frozenCountEl.textContent = frozenCards.length;
  monthlyTotalEl.textContent = formatCurrency(totalMonthly);
  totalCardsBadgeEl.textContent = `${virtualCards.length} virtual card${virtualCards.length === 1 ? "" : "s"}`;
  modeBadge.textContent = USE_MOCK ? "Mock Data Mode" : "Live API Mode";
}

function renderVirtualCards() {
  virtualCardsListEl.innerHTML = "";

  virtualCards.forEach((card) => {
    const isFrozen = card.status === "Frozen";
    const item = document.createElement("div");
    item.className = `virtual-card-item ${isFrozen ? "frozen" : ""}`;

    item.innerHTML = `
      <div class="card-info">
        <div class="card-title-row">
          <span class="card-name">${card.name}</span>
          <span class="status-badge ${isFrozen ? "status-frozen" : "status-active"}">
            ${card.status}
          </span>
        </div>
        <p class="card-meta">Virtual card ending in •••• ${card.last4}</p>
      </div>
      <div class="card-actions">
        <span class="card-amount">${formatCurrency(card.monthlyAmount)}/mo</span>
        <button
          type="button"
          class="btn ${isFrozen ? "btn-unfreeze" : "btn-freeze"}"
          data-id="${card.id}"
        >
          ${isFrozen ? CARD_ACTION_LABELS.unfreeze : CARD_ACTION_LABELS.freeze}
        </button>
      </div>
    `;

    const toggleBtn = item.querySelector("button");
    toggleBtn.addEventListener("click", () => toggleCardStatus(card.id));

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
  renderSummary();
  renderVirtualCards();
  renderChargeCardOptions();
  renderActivityFeed();
}

// ============================================================
// ACTIONS (MOCK vs. FUTURE API)
// ============================================================
function toggleCardStatus(cardId) {
  if (!USE_MOCK) {
    console.warn("Backend API mode enabled: plug in your PATCH virtual card endpoint here.");
    return;
  }

  const card = virtualCards.find((c) => c.id === cardId);
  if (!card) return;

  card.status = card.status === "Active" ? "Frozen" : "Active";
  renderAll();
}

function handleCreateVirtualCard(event) {
  event.preventDefault();

  const name = subNameInput.value.trim();
  const amount = parseFloat(subAmountInput.value);

  if (!name || isNaN(amount) || amount <= 0) return;

  if (!USE_MOCK) {
    console.warn("Backend API mode enabled: plug in your POST virtual card endpoint here.");
    return;
  }

  const newCard = {
    id: `vc_${Date.now()}`,
    name,
    monthlyAmount: amount,
    last4: generateLast4(),
    status: "Active",
  };

  virtualCards.unshift(newCard);
  createCardForm.reset();
  renderAll();
}

function handleSimulateTestCharge() {
  if (virtualCards.length === 0) return;

  if (!USE_MOCK) {
    console.warn("Backend API mode enabled: plug in your webhook/test-charge endpoint here.");
    return;
  }

  const selectedCard =
    virtualCards.find((card) => card.id === chargeCardSelect.value) || virtualCards[0];
  const isFrozen = selectedCard.status === "Frozen";
  const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const newTransaction = {
    id: `tx_${Date.now()}`,
    message: isFrozen
      ? `${selectedCard.name} charge of ${formatCurrency(selectedCard.monthlyAmount)} blocked (virtual card frozen)`
      : `${selectedCard.name} charged ${formatCurrency(selectedCard.monthlyAmount)}`,
    timestamp: `Just now (${now})`,
    outcome: isFrozen ? "Declined" : "Approved",
  };

  activityFeed.unshift(newTransaction);
  renderActivityFeed();
}

// ============================================================
// INIT
// ============================================================
createCardForm.addEventListener("submit", handleCreateVirtualCard);
simulateChargeBtn.addEventListener("click", handleSimulateTestCharge);

renderAll();
