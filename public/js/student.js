/**
 * Student Dashboard Logic with Phase 4: My Library, Payment History & Receipts
 */
import { getSupabase, apiFetch } from './supabase.js';
import { protectPage } from './auth.js';
import { initiateCheckout, formatKoboToNGN } from './checkout.js';

let currentUser = null;
let userPayments = [];

export async function initStudentDashboard() {
  currentUser = await protectPage({ requiredRole: 'student' });
  if (!currentUser) return;

  setupTabs();

  // Load Overview Data
  await loadEnrolledSessions();
  await loadEnrolledReplaysAndVideos();
  await loadEnrolledCourses();
  await loadAvailableCatalog();

  // Bind global checkout
  window.checkoutCourse = (courseId) => initiateCheckout({
    itemType: 'course',
    itemId: courseId,
    onSuccess: () => {
      loadEnrolledSessions();
      loadEnrolledReplaysAndVideos();
      loadEnrolledCourses();
      loadAvailableCatalog();
      loadMyLibrary();
    }
  });

  window.enrollCourse = window.checkoutCourse; // Alias for backward compatibility
  window.openReceiptModal = openReceiptModal;
  window.closeReceiptModal = () => document.getElementById('modal-receipt')?.classList.remove('active');
}

/**
 * Tab Navigation Setup
 */
function setupTabs() {
  const tabs = document.querySelectorAll('.tab-btn[data-target]');
  tabs.forEach(tab => {
    tab.addEventListener('click', async () => {
      tabs.forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.student-tab-pane').forEach(p => (p.style.display = 'none'));

      tab.classList.add('active');
      const targetId = tab.getAttribute('data-target');
      const pane = document.getElementById(targetId);
      if (pane) pane.style.display = 'block';

      if (targetId === 'tab-library') {
        await loadMyLibrary();
      } else if (targetId === 'tab-payments') {
        await loadPaymentHistory();
      } else if (targetId === 'tab-settings') {
        await loadUserSettings();
      }
    });
  });

  document.getElementById('btn-save-settings')?.addEventListener('click', saveUserSettings);
}

/**
 * 1. Load upcoming sessions for enrolled courses
 */
