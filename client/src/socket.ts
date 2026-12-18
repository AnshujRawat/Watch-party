import { io, Socket } from 'socket.io-client';

const serverUrl =
  (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim() ||
  'http://localhost:3001';

export const socket: Socket = io(serverUrl, {
  autoConnect: true,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
});
