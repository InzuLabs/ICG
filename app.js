const sdkUrl = "https://esm.sh" + "/@supabase/supabase-js@2";
const chessUrl = "https://esm.sh" + "/chess.js@1.0.0-beta.8";
const { createClient } = await import(sdkUrl);
const { Chess } = await import(chessUrl);

const SUPABASE_URL = "https://jabngxgusknrfbzckxeb" + ".supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_qYoFOydNs4PluLDBdJfltg_H8w0xwPa";
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let currentActivity = "In Lobby";
let presenceChannel = null;
let unreadCount = 0;

// GAME STATES
let gomokuState = {
  roomId: "main_gomoku_room",
  level: 1,
  gridSize: 15,
  board: [],
  turn: "black",
  blackPlayer: null,
  whitePlayer: null,
  winner: null,
  timerSeconds: 0,
  timerInterval: null
};

let chessState = {
  roomId: "main_chess_room",
  game: new Chess(),
  mode: 1,
  whitePlayer: null,
  blackPlayer: null,
  whiteTime: 600,
  blackTime: 600,
  selectedSq: null,
  winner: null,
  clockInterval: null
};

let m3State = {
  stage: 1,
  score: 0,
  target: 500,
  moves: 25,
  grid: [],
  ice: [],
  selected: null
};

// ==========================================
// 1. AUTHENTICATION & MOBILE CHAT DRAWER
// ==========================================
async function handleLogin() {
  const username = document.getElementById("login-username").value.trim().toLowerCase();
  const password = document.getElementById("login-password").value.trim();
  const errorEl = document.getElementById("login-error");
  errorEl.textContent = "Checking credentials...";

  const { data, error } = await sb
    .from("app_users")
    .select("*")
    .eq("username", username)
    .eq("password", password)
    .single();

  if (error || !data) {
    errorEl.textContent = "Invalid username or password.";
    return;
  }

  currentUser = data;
  errorEl.textContent = "";
  enterApp();
}

document.getElementById("btn-login").addEventListener("click", handleLogin);
document.getElementById("login-password").addEventListener("keydown", (e) => {
  if (e.key === "Enter") handleLogin();
});
document.getElementById("btn-logout").addEventListener("click", () => location.reload());

window.toggleMobileChat = function (open) {
  const panel = document.getElementById("chat-panel");
  const badge = document.getElementById("unread-badge");
  if (open) {
    panel.classList.add("open");
    unreadCount = 0;
    badge.classList.add("hidden");
    const box = document.getElementById("chat-messages");
    box.scrollTop = box.scrollHeight;
  } else {
    panel.classList.remove("open");
  }
};

function enterApp() {
  document.getElementById("login-screen").classList.add("hidden");
  document.getElementById("app-screen").classList.remove("hidden");
  document.getElementById("current-user-badge").textContent = currentUser.display_name;

  if (currentUser.is_admin) {
    document.getElementById("btn-open-admin").classList.remove("hidden");
  }

  initPresence();
  initChat();
  initScoreboard();
  initAllRoomsRealtime();
}

// ==========================================
// 2. LIVE PRESENCE & ADMIN PANEL
// ==========================================
function initPresence() {
  presenceChannel = sb.channel("duo_presence", {
    config: { presence: { key: currentUser.username } }
  });

  presenceChannel
    .on("presence", { event: "sync" }, () => {
      const state = presenceChannel.presenceState();
      const dot = document.getElementById("partner-dot");
      const text = document.getElementById("partner-status-text");

      let partner = null;
      for (const key in state) {
        if (key !== currentUser.username && state[key].length > 0) {
          partner = state[key][0];
          break;
        }
      }

      if (partner) {
        dot.className = "status-indicator online";
        text.textContent = partner.display_name + " is Online • " + partner.activity;
      } else {
        dot.className = "status-indicator offline";
        text.textContent = "Waiting for partner to come online...";
      }
    })
    .subscribe(async (status) => {
      if (status === "SUBSCRIBED") await updateMyActivity("In Game Arcade");
    });
}

async function updateMyActivity(activityText) {
  currentActivity = activityText;
  if (presenceChannel) {
    await presenceChannel.track({
      username: currentUser.username,
      display_name: currentUser.display_name,
      activity: currentActivity
    });
  }
}

