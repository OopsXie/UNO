'use strict';

/**
 * UNO LAN 服务器（服务器权威）
 * - Express 托管 public/ 静态页面
 * - ws 实现 WebSocket 实时通信
 * - 唯一房间 + 玩家管理 + 房主机制
 * - 全部游戏状态由 UnoGame 引擎维护，客户端只上报意图、接收状态渲染
 */

const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { UnoGame, COLORS, MAX_PLAYERS, NICKNAME_MAX_LENGTH } = require('./uno');

const PORT = Number(process.env.PORT) || 3000;

/** 获取局域网 IPv4 地址 */
function getLanAddresses() {
  const result = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) result.push(net.address);
    }
  }
  return result;
}

// ==================== Express 托管静态页面 ====================

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/health', (_req, res) => res.json({ status: 'ok', name: 'UNO LAN' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// ==================== 房间与游戏状态 ====================

/** 大厅玩家列表（唯一房间，按加入顺序） */
let lobbyPlayers = [];
/** 当前游戏实例（lobby 阶段为 null） */
let game = null;

function getRoomState() {
  return {
    type: 'roomUpdate',
    players: lobbyPlayers.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      isHost: p.isHost,
      connected: p.connected,
      isSpectator: !!(game && !game.getPlayer(p.id)),
    })),
    maxPlayers: MAX_PLAYERS,
    phase: game ? game.phase : 'lobby',
  };
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function sendError(ws, message) {
  send(ws, { type: 'error', message });
}

/** 广播大厅状态 */
function broadcastRoom() {
  const msg = JSON.stringify(getRoomState());
  for (const p of lobbyPlayers) {
    if (p.ws.readyState === 1) p.ws.send(msg);
  }
}

/** 广播游戏状态（每个玩家各自视角） */
function broadcastGameState() {
  if (!game) return;
  for (const p of lobbyPlayers) {
    if (p.connected && p.ws && p.ws.readyState === 1) {
      const state = game.getStateFor(p.id);
      state.isSpectator = !game.getPlayer(p.id);
      state.spectators = lobbyPlayers.filter((x) => !game.getPlayer(x.id)).map((x) => ({ id: x.id, nickname: x.nickname, connected: x.connected }));
      p.ws.send(JSON.stringify(state));
    }
  }
}

/** 给指定玩家发送 revealHand（质疑展示手牌） */
function sendReveal(ws, reveal) {
  send(ws, { type: 'revealHand', ...reveal });
}

/** 房主转移到下一位在线玩家 */
function reassignHost() {
  const first = lobbyPlayers.find((p) => p.connected);
  if (first && !lobbyPlayers.some((p) => p.isHost)) first.isHost = true;
  if (game) {
    for (const gp of game.players) {
      const lp = lobbyPlayers.find((p) => p.id === gp.id);
      gp.isHost = !!lp?.isHost;
    }
  }
}

// ==================== 游戏启动 ====================

function startGame() {
  const players = lobbyPlayers
    .filter((p) => p.connected && (!game || game.phase !== 'playing'))
    .map((p) => ({ id: p.id, nickname: p.nickname, isHost: p.isHost }));
  if (players.length < 2) return { ok: false, error: '至少 2 人才能开始' };

  game = new UnoGame(players);
  const r = game.start();
  if (!r.ok) return r;
  broadcastGameState();
  broadcastRoom();
  return { ok: true };
}

// ==================== WebSocket 连接 ====================

wss.on('connection', (ws) => {
  ws.id = null;
  ws.isHost = false;
  ws.connected = true;
  ws.nickname = null;
  send(ws, { type: 'welcome' });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    handleMessage(ws, msg);
  });

  ws.on('close', () => {
    const p = lobbyPlayers.find((x) => x.id === ws.id);
    // 旧连接延迟关闭时，不能把已经重连的新连接标记为离线。
    if (!p || p.ws !== ws) return;
    p.connected = false;
    if (p.isHost) {
      p.isHost = false;
      reassignHost();
    }
    const gp = game?.getPlayer(p.id);
    if (gp) gp.connected = false;
    broadcastRoom();
    broadcastGameState();
  });
});

