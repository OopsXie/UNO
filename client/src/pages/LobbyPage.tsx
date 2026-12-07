import { socket } from '../socket';
import { Player, RoomState } from '../types';

interface Props {
  me: Player;
  room: RoomState;
}

/** 根据昵称生成固定的头像底色 */
function colorFromName(name: string): string {
  const colors = [
    'bg-red-500',
    'bg-yellow-500',
    'bg-green-500',
    'bg-blue-500',
    'bg-purple-500',
    'bg-pink-500',
    'bg-indigo-500',
    'bg-teal-500',
  ];
  let hash = 0;
  for (const ch of name) {
    hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  }
  return colors[hash % colors.length];
}

/**
 * 二级页面：房间大厅
 * 圆桌布局、玩家头像、房主标识
 */
export default function LobbyPage({ me, room }: Props) {
  const n = room.players.length;
  const radius = 150;

  const handleLeave = () => {
    socket.emit('leave');
    socket.disconnect();
    window.location.reload();
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-slate-900 to-slate-800 text-white">
      {/* 固定功能入口（左上角） */}
      <div className="absolute left-4 top-4 flex items-center gap-2">
        <button
          title="摸鱼模式"
          className="rounded-lg border border-white/10 bg-white/10 px-3 py-1.5 transition hover:bg-white/20"
        >
          😈
        </button>
        <button
          onClick={handleLeave}
          className="rounded-lg border border-white/10 bg-white/10 px-3 py-1.5 transition hover:bg-white/20"
        >
          退出房间
        </button>
        <button className="rounded-lg border border-white/10 bg-white/10 px-3 py-1.5 transition hover:bg-white/20">
          规则
        </button>
      </div>

      <h1 className="mb-8 text-3xl font-bold">房间大厅</h1>

      {/* 圆桌区域 */}
      <div className="relative h-[440px] w-[440px]">
        {/* 中央区域 */}
        <div className="absolute left-1/2 top-1/2 flex h-40 w-40 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border-2 border-white/20 bg-white/5">
          <div className="text-3xl font-black text-yellow-400">UNO</div>
          <div className="mt-1 text-sm text-slate-300">
            {room.players.length}/{room.maxPlayers}
          </div>
        </div>

        {/* 玩家头像环绕分布 */}
        {room.players.map((p, i) => {
          const angle = (i / Math.max(n, 1)) * 2 * Math.PI - Math.PI / 2;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          return (
            <div
              key={p.id}
              className="absolute left-1/2 top-1/2 flex flex-col items-center"
              style={{
                transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`,
              }}
            >
              <div className="relative">
                <div
                  className={`flex h-16 w-16 items-center justify-center rounded-full text-2xl font-bold ${colorFromName(p.nickname)}`}
                >
                  {p.nickname[0]}
                </div>
                {p.isHost && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 text-xl">
                    👑
                  </span>
                )}
              </div>
              <div className="mt-1 max-w-24 truncate text-sm">
                {p.nickname}
                {p.id === me.id ? '（我）' : ''}
              </div>
            </div>
          );
        })}
      </div>

      {/* 房主操作区 */}
      {me.isHost ? (
        <button
          disabled={room.players.length < 2}
          className="mt-8 rounded-lg bg-red-600 px-8 py-2.5 font-bold transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          开始游戏
        </button>
      ) : (
        <p className="mt-8 text-slate-400">等待房主开始游戏...</p>
      )}
    </div>
  );
}