document.getElementById("btn-open-admin").addEventListener("click", () => {
  document.getElementById("admin-modal").classList.remove("hidden");
  loadAdminUsers();
});
window.closeAdminModal = () => document.getElementById("admin-modal").classList.add("hidden");

document.getElementById("create-user-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const displayName = document.getElementById("new-display-name").value.trim();
  const username = document.getElementById("new-username").value.trim().toLowerCase();
  const password = document.getElementById("new-password").value.trim();

  const { error } = await sb.from("app_users").insert({
    username: username,
    password: password,
    display_name: displayName,
    is_admin: false
  });
  if (error) { alert("Username already exists."); return; }

  await sb.from("scoreboard").insert({ username: username, display_name: displayName });
  e.target.reset();
  loadAdminUsers();
});

async function loadAdminUsers() {
  const { data } = await sb.from("app_users").select("*").order("created_at");
  const listEl = document.getElementById("admin-user-list");
  listEl.innerHTML = "";
  data.forEach((u) => {
    const row = document.createElement("div");
    row.className = "user-row";
    const actionHtml = u.is_admin
      ? '<span style="color:#38bdf8;">ADMIN</span>'
      : '<button class="btn-ghost" onclick="deleteUser(\'' + u.username + '\')">Delete</button>';
    row.innerHTML =
      "<div><strong>" + u.display_name + "</strong> (@" + u.username + ") " +
      '<span style="color:#94a3b8; margin-left:8px;">Pass: ' + u.password + "</span></div>" + actionHtml;
    listEl.appendChild(row);
  });
}

window.deleteUser = async function (username) {
  if (!confirm("Delete account @" + username + "?")) return;
  await sb.from("app_users").delete().eq("username", username);
  await sb.from("scoreboard").delete().eq("username", username);
  loadAdminUsers();
};

// ==========================================
// 3. CHAT & SCOREBOARD
// ==========================================
async function initChat() {
  const { data } = await sb.from("chat_messages").select("*").order("id", { ascending: true }).limit(50);
  if (data) data.forEach((m) => renderMessage(m, false));

  sb.channel("public:chat_messages")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, (payload) => {
      renderMessage(payload.new, true);
    })
    .subscribe();
}

function renderMessage(msg, isNew) {
  const container = document.getElementById("chat-messages");
  const isMine = msg.sender_username === currentUser.username;
  const div = document.createElement("div");
  div.className = "msg-bubble " + (isMine ? "mine" : "theirs");

  const time = new Date(msg.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  div.innerHTML =
    '<span class="msg-meta">' + (isMine ? "You" : msg.sender_name) + " • " + time + "</span>" +
    "<div>" + escapeHtml(msg.message) + "</div>";
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;

  if (isNew && !isMine && !document.getElementById("chat-panel").classList.contains("open")) {
    unreadCount++;
    const badge = document.getElementById("unread-badge");
    badge.textContent = unreadCount;
    badge.classList.remove("hidden");
  }
}

document.getElementById("chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("chat-input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  await sb.from("chat_messages").insert({
    sender_username: currentUser.username,
    sender_name: currentUser.display_name,
    message: text
  });
});

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
  });
});

async function initScoreboard() {
  await refreshScoreboard();
  sb.channel("public:scoreboard")
    .on("postgres_changes", { event: "*", schema: "public", table: "scoreboard" }, refreshScoreboard)
    .subscribe();
}

async function refreshScoreboard() {
  const { data } = await sb.from("scoreboard").select("*").order("total_points", { ascending: false });
  const tbody = document.getElementById("scoreboard-body");
  tbody.innerHTML = "";
  if (!data) return;

  data.forEach((row) => {
    if (row.username !== currentUser.username) {
      document.getElementById("m3-partner-stage").textContent = "Stage " + row.match3_best_level;
    }
    const tr = document.createElement("tr");
    tr.innerHTML =
      "<td><strong>" + row.display_name + "</strong></td>" +
      '<td style="color:#38bdf8; font-weight:700;">' + row.total_points + " pts</td>" +
      "<td>" + row.gomoku_wins + "</td>" +
      "<td>" + row.chess_wins + "</td>" +
      "<td>Stage " + row.match3_best_level + "</td>" +
      "<td>" + row.carrom_wins + "</td>" +
      "<td>" + row.runner_best_score + "m</td>" +
      "<td>" + row.pvz_wins + "</td>";
    tbody.appendChild(tr);
  });
}

