export type Role = 'host' | 'moderator' | 'participant';

export type PlayState = 'playing' | 'paused';

export interface Participant {
  userId: string;
  username: string;
  role: Role;
}

export interface SyncState {
  playState: PlayState;
  currentTime: number;
  videoId: string | null;
  serverTime: number;
}

export interface ControlRequest {
  userId: string;
  username: string;
  requestedAt: number;
  status?: 'pending' | 'approved' | 'denied';
}

export interface ChatMessage {
  userId: string;
  username: string;
  text: string;
  sentAt: number;
}

export interface RoomSession {
  roomId: string;
  userId: string;
  username: string;
  role: Role;
  hostId: string;
  participants: Participant[];
  syncState: SyncState;
}
