import { useState } from 'react';

/**
 * 一级页面：进入页面
 * 输入昵称 → 加入房间
 */
export default function JoinPage() {
  const [nickname, setNickname] = useState('');

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-slate-900 to-slate-800 text-white">
      <h1 className="mb-2 text-5xl font-black tracking-widest text-yellow-400">
        UNO LAN
      </h1>
      <p className="mb-8 text-slate-300">局域网联机 UNO 游戏</p>

      <div className="w-80 rounded-2xl border border-white/10 bg-white/10 p-6 backdrop-blur">
        <label htmlFor="nickname" className="mb-2 block text-sm text-slate-200">
          游戏昵称
        </label>
        <input
          id="nickname"
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          maxLength={12}
          placeholder="输入昵称"
          className="mb-4 w-full rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-white placeholder-slate-400 outline-none transition focus:border-yellow-400"
        />
        <button
          disabled={!nickname.trim()}
          className="w-full rounded-lg bg-red-600 py-2 font-bold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          加入房间
        </button>
        <p className="mt-4 text-center text-xs text-slate-400">
          仅需输入昵称，无需注册登录
        </p>
      </div>
    </div>
  );
}
