import { ParticipantDTO, Role } from '../types';

export class Participant {
  readonly socketId: string;
  readonly userId: string;
  readonly username: string;
  role: Role;

  constructor(socketId: string, userId: string, username: string, role: Role) {
    this.socketId = socketId;
    this.userId = userId;
    this.username = username;
    this.role = role;
  }

  toDTO(): ParticipantDTO {
    return {
      userId: this.userId,
      username: this.username,
      role: this.role,
    };
  }
}
