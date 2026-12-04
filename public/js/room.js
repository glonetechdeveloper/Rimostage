/**
 * Live Room Controller for Rimostage
 * Orchestrates LiveKit connections, Stage Compositor publishing, Chat, Notes, and Low-Bandwidth Mode.
 */
import { getCurrentUser, getSupabase, apiFetch } from './supabase.js';
import { StageCompositor, LayoutModes } from './stage.js';
import { RoomChat } from './chat.js';
import { RoomNotesManager } from './notes.js';
import { recordRecentActivity } from './activity.js';

let livekitRoom = null;
let stageCompositor = null;
let currentSession = null;
let currentUser = null;
let isHost = false;
let cameraMediaStream = null;
let screenMediaStream = null;
let isAudioMuted = false;
let isVideoMuted = false;
let isAudioOnlyMode = false;
let remoteVideoPublication = null;
let activeEgressId = null;
let isRecordingActive = false;
let guestTokenParam = null;
let eventIdParam = null;
let guestCanPublish = false;
let guestChatEnabled = true;
let guestServerLivekitToken = null;
let guestServerLivekitUrl = null;
let cohostTokenParam = null;
let pinnedParticipantId = null;
const raisedHands = new Set();

export async function initRoom() {
  currentUser = await getCurrentUser().catch(() => null);

  if (!currentUser) {
    const storedGuest = sessionStorage.getItem('rimostage_guest_name');
    if (storedGuest) {
      const guestId = 'guest_' + Math.random().toString(36).substring(2, 9);
      currentUser = {
        user: { id: guestId, email: `${guestId}@guest.rimostage.com` },
        profile: { full_name: storedGuest, role: 'student' },
        isGuest: true
      };
    } else {
      // Show Guest Join Modal
      const modal = document.getElementById('modal-guest-join');
      if (modal) {
        modal.classList.add('active');
        modal.style.display = 'flex';
        const form = document.getElementById('form-guest-join');
        if (form) {
          form.onsubmit = (e) => {
            e.preventDefault();
            const name = document.getElementById('guest-name-input')?.value.trim();
            if (!name) return;
            sessionStorage.setItem('rimostage_guest_name', name);
            const guestId = 'guest_' + Math.random().toString(36).substring(2, 9);
            currentUser = {
              user: { id: guestId, email: `${guestId}@guest.rimostage.com` },
              profile: { full_name: name, role: 'student' },
              isGuest: true
            };
            modal.classList.remove('active');
            modal.style.display = 'none';
            proceedWithRoomJoin();
          };
        }
        return; // wait for guest form submission
      }
    }
  }

  proceedWithRoomJoin();
}

async function proceedWithRoomJoin() {
  const urlParams = new URLSearchParams(window.location.search);
  const sessionId = urlParams.get('sessionId');
  eventIdParam = urlParams.get('eventId');
  guestTokenParam = urlParams.get('guestToken');
  cohostTokenParam = urlParams.get('cohostToken');
  const roomNameParam = urlParams.get('room');
  const isHostParam = urlParams.get('host') === 'true' || urlParams.get('role') === 'host';

  // Determine host status based on profile role and URL param
  isHost = isHostParam && currentUser?.profile?.role === 'host' && !currentUser?.isGuest;

  if (cohostTokenParam) {
    try {
      const chRes = await fetch(`/api/cohosts/join/${encodeURIComponent(cohostTokenParam)}`);
      const chData = await chRes.json();
      if (chRes.ok && chData.livekitToken) {
        guestCanPublish = true;
        guestServerLivekitToken = chData.livekitToken;
        guestServerLivekitUrl = chData.livekitUrl;
        if (chData.event) {
          currentSession = {
            id: chData.event.id,
            title: chData.event.title,
            livekit_room_name: chData.roomName,
            course_id: null,
            course_title: 'Co-Host Stage',
            record_enabled: chData.event.record_enabled !== false
          };
        }
      }
    } catch (_) {}
  } else if (guestTokenParam) {
    const ready = await resolveGuestSessionOrWait(guestTokenParam);
    if (!ready) return;
  } else {
    await loadSessionData(sessionId, roomNameParam, eventIdParam);
  }

  setupUI();
  await ensureLiveKitSDK();
  await joinRoom();
}

async function resolveGuestSessionOrWait(token) {
  try {
    const res = await fetch(`/api/guests/status/${encodeURIComponent(token)}`);
    const data = await res.json();
    if (res.status === 403 || data.status === 'removed') {
      alert(data.error || 'You have been removed from this session.');
      window.location.href = '/index.html';
      return false;
    }
    if (data.status === 'waiting') {
      const waitScreen = document.getElementById('guest-waiting-screen');
      if (waitScreen) {
        waitScreen.style.display = 'flex';
        waitScreen.classList.add('active');
      }
      await new Promise((resolve) => {
        const timer = setInterval(async () => {
          try {
            const pollRes = await fetch(`/api/guests/status/${encodeURIComponent(token)}`);
            const pollData = await pollRes.json();
            if (pollData.status === 'removed' || pollRes.status === 403) {
              clearInterval(timer);
              alert(pollData.error || 'You were not admitted to this room.');
              window.location.href = '/index.html';
              resolve(false);
            } else if (pollData.status !== 'waiting' && pollData.livekitToken) {
              clearInterval(timer);
              if (waitScreen) waitScreen.style.display = 'none';
              applyGuestSessionPayload(pollData);
              resolve(true);
            }
          } catch (_) {}
        }, 3000);
      });
      return true;
    }
    if (data.livekitToken) {
      applyGuestSessionPayload(data);
      return true;
    }
  } catch (err) {
    console.warn('Guest status check notice:', err.message);
  }
  return true;
}

function applyGuestSessionPayload(data) {
  guestCanPublish = Boolean(data.canPublish);
  guestChatEnabled = data.guestChatEnabled !== false;
  guestServerLivekitToken = data.livekitToken || null;
  guestServerLivekitUrl = data.livekitUrl || null;
  if (data.event) {
    currentSession = {
      id: data.event.id,
      title: data.event.title || 'Live Event',
      livekit_room_name: data.roomName || data.event.livekit_room_name,
      course_id: null,
      course_title: data.event.event_type === 'instant_meeting' ? 'Instant Meeting' : 'Live Event',
      record_enabled: data.event.record_enabled !== false
    };
  }
}

/**
 * Load session and course details from Supabase
 */
async function loadSessionData(sessionId, fallbackRoomName, eventId = null) {
  if (eventId && !sessionId) {
    try {
      const sb = await getSupabase();
      const { data: ev } = await sb.from('events').select('*').eq('id', eventId).maybeSingle();
      if (ev) {
        currentSession = {
          id: ev.id,
          title: ev.title,
          livekit_room_name: ev.livekit_room_name || fallbackRoomName,
          course_id: null,
          course_title: ev.event_type === 'instant_meeting' ? 'Instant Meeting' : 'Live Event',
          record_enabled: ev.record_enabled !== false,
          waiting_room: ev.waiting_room,
          is_locked: ev.is_locked,
          guest_chat_enabled: ev.guest_chat_enabled
        };
        if (ev.host_id === currentUser?.user?.id) isHost = true;
        return;
      }
    } catch (_) {}
  }

  if (!sessionId) {
    currentSession = {
      id: null,
      title: 'Open Live Stage',
      livekit_room_name: fallbackRoomName || 'rimostage-main',
      course_id: null,
      course_title: 'Interactive Studio'
    };
    return;
  }

  try {
    const sb = await getSupabase();
    const { data: session, error } = await sb
      .from('sessions')
      .select('*, courses(id, title, host_id)')
      .eq('id', sessionId)
      .single();

    if (error || !session) {
      console.warn('Session query notice:', error);
      currentSession = {
        id: sessionId,
        title: 'Rimostage Class',
        livekit_room_name: fallbackRoomName || `room-${sessionId.slice(0, 8)}`,
        course_id: null,
        course_title: 'Live Course'
      };
    } else {
      currentSession = {
        ...session,
        course_title: session.courses?.title || 'Live Course'
      };
      // Double check host ownership
      if (session.courses?.host_id === currentUser.user.id) {
        isHost = true;
      }
    }
  } catch (err) {
    console.warn('Fallback session initialization:', err);
    currentSession = {
      id: sessionId,
      title: 'Rimostage Session',
      livekit_room_name: fallbackRoomName || 'rimo-demo',
      course_id: null,
      course_title: 'Live Course'
    };
  }
}

