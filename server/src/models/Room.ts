import { Server } from 'socket.io';
import { RoomError } from '../errors';
import {
  ChatMessagePayload,
  ControlRequest,
  ParticipantDTO,
  PlayState,
  Role,
  SyncStatePayload,
} from '../types';
import { Participant } from './Participant';

export class Room {
  readonly id: string;
  hostId: string;
  readonly participants = new Map<string, Participant>();
  currentVideoId: string | null = null;
  playState: PlayState = 'paused';
  currentTime = 0;
  lastUpdatedAt: number = Date.now();
  readonly pendingRequests = new Map<string, ControlRequest>();
  emptySince: number | null = null;

  private readonly io: Server;

  constructor(id: string, host: Participant, io: Server) {
    this.id = id;
    this.hostId = host.userId;
    this.io = io;
    this.participants.set(host.userId, host);
  }

  addParticipant(participant: Participant): void {
    this.participants.set(participant.userId, participant);
    this.emptySince = null;
  }

  removeParticipant(userId: string): {
    removed: Participant | undefined;
    newHostId: string | null;
  } {
    const removed = this.participants.get(userId);
    if (!removed) {
      return { removed: undefined, newHostId: null };
    }

    this.participants.delete(userId);
    this.pendingRequests.delete(userId);

    if (this.participants.size === 0) {
      this.emptySince = Date.now();
      return { removed, newHostId: null };
    }

    let newHostId: string | null = null;
    if (userId === this.hostId) {
      const nextHost = this.pickNextHost();
      if (nextHost) {
        nextHost.role = 'host';
        this.hostId = nextHost.userId;
        this.pendingRequests.delete(nextHost.userId);
        newHostId = nextHost.userId;
      }
    }

    return { removed, newHostId };
  }

  setRole(
    actorId: string,
    targetUserId: string,
    role: Exclude<Role, 'host'>
  ): void {
    if (actorId !== this.hostId) {
      throw new RoomError('FORBIDDEN', 'Only the host can assign roles.');
    }
    const target = this.participants.get(targetUserId);
    if (!target) {
      throw new RoomError('NOT_FOUND', 'Participant not found.');
    }
    if (targetUserId === this.hostId) {
      throw new RoomError('FORBIDDEN', 'Cannot change the host role.');
    }

    target.role = role;
    if (role === 'moderator') {
      this.pendingRequests.delete(targetUserId);
    }
    this.broadcastRoleAssigned();
  }

  transferHost(actorId: string, targetUserId: string): void {
    if (actorId !== this.hostId) {
      throw new RoomError('FORBIDDEN', 'Only the host can transfer host.');
    }
    if (actorId === targetUserId) {
      throw new RoomError('INVALID_ACTION', 'You are already the host.');
    }
    const currentHost = this.participants.get(actorId);
    const target = this.participants.get(targetUserId);
    if (!currentHost || !target) {
      throw new RoomError('NOT_FOUND', 'Participant not found.');
    }

    currentHost.role = 'moderator';
    target.role = 'host';
    this.hostId = targetUserId;
    this.pendingRequests.delete(targetUserId);
    this.broadcastRoleAssigned();
  }

  kickParticipant(actorId: string, targetUserId: string): Participant {
    if (actorId !== this.hostId) {
      throw new RoomError('FORBIDDEN', 'Only the host can remove people.');
    }
    if (targetUserId === this.hostId) {
      throw new RoomError('FORBIDDEN', 'The host cannot be removed.');
    }
    const target = this.participants.get(targetUserId);
    if (!target) {
      throw new RoomError('NOT_FOUND', 'Participant not found.');
    }

    this.participants.delete(targetUserId);
    this.pendingRequests.delete(targetUserId);
    if (this.participants.size === 0) {
      this.emptySince = Date.now();
    }

    this.emitToSocket(target.socketId, 'participant_removed', {
      roomId: this.id,
      userId: target.userId,
      message: 'You were removed from the room by the host.',
    });
    this.broadcast('user_left', {
      userId: target.userId,
      username: target.username,
      participants: this.getParticipantsDTO(),
      pendingRequests: this.getPendingRequests(),
    });

    return target;
  }

  canControl(userId: string): boolean {
    const participant = this.participants.get(userId);
    if (!participant) return false;
    return participant.role === 'host' || participant.role === 'moderator';
  }

  applyPlay(actorId: string): void {
    this.assertCanControl(actorId);
    const now = Date.now();
    // Advance stored position before resetting timestamp so continuous play stays exact.
    this.currentTime = this.getComputedTime(now);
    this.lastUpdatedAt = now;
    this.playState = 'playing';
    this.broadcastSyncState();
  }

