import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import { MessageHandler } from './handlers/MessageHandler';
import { InMemoryRoomRepository } from './repositories/RoomRepository';
import { RoomManager } from './services/RoomManager';

const port = Number(process.env.PORT || 3001);
const rawOrigins = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
const allowedOrigins = rawOrigins
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = express();
app.use(
  cors({
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
  })
);
app.use(express.json());

app.get('/health', (_req, res) => {
  res.status(200).json({ ok: true, timestamp: Date.now() });
});

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
  },
});

const roomRepository = new InMemoryRoomRepository();
const roomManager = new RoomManager(roomRepository);
roomManager.startCleanupTimer();

const messageHandler = new MessageHandler(io, roomManager);
messageHandler.register();

httpServer.listen(port, () => {
  console.log(`WatchParty server listening on port ${port}`);
});