async function awardPoints(field, pts, isMaxValue = false) {
const { data: row } = await sb.from("scoreboard").select("*").eq("username", currentUser.username).single();
if (!row) return;
const newVal = isMaxValue ? Math.max(row[field], pts) : row[field] + 1;
const bonusPts = isMaxValue ? 15 : pts;
await sb.from("scoreboard").update({
[field]: newVal,
total_points: row.total_points + bonusPts
}).eq("username", currentUser.username);
}
// ==========================================
// 4. REALTIME SYNC & LOBBY NAVIGATION
// ==========================================
function initAllRoomsRealtime() {
sb.channel("public:game_rooms")
.on("postgres_changes", { event: "*", schema: "public", table: "game_rooms" }, (payload) => {
if (!payload.new) return;
if (payload.new.room_id === gomokuState.roomId) syncGomokuFromDB(payload.new);
if (payload.new.room_id === chessState.roomId) syncChessFromDB(payload.new);
})
.subscribe();
}
window.exitToLobby = function () {
clearInterval(gomokuState.timerInterval);
clearInterval(chessState.clockInterval);
document.getElementById("gomoku-arena").classList.add("hidden");
document.getElementById("chess-arena").classList.add("hidden");
document.getElementById("m3-arena").classList.add("hidden");
document.getElementById("game-lobby").classList.remove("hidden");
updateMyActivity("In Game Arcade");
};


