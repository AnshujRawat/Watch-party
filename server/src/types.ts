export type Role = 'host' | 'moderator' | 'participant';

export type PlayState = 'playing' | 'paused';

export interface ParticipantDTO {
  userId: string;
  username: string;
  role: Role;
}

export interface SyncStatePayload {
  playState: PlayState;
  currentTime: number;
  videoId: string | null;
  serverTime: number;
}

export interface ControlRequest {
  userId: string;
  username: string;
  requestedAt: number;
}

export interface ChatMessagePayload {
  userId: string;
  username: string;
  text: string;
  sentAt: number;
}

export interface ErrorPayload {
  code: string;
  message: string;
}
