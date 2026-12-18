import { Room } from '../models/Room';

export interface RoomRepository {
  get(roomId: string): Room | undefined;
  save(room: Room): void;
  delete(roomId: string): boolean;
  listAll(): Room[];
}

export class InMemoryRoomRepository implements RoomRepository {
  private readonly rooms = new Map<string, Room>();

  get(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  save(room: Room): void {
    this.rooms.set(room.id, room);
  }

  delete(roomId: string): boolean {
    return this.rooms.delete(roomId);
  }

  listAll(): Room[] {
    return Array.from(this.rooms.values());
  }
}
