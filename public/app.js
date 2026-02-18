const socket = io();
const qs = new URLSearchParams(window.location.search);
const roomFromQuery = String(qs.get("room") || "").toUpperCase();

const state = {
  role: sessionStorage.getItem("role") || (roomFromQuery ? "PLAYER" : ""),
  roomId: (roomFromQuery || sessionStorage.getItem("roomId") || "").toUpperCase(),
  playerId: sessionStorage.getItem("playerId") || "",
  playerName: sessionStorage.getItem("playerName") || "",
  roomState: null,
  selectedTransferTo: "",
  selectedApplyPlayers: [],
  spinTimers: {
    FORTUNE: null,
    CHANCE: null
  }
};

const els = {
  roleSection: document.getElementById("roleSection"),
  pickBankBtn: document.getElementById("pickBankBtn"),
  pickPlayerBtn: document.getElementById("pickPlayerBtn"),
  clearStateBtn: document.getElementById("clearStateBtn"),

  bankConnectSection: document.getElementById("bankConnectSection"),
  bankShareSection: document.getElementById("bankShareSection"),
  createRoomBtn: document.getElementById("createRoomBtn"),
  bankRoomCode: document.getElementById("bankRoomCode"),
  qrContainer: document.getElementById("qrContainer"),
  joinLink: document.getElementById("joinLink"),
  qrImage: document.getElementById("qrImage"),

  playerConnectSection: document.getElementById("playerConnectSection"),
  playerNameInput: document.getElementById("playerNameInput"),
  roomInput: document.getElementById("roomInput"),
  joinRoomBtn: document.getElementById("joinRoomBtn"),

  bankLobbySection: document.getElementById("bankLobbySection"),
  lobbyInfo: document.getElementById("lobbyInfo"),
  lobbyPlayers: document.getElementById("lobbyPlayers"),
  startGameBtn: document.getElementById("startGameBtn"),
  resetBtn: document.getElementById("resetBtn"),

  bankDashboardSection: document.getElementById("bankDashboardSection"),
  playerCards: document.getElementById("playerCards"),
  rewardTarget: document.getElementById("rewardTarget"),
  rewardAmount: document.getElementById("rewardAmount"),
  rewardOneBtn: document.getElementById("rewardOneBtn"),
  openFortuneConfigBtn: document.getElementById("openFortuneConfigBtn"),
  openChanceConfigBtn: document.getElementById("openChanceConfigBtn"),
  drawResultLabel: document.getElementById("drawResultLabel"),
  applyDrawPlayers: document.getElementById("applyDrawPlayers"),
  applyDrawBtn: document.getElementById("applyDrawBtn"),
  fortuneConfig: document.getElementById("fortuneConfig"),
  saveFortuneBtn: document.getElementById("saveFortuneBtn"),
  closeFortuneConfigBtn: document.getElementById("closeFortuneConfigBtn"),
  fortuneConfigModal: document.getElementById("fortuneConfigModal"),
  chanceConfig: document.getElementById("chanceConfig"),
  saveChanceBtn: document.getElementById("saveChanceBtn"),
  closeChanceConfigBtn: document.getElementById("closeChanceConfigBtn"),
  chanceConfigModal: document.getElementById("chanceConfigModal"),

  playerWaitingSection: document.getElementById("playerWaitingSection"),
  playerDashboardSection: document.getElementById("playerDashboardSection"),
  myBalance: document.getElementById("myBalance"),
  playerTransferCards: document.getElementById("playerTransferCards"),
  transferModal: document.getElementById("transferModal"),
  closeTransferModalBtn: document.getElementById("closeTransferModalBtn"),
  transferTargetLabel: document.getElementById("transferTargetLabel"),
  transferAmount: document.getElementById("transferAmount"),
  transferBtn: document.getElementById("transferBtn"),
  fortuneWheelText: document.getElementById("fortuneWheelText"),
  fortuneWheel: document.getElementById("fortuneWheel"),
  fortuneRemaining: document.getElementById("fortuneRemaining"),
  drawFortuneBtn: document.getElementById("drawFortuneBtn"),
  chanceWheelText: document.getElementById("chanceWheelText"),
  chanceWheel: document.getElementById("chanceWheel"),
  chanceRemaining: document.getElementById("chanceRemaining"),
  drawChanceBtn: document.getElementById("drawChanceBtn"),

  notifStack: document.getElementById("notifStack")
};

