import crypto from 'crypto';
import { Server, Socket } from 'socket.io';
import { z, ZodSchema } from 'zod';
import { RoomError } from '../errors';
import { Participant } from '../models/Participant';
import { Room } from '../models/Room';
import { RoomManager } from '../services/RoomManager';

const MAX_PLAYBACK_EVENTS_PER_SEC = 10;
const RATE_WINDOW_MS = 1000;

const createRoomSchema = z.object({
  username: z
    .string()
    .trim()
    .min(1, 'Please enter your name.')
    .max(32, 'Name must be 32 characters or less.'),
});

const joinRoomSchema = z.object({
  roomId: z.string().trim().min(1, 'Room code is required.').max(16),
  username: z
    .string()
    .trim()
    .min(1, 'Please enter your name.')
    .max(32, 'Name must be 32 characters or less.'),
});

const seekSchema = z.object({
  time: z.number().finite().min(0, 'Seek time cannot be negative.').max(86400),
});

const changeVideoSchema = z.object({
  videoId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{11}$/, 'Invalid YouTube video ID.'),
});

const assignRoleSchema = z.object({
  userId: z.string().min(1),
  role: z.enum(['moderator', 'participant']),
});

const userIdSchema = z.object({
  userId: z.string().min(1),
});

const respondControlSchema = z.object({
  userId: z.string().min(1),
  approve: z.boolean(),
});

const chatMessageSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty.')
    .max(500, 'Message must be 500 characters or less.'),
});

interface SocketSessionData {
  roomId?: string;
  userId?: string;
  playbackTimestamps?: number[];
}

export class MessageHandler {
  private readonly io: Server;
  private readonly roomManager: RoomManager;

  constructor(io: Server, roomManager: RoomManager) {
    this.io = io;
    this.roomManager = roomManager;
  }

  register(): void {
    this.io.on('connection', (socket) => {
      this.attachSocketHandlers(socket);
    });
  }

  private attachSocketHandlers(socket: Socket): void {
    socket.on('create_room', (raw) => {
      this.runSafely(socket, () => {
        const data = this.parsePayload(createRoomSchema, raw);
        this.leaveCurrentRoom(socket);

        const { room, host } = this.roomManager.create(
          data.username,
          socket.id,
          this.io
        );
        this.bindSocketToRoom(socket, room.id, host.userId);
        socket.join(room.id);

        socket.emit('room_created', {
          roomId: room.id,
          userId: host.userId,
          role: host.role,
          hostId: room.hostId,
          participants: room.getParticipantsDTO(),
          syncState: room.getSnapshot(),
        });
      });
    });

    socket.on('join_room', (raw) => {
      this.runSafely(socket, () => {
        const data = this.parsePayload(joinRoomSchema, raw);
        const room = this.roomManager.get(data.roomId);
        if (!room) {
          throw new RoomError('ROOM_NOT_FOUND', 'Room not found.');
        }

        this.leaveCurrentRoom(socket);

        const userId = crypto.randomUUID();
        const participant = new Participant(
          socket.id,
          userId,
          data.username,
          'participant'
        );
        room.addParticipant(participant);
        this.bindSocketToRoom(socket, room.id, userId);
        socket.join(room.id);

        const participants = room.getParticipantsDTO();
        socket.emit('room_joined', {
          roomId: room.id,
          userId: participant.userId,
          role: participant.role,
          hostId: room.hostId,
          participants,
          syncState: room.getSnapshot(),
        });

        socket.to(room.id).emit('user_joined', {
          userId: participant.userId,
          username: participant.username,
          role: participant.role,
          participants,
        });
      });
    });

    socket.on('leave_room', () => {
      this.runSafely(socket, () => {
        this.leaveCurrentRoom(socket);
      });
    });

    socket.on('play', () => {
      this.runSafely(socket, () => {
        this.checkPlaybackRateLimit(socket);
        const { room, userId } = this.requireMembership(socket);
        room.applyPlay(userId);
      });
    });

    socket.on('pause', () => {
      this.runSafely(socket, () => {
        this.checkPlaybackRateLimit(socket);
        const { room, userId } = this.requireMembership(socket);
        room.applyPause(userId);
      });
    });

    socket.on('seek', (raw) => {
      this.runSafely(socket, () => {
        this.checkPlaybackRateLimit(socket);
        const data = this.parsePayload(seekSchema, raw);
        const { room, userId } = this.requireMembership(socket);
        room.applySeek(userId, data.time);
      });
    });

    socket.on('change_video', (raw) => {
      this.runSafely(socket, () => {
        this.checkPlaybackRateLimit(socket);
        const data = this.parsePayload(changeVideoSchema, raw);
        const { room, userId } = this.requireMembership(socket);
        room.applyChangeVideo(userId, data.videoId);
      });
    });

    socket.on('assign_role', (raw) => {
      this.runSafely(socket, () => {
        const data = this.parsePayload(assignRoleSchema, raw);
        const { room, userId } = this.requireMembership(socket);
        room.setRole(userId, data.userId, data.role);
      });
    });

    socket.on('remove_participant', (raw) => {
      this.runSafely(socket, () => {
        const data = this.parsePayload(userIdSchema, raw);
        const { room, userId } = this.requireMembership(socket);
        const removed = room.kickParticipant(userId, data.userId);
        const targetSocket = this.io.sockets.sockets.get(removed.socketId);
        if (targetSocket) {
          targetSocket.leave(room.id);
          this.clearSocketBinding(targetSocket);
        }
      });
    });

    socket.on('transfer_host', (raw) => {
      this.runSafely(socket, () => {
        const data = this.parsePayload(userIdSchema, raw);
        const { room, userId } = this.requireMembership(socket);
        room.transferHost(userId, data.userId);
      });
    });

    socket.on('request_control', () => {
      this.runSafely(socket, () => {
        const { room, userId } = this.requireMembership(socket);
        room.requestControl(userId);
      });
    });

    socket.on('respond_control', (raw) => {
      this.runSafely(socket, () => {
        const data = this.parsePayload(respondControlSchema, raw);
        const { room, userId } = this.requireMembership(socket);
        room.respondControl(userId, data.userId, data.approve);
      });
    });

    socket.on('chat_message', (raw) => {
      this.runSafely(socket, () => {
        const data = this.parsePayload(chatMessageSchema, raw);
        const { room, userId } = this.requireMembership(socket);
        room.sendChatMessage(userId, data.text);
      });
    });

    socket.on('disconnect', () => {
      this.leaveCurrentRoom(socket);
    });
  }