/**
 * Dynamically load LiveKit Client SDK if not already available
 */
async function ensureLiveKitSDK() {
  if (window.LivekitClient || window.livekit) return;

  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/livekit-client@1.15.13/dist/livekit-client.umd.min.js';
    script.onload = () => {
      console.log('LiveKit Client SDK loaded successfully');
      resolve();
    };
    script.onerror = () => reject(new Error('Failed to load LiveKit Client SDK from CDN'));
    document.head.appendChild(script);
  });
}

function setupUI() {
  // Update header titles
  document.getElementById('room-title').textContent = currentSession.title;
  document.getElementById('course-name').textContent = currentSession.course_title;

  const bottomRoomCode = document.getElementById('bottom-room-code');
  if (bottomRoomCode) {
    bottomRoomCode.textContent = currentSession.livekit_room_name || 'Rimostage Live';
  }

  const waitingInitials = document.getElementById('stage-waiting-initials');
  const waitingTitle = document.getElementById('stage-waiting-title');
  const waitingSub = document.getElementById('stage-waiting-sub');
  const displayName = currentUser?.profile?.full_name || 'Rimostage';
  if (waitingInitials) {
    waitingInitials.textContent = getInitials(displayName);
  }

  const hostPanel = document.getElementById('host-controls-panel');
  const stageCanvas = document.getElementById('stage-canvas');
  const studentVideo = document.getElementById('student-video-element');
  const lowDataBtn = document.getElementById('btn-low-data');
  const waitingOverlay = document.getElementById('stage-waiting-overlay');

  if (isHost) {
    // Host sees the compositing Canvas
    stageCanvas.style.display = 'block';
    studentVideo.style.display = 'none';
    if (waitingOverlay) waitingOverlay.style.display = 'none';
    if (hostPanel) hostPanel.style.display = 'block';

    // Show host overlay tabs and stage toolbars
    document.getElementById('tab-overlays-btn')?.style.setProperty('display', 'block');
    document.getElementById('btn-drawer-overlays')?.style.setProperty('display', 'inline-flex');
    document.getElementById('host-media-toolbar')?.style.setProperty('display', 'flex');

    // Setup host record toggle
    const recordToggle = document.getElementById('host-record-toggle');
    if (recordToggle) {
      recordToggle.checked = currentSession.record_enabled !== false;
      recordToggle.addEventListener('change', async (e) => {
        currentSession.record_enabled = e.target.checked;
        if (currentSession.id) {
          try {
            const sb = await getSupabase();
            await sb.from('sessions').update({ record_enabled: e.target.checked }).eq('id', currentSession.id);
          } catch (err) {
            console.warn('Could not update session record_enabled:', err);
          }
        }
      });
    }

    stageCompositor = new StageCompositor(stageCanvas);
    stageCompositor.start();

    // Default lower third with host name
    const hostName = currentUser.profile?.full_name || 'Instructor';
    stageCompositor.setLowerThird({
      name: hostName,
      title: currentSession.title
    });

    setupHostControlListeners();
  } else {
    // Student sees the received video track element
    stageCanvas.style.display = 'none';
    studentVideo.style.display = 'block';
    if (waitingTitle) waitingTitle.textContent = 'Waiting for Host Stage...';
    if (waitingSub) waitingSub.textContent = 'You are connected. Video and slides will appear as soon as the host starts.';
    if (hostPanel) hostPanel.style.display = 'none';
    document.getElementById('tab-overlays-btn')?.style.setProperty('display', 'none');
    document.getElementById('btn-drawer-overlays')?.style.setProperty('display', 'none');
    document.getElementById('host-media-toolbar')?.style.setProperty('display', 'none');

    // Show Low-Data toggle for students
    if (lowDataBtn) {
      lowDataBtn.style.display = 'inline-flex';
      lowDataBtn.addEventListener('click', toggleLowDataMode);
    }

    // Show recording indicator & consent notice for students if session is recorded
    if (currentSession.record_enabled) {
      document.getElementById('recording-badge')?.style.setProperty('display', 'inline-flex');
      document.getElementById('student-consent-notice')?.style.setProperty('display', 'flex');
    }
    document.getElementById('btn-dismiss-consent')?.addEventListener('click', () => {
      document.getElementById('student-consent-notice')?.style.setProperty('display', 'none');
    });

    setupParticipantMediaControls();

    // Enforce subscribe-only for guests unless promoted by host
    if ((currentUser?.isGuest || guestTokenParam) && !guestCanPublish) {
      document.getElementById('btn-toggle-mic')?.style.setProperty('display', 'none');
      document.getElementById('btn-toggle-cam')?.style.setProperty('display', 'none');
    }

    if (!guestChatEnabled) {
      const chatInput = document.getElementById('chat-input');
      const chatBtn = document.getElementById('chat-send-btn');
      if (chatInput) {
        chatInput.disabled = true;
        chatInput.placeholder = 'Guest chat is disabled by the host';
      }
      if (chatBtn) chatBtn.disabled = true;
    }
  }

  // Setup Zoom/Meet drawer, views, popovers, and tools
  setupTabNavigation();
  setupDrawerAndPopovers();
  setupViewSwitcher();
  setupCopyInviteLink();
  setupSessionTimer();
  setupFullscreenToggle();
  setupReactionsAndHandRaise();
  setupPersonalNotepad();
  setupPollsAndQA();
  renderParticipants();
  if (isHost) {
    setupBroadcastEffects();
    if (eventIdParam) setupHostEventControls(eventIdParam);
  }

  // Leave room button (offer post-session signup for guests, never before)
  document.getElementById('btn-leave-room')?.addEventListener('click', async () => {
    if (confirm('Leave this live classroom?')) {
      if (isHost && activeEgressId) {
        await stopRecording();
      }
      if (livekitRoom) livekitRoom.disconnect();
      if (currentUser?.isGuest) {
        const postModal = document.getElementById('modal-post-session-signup');
        if (postModal) {
          postModal.style.display = 'flex';
          postModal.classList.add('active');
          document.getElementById('btn-skip-post-signup')?.addEventListener('click', () => {
            window.location.href = '/index.html';
          });
          return;
        }
      }
      window.location.href = isHost ? '/host-dashboard.html' : '/student-dashboard.html';
    }
  });
}

/**
 * Join LiveKit SFU room via token endpoint
 */