els.roomInput.value = state.roomId;
els.playerNameInput.value = state.role === "PLAYER" ? state.playerName : "";

function notify(type, message) {
  const div = document.createElement("div");
  div.className = `notif ${String(type || "info").toLowerCase()}`;
  div.textContent = message;
  els.notifStack.appendChild(div);
  setTimeout(() => div.remove(), 3500);
}

function formatMoney(value) {
  const n = Number(value) || 0;
  return n.toLocaleString("en-US");
}

function persistSession() {
  sessionStorage.setItem("role", state.role);
  sessionStorage.setItem("roomId", state.roomId);
  sessionStorage.setItem("playerId", state.playerId);
  sessionStorage.setItem("playerName", state.playerName);
  if (state.roomId) {
    localStorage.setItem(`cachedRoomState:${state.roomId}`, JSON.stringify(state.roomState || {}));
  }
}

function clearLocalState() {
  const roomKey = state.roomId ? `cachedRoomState:${state.roomId}` : null;
  sessionStorage.removeItem("role");
  sessionStorage.removeItem("roomId");
  sessionStorage.removeItem("playerId");
  sessionStorage.removeItem("playerName");
  if (roomKey) localStorage.removeItem(roomKey);
  Object.keys(localStorage).forEach((k) => {
    if (k.startsWith("cachedRoomState:")) localStorage.removeItem(k);
  });
}

function resetInMemoryState() {
  state.role = "";
  state.roomId = "";
  state.playerId = "";
  state.playerName = "Ngân hàng";
  state.roomState = null;
  state.selectedTransferTo = "";
  state.selectedApplyPlayers = [];
  els.playerNameInput.value = "";
  els.roomInput.value = "";
  if (els.transferAmount) els.transferAmount.value = "";
  if (els.transferModal) els.transferModal.classList.add("hidden");
  if (els.fortuneConfigModal) els.fortuneConfigModal.classList.add("hidden");
  if (els.chanceConfigModal) els.chanceConfigModal.classList.add("hidden");
  els.qrContainer.classList.add("hidden");
}

function loadCachedStateIfAny() {
  try {
    if (!state.roomId) return;
    const raw = localStorage.getItem(`cachedRoomState:${state.roomId}`);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      state.roomState = parsed;
    }
  } catch (error) {
    console.error("Không thể đọc cache", error);
  }
}

function getSelf() {
  if (!state.roomState || !state.playerId) return null;
  return state.roomState.players?.[state.playerId] || null;
}

function isBank() {
  return Boolean(getSelf()?.isBank);
}

function formatStatus(status) {
  return status === "JUST_RELEASED" ? "Mới ra tù" : "Bình thường";
}

