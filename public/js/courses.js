/**
 * Course details & session listing logic with Phase 4 Paystack Pricing & Access Control
 */
import { getSupabase } from './supabase.js';
import { protectPage } from './auth.js';
import { initiateCheckout, formatKoboToNGN } from './checkout.js';

let currentUser = null;
let courseId = null;
let isHost = false;
let hasCourseAccess = false;

export async function initCoursePage() {
  currentUser = await protectPage(); // accessible to both host and student
  if (!currentUser) return;

  const urlParams = new URLSearchParams(window.location.search);
  courseId = urlParams.get('id');

  if (!courseId) {
    alert('No course ID provided.');
    window.location.href = '/';
    return;
  }

  // Bind global checkout helpers
  window.checkoutCourse = (id) => initiateCheckout({ itemType: 'course', itemId: id, onSuccess: () => window.location.reload() });
  window.checkoutSession = (id) => initiateCheckout({ itemType: 'session', itemId: id, onSuccess: () => window.location.reload() });
  window.checkoutRecording = (id) => initiateCheckout({ itemType: 'recording', itemId: id, onSuccess: () => window.location.reload() });
  window.checkoutVideo = (id) => initiateCheckout({ itemType: 'course_video', itemId: id, onSuccess: () => window.location.reload() });

  await loadCourseDetails();
  await loadCourseSessions();
  await loadCourseVideosAndReplays();
  await loadCourseResources();

  setupModalHandlers();
}

async function loadCourseDetails() {
  const sb = await getSupabase();
  const { data: course, error } = await sb
    .from('courses')
    .select('*, profiles(id, full_name, role)')
    .eq('id', courseId)
    .single();

  if (error || !course) {
    document.getElementById('course-header').innerHTML = `
      <div class="alert alert-error">Failed to load course: ${error?.message || 'Course not found'}</div>
    `;
    return;
  }

  isHost = course.host_id === currentUser.user.id;

  if (isHost) {
    hasCourseAccess = true;
  } else {
    try {
      const { data: accessRes } = await sb.rpc('has_access', {
        p_user_id: currentUser.user.id,
        p_item_type: 'course',
        p_item_id: courseId
      });
      hasCourseAccess = Boolean(accessRes);
    } catch (e) {
      console.warn('has_access check error:', e.message);
      // Fallback check enrollments table
      const { data: enroll } = await sb.from('enrollments').select('id').eq('course_id', courseId).eq('student_id', currentUser.user.id).single();
      hasCourseAccess = Boolean(enroll);
    }
  }

  const priceKobo = course.price_kobo > 0 ? course.price_kobo : (course.price > 0 ? Math.round(course.price * 100) : 0);
  const priceDisplay = formatKoboToNGN(priceKobo);

  let actionCtaHtml = '';
  if (isHost) {
    actionCtaHtml = `
      <div class="badge-role badge-host" style="font-size: 0.85rem; padding: 0.35rem 0.8rem;">
        Instructor View
      </div>
    `;
  } else if (hasCourseAccess) {
    actionCtaHtml = `
      <div class="badge-role badge-student" style="font-size: 0.85rem; padding: 0.35rem 0.8rem;">
        Access Active: Enrolled
      </div>
    `;
  } else {
    actionCtaHtml = `
      <button class="btn btn-primary" onclick="window.checkoutCourse('${course.id}')" style="font-size: 0.95rem; padding: 0.5rem 1.25rem;">
        ${priceKobo > 0 ? `Buy Complete Course — ${priceDisplay}` : 'Enroll Free'}
      </button>
    `;
  }

  document.getElementById('course-header').innerHTML = `
    <div style="margin-bottom: 2rem; background: #ffffff; border: 1px solid var(--border-color); border-radius: 16px; padding: 2rem; box-shadow: var(--shadow-sm);">
      <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 1rem;">
        <div>
          <a href="${isHost ? '/host-dashboard.html' : '/student-dashboard.html'}" style="font-size: 0.85rem; color: var(--text-muted); display: inline-block; margin-bottom: 0.5rem;">
            &larr; Back to Dashboard
          </a>
          <h1 style="font-size: 2.1rem; font-weight: 800; color: var(--navy-dark); margin: 0 0 0.5rem 0;">${escapeHtml(course.title)}</h1>
          <div style="display: flex; gap: 1rem; align-items: center; color: var(--text-secondary); font-size: 0.9rem; flex-wrap: wrap;">
            <span>Instructor: <strong style="color: var(--navy-dark);">${escapeHtml(course.profiles?.full_name || 'Host')}</strong></span>
            <span>•</span>
            <span class="badge-role ${priceKobo > 0 ? 'badge-host' : 'badge-student'}">${priceDisplay}</span>
          </div>
        </div>

        <div>
          ${actionCtaHtml}
        </div>
      </div>

      <p style="margin-top: 1.25rem; color: var(--text-secondary); max-width: 840px; line-height: 1.6; font-size: 0.95rem;">
        ${escapeHtml(course.description || 'No description provided for this course.')}
      </p>
    </div>
  `;

  // Show host-only action buttons
  if (isHost) {
    document.getElementById('host-actions').style.display = 'flex';
  }
}