async function joinRoom() {
  const LK = window.LivekitClient || window.livekit;
  if (!LK) {
    console.error('LiveKit SDK not found');
    return;
  }

  const roomName = currentSession.livekit_room_name;
  const identity = currentUser.user.id;
  const name = currentUser.profile?.full_name || currentUser.user.email.split('@')[0];

  try {
    let token = guestServerLivekitToken;
    let livekitUrl = guestServerLivekitUrl;

    if (!token || !livekitUrl) {
      // Request access token from server.js with session and user ID for access verification
      const { res: tokenRes, data: tokenData } = await apiFetch('/api/livekit/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomName,
          identity,
          name,
          isHost,
          sessionId: currentSession.id,
          userId: currentUser.user.id
        })
      });

      // Phase 4: Handle 403 Forbidden / Payment Required
      if (tokenRes.status === 403 || tokenData.code === 'PAYMENT_REQUIRED') {
        alert(tokenData.error || 'Access Denied: Payment or enrollment required to join this live class session.');
        window.location.href = `/course.html?id=${currentSession.course_id}`;
        return;
      }

      if (!tokenRes.ok || !tokenData.token) {
        throw new Error(tokenData.error || 'Failed to obtain LiveKit token');
      }

      token = tokenData.token;
      livekitUrl = tokenData.livekitUrl;
    }

    // Create LiveKit Room with low-bandwidth Dynacast & AdaptiveStream
    livekitRoom = new LK.Room({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: {
        resolution: LK.VideoPresets.h720
      }
    });

    setupRoomEvents(livekitRoom);

    console.log(`Connecting to LiveKit room: ${roomName} at ${livekitUrl}...`);
    await livekitRoom.connect(livekitUrl, token);
    console.log('Connected to LiveKit room!');

    recordRecentActivity({
      userId: currentUser?.user?.id,
      type: 'Live Meet',
      title: currentSession.title || 'Live Classroom',
      subtitle: currentSession.course_title || 'Interactive Stage',
      url: window.location.pathname + window.location.search,
      itemId: currentSession.id || currentSession.livekit_room_name
    });

    // Initialize Chat & Notes modules with host moderation support
    new RoomChat({
      room: livekitRoom,
      sessionId: currentSession.id,
      currentUser,
      isHost,
      messagesContainerId: 'chat-messages-container',
      inputId: 'chat-input',
      sendBtnId: 'chat-send-btn'
    });

    // Bind Host Moderation Actions
    window.moderateDeleteMessage = async (messageId) => {
      if (!confirm('Remove this message from the live chat?')) return;
      try {
        await apiFetch('/api/room/delete-message', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messageId, hostId: currentUser?.user?.id })
        });
        if (livekitRoom?.localParticipant) {
          const encoder = new TextEncoder();
          const data = encoder.encode(JSON.stringify({ type: 'chat_delete', messageId }));
          await livekitRoom.localParticipant.publishData(data, { reliable: true });
        }
        const el = document.getElementById(`chat-msg-${messageId}`);
        if (el) el.innerHTML = '<span style="color: var(--text-muted); font-style: italic; font-size: 0.75rem;">Message removed by host</span>';
      } catch (e) {
        alert('Failed to remove message: ' + e.message);
      }
    };

    window.moderateRemoveUser = async (participantIdentity, name) => {
      if (!confirm(`Remove participant (${name}) from the live stage?`)) return;
      try {
        await apiFetch('/api/room/remove-participant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomName: currentSession.livekit_room_name,
            participantIdentity
          })
        });
        alert(`${name} has been removed from the session.`);
      } catch (e) {
        alert('Failed to remove participant: ' + e.message);
      }
    };

    // Log student/host session attendance and recording consent
    if (currentSession?.id && currentUser?.user?.id) {
      apiFetch('/api/room/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: currentSession.id,
          userId: currentUser.user.id,
          recordingConsentGiven: true
        })
      }).catch(e => console.warn('Attendance logging notice:', e.message));
    }

    new RoomNotesManager({
      courseId: currentSession.course_id,
      sessionId: currentSession.id,
      isHost,
      stageCompositor,
      containerId: 'notes-resources-container',
      livekitRoom
    });

    // If host, begin local media capture and stream stage
    if (isHost) {
      await startHostStagePublishing();
    }
  } catch (err) {
    console.error('Failed to connect to LiveKit room:', err);
    alert('Unable to connect to live room: ' + err.message);
  }
}

/**
 * Host Stage Media Acquisition & Publishing
 */
async function startHostStagePublishing() {
  const LK = window.LivekitClient || window.livekit;

  try {
    // 1. Get Host Camera & Mic
    cameraMediaStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      audio: { echoCancellation: true, noiseSuppression: true }
    });

    // Feed camera to stage compositor
    stageCompositor.setCameraStream(cameraMediaStream);

    // 2. Publish audio track directly through LiveKit
    const audioTrack = cameraMediaStream.getAudioTracks()[0];
    if (audioTrack) {
      const localAudioTrack = new LK.LocalAudioTrack(audioTrack);
      await livekitRoom.localParticipant.publishTrack(localAudioTrack, {
        name: 'host-mic',
        dtx: true // Discontinuous Transmission - saves bandwidth during pauses
      });
    }

    // 3. Publish Stage Canvas Composite as the primary Video Track
    const canvasStream = stageCompositor.getCaptureStream();
    const canvasVideoTrack = canvasStream.getVideoTracks()[0];
    if (canvasVideoTrack) {
      const localStageTrack = new LK.LocalVideoTrack(canvasVideoTrack);
      await livekitRoom.localParticipant.publishTrack(localStageTrack, {
        name: 'stage-composite',
        simulcast: true // Enables 720p / 360p / 180p adaptive layers for viewers
      });
      console.log('Stage canvas composite published to LiveKit!');
    }

    // 4. Start LiveKit Egress recording if record toggle is enabled
    const recordToggle = document.getElementById('host-record-toggle');
    if (recordToggle?.checked) {
      await startRecording();
    }
  } catch (err) {
    console.warn('Host media acquisition warning:', err);
    alert('Notice: Could not access camera/mic: ' + err.message + '. You can still present screen or push slides.');
  }
}

/**
 * Handle LiveKit Room Events (for students and remote participants)
 */
function setupRoomEvents(room) {
  const LK = window.LivekitClient || window.livekit;

  // Handle incoming media tracks for students
  room.on(LK.RoomEvent.TrackSubscribed, (track, publication, participant) => {
    console.log(`Subscribed to remote track: ${track.kind} from ${participant.identity}`);

    if (track.kind === 'video') {
      remoteVideoPublication = publication;
      const studentVideo = document.getElementById('student-video-element');
      const waitingOverlay = document.getElementById('stage-waiting-overlay');
      if (waitingOverlay) waitingOverlay.style.display = 'none';
      track.attach(studentVideo);
      studentVideo.play().catch(e => console.warn('Video playback notice:', e));
    } else if (track.kind === 'audio') {
      // Audio element attached to document body for background playback
      const audioElement = track.attach();
      document.body.appendChild(audioElement);
    }
  });

  room.on(LK.RoomEvent.TrackUnsubscribed, (track) => {
    track.detach();
  });

  // Low-Bandwidth Network Quality Indicator & Reconnection Handling
  room.on(LK.RoomEvent.Reconnecting, () => {
    console.warn('LiveKit room reconnecting...');
    const banner = document.getElementById('reconnecting-banner');
    if (banner) banner.style.display = 'flex';
  });

  room.on(LK.RoomEvent.Reconnected, () => {
    console.log('LiveKit room reconnected!');
    const banner = document.getElementById('reconnecting-banner');
    if (banner) banner.style.display = 'none';
  });

  room.on(LK.RoomEvent.ConnectionQualityChanged, (quality, participant) => {
    if (participant === room.localParticipant) {
      updateNetworkQualityBadge(quality);
      // Auto-fallback warning on poor mobile connection
      if (!isHost && !isAudioOnlyMode && (quality === LK.ConnectionQuality.Poor || quality === LK.ConnectionQuality.Lost)) {
        console.warn('Poor connection detected. Displaying low data mode suggestion.');
        const lowDataBanner = document.getElementById('low-data-banner');
        if (lowDataBanner) lowDataBanner.style.display = 'block';
      }
    }
  });

  room.on(LK.RoomEvent.Disconnected, () => {
    console.log('Disconnected from room');
  });

  // Listen for live recording status, reactions & hand raise broadcast via Data Channel
  room.on('dataReceived', (payload, participant) => {
    try {
      const decoder = new TextDecoder();
      const msg = JSON.parse(decoder.decode(payload));
      if (msg.type === 'recording_status') {
        const badge = document.getElementById('recording-badge');
        if (badge) badge.style.display = msg.isRecording ? 'inline-flex' : 'none';
        if (msg.isRecording && !isHost) {
          document.getElementById('student-consent-notice')?.style.setProperty('display', 'flex');
        }
      } else if (msg.type === 'reaction' && msg.emoji) {
        if (stageCompositor) {
          stageCompositor.triggerReaction(msg.emoji);
        }
      } else if (msg.type === 'hand_raise') {
        const sender = msg.senderName || participant?.name || 'Attendee';
        if (participant?.identity) raisedHands.add(participant.identity);
        showHandRaiseToast(`${sender} raised their hand`);
        renderParticipants();
      } else if (msg.type === 'chat') {
        const sidebar = document.getElementById('room-sidebar');
        const chatTab = document.getElementById('tab-chat');
        const dot = document.getElementById('chat-unread-dot');
        if (dot && (sidebar?.classList.contains('collapsed') || !chatTab?.classList.contains('active'))) {
          dot.style.display = 'block';
        }
      }
    } catch {
      // not a recognized JSON data message
    }
  });

  // Track active participant count & tiles
  const updateAttendeeCount = () => {
    const el = document.getElementById('attendee-count');
    const panelCount = document.getElementById('people-panel-count');
    const total = livekitRoom ? (livekitRoom.participants?.size || 0) + 1 : 1;
    if (el) el.textContent = total;
    if (panelCount) panelCount.textContent = `${total} active`;
    renderParticipants();
  };

  room.on('participantConnected', updateAttendeeCount);
  room.on('participantDisconnected', (participant) => {
    if (participant?.identity) raisedHands.delete(participant.identity);
    updateAttendeeCount();
  });
  room.on('trackMuted', renderParticipants);
  room.on('trackUnmuted', renderParticipants);
  updateAttendeeCount();
}

