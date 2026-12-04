/**
 * Replay & Course Video Player Controller
 * Integrates Mux Player with signed JWT playback tokens, archived chat, and course notes.
 */
import { getCurrentUser, getSupabase, apiFetch } from './supabase.js';
import { protectPage } from './auth.js';
import { initiateCheckout } from './checkout.js';
import { recordRecentActivity } from './activity.js';

let currentUser = null;
let currentItem = null;
let isRecording = false;

export async function initReplayPage() {
  currentUser = await protectPage();
  if (!currentUser) return;

  const urlParams = new URLSearchParams(window.location.search);
  const recordingId = urlParams.get('recordingId');
  const videoId = urlParams.get('videoId');

  if (!recordingId && !videoId) {
    alert('No video or recording ID specified.');
    window.location.href = currentUser.profile?.role === 'host' ? '/host-dashboard.html' : '/student-dashboard.html';
    return;
  }

  // Adjust Back button based on role
  const backLink = document.getElementById('btn-back-link');
  if (backLink) {
    backLink.href = currentUser.profile?.role === 'host' ? '/host-dashboard.html' : '/student-dashboard.html';
  }

  setupTabNavigation();

  if (recordingId) {
    isRecording = true;
    await loadRecording(recordingId);
  } else {
    isRecording = false;
    await loadCourseVideo(videoId);
  }
}

async function loadRecording(recordingId) {
  try {
    const sb = await getSupabase();
    const { data: rec, error } = await sb
      .from('recordings')
      .select('*, sessions(*, courses(*, profiles(full_name)))')
      .eq('id', recordingId)
      .single();

    if (error || !rec) {
      showError('Recording replay not found or not published.');
      return;
    }

    currentItem = rec;
    const session = rec.sessions;
    const course = session?.courses;
    const title = rec.title || session?.title || 'Live Replay';

    // Populate header & metadata
    document.getElementById('video-header-title').textContent = title;
    document.getElementById('video-type-badge').textContent = 'LIVE REPLAY';
    document.getElementById('video-type-badge').className = 'badge-role badge-student';
    document.getElementById('video-course-name').textContent = course?.title || 'Course';

    document.getElementById('video-main-title').textContent = title;
    document.getElementById('video-date').textContent = new Date(rec.created_at).toLocaleDateString();
    document.getElementById('video-duration').textContent = formatDuration(rec.duration_seconds);
    document.getElementById('video-description').textContent = session?.title
      ? `Recorded broadcast from live session: "${session.title}". Taught by ${course?.profiles?.full_name || 'Instructor'}.`
      : 'Live classroom stage replay.';

    // Initialize Mux Player with signed playback token
    await initializeMuxPlayer(rec.mux_playback_id, { recordingId: rec.id });

    recordRecentActivity({
      userId: currentUser?.user?.id,
      type: 'Replay',
      title,
      subtitle: course?.title || 'Recorded Session',
      url: window.location.pathname + window.location.search,
      itemId: rec.id
    });

    // Track replay view count (Phase 5)
    apiFetch('/api/views/increment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemType: 'recording', itemId: rec.id })
    }).catch(e => console.warn('View increment notice:', e.message));

    // Load session chat & course notes
    if (session?.id) {
      await loadSessionChat(session.id);
    }
    if (course?.id) {
      await loadCourseMaterials(course.id);
    }
  } catch (err) {
    console.error('Error loading recording replay:', err);
    showError(err.message);
  }
}

