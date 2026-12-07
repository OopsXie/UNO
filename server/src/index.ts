import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { networkInterfaces } from 'os';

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

// 健康检查接口
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', name: 'UNO LAN' });
});

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*' },
});

// 基础 Socket 连接处理（游戏逻辑后续补充）
io.on('connection', (socket) => {
  console.log(`[连接] 玩家接入: ${socket.id}`);

  socket.on('disconnect', (reason) => {
    console.log(`[断开] 玩家离开: ${socket.id} (${reason})`);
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
