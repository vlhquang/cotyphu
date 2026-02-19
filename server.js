const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const QRCode = require("qrcode");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { serveClient: true });

const PORT = process.env.PORT || 3000;
const STATE_FILE = path.join(__dirname, "game-state.json");
const STARTING_BALANCE = 0;

const PUBLIC_DIR = path.join(__dirname, "public");

app.get("/", (_req, res) => {
  res.type("text/html; charset=utf-8");
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

app.get("/app.js", (_req, res) => {
  res.type("application/javascript; charset=utf-8");
  res.sendFile(path.join(PUBLIC_DIR, "app.js"));
});

app.get("/style.css", (_req, res) => {
  res.type("text/css; charset=utf-8");
  res.sendFile(path.join(PUBLIC_DIR, "style.css"));
});

app.use(express.static(path.join(__dirname, "public")));

function publicBaseUrlFromSocket(socket) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL;
  const host = socket.handshake?.headers?.host || `localhost:${PORT}`;
  const forwardedProto = socket.handshake?.headers?.["x-forwarded-proto"];
  const proto = forwardedProto
    ? String(forwardedProto).split(",")[0].trim()
    : host.includes("localhost") || host.startsWith("127.0.0.1")
      ? "http"
      : "https";
  return `${proto}://${host}`;
}

function publicBaseUrlFromRequest(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL;
  return `${req.protocol}://${req.get("host")}`;
}

function normalizeDeckItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => ({
      id: item.id || `c_${Math.random().toString(36).slice(2, 10)}`,
      label: String(item.label || "").trim(),
      amount: Number(item.amount) || 0
    }))
    .filter((item) => item.label.length > 0);
}

function normalizeRoom(room) {
  if (!room) return;
  if (!room.players) room.players = {};
  if (!room.history) room.history = [];
  if (typeof room.started !== "boolean") room.started = false;
  if (!room.currentDraw) room.currentDraw = null;
  if (!room.pendingDraw) room.pendingDraw = null;

  Object.values(room.players).forEach((player) => {
    if (!Array.isArray(player.properties)) player.properties = [];
    if (player.status !== "JUST_RELEASED" && player.status !== "NORMAL") {
      player.status = "NORMAL";
    }
  });

  if (!room.deckConfig) room.deckConfig = {};
  if (!room.deckRemaining) room.deckRemaining = {};

  room.deckConfig.FORTUNE = normalizeDeckItems(room.deckConfig.FORTUNE || []);
  room.deckConfig.CHANCE = normalizeDeckItems(room.deckConfig.CHANCE || []);

  if (!Array.isArray(room.deckRemaining.FORTUNE)) {
    room.deckRemaining.FORTUNE = room.deckConfig.FORTUNE.map((item) => item.id);
  }
  if (!Array.isArray(room.deckRemaining.CHANCE)) {
    room.deckRemaining.CHANCE = room.deckConfig.CHANCE.map((item) => item.id);
  }
}

const rooms = loadStateFromFile();

function loadStateFromFile() {
  try {
    if (!fs.existsSync(STATE_FILE)) return {};
    const raw = fs.readFileSync(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const loaded = parsed && typeof parsed === "object" ? parsed : {};
    Object.values(loaded).forEach((room) => normalizeRoom(room));
    return loaded;
  } catch (error) {
    console.error("Failed to load saved state:", error.message);
    return {};
  }
}

function saveStateToFile() {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(rooms, null, 2), "utf8");
  } catch (error) {
    console.error("Failed to save state:", error.message);
  }
}

function makeRoomId() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let roomId = "";
  for (let i = 0; i < 6; i += 1) {
    roomId += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return roomId;
}

function createUniqueRoomId() {
  let roomId = makeRoomId();
  while (rooms[roomId]) roomId = makeRoomId();
  return roomId;
}

function createPlayerId() {
  return `p_${Math.random().toString(36).slice(2, 10)}`;
}

function getBankPlayer(room) {
  return Object.values(room.players).find((p) => p.isBank);
}

function isBank(room, playerId) {
  const bank = getBankPlayer(room);
  return Boolean(bank && bank.id === playerId);
}