/**
 * Recording start/stop helpers
 */
async function startRecording() {
  if (!currentSession?.id) return;
  try {
    const { res, data } = await apiFetch('/api/recording/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: currentSession.id,
        roomName: currentSession.livekit_room_name
      })
    });
    if (res.ok && data.egressId) {
      activeEgressId = data.egressId;
      isRecordingActive = true;
      document.getElementById('recording-badge')?.style.setProperty('display', 'inline-flex');
      broadcastRecordingStatus(true);
      console.log('Session recording active. Egress ID:', activeEgressId);
    }
  } catch (err) {
    console.warn('Failed to start session recording:', err);
  }
}

async function stopRecording() {
  if (!activeEgressId) return;
  try {
    await apiFetch('/api/recording/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: currentSession.id,
        egressId: activeEgressId
      })
    });
    console.log('Session recording stopped');
    activeEgressId = null;
    isRecordingActive = false;
    document.getElementById('recording-badge')?.style.setProperty('display', 'none');
    broadcastRecordingStatus(false);
  } catch (err) {
    console.warn('Failed to stop session recording:', err);
  }
}

function broadcastRecordingStatus(isRecording) {
  if (livekitRoom?.localParticipant) {
    try {
      const encoder = new TextEncoder();
      const data = encoder.encode(JSON.stringify({ type: 'recording_status', isRecording }));
      livekitRoom.localParticipant.publishData(data, { reliable: true });
    } catch (e) {
      console.warn('Could not broadcast recording status:', e);
    }
  }
}

function updateNetworkQualityBadge(quality) {
  const dot = document.getElementById('net-quality-dot');
  const label = document.getElementById('net-quality-label');
  if (!dot || !label) return;

  const LK = window.LivekitClient || window.livekit;
  if (quality === LK.ConnectionQuality.Excellent || quality === LK.ConnectionQuality.Good) {
    dot.className = 'net-dot';
    label.textContent = 'Good connection';
  } else if (quality === LK.ConnectionQuality.Poor) {
    dot.className = 'net-dot fair';
    label.textContent = 'Fair connection';
  } else {
    dot.className = 'net-dot poor';
    label.textContent = 'Weak signal';
  }
}

/**
 * Toggle Low-Data (Audio-First) mode for students
 */
function toggleLowDataMode() {
  const btn = document.getElementById('btn-low-data');
  const studentVideo = document.getElementById('student-video-element');
  const banner = document.getElementById('low-data-banner');

  isAudioOnlyMode = !isAudioOnlyMode;

  if (remoteVideoPublication) {
    remoteVideoPublication.setEnabled(!isAudioOnlyMode);
  }

  if (isAudioOnlyMode) {
    btn.classList.add('btn-primary');
    btn.classList.remove('btn-secondary');
    btn.textContent = 'Low Data: ON';
    studentVideo.style.opacity = '0.15';
    if (banner) banner.style.display = 'block';
  } else {
    btn.classList.remove('btn-primary');
    btn.classList.add('btn-secondary');
    btn.textContent = 'Audio-Only Mode';
    studentVideo.style.opacity = '1';
    if (banner) banner.style.display = 'none';
  }
}

/**
 * Host Controls setup (Camera toggle, Screen Share, Layout Presets, Overlays)
 */
function setupHostControlListeners() {
  // Mic mute/unmute
  document.getElementById('btn-toggle-mic')?.addEventListener('click', async () => {
    if (cameraMediaStream) {
      isAudioMuted = !isAudioMuted;
      cameraMediaStream.getAudioTracks().forEach(t => (t.enabled = !isAudioMuted));
      const btn = document.getElementById('btn-toggle-mic');
      const label = btn?.querySelector('.ctrl-label');
      if (label) label.textContent = isAudioMuted ? 'Unmute' : 'Mic';
      btn?.classList.toggle('is-muted', isAudioMuted);
      renderParticipants();
    }
  });

  // Camera toggle
  document.getElementById('btn-toggle-cam')?.addEventListener('click', async () => {
    if (cameraMediaStream) {
      isVideoMuted = !isVideoMuted;
      cameraMediaStream.getVideoTracks().forEach(t => (t.enabled = !isVideoMuted));
      const btn = document.getElementById('btn-toggle-cam');
      const label = btn?.querySelector('.ctrl-label');
      if (label) label.textContent = isVideoMuted ? 'Start Video' : 'Camera';
      btn?.classList.toggle('is-muted', isVideoMuted);
      renderParticipants();
    }
  });

  // Screen share toggle
  document.getElementById('btn-toggle-screen')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-toggle-screen');
    const label = btn?.querySelector('.ctrl-label');
    if (screenMediaStream) {
      // Stop screen share
      screenMediaStream.getTracks().forEach(t => t.stop());
      screenMediaStream = null;
      stageCompositor.setScreenStream(null);
      if (label) label.textContent = 'Share Screen';
      btn?.classList.remove('is-active');
    } else {
      try {
        screenMediaStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        stageCompositor.setScreenStream(screenMediaStream);
        if (label) label.textContent = 'Stop Share';
        btn?.classList.add('is-active');

        screenMediaStream.getVideoTracks()[0].onended = () => {
          screenMediaStream = null;
          stageCompositor.setScreenStream(null);
          if (label) label.textContent = 'Share Screen';
          btn?.classList.remove('is-active');
        };
      } catch (err) {
        console.warn('Screen share error or cancelled:', err);
      }
    }
  });

  // Layout mode buttons
  document.querySelectorAll('.btn-layout').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.btn-layout').forEach(b => {
        b.classList.remove('btn-primary');
        b.classList.add('btn-secondary');
      });
      btn.classList.remove('btn-secondary');
      btn.classList.add('btn-primary');
      const mode = btn.getAttribute('data-layout');
      stageCompositor.setLayoutMode(mode);
      document.getElementById('layout-popover')?.classList.remove('open');
    });
  });

  // Lower Third Toggle & Edit
  const lowerThirdToggle = document.getElementById('toggle-lower-third');
  const lowerThirdNameInput = document.getElementById('lower-third-name');
  const lowerThirdTitleInput = document.getElementById('lower-third-title');

  function updateLowerThird() {
    stageCompositor.setLowerThird({
      visible: lowerThirdToggle.checked,
      name: lowerThirdNameInput.value.trim() || 'Instructor',
      title: lowerThirdTitleInput.value.trim() || currentSession.title
    });
  }

  lowerThirdToggle?.addEventListener('change', updateLowerThird);
  lowerThirdNameInput?.addEventListener('input', updateLowerThird);
  lowerThirdTitleInput?.addEventListener('input', updateLowerThird);

  // Banner Announcement
  const bannerToggle = document.getElementById('toggle-banner');
  const bannerTextInput = document.getElementById('banner-text');

  function updateBanner() {
    stageCompositor.setBanner({
      visible: bannerToggle.checked,
      text: bannerTextInput.value.trim()
    });
  }

  bannerToggle?.addEventListener('change', updateBanner);
  bannerTextInput?.addEventListener('input', updateBanner);
}