async function loadCourseSessions() {
  const sb = await getSupabase();
  const listEl = document.getElementById('sessions-container');

  const { data: sessions, error } = await sb
    .from('sessions')
    .select('*')
    .eq('course_id', courseId)
    .order('scheduled_at', { ascending: true });

  if (error) {
    listEl.innerHTML = `<div class="alert alert-error">${error.message}</div>`;
    return;
  }

  if (!sessions || sessions.length === 0) {
    listEl.innerHTML = `<div style="color: var(--text-muted); padding: 1.25rem; background: var(--bg-surface); border-radius: var(--radius-md);">No live sessions scheduled for this course yet.</div>`;
    return;
  }

  listEl.innerHTML = sessions.map(session => {
    const isLive = session.status === 'live';
    const dateFormatted = new Date(session.scheduled_at).toLocaleString();
    const sessionPriceKobo = session.price_kobo > 0 ? session.price_kobo : (session.price > 0 ? Math.round(session.price * 100) : 0);
    const sessionPriceDisplay = formatKoboToNGN(sessionPriceKobo);

    let sessionBtnHtml = '';
    if (isHost) {
      sessionBtnHtml = `
        <a href="/room.html?sessionId=${session.id}&room=${encodeURIComponent(session.livekit_room_name)}&host=true" class="btn btn-primary btn-sm">
          Enter Live Stage
        </a>
      `;
    } else if (hasCourseAccess) {
      sessionBtnHtml = `
        <a href="/room.html?sessionId=${session.id}&room=${encodeURIComponent(session.livekit_room_name)}" class="btn btn-primary btn-sm">
          Join Live Class
        </a>
      `;
    } else if (sessionPriceKobo > 0) {
      sessionBtnHtml = `
        <button class="btn btn-secondary btn-sm" onclick="window.checkoutSession('${session.id}')">
          Unlock Session — ${sessionPriceDisplay}
        </button>
      `;
    } else {
      sessionBtnHtml = `
        <button class="btn btn-secondary btn-sm" onclick="window.checkoutCourse('${courseId}')">
          Enroll in Course to Join
        </button>
      `;
    }

    return `
      <div class="card" style="margin-bottom: 1rem; border-left: 4px solid ${isLive ? 'var(--accent-success)' : 'var(--blue-primary)'};">
        <div class="card-header">
          <div>
            <h4 class="card-title">${escapeHtml(session.title)}</h4>
            <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0.2rem;">Scheduled: ${dateFormatted}</div>
          </div>
          <div style="display: flex; gap: 0.5rem; align-items: center;">
            <span class="badge-role ${sessionPriceKobo > 0 ? 'badge-host' : 'badge-student'}">${sessionPriceDisplay}</span>
            <span class="badge-role ${isLive ? 'badge-student' : 'badge-host'}">${isLive ? 'LIVE' : session.status.toUpperCase()}</span>
          </div>
        </div>
        <div class="card-footer">
          <span style="font-size: 0.8rem; color: var(--text-muted);">${session.record_enabled ? 'Recording Active' : 'No Recording'}</span>
          ${sessionBtnHtml}
        </div>
      </div>
    `;
  }).join('');
}