async function loadCourseVideo(videoId) {
  try {
    const sb = await getSupabase();
    const { data: video, error } = await sb
      .from('course_videos')
      .select('*, courses(*, profiles(full_name))')
      .eq('id', videoId)
      .single();

    if (error || !video) {
      showError('Course video lesson not found or not published.');
      return;
    }

    currentItem = video;
    const course = video.courses;
    const title = `Lesson ${video.lesson_number}: ${video.title}`;

    document.getElementById('video-header-title').textContent = title;
    document.getElementById('video-type-badge').textContent = 'LESSON VIDEO';
    document.getElementById('video-type-badge').className = 'badge-role badge-host';
    document.getElementById('video-course-name').textContent = course?.title || 'Course';

    document.getElementById('video-main-title').textContent = title;
    document.getElementById('video-date').textContent = new Date(video.created_at).toLocaleDateString();
    document.getElementById('video-duration').textContent = formatDuration(video.duration_seconds);
    document.getElementById('video-description').textContent = video.description || `Pre-recorded lesson for ${course?.title || 'this course'}.`;

    // Initialize Mux Player
    await initializeMuxPlayer(video.mux_playback_id, { videoId: video.id });

    recordRecentActivity({
      userId: currentUser?.user?.id,
      type: 'Course Video',
      title,
      subtitle: course?.title || 'Course Lesson',
      url: window.location.pathname + window.location.search,
      itemId: video.id
    });

    // Track course video view count (Phase 5)
    apiFetch('/api/views/increment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemType: 'course_video', itemId: video.id })
    }).catch(e => console.warn('View increment notice:', e.message));

    // Pre-recorded lessons do not have live chat, so show note
    const chatContainer = document.getElementById('replay-chat-container');
    if (chatContainer) {
      chatContainer.innerHTML = `
        <div style="color: var(--text-muted); font-size: 0.85rem; text-align: center; padding: 2rem 1rem;">
          Chat is only recorded for live broadcast sessions.<br>
          <span style="font-size: 0.75rem;">Check out the Notes & Resources tab for attached course handouts.</span>
        </div>
      `;
    }

    if (course?.id) {
      await loadCourseMaterials(course.id);
    }
  } catch (err) {
    console.error('Error loading course video lesson:', err);
    showError(err.message);
  }
}

/**
 * Request signed playback token and mount Mux Player
 */
async function initializeMuxPlayer(playbackId, { recordingId, videoId }) {
  const wrapper = document.getElementById('player-wrapper');

  if (!playbackId) {
    wrapper.innerHTML = `
      <div class="alert alert-warning" style="margin: 2rem;">
        This video is currently being processed by Mux. Please check back in a few moments.
      </div>
    `;
    return;
  }

  try {
    const isHost = currentUser.profile?.role === 'host';

    // Show viewer email watermark overlay for content protection
    const wm = document.getElementById('viewer-watermark');
    if (wm && currentUser?.user?.email) {
      wm.textContent = `${currentUser.user.email}`;
      wm.style.display = 'block';
    }

    // 1. Request signed playback token from server.js
    const { res: tokenRes, data: tokenData } = await apiFetch('/api/mux/playback-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playbackId,
        recordingId,
        videoId,
        userId: currentUser.user.id,
        isHost
      })
    });

    // Phase 4: Handle 403 Forbidden / Payment Required
    if (tokenRes.status === 403 || tokenData.code === 'PAYMENT_REQUIRED') {
      const itemType = recordingId ? 'recording' : 'course_video';
      const itemId = recordingId || videoId;
      wrapper.innerHTML = `
        <div style="text-align: center; padding: 3rem 1.5rem; max-width: 460px; margin: 0 auto; color: #ffffff;">
          <div style="width: 52px; height: 52px; border-radius: 50%; background: rgba(239, 68, 68, 0.15); color: #f87171; display: flex; align-items: center; justify-content: center; font-size: 0.9rem; font-weight: 800; margin: 0 auto 1rem auto; border: 1px solid rgba(239, 68, 68, 0.3);">
            LOCKED
          </div>
          <span class="badge-role badge-host" style="margin-bottom: 0.5rem; display: inline-block;">PURCHASE REQUIRED</span>
          <h2 style="font-size: 1.35rem; font-weight: 800; margin-bottom: 0.5rem; color: #ffffff;">Access Restricted</h2>
          <p style="color: #94a3b8; font-size: 0.9rem; line-height: 1.5; margin-bottom: 1.5rem;">
            You need an active enrollment or purchase grant to stream this recorded video.
          </p>
          <button id="btn-unlock-replay" class="btn btn-primary btn-lg" style="width: 100%;">
            Unlock Access with Paystack
          </button>
        </div>
      `;

      document.getElementById('btn-unlock-replay')?.addEventListener('click', () => {
        initiateCheckout({
          itemType,
          itemId,
          onSuccess: () => window.location.reload()
        });
      });
      return;
    }

    if (!tokenRes.ok || !tokenData.token) {
      throw new Error(tokenData.error || 'Failed to acquire secure playback authorization');
    }

    const { token } = tokenData;

    // 2. Mount Mux Player Web Component
    wrapper.innerHTML = '';
    const player = document.createElement('mux-player');
    player.id = 'mux-player';
    player.setAttribute('playback-id', playbackId);
    player.setAttribute('playback-token', token);
    player.setAttribute('stream-type', 'on-demand');
    player.setAttribute('controls', '');
    player.setAttribute('autoplay', 'false');
    player.setAttribute('preload', 'metadata');
    player.setAttribute('metadata-video-title', document.getElementById('video-main-title')?.textContent || 'Video');

    wrapper.appendChild(player);

    // 3. Phase 4: Overlay moving viewer watermark (Student's email & ID)
    if (currentUser?.user?.email) {
      const watermark = document.createElement('div');
      watermark.className = 'video-watermark-overlay';
      watermark.textContent = `${currentUser.user.email} • ID: ${currentUser.user.id.slice(0, 8)}`;
      wrapper.appendChild(watermark);
    }
  } catch (err) {
    console.error('Mux Player initialization error:', err);
    wrapper.innerHTML = `
      <div class="alert alert-error" style="margin: 2rem;">
        Failed to initialize secure playback: ${escapeHtml(err.message)}
      </div>
    `;
  }
}

