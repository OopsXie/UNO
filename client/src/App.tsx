import { useEffect, useState } from 'react';
import { socket } from './socket';
import JoinPage from './pages/JoinPage';
import LobbyPage from './pages/LobbyPage';
import { Player, RoomState } from './types';

export default function App() {
  const [me, setMe] = useState<Player | null>(null);
  const [room, setRoom] = useState<RoomState | null>(null);

  useEffect(() => {
    const onRoomUpdate = (r: RoomState) => setRoom(r);
    socket.on('roomUpdate', onRoomUpdate);
    return () => {
      socket.off('roomUpdate', onRoomUpdate);
    };
  }, []);

  if (!me || !room) {
    return (
      <JoinPage
        onJoined={(player, r) => {
          setMe(player);
          setRoom(r);
        }}
      />
    );
  }

  return <LobbyPage me={me} room={room} />;
}