function parseConfigText(text) {
  return String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, idx) => {
      const [labelRaw, amountRaw] = line.split("|");
      const label = String(labelRaw || "").trim();
      const amount = Number(String(amountRaw || "0").trim());
      return {
        id: `cfg_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        label,
        amount: Number.isFinite(amount) ? amount : 0
      };
    })
    .filter((item) => item.label);
}

function configTextFromList(list) {
  return (list || []).map((item) => `${item.label}|${item.amount}`).join("\n");
}

function startSpin(deckType) {
  const roomState = state.roomState;
  const config = roomState?.deckMeta?.[deckType]?.config || [];
  const labels = config.map((c) => c.label);
  if (!labels.length) return;

  const target = deckType === "FORTUNE" ? els.fortuneWheelText : els.chanceWheelText;
  const wheel = deckType === "FORTUNE" ? els.fortuneWheel : els.chanceWheel;
  const current = Number(wheel.dataset.rotation || 0);
  const next = current + 1200 + Math.floor(Math.random() * 360);
  wheel.style.transition = "transform 4s cubic-bezier(0.16, 1, 0.3, 1)";
  wheel.style.transform = `rotate(${next}deg)`;
  wheel.dataset.rotation = String(next);
  let i = 0;
  clearInterval(state.spinTimers[deckType]);
  state.spinTimers[deckType] = setInterval(() => {
    target.textContent = `Đang quay: ${labels[i % labels.length]}`;
    i += 1;
  }, 120);
}

function stopSpin(deckType, finalText) {
  clearInterval(state.spinTimers[deckType]);
  state.spinTimers[deckType] = null;
  const target = deckType === "FORTUNE" ? els.fortuneWheelText : els.chanceWheelText;
  target.textContent = finalText;
}

function updateVisibility() {
  const rolePicked = state.role === "BANK" || state.role === "PLAYER";
  const joined = Boolean(state.roomId && state.playerId && getSelf());
  const bank = joined && isBank();
  const started = Boolean(state.roomState?.started);

  els.roleSection.classList.toggle("hidden", rolePicked);
  els.bankConnectSection.classList.toggle("hidden", !(rolePicked && state.role === "BANK" && !joined));
  els.bankShareSection.classList.toggle("hidden", !(rolePicked && state.role === "BANK" && joined));
  els.playerConnectSection.classList.toggle("hidden", !(rolePicked && state.role === "PLAYER" && !joined));

  els.bankLobbySection.classList.toggle("hidden", !(bank && !started));
  els.bankDashboardSection.classList.toggle("hidden", !(bank && started));

  els.playerWaitingSection.classList.toggle("hidden", !(!bank && joined && !started));
  els.playerDashboardSection.classList.toggle("hidden", !(!bank && joined && started));
}

function renderLobbyPlayers(players) {
  const rows = Object.values(players || {})
    .filter((p) => !p.isBank)
    .map((p) => `<li>${p.name}</li>`)
    .join("");
  els.lobbyPlayers.innerHTML = rows || "<li>Chưa có người chơi nào vào phòng.</li>";
}

function renderBankPlayerCards(players) {
  const cards = Object.values(players || {})
    .filter((p) => !p.isBank)
    .map((p) => {
      const statusLabel = formatStatus(p.status);
      return `<div class="player-card">
        <strong>${p.name}</strong>
        <p>Số tiền: ${formatMoney(p.balance)}</p>
        <p>Trạng thái: ${statusLabel}</p>
        <div class="actions">
          <button data-status="JUST_RELEASED" data-player="${p.id}">Đánh dấu mới ra tù</button>
          <button data-status="NORMAL" data-player="${p.id}">Đặt bình thường</button>
        </div>
      </div>`;
    })
    .join("");

  els.playerCards.innerHTML = cards || "<p>Chưa có người chơi.</p>";
  els.playerCards.querySelectorAll("button[data-status]").forEach((btn) => {
    btn.addEventListener("click", () => {
      socket.emit("set_player_status", {
        roomId: state.roomId,
        playerId: state.playerId,
        targetId: btn.getAttribute("data-player"),
        status: btn.getAttribute("data-status")
      });
    });
  });
}

function renderRewardTargets(players) {
  const options = Object.values(players || {})
    .filter((p) => !p.isBank)
    .map((p) => `<option value="${p.id}">${p.name}</option>`)
    .join("");
  els.rewardTarget.innerHTML = `<option value="ALL">Tất cả người chơi</option>${options}`;
}

function renderTransferCards(players) {
  const list = Object.values(players || {}).filter((p) => p.id !== state.playerId);
  if (!list.length) {
    els.playerTransferCards.innerHTML = "<p>Chưa có người chơi khác để chuyển tiền.</p>";
    return;
  }

  if (state.selectedTransferTo && !players[state.selectedTransferTo]) {
    state.selectedTransferTo = "";
  }

  els.playerTransferCards.innerHTML = list
    .map((p) => {
      const active = state.selectedTransferTo === p.id ? " selected" : "";
      return `<button class="player-card pick-card${active}" data-transfer-to="${p.id}">
        <strong>${p.isBank ? "Ngân hàng" : p.name}</strong>
        <p>${p.isBank ? "Vai trò: Quản trò" : `Số dư: ${formatMoney(p.balance)}`}</p>
      </button>`;
    })
    .join("");

  els.playerTransferCards.querySelectorAll("[data-transfer-to]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedTransferTo = btn.getAttribute("data-transfer-to") || "";
      const target = players[state.selectedTransferTo];
      els.transferTargetLabel.textContent = target
        ? `Người nhận: ${target.name}`
        : "Chọn người nhận";
      els.transferModal.classList.toggle("hidden", !state.selectedTransferTo);
    });
  });
}

function renderApplyDraw(players, currentDraw) {
  if (!currentDraw || !currentDraw.card) {
    els.drawResultLabel.textContent = "Chưa có kết quả quay.";
    els.applyDrawPlayers.innerHTML = "";
    return;
  }

  const deckLabel = currentDraw.deckType === "FORTUNE" ? "Khí vận" : "Cơ hội";
  const card = currentDraw.card;
  els.drawResultLabel.textContent = `Kết quả ${deckLabel}: ${card.label} (${card.amount >= 0 ? "+" : ""}${formatMoney(card.amount)})`;

  const list = Object.values(players || {}).filter((p) => !p.isBank);
  state.selectedApplyPlayers = state.selectedApplyPlayers.filter((id) => list.some((p) => p.id === id));
  els.applyDrawPlayers.innerHTML = list
    .map((p) => {
      const active = state.selectedApplyPlayers.includes(p.id) ? " selected" : "";
      return `<button class="player-card pick-card${active}" data-apply-to="${p.id}">
        <strong>${p.name}</strong>
        <p>Số dư: ${formatMoney(p.balance)}</p>
      </button>`;
    })
    .join("");

  els.applyDrawPlayers.querySelectorAll("[data-apply-to]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-apply-to");
      if (!id) return;
      if (state.selectedApplyPlayers.includes(id)) {
        state.selectedApplyPlayers = state.selectedApplyPlayers.filter((x) => x !== id);
      } else {
        state.selectedApplyPlayers.push(id);
      }
      render();
    });
  });
}

function renderDeckMeta(deckMeta) {
  const fortuneList = deckMeta?.FORTUNE?.config || [];
  const chanceList = deckMeta?.CHANCE?.config || [];

  if (document.activeElement !== els.fortuneConfig) {
    els.fortuneConfig.value = configTextFromList(fortuneList);
  }
  if (document.activeElement !== els.chanceConfig) {
    els.chanceConfig.value = configTextFromList(chanceList);
  }

  const fortuneRemain = deckMeta?.FORTUNE?.remainingCount ?? 0;
  const chanceRemain = deckMeta?.CHANCE?.remainingCount ?? 0;
  els.fortuneRemaining.textContent = `Còn lại: ${fortuneRemain} thẻ (hết sẽ tự làm mới).`;
  els.chanceRemaining.textContent = `Còn lại: ${chanceRemain} thẻ (hết sẽ tự làm mới).`;
  els.fortuneOptions.innerHTML = fortuneList
    .map((item) => `<li>${item.label} (${item.amount >= 0 ? "+" : ""}${formatMoney(item.amount)})</li>`)
    .join("");
  els.chanceOptions.innerHTML = chanceList
    .map((item) => `<li>${item.label} (${item.amount >= 0 ? "+" : ""}${formatMoney(item.amount)})</li>`)
    .join("");
}

function renderPlayerDashboard(self) {
  els.myBalance.textContent = formatMoney(self?.balance || 0);
}

function render() {
  const roomState = state.roomState || {};
  const players = roomState.players || {};
  const self = getSelf();

  if (state.role === "BANK" && state.roomId) {
    els.bankRoomCode.textContent = `Mã phòng: ${state.roomId}`;
    els.lobbyInfo.textContent = `Ngân hàng: ${self?.name || state.playerName || "-"}`;
  }

  if (self) {
    renderLobbyPlayers(players);
    renderBankPlayerCards(players);
    renderRewardTargets(players);
    renderDeckMeta(roomState.deckMeta || {});
    renderPlayerDashboard(self);
    renderTransferCards(players);
    renderApplyDraw(players, roomState.currentDraw || null);
  }

  updateVisibility();
  persistSession();
}

els.pickBankBtn.addEventListener("click", () => {
  state.role = "BANK";
  sessionStorage.removeItem("playerId");
  state.playerId = "";
  render();
});

els.pickPlayerBtn.addEventListener("click", () => {
  state.role = "PLAYER";
  sessionStorage.removeItem("playerId");
  state.playerId = "";
  render();
});

els.clearStateBtn.addEventListener("click", () => {
  const shouldClear = window.confirm("Xóa sạch trạng thái game trên thiết bị này? Nếu bạn là Ngân hàng, phòng hiện tại cũng sẽ bị xóa.");
  if (!shouldClear) return;

  const payload = { roomId: state.roomId, playerId: state.playerId };
  const hasSession = Boolean(state.roomId && state.playerId);

  if (!hasSession) {
    clearLocalState();
    resetInMemoryState();
    render();
    notify("success", "Đã xóa trạng thái cục bộ.");
    return;
  }

  socket.emit("clear_game_state", payload, (resp) => {
    clearLocalState();
    resetInMemoryState();
    render();
    if (resp?.ok) {
      notify("success", "Đã clear sạch trạng thái game.");
    } else {
      notify("info", resp?.message || "Đã xóa trạng thái cục bộ.");
    }
  });
});

els.createRoomBtn.addEventListener("click", () => {
  state.playerName = "Ngân hàng";
  socket.emit("create_room", { name: "Ngân hàng" });
});

els.joinRoomBtn.addEventListener("click", () => {
  const name = (els.playerNameInput.value || "").trim();
  const roomId = (els.roomInput.value || "").trim().toUpperCase();
  if (!name || !roomId) {
    notify("error", "Vui lòng nhập tên người chơi và mã phòng.");
    return;
  }
  state.playerName = name;
  state.roomId = roomId;
  socket.emit("join_room", { roomId, name });
});

els.startGameBtn.addEventListener("click", () => {
  socket.emit("start_game", { roomId: state.roomId, playerId: state.playerId });
});

els.resetBtn.addEventListener("click", () => {
  socket.emit("reset_game", { roomId: state.roomId, playerId: state.playerId });
});

els.rewardOneBtn.addEventListener("click", () => {
  socket.emit("reward_player", {
    roomId: state.roomId,
    playerId: state.playerId,
    to: els.rewardTarget.value,
    amount: Number(els.rewardAmount.value)
  });
});

els.openFortuneConfigBtn.addEventListener("click", () => {
  els.fortuneConfigModal.classList.remove("hidden");
});

els.closeFortuneConfigBtn.addEventListener("click", () => {
  els.fortuneConfigModal.classList.add("hidden");
});

els.openChanceConfigBtn.addEventListener("click", () => {
  els.chanceConfigModal.classList.remove("hidden");
});

els.closeChanceConfigBtn.addEventListener("click", () => {
  els.chanceConfigModal.classList.add("hidden");
});

els.saveFortuneBtn.addEventListener("click", () => {
  const entries = parseConfigText(els.fortuneConfig.value);
  if (!entries.length) return notify("error", "Danh sách Khí vận không hợp lệ.");
  socket.emit("update_deck_config", {
    roomId: state.roomId,
    playerId: state.playerId,
    deckType: "FORTUNE",
    entries
  });
  els.fortuneConfigModal.classList.add("hidden");
});

els.saveChanceBtn.addEventListener("click", () => {
  const entries = parseConfigText(els.chanceConfig.value);
  if (!entries.length) return notify("error", "Danh sách Cơ hội không hợp lệ.");
  socket.emit("update_deck_config", {
    roomId: state.roomId,
    playerId: state.playerId,
    deckType: "CHANCE",
    entries
  });
  els.chanceConfigModal.classList.add("hidden");
});

els.transferBtn.addEventListener("click", () => {
  if (!state.selectedTransferTo) {
    notify("error", "Vui lòng chọn người nhận.");
    return;
  }
  const amount = Number(els.transferAmount.value);
  if (!Number.isFinite(amount) || amount <= 0) {
    notify("error", "Số tiền không hợp lệ.");
    return;
  }
  socket.emit("request_transaction", {
    roomId: state.roomId,
    playerId: state.playerId,
    type: "TRANSFER",
    amount,
    to: state.selectedTransferTo,
    note: "Chuyển tiền giữa người chơi"
  });
  els.transferAmount.value = "";
  els.transferModal.classList.add("hidden");
});

els.closeTransferModalBtn.addEventListener("click", () => {
  els.transferModal.classList.add("hidden");
});

els.drawFortuneBtn.addEventListener("click", () => {
  startSpin("FORTUNE");
  socket.emit("bank_draw_card", {
    roomId: state.roomId,
    playerId: state.playerId,
    deckType: "FORTUNE"
  });
});

els.drawChanceBtn.addEventListener("click", () => {
  startSpin("CHANCE");
  socket.emit("bank_draw_card", {
    roomId: state.roomId,
    playerId: state.playerId,
    deckType: "CHANCE"
  });
});

els.applyDrawBtn.addEventListener("click", () => {
  if (!state.selectedApplyPlayers.length) {
    notify("error", "Vui lòng chọn người chơi để áp dụng.");
    return;
  }
  socket.emit("apply_draw_to_players", {
    roomId: state.roomId,
    playerId: state.playerId,
    targetIds: state.selectedApplyPlayers
  });
  state.selectedApplyPlayers = [];
});

socket.on("room_created", ({ roomId, playerId, joinLink, qrDataUrl, qrImageUrl, state: roomState }) => {
  state.role = "BANK";
  state.roomId = roomId;
  state.playerId = playerId;
  state.roomState = roomState;

  els.bankRoomCode.textContent = `Mã phòng: ${roomId}`;
  els.joinLink.href = joinLink;
  els.joinLink.textContent = joinLink;
  els.qrImage.src = qrDataUrl || qrImageUrl || "";
  els.qrContainer.classList.remove("hidden");

  notify("success", `Đã tạo phòng ${roomId}.`);
  render();
});

socket.on("room_joined", ({ roomId, playerId, state: roomState }) => {
  state.role = "PLAYER";
  state.roomId = roomId;
  state.playerId = playerId;
  state.roomState = roomState;
  notify("success", `Đã tham gia phòng ${roomId}.`);
  render();
});

socket.on("room_state", (roomState) => {
  if (!roomState) return;
  state.roomState = roomState;
  if (!state.roomId) state.roomId = roomState.roomId;
  render();
});

socket.on("card_drawn", ({ deckType, card, remainingCount }) => {
  const prefix = deckType === "FORTUNE" ? "Khí vận" : "Cơ hội";
  const finalText = `${prefix}: ${card.label} (${card.amount >= 0 ? "+" : ""}${formatMoney(card.amount)})`;

  stopSpin(deckType, finalText);

  if (deckType === "FORTUNE") {
    els.fortuneRemaining.textContent = `Còn lại: ${remainingCount} thẻ (hết sẽ tự làm mới).`;
  } else {
    els.chanceRemaining.textContent = `Còn lại: ${remainingCount} thẻ (hết sẽ tự làm mới).`;
  }
});

socket.on("notification", ({ type, message }) => {
  notify(type || "info", message || "Đã có cập nhật mới.");
});

socket.on("action_error", ({ message }) => {
  stopSpin("FORTUNE", "Sẵn sàng quay Khí vận");
  stopSpin("CHANCE", "Sẵn sàng quay Cơ hội");
  notify("error", message || "Thao tác thất bại.");
});

socket.on("force_reset", ({ message }) => {
  clearLocalState();
  resetInMemoryState();
  render();
  notify("info", message || "Phòng đã được xóa. Vui lòng tạo/tham gia phòng mới.");
});

loadCachedStateIfAny();
render();
