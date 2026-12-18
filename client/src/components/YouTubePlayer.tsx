import { useCallback, useEffect, useRef, useState } from 'react';
import { SyncState } from '../types';
import styles from './YouTubePlayer.module.css';

interface YTPlayerInstance {
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  unMute: () => void;
  destroy: () => void;
}

interface YTGlobal {
  Player: new (
    element: HTMLElement,
    options: {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState: {
    UNSTARTED: -1;
    ENDED: 0;
    PLAYING: 1;
    PAUSED: 2;
    BUFFERING: 3;
    CUED: 5;
  };
}

declare global {
  interface Window {
    YT?: YTGlobal;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const DRIFT_THRESHOLD_SECONDS = 1.5;
const SCRUB_JUMP_THRESHOLD_SECONDS = 2.0;

let ytApiLoadPromise: Promise<YTGlobal> | null = null;

function loadYouTubeIframeApi(): Promise<YTGlobal> {
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiLoadPromise) {
    return ytApiLoadPromise;
  }

  ytApiLoadPromise = new Promise<YTGlobal>((resolve) => {
    const previousCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (previousCallback) previousCallback();
      if (window.YT) {
        resolve(window.YT);
      }
    };

    const existingScript = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      document.head.appendChild(tag);
    }
  });

  return ytApiLoadPromise;
}

function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(hours > 0 ? 2 : 1, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

interface YouTubePlayerProps {
  syncState: SyncState;
  syncReceivedAt: number;
  canControl: boolean;
  onPlay: () => void;
  onPause: () => void;
  onSeek: (time: number) => void;
}

export function YouTubePlayer({
  syncState,
  syncReceivedAt,
  canControl,
  onPlay,
  onPause,
  onSeek,
}: YouTubePlayerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const isPlayerReadyRef = useRef(false);
  const loadedVideoIdRef = useRef<string | null>(null);

  // Guard flag prevents echoing remote sync_state mutations back to the server.
  const isApplyingRemoteRef = useRef(false);
  const clearGuardTimerRef = useRef<number | null>(null);

  const canControlRef = useRef(canControl);
  canControlRef.current = canControl;

  const syncStateRef = useRef(syncState);
  syncStateRef.current = syncState;

  const syncReceivedAtRef = useRef(syncReceivedAt);
  syncReceivedAtRef.current = syncReceivedAt;

  const callbacksRef = useRef({ onPlay, onPause, onSeek });
  callbacksRef.current = { onPlay, onPause, onSeek };

  const lastPolledTimeRef = useRef(0);
  const isSeekingUiRef = useRef(false);

  const [hasUnlocked, setHasUnlocked] = useState(false);
  const hasUnlockedRef = useRef(false);
  hasUnlockedRef.current = hasUnlocked;

  const [currentTimeUi, setCurrentTimeUi] = useState(0);
  const [durationUi, setDurationUi] = useState(0);

  const beginRemoteUpdate = useCallback((durationMs = 800) => {
    isApplyingRemoteRef.current = true;
    if (clearGuardTimerRef.current !== null) {
      window.clearTimeout(clearGuardTimerRef.current);
    }
    clearGuardTimerRef.current = window.setTimeout(() => {
      isApplyingRemoteRef.current = false;
      clearGuardTimerRef.current = null;
    }, durationMs);
  }, []);

  const getTargetTime = useCallback((state: SyncState, receivedAt: number) => {
    if (state.playState !== 'playing') {
      return Math.max(0, state.currentTime);
    }
    const localElapsed = Math.max(0, (Date.now() - receivedAt) / 1000);
    return Math.max(0, state.currentTime + localElapsed);
  }, []);

  const applySyncState = useCallback(
    (state: SyncState, receivedAt: number) => {
      const player = playerRef.current;
      if (!player || !isPlayerReadyRef.current || !state.videoId) {
        return;
      }

      const targetTime = getTargetTime(state, receivedAt);
      const videoChanged = loadedVideoIdRef.current !== state.videoId;

      beginRemoteUpdate(videoChanged ? 1200 : 800);

      if (videoChanged) {
        loadedVideoIdRef.current = state.videoId;
        if (state.playState === 'playing' && hasUnlockedRef.current) {
          player.loadVideoById({
            videoId: state.videoId,
            startSeconds: targetTime,
          });
        } else {
          player.cueVideoById({
            videoId: state.videoId,
            startSeconds: targetTime,
          });
        }
        lastPolledTimeRef.current = targetTime;
        setCurrentTimeUi(targetTime);
        return;
      }

      const current = player.getCurrentTime() || 0;
      if (Math.abs(current - targetTime) > DRIFT_THRESHOLD_SECONDS) {
        player.seekTo(targetTime, true);
        lastPolledTimeRef.current = targetTime;
        setCurrentTimeUi(targetTime);
      }

      const ytState = player.getPlayerState();
      if (state.playState === 'playing') {
        if (hasUnlockedRef.current && ytState !== 1) {
          player.playVideo();
        }
      } else if (ytState === 1 || ytState === 3) {
        player.pauseVideo();
      }
    },
    [beginRemoteUpdate, getTargetTime]
  );

  useEffect(() => {
    return () => {
      if (clearGuardTimerRef.current !== null) {
        window.clearTimeout(clearGuardTimerRef.current);
      }
      if (playerRef.current) {
        playerRef.current.destroy();
        playerRef.current = null;
        isPlayerReadyRef.current = false;
      }
    };
  }, []);

  useEffect(() => {
    const initialVideoId = syncState.videoId;
    if (!initialVideoId || playerRef.current) {
      return;
    }

    let cancelled = false;

    loadYouTubeIframeApi().then((YT) => {
      if (cancelled || !mountRef.current || playerRef.current) {
        return;
      }

      playerRef.current = new YT.Player(mountRef.current, {
        width: '100%',
        height: '100%',
        videoId: initialVideoId,
        playerVars: {
          controls: 1,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
        },
        events: {
          onReady: () => {
            isPlayerReadyRef.current = true;
            loadedVideoIdRef.current = initialVideoId;
            applySyncState(syncStateRef.current, syncReceivedAtRef.current);
          },
          onStateChange: (event) => {
            const player = playerRef.current;
            if (!player) return;

            const playerState = event.data;
            const currentTime = player.getCurrentTime() || 0;
            lastPolledTimeRef.current = currentTime;

            if (isApplyingRemoteRef.current) {
              const target = syncStateRef.current.playState;
              const settled =
                (target === 'playing' && playerState === 1) ||
                (target === 'paused' && (playerState === 2 || playerState === 5));
              if (settled) {
                if (clearGuardTimerRef.current !== null) {
                  window.clearTimeout(clearGuardTimerRef.current);
                  clearGuardTimerRef.current = null;
                }
                window.setTimeout(() => {
                  isApplyingRemoteRef.current = false;
                }, 150);
              }
              return;
            }

            // If user clicked directly inside iframe before pressing unlock, treat as unlock.
            if (!hasUnlockedRef.current && (playerState === 1 || playerState === 3)) {
              setHasUnlocked(true);
            }

            if (!canControlRef.current) {
              applySyncState(syncStateRef.current, syncReceivedAtRef.current);
              return;
            }

            if (playerState === 1) {
              const expected = getTargetTime(
                syncStateRef.current,
                syncReceivedAtRef.current
              );
              if (Math.abs(currentTime - expected) > DRIFT_THRESHOLD_SECONDS) {
                callbacksRef.current.onSeek(currentTime);
              }
              if (syncStateRef.current.playState !== 'playing') {
                callbacksRef.current.onPlay();
              }
            } else if (playerState === 2) {
              if (syncStateRef.current.playState !== 'paused') {
                callbacksRef.current.onPause();
              }
            }
          },
        },
      });
    });

    return () => {
      cancelled = true;
    };
  }, [syncState.videoId, applySyncState, getTargetTime]);

  useEffect(() => {
    applySyncState(syncState, syncReceivedAt);
  }, [syncState, syncReceivedAt, applySyncState]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const player = playerRef.current;
      if (!player || !isPlayerReadyRef.current || !syncStateRef.current.videoId) {
        return;
      }
      const time = player.getCurrentTime() || 0;
      const dur = player.getDuration() || 0;
      if (!isSeekingUiRef.current) {
        setCurrentTimeUi(time);
      }
      setDurationUi(dur);

      // Detect native iframe timeline scrubs while playing/paused.
      if (
        canControlRef.current &&
        !isApplyingRemoteRef.current &&
        Math.abs(time - lastPolledTimeRef.current) > SCRUB_JUMP_THRESHOLD_SECONDS
      ) {
        callbacksRef.current.onSeek(time);
      }
      lastPolledTimeRef.current = time;
    }, 500);

    return () => window.clearInterval(timer);
  }, []);

  const handleUnlockPlayback = () => {
    setHasUnlocked(true);
    hasUnlockedRef.current = true;

    const player = playerRef.current;
    if (player && isPlayerReadyRef.current) {
      player.unMute();
      applySyncState(syncStateRef.current, syncReceivedAtRef.current);
      if (syncStateRef.current.playState === 'playing') {
        beginRemoteUpdate(800);
        player.playVideo();
      }
    }
  };

  const handleTogglePlay = () => {
    if (!canControl || !syncState.videoId) return;
    if (!hasUnlocked) {
      setHasUnlocked(true);
      hasUnlockedRef.current = true;
    }
    if (syncState.playState === 'playing') {
      onPause();
    } else {
      onPlay();
    }
  };

  const maxDuration = Math.max(durationUi, currentTimeUi, 1);

  return (
    <div className={styles.wrapper}>
      <div className={styles.stage}>
        <div ref={mountRef} className={styles.playerMount} />

        {!syncState.videoId && (
          <div className={styles.placeholder}>
            {canControl
              ? 'Paste a YouTube link above to start watching.'
              : 'Waiting for the host or a moderator to load a video.'}
          </div>
        )}

        {syncState.videoId && !canControl && (
          <div
            className={styles.viewerShield}
            aria-label="Playback controls are locked to host and moderators"
          />
        )}

        {syncState.videoId && !hasUnlocked && (
          <div className={styles.unlockOverlay}>
            <p className={styles.unlockTitle}>Ready to sync</p>
            <p className={styles.unlockHint}>
              Browsers require a click before playing synced audio and video.
            </p>
            <button
              type="button"
              className={styles.unlockButton}
              onClick={handleUnlockPlayback}
            >
              Click to sync
            </button>
          </div>
        )}
      </div>

      <div className={styles.controlsBar}>
        <button
          type="button"
          className={styles.playButton}
          disabled={!canControl || !syncState.videoId}
          onClick={handleTogglePlay}
          title={
            canControl
              ? undefined
              : 'Only the host or moderators can control playback'
          }
        >
          {syncState.playState === 'playing' ? 'Pause' : 'Play'}
        </button>

        <input
          type="range"
          min={0}
          max={maxDuration}
          step={0.5}
          value={Math.min(currentTimeUi, maxDuration)}
          disabled={!canControl || !syncState.videoId}
          className={styles.seekSlider}
          aria-label="Seek timeline"
          onMouseDown={() => {
            isSeekingUiRef.current = true;
          }}
          onTouchStart={() => {
            isSeekingUiRef.current = true;
          }}
          onChange={(e) => {
            setCurrentTimeUi(Number(e.target.value));
          }}
          onMouseUp={(e) => {
            isSeekingUiRef.current = false;
            onSeek(Number((e.target as HTMLInputElement).value));
          }}
          onTouchEnd={(e) => {
            isSeekingUiRef.current = false;
            onSeek(Number((e.target as HTMLInputElement).value));
          }}
        />

        <span className={styles.timeReadout}>
          {formatSeconds(currentTimeUi)} / {formatSeconds(durationUi)}
        </span>

        {!canControl && <span className={styles.readOnlyTag}>View only</span>}
      </div>
    </div>
  );
}
