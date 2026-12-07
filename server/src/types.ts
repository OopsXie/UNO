/** 玩家信息 */
export interface Player {
  /** socket.id，作为玩家唯一标识 */
  id: string;
  nickname: string;
  isHost: boolean;
  joinedAt: number;
}

/** 房间状态（唯一房间） */
export interface RoomState {
  players: Player[];
  maxPlayers: number;
}

/** 房间最大人数 */
export const MAX_PLAYERS = 10;
/** 昵称最大长度 */
export const NICKNAME_MAX_LENGTH = 12;

/** 加入房间的回调结果 */
export interface JoinResult {
  ok: boolean;
  error?: string;
  player?: Player;
  room?: RoomState;
}