function setupParticipantMediaControls() {
  const micBtn = document.getElementById('btn-toggle-mic');
  const camBtn = document.getElementById('btn-toggle-cam');

  // Participants start muted by default in live classes
  isAudioMuted = true;
  isVideoMuted = true;
  if (micBtn) {
    micBtn.classList.add('is-muted');
    const lbl = micBtn.querySelector('.ctrl-label');
    if (lbl) lbl.textContent = 'Unmute';
  }
  if (camBtn) {
    camBtn.classList.add('is-muted');
    const lbl = camBtn.querySelector('.ctrl-label');
    if (lbl) lbl.textContent = 'Start Video';
  }

  micBtn?.addEventListener('click', async () => {
    try {
      if (!livekitRoom?.localParticipant) return;
      isAudioMuted = !isAudioMuted;
      await livekitRoom.localParticipant.setMicrophoneEnabled(!isAudioMuted);
      micBtn.classList.toggle('is-muted', isAudioMuted);
      const lbl = micBtn.querySelector('.ctrl-label');
      if (lbl) lbl.textContent = isAudioMuted ? 'Unmute' : 'Mic';
      renderParticipants();
    } catch (err) {
      console.warn('Mic toggle notice:', err.message);
    }
  });

  camBtn?.addEventListener('click', async () => {
    try {
      if (!livekitRoom?.localParticipant) return;
      isVideoMuted = !isVideoMuted;
      await livekitRoom.localParticipant.setCameraEnabled(!isVideoMuted);
      camBtn.classList.toggle('is-muted', isVideoMuted);
      const lbl = camBtn.querySelector('.ctrl-label');
      if (lbl) lbl.textContent = isVideoMuted ? 'Start Video' : 'Camera';
      renderParticipants();
    } catch (err) {
      console.warn('Camera toggle notice:', err.message);
    }
  });
}

function openDrawerTab(tabId) {
  const sidebar = document.getElementById('room-sidebar');
  if (sidebar) sidebar.classList.remove('collapsed');

  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabContents = document.querySelectorAll('.tab-content');
  const titleEl = document.getElementById('drawer-title');

  tabBtns.forEach(b => {
    const isMatch = b.getAttribute('data-tab') === tabId;
    b.classList.toggle('active', isMatch);
    if (isMatch && titleEl && b.dataset.title) {
      titleEl.textContent = b.dataset.title;
    }
  });
  tabContents.forEach(c => c.classList.toggle('active', c.id === tabId));

  // Sync bottom bar drawer toggle states
  const drawerMap = {
    'tab-people': 'btn-drawer-people',
    'tab-chat': 'btn-drawer-chat',
    'tab-notes': 'btn-drawer-notes',
    'tab-overlays': 'btn-drawer-overlays'
  };
  Object.entries(drawerMap).forEach(([tId, btnId]) => {
    document.getElementById(btnId)?.classList.toggle('is-active', tId === tabId);
  });

  if (tabId === 'tab-chat') {
    const dot = document.getElementById('chat-unread-dot');
    if (dot) dot.style.display = 'none';
  }
}

function toggleDrawerTab(tabId) {
  const sidebar = document.getElementById('room-sidebar');
  const targetBtn = document.querySelector(`.tab-btn[data-tab="${tabId}"]`);
  const isAlreadyOpen = sidebar && !sidebar.classList.contains('collapsed') && targetBtn?.classList.contains('active');
  if (isAlreadyOpen) {
    closeDrawer();
  } else {
    openDrawerTab(tabId);
  }
}

function closeDrawer() {
  const sidebar = document.getElementById('room-sidebar');
  if (sidebar) sidebar.classList.add('collapsed');
  ['btn-drawer-people', 'btn-drawer-chat', 'btn-drawer-notes', 'btn-drawer-overlays'].forEach(id => {
    document.getElementById(id)?.classList.remove('is-active');
  });
}

function setupTabNavigation() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      openDrawerTab(btn.getAttribute('data-tab'));
    });
  });

  document.getElementById('btn-close-drawer')?.addEventListener('click', closeDrawer);
  document.getElementById('btn-drawer-people')?.addEventListener('click', () => toggleDrawerTab('tab-people'));
  document.getElementById('btn-drawer-chat')?.addEventListener('click', () => toggleDrawerTab('tab-chat'));
  document.getElementById('btn-drawer-notes')?.addEventListener('click', () => toggleDrawerTab('tab-notes'));
  document.getElementById('btn-drawer-overlays')?.addEventListener('click', () => toggleDrawerTab('tab-overlays'));

  // Collapse drawer by default on small mobile screens so video stage is primary
  if (window.innerWidth <= 900) {
    closeDrawer();
  }
}

function setupDrawerAndPopovers() {
  const reactBtn = document.getElementById('btn-reactions-menu');
  const reactPop = document.getElementById('reactions-popover');
  const layoutBtn = document.getElementById('btn-layout-menu');
  const layoutPop = document.getElementById('layout-popover');

  reactBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    layoutPop?.classList.remove('open');
    reactPop?.classList.toggle('open');
  });

  layoutBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    reactPop?.classList.remove('open');
    layoutPop?.classList.toggle('open');
  });

  document.addEventListener('click', () => {
    reactPop?.classList.remove('open');
    layoutPop?.classList.remove('open');
  });
}

function setupViewSwitcher() {
  const btnSpeaker = document.getElementById('btn-view-speaker');
  const btnGrid = document.getElementById('btn-view-grid');
  const speakerView = document.getElementById('speaker-view-container');
  const gridView = document.getElementById('gallery-grid-container');

  btnSpeaker?.addEventListener('click', () => {
    btnSpeaker.classList.add('active');
    btnGrid?.classList.remove('active');
    if (speakerView) speakerView.style.display = 'flex';
    gridView?.classList.remove('active');
  });

  btnGrid?.addEventListener('click', () => {
    btnGrid.classList.add('active');
    btnSpeaker?.classList.remove('active');
    if (speakerView) speakerView.style.display = 'none';
    gridView?.classList.add('active');
    renderParticipants();
  });
}

function setupCopyInviteLink() {
  const btn = document.getElementById('btn-copy-room-link');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('host');
      if (url.searchParams.get('role') === 'host') url.searchParams.delete('role');
      await navigator.clipboard.writeText(url.toString());
      const span = btn.querySelector('span');
      if (span) {
        const orig = span.textContent;
        span.textContent = 'Copied!';
        setTimeout(() => { span.textContent = orig; }, 2000);
      }
    } catch {
      alert('Copy this link to invite guests:\n' + window.location.href);
    }
  });
}

