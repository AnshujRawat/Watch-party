import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { socket } from '../socket';
import { Participant, Role, RoomSession, SyncState } from '../types';
import { extractRoomCode } from '../youtube';
import styles from './HomePage.module.css';

interface RoomResponsePayload {
  roomId: string;
  userId: string;
  role: Role;
  hostId: string;
  participants: Participant[];
  syncState: SyncState;
}

const USERNAME_STORAGE_KEY = 'watchparty_username';

export function HomePage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState(
    () => sessionStorage.getItem(USERNAME_STORAGE_KEY) || ''
  );
  const [roomInput, setRoomInput] = useState('');
  const [pendingAction, setPendingAction] = useState<'create' | 'join' | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onRoomCreated = (payload: RoomResponsePayload) => {
      const cleanName = username.trim();
      sessionStorage.setItem(USERNAME_STORAGE_KEY, cleanName);
      setPendingAction(null);
      const session: RoomSession = {
        ...payload,
        username: cleanName,
      };
      navigate(`/room/${payload.roomId}`, { state: { session } });
    };

    const onRoomJoined = (payload: RoomResponsePayload) => {
      const cleanName = username.trim();
      sessionStorage.setItem(USERNAME_STORAGE_KEY, cleanName);
      setPendingAction(null);
      const session: RoomSession = {
        ...payload,
        username: cleanName,
      };
      navigate(`/room/${payload.roomId}`, { state: { session } });
    };

    const onError = (err: { code: string; message: string }) => {
      setPendingAction(null);
      setError(err.message);
    };

    socket.on('room_created', onRoomCreated);
    socket.on('room_joined', onRoomJoined);
    socket.on('error', onError);

    return () => {
      socket.off('room_created', onRoomCreated);
      socket.off('room_joined', onRoomJoined);
      socket.off('error', onError);
    };
  }, [navigate, username]);

  const handleCreateRoom = () => {
    const cleanName = username.trim();
    if (!cleanName) {
      setError('Enter your name first.');
      return;
    }
    setError(null);
    setPendingAction('create');
    socket.emit('create_room', { username: cleanName });
  };

  const handleJoinRoom = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = username.trim();
    if (!cleanName) {
      setError('Enter your name first.');
      return;
    }
    const roomId = extractRoomCode(roomInput);
    if (!roomId) {
      setError('Enter a room code or paste a room link.');
      return;
    }
    setError(null);
    setPendingAction('join');
    socket.emit('join_room', { roomId, username: cleanName });
  };

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <header className={styles.header}>
          <h1 className={styles.title}>WatchParty</h1>
          <p className={styles.subtitle}>
            Watch YouTube videos together in sync.
          </p>
        </header>

        <section className={styles.card}>
          <div className={styles.field}>
            <label htmlFor="username" className={styles.label}>
              Your name
            </label>
            <input
              id="username"
              type="text"
              className={styles.input}
              placeholder="Alex"
              maxLength={32}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>

          <button
            type="button"
            className={styles.primaryButton}
            disabled={pendingAction !== null}
            onClick={handleCreateRoom}
          >
            {pendingAction === 'create' ? 'Creating room...' : 'Create a room'}
          </button>

          <div className={styles.divider}>or join an existing room</div>

          <form onSubmit={handleJoinRoom} className={styles.field}>
            <label htmlFor="room-input" className={styles.label}>
              Room code or link
            </label>
            <input
              id="room-input"
              type="text"
              className={styles.input}
              placeholder="ABC123 or http://localhost:5173/room/ABC123"
              value={roomInput}
              onChange={(e) => setRoomInput(e.target.value)}
            />
            <button
              type="submit"
              className={styles.secondaryButton}
              disabled={pendingAction !== null}
            >
              {pendingAction === 'join' ? 'Joining...' : 'Join room'}
            </button>
          </form>

          {error && <p className={styles.error}>{error}</p>}
        </section>
      </div>
    </main>
  );
}
