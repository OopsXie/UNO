import { io, Socket } from 'socket.io-client';

/**
 * 全局 Socket 单例。
 * 同源连接，通过 Vite 代理转发到后端（/socket.io）。
 */
export const socket: Socket = io({
  autoConnect: false,
});
