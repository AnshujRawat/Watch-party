const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'www.youtube-nocookie.com',
]);

export function parseYouTubeVideoId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  let candidate: string | null = null;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const segments = url.pathname.split('/').filter(Boolean);
    candidate = segments[0] ?? null;
  } else if (url.pathname === '/watch') {
    candidate = url.searchParams.get('v');
  } else {
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments[0] === 'shorts' || segments[0] === 'embed') {
      candidate = segments[1] ?? null;
    }
  }

  if (!candidate || !VIDEO_ID_REGEX.test(candidate)) {
    return null;
  }
  return candidate;
}

export function extractRoomCode(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  try {
    const url = new URL(trimmed);
    const segments = url.pathname.split('/').filter(Boolean);
    const roomIndex = segments.indexOf('room');
    if (roomIndex !== -1 && segments[roomIndex + 1]) {
      return segments[roomIndex + 1].trim().toUpperCase();
    }
    const last = segments[segments.length - 1];
    if (last) {
      return last.trim().toUpperCase();
    }
  } catch {
    // Plain room code input, not a URL.
  }

  return trimmed.toUpperCase();
}