  private parsePayload<T>(schema: ZodSchema<T>, raw: unknown): T {
    const result = schema.safeParse(raw);
    if (!result.success) {
      const firstIssue = result.error.issues[0];
      throw new RoomError(
        'INVALID_PAYLOAD',
        firstIssue?.message ?? 'Invalid request payload.'
      );
    }
    return result.data;
  }

  private requireMembership(socket: Socket): { room: Room; userId: string } {
    const data = socket.data as SocketSessionData;
    if (!data.roomId || !data.userId) {
      throw new RoomError('NOT_IN_ROOM', 'Join a room first.');
    }
    const room = this.roomManager.get(data.roomId);
    if (!room || !room.participants.has(data.userId)) {
      this.clearSocketBinding(socket);
      throw new RoomError('ROOM_NOT_FOUND', 'Room no longer exists.');
    }
    return { room, userId: data.userId };
  }

  private leaveCurrentRoom(socket: Socket): void {
    const data = socket.data as SocketSessionData;
    const { roomId, userId } = data;
    if (!roomId || !userId) return;

    socket.leave(roomId);
    this.clearSocketBinding(socket);

    const room = this.roomManager.get(roomId);
    if (!room) return;

    const { removed, newHostId } = room.removeParticipant(userId);
    if (!removed) return;

    room.broadcast('user_left', {
      userId: removed.userId,
      username: removed.username,
      participants: room.getParticipantsDTO(),
      pendingRequests: room.getPendingRequests(),
    });

    if (newHostId) {
      room.broadcastRoleAssigned();
    }
  }

  private bindSocketToRoom(socket: Socket, roomId: string, userId: string): void {
    const data = socket.data as SocketSessionData;
    data.roomId = roomId;
    data.userId = userId;
  }

  private clearSocketBinding(socket: Socket): void {
    const data = socket.data as SocketSessionData;
    data.roomId = undefined;
    data.userId = undefined;
  }

  private checkPlaybackRateLimit(socket: Socket): void {
    const data = socket.data as SocketSessionData;
    const now = Date.now();
    const recent = (data.playbackTimestamps ?? []).filter(
      (ts) => now - ts < RATE_WINDOW_MS
    );

    if (recent.length >= MAX_PLAYBACK_EVENTS_PER_SEC) {
      data.playbackTimestamps = recent;
      throw new RoomError(
        'RATE_LIMITED',
        'Too many playback actions. Slow down a bit.'
      );
    }

    recent.push(now);
    data.playbackTimestamps = recent;
  }

  private runSafely(socket: Socket, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      if (err instanceof RoomError) {
        socket.emit('error', { code: err.code, message: err.message });
        return;
      }
      console.error('Unexpected socket error:', err);
      socket.emit('error', {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong on the server.',
      });
    }
  }
}