// ==================== 消息路由 ====================

function handleMessage(ws, msg) {
  const { type } = msg;

  switch (type) {
    case 'resume': {
      const token = String(msg.token || '');
      const player = lobbyPlayers.find((p) => p.resumeToken === token);
      if (!player) return sendError(ws, '重连凭证无效，请重新输入昵称加入房间');
      if (player.ws && player.ws !== ws && player.ws.readyState === 1) {
        try { player.ws.close(4001, 'reconnected elsewhere'); } catch {}
      }
      player.ws = ws;
      player.connected = true;
      ws.id = player.id;
      ws.nickname = player.nickname;
      const gp = game?.getPlayer(player.id);
      if (gp) gp.connected = true;
      send(ws, { type: 'joined', player: { id: player.id, nickname: player.nickname, isHost: player.isHost }, resumeToken: player.resumeToken, resumed: true });
      broadcastRoom();
      broadcastGameState();
      break;
    }

    case 'join': {
      const nickname = String(msg.nickname || '').trim();
      if (!nickname) return sendError(ws, '昵称不能为空');
      if (nickname.length > NICKNAME_MAX_LENGTH) return sendError(ws, `昵称不能超过 ${NICKNAME_MAX_LENGTH} 个字符`);
      if (lobbyPlayers.some((p) => p.nickname === nickname)) return sendError(ws, '该昵称已被使用，请换一个');

      const isSpectator = !!(game && game.phase === 'playing');
      if (lobbyPlayers.length >= MAX_PLAYERS) return sendError(ws, '房间座位已满，暂时无法加入');

      const player = {
        id: crypto.randomUUID(),
        nickname,
        resumeToken: crypto.randomBytes(32).toString('hex'),
        isHost: !isSpectator && !lobbyPlayers.some((p) => p.isHost),
        connected: true,
        ws,
      };
      ws.id = player.id;
      ws.nickname = nickname;
      lobbyPlayers.push(player);

      send(ws, { type: 'joined', player: { id: player.id, nickname, isHost: player.isHost, isSpectator }, resumeToken: player.resumeToken, isSpectator });
      broadcastRoom();
      broadcastGameState();
      console.log(`[${isSpectator ? '观战加入' : '加入'}] ${nickname}（当前 ${lobbyPlayers.filter((p) => p.connected).length} 人在线）`);
      break;
    }
    case 'leave': {
      const idx = lobbyPlayers.findIndex((p) => p.id === ws.id);
      if (idx === -1) break;
      const [left] = lobbyPlayers.splice(idx, 1);
      const gp = game?.getPlayer(left.id);
      // 对局中离开：保留该玩家本局座位并标记离线，下一局不再加入。
      if (gp && game.phase === 'playing') gp.connected = false;
      if (left.isHost) reassignHost();
      broadcastRoom();
      broadcastGameState();
      console.log(`[离开] ${left.nickname}`);
      break;
    }

    case 'start': {
      if (!ws.isHost && !lobbyPlayers.find((p) => p.id === ws.id)?.isHost) {
        return sendError(ws, '只有房主才能开始游戏');
      }
      if (game?.phase === 'playing') return sendError(ws, '本局尚未结束');
      const r = startGame();
      if (!r.ok) sendError(ws, r.error);
      break;
    }

    case 'nextRound': {
      if (!lobbyPlayers.find((p) => p.id === ws.id)?.isHost) {
        return sendError(ws, '只有房主才能开始下一局');
      }
      if (!game || game.phase !== 'ended') return sendError(ws, '本局尚未结束');
      const r = startGame();
      if (!r.ok) sendError(ws, r.error);
      break;
    }

    case 'play':
      handlePlay(ws, msg);
      break;

    case 'draw':
      handleDraw(ws);
      break;

    case 'pass':
      handlePass(ws);
      break;

    case 'chooseColor':
      handleChooseColor(ws, msg);
      break;

    case 'uno':
      handleUno(ws);
      break;

    case 'catchUno':
      handleCatchUno(ws, msg);
      break;

    case 'challenge':
      handleChallenge(ws);
      break;

    case 'acceptChallenge':
      handleAcceptChallenge(ws);
      break;

    default:
      break;
  }
}