export async function loadEnrolledSessions() {
  const sb = await getSupabase();
  const listEl = document.getElementById('student-sessions-list');
  if (!listEl) return;
  listEl.innerHTML = '<div style="color: var(--text-muted);">Loading upcoming classes...</div>';

  const { data: enrollments } = await sb
    .from('enrollments')
    .select('course_id')
    .eq('student_id', currentUser.user.id);

  if (!enrollments || enrollments.length === 0) {
    listEl.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 2rem; background: var(--bg-surface); border: 1px dashed var(--border-color); border-radius: var(--radius-lg); text-align: center; color: var(--text-muted);">
        You haven't enrolled in any courses yet. Browse the catalog below to join a live class!
      </div>
    `;
    return;
  }

  const courseIds = enrollments.map(e => e.course_id);

  const { data: sessions, error } = await sb
    .from('sessions')
    .select('*, courses!inner(id, title, host_id, profiles(full_name))')
    .in('course_id', courseIds)
    .order('scheduled_at', { ascending: true });

  if (error) {
    listEl.innerHTML = `<div class="alert alert-error">Error loading sessions: ${error.message}</div>`;
    return;
  }

  if (!sessions || sessions.length === 0) {
    listEl.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 2rem; background: var(--bg-surface); border: 1px dashed var(--border-color); border-radius: var(--radius-lg); text-align: center; color: var(--text-muted);">
        No upcoming live classes for your courses yet. Check back soon!
      </div>
    `;
    return;
  }

  listEl.innerHTML = sessions.map(session => {
    const isLive = session.status === 'live';
    const dateFormatted = new Date(session.scheduled_at).toLocaleString();
    const instructor = session.courses?.profiles?.full_name || 'Instructor';

    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h4 class="card-title">${escapeHtml(session.title)}</h4>
            <div style="font-size: 0.8rem; color: var(--blue-primary); margin-top: 0.2rem;">
              ${escapeHtml(session.courses?.title)} • ${escapeHtml(instructor)}
            </div>
          </div>
          <span class="badge-role ${isLive ? 'badge-student' : 'badge-host'}">
            ${isLive ? 'LIVE NOW' : 'Scheduled'}
          </span>
        </div>
        <div class="card-body">
          <div style="font-size: 0.85rem; color: var(--text-secondary);">
            <strong>When:</strong> ${dateFormatted}
          </div>
        </div>
        <div class="card-footer">
          <a href="/room.html?sessionId=${session.id}&room=${encodeURIComponent(session.livekit_room_name)}" class="btn btn-primary btn-sm" style="width: 100%;">
            Join Live Class
          </a>
        </div>
      </div>
    `;
  }).join('');
}

/**
 * 2. Load published replays and pre-recorded lessons
 */
export async function loadEnrolledReplaysAndVideos() {
  const sb = await getSupabase();
  const listEl = document.getElementById('student-replays-list');
  if (!listEl) return;

  listEl.innerHTML = '<div style="color: var(--text-muted);">Loading on-demand replays & lessons...</div>';

  const { data: enrollments } = await sb
    .from('enrollments')
    .select('course_id')
    .eq('student_id', currentUser.user.id);

  if (!enrollments || enrollments.length === 0) {
    listEl.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 2rem; background: var(--bg-surface); border: 1px dashed var(--border-color); border-radius: var(--radius-lg); text-align: center; color: var(--text-muted);">
        Enroll in a course below to unlock on-demand replays and video lessons.
      </div>
    `;
    return;
  }

  const courseIds = enrollments.map(e => e.course_id);

  const [replaysRes, videosRes] = await Promise.all([
    sb.from('recordings')
      .select('*, sessions!inner(title, course_id, courses!inner(title, profiles(full_name)))')
      .in('sessions.course_id', courseIds)
      .eq('is_published', true)
      .eq('status', 'ready')
      .order('created_at', { ascending: false }),
    sb.from('course_videos')
      .select('*, courses!inner(title, profiles(full_name))')
      .in('course_id', courseIds)
      .eq('is_published', true)
      .eq('status', 'ready')
      .order('position', { ascending: true })
  ]);

  const replays = replaysRes.data || [];
  const videos = videosRes.data || [];

  if (replays.length === 0 && videos.length === 0) {
    listEl.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 2rem; background: var(--bg-surface); border: 1px dashed var(--border-color); border-radius: var(--radius-lg); text-align: center; color: var(--text-muted);">
        No replays or course video lessons published yet.
      </div>
    `;
    return;
  }

  let itemsHtml = '';

  // Render Replays
  replays.forEach(rec => {
    const courseTitle = rec.sessions?.courses?.title || 'Course';
    const instructor = rec.sessions?.courses?.profiles?.full_name || 'Instructor';
    itemsHtml += `
      <div class="card">
        <div class="card-header">
          <div>
            <h4 class="card-title">${escapeHtml(rec.title || rec.sessions?.title || 'Class Replay')}</h4>
            <div style="font-size: 0.8rem; color: var(--blue-primary); margin-top: 0.2rem;">
              ${escapeHtml(courseTitle)} • ${escapeHtml(instructor)}
            </div>
          </div>
          <span class="badge-role badge-student">REPLAY</span>
        </div>
        <div class="card-body">
          <div style="font-size: 0.85rem; color: var(--text-secondary);">
            <strong>Duration:</strong> ${formatDuration(rec.duration_seconds)}
          </div>
        </div>
        <div class="card-footer">
          <a href="/replay.html?recordingId=${rec.id}" class="btn btn-primary btn-sm" style="width: 100%;">
            Watch Replay
          </a>
        </div>
      </div>
    `;
  });

  // Render Lessons
  videos.forEach(v => {
    const courseTitle = v.courses?.title || 'Course';
    const instructor = v.courses?.profiles?.full_name || 'Instructor';
    itemsHtml += `
      <div class="card">
        <div class="card-header">
          <div>
            <h4 class="card-title">Lesson ${v.lesson_number}: ${escapeHtml(v.title)}</h4>
            <div style="font-size: 0.8rem; color: var(--blue-primary); margin-top: 0.2rem;">
              ${escapeHtml(courseTitle)} • ${escapeHtml(instructor)}
            </div>
          </div>
          <span class="badge-role badge-host">LESSON</span>
        </div>
        <div class="card-body">
          <div style="font-size: 0.85rem; color: var(--text-secondary);">
            <strong>Duration:</strong> ${formatDuration(v.duration_seconds)}
          </div>
        </div>
        <div class="card-footer">
          <a href="/replay.html?videoId=${v.id}" class="btn btn-secondary btn-sm" style="width: 100%;">
            Start Lesson
          </a>
        </div>
      </div>
    `;
  });

  listEl.innerHTML = itemsHtml;
}

/**
 * 3. Load enrolled courses
 */
export async function loadEnrolledCourses() {
  const sb = await getSupabase();
  const listEl = document.getElementById('enrolled-courses-list');
  if (!listEl) return;

  const { data: enrollments, error } = await sb
    .from('enrollments')
    .select('*, courses(*, profiles(full_name))')
    .eq('student_id', currentUser.user.id)
    .order('enrolled_at', { ascending: false });

  if (error || !enrollments || enrollments.length === 0) {
    listEl.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 2rem; background: var(--bg-surface); border: 1px dashed var(--border-color); border-radius: var(--radius-lg); text-align: center; color: var(--text-muted);">
        No courses enrolled yet. Select a course from the catalog below!
      </div>
    `;
    return;
  }

  listEl.innerHTML = enrollments.map(e => {
    const course = e.courses;
    if (!course) return '';
    return `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${escapeHtml(course.title)}</h3>
          <span class="badge-role badge-student">ENROLLED</span>
        </div>
        <p class="card-body">${escapeHtml(course.description || 'No description.')}</p>
        <div class="card-footer">
          <span style="font-size: 0.8rem; color: var(--text-muted);">Instructor: ${escapeHtml(course.profiles?.full_name || 'Host')}</span>
          <a href="/course.html?id=${course.id}" class="btn btn-primary btn-sm">Enter Course</a>
        </div>
      </div>
    `;
  }).join('');
}

/**
 * 4. Load available catalog
 */
export async function loadAvailableCatalog() {
  const sb = await getSupabase();
  const listEl = document.getElementById('catalog-courses-list');
  if (!listEl) return;

  const { data: courses, error } = await sb
    .from('courses')
    .select('*, profiles(full_name), enrollments(student_id)')
    .order('created_at', { ascending: false });

  if (error || !courses || courses.length === 0) {
    listEl.innerHTML = '<div style="color: var(--text-muted);">No courses currently available.</div>';
    return;
  }

  listEl.innerHTML = courses.map(course => {
    const isEnrolled = course.enrollments?.some(e => e.student_id === currentUser.user.id);
    const priceKobo = course.price_kobo > 0 ? course.price_kobo : (course.price > 0 ? Math.round(course.price * 100) : 0);
    const priceDisplay = formatKoboToNGN(priceKobo);

    let actionBtn = '';
    if (isEnrolled) {
      actionBtn = `<a href="/course.html?id=${course.id}" class="btn btn-secondary btn-sm">Access Course</a>`;
    } else if (priceKobo > 0) {
      actionBtn = `<button class="btn btn-primary btn-sm" onclick="window.checkoutCourse('${course.id}')">Buy — ${priceDisplay}</button>`;
    } else {
      actionBtn = `<button class="btn btn-primary btn-sm" onclick="window.checkoutCourse('${course.id}')">Enroll Free</button>`;
    }

    return `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${escapeHtml(course.title)}</h3>
          <span class="badge-role ${priceKobo > 0 ? 'badge-host' : 'badge-student'}">${priceDisplay}</span>
        </div>
        <p class="card-body">${escapeHtml(course.description || 'No description.')}</p>
        <div class="card-footer">
          <span style="font-size: 0.8rem; color: var(--text-muted);">Instructor: ${escapeHtml(course.profiles?.full_name || 'Host')}</span>
          ${actionBtn}
        </div>
      </div>
    `;
  }).join('');
}

/**
 * 5. Phase 4: Load "My Library" (All active access grants & purchased items)
 */
export async function loadMyLibrary() {
  const sb = await getSupabase();
  const listEl = document.getElementById('library-items-list');
  if (!listEl) return;

  listEl.innerHTML = '<div style="color: var(--text-muted);">Loading active library items...</div>';

  const { data: grants, error } = await sb
    .from('access_grants')
    .select('*')
    .eq('user_id', currentUser.user.id)
    .eq('is_revoked', false)
    .order('created_at', { ascending: false });

  if (error || !grants || grants.length === 0) {
    listEl.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 2.5rem; background: #ffffff; border: 1px dashed var(--border-color); border-radius: var(--radius-lg); text-align: center;">
        <h3 style="font-size: 1.15rem; font-weight: 700; color: var(--navy-dark); margin-bottom: 0.5rem;">Your Library is Empty</h3>
        <p style="color: var(--text-secondary); font-size: 0.9rem; margin-bottom: 1.25rem;">When you enroll in courses or purchase replays and live sessions, they will be saved here.</p>
        <button class="btn btn-primary btn-sm" onclick="document.querySelector('.tab-btn[data-target=tab-overview]').click()">Browse Available Courses</button>
      </div>
    `;
    return;
  }

  // Render cards for each grant
  let html = '';
  for (const g of grants) {
    let title = 'Content Grant';
    let link = '#';
    let typeLabel = g.item_type.toUpperCase();

    if (g.item_type === 'course') {
      const { data: c } = await sb.from('courses').select('title').eq('id', g.item_id).single();
      title = c?.title || 'Course';
      link = `/course.html?id=${g.item_id}`;
    } else if (g.item_type === 'session') {
      const { data: s } = await sb.from('sessions').select('title, livekit_room_name').eq('id', g.item_id).single();
      title = s?.title || 'Live Session';
      link = `/room.html?sessionId=${g.item_id}&room=${encodeURIComponent(s?.livekit_room_name || '')}`;
    } else if (g.item_type === 'recording') {
      const { data: r } = await sb.from('recordings').select('title').eq('id', g.item_id).single();
      title = r?.title || 'Recorded Replay';
      link = `/replay.html?recordingId=${g.item_id}`;
    } else if (g.item_type === 'course_video') {
      const { data: cv } = await sb.from('course_videos').select('title').eq('id', g.item_id).single();
      title = cv?.title || 'Lesson Video';
      link = `/replay.html?videoId=${g.item_id}`;
    }

    html += `
      <div class="card">
        <div class="card-header">
          <h4 class="card-title">${escapeHtml(title)}</h4>
          <span class="badge-role badge-student">${typeLabel}</span>
        </div>
        <div class="card-body">
          <div style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 0.35rem;">Source: ${g.source.replace('_', ' ').toUpperCase()}</div>
          <div style="font-size: 0.75rem; color: var(--text-secondary);">Granted: ${new Date(g.created_at).toLocaleDateString()}</div>
        </div>
        <div class="card-footer">
          <a href="${link}" class="btn btn-primary btn-sm" style="width: 100%;">Access Content</a>
        </div>
      </div>
    `;
  }

  listEl.innerHTML = html;
}

/**
 * 6. Phase 4: Load Payment History & Receipts
 */
export async function loadPaymentHistory() {
  const sb = await getSupabase();
  const tbody = document.getElementById('payments-history-body');
  if (!tbody) return;

  const { data: payments, error } = await sb
    .from('payments')
    .select('*')
    .eq('user_id', currentUser.user.id)
    .order('created_at', { ascending: false });

  if (error || !payments || payments.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="padding: 2rem; text-align: center; color: var(--text-muted);">
          No payment transactions found on your account.
        </td>
      </tr>
    `;
    return;
  }

  userPayments = payments;

  tbody.innerHTML = payments.map(p => {
    const title = p.metadata?.itemTitle || p.item_type || 'Purchase';
    const dateFormatted = new Date(p.created_at).toLocaleDateString();
    const amountFormatted = '₦' + (p.amount || '0');

    let statusBadge = '';
    if (p.status === 'success') {
      statusBadge = '<span class="badge-role badge-student">SUCCESS</span>';
    } else if (p.status === 'refunded') {
      statusBadge = '<span class="badge-role" style="background: rgba(239,68,68,0.15); color: var(--accent-danger);">REFUNDED</span>';
    } else if (p.status === 'failed') {
      statusBadge = '<span class="badge-role" style="background: rgba(239,68,68,0.15); color: var(--accent-danger);">FAILED</span>';
    } else {
      statusBadge = '<span class="badge-role badge-host">PENDING</span>';
    }

    return `
      <tr style="border-bottom: 1px solid var(--border-color);">
        <td style="padding: 1rem 1.25rem; color: var(--text-secondary);">${dateFormatted}</td>
        <td style="padding: 1rem 1.25rem; font-weight: 600; color: var(--navy-dark);">${escapeHtml(title)}</td>
        <td style="padding: 1rem 1.25rem; font-family: var(--font-mono); font-size: 0.8rem; color: var(--text-muted);">${escapeHtml(p.reference)}</td>
        <td style="padding: 1rem 1.25rem; font-weight: 700; color: var(--blue-primary);">${amountFormatted}</td>
        <td style="padding: 1rem 1.25rem;">${statusBadge}</td>
        <td style="padding: 1rem 1.25rem; text-align: right;">
          <button class="btn btn-secondary btn-sm" onclick="window.openReceiptModal('${p.id}')">Receipt</button>
        </td>
      </tr>
    `;
  }).join('');
}

function openReceiptModal(paymentId) {
  const p = userPayments.find(item => item.id === paymentId);
  if (!p) return;

  const modalBody = document.getElementById('receipt-modal-body');
  const modal = document.getElementById('modal-receipt');
  if (!modalBody || !modal) return;

  const title = p.metadata?.itemTitle || p.item_type || 'Content Access';
  const amountFormatted = '₦' + (p.amount || '0');
  const dateFormatted = new Date(p.paid_at || p.created_at).toLocaleString();

  modalBody.innerHTML = `
    <div style="background: #f8fafc; border: 1px solid var(--border-color); border-radius: 12px; padding: 1.25rem; margin-bottom: 1rem;">
      <div style="display: flex; justify-content: space-between; margin-bottom: 0.5rem;">
        <span style="color: var(--text-muted);">Payer Email</span>
        <strong>${escapeHtml(p.customer_email || currentUser.user.email)}</strong>
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 0.5rem;">
        <span style="color: var(--text-muted);">Item Purchased</span>
        <strong style="color: var(--navy-dark);">${escapeHtml(title)}</strong>
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 0.5rem;">
        <span style="color: var(--text-muted);">Amount Paid</span>
        <strong style="color: var(--blue-primary); font-size: 1.1rem;">${amountFormatted}</strong>
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 0.5rem;">
        <span style="color: var(--text-muted);">Reference</span>
        <span style="font-family: var(--font-mono); font-size: 0.75rem;">${escapeHtml(p.reference)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 0.5rem;">
        <span style="color: var(--text-muted);">Payment Channel</span>
        <span>${escapeHtml((p.channel || 'Paystack Checkout').toUpperCase())}</span>
      </div>
      <div style="display: flex; justify-content: space-between;">
        <span style="color: var(--text-muted);">Date</span>
        <span>${dateFormatted}</span>
      </div>
    </div>
    <div style="font-size: 0.75rem; color: var(--text-muted); text-align: center;">
      Verified transaction processed securely via Paystack. Rimostage.
    </div>
  `;

  modal.classList.add('active');
}

/**
 * Notification Settings (Phase 5: Email Opt-Out)
 */
async function loadUserSettings() {
  if (!currentUser?.user?.id) return;
  try {
    const { res, data } = await apiFetch(`/api/user/preferences/${currentUser.user.id}`);
    if (res.ok) {
      const chkReminders = document.getElementById('setting-reminders-enabled');
      const chkMarketing = document.getElementById('setting-marketing-enabled');
      if (chkReminders) chkReminders.checked = data.reminder_emails_enabled !== false;
      if (chkMarketing) chkMarketing.checked = data.marketing_emails_enabled !== false;
    }
  } catch (err) {
    console.warn('Failed to load user preferences:', err);
  }
}

async function saveUserSettings() {
  if (!currentUser?.user?.id) return;
  const btn = document.getElementById('btn-save-settings');
  if (btn) btn.disabled = true;

  const reminderEmails = document.getElementById('setting-reminders-enabled')?.checked ?? true;
  const marketingEmails = document.getElementById('setting-marketing-enabled')?.checked ?? true;

  try {
    const { res } = await apiFetch(`/api/user/preferences/${currentUser.user.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reminder_emails_enabled: reminderEmails,
        marketing_emails_enabled: marketingEmails
      })
    });

    if (!res.ok) throw new Error('Failed to update settings');
    alert('Preferences saved successfully.');
  } catch (err) {
    alert('Error saving preferences: ' + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function formatDuration(totalSeconds) {
  if (!totalSeconds || isNaN(totalSeconds)) return '0:00';
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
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
