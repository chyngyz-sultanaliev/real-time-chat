// server.js
import { WebSocketServer } from "ws";
import { randomUUID } from "crypto";

const PORT = 3000;
const wss = new WebSocketServer({ port: PORT });

// users: { userId -> { ws, username, channel } }
// channels: { name -> { creatorId, members:Set } }
const users = new Map();
const channels = new Map();

function safeSend(ws, obj) {
  try {
    ws.send(JSON.stringify(obj));
  } catch {}
}

function broadcastToChannel(channel, obj) {
  const ch = channels.get(channel);
  if (!ch) return;
  for (const id of ch.members) {
    const u = users.get(id);
    if (u?.ws?.readyState === u.ws.OPEN) {
      safeSend(u.ws, obj);
    }
  }
}

function updateParticipants(channel) {
  const ch = channels.get(channel);
  if (!ch) return;

  const parts = Array.from(ch.members)
    .map((id) => {
      const u = users.get(id);
      return u ? { id, username: u.username } : null;
    })
    .filter(Boolean);

  broadcastToChannel(channel, {
    type: "participants",
    channel,
    participants: parts,
    creatorId: ch.creatorId,
  });
}

// ------------------ SINGLE CONNECTION HANDLER ------------------
wss.on("connection", (ws) => {
  const userId = randomUUID();
  users.set(userId, { ws, username: null, channel: null });

  console.log("Client connected:", userId);

  safeSend(ws, { type: "welcome", userId });

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    const user = users.get(userId);
    if (!user) return;

    switch (msg.type) {
      case "register": {
        const username = String(msg.username || "").trim();
        if (!username)
          return safeSend(ws, { type: "error", message: "Empty username" });

        user.username = username;
        safeSend(ws, { type: "registered", userId, username });

        safeSend(ws, {
          type: "channels_list",
          channels: Array.from(channels.keys()),
        });

        break;
      }

      case "noop": {
        break;
bun       }

      // ------------------- CREATE CHANNEL -------------------
      case "create_channel": {
        const channel = String(msg.channel || "").trim();
        if (!channel)
          return safeSend(ws, { type: "error", message: "Empty name" });
        if (channels.has(channel))
          return safeSend(ws, { type: "error", message: "Exists" });

        channels.set(channel, {
          creatorId: userId,
          members: new Set([userId]),
        });
        user.channel = channel;

        safeSend(ws, { type: "channel_created", channel, creatorId: userId });

        // broadcast channel list
        for (const [, u] of users)
          if (u.ws.readyState === u.ws.OPEN)
            safeSend(u.ws, {
              type: "channels_list",
              channels: Array.from(channels.keys()),
            });

        updateParticipants(channel);
        break;
      }

      // ------------------- JOIN CHANNEL -------------------
      case "join_channel": {
        const channel = msg.channel;
        const ch = channels.get(channel);
        if (!ch) return safeSend(ws, { type: "error", message: "Not found" });

        ch.members.add(userId);
        user.channel = channel;

        safeSend(ws, { type: "joined", channel, creatorId: ch.creatorId });
        broadcastToChannel(channel, {
          type: "message",
          from: "server",
          message: `${user.username} joined`,
        });

        updateParticipants(channel);
        break;
      }

      // ------------------- LEAVE CHANNEL -------------------
      case "leave_channel": {
        const channel = user.channel;
        if (!channel) return;

        const ch = channels.get(channel);
        if (!ch) return;

        ch.members.delete(userId);

        if (ch.members.size === 0) {
          channels.delete(channel);

          for (const [, u] of users)
            if (u.ws.readyState === u.ws.OPEN)
              safeSend(u.ws, {
                type: "channels_list",
                channels: Array.from(channels.keys()),
              });
        } else if (ch.creatorId === userId) {
          const next = ch.members.values().next().value;
          ch.creatorId = next;
          broadcastToChannel(channel, {
            type: "message",
            from: "server",
            message: "New creator assigned",
          });
        }

        user.channel = null;
        safeSend(ws, { type: "left", channel });
        updateParticipants(channel);
        break;
      }

      // ------------------- MESSAGE -------------------
      case "message": {
        const channel = user.channel;
        if (!channel)
          return safeSend(ws, { type: "error", message: "Not in channel" });

        const text = String(msg.text || "").trim();
        broadcastToChannel(channel, {
          type: "message",
          from: user.username,
          userId,
          text,
          time: Date.now(),
        });
        break;
      }

      // ------------------- SEARCH USERS -------------------
      case "search_users": {
        const q = String(msg.q || "").toLowerCase();
        const results = [];

        for (const [id, u] of users) {
          if (!u.username) continue;
          if (u.username.toLowerCase().includes(q))
            results.push({ id, username: u.username, channel: u.channel });
        }

        safeSend(ws, { type: "search_results", q: msg.q, results });
        break;
      }

      // ------------------- KICK -------------------
      case "kick": {
        const channel = user.channel;
        if (!channel)
          return safeSend(ws, { type: "error", message: "Not in channel" });

        const ch = channels.get(channel);
        if (!ch)
          return safeSend(ws, { type: "error", message: "Ch not found" });

        if (ch.creatorId !== userId)
          return safeSend(ws, {
            type: "error",
            message: "Only creator can kick",
          });

        const targetId = msg.targetId;
        if (!ch.members.has(targetId))
          return safeSend(ws, {
            type: "error",
            message: "User not in channel",
          });

        ch.members.delete(targetId);

        const target = users.get(targetId);
        if (target) {
          target.channel = null;
          safeSend(target.ws, { type: "kicked", by: user.username, channel });
        }

        broadcastToChannel(channel, {
          type: "message",
          from: "server",
          message: `${target.username} was kicked`,
        });
        updateParticipants(channel);
        break;
      }

      // ------------------- LIST CHANNELS -------------------
      case "list_channels": {
        safeSend(ws, {
          type: "channels_list",
          channels: Array.from(channels.keys()),
        });
        break;
      }

      default:
        safeSend(ws, { type: "error", message: "Unknown type" });
    }
  });

  // ------------------- CLOSE -------------------
  ws.on("close", () => {
    const u = users.get(userId);
    if (!u) return;

    const chName = u.channel;
    if (chName) {
      const ch = channels.get(chName);
      if (ch) {
        ch.members.delete(userId);

        if (ch.members.size === 0) {
          channels.delete(chName);

          for (const [, ux] of users)
            if (ux.ws.readyState === ux.ws.OPEN)
              safeSend(ux.ws, {
                type: "channels_list",
                channels: Array.from(channels.keys()),
              });
        } else if (ch.creatorId === userId) {
          const next = ch.members.values().next().value;
          ch.creatorId = next;
          broadcastToChannel(chName, {
            type: "message",
            from: "server",
            message: "New creator assigned",
          });
        }

        updateParticipants(chName);
      }
    }

    users.delete(userId);
    console.log("Disconnected:", userId);
  });
});

console.log(`WebSocket server running ws://localhost:${PORT}`);