function roomView(roomId) {
  const room = rooms[roomId];
  if (!room) return null;
  normalizeRoom(room);

  return {
    roomId,
    started: room.started,
    bankSocketId: room.bankSocketId,
    players: room.players,
    currentDraw: room.currentDraw,
    history: room.history,
    deckMeta: {
      FORTUNE: {
        config: room.deckConfig.FORTUNE,
        remainingCount: room.deckRemaining.FORTUNE.length
      },
      CHANCE: {
        config: room.deckConfig.CHANCE,
        remainingCount: room.deckRemaining.CHANCE.length
      }
    }
  };
}

function emitRoomUpdate(roomId) {
  io.to(roomId).emit("room_state", roomView(roomId));
}

function fmtMoney(n) {
  return Number(n || 0).toLocaleString("en-US");
}

function addHistory(room, entry) {
  room.history.push({
    id: `h_${Math.random().toString(36).slice(2, 10)}`,
    timestamp: new Date().toISOString(),
    ...entry
  });
}

function ensureRoomAndPlayer(socket, payload) {
  const room = rooms[payload.roomId];
  if (!room) {
    socket.emit("action_error", { message: "Không tìm thấy phòng." });
    return { room: null, player: null };
  }
  normalizeRoom(room);

  const player = room.players[payload.playerId];
  if (!player) {
    socket.emit("action_error", { message: "Không tìm thấy người chơi trong phòng." });
    return { room: null, player: null };
  }

  return { room, player };
}

function refillIfNeeded(room, deckType) {
  if (room.deckRemaining[deckType].length === 0) {
    room.deckRemaining[deckType] = room.deckConfig[deckType].map((item) => item.id);
  }
}

function pickCard(room, deckType) {
  const config = room.deckConfig[deckType] || [];
  if (!config.length) return null;

  refillIfNeeded(room, deckType);
  if (!room.deckRemaining[deckType].length) return null;

  const idx = Math.floor(Math.random() * room.deckRemaining[deckType].length);
  const cardId = room.deckRemaining[deckType][idx];
  room.deckRemaining[deckType].splice(idx, 1);
  return config.find((item) => item.id === cardId) || null;
}

app.get("/qr/:roomId", async (req, res) => {
  try {
    const roomId = String(req.params.roomId || "").toUpperCase();
    if (!rooms[roomId]) {
      res.status(404).json({ message: "Không tìm thấy phòng." });
      return;
    }
    const joinLink = `${publicBaseUrlFromRequest(req)}/?room=${roomId}`;
    const png = await QRCode.toBuffer(joinLink, { type: "png", width: 280, margin: 1 });
    res.setHeader("Content-Type", "image/png");
    res.send(png);
  } catch (error) {
    res.status(500).json({ message: "Không tạo được mã QR." });
  }
});

