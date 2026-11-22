/**
 * Host Dashboard Logic
 */
import { getSupabase } from './supabase.js';
import { protectPage } from './auth.js';
import { initReplaysManager } from './replays-manager.js';
import { initVideosManager } from './videos-manager.js';
import { loadHostRevenue, executeRefund } from './revenue-manager.js';

let currentUser = null;
let currentCourses = [];

export async function initHostDashboard() {
  currentUser = await protectPage({ requiredRole: 'host' });
  if (!currentUser) return;

  // Bind refund helper
  window.confirmRefund = (id, name) => {
    const reason = prompt(`Issue refund for order (${name})? This will immediately revoke access:`, 'Customer requested refund');
    if (reason !== null) {
      executeRefund(id, reason);
    }
  };

  await loadCourses();
  await loadUpcomingSessions();
  await initReplaysManager(currentUser.user.id);
  await initVideosManager(currentUser.user.id, currentCourses);
  await loadHostRevenue(currentUser.user.id);

  setupEventListeners();
}

/**
 * Fetch and render all courses belonging to this host
 */
export async function loadCourses() {
  const sb = await getSupabase();
  const listEl = document.getElementById('courses-list');
  listEl.innerHTML = `
    <div class="skeleton-card"><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-line"></div><div class="skeleton skeleton-line" style="width: 80%;"></div></div>
    <div class="skeleton-card"><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-line"></div><div class="skeleton skeleton-line" style="width: 80%;"></div></div>
    <div class="skeleton-card"><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-line"></div><div class="skeleton skeleton-line" style="width: 80%;"></div></div>
  `;

  const { data: courses, error } = await sb
    .from('courses')
    .select('*, sessions(id)')
    .eq('host_id', currentUser.user.id)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching host courses:', error);
    listEl.innerHTML = `<div class="alert alert-error" style="grid-column: 1 / -1;">Failed to load courses: ${escapeHtml(error.message)}</div>`;
    return;
  }

  currentCourses = courses || [];

  if (currentCourses.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>
        </div>
        <div class="empty-state-title">No courses created yet</div>
        <div class="empty-state-desc">Create your first course to begin scheduling live stage sessions and organizing lesson modules.</div>
        <button class="btn btn-primary" onclick="window.openCreateCourseModal()">+ Create New Course</button>
      </div>
    `;
    populateCourseSelectOptions([]);
    return;
  }

  populateCourseSelectOptions(currentCourses);

  listEl.innerHTML = currentCourses.map(course => `
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">${escapeHtml(course.title)}</h3>
        <span class="badge-role badge-host">${course.price > 0 ? '₦' + course.price : 'Free'}</span>
      </div>
      <p class="card-body">${escapeHtml(course.description || 'No description provided.')}</p>
      <div class="card-footer">
        <span style="font-size: 0.8rem; color: var(--text-muted);">${course.sessions?.length || 0} session(s)</span>
        <div style="display: flex; gap: 0.5rem;">
          <a href="/course.html?id=${course.id}" class="btn btn-secondary btn-sm">View Details</a>
          <button class="btn btn-primary btn-sm" onclick="window.openScheduleModal('${course.id}')">+ Session</button>
        </div>
      </div>
    </div>
  `).join('');
}

/**
 * Load upcoming sessions scheduled across the host's courses
 */
export async function loadUpcomingSessions() {
  const sb = await getSupabase();
  const listEl = document.getElementById('sessions-list');
  listEl.innerHTML = `
    <div class="skeleton-card"><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-line"></div></div>
    <div class="skeleton-card"><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-line"></div></div>
  `;

  const { data: sessions, error } = await sb
    .from('sessions')
    .select('*, courses!inner(id, title, host_id)')
    .eq('courses.host_id', currentUser.user.id)
    .order('scheduled_at', { ascending: true });

  if (error) {
    console.error('Error fetching sessions:', error);
    listEl.innerHTML = `<div class="alert alert-error" style="grid-column: 1 / -1;">Failed to load sessions: ${escapeHtml(error.message)}</div>`;
    return;
  }

  if (!sessions || sessions.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
        </div>
        <div class="empty-state-title">No live sessions scheduled</div>
        <div class="empty-state-desc">Schedule a live class session on any course to broadcast on the interactive compositor stage.</div>
      </div>
    `;
    return;
  }

  listEl.innerHTML = sessions.map(session => {
    const isLive = session.status === 'live';
    const dateFormatted = new Date(session.scheduled_at).toLocaleString();

    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h4 class="card-title">${escapeHtml(session.title)}</h4>
            <div style="font-size: 0.8rem; color: var(--accent-secondary); margin-top: 0.2rem;">
              Course: ${escapeHtml(session.courses?.title || 'Unknown')}
            </div>
          </div>
          <span class="badge-role ${isLive ? 'badge-student' : 'badge-host'}">
            ${isLive ? 'LIVE' : session.status}
          </span>
        </div>
        <div class="card-body">
          <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 0.5rem;">
            <strong>Time:</strong> ${dateFormatted}
          </div>
          <div style="font-size: 0.8rem; color: var(--text-muted);">
            Recording: ${session.record_enabled ? 'Enabled' : 'Disabled'}
          </div>
        </div>
        <div class="card-footer">
          <a href="/room.html?sessionId=${session.id}&room=${encodeURIComponent(session.livekit_room_name)}&host=true" class="btn btn-primary btn-sm" style="width: 100%;">
            Enter Live Stage
          </a>
        </div>
      </div>
    `;
  }).join('');
}

function populateCourseSelectOptions(courses) {
  const select = document.getElementById('session-course-id');
  if (!select) return;
  select.innerHTML = courses.map(c => `<option value="${c.id}">${escapeHtml(c.title)}</option>`).join('');
}

function setupEventListeners() {
  const createCourseModal = document.getElementById('modal-create-course');
  const scheduleSessionModal = document.getElementById('modal-schedule-session');

  window.openCreateCourseModal = () => {
    createCourseModal.classList.add('active');
  };
  window.closeCreateCourseModal = () => {
    createCourseModal.classList.remove('active');
  };

  window.openScheduleModal = (courseId) => {
    if (courseId) {
      document.getElementById('session-course-id').value = courseId;
    }
    scheduleSessionModal.classList.add('active');
  };
  window.closeScheduleModal = () => {
    scheduleSessionModal.classList.remove('active');
  };

  // Create Course Form Submit
  document.getElementById('form-create-course')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;

    const title = document.getElementById('course-title').value.trim();
    const description = document.getElementById('course-desc').value.trim();
    const price = parseFloat(document.getElementById('course-price').value) || 0;

    const sb = await getSupabase();
    const { error } = await sb.from('courses').insert({
      host_id: currentUser.user.id,
      title,
      description,
      price,
      price_kobo: Math.round(price * 100)
    });

    btn.disabled = false;
    if (error) {
      alert('Failed to create course: ' + error.message);
    } else {
      window.closeCreateCourseModal();
      e.target.reset();
      await loadCourses();
    }
  });

  // Schedule Session Form Submit
  document.getElementById('form-schedule-session')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;

    const courseId = document.getElementById('session-course-id').value;
    const title = document.getElementById('session-title').value.trim();
    const scheduledAt = new Date(document.getElementById('session-time').value).toISOString();
    const recordEnabled = document.getElementById('session-record-enabled').checked;
    const sessionPrice = parseFloat(document.getElementById('session-price')?.value || '0');

    // Room name unique generator
    const roomName = `rimo-${courseId.slice(0, 8)}-${Date.now().toString(36)}`;

    const sb = await getSupabase();
    const { error } = await sb.from('sessions').insert({
      course_id: courseId,
      title,
      scheduled_at: scheduledAt,
      record_enabled: recordEnabled,
      price: sessionPrice,
      price_kobo: Math.round(sessionPrice * 100),
      livekit_room_name: roomName,
      status: 'scheduled'
    });

    btn.disabled = false;
    if (error) {
      alert('Failed to schedule session: ' + error.message);
    } else {
      window.closeScheduleModal();
      e.target.reset();
      await loadUpcomingSessions();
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
