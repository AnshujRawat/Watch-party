import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { YouTubePlayer } from '../components/YouTubePlayer';
import { socket } from '../socket';
import {
  ChatMessage,
  ControlRequest,
  Participant,
  Role,
  RoomSession,
  SyncState,
} from '../types';
import { parseYouTubeVideoId } from '../youtube';
import styles from './RoomPage.module.css';

interface LocationState {
  session?: RoomSession;
}

interface JoinRoomResponse {
  roomId: string;
  userId: string;
  role: Role;
  hostId: string;
  participants: Participant[];
  syncState: SyncState;
}

const USERNAME_STORAGE_KEY = 'watchparty_username';

export function RoomPage() {
  const { roomId = '' } = useParams();
  const normalizedRoomId = roomId.trim().toUpperCase();
  const navigate = useNavigate();
  const location = useLocation();
  const initialSession = (location.state as LocationState | null)?.session;

  const [session, setSession] = useState<RoomSession | null>(() =>
    initialSession && initialSession.roomId === normalizedRoomId
      ? initialSession
      : null
  );
  const [syncReceivedAt, setSyncReceivedAt] = useState<number>(() => Date.now());
  const [joinName, setJoinName] = useState(
    () => sessionStorage.getItem(USERNAME_STORAGE_KEY) || ''
  );
  const [isJoining, setIsJoining] = useState(false);

  const [videoUrlInput, setVideoUrlInput] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [isConnected, setIsConnected] = useState(socket.connected);

  const [pendingRequests, setPendingRequests] = useState<ControlRequest[]>([]);
  const [hasPendingRequest, setHasPendingRequest] = useState(false);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const wasDisconnectedRef = useRef(false);

  useEffect(() => {
    const onConnect = () => {
      setIsConnected(true);
      if (wasDisconnectedRef.current && sessionRef.current) {
        wasDisconnectedRef.current = false;
        socket.emit('join_room', {
          roomId: sessionRef.current.roomId,
          username: sessionRef.current.username,
        });
      }
    };

    const onDisconnect = () => {
      setIsConnected(false);
      if (sessionRef.current) {
        wasDisconnectedRef.current = true;
      }
    };

    const onRoomJoined = (payload: JoinRoomResponse) => {
      const cleanName =
        sessionRef.current?.username ||
        sessionStorage.getItem(USERNAME_STORAGE_KEY) ||
        'Guest';
      setIsJoining(false);
      setErrorMessage(null);
      setSyncReceivedAt(Date.now());
      setPendingRequests([]);
      setHasPendingRequest(false);
      setSession({
        ...payload,
        username: cleanName,
      });
    };

    const onUserJoined = (payload: { participants: Participant[] }) => {
      setSession((prev) =>
        prev ? { ...prev, participants: payload.participants } : prev
      );
    };

    const onUserLeft = (payload: {
      participants: Participant[];
      pendingRequests?: ControlRequest[];
    }) => {
      setSession((prev) =>
        prev ? { ...prev, participants: payload.participants } : prev
      );
      if (payload.pendingRequests) {
        setPendingRequests(payload.pendingRequests);
      }
    };

    const onSyncState = (syncState: SyncState) => {
      setSyncReceivedAt(Date.now());
      setSession((prev) => (prev ? { ...prev, syncState } : prev));
    };

    const onRoleAssigned = (payload: {
      hostId: string;
      participants: Participant[];
      pendingRequests?: ControlRequest[];
    }) => {
      if (payload.pendingRequests) {
        setPendingRequests(payload.pendingRequests);
      }
      setSession((prev) => {
        if (!prev) return prev;
        const me = payload.participants.find((p) => p.userId === prev.userId);
        const nextRole = me ? me.role : prev.role;
        if (nextRole !== 'participant') {
          setHasPendingRequest(false);
        }
        return {
          ...prev,
          hostId: payload.hostId,
          role: nextRole,
          participants: payload.participants,
        };
      });
    };

    const onControlRequest = (payload: {
      userId: string;
      username: string;
      status?: 'pending' | 'approved' | 'denied';
      pendingRequests?: ControlRequest[];
    }) => {
      if (payload.pendingRequests) {
        setPendingRequests(payload.pendingRequests);
      }
      const meId = sessionRef.current?.userId;
      if (meId && payload.userId === meId) {
        if (payload.status === 'approved') {
          setHasPendingRequest(false);
          setNoticeMessage('Your request for playback control was approved.');
        } else if (payload.status === 'denied') {
          setHasPendingRequest(false);
          setNoticeMessage('Your request for playback control was denied.');
        }
      }
    };

    const onParticipantRemoved = (payload: { message: string }) => {
      setSession(null);
      navigate('/', { replace: true });
      window.alert(payload.message);
    };

    const onChatMessage = (message: ChatMessage) => {
      setChatMessages((prev) => [...prev.slice(-99), message]);
    };

    const onError = (err: { code: string; message: string }) => {
      setIsJoining(false);
      setErrorMessage(err.message);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('room_joined', onRoomJoined);
    socket.on('user_joined', onUserJoined);
    socket.on('user_left', onUserLeft);
    socket.on('sync_state', onSyncState);
    socket.on('role_assigned', onRoleAssigned);
    socket.on('control_request', onControlRequest);
    socket.on('participant_removed', onParticipantRemoved);
    socket.on('chat_message', onChatMessage);
    socket.on('error', onError);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('room_joined', onRoomJoined);
      socket.off('user_joined', onUserJoined);
      socket.off('user_left', onUserLeft);
      socket.off('sync_state', onSyncState);
      socket.off('role_assigned', onRoleAssigned);
      socket.off('control_request', onControlRequest);
      socket.off('participant_removed', onParticipantRemoved);
      socket.off('chat_message', onChatMessage);
      socket.off('error', onError);
    };
  }, [navigate]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  const handleJoinSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = joinName.trim();
    if (!cleanName) {
      setErrorMessage('Enter your name to join.');
      return;
    }
    sessionStorage.setItem(USERNAME_STORAGE_KEY, cleanName);
    setErrorMessage(null);
    setIsJoining(true);
    socket.emit('join_room', {
      roomId: normalizedRoomId,
      username: cleanName,
    });
  };

  const handleLeave = () => {
    socket.emit('leave_room');
    setSession(null);
    navigate('/');
  };

  const handleCopyInvite = async () => {
    const inviteUrl = `${window.location.origin}/room/${normalizedRoomId}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setErrorMessage(`Copy failed. Share this code: ${normalizedRoomId}`);
    }
  };

  const handleLoadVideo = (e: FormEvent) => {
    e.preventDefault();
    const videoId = parseYouTubeVideoId(videoUrlInput);
    if (!videoId) {
      setErrorMessage(
        'Enter a valid YouTube URL (watch, youtu.be, shorts, or embed).'
      );
      return;
    }
    setErrorMessage(null);
    socket.emit('change_video', { videoId });
    setVideoUrlInput('');
  };

  const handlePlay = useCallback(() => {
    socket.emit('play');
  }, []);

  const handlePause = useCallback(() => {
    socket.emit('pause');
  }, []);

  const handleSeek = useCallback((time: number) => {
    socket.emit('seek', { time });
  }, []);

  const handleRoleChange = (
    targetUserId: string,
    role: 'moderator' | 'participant'
  ) => {
    socket.emit('assign_role', { userId: targetUserId, role });
  };

  const handleTransferHost = (targetUserId: string) => {
    socket.emit('transfer_host', { userId: targetUserId });
  };

  const handleRemoveParticipant = (targetUserId: string) => {
    socket.emit('remove_participant', { userId: targetUserId });
  };

  const handleRequestControl = () => {
    setHasPendingRequest(true);
    setNoticeMessage(null);
    socket.emit('request_control');
  };

  const handleRespondControl = (targetUserId: string, approve: boolean) => {
    socket.emit('respond_control', { userId: targetUserId, approve });
  };

  const handleSendChat = (e: FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    socket.emit('chat_message', { text });
    setChatInput('');
  };

  if (!session) {
    return (
      <main className={styles.page}>
        <form onSubmit={handleJoinSubmit} className={styles.joinGate}>
          <h1 className={styles.joinTitle}>Join room {normalizedRoomId}</h1>
          <p className={styles.mutedText}>
            Enter your name to join and sync with the room.
          </p>
          <input
            type="text"
            className={styles.urlInput}
            placeholder="Your name"
            maxLength={32}
            value={joinName}
            onChange={(e) => setJoinName(e.target.value)}
          />
          <button
            type="submit"
            className={styles.primaryButton}
            disabled={isJoining}
          >
            {isJoining ? 'Joining...' : 'Join room'}
          </button>
          <button
            type="button"
            className={styles.button}
            onClick={() => navigate('/')}
          >
            Back to home
          </button>
          {errorMessage && (
            <p className={styles.mutedText} style={{ color: 'var(--danger)' }}>
              {errorMessage}
            </p>
          )}
        </form>
      </main>
    );
  }

  const isHost = session.role === 'host';
  const canControl = session.role === 'host' || session.role === 'moderator';

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.brandGroup}>
          <span className={styles.brand}>WatchParty</span>
          <span className={styles.roomCode}>Room: {session.roomId}</span>
        </div>

        <div className={styles.topActions}>
          <button
            type="button"
            className={styles.button}
            onClick={handleCopyInvite}
          >
            {copiedLink ? 'Copied link' : 'Copy invite link'}
          </button>
          <button type="button" className={styles.button} onClick={handleLeave}>
            Leave room
          </button>
        </div>
      </header>

      {!isConnected && (
        <div className={styles.bannerWarning}>
          Connection lost. Reconnecting to server...
        </div>
      )}

      {errorMessage && (
        <div className={styles.bannerError}>
          <span>{errorMessage}</span>
          <button
            type="button"
            className={styles.dismissBtn}
            onClick={() => setErrorMessage(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {noticeMessage && (
        <div className={styles.bannerInfo}>
          <span>{noticeMessage}</span>
          <button
            type="button"
            className={styles.dismissBtn}
            onClick={() => setNoticeMessage(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <main className={styles.layout}>
        <section className={styles.mainColumn}>
          {canControl && (
            <form onSubmit={handleLoadVideo} className={styles.urlForm}>
              <input
                type="url"
                className={styles.urlInput}
                placeholder="Paste YouTube URL (watch, youtu.be, shorts, embed)"
                value={videoUrlInput}
                onChange={(e) => setVideoUrlInput(e.target.value)}
              />
              <button type="submit" className={styles.primaryButton}>
                Load video
              </button>
            </form>
          )}

          <YouTubePlayer
            syncState={session.syncState}
            syncReceivedAt={syncReceivedAt}
            canControl={canControl}
            onPlay={handlePlay}
            onPause={handlePause}
            onSeek={handleSeek}
          />
        </section>

        <aside className={styles.sidebar}>
          {session.role === 'participant' && (
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>Playback control</h2>
              </div>
              <p className={styles.mutedText}>
                Participants watch in sync. Request moderator access to control
                playback.
              </p>
              <button
                type="button"
                className={styles.button}
                disabled={hasPendingRequest}
                onClick={handleRequestControl}
              >
                {hasPendingRequest ? 'Control requested' : 'Request control'}
              </button>
            </section>
          )}

          {canControl && pendingRequests.length > 0 && (
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>
                  Control requests ({pendingRequests.length})
                </h2>
              </div>
              <ul className={styles.requestList}>
                {pendingRequests.map((req) => (
                  <li key={req.userId} className={styles.requestRow}>
                    <span>{req.username}</span>
                    <div className={styles.requestActions}>
                      <button
                        type="button"
                        className={styles.smallButton}
                        onClick={() => handleRespondControl(req.userId, true)}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className={styles.dangerButton}
                        onClick={() => handleRespondControl(req.userId, false)}
                      >
                        Deny
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h2 className={styles.panelTitle}>
                Participants ({session.participants.length})
              </h2>
            </div>

            <ul className={styles.participantList}>
              {session.participants.map((p) => {
                const badgeClass =
                  p.role === 'host'
                    ? `${styles.badge} ${styles.badgeHost}`
                    : p.role === 'moderator'
                      ? `${styles.badge} ${styles.badgeModerator}`
                      : styles.badge;

                const canManageTarget = isHost && p.userId !== session.userId;

                return (
                  <li key={p.userId} className={styles.participantCard}>
                    <div className={styles.participantTop}>
                      <span className={styles.participantName}>
                        {p.username}
                        {p.userId === session.userId ? ' (you)' : ''}
                      </span>
                      <span className={badgeClass}>{p.role}</span>
                    </div>

                    {canManageTarget && (
                      <div className={styles.participantControls}>
                        <select
                          aria-label={`Role for ${p.username}`}
                          className={styles.roleSelect}
                          value={p.role}
                          onChange={(e) =>
                            handleRoleChange(
                              p.userId,
                              e.target.value as 'moderator' | 'participant'
                            )
                          }
                        >
                          <option value="participant">participant</option>
                          <option value="moderator">moderator</option>
                        </select>

                        <button
                          type="button"
                          className={styles.smallButton}
                          onClick={() => handleTransferHost(p.userId)}
                        >
                          Make host
                        </button>

                        <button
                          type="button"
                          className={styles.dangerButton}
                          onClick={() => handleRemoveParticipant(p.userId)}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h2 className={styles.panelTitle}>Room chat</h2>
            </div>

            <div className={styles.chatMessages}>
              {chatMessages.length === 0 ? (
                <p className={styles.mutedText}>No messages yet.</p>
              ) : (
                chatMessages.map((msg, idx) => (
                  <div
                    key={`${msg.userId}-${msg.sentAt}-${idx}`}
                    className={styles.chatLine}
                  >
                    <span className={styles.chatAuthor}>{msg.username}:</span>
                    <span>{msg.text}</span>
                  </div>
                ))
              )}
              <div ref={chatEndRef} />
            </div>

            <form onSubmit={handleSendChat} className={styles.chatForm}>
              <input
                type="text"
                className={styles.urlInput}
                placeholder="Send a message"
                maxLength={500}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
              />
              <button type="submit" className={styles.button}>
                Send
              </button>
            </form>
          </section>
        </aside>
      </main>
    </div>
  );
}