async function loadCourseVideosAndReplays() {
  const sb = await getSupabase();
  const listEl = document.getElementById('videos-container');
  if (!listEl) return;

  const [videosRes, replaysRes] = await Promise.all([
    sb.from('course_videos')
      .select('*')
      .eq('course_id', courseId)
      .eq('is_published', true)
      .eq('status', 'ready')
      .order('position', { ascending: true }),
    sb.from('recordings')
      .select('*, sessions!inner(course_id)')
      .eq('sessions.course_id', courseId)
      .eq('is_published', true)
      .eq('status', 'ready')
      .order('created_at', { ascending: false })
  ]);

  const videos = videosRes.data || [];
  const replays = replaysRes.data || [];

  if (videos.length === 0 && replays.length === 0) {
    listEl.innerHTML = `<div style="color: var(--text-muted); padding: 1.25rem; background: var(--bg-surface); border-radius: var(--radius-md);">No on-demand lessons or replays available yet.</div>`;
    return;
  }

  let html = '';

  videos.forEach(v => {
    const vPriceKobo = v.price_kobo > 0 ? v.price_kobo : (v.price > 0 ? Math.round(v.price * 100) : 0);
    const vPriceDisplay = formatKoboToNGN(vPriceKobo);

    let vBtnHtml = '';
    if (isHost || hasCourseAccess) {
      vBtnHtml = `<a href="/replay.html?videoId=${v.id}" class="btn btn-secondary btn-sm" style="width: 100%;">Watch Lesson</a>`;
    } else if (vPriceKobo > 0) {
      vBtnHtml = `<button class="btn btn-secondary btn-sm" onclick="window.checkoutVideo('${v.id}')" style="width: 100%;">Unlock Lesson — ${vPriceDisplay}</button>`;
    } else {
      vBtnHtml = `<button class="btn btn-secondary btn-sm" onclick="window.checkoutCourse('${courseId}')" style="width: 100%;">Enroll to Watch</button>`;
    }

    html += `
      <div class="card" style="margin-bottom: 0.75rem; border-left: 4px solid var(--accent-primary);">
        <div class="card-header">
          <div>
            <h4 class="card-title">Lesson ${v.lesson_number}: ${escapeHtml(v.title)}</h4>
            <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 0.15rem;">Duration: ${formatDuration(v.duration_seconds)}</div>
          </div>
          <span class="badge-role ${vPriceKobo > 0 ? 'badge-host' : 'badge-student'}">${vPriceDisplay}</span>
        </div>
        <div class="card-body">
          <p style="font-size: 0.85rem; color: var(--text-secondary);">${escapeHtml(v.description || 'Pre-recorded lesson video.')}</p>
        </div>
        <div class="card-footer">
          ${vBtnHtml}
        </div>
      </div>
    `;
  });

  replays.forEach(r => {
    const rPriceKobo = r.price_kobo > 0 ? r.price_kobo : (r.price > 0 ? Math.round(r.price * 100) : 0);
    const rPriceDisplay = formatKoboToNGN(rPriceKobo);

    let rBtnHtml = '';
    if (isHost || hasCourseAccess) {
      rBtnHtml = `<a href="/replay.html?recordingId=${r.id}" class="btn btn-primary btn-sm" style="width: 100%;">Watch Replay</a>`;
    } else if (rPriceKobo > 0) {
      rBtnHtml = `<button class="btn btn-secondary btn-sm" onclick="window.checkoutRecording('${r.id}')" style="width: 100%;">Unlock Replay — ${rPriceDisplay}</button>`;
    } else {
      rBtnHtml = `<button class="btn btn-secondary btn-sm" onclick="window.checkoutCourse('${courseId}')" style="width: 100%;">Enroll to Watch</button>`;
    }

    html += `
      <div class="card" style="margin-bottom: 0.75rem; border-left: 4px solid var(--accent-secondary);">
        <div class="card-header">
          <div>
            <h4 class="card-title">${escapeHtml(r.title || 'Live Session Replay')}</h4>
            <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 0.15rem;">Duration: ${formatDuration(r.duration_seconds)}</div>
          </div>
          <span class="badge-role ${rPriceKobo > 0 ? 'badge-host' : 'badge-student'}">${rPriceDisplay}</span>
        </div>
        <div class="card-body">
          <p style="font-size: 0.85rem; color: var(--text-secondary);">Recorded live stage broadcast + synchronized chat.</p>
        </div>
        <div class="card-footer">
          ${rBtnHtml}
        </div>
      </div>
    `;
  });

  listEl.innerHTML = html;
}