  applyPause(actorId: string): void {
    this.assertCanControl(actorId);
    const now = Date.now();
    this.currentTime = this.getComputedTime(now);
    this.lastUpdatedAt = now;
    this.playState = 'paused';
    this.broadcastSyncState();
  }

  applySeek(actorId: string, time: number): void {
    this.assertCanControl(actorId);
    const now = Date.now();
    this.currentTime = Math.max(0, time);
    this.lastUpdatedAt = now;
    this.broadcastSyncState();
  }

  applyChangeVideo(actorId: string, videoId: string): void {
    this.assertCanControl(actorId);
    const now = Date.now();
    this.currentVideoId = videoId;
    this.currentTime = 0;
    this.playState = 'paused';
    this.lastUpdatedAt = now;
    this.broadcastSyncState();
  }

  requestControl(actorId: string): ControlRequest {
    const participant = this.participants.get(actorId);
    if (!participant) {
      throw new RoomError('NOT_FOUND', 'Participant not found.');
    }
    if (this.canControl(actorId)) {
      throw new RoomError('INVALID_ACTION', 'You already have playback control.');
    }
    if (this.pendingRequests.has(actorId)) {
      throw new RoomError('REQUEST_PENDING', 'Your control request is already pending.');
    }

    const request: ControlRequest = {
      userId: participant.userId,
      username: participant.username,
      requestedAt: Date.now(),
    };
    this.pendingRequests.set(actorId, request);

    this.broadcastToControllers('control_request', {
      ...request,
      status: 'pending',
      pendingRequests: this.getPendingRequests(),
    });

    return request;
  }

  respondControl(actorId: string, targetUserId: string, approve: boolean): void {
    if (!this.canControl(actorId)) {
      throw new RoomError(
        'FORBIDDEN',
        'Only the host or a moderator can respond to requests.'
      );
    }
    const request = this.pendingRequests.get(targetUserId);
    if (!request) {
      throw new RoomError('NOT_FOUND', 'No pending request for that user.');
    }

    this.pendingRequests.delete(targetUserId);
    const target = this.participants.get(targetUserId);

    if (approve && target) {
      target.role = 'moderator';
      this.broadcastRoleAssigned();
    }

    const payload = {
      ...request,
      status: approve ? 'approved' : 'denied',
      pendingRequests: this.getPendingRequests(),
    };
    this.broadcastToControllers('control_request', payload);
    if (target) {
      this.emitToSocket(target.socketId, 'control_request', payload);
    }
  }

  sendChatMessage(actorId: string, text: string): void {
    const participant = this.participants.get(actorId);
    if (!participant) {
      throw new RoomError('NOT_FOUND', 'Participant not found.');
    }
    const message: ChatMessagePayload = {
      userId: participant.userId,
      username: participant.username,
      text,
      sentAt: Date.now(),
    };
    this.broadcast('chat_message', message);
  }

  getComputedTime(now: number = Date.now()): number {
    if (this.playState === 'playing') {
      const elapsedSeconds = Math.max(0, (now - this.lastUpdatedAt) / 1000);
      return Math.max(0, this.currentTime + elapsedSeconds);
    }
    return Math.max(0, this.currentTime);
  }

  getSnapshot(): SyncStatePayload {
    const now = Date.now();
    return {
      playState: this.playState,
      currentTime: this.getComputedTime(now),
      videoId: this.currentVideoId,
      serverTime: now,
    };
  }

  getParticipantsDTO(): ParticipantDTO[] {
    return Array.from(this.participants.values()).map((p) => p.toDTO());
  }

  getPendingRequests(): ControlRequest[] {
    return Array.from(this.pendingRequests.values());
  }

  broadcastSyncState(): void {
    this.broadcast('sync_state', this.getSnapshot());
  }

  broadcastRoleAssigned(): void {
    this.broadcast('role_assigned', {
      hostId: this.hostId,
      participants: this.getParticipantsDTO(),
      pendingRequests: this.getPendingRequests(),
    });
  }

  broadcast(event: string, payload: unknown): void {
    this.io.to(this.id).emit(event, payload);
  }

  broadcastToControllers(event: string, payload: unknown): void {
    for (const participant of this.participants.values()) {
      if (this.canControl(participant.userId)) {
        this.emitToSocket(participant.socketId, event, payload);
      }
    }
  }

  emitToSocket(socketId: string, event: string, payload: unknown): void {
    this.io.to(socketId).emit(event, payload);
  }

  private assertCanControl(userId: string): void {
    if (!this.canControl(userId)) {
      throw new RoomError(
        'FORBIDDEN',
        'Only the host or a moderator can control playback.'
      );
    }
  }

  private pickNextHost(): Participant | undefined {
    for (const participant of this.participants.values()) {
      if (participant.role === 'moderator') {
        return participant;
      }
    }
    return this.participants.values().next().value;
  }
}