function getInitials(name) {
  const parts = String(name || 'U').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function renderParticipants() {
  const filmstrip = document.getElementById('participant-filmstrip');
  const grid = document.getElementById('gallery-grid-container');
  const list = document.getElementById('people-list-container');
  if (!filmstrip && !grid && !list) return;

  const myId = currentUser?.user?.id || 'local';
  const myName = currentUser?.profile?.full_name || 'You';
  const participants = [
    {
      identity: myId,
      name: `${myName} (You)`,
      rawName: myName,
      isLocal: true,
      isHostParticipant: isHost,
      isMuted: isAudioMuted,
      handRaised: raisedHands.has(myId)
    }
  ];

  if (livekitRoom?.participants) {
    livekitRoom.participants.forEach((p) => {
      const audioPub = Array.from(p.audioTracks?.values?.() || [])[0];
      participants.push({
        identity: p.identity,
        name: p.name || p.identity || 'Attendee',
        rawName: p.name || p.identity || 'Attendee',
        isLocal: false,
        isHostParticipant: false,
        isMuted: audioPub ? audioPub.isMuted : true,
        handRaised: raisedHands.has(p.identity)
      });
    });
  }

  const tileHtml = (p) => `
    <div class="participant-tile ${p.isHostParticipant ? 'is-host' : ''} ${p.handRaised ? 'hand-raised' : ''}">
      ${p.handRaised ? '<span class="participant-hand-badge">Hand Raised</span>' : ''}
      <div class="participant-avatar" style="background: ${p.isHostParticipant ? 'linear-gradient(135deg, #2563eb, #1d4ed8)' : '#374151'};">
        ${escapeHtml(getInitials(p.rawName))}
      </div>
      <div class="participant-tile-footer">
        <span class="participant-name-pill">${escapeHtml(p.name)}</span>
        ${p.isMuted ? `
          <span class="participant-status-badge" title="Muted">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><line x1="1" y1="1" x2="23" y2="23"></line><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"></path></svg>
          </span>
        ` : ''}
      </div>
    </div>
  `;

  if (filmstrip) filmstrip.innerHTML = participants.map(tileHtml).join('');
  if (grid) grid.innerHTML = participants.map(tileHtml).join('');

  if (list) {
    list.innerHTML = participants.map(p => `
      <div class="people-row">
        <div style="display: flex; align-items: center; gap: 0.65rem; min-width: 0;">
          <div style="width: 34px; height: 34px; border-radius: 50%; background: ${p.isHostParticipant ? '#2563eb' : '#374151'}; color: #fff; font-weight: 800; font-size: 0.78rem; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
            ${escapeHtml(getInitials(p.rawName))}
          </div>
          <div style="min-width: 0;">
            <div style="font-size: 0.84rem; font-weight: 700; color: #ffffff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
              ${escapeHtml(p.name)}
            </div>
            <div style="font-size: 0.72rem; color: var(--meet-muted);">
              ${p.isHostParticipant ? 'Host' : 'Participant'}${p.handRaised ? ' • Hand Raised' : ''}
            </div>
          </div>
        </div>
        <div style="display: flex; align-items: center; gap: 0.35rem; flex-shrink: 0;">
          <span style="font-size: 0.72rem; font-weight: 700; color: ${p.isMuted ? '#f87171' : '#34d399'};">
            ${p.isMuted ? 'Muted' : 'Live'}
          </span>
          ${isHost && !p.isLocal ? `
            <button class="btn btn-secondary btn-sm" type="button" style="padding: 0.15rem 0.5rem; font-size: 0.7rem; border-radius: 999px;" onclick="window.pinParticipantToStage('${escapeHtml(p.identity)}', '${escapeHtml(p.rawName)}')">${pinnedParticipantId === p.identity ? 'Unpin' : 'Pin'}</button>
            <button class="btn btn-danger btn-sm" type="button" style="padding: 0.15rem 0.5rem; font-size: 0.7rem; border-radius: 999px;" onclick="window.moderateRemoveUser('${escapeHtml(p.identity)}', '${escapeHtml(p.rawName)}')">Remove</button>
          ` : ''}
        </div>
      </div>
    `).join('');
  }
}


/* ========================================================
   LIVE CLASSROOM ADVANCED BROADCAST & INTERACTION CONTROLLER
   ======================================================== */

// --- 1. Session Duration Timer ---
let sessionStartTime = Date.now();
function setupSessionTimer() {
  const timerEl = document.getElementById('session-timer');
  if (!timerEl) return;

  setInterval(() => {
    const elapsedSec = Math.floor((Date.now() - sessionStartTime) / 1000);
    const hrs = String(Math.floor(elapsedSec / 3600)).padStart(2, '0');
    const mins = String(Math.floor((elapsedSec % 3600) / 60)).padStart(2, '0');
    const secs = String(elapsedSec % 60).padStart(2, '0');
    timerEl.textContent = `${hrs}:${mins}:${secs}`;
  }, 1000);
}

// --- 2. Fullscreen Video Stage Mode ---
function setupFullscreenToggle() {
  const btn = document.getElementById('btn-fullscreen');
  const viewport = document.getElementById('stage-viewport-area');
  if (!btn || !viewport) return;

  btn.addEventListener('click', () => {
    const label = btn.querySelector('span');
    if (!document.fullscreenElement) {
      viewport.requestFullscreen?.().catch(() => {});
      if (label) label.textContent = 'Exit Cinema';
    } else {
      document.exitFullscreen?.().catch(() => {});
      if (label) label.textContent = 'Cinema';
    }
  });

  document.addEventListener('fullscreenchange', () => {
    const label = btn.querySelector('span');
    if (!document.fullscreenElement && label) {
      label.textContent = 'Cinema';
    }
  });
}

// --- 3. Live Floating Reactions & Hand-Raise Alerts ---
function setupReactionsAndHandRaise() {
  document.querySelectorAll('.btn-reaction').forEach(btn => {
    if (btn.id === 'btn-raise-hand') return;
    btn.addEventListener('click', () => {
      const label = btn.dataset.emoji || 'Applaud';
      triggerLocalAndBroadcastReaction(label);
      document.getElementById('reactions-popover')?.classList.remove('open');
    });
  });

  const handBtn = document.getElementById('btn-raise-hand');
  const handLabel = document.getElementById('raise-hand-label');
  if (handBtn) {
    handBtn.addEventListener('click', () => {
      const myId = currentUser?.user?.id || 'local';
      const name = currentUser?.profile?.full_name || currentUser?.user?.email?.split('@')[0] || 'Attendee';
      // Broadcast via LiveKit Data Channel
      if (livekitRoom?.localParticipant) {
        const encoder = new TextEncoder();
        const data = encoder.encode(JSON.stringify({ type: 'hand_raise', senderName: name }));
        livekitRoom.localParticipant.publishData(data, { reliable: true });
      }
      raisedHands.add(myId);
      renderParticipants();
      showHandRaiseToast('You raised your hand');
      handBtn.classList.add('is-active');
      if (handLabel) handLabel.textContent = 'Hand Raised';
      setTimeout(() => {
        raisedHands.delete(myId);
        renderParticipants();
        handBtn.classList.remove('is-active');
        if (handLabel) handLabel.textContent = 'Raise Hand';
      }, 5000);
    });
  }
}

function triggerLocalAndBroadcastReaction(emoji) {
  // Show locally on host compositor
  if (stageCompositor) {
    stageCompositor.triggerReaction(emoji);
  }
  // Broadcast via LiveKit
  if (livekitRoom?.localParticipant) {
    const encoder = new TextEncoder();
    const data = encoder.encode(JSON.stringify({ type: 'reaction', emoji }));
    livekitRoom.localParticipant.publishData(data, { reliable: false });
  }
}

function showHandRaiseToast(msg) {
  const toast = document.getElementById('hand-raise-toast');
  const textEl = document.getElementById('hand-raise-msg');
  if (!toast || !textEl) return;
  textEl.textContent = msg;
  toast.style.display = 'block';
  setTimeout(() => {
    toast.style.display = 'none';
  }, 4500);
}

// --- 4. Private Student Notepad with Local Autosave & .txt Export ---
function setupPersonalNotepad() {
  const notepad = document.getElementById('private-class-notes');
  const statusEl = document.getElementById('notes-save-status');
  const countEl = document.getElementById('notes-word-count');
  const exportBtn = document.getElementById('btn-export-notes');
  if (!notepad) return;

  const storageKey = `rimostage_notes_${currentSession?.id || 'open_stage'}`;
  const saved = localStorage.getItem(storageKey);
  if (saved) {
    notepad.value = saved;
    updateNoteStats(saved);
  }

  notepad.addEventListener('input', () => {
    const text = notepad.value;
    localStorage.setItem(storageKey, text);
    if (statusEl) statusEl.textContent = 'Saved just now';
    updateNoteStats(text);
  });

  function updateNoteStats(text) {
    if (!countEl) return;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    countEl.textContent = `${words} word${words !== 1 ? 's' : ''}`;
  }

  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      const text = notepad.value;
      if (!text.trim()) {
        alert('Your notepad is empty.');
        return;
      }
      const title = currentSession?.title || 'Rimostage_Live_Class';
      const blob = new Blob([`RIMOSTAGE LIVE CLASS NOTES\nTopic: ${title}\nDate: ${new Date().toLocaleString()}\n\n${text}`], { type: 'text/plain' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${title.replace(/\s+/g, '_')}_Notes.txt`;
      a.click();
    });
  }

  // Chat Q&A filter pills
  const allBtn = document.getElementById('chat-filter-all');
  const qBtn = document.getElementById('chat-filter-questions');
  if (allBtn && qBtn) {
    allBtn.addEventListener('click', () => {
      allBtn.classList.add('active');
      qBtn.classList.remove('active');
      document.querySelectorAll('#chat-messages-container .chat-msg-row').forEach(row => row.style.display = 'block');
    });
    qBtn.addEventListener('click', () => {
      qBtn.classList.add('active');
      allBtn.classList.remove('active');
      document.querySelectorAll('#chat-messages-container .chat-msg-row').forEach(row => {
        row.style.display = row.classList.contains('is-question') ? 'block' : 'none';
      });
    });
  }
}

// --- 5. Studio Broadcast Visual Effects & Quick-Tap Preset Deck ---
let activePresetIdx = null;
const masterclassDeck = [
  {
    tag: 'DEFINITION',
    theme: 'tech',
    title: 'Asynchronous Execution',
    text: 'A design pattern that executes operations in the background without blocking execution of the main interactive thread.',
    options: []
  },
  {
    tag: 'KEY CONCEPT',
    theme: 'gold',
    title: 'Idempotent Transactions',
    text: 'An operation that produces the exact same outcome whether executed once or repeated dozens of times (critical for payment webhooks).',
    options: []
  },
  {
    tag: 'QUIZ QUESTION',
    theme: 'cyber',
    title: 'Which store is faster?',
    text: 'Tap your choice in the live chat or react with the corresponding emoji!',
    options: ['A) In-Memory Cache (RAM)', 'B) Persistent Disk Database']
  }
];

function setupBroadcastEffects() {
  renderPresetCards();

  // Push Live button
  const pushBtn = document.getElementById('btn-push-concept-live');
  if (pushBtn) {
    pushBtn.addEventListener('click', () => {
      const tag = document.getElementById('concept-tag-select')?.value || 'DEFINITION';
      const theme = document.getElementById('concept-theme-select')?.value || 'tech';
      const title = document.getElementById('concept-title-input')?.value?.trim();
      const text = document.getElementById('concept-text-input')?.value?.trim();
      const optionsRaw = document.getElementById('concept-options-input')?.value?.trim() || '';
      const options = optionsRaw ? optionsRaw.split(',').map(s => s.trim()).filter(Boolean) : [];

      if (!title) {
        alert('Please enter a term or headline title for this concept card.');
        return;
      }

      if (stageCompositor) {
        stageCompositor.setConceptCard({
          visible: true,
          tag,
          theme,
          title,
          text,
          options
        });
      }

      pushBtn.textContent = 'Live on Stage';
      pushBtn.classList.remove('btn-primary');
      pushBtn.classList.add('btn-success');
      setTimeout(() => {
        pushBtn.textContent = 'Push Live to Stage';
        pushBtn.classList.remove('btn-success');
        pushBtn.classList.add('btn-primary');
      }, 3000);
    });
  }

  // Save as Preset button
  const savePresetBtn = document.getElementById('btn-save-as-preset');
  if (savePresetBtn) {
    savePresetBtn.addEventListener('click', () => {
      const tag = document.getElementById('concept-tag-select')?.value || 'DEFINITION';
      const theme = document.getElementById('concept-theme-select')?.value || 'tech';
      const title = document.getElementById('concept-title-input')?.value?.trim();
      const text = document.getElementById('concept-text-input')?.value?.trim();
      const optionsRaw = document.getElementById('concept-options-input')?.value?.trim() || '';
      const options = optionsRaw ? optionsRaw.split(',').map(s => s.trim()).filter(Boolean) : [];

      if (!title) {
        alert('Please enter a term or title to save as a preset card.');
        return;
      }

      masterclassDeck.unshift({ tag, theme, title, text, options });
      renderPresetCards();
      alert('Card added to Quick-Tap Deck!');
    });
  }

  // Clear All Stage Overlays
  const clearBtn = document.getElementById('btn-clear-stage-overlays');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      if (stageCompositor) {
        stageCompositor.clearConceptCard();
        stageCompositor.clearPushedItem();
        stageCompositor.setTicker({ visible: false, text: '' });
      }
      activePresetIdx = null;
      renderPresetCards();
      const tickerToggle = document.getElementById('toggle-ticker');
      if (tickerToggle) tickerToggle.checked = false;
    });
  }

  // Bottom Ticker toggle
  const tickerToggle = document.getElementById('toggle-ticker');
  const tickerInput = document.getElementById('ticker-text');
  function updateTicker() {
    if (!stageCompositor) return;
    stageCompositor.setTicker({
      visible: tickerToggle.checked,
      text: tickerInput?.value?.trim() || ' Live Masterclass • Ask questions in the Live Chat'
    });
  }
  tickerToggle?.addEventListener('change', updateTicker);
  tickerInput?.addEventListener('input', updateTicker);
}

function renderPresetCards() {
  const container = document.getElementById('preset-cards-container');
  if (!container) return;

  container.innerHTML = masterclassDeck.map((card, idx) => {
    const isActive = activePresetIdx === idx;
    return `
      <div class="preset-card-item ${isActive ? 'active' : ''}">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.35rem;">
          <span style="font-size: 0.68rem; font-weight: 800; color: #38bdf8; text-transform: uppercase;">
            ${escapeHtml(card.tag)} • ${escapeHtml(card.theme)}
          </span>
          <button class="btn ${isActive ? 'btn-danger' : 'btn-primary'} btn-sm" onclick="window.toggleStagePreset(${idx})" style="font-size: 0.72rem; padding: 0.2rem 0.65rem; border-radius: 999px;">
            ${isActive ? 'Dismiss' : 'Show on Stage'}
          </button>
        </div>
        <div style="font-weight: 800; font-size: 0.88rem; color: #ffffff;">${escapeHtml(card.title)}</div>
        <div style="font-size: 0.78rem; color: #cbd5e1; margin-top: 0.2rem; line-height: 1.4;">
          ${escapeHtml(card.text)}
        </div>
      </div>
    `;
  }).join('');
}

window.toggleStagePreset = function(idx) {
  if (activePresetIdx === idx) {
    // Dismiss
    activePresetIdx = null;
    stageCompositor?.clearConceptCard();
  } else {
    // Show on Stage
    activePresetIdx = idx;
    const card = masterclassDeck[idx];
    if (stageCompositor && card) {
      stageCompositor.setConceptCard({
        visible: true,
        tag: card.tag,
        theme: card.theme,
        title: card.title,
        text: card.text,
        options: card.options
      });
    }
  }
  renderPresetCards();
};

function setupHostEventControls(eventId) {
  const panel = document.getElementById('host-event-controls-panel');
  if (!panel) return;
  panel.style.display = 'block';

  const waitingToggle = document.getElementById('ctrl-waiting-room');
  const lockToggle = document.getElementById('ctrl-lock-room');
  const chatToggle = document.getElementById('ctrl-guest-chat');

  if (waitingToggle && currentSession) waitingToggle.checked = Boolean(currentSession.waiting_room);
  if (lockToggle && currentSession) lockToggle.checked = Boolean(currentSession.is_locked);
  if (chatToggle && currentSession) chatToggle.checked = currentSession.guest_chat_enabled !== false;

  const pushControls = async () => {
    try {
      await apiFetch(`/api/events/${encodeURIComponent(eventId)}/controls`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId: currentUser?.user?.id,
          waitingRoom: Boolean(waitingToggle?.checked),
          isLocked: Boolean(lockToggle?.checked),
          guestChatEnabled: Boolean(chatToggle?.checked)
        })
      });
    } catch (err) {
      console.warn('Could not update event controls:', err.message);
    }
  };

  waitingToggle?.addEventListener('change', pushControls);
  lockToggle?.addEventListener('change', pushControls);
  chatToggle?.addEventListener('change', pushControls);

  const refreshGuestQueue = async () => {
    try {
      const { res, data } = await apiFetch(`/api/events/${encodeURIComponent(eventId)}/guests`);
      if (!res.ok || !Array.isArray(data.guests)) return;
      const waiting = data.guests.filter(g => g.status === 'waiting');
      const box = document.getElementById('host-waiting-guests-box');
      const list = document.getElementById('host-waiting-guests-list');
      if (!box || !list) return;
      if (waiting.length === 0) {
        box.style.display = 'none';
        list.innerHTML = '';
      } else {
        box.style.display = 'block';
        list.innerHTML = waiting.map(g => `
          <div style="display:flex; justify-content:space-between; align-items:center; gap:0.4rem; margin-bottom:0.35rem; font-size:0.78rem;">
            <span>${escapeHtml(g.display_name)}</span>
            <div style="display:flex; gap:0.25rem;">
              <button type="button" class="btn btn-primary btn-sm" style="padding:0.12rem 0.45rem; font-size:0.7rem;" onclick="window.admitWaitingGuest('${g.id}', 'admit')">Admit</button>
              <button type="button" class="btn btn-danger btn-sm" style="padding:0.12rem 0.45rem; font-size:0.7rem;" onclick="window.admitWaitingGuest('${g.id}', 'deny')">Deny</button>
            </div>
          </div>
        `).join('');
      }
    } catch (_) {}
  };

  window.admitWaitingGuest = async (guestId, action) => {
    await apiFetch(`/api/guests/${encodeURIComponent(guestId)}/admit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    refreshGuestQueue();
  };

  refreshGuestQueue();
  setInterval(refreshGuestQueue, 5000);

  document.getElementById('btn-invite-cohost')?.addEventListener('click', async () => {
    const name = prompt('Co-host name:', 'Co-Host');
    if (!name) return;
    const { res, data } = await apiFetch(`/api/events/${encodeURIComponent(eventId)}/cohosts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    if (res.ok && data.cohostUrl) {
      await navigator.clipboard.writeText(data.cohostUrl).catch(() => {});
      alert('Co-Host invite link copied to clipboard:\n' + data.cohostUrl);
    }
  });

  document.getElementById('btn-sell-replay-now')?.addEventListener('click', async () => {
    const priceNgn = prompt('Replay price in NGN (0 for free):', '2000');
    if (priceNgn === null) return;
    const { res, data } = await apiFetch(`/api/events/${encodeURIComponent(eventId)}/sell-replay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceKobo: Math.round((parseFloat(priceNgn) || 0) * 100) })
    });
    if (res.ok) {
      alert(`Replay published! ${data.sharePath ? `Share link: ${window.location.origin}${data.sharePath}` : ''}`);
    }
  });
}

