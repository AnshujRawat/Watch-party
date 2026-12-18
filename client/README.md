# WatchParty Client

React, TypeScript, Vite, and Socket.IO client for WatchParty.

## Setup & Local Run

```bash
cp .env.example .env
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

## Environment Variables

```env
VITE_SERVER_URL=http://localhost:3001
```

## Vercel Deployment

- **Root Directory**: `client`
- **Build Command**: `npm run build`
- **Output Directory**: `dist`
- **Environment Variable**: `VITE_SERVER_URL` pointing to the deployed server URL
