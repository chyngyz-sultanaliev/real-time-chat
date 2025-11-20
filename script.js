// client.js
const ws = new WebSocket("ws://localhost:3000");
let myId = null;
let myName = null;
let currentChannel = null;
let creatorId = null;

const $ = (id) => document.getElementById(id);

ws.addEventListener("open", () => console.log("WS open"));
ws.addEventListener("message", (ev) => {
  let msg;
  try { msg = JSON.parse(ev.data); } catch (e) { console.error("bad msg", ev.data); return; }
  handleMsg(msg);
});

function handleMsg(msg) {
  switch (msg.type) {
    case "welcome":
      myId = msg.userId;
      appendSys(`Connected (id: ${myId})`);
      break;

    case "registered":
      myName = msg.username;
      appendSys(`Registered as ${myName}`);
      break;

    case "channels_list":
      renderChannels(msg.channels || []);
      break;

    case "channel_created":
      currentChannel = msg.channel;
      creatorId = msg.creatorId;
      renderCurrentChannel();
      appendSys(`Created channel ${currentChannel}`);
      break;

    case "joined":
      currentChannel = msg.channel;
      creatorId = msg.creatorId;
      renderCurrentChannel();
      appendSys(`Joined ${currentChannel}`);
      break;

    case "left":
      appendSys(`Left ${msg.channel}`);
      currentChannel = null;
      creatorId = null;
      renderCurrentChannel();
      clearMessages();
      break;

    case "message":
      renderMessage(msg);
      break;

    case "participants":
      renderParticipants(msg.participants || [], msg.creatorId);
      break;

    case "search_results":
      renderSearchResults(msg.results || []);
      break;

    case "kicked":
      appendSys(`You were kicked from ${msg.channel} by ${msg.by}`);
      if (myId) {
        currentChannel = null;
        creatorId = null;
        renderCurrentChannel();
        clearMessages();
      }
      break;

    case "error":
      appendSys(`Error: ${msg.message}`);
      break;

    default:
      console.log("unhandled", msg);
  }
}

/* UI helpers */
const channelsList = $("channelsList");
const participantsList = $("participantsList");
const messages = $("messages");
const channelsInput = $("newChannel");
const usernameInput = $("username");
const btnRegister = $("btnRegister");
const btnCreateChannel = $("btnCreateChannel");
const msgForm = $("msgForm");
const msgInput = $("msgInput");
const btnLeave = $("btnLeave");
const searchInput = $("searchInput");
const searchResults = $("searchResults");
const currentChannelLabel = $("currentChannel");
const creatorIndicator = $("creatorIndicator");
const btnSearchDebounced = debounce((q) => {
  ws.send(JSON.stringify({ type: "search_users", q }));
}, 300);

btnRegister.addEventListener("click", () => {
  const name = usernameInput.value.trim();
  if (!name) return alert("Введите имя");
  ws.send(JSON.stringify({ type: "register", username: name }));
});

btnCreateChannel.addEventListener("click", () => {
  const ch = channelsInput.value.trim();
  if (!ch) return alert("Введите название канала");
  ws.send(JSON.stringify({ type: "create_channel", channel: ch }));
  channelsInput.value = "";
});

searchInput.addEventListener("input", (e) => {
  const q = e.target.value.trim();
  if (!q) { searchResults.innerHTML = ""; return; }
  btnSearchDebounced(q);
});

msgForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const txt = msgInput.value.trim();
  if (!txt) return;
  ws.send(JSON.stringify({ type: "message", text: txt }));
  msgInput.value = "";
});

btnLeave.addEventListener("click", () => {
  ws.send(JSON.stringify({ type: "leave_channel" }));
});

function renderChannels(chs) {
  channelsList.innerHTML = "";
  chs.forEach(c => {
    const li = document.createElement("li");
    li.textContent = c;
    li.onclick = () => {
      ws.send(JSON.stringify({ type: "join_channel", channel: c }));
    };
    channelsList.appendChild(li);
  });
}

function renderMessage(msg) {
  const div = document.createElement("div");
  div.className = "message" + (msg.userId === myId ? " me" : "");
  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = msg.from + (msg.time ? ` • ${new Date(msg.time).toLocaleTimeString()}` : "");
  const body = document.createElement("div");
  body.textContent = msg.text || msg.message || "";
  div.appendChild(meta);
  div.appendChild(body);
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
}

function appendSys(text) {
  const div = document.createElement("div");
  div.className = "message";
  div.style.opacity = "0.8";
  div.textContent = text;
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
}

function renderParticipants(list, creator) {
  participantsList.innerHTML = "";
  creatorId = creator;
  list.forEach(p => {
    const li = document.createElement("li");
    li.className = "participant";
    li.innerHTML = `<span>${p.username}${p.id===creator? " (creator)" : ""}</span>`;
    if (creator === myId && p.id !== myId) {
      const btn = document.createElement("button");
      btn.className = "kick";
      btn.textContent = "Kick";
      btn.onclick = () => {
        ws.send(JSON.stringify({ type: "kick", targetId: p.id }));
      };
      li.appendChild(btn);
    }
    participantsList.appendChild(li);
  });
}

function renderSearchResults(results) {
  searchResults.innerHTML = "";
  results.forEach(r => {
    const li = document.createElement("li");
    li.textContent = `${r.username} ${r.channel ? `(in ${r.channel})` : ""}`;
    searchResults.appendChild(li);
  });
}

function renderCurrentChannel() {
  currentChannelLabel.textContent = currentChannel ? `# ${currentChannel}` : "Not connected";
  creatorIndicator.textContent = creatorId ? (creatorId === myId ? "You are creator" : "") : "";
}

function clearMessages() { messages.innerHTML = ""; }

/* debounce helper */
function debounce(fn, wait) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), wait); };
}

/* basic ping to keep connection alive */
setInterval(() => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "noop" }));
}, 25000);