app.get(/^\/(?!socket\.io\/).*/, (_req, res) => {
  res.type("text/html; charset=utf-8");
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

io.on("connection", (socket) => {
  socket.on("clear_game_state", (payload, ack) => {
    const roomId = String(payload?.roomId || "").toUpperCase();
    const playerId = payload?.playerId;

    if (!roomId || !rooms[roomId]) {
      if (typeof ack === "function") ack({ ok: true, message: "Không có phòng trên server để xóa." });
      return;
    }

    const room = rooms[roomId];
    normalizeRoom(room);
    const actor = room.players?.[playerId];
    if (!actor) {
      if (typeof ack === "function") ack({ ok: false, message: "Không có quyền xóa phòng hiện tại." });
      return;
    }

    if (!isBank(room, playerId)) {
      if (typeof ack === "function") ack({ ok: false, message: "Chỉ Ngân hàng mới xóa được trạng thái phòng trên server." });
      return;
    }

    io.to(roomId).emit("force_reset", {
      message: "Ngân hàng đã clear phòng. Tất cả người chơi cần vào lại phòng mới."
    });
    delete rooms[roomId];
    saveStateToFile();
    if (typeof ack === "function") ack({ ok: true });
  });

  socket.on("create_room", async ({ name }) => {
    const roomId = createUniqueRoomId();
    const playerId = createPlayerId();
    const baseUrl = publicBaseUrlFromSocket(socket);

    rooms[roomId] = {
      bankSocketId: socket.id,
      started: false,
      currentDraw: null,
      pendingDraw: null,
      players: {
        [playerId]: {
          id: playerId,
          name: name?.trim() || "Ngân hàng",
          balance: STARTING_BALANCE,
          isBank: true,
          status: "NORMAL"
        }
      },
      history: [],
      deckConfig: {
        FORTUNE: [
          { id: "f1", label: "Nhận thưởng 100", amount: 100 },
          { id: "f2", label: "Nộp quỹ 50", amount: -50 }
        ],
        CHANCE: [
          { id: "c1", label: "Thưởng bất ngờ 120", amount: 120 },
          { id: "c2", label: "Đóng phí 80", amount: -80 }
        ]
      },
      deckRemaining: {
        FORTUNE: ["f1", "f2"],
        CHANCE: ["c1", "c2"]
      }
    };

    const joinLink = `${baseUrl}/?room=${roomId}`;
    let qrDataUrl = null;
    try {
      qrDataUrl = await QRCode.toDataURL(joinLink);
    } catch (error) {
      console.error("QR DataURL generation failed:", error.message);
    }

    socket.join(roomId);
    saveStateToFile();
    socket.emit("room_created", {
      roomId,
      playerId,
      joinLink,
      qrImageUrl: `${baseUrl}/qr/${roomId}`,
      qrDataUrl,
      state: roomView(roomId)
    });
    emitRoomUpdate(roomId);
  });

  socket.on("join_room", ({ roomId, name }) => {
    const id = String(roomId || "").toUpperCase();
    const room = rooms[id];
    if (!room) {
      socket.emit("action_error", { message: "Không tìm thấy phòng." });
      return;
    }
    normalizeRoom(room);

    const playerId = createPlayerId();
    room.players[playerId] = {
      id: playerId,
      name: name?.trim() || `Người chơi-${Object.keys(room.players).length}`,
      balance: STARTING_BALANCE,
      isBank: false,
      status: "NORMAL"
    };

    socket.join(id);
    saveStateToFile();
    socket.emit("room_joined", { roomId: id, playerId, state: roomView(id) });
    io.to(id).emit("notification", {
      type: "INFO",
      message: `${room.players[playerId].name} đã tham gia phòng ${id}.`
    });
    emitRoomUpdate(id);
  });

  socket.on("start_game", (payload) => {
    const { room, player } = ensureRoomAndPlayer(socket, payload);
    if (!room || !player) return;
    if (!isBank(room, player.id)) {
      socket.emit("action_error", { message: "Chỉ Ngân hàng mới được bắt đầu ván." });
      return;
    }
    const playerCount = Object.values(room.players).filter((p) => !p.isBank).length;
    if (playerCount === 0) {
      socket.emit("action_error", { message: "Cần ít nhất 1 người chơi để bắt đầu." });
      return;
    }

    room.started = true;
    io.to(payload.roomId).emit("notification", {
      type: "SUCCESS",
      message: "Ngân hàng đã bắt đầu ván chơi."
    });
    saveStateToFile();
    emitRoomUpdate(payload.roomId);
  });

  socket.on("request_transaction", (payload, ack) => {
    const { room, player } = ensureRoomAndPlayer(socket, payload);
    if (!room || !player) {
      if (typeof ack === "function") ack({ ok: false, message: "Không tìm thấy phòng hoặc người chơi." });
      return;
    }
    if (player.isBank) {
      socket.emit("action_error", { message: "Ngân hàng không gửi lệnh giao dịch kiểu người chơi." });
      if (typeof ack === "function") ack({ ok: false, message: "Ngân hàng không thể dùng chức năng này." });
      return;
    }
    if (!room.started) {
      socket.emit("action_error", { message: "Ván chưa bắt đầu." });
      if (typeof ack === "function") ack({ ok: false, message: "Ván chưa bắt đầu." });
      return;
    }

    const amount = Number(payload.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      socket.emit("action_error", { message: "Số tiền phải lớn hơn 0." });
      if (typeof ack === "function") ack({ ok: false, message: "Số tiền không hợp lệ." });
      return;
    }

    const toPlayer = payload.to ? room.players[payload.to] : null;
    if (payload.to && !toPlayer) {
      socket.emit("action_error", { message: "Người nhận giao dịch không hợp lệ." });
      if (typeof ack === "function") ack({ ok: false, message: "Người nhận không hợp lệ." });
      return;
    }
    player.balance -= amount;
    if (toPlayer) toPlayer.balance += amount;

    saveStateToFile();
    io.to(payload.roomId).emit("notification", {
      type: "SUCCESS",
      message: `${player.name} đã gửi giao dịch ${payload.type || "FINE"}: ${fmtMoney(amount)}`
    });
    emitRoomUpdate(payload.roomId);
    if (typeof ack === "function") ack({ ok: true });
  });

  socket.on("reward_player", (payload) => {
    const { room, player } = ensureRoomAndPlayer(socket, payload);
    if (!room || !player) return;
    if (!isBank(room, player.id)) {
      socket.emit("action_error", { message: "Chỉ Ngân hàng mới có thể phát thưởng." });
      return;
    }

    const amount = Number(payload.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      socket.emit("action_error", { message: "Số tiền thưởng không hợp lệ." });
      return;
    }

    const candidates = Object.values(room.players).filter((p) => !p.isBank);
    if (!candidates.length) {
      socket.emit("action_error", { message: "Chưa có người chơi để phát thưởng." });
      return;
    }

    if (payload.to === "ALL") {
      candidates.forEach((target) => {
        target.balance += amount;
        addHistory(room, {
          type: "REWARD",
          from: player.id,
          to: target.id,
          amount,
          note: "Thưởng tất cả người chơi"
        });
      });
      io.to(payload.roomId).emit("notification", {
        type: "SUCCESS",
        message: `Đã phát thưởng ${fmtMoney(amount)} cho tất cả người chơi.`
      });
    } else {
      const target = room.players[payload.to];
      if (!target || target.isBank) {
        socket.emit("action_error", { message: "Người chơi nhận thưởng không hợp lệ." });
        return;
      }
      target.balance += amount;
      addHistory(room, {
        type: "REWARD",
        from: player.id,
        to: target.id,
        amount,
        note: "Thưởng chỉ định"
      });
      io.to(payload.roomId).emit("notification", {
        type: "SUCCESS",
        message: `${target.name} đã nhận ${fmtMoney(amount)}.`
      });
    }

    saveStateToFile();
    emitRoomUpdate(payload.roomId);
  });

  socket.on("set_player_status", (payload) => {
    const { room, player } = ensureRoomAndPlayer(socket, payload);
    if (!room || !player) return;
    if (!isBank(room, player.id)) {
      socket.emit("action_error", { message: "Chỉ Ngân hàng mới được cập nhật trạng thái." });
      return;
    }

    const target = room.players[payload.targetId];
    if (!target || target.isBank) {
      socket.emit("action_error", { message: "Người chơi không hợp lệ." });
      return;
    }

    const nextStatus = payload.status === "JUST_RELEASED" ? "JUST_RELEASED" : "NORMAL";
    target.status = nextStatus;
    addHistory(room, {
      type: "STATUS_UPDATE",
      from: player.id,
      to: target.id,
      amount: 0,
      note: `Cập nhật trạng thái: ${nextStatus}`
    });

    io.to(payload.roomId).emit("notification", {
      type: "INFO",
      message: `${target.name} đang ở trạng thái ${nextStatus === "JUST_RELEASED" ? "mới ra tù" : "bình thường"}.`
    });

    saveStateToFile();
    emitRoomUpdate(payload.roomId);
  });

  socket.on("update_deck_config", (payload) => {
    const { room, player } = ensureRoomAndPlayer(socket, payload);
    if (!room || !player) return;
    if (!isBank(room, player.id)) {
      socket.emit("action_error", { message: "Chỉ Ngân hàng mới được cấu hình bộ thẻ." });
      return;
    }

    const deckType = payload.deckType === "CHANCE" ? "CHANCE" : "FORTUNE";
    const entries = normalizeDeckItems(payload.entries || []);
    if (!entries.length) {
      socket.emit("action_error", { message: "Danh sách thẻ không được rỗng." });
      return;
    }

    room.deckConfig[deckType] = entries;
    room.deckRemaining[deckType] = entries.map((item) => item.id);
    addHistory(room, {
      type: "DECK_CONFIG",
      from: player.id,
      to: null,
      amount: 0,
      note: `Cấu hình lại bộ ${deckType}`
    });

    io.to(payload.roomId).emit("notification", {
      type: "SUCCESS",
      message: `Đã cập nhật bộ ${deckType === "FORTUNE" ? "Khí vận" : "Cơ hội"}.`
    });
    saveStateToFile();
    emitRoomUpdate(payload.roomId);
  });

  socket.on("bank_draw_card", (payload) => {
    const { room, player } = ensureRoomAndPlayer(socket, payload);
    if (!room || !player) return;
    if (!isBank(room, player.id)) {
      socket.emit("action_error", { message: "Chỉ Ngân hàng mới quay thẻ." });
      return;
    }
    if (!room.started) {
      socket.emit("action_error", { message: "Ván chưa bắt đầu." });
      return;
    }

    const deckType = payload.deckType === "CHANCE" ? "CHANCE" : "FORTUNE";
    const card = pickCard(room, deckType);
    if (!card) {
      socket.emit("action_error", { message: "Bộ thẻ đang rỗng. Ngân hàng cần cấu hình lại." });
      return;
    }

    room.pendingDraw = {
      deckType,
      card
    };
    addHistory(room, {
      type: deckType === "CHANCE" ? "CHANCE_DRAW" : "FORTUNE_DRAW",
      from: player.id,
      to: null,
      amount: card.amount,
      note: `Quay ra: ${card.label}`
    });

    socket.emit("card_drawn", {
      deckType,
      card,
      remainingCount: room.deckRemaining[deckType].length
    });
    saveStateToFile();
    emitRoomUpdate(payload.roomId);
  });

  socket.on("finalize_draw_result", (payload) => {
    const { room, player } = ensureRoomAndPlayer(socket, payload);
    if (!room || !player) return;
    if (!isBank(room, player.id)) {
      socket.emit("action_error", { message: "Chỉ Ngân hàng mới xác nhận kết quả quay." });
      return;
    }
    if (!room.pendingDraw || !room.pendingDraw.card) {
      socket.emit("action_error", { message: "Không có kết quả quay để xác nhận." });
      return;
    }

    room.currentDraw = room.pendingDraw;
    room.pendingDraw = null;
    const { deckType, card } = room.currentDraw;
    io.to(payload.roomId).emit("notification", {
      type: "INFO",
      message: `Ngân hàng quay ${deckType === "FORTUNE" ? "Khí vận" : "Cơ hội"}: ${card.label} (${card.amount >= 0 ? "+" : ""}${fmtMoney(card.amount)})`
    });
    saveStateToFile();
    emitRoomUpdate(payload.roomId);
  });

  socket.on("apply_draw_to_players", (payload) => {
    const { room, player } = ensureRoomAndPlayer(socket, payload);
    if (!room || !player) return;
    if (!isBank(room, player.id)) {
      socket.emit("action_error", { message: "Chỉ Ngân hàng mới áp dụng kết quả quay." });
      return;
    }
    if (!room.currentDraw || !room.currentDraw.card) {
      socket.emit("action_error", { message: "Chưa có kết quả quay để áp dụng." });
      return;
    }

    const targetIds = Array.isArray(payload.targetIds) ? payload.targetIds : [];
    const validTargets = targetIds
      .map((id) => room.players[id])
      .filter((p) => p && !p.isBank);

    if (!validTargets.length) {
      socket.emit("action_error", { message: "Vui lòng chọn ít nhất 1 người chơi." });
      return;
    }

    const { deckType, card } = room.currentDraw;
    validTargets.forEach((target) => {
      target.balance += Number(card.amount || 0);
      addHistory(room, {
        type: deckType === "CHANCE" ? "CHANCE_APPLY" : "FORTUNE_APPLY",
        from: player.id,
        to: target.id,
        amount: Number(card.amount || 0),
        note: card.label
      });
    });

    room.currentDraw = null;
    room.pendingDraw = null;
    io.to(payload.roomId).emit("notification", {
      type: "SUCCESS",
      message: `Đã áp dụng kết quả cho ${validTargets.length} người chơi.`
    });
    saveStateToFile();
    emitRoomUpdate(payload.roomId);
  });

  socket.on("reset_game", (payload) => {
    const { room, player } = ensureRoomAndPlayer(socket, payload);
    if (!room || !player) return;
    if (!isBank(room, player.id)) {
      socket.emit("action_error", { message: "Chỉ Ngân hàng mới có thể đặt lại ván chơi." });
      return;
    }

    Object.values(room.players).forEach((p) => {
      p.balance = STARTING_BALANCE;
      p.status = "NORMAL";
    });
    room.history = [];
    room.started = false;
    room.currentDraw = null;
    room.pendingDraw = null;
    room.deckRemaining.FORTUNE = room.deckConfig.FORTUNE.map((item) => item.id);
    room.deckRemaining.CHANCE = room.deckConfig.CHANCE.map((item) => item.id);

    io.to(payload.roomId).emit("notification", {
      type: "INFO",
      message: "Ván chơi đã được đặt lại."
    });
    saveStateToFile();
    emitRoomUpdate(payload.roomId);
  });
});

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
