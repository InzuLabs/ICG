import { createClient } from "https://esm.sh";

const SUPABASE_URL = "https://supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_qYoFOydNs4PluLDBdJfltg_H8w0xwPa";
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let currentActivity = "In Lobby";
let presenceChannel = null;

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

document.getElementById("btn-logout").addEventListener("click", () => {
  location.reload();
});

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
  initGomokuRealtime();
}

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
      if (status === "SUBSCRIBED") {
        await updateMyActivity("In Game Arcade");
      }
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

window.closeAdminModal = function () {
  document.getElementById("admin-modal").classList.add("hidden");
};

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

  if (error) {
    alert("Error creating user (username might already exist).");
    return;
  }

  await sb.from("scoreboard").insert({
    username: username,
    display_name: displayName
  });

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
async function initChat() {
  const { data } = await sb
    .from("chat_messages")
    .select("*")
    .order("id", { ascending: true })
    .limit(50);

  if (data) {
    data.forEach(renderMessage);
  }

  sb.channel("public:chat_messages")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, (payload) => {
      renderMessage(payload.new);
    })
    .subscribe();
}

function renderMessage(msg) {
  const container = document.getElementById("chat-messages");
  const isMine = msg.sender_username === currentUser.username;
  const div = document.createElement("div");
  div.className = "msg-bubble " + (isMine ? "mine" : "theirs");

  const time = new Date(msg.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const senderLabel = isMine ? "You" : msg.sender_name;
  div.innerHTML =
    '<span class="msg-meta">' + senderLabel + " • " + time + "</span>" +
    "<div>" + escapeHtml(msg.message) + "</div>";
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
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
    .on("postgres_changes", { event: "*", schema: "public", table: "scoreboard" }, () => {
      refreshScoreboard();
    })
    .subscribe();
}

async function refreshScoreboard() {
  const { data } = await sb.from("scoreboard").select("*").order("total_points", { ascending: false });
  const tbody = document.getElementById("scoreboard-body");
  tbody.innerHTML = "";

  if (!data) return;
  data.forEach((row) => {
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

const canvas = document.getElementById("gomoku-canvas");
const ctx = canvas.getContext("2d");

window.launchGomoku = async function () {
  const selectedLevel = parseInt(document.getElementById("gomoku-level-select").value);
  document.getElementById("game-lobby").classList.add("hidden");
  document.getElementById("gomoku-arena").classList.remove("hidden");
  await updateMyActivity("Playing Gomoku (Level " + selectedLevel + ")");

  const { data } = await sb.from("game_rooms").select("*").eq("room_id", gomokuState.roomId).single();
  if (!data) {
    await createFreshGomokuRoom(selectedLevel);
  } else {
    syncGomokuFromDB(data);
  }
};

window.exitToLobby = function () {
  clearInterval(gomokuState.timerInterval);
  document.getElementById("gomoku-arena").classList.add("hidden");
  document.getElementById("game-lobby").classList.remove("hidden");
  updateMyActivity("In Game Arcade");
};

async function createFreshGomokuRoom(level) {
  const size = level === 3 ? 19 : 15;
  const emptyBoard = Array.from({ length: size }, () => Array(size).fill(0));

  const roomData = {
    room_id: gomokuState.roomId,
    game_type: "gomoku",
    level: level,
    board_state: emptyBoard,
    current_turn: "black",
    player_black: currentUser.display_name,
    player_white: null,
    winner: null
  };

  await sb.from("game_rooms").upsert(roomData);
  syncGomokuFromDB(roomData);
}

window.resetGomokuMatch = async function () {
  const selectedLevel = parseInt(document.getElementById("gomoku-level-select").value);
  const size = selectedLevel === 3 ? 19 : 15;
  const emptyBoard = Array.from({ length: size }, () => Array(size).fill(0));

  await sb.from("game_rooms").update({
    level: selectedLevel,
    board_state: emptyBoard,
    current_turn: "black",
    winner: null
  }).eq("room_id", gomokuState.roomId);
};

window.claimSeat = async function (color) {
  const field = color === "black" ? "player_black" : "player_white";
  await sb.from("game_rooms").update({ [field]: currentUser.display_name }).eq("room_id", gomokuState.roomId);
};

function initGomokuRealtime() {
  sb.channel("public:game_rooms")
    .on("postgres_changes", { event: "*", schema: "public", table: "game_rooms" }, (payload) => {
      if (payload.new && payload.new.room_id === gomokuState.roomId) {
        syncGomokuFromDB(payload.new);
      }
    })
    .subscribe();
}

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
    handleGomokuTimer();
  }

  drawGomokuBoard();
}

function handleGomokuTimer() {
  clearInterval(gomokuState.timerInterval);
  const timerEl = document.getElementById("gomoku-timer");

  if (gomokuState.level === 1 || gomokuState.winner) {
    timerEl.classList.add("hidden");
    return;
  }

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

function drawGomokuBoard() {
  const N = gomokuState.gridSize;
  const pad = 25;
  const cell = (canvas.width - pad * 2) / (N - 1);

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = "#451a03";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < N; i++) {
    const pos = pad + i * cell;
    ctx.beginPath();
    ctx.moveTo(pad, pos);
    ctx.lineTo(canvas.width - pad, pos);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(pos, pad);
    ctx.lineTo(pos, canvas.height - pad);
    ctx.stroke();
  }

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const val = gomokuState.board[r] ? gomokuState.board[r][c] : 0;
      if (!val) continue;
      const x = pad + c * cell;
      const y = pad + r * cell;

      ctx.beginPath();
      ctx.arc(x, y, cell * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = val === 1 ? "#0f172a" : "#f8fafc";
      ctx.fill();
      ctx.strokeStyle = val === 1 ? "#334155" : "#cbd5e1";
      ctx.stroke();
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
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const clickX = (e.clientX - rect.left) * scaleX;
  const clickY = (e.clientY - rect.top) * scaleY;

  const N = gomokuState.gridSize;
  const pad = 25;
  const cell = (canvas.width - pad * 2) / (N - 1);

  const col = Math.round((clickX - pad) / cell);
  const row = Math.round((clickY - pad) / cell);

  if (row < 0 || row >= N || col < 0 || col >= N) return;
  if (gomokuState.board[row][col] !== 0) return;

  const stoneVal = mySeat === "black" ? 1 : 2;
  const newBoard = gomokuState.board.map((r) => [...r]);
  newBoard[row][col] = stoneVal;

  const won = checkGomokuWin(newBoard, row, col, stoneVal);
  const nextTurn = mySeat === "black" ? "white" : "black";

  await sb.from("game_rooms").update({
    board_state: newBoard,
    current_turn: nextTurn,
    winner: won ? currentUser.display_name : null
  }).eq("room_id", gomokuState.roomId);

  if (won) {
    const pts = gomokuState.level * 10;
    const { data: sbRow } = await sb.from("scoreboard").select("*").eq("username", currentUser.username).single();
    if (sbRow) {
      await sb.from("scoreboard").update({
        gomoku_wins: sbRow.gomoku_wins + 1,
        total_points: sbRow.total_points + pts
      }).eq("username", currentUser.username);
    }
  }
});
function checkGomokuWin(board, r, c, player) {
const N = board.length;
const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
for (const [dr, dc] of dirs) {
let count = 1;
for (let step = 1; step < 5; step++) {
const nr = r + dr * step, nc = c + dc * step;
if (nr >= 0 && nr < N && nc >= 0 && nc < N && board[nr][nc] === player) count++;
else break;
}
for (let step = 1; step < 5; step++) {
const nr = r - dr * step, nc = c - dc * step;
if (nr >= 0 && nr < N && nc >= 0 && nc < N && board[nr][nc] === player) count++;
else break;
}
if (count >= 5) return true;
}
return false;
}