/**
 * Load archived session chat history
 */
async function loadSessionChat(sessionId) {
  const container = document.getElementById('replay-chat-container');
  if (!container) return;

  try {
    const sb = await getSupabase();
    const { data: messages, error } = await sb
      .from('messages')
      .select('*')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true });

    if (error || !messages || messages.length === 0) {
      container.innerHTML = `
        <div style="color: var(--text-muted); font-size: 0.85rem; text-align: center; padding: 2rem 0;">
          No live chat messages were sent during this session.
        </div>
      `;
      return;
    }

    container.innerHTML = messages.map(msg => {
      const timeStr = new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const isOwn = msg.sender_id === currentUser.user.id;

      return `
        <div class="chat-bubble ${isOwn ? 'own' : ''}">
          <div class="chat-sender">
            <span>${escapeHtml(msg.sender_name)} ${isOwn ? '(You)' : ''}</span>
            <span class="chat-time">${timeStr}</span>
          </div>
          <div>${escapeHtml(msg.content)}</div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.warn('Could not load archived chat:', err);
  }
}

/**
 * Load course notes and handouts
 */
async function loadCourseMaterials(courseId) {
  const container = document.getElementById('replay-notes-container');
  if (!container) return;

  try {
    const sb = await getSupabase();
    const [notesRes, resRes] = await Promise.all([
      sb.from('notes').select('*').eq('course_id', courseId).order('created_at', { ascending: false }),
      sb.from('resources').select('*').eq('course_id', courseId).order('created_at', { ascending: false })
    ]);

    const notes = notesRes.data || [];
    const resources = resRes.data || [];

    if (notes.length === 0 && resources.length === 0) {
      container.innerHTML = `<div style="color: var(--text-muted); font-size: 0.85rem; text-align: center; padding: 2rem 0;">No notes or resources attached to this course.</div>`;
      return;
    }

    let html = '';

    if (notes.length > 0) {
      html += `<div style="font-weight: 700; font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase; margin-bottom: 0.5rem; letter-spacing: 0.05em;">Lecture Notes</div>`;
      notes.forEach(note => {
        html += `
          <div class="resource-item">
            <div class="resource-header">
              <strong style="color: var(--text-primary); font-size: 0.9rem;">${escapeHtml(note.title)}</strong>
              <span class="resource-badge">Note</span>
            </div>
            <div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.35rem; white-space: pre-wrap;">
              ${escapeHtml(note.content)}
            </div>
          </div>
        `;
      });
    }

    if (resources.length > 0) {
      html += `<div style="font-weight: 700; font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase; margin: 1rem 0 0.5rem 0; letter-spacing: 0.05em;">Handouts & Links</div>`;
      resources.forEach(r => {
        html += `
          <div class="resource-item">
            <div class="resource-header">
              <strong style="color: var(--text-primary); font-size: 0.9rem;">${escapeHtml(r.title)}</strong>
              <span class="resource-badge">${escapeHtml(r.type)}</span>
            </div>
            <a href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer" style="font-size: 0.8rem; word-break: break-all; display: block; margin-top: 0.3rem;">
              ${escapeHtml(r.url)}
            </a>
          </div>
        `;
      });
    }

    container.innerHTML = html;
  } catch (err) {
    console.warn('Could not load course materials:', err);
  }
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

function showError(msg) {
  const wrapper = document.getElementById('player-wrapper');
  if (wrapper) {
    wrapper.innerHTML = `<div class="alert alert-error" style="margin: 2rem;">${escapeHtml(msg)}</div>`;
  }
}

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return '0m';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>'"]/g, tag => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag] || tag));
}