function ensureGame(ws) {
  if (!game) {
    sendError(ws, '游戏未开始');
    return false;
  }
  if (!game.getPlayer(ws.id)) { sendError(ws, '观战玩家不能参与本局，请等待下一局'); return false; }
  return true;
}

function handlePlay(ws, msg) {
  if (!ensureGame(ws)) return;
  const r = game.play(ws.id, msg.cardId, msg.color);
  if (!r.ok) {
    sendError(ws, r.error);
    return;
  }
  broadcastGameState();
  broadcastRoom();
}

function handleDraw(ws) {
  if (!ensureGame(ws)) return;
  const r = game.draw(ws.id);
  if (!r.ok) {
    sendError(ws, r.error);
    return;
  }
  broadcastGameState();
}

function handlePass(ws) {
  if (!ensureGame(ws)) return;
  const r = game.pass(ws.id);
  if (!r.ok) {
    sendError(ws, r.error);
    return;
  }
  broadcastGameState();
}

function handleChooseColor(ws, msg) {
  if (!ensureGame(ws)) return;
  const r = game.chooseColor(ws.id, msg.color);
  if (!r.ok) {
    sendError(ws, r.error);
    return;
  }
  broadcastGameState();
}

function handleUno(ws) {
  if (!ensureGame(ws)) return;
  const r = game.callUno(ws.id);
  if (!r.ok) {
    sendError(ws, r.error);
    return;
  }
  broadcastGameState();
}

function handleCatchUno(ws, msg) {
  if (!ensureGame(ws)) return;
  const r = game.catchUno(ws.id, msg.targetId);
  if (!r.ok) {
    sendError(ws, r.error);
    return;
  }
  broadcastGameState();
}

function handleChallenge(ws) {
  if (!ensureGame(ws)) return;
  const r = game.challenge(ws.id);
  if (!r.ok) {
    sendError(ws, r.error);
    return;
  }
  if (r.reveal) sendReveal(ws, r.reveal);
  broadcastGameState();
}

function handleAcceptChallenge(ws) {
  if (!ensureGame(ws)) return;
  const r = game.acceptChallenge(ws.id);
  if (!r.ok) {
    sendError(ws, r.error);
    return;
  }
  broadcastGameState();
}

// ==================== 定时器：回合超时自动摸牌 ====================

setInterval(() => {
  if (!game || game.phase !== 'playing') return;
  if (!game.turnDeadline || Date.now() < game.turnDeadline) return;

  const player = game.currentPlayer;
  if (!player) return;

  // 离线玩家超时自动处理，避免等待选色、质疑或刚摸牌状态卡死。
  if (game.pendingColor === player.id) {
    game.chooseColor(player.id, COLORS[Math.floor(Math.random() * COLORS.length)]);
    broadcastGameState();
    return;
  }
  if (game.pendingChallenge && game.pendingChallenge.challengerId === player.id) {
    game.acceptChallenge(player.id);
    broadcastGameState();
    return;
  }
  if (game.awaitingDrawPlay === player.id) {
    game.pass(player.id);
    broadcastGameState();
    return;
  }
  const r = game.draw(player.id);
  if (r.ok && r.canPlayDrawn) {
    const card = player.hand.find((c) => c.id === game.lastDrawnCardId);
    if (card) {
      const color = card.color || COLORS[0];
      game.play(player.id, card.id, color);
    }
  }
  broadcastGameState();
}, 1000);

// ==================== 启动 ====================

server.listen(PORT, () => {
  console.log('==========================================');
  console.log('  UNO LAN 服务已启动');
  console.log('==========================================');
  console.log(`  本机访问:     http://localhost:${PORT}`);
  for (const addr of getLanAddresses()) {
    console.log(`  局域网访问:   http://${addr}:${PORT}`);
  }
  console.log('==========================================');
});
