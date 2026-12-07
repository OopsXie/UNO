import express from 'express';
import { createServer } from 'http';
import { Server, Socket } from 'socket.io';
import cors from 'cors';
import { networkInterfaces } from 'os';
import {
  MAX_PLAYERS,
  NICKNAME_MAX_LENGTH,
  Player,
  RoomState,
  JoinResult,
} from './types';

const PORT = Number(process.env.PORT) || 3000;

/** 获取本机所有局域网 IPv4 地址 */
function getLanAddresses(): string[] {
  const result: string[] = [];
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        result.push(net.address);
      }
    }
  }
  return result;
}

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', name: 'UNO LAN' });
});

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*' },
});

/** 唯一房间的玩家列表 */
const players: Player[] = [];

function getRoomState(): RoomState {
  return { players: [...players], maxPlayers: MAX_PLAYERS };
}

/** 处理玩家离开（主动 leave 或断线） */
function handleLeave(socket: Socket) {
  const idx = players.findIndex((p) => p.id === socket.id);
  if (idx === -1) return;

  const [left] = players.splice(idx, 1);
  // 房主离开后，转移给下一位在线玩家
  if (left.isHost && players.length > 0) {
    players[0].isHost = true;
  }

  io.emit('roomUpdate', getRoomState());
  console.log(`[离开] ${left.nickname} 离开房间（当前 ${players.length} 人）`);
}

io.on('connection', (socket) => {
  console.log(`[连接] 玩家接入: ${socket.id}`);

  // 加入房间
  socket.on('join', (rawNickname: unknown, callback?: (r: JoinResult) => void) => {
    if (typeof rawNickname !== 'string') {
      callback?.({ ok: false, error: '昵称格式不正确' });
      return;
    }

    const nickname = rawNickname.trim();
    if (!nickname) {
      callback?.({ ok: false, error: '昵称不能为空' });
      return;
    }
    if (nickname.length > NICKNAME_MAX_LENGTH) {
      callback?.({ ok: false, error: `昵称不能超过 ${NICKNAME_MAX_LENGTH} 个字符` });
      return;
    }
    if (players.some((p) => p.nickname === nickname)) {
      callback?.({ ok: false, error: '该昵称已被使用，请换一个' });
      return;
    }
    if (players.length >= MAX_PLAYERS) {
      callback?.({ ok: false, error: '房间已满，暂时无法加入' });
      return;
    }

    const player: Player = {
      id: socket.id,
      nickname,
      isHost: players.length === 0,
      joinedAt: Date.now(),
    };
    players.push(player);
    socket.data.nickname = nickname;

    callback?.({ ok: true, player, room: getRoomState() });
    io.emit('roomUpdate', getRoomState());
    console.log(`[加入] ${nickname} 加入房间（当前 ${players.length} 人）`);
  });

  // 主动离开房间
  socket.on('leave', () => {
    handleLeave(socket);
  });

  socket.on('disconnect', () => {
    handleLeave(socket);
  });
});

httpServer.listen(PORT, () => {
  console.log('==========================================');
  console.log('  UNO LAN 服务已启动');
  console.log('==========================================');
  console.log(`  本机访问:     http://localhost:${PORT}`);
  for (const addr of getLanAddresses()) {
    console.log(`  局域网访问:   http://${addr}:${PORT}`);
  }
  console.log('==========================================');
});
