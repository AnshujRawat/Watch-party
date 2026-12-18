# WatchParty Server

Node.js, Express, TypeScript, and Socket.IO server for WatchParty.

## Setup & Local Run

```bash
cp .env.example .env
npm install
npm run dev
```

Build and run compiled output:

```bash
npm run build
npm start
```

## Environment Variables

```env
PORT=3001
CLIENT_ORIGIN=http://localhost:5173
```

## Render Deployment

- **Root Directory**: `server`
- **Build Command**: `npm install && npm run build`
- **Start Command**: `npm start`
- **Health Check Path**: `/health`