window.pinParticipantToStage = (identity, name) => {
  pinnedParticipantId = pinnedParticipantId === identity ? null : identity;
  if (stageCompositor) {
    if (pinnedParticipantId) {
      stageCompositor.setLowerThird({ visible: true, name, title: 'Pinned Speaker' });
    } else {
      stageCompositor.setLowerThird({ visible: false });
    }
  }
  renderParticipants();
};

function setupPollsAndQA() {
  const roomKey = currentSession?.id || currentSession?.livekit_room_name || 'open-stage';
  const hostPollBox = document.getElementById('host-create-poll-box');
  if (isHost && hostPollBox) hostPollBox.style.display = 'block';

  const pollsContainer = document.getElementById('live-polls-container');
  const qaContainer = document.getElementById('live-qa-container');

  async function refreshPolls() {
    if (!pollsContainer) return;
    try {
      const res = await fetch(`/api/live/polls/${encodeURIComponent(roomKey)}`);
      const data = await res.json();
      const polls = data.polls || [];
      if (polls.length === 0) {
        pollsContainer.innerHTML = '<div style="font-size:0.8rem; color:var(--meet-muted);">No active polls yet.</div>';
        return;
      }
      pollsContainer.innerHTML = polls.map(p => `
        <div class="studio-card" style="margin-bottom:0;">
          <div style="font-weight:800; font-size:0.86rem; color:#fff; margin-bottom:0.45rem;">${escapeHtml(p.question)}</div>
          ${(p.options || []).map((opt, idx) => {
            const count = (p.counts && p.counts[idx]) || 0;
            const pct = p.totalVotes > 0 ? Math.round((count / p.totalVotes) * 100) : 0;
            return `
              <button type="button" class="btn btn-secondary btn-sm btn-vote-poll" data-poll="${escapeHtml(p.id)}" data-idx="${idx}" style="width:100%; justify-content:space-between; margin-bottom:0.35rem; font-size:0.78rem;">
                <span>${escapeHtml(opt.text)}</span>
                <span>${pct}% (${count})</span>
              </button>
            `;
          }).join('')}
        </div>
      `).join('');

      pollsContainer.querySelectorAll('.btn-vote-poll').forEach(b => {
        b.addEventListener('click', async () => {
          await fetch(`/api/live/polls/${encodeURIComponent(b.dataset.poll)}/vote`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ voterId: currentUser?.user?.id || 'guest', optionIndex: parseInt(b.dataset.idx, 10) })
          });
          refreshPolls();
        });
      });
    } catch (_) {}
  }

  async function refreshQA() {
    if (!qaContainer) return;
    try {
      const res = await fetch(`/api/live/qa/${encodeURIComponent(roomKey)}`);
      const data = await res.json();
      const qs = data.questions || [];
      if (qs.length === 0) {
        qaContainer.innerHTML = '<div style="font-size:0.8rem; color:var(--meet-muted);">No questions yet.</div>';
        return;
      }
      qaContainer.innerHTML = qs.map(q => `
        <div class="studio-card" style="margin-bottom:0; padding:0.7rem;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem;">
            <div>
              <div style="font-size:0.72rem; color:#93c5fd; font-weight:700;">${escapeHtml(q.author_name)} ${q.is_answered ? '• Answered' : ''}</div>
              <div style="font-size:0.83rem; color:#fff; margin-top:0.15rem;">${escapeHtml(q.question_text)}</div>
            </div>
            <button type="button" class="btn btn-secondary btn-sm btn-upvote-qa" data-id="${escapeHtml(q.id)}" style="font-size:0.72rem; padding:0.2rem 0.55rem; border-radius:999px;">
              +${q.upvotes || 1}
            </button>
          </div>
          ${isHost && !q.is_answered ? `<button type="button" class="btn btn-primary btn-sm btn-answer-qa" data-id="${escapeHtml(q.id)}" style="margin-top:0.4rem; font-size:0.7rem; padding:0.15rem 0.5rem;">Mark Answered</button>` : ''}
        </div>
      `).join('');

      qaContainer.querySelectorAll('.btn-upvote-qa').forEach(b => {
        b.addEventListener('click', async () => {
          await fetch(`/api/live/qa/${encodeURIComponent(b.dataset.id)}/upvote`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ voterId: currentUser?.user?.id || 'guest' })
          });
          refreshQA();
        });
      });

      qaContainer.querySelectorAll('.btn-answer-qa').forEach(b => {
        b.addEventListener('click', async () => {
          await fetch(`/api/live/qa/${encodeURIComponent(b.dataset.id)}/answer`, { method: 'POST' });
          refreshQA();
        });
      });
    } catch (_) {}
  }

  document.getElementById('form-create-poll')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = document.getElementById('poll-question-input').value.trim();
    const opts = document.getElementById('poll-options-input').value.split(',').map(s => s.trim()).filter(Boolean);
    if (!q || opts.length < 2) return alert('Enter a question and at least 2 comma-separated options.');
    await fetch('/api/live/polls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: roomKey, question: q, options: opts, createdBy: currentUser?.user?.id })
    });
    document.getElementById('form-create-poll').reset();
    refreshPolls();
  });

  document.getElementById('form-submit-qa')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('qa-question-input');
    const txt = input?.value.trim();
    if (!txt) return;
    await fetch('/api/live/qa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: roomKey,
        authorId: currentUser?.user?.id || 'guest',
        authorName: currentUser?.profile?.full_name || 'Guest',
        questionText: txt
      })
    });
    input.value = '';
    refreshQA();
  });

  document.getElementById('form-post-event-feedback')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await fetch(`/api/events/${encodeURIComponent(roomKey)}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        respondentName: currentUser?.profile?.full_name || 'Guest',
        rating: parseInt(document.getElementById('post-fb-rating').value, 10) || 5,
        comment: document.getElementById('post-fb-comment').value.trim()
      })
    });
    document.getElementById('form-post-event-feedback').innerHTML = '<div style="color:#34d399; font-weight:800; font-size:0.84rem;">Thank you for your feedback!</div>';
  });

  refreshPolls();
  refreshQA();
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
