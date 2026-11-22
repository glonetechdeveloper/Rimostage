/**
 * Live Room Controller for Rimostage
 * Orchestrates LiveKit connections, Stage Compositor publishing, Chat, Notes, and Low-Bandwidth Mode.
 */
import { getCurrentUser, getSupabase, apiFetch } from './supabase.js';
import { StageCompositor, LayoutModes } from './stage.js';
import { RoomChat } from './chat.js';
import { RoomNotesManager } from './notes.js';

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

export async function initRoom() {
  currentUser = await getCurrentUser();
  if (!currentUser) {
    sessionStorage.setItem('rimostage_redirect_after_login', window.location.href);
    window.location.href = '/login.html';
    return;
  }

  const urlParams = new URLSearchParams(window.location.search);
  const sessionId = urlParams.get('sessionId');
  const roomNameParam = urlParams.get('room');
  const isHostParam = urlParams.get('host') === 'true';

  // Determine host status based on profile role and URL param
  isHost = isHostParam && currentUser.profile?.role === 'host';

  await loadSessionData(sessionId, roomNameParam);
  setupUI();
  await ensureLiveKitSDK();
  await joinRoom();
}

/**
 * Load session and course details from Supabase
 */
async function loadSessionData(sessionId, fallbackRoomName) {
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

  const hostPanel = document.getElementById('host-controls-panel');
  const stageCanvas = document.getElementById('stage-canvas');
  const studentVideo = document.getElementById('student-video-element');
  const lowDataBtn = document.getElementById('btn-low-data');

  if (isHost) {
    // Host sees the compositing Canvas
    stageCanvas.style.display = 'block';
    studentVideo.style.display = 'none';
    if (hostPanel) hostPanel.style.display = 'block';

    // Show host overlay tabs and stage toolbars
    document.getElementById('tab-overlays-btn')?.style.setProperty('display', 'block');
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
    if (hostPanel) hostPanel.style.display = 'none';
    document.getElementById('tab-overlays-btn')?.style.setProperty('display', 'none');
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
  }

  // Setup sidebar tab switches
  setupTabNavigation();

  // Leave room button
  document.getElementById('btn-leave-room')?.addEventListener('click', async () => {
    if (confirm('Leave this live classroom?')) {
      if (isHost && activeEgressId) {
        await stopRecording();
      }
      if (livekitRoom) livekitRoom.disconnect();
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

    const { token, livekitUrl } = tokenData;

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

  // Listen for live recording status broadcast via Data Channel
  room.on('dataReceived', (payload) => {
    try {
      const decoder = new TextDecoder();
      const msg = JSON.parse(decoder.decode(payload));
      if (msg.type === 'recording_status') {
        const badge = document.getElementById('recording-badge');
        if (badge) badge.style.display = msg.isRecording ? 'inline-flex' : 'none';
        if (msg.isRecording && !isHost) {
          document.getElementById('student-consent-notice')?.style.setProperty('display', 'flex');
        }
      }
    } catch {
      // not recording status message
    }
  });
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
      btn.textContent = isAudioMuted ? 'Unmute' : 'Mic';
      btn.className = isAudioMuted ? 'btn btn-danger btn-sm' : 'btn btn-secondary btn-sm';
    }
  });

  // Camera toggle
  document.getElementById('btn-toggle-cam')?.addEventListener('click', async () => {
    if (cameraMediaStream) {
      isVideoMuted = !isVideoMuted;
      cameraMediaStream.getVideoTracks().forEach(t => (t.enabled = !isVideoMuted));
      const btn = document.getElementById('btn-toggle-cam');
      btn.textContent = isVideoMuted ? 'Start Video' : 'Cam';
      btn.className = isVideoMuted ? 'btn btn-danger btn-sm' : 'btn btn-secondary btn-sm';
    }
  });

  // Screen share toggle
  document.getElementById('btn-toggle-screen')?.addEventListener('click', async () => {
    if (screenMediaStream) {
      // Stop screen share
      screenMediaStream.getTracks().forEach(t => t.stop());
      screenMediaStream = null;
      stageCompositor.setScreenStream(null);
      document.getElementById('btn-toggle-screen').textContent = 'Share Screen';
    } else {
      try {
        screenMediaStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        stageCompositor.setScreenStream(screenMediaStream);
        document.getElementById('btn-toggle-screen').textContent = 'Stop Share';

        screenMediaStream.getVideoTracks()[0].onended = () => {
          screenMediaStream = null;
          stageCompositor.setScreenStream(null);
          document.getElementById('btn-toggle-screen').textContent = 'Share Screen';
        };
      } catch (err) {
        console.warn('Screen share error or cancelled:', err);
      }
    }
  });

  // Layout mode buttons
  document.querySelectorAll('.btn-layout').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.btn-layout').forEach(b => b.classList.remove('btn-primary'));
      btn.classList.add('btn-primary');
      const mode = btn.getAttribute('data-layout');
      stageCompositor.setLayoutMode(mode);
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

function setupTabNavigation() {
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabContents = document.querySelectorAll('.tab-content');

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      tabContents.forEach(c => c.classList.remove('active'));

      btn.classList.add('active');
      const targetId = btn.getAttribute('data-tab');
      document.getElementById(targetId)?.classList.add('active');
    });
  });
}