function formatDuration(totalSeconds) {
  if (!totalSeconds || isNaN(totalSeconds)) return '0:00';
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

async function loadCourseResources() {
  const sb = await getSupabase();
  const notesEl = document.getElementById('notes-container');
  const resEl = document.getElementById('resources-container');

  const [notesRes, resourcesRes] = await Promise.all([
    sb.from('notes').select('*').eq('course_id', courseId).order('created_at', { ascending: false }),
    sb.from('resources').select('*').eq('course_id', courseId).order('created_at', { ascending: false })
  ]);

  // Render Notes
  if (notesRes.data && notesRes.data.length > 0) {
    notesEl.innerHTML = notesRes.data.map(note => `
      <div class="resource-item">
        <div class="resource-header">
          <strong style="color: var(--text-primary); font-size: 0.95rem;">${escapeHtml(note.title)}</strong>
          <span class="resource-badge">Note</span>
        </div>
        <div style="font-size: 0.85rem; color: var(--text-secondary); white-space: pre-wrap; margin-top: 0.4rem;">${escapeHtml(note.content)}</div>
      </div>
    `).join('');
  } else {
    notesEl.innerHTML = `<div style="color: var(--text-muted); font-size: 0.85rem;">No notes published yet.</div>`;
  }

  // Render Resources
  if (resourcesRes.data && resourcesRes.data.length > 0) {
    resEl.innerHTML = resourcesRes.data.map(item => `
      <div class="resource-item">
        <div class="resource-header">
          <strong style="color: var(--text-primary); font-size: 0.95rem;">${escapeHtml(item.title)}</strong>
          <span class="resource-badge">${escapeHtml(item.type)}</span>
        </div>
        <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" style="font-size: 0.85rem; word-break: break-all;">
          ${escapeHtml(item.url)}
        </a>
      </div>
    `).join('');
  } else {
    resEl.innerHTML = `<div style="color: var(--text-muted); font-size: 0.85rem;">No links or documents added yet.</div>`;
  }
}

function setupModalHandlers() {
  const noteModal = document.getElementById('modal-add-note');
  const resModal = document.getElementById('modal-add-resource');

  window.openNoteModal = () => noteModal?.classList.add('active');
  window.closeNoteModal = () => noteModal?.classList.remove('active');

  window.openResourceModal = () => resModal?.classList.add('active');
  window.closeResourceModal = () => resModal?.classList.remove('active');

  document.getElementById('form-add-note')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('note-title').value.trim();
    const content = document.getElementById('note-content').value.trim();

    const sb = await getSupabase();
    const { error } = await sb.from('notes').insert({
      course_id: courseId,
      title,
      content,
      created_by: currentUser.user.id
    });

    if (error) alert('Failed to add note: ' + error.message);
    else {
      window.closeNoteModal();
      e.target.reset();
      await loadCourseResources();
    }
  });

  document.getElementById('form-add-resource')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('res-title').value.trim();
    const url = document.getElementById('res-url').value.trim();
    const type = document.getElementById('res-type').value;

    const sb = await getSupabase();
    const { error } = await sb.from('resources').insert({
      course_id: courseId,
      title,
      url,
      type,
      created_by: currentUser.user.id
    });

    if (error) alert('Failed to add resource: ' + error.message);
    else {
      window.closeResourceModal();
      e.target.reset();
      await loadCourseResources();
    }
  });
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
