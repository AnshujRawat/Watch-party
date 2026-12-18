import crypto from 'crypto';
import { Server } from 'socket.io';
import { Participant } from '../models/Participant';
import { Room } from '../models/Room';
import { RoomRepository } from '../repositories/RoomRepository';

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 1000;

export class RoomManager {
  private readonly repository: RoomRepository;
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(repository: RoomRepository) {
    this.repository = repository;
  }

  create(
    hostUsername: string,
    hostSocketId: string,
    io: Server
  ): { room: Room; host: Participant } {
    const roomId = this.generateUniqueRoomId();
    const userId = crypto.randomUUID();
    const host = new Participant(hostSocketId, userId, hostUsername, 'host');
    const room = new Room(roomId, host, io);
    this.repository.save(room);
    return { room, host };
  }

  get(roomId: string): Room | undefined {
    return this.repository.get(roomId.trim().toUpperCase());
  }

  delete(roomId: string): boolean {
    return this.repository.delete(roomId.trim().toUpperCase());
  }

  cleanupEmptyRooms(now: number = Date.now()): number {
    let deleted = 0;
    for (const room of this.repository.listAll()) {
      if (
        room.participants.size === 0 &&
        room.emptySince !== null &&
        now - room.emptySince >= EMPTY_ROOM_TTL_MS
      ) {
        if (this.repository.delete(room.id)) {
          deleted += 1;
        }
      }
    }
    return deleted;
  }

  startCleanupTimer(): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      this.cleanupEmptyRooms();
    }, CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref();
  }

  stopCleanupTimer(): void {
    if (!this.cleanupTimer) return;
    clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
  }

  private generateUniqueRoomId(): string {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
        const index = crypto.randomInt(0, ROOM_CODE_CHARS.length);
        code += ROOM_CODE_CHARS[index];
      }
      if (!this.repository.get(code)) {
        return code;
      }
    }
    return crypto.randomBytes(4).toString('hex').toUpperCase();
  }
}