```javascript
// ==========================================
// 5. GAME 1: MULTI-LEVEL GOMOKU
// ==========================================
const canvas = document.getElementById("gomoku-canvas");
const ctx = canvas.getContext("2d");

window.launchGomoku = async function () {
  const selectedLevel = parseInt(document.getElementById("gomoku-level-select").value);
  document.getElementById("game-lobby").classList.add("hidden");
  document.getElementById("gomoku-arena").classList.remove("hidden");
  await updateMyActivity("Playing Gomoku (Level " + selectedLevel + ")");

  const { data } = await sb.from("game_rooms").select("*").eq("room_id", gomokuState.roomId).single();
  if (!data) {
    const size = selectedLevel === 3 ? 19 : 15;
    const roomData = {
      room_id: gomokuState.roomId,
      game_type: "gomoku",
      level: selectedLevel,
      board_state: Array.from({ length: size }, () => Array(size).fill(0)),
      current_turn: "black",
      player_black: currentUser.display_name,
      player_white: null,
      winner: null
    };
    await sb.from("game_rooms").upsert(roomData);
    syncGomokuFromDB(roomData);
  } else {
    syncGomokuFromDB(data);
  }
};

window.resetGomokuMatch = async function () {
  const selectedLevel = parseInt(document.getElementById("gomoku-level-select").value);
  const size = selectedLevel === 3 ? 19 : 15;
  await sb.from("game_rooms").update({
    level: selectedLevel,
    board_state: Array.from({ length: size }, () => Array(size).fill(0)),
    current_turn: "black",
    winner: null
  }).eq("room_id", gomokuState.roomId);
};

window.claimSeat = async function (color) {
  const field = color === "black" ? "player_black" : "player_white";
  await sb.from("game_rooms").update({ [field]: currentUser.display_name }).eq("room_id", gomokuState.roomId);
};

function syncGomokuFromDB(data) {
  gomokuState.level = data.level;
  gomokuState.gridSize = data.level === 3 ? 19 : 15;
  gomokuState.board = data.board_state;
  gomokuState.turn = data.current_turn;
  gomokuState.blackPlayer = data.player_black;
  gomokuState.whitePlayer = data.player_white;
  gomokuState.winner = data.winner;

  document.getElementById("gomoku-level-badge").textContent = "Level " + data.level;
  document.getElementById("name-black").textContent = data.player_black || "Empty Seat";
  document.getElementById("name-white").textContent = data.player_white || "Empty Seat";

  const turnEl = document.getElementById("gomoku-turn-text");
  if (data.winner) {
    turnEl.textContent = "🏆 " + data.winner + " Wins!";
    turnEl.style.color = "#34d399";
    clearInterval(gomokuState.timerInterval);
  } else {
    turnEl.textContent = data.current_turn.toUpperCase() + "'s Turn";
    turnEl.style.color = "#fbbf24";
    clearInterval(gomokuState.timerInterval);
    const timerEl = document.getElementById("gomoku-timer");
    if (gomokuState.level === 1) {
      timerEl.classList.add("hidden");
    } else {
      timerEl.classList.remove("hidden");
      gomokuState.timerSeconds = gomokuState.level === 2 ? 20 : 12;
      timerEl.textContent = gomokuState.timerSeconds + "s";
      gomokuState.timerInterval = setInterval(() => {
        gomokuState.timerSeconds--;
        timerEl.textContent = gomokuState.timerSeconds + "s";
        if (gomokuState.timerSeconds <= 0) {
          clearInterval(gomokuState.timerInterval);
          const nextTurn = gomokuState.turn === "black" ? "white" : "black";
          sb.from("game_rooms").update({ current_turn: nextTurn }).eq("room_id", gomokuState.roomId);
        }
      }, 1000);
    }
  }
  drawGomokuBoard();
}

function drawGomokuBoard() {
  const N = gomokuState.gridSize;
  const pad = 25;
  const cell = (canvas.width - pad * 2) / (N - 1);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = "#451a03";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < N; i++) {
    const pos = pad + i * cell;
    ctx.beginPath(); ctx.moveTo(pad, pos); ctx.lineTo(canvas.width - pad, pos); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(pos, pad); ctx.lineTo(pos, canvas.height - pad); ctx.stroke();
  }

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const val = gomokuState.board[r] ? gomokuState.board[r][c] : 0;
      if (!val) continue;
      ctx.beginPath();
      ctx.arc(pad + c * cell, pad + r * cell, cell * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = val === 1 ? "#0f172a" : "#f8fafc";
      ctx.fill();
    }
  }
}

canvas.addEventListener("click", async (e) => {
  if (gomokuState.winner) return;
  const mySeat =
    gomokuState.blackPlayer === currentUser.display_name ? "black" :
    gomokuState.whitePlayer === currentUser.display_name ? "white" : null;
  if (!mySeat || mySeat !== gomokuState.turn) return;

  const rect = canvas.getBoundingClientRect();
  const N = gomokuState.gridSize;
  const pad = 25;
  const cell = (canvas.width - pad * 2) / (N - 1);
  const col = Math.round(((e.clientX - rect.left) * (canvas.width / rect.width) - pad) / cell);
  const row = Math.round(((e.clientY - rect.top) * (canvas.height / rect.height) - pad) / cell);

  if (row < 0 || row >= N || col < 0 || col >= N || gomokuState.board[row][col] !== 0) return;

  const stoneVal = mySeat === "black" ? 1 : 2;
  const newBoard = gomokuState.board.map((r) => [...r]);
  newBoard[row][col] = stoneVal;

  const won = checkGomokuWin(newBoard, row, col, stoneVal);
  await sb.from("game_rooms").update({
    board_state: newBoard,
    current_turn: mySeat === "black" ? "white" : "black",
    winner: won ? currentUser.display_name : null
  }).eq("room_id", gomokuState.roomId);

  if (won) await awardPoints("gomoku_wins", gomokuState.level * 10);
});

function checkGomokuWin(board, r, c, player) {
  const N = board.length;
  const dirs = [new Array(1, 0), new Array(0, 1), new Array(1, 1), new Array(1, -1)];
  for (const [dr, dc] of dirs) {
    let count = 1;
    for (let s = 1; s < 5; s++) {
      const nr = r + dr * s, nc = c + dc * s;
      if (nr >= 0 && nr < N && nc >= 0 && nc < N && board[nr][nc] === player) count++; else break;
    }
    for (let s = 1; s < 5; s++) {
      const nr = r - dr * s, nc = c - dc * s;
      if (nr >= 0 && nr < N && nc >= 0 && nc < N && board[nr][nc] === player) count++; else break;
    }
    if (count >= 5) return true;
  }
  return false;
}

// ==========================================
// 6. GAME 2: INTERNATIONAL CHESS (3 MODES)
// ==========================================
const PIECE_ICONS = {
  wK: "♔", wQ: "♕", wR: "♖", wB: "♗", wN: "♘", wP: "♙",
  bK: "♚", bQ: "♛", bR: "♜", bB: "♝", bN: "♞", bP: "♟"
};

window.launchChess = async function () {
  const mode = parseInt(document.getElementById("chess-level-select").value);
  document.getElementById("game-lobby").classList.add("hidden");
  document.getElementById("chess-arena").classList.remove("hidden");
  await updateMyActivity("Playing Chess (Mode " + mode + ")");

  const { data } = await sb.from("game_rooms").select("*").eq("room_id", chessState.roomId).single();
  if (!data) {
    const startSec = mode === 2 ? 600 : mode === 3 ? 180 : 0;
    const roomData = {
      room_id: chessState.roomId,
      game_type: "chess",
      level: mode,
      board_state: { fen: new Chess().fen(), wTime: startSec, bTime: startSec },
      current_turn: "w",
      player_black: null,
      player_white: currentUser.display_name,
      winner: null
    };
    await sb.from("game_rooms").upsert(roomData);
    syncChessFromDB(roomData);
  } else {
    syncChessFromDB(data);
  }
};

window.resetChessMatch = async function () {
  const mode = parseInt(document.getElementById("chess-level-select").value);
  const startSec = mode === 2 ? 600 : mode === 3 ? 180 : 0;
  await sb.from("game_rooms").update({
    level: mode,
    board_state: { fen: new Chess().fen(), wTime: startSec, bTime: startSec },
    current_turn: "w",
    winner: null
  }).eq("room_id", chessState.roomId);
};

window.claimChessSeat = async function (color) {
  const field = color === "w" ? "player_white" : "player_black";
  await sb.from("game_rooms").update({ [field]: currentUser.display_name }).eq("room_id", chessState.roomId);
};

function syncChessFromDB(data) {
  chessState.mode = data.level;
  chessState.game = new Chess(data.board_state.fen);
  chessState.whitePlayer = data.player_white;
  chessState.blackPlayer = data.player_black;
  chessState.whiteTime = data.board_state.wTime || 0;
  chessState.blackTime = data.board_state.bTime || 0;
  chessState.winner = data.winner;
  chessState.selectedSq = null;

  document.getElementById("chess-mode-badge").textContent = "Mode " + data.level;
  document.getElementById("chess-name-white").textContent = data.player_white || "Empty Seat";
  document.getElementById("chess-name-black").textContent = data.player_black || "Empty Seat";

  const wClock = document.getElementById("chess-clock-white");
  const bClock = document.getElementById("chess-clock-black");
  clearInterval(chessState.clockInterval);

  if (data.level > 1) {
    wClock.classList.remove("hidden");
    bClock.classList.remove("hidden");
    wClock.textContent = formatClock(chessState.whiteTime);
    bClock.textContent = formatClock(chessState.blackTime);
    if (!data.winner) {
      chessState.clockInterval = setInterval(() => {
        if (chessState.game.turn() === "w") {
          chessState.whiteTime = Math.max(0, chessState.whiteTime - 1);
          wClock.textContent = formatClock(chessState.whiteTime);
        } else {
          chessState.blackTime = Math.max(0, chessState.blackTime - 1);
          bClock.textContent = formatClock(chessState.blackTime);
        }
      }, 1000);
    }
  } else {
    wClock.classList.add("hidden");
    bClock.classList.add("hidden");
  }

  const turnEl = document.getElementById("chess-turn-text");
  if (data.winner) {
    turnEl.textContent = "🏆 " + data.winner + " Wins!";
turnEl.style.color = "#34d399";
} else {
const who = chessState.game.turn() === "w" ? "WHITE" : "BLACK";
turnEl.textContent = who + (chessState.game.inCheck() ? " (CHECK!)" : "'s Turn");
turnEl.style.color = "#fbbf24";
}
renderChessBoard();
}
function formatClock(sec) {
const m = Math.floor(sec / 60);
const s = sec % 60;
return m + ":" + (s < 10 ? "0" : "") + s;
}
function renderChessBoard() {
const boardEl = document.getElementById("chess-board");
boardEl.innerHTML = "";
const board = chessState.game.board();
const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
const validTargets = chessState.selectedSq
? chessState.game.moves({ square: chessState.selectedSq, verbose: true }).map((m) => m.to)
: [];
for (let r = 0; r < 8; r++) {
for (let c = 0; c < 8; c++) {
const sqName = files[c] + (8 - r);
const cell = document.createElement("div");
cell.className = "chess-sq " + ((r + c) % 2 === 0 ? "light" : "dark");
if (chessState.selectedSq === sqName) cell.classList.add("selected");
if (validTargets.includes(sqName)) cell.classList.add("valid-move");
const piece = board[r][c];
if (piece) cell.textContent = PIECE_ICONS[piece.color + piece.type.toUpperCase()];
cell.addEventListener("click", () => handleChessClick(sqName));
boardEl.appendChild(cell);
}
}
}
async function handleChessClick(sqName) {
if (chessState.winner) return;
const myColor =
chessState.whitePlayer === currentUser.display_name ? "w" :
chessState.blackPlayer === currentUser.display_name ? "b" : null;
if (!myColor || myColor !== chessState.game.turn()) return;
if (chessState.selectedSq) {
try {
const move = chessState.game.move({ from: chessState.selectedSq, to: sqName, promotion: "q" });
if (move) {
const isOver = chessState.game.isCheckmate() || chessState.game.isDraw();
const winName = chessState.game.isCheckmate() ? currentUser.display_name : (isOver ? "Draw" : null);
await sb.from("game_rooms").update({
board_state: { fen: chessState.game.fen(), wTime: chessState.whiteTime, bTime: chessState.blackTime },
current_turn: chessState.game.turn(),
winner: winName
}).eq("room_id", chessState.roomId);
if (chessState.game.isCheckmate()) await awardPoints("chess_wins", chessState.mode * 15);
return;
}
} catch (e) {}
}
const piece = chessState.game.get(sqName);
chessState.selectedSq = piece && piece.color === myColor ? sqName : null;
renderChessBoard();
}
// ==========================================
// 7. GAME 3: MATCH-3 GEM BATTLE (10 STAGES)
// ==========================================
const GEMS = ["💎", "🔥", "🍀", "⭐", "🍇", "⚡"];
const STAGE_TARGETS = new Array(0, 500, 800, 1100, 1400, 1800, 2200, 2600, 3000, 3500, 4200);

window.launchMatch3 = async function () {
m3State.stage = parseInt(document.getElementById("m3-level-select").value);
document.getElementById("game-lobby").classList.add("hidden");
document.getElementById("m3-arena").classList.remove("hidden");
await updateMyActivity("Playing Match-3 (Stage " + m3State.stage + ")");
resetMatch3();
};
window.resetMatch3 = function () {
m3State.score = 0;
m3State.target = STAGE_TARGETS[m3State.stage] || 500;
m3State.moves = Math.max(18, 28 - m3State.stage);
m3State.selected = null;
m3State.grid = [];
m3State.ice = [];
for (let r = 0; r < 8; r++) {
const row = [], iceRow = [];
for (let c = 0; c < 8; c++) {
row.push(GEMS[Math.floor(Math.random() * GEMS.length)]);
iceRow.push(m3State.stage >= 3 && Math.random() < m3State.stage * 0.03 ? 1 : 0);
}
m3State.grid.push(row);
m3State.ice.push(iceRow);
}
clearInitialMatches();
updateM3UI();
};
function clearInitialMatches() {
for (let r = 0; r < 8; r++) {
for (let c = 0; c < 8; c++) {
while (
(c >= 2 && m3State.grid[r][c] === m3State.grid[r][c - 1] && m3State.grid[r][c] === m3State.grid[r][c - 2]) ||
(r >= 2 && m3State.grid[r][c] === m3State.grid[r - 1][c] && m3State.grid[r][c] === m3State.grid[r - 2][c])
) {
m3State.grid[r][c] = GEMS[Math.floor(Math.random() * GEMS.length)];
}
}
}
}
function updateM3UI() {
document.getElementById("m3-stage-badge").textContent = "Stage " + m3State.stage;
document.getElementById("m3-score").textContent = m3State.score;
document.getElementById("m3-target").textContent = m3State.target;
document.getElementById("m3-moves").textContent = m3State.moves;
const statusEl = document.getElementById("m3-status-text");
if (m3State.score >= m3State.target) {
statusEl.textContent = "🎉 Stage Cleared! (+15 pts)";
statusEl.style.color = "#34d399";
} else if (m3State.moves <= 0) {
statusEl.textContent = "Out of Moves! Try Again";
statusEl.style.color = "#f87171";
} else {
statusEl.textContent = "Swap Adjacent Gems!";
statusEl.style.color = "#fbbf24";
}
const boardEl = document.getElementById("m3-board");
boardEl.innerHTML = "";
for (let r = 0; r < 8; r++) {
for (let c = 0; c < 8; c++) {
const cell = document.createElement("div");
cell.className = "m3-cell" + (m3State.ice[r][c] ? " ice" : "");
if (m3State.selected && m3State.selected.r === r && m3State.selected.c === c) cell.classList.add("selected");
cell.textContent = m3State.grid[r][c];
cell.addEventListener("click", () => handleM3Click(r, c));
boardEl.appendChild(cell);
}
}
}
async function handleM3Click(r, c) {
if (m3State.moves <= 0 || m3State.score >= m3State.target) return;
if (!m3State.selected) {
m3State.selected = { r, c };
updateM3UI();
return;
}
const dr = Math.abs(m3State.selected.r - r);
const dc = Math.abs(m3State.selected.c - c);
if (dr + dc !== 1) {
m3State.selected = { r, c };
updateM3UI();
return;
}
const r1 = m3State.selected.r, c1 = m3State.selected.c;
const temp = m3State.grid[r1][c1];
m3State.grid[r1][c1] = m3State.grid[r][c];
m3State.grid[r][c] = temp;
m3State.selected = null;
const cleared = resolveM3Matches();
if (cleared > 0) {
m3State.moves--;
if (m3State.score >= m3State.target) {
await awardPoints("match3_best_level", m3State.stage, true);
}
} else {
m3State.grid[r][c] = m3State.grid[r1][c1];
m3State.grid[r1][c1] = temp;
}
updateM3UI();
}
function resolveM3Matches() {
let totalCleared = 0;
let found = true;
while (found) {
found = false;
const toClear = Array.from({ length: 8 }, () => Array(8).fill(false));
for (let r = 0; r < 8; r++) {
for (let c = 0; c < 6; c++) {
const g = m3State.grid[r][c];
if (g && g === m3State.grid[r][c + 1] && g === m3State.grid[r][c + 2]) {
toClear[r][c] = toClear[r][c + 1] = toClear[r][c + 2] = true;
found = true;
}
}
}
for (let c = 0; c < 8; c++) {
for (let r = 0; r < 6; r++) {
const g = m3State.grid[r][c];
if (g && g === m3State.grid[r + 1][c] && g === m3State.grid[r + 2][c]) {
toClear[r][c] = toClear[r + 1][c] = toClear[r + 2][c] = true;
found = true;
}
}
}
if (found) {
for (let r = 0; r < 8; r++) {
for (let c = 0; c < 8; c++) {
if (toClear[r][c]) {
totalCleared++;
m3State.score += m3State.ice[r][c] ? 60 : 30;
m3State.ice[r][c] = 0;
m3State.grid[r][c] = null;
}
}
}
for (let c = 0; c < 8; c++) {
let writeR = 7;
for (let r = 7; r >= 0; r--) {
if (m3State.grid[r][c] !== null) {
m3State.grid[writeR][c] = m3State.grid[r][c];
writeR--;
}
}
while (writeR >= 0) {
m3State.grid[writeR][c] = GEMS[Math.floor(Math.random() * GEMS.length)];
writeR--;
}
}
}
}
return totalCleared;
}
}
