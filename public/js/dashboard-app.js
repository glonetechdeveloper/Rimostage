/**
 * Rimostage Modern Unified Dashboard Controller
 * Powers collapsible sidebar, learner hosting, live meet search, private passkey meets, promo codes & settings.
 */

import { getSupabase, getCurrentUser, getApiBaseUrl, parseJsonResponse, apiFetch } from './supabase.js';
import { validateStrongPassword } from './auth.js';

let currentUser = null;
let currentRole = 'student';
let activeView = 'overview';
let currentRoleMode = 'learner';

// Helper: Escape HTML
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Helper: Format Kobo to NGN
function formatPrice(kobo) {
  const val = parseInt(kobo, 10) || 0;
  if (val <= 0) return 'FREE';
  return `₦${(val / 100).toLocaleString('en-NG', { minimumFractionDigits: 0 })}`;
}

// --- 1. INITIALIZATION ---
export async function initDashboardApp() {
  currentUser = await getCurrentUser();
  if (!currentUser) {
    sessionStorage.setItem('rimostage_redirect_after_login', window.location.pathname + window.location.hash);
    window.location.replace('/login.html');
    return;
  }

  // Security guard for browser back/forward history navigation:
  // If user navigates back to login (which revokes session) and clicks forward, reject entry immediately.
  window.addEventListener('pageshow', async () => {
    const active = await getCurrentUser();
    if (!active) {
      window.location.replace('/login.html');
    }
  });

  currentRole = currentUser.profile?.role || 'student';
  renderUserProfileUI();
  setupRoleSwitcher();
  setupSidebarToggle();
  setupNavigation();
  setupSearchEngine();
  setupPrivateMeetJoiner();
  setupPromoManager();
  setupSettingsManager();
  setupChangePasswordManager();
  setupStudioHosting();
  setupCourseCreation();
  setupCohortsManager();

  // Load initial view from URL hash or default to overview
  const hash = window.location.hash.replace('#', '') || 'overview';
  switchView(hash);

  // Load initial data
  loadOverviewData();
}

// --- 2. USER PROFILE & TOPBAR UI ---
function renderUserProfileUI() {
  const name = currentUser.profile?.full_name || currentUser.user.email.split('@')[0];
  const role = currentRole;

  // Sidebar profile
  const userNameEl = document.getElementById('sidebar-user-name');
  const userRoleEl = document.getElementById('sidebar-user-role');
  const userAvatarEl = document.getElementById('sidebar-user-avatar');

  if (userNameEl) userNameEl.textContent = name;
  if (userRoleEl) userRoleEl.textContent = role === 'host' ? 'Instructor' : 'Learner';
  if (userAvatarEl) {
    userAvatarEl.textContent = name.substring(0, 2).toUpperCase();
  }

  // Topbar quick greeting
  const greetingEl = document.getElementById('topbar-user-greeting');
  if (greetingEl) {
    greetingEl.textContent = `Welcome back, ${name}`;
  }
}

// --- 2.5 ROLE MODE SWITCHER (LEARNER <-> HOST) ---
export function setRoleMode(mode, save = true) {
  if (mode !== 'learner' && mode !== 'host') mode = 'learner';
  currentRoleMode = mode;
  if (save) {
    localStorage.setItem('rimostage_active_role_mode', mode);
  }

  const wrapper = document.getElementById('dashboard-wrapper');
  if (wrapper) {
    wrapper.classList.remove('role-mode-learner', 'role-mode-host');
    wrapper.classList.add(`role-mode-${mode}`);
  }

  // Update segmented buttons
  const btnLearner = document.getElementById('btn-role-learner');
  const btnHost = document.getElementById('btn-role-host');
  if (btnLearner) btnLearner.classList.toggle('active', mode === 'learner');
  if (btnHost) btnHost.classList.toggle('active', mode === 'host');

  // Handle active view redirect if currently on a restricted view
  const hostViews = ['studio', 'promo'];
  const learnerViews = ['private-meet', 'library'];
  if (mode === 'learner' && hostViews.includes(activeView)) {
    switchView('overview');
  } else if (mode === 'host' && learnerViews.includes(activeView)) {
    switchView('studio');
  }
}

function setupRoleSwitcher() {
  const btnLearner = document.getElementById('btn-role-learner');
  const btnHost = document.getElementById('btn-role-host');

  // Initial mode determination:
  let initialMode = localStorage.getItem('rimostage_active_role_mode');
  if (!initialMode) {
    if (window.location.pathname.includes('host-dashboard')) {
      initialMode = 'host';
    } else if (currentUser?.profile?.role === 'host') {
      initialMode = 'host';
    } else {
      initialMode = 'learner';
    }
  }

  setRoleMode(initialMode, false);

  if (btnLearner) {
    btnLearner.addEventListener('click', () => setRoleMode('learner'));
  }
  if (btnHost) {
    btnHost.addEventListener('click', () => setRoleMode('host'));
  }
}

// Global expose
window.setRoleMode = setRoleMode;

// --- 3. SIDEBAR TOGGLE & MINIMIZATION ---
function setupSidebarToggle() {
  const wrapper = document.getElementById('dashboard-wrapper');
  const toggleBtn = document.getElementById('sidebar-toggle-btn');
  const desktopCollapseBtn = document.getElementById('desktop-sidebar-collapse-btn');
  const backdrop = document.getElementById('dashboard-mobile-backdrop');

  // Check saved desktop state
  const isMinimized = localStorage.getItem('rimostage_sidebar_minimized') === 'true';
  if (isMinimized && window.innerWidth > 960 && wrapper) {
    wrapper.classList.add('sidebar-minimized');
  }

  // Hamburger button (opens mobile drawer on mobile, toggles minimization on desktop)
  if (toggleBtn && wrapper) {
    toggleBtn.addEventListener('click', () => {
      if (window.innerWidth <= 960) {
        // Mobile drawer toggle
        wrapper.classList.toggle('mobile-sidebar-open');
      } else {
        // Desktop minimization toggle
        const minimized = wrapper.classList.toggle('sidebar-minimized');
        localStorage.setItem('rimostage_sidebar_minimized', minimized);
      }
    });
  }

  // Dedicated Desktop Arrow Button inside sidebar header (pointing in to shrink, out to expand)
  if (desktopCollapseBtn && wrapper) {
    desktopCollapseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const minimized = wrapper.classList.toggle('sidebar-minimized');
      localStorage.setItem('rimostage_sidebar_minimized', minimized);
    });
  }

  if (backdrop && wrapper) {
    backdrop.addEventListener('click', () => {
      wrapper.classList.remove('mobile-sidebar-open');
    });
  }
}

// --- 4. VIEW ROUTING & NAVIGATION ---
export function switchView(viewName) {
  const targetView = document.getElementById(`view-${viewName}`);
  if (!targetView) {
    viewName = 'overview';
  }

  activeView = viewName;

  // Update sidebar buttons
  document.querySelectorAll('.sidebar-nav-button').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  // Switch panels
  document.querySelectorAll('.dashboard-view-panel').forEach(panel => {
    panel.classList.remove('active');
  });

  const activePanel = document.getElementById(`view-${viewName}`);
  if (activePanel) {
    activePanel.classList.add('active');
  }

  window.location.hash = viewName;

  // Close mobile drawer if open
  const wrapper = document.getElementById('dashboard-wrapper');
  if (wrapper) wrapper.classList.remove('mobile-sidebar-open');

  // Lazy-load view specific data
  if (viewName === 'browse') {
    triggerSearch('');
  } else if (viewName === 'cohorts') {
    loadCohortsData();
  } else if (viewName === 'studio') {
    loadStudioData();
  } else if (viewName === 'promo') {
    loadPromoCodes();
  } else if (viewName === 'library') {
    loadLibraryData();
  } else if (viewName === 'billing') {
    loadBillingData();
  } else if (viewName === 'settings') {
    loadSettingsData();
  }
}

function setupNavigation() {
  document.querySelectorAll('.sidebar-nav-button').forEach(btn => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      if (view) switchView(view);
    });
  });

  window.addEventListener('hashchange', () => {
    const hash = window.location.hash.replace('#', '') || 'overview';
    if (hash !== activeView) switchView(hash);
  });
}

// --- 5. SEARCH ENGINE (MEETS, COURSES, CLASSES) ---
function setupSearchEngine() {
  const topbarInput = document.getElementById('topbar-search-input');
  const browseInput = document.getElementById('browse-search-input');

  let debounceTimer = null;
  const onInput = (e) => {
    const query = e.target.value;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (activeView !== 'browse') {
        switchView('browse');
      }
      if (browseInput && browseInput !== e.target) {
        browseInput.value = query;
      }
      triggerSearch(query);
    }, 250);
  };

  if (topbarInput) topbarInput.addEventListener('input', onInput);
  if (browseInput) browseInput.addEventListener('input', onInput);

  // Filter pills
  document.querySelectorAll('.filter-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.filter-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      const query = browseInput?.value || topbarInput?.value || '';
      triggerSearch(query, pill.dataset.filter);
    });
  });
}

async function triggerSearch(query = '', filter = null) {
  const resultsContainer = document.getElementById('browse-results-grid');
  if (!resultsContainer) return;

  if (!filter) {
    const activePill = document.querySelector('.filter-pill.active');
    filter = activePill?.dataset.filter || 'all';
  }

  resultsContainer.innerHTML = `
    <div style="grid-column: 1 / -1; text-align: center; padding: 2.5rem; color: var(--text-muted);">
      Searching live meets, classes, and courses...
    </div>
  `;

  try {
    const { data } = await apiFetch(`/api/meets/search?q=${encodeURIComponent(query)}&filter=${encodeURIComponent(filter)}`);
    const results = data.results || [];

    if (results.length === 0) {
      resultsContainer.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 3rem 1.5rem; background: #ffffff; border: 1px dashed var(--border-color); border-radius: var(--radius-lg);">
          <div style="font-size: 1.1rem; font-weight: 700; color: var(--navy-dark); margin-bottom: 0.35rem;">No results found</div>
          <div style="font-size: 0.88rem; color: var(--text-secondary); max-width: 400px; margin: 0 auto;">Try adjusting your keyword or switching filter categories.</div>
        </div>
      `;
      return;
    }

    resultsContainer.innerHTML = results.map(item => {
      const isMeet = item.type === 'meet';
      const typeBadge = isMeet ? (item.isPrivate ? 'PRIVATE MEET' : 'LIVE MEET') : 'FULL COURSE';
      const badgeClass = isMeet ? (item.isLive ? 'badge-student' : 'badge-host') : 'badge-host';
      const priceBadge = formatPrice(item.priceKobo);

      let actionBtn = '';
      if (isMeet) {
        if (item.isPrivate) {
          actionBtn = `<button class="btn btn-secondary btn-sm" style="width: 100%;" onclick="window.openPasskeyPrompt('${escapeHtml(item.meetCode)}', '${escapeHtml(item.title)}')">Enter Passkey to Join</button>`;
        } else {
          actionBtn = `<a href="${item.link}" class="btn btn-primary btn-sm" style="width: 100%;">Join Live Stage</a>`;
        }
      } else {
        actionBtn = `<a href="${item.link}" class="btn btn-primary btn-sm" style="width: 100%;">View Course Curriculum</a>`;
      }

      return `
        <div class="card" style="box-shadow: var(--shadow-sm);">
          <div class="card-header">
            <div>
              <span class="badge-role ${badgeClass}" style="margin-bottom: 0.5rem; display: inline-block;">${typeBadge}</span>
              <h3 class="card-title" style="font-size: 1.1rem;">${escapeHtml(item.title)}</h3>
              <div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.25rem;">
                ${isMeet ? `Code: <strong>${escapeHtml(item.meetCode || 'Open')}</strong>` : `Instructor: ${escapeHtml(item.creator)}`}
              </div>
            </div>
            <span style="font-size: 0.95rem; font-weight: 800; color: var(--navy-dark);">${priceBadge}</span>
          </div>
          <div class="card-body">
            <p style="font-size: 0.85rem; color: var(--text-secondary); line-height: 1.5;">
              ${escapeHtml(item.description || (isMeet ? 'Interactive browser-composited stage session.' : 'Complete masterclass curriculum.'))}
            </p>
          </div>
          <div class="card-footer">
            ${actionBtn}
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    resultsContainer.innerHTML = `<div style="grid-column: 1 / -1; color: var(--accent-danger); text-align: center; padding: 2rem;">Search request failed: ${escapeHtml(err.message)}</div>`;
  }
}

// --- 6. PRIVATE MEET JOINER (CODE & PASSKEY) ---
function setupPrivateMeetJoiner() {
  const form = document.getElementById('private-meet-form');
  const alertEl = document.getElementById('private-meet-alert');

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (alertEl) alertEl.style.display = 'none';

      const codeInput = document.getElementById('meet-code-input');
      const passkeyInput = document.getElementById('meet-passkey-input');
      const submitBtn = document.getElementById('btn-verify-meet');

      const meetCode = codeInput?.value.trim().toUpperCase();
      const passkey = passkeyInput?.value.trim();

      if (!meetCode || !passkey) {
        showPrivateAlert('Please provide both the Meet Code and Passkey.', true);
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Verifying Passkey...';

      try {
        const { res, data } = await apiFetch('/api/meets/verify-passkey', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            meetCode,
            passkey,
            userId: currentUser?.user?.id
          })
        });

        if (res.ok && data.valid) {
          showPrivateAlert(`Access verified! Joining "${data.title}"...`, false);
          setTimeout(() => {
            window.location.href = `/room.html?sessionId=${data.sessionId}&room=${encodeURIComponent(data.roomName)}`;
          }, 800);
        } else {
          showPrivateAlert(data.error || 'Incorrect meet code or passkey.', true);
          submitBtn.disabled = false;
          submitBtn.textContent = 'Verify & Enter Meet';
        }
      } catch (err) {
        showPrivateAlert(err.message || 'Verification failed. Try again.', true);
        submitBtn.disabled = false;
        submitBtn.textContent = 'Verify & Enter Meet';
      }
    });
  }
}

function showPrivateAlert(msg, isError) {
  const alertEl = document.getElementById('private-meet-alert');
  if (!alertEl) return;
  alertEl.textContent = msg;
  alertEl.className = isError ? 'alert alert-error' : 'alert alert-success';
  alertEl.style.display = 'block';
}

window.openPasskeyPrompt = function(meetCode, title) {
  switchView('private-meet');
  const codeInput = document.getElementById('meet-code-input');
  const passkeyInput = document.getElementById('meet-passkey-input');
  if (codeInput) codeInput.value = meetCode || '';
  if (passkeyInput) {
    passkeyInput.value = '';
    passkeyInput.focus();
  }
};

// --- 7. PROMO CODE ENGINE ---
function setupPromoManager() {
  const form = document.getElementById('create-promo-form');
  const alertEl = document.getElementById('promo-create-alert');

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (alertEl) alertEl.style.display = 'none';

      const codeInput = document.getElementById('promo-code-input');
      const discountInput = document.getElementById('promo-discount-input');
      const maxUsesInput = document.getElementById('promo-max-uses-input');
      const btn = document.getElementById('btn-create-promo');

      const code = codeInput?.value.trim().toUpperCase();
      const discountPercent = parseInt(discountInput?.value, 10);
      const maxUses = parseInt(maxUsesInput?.value, 10) || 50;

      if (!code || isNaN(discountPercent)) {
        if (alertEl) {
          alertEl.textContent = 'Please enter a valid code and discount percentage.';
          alertEl.className = 'alert alert-error';
          alertEl.style.display = 'block';
        }
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Creating Promo Code...';

      try {
        const { res, data } = await apiFetch('/api/promo/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code,
            discountPercent,
            maxUses,
            creatorId: currentUser?.user?.id
          })
        });

        if (res.ok && data.success) {
          if (alertEl) {
            alertEl.textContent = `Promo code "${data.promoCode.code}" created successfully with ${data.promoCode.max_uses} redemptions!`;
            alertEl.className = 'alert alert-success';
            alertEl.style.display = 'block';
          }
          form.reset();
          loadPromoCodes();
        } else {
          throw new Error(data.error || 'Failed to create promo code');
        }
      } catch (err) {
        if (alertEl) {
          alertEl.textContent = err.message;
          alertEl.className = 'alert alert-error';
          alertEl.style.display = 'block';
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Create Promo Code';
      }
    });
  }
}

async function loadPromoCodes() {
  const listEl = document.getElementById('promo-codes-list');
  if (!listEl) return;

  listEl.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">Loading promo codes...</td></tr>`;

  try {
    const { data } = await apiFetch(`/api/promo/list?creatorId=${encodeURIComponent(currentUser?.user?.id || '')}`);
    const codes = data.promoCodes || [];

    if (codes.length === 0) {
      listEl.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 2rem;">No promo codes created yet. Generate your first discount code above!</td></tr>`;
      return;
    }

    listEl.innerHTML = codes.map(p => {
      const remaining = Math.max(0, (p.max_uses || 50) - (p.uses_count || 0));
      return `
        <tr>
          <td><strong style="color: var(--blue-primary); font-family: var(--font-mono);">${escapeHtml(p.code)}</strong></td>
          <td><span class="badge-role badge-student">${p.discount_percent}% OFF</span></td>
          <td>${p.uses_count || 0} / ${p.max_uses || 50} (${remaining} left)</td>
          <td><span class="badge-role ${p.is_active ? 'badge-host' : 'badge-student'}">${p.is_active ? 'ACTIVE' : 'INACTIVE'}</span></td>
          <td>
            <button class="btn btn-secondary btn-sm" onclick="navigator.clipboard.writeText('${escapeHtml(p.code)}'); alert('Code copied to clipboard: ${escapeHtml(p.code)}');">
              Copy Code
            </button>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    listEl.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--accent-danger); padding: 1.5rem;">Failed to load codes: ${escapeHtml(err.message)}</td></tr>`;
  }
}

// --- 8. STUDIO HOSTING & COURSE CREATION (ANY USER CAN HOST) ---
function setupStudioHosting() {
  const meetForm = document.getElementById('schedule-meet-form');
  const privateToggle = document.getElementById('meet-is-private-checkbox');
  const passkeyGroup = document.getElementById('meet-passkey-group');

  if (privateToggle && passkeyGroup) {
    privateToggle.addEventListener('change', () => {
      passkeyGroup.style.display = privateToggle.checked ? 'block' : 'none';
      const passkeyInput = document.getElementById('new-meet-passkey');
      if (privateToggle.checked && passkeyInput && !passkeyInput.value) {
        passkeyInput.value = Math.floor(1000 + Math.random() * 9000);
      }
    });
  }

  if (meetForm) {
    meetForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const titleInput = document.getElementById('new-meet-title');
      const timeInput = document.getElementById('new-meet-time');
      const isPrivate = document.getElementById('meet-is-private-checkbox')?.checked || false;
      const passkey = document.getElementById('new-meet-passkey')?.value.trim() || null;
      const btn = document.getElementById('btn-submit-new-meet');

      btn.disabled = true;
      btn.textContent = 'Scheduling Live Meet...';

      try {
        const { res, data } = await apiFetch('/api/meets/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: titleInput.value.trim(),
            scheduledAt: timeInput.value ? new Date(timeInput.value).toISOString() : new Date().toISOString(),
            isPrivate,
            passkey,
            recordEnabled: true,
            userId: currentUser?.user?.id
          })
        });

        if (res.ok && data.success) {
          alert(`Live Meet "${data.meet.title}" scheduled! Meet Code: ${data.meet.meetCode}${isPrivate ? ` (Passkey: ${passkey})` : ''}`);
          meetForm.reset();
          window.closeScheduleModal?.();
          loadStudioData();
          loadOverviewData();
        } else {
          alert(data.error || 'Failed to schedule meet');
        }
      } catch (err) {
        alert(err.message || 'Error creating meet');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Schedule Live Class';
      }
    });
  }
}

async function loadStudioData() {
  const sb = await getSupabase();
  const listEl = document.getElementById('studio-sessions-list');
  if (!listEl) return;

  listEl.innerHTML = `<div style="color: var(--text-muted); padding: 1.5rem;">Loading your hosted sessions and meets...</div>`;

  try {
    const { data: sessions } = await sb
      .from('sessions')
      .select('*')
      .order('scheduled_at', { ascending: false });

    if (!sessions || sessions.length === 0) {
      listEl.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 2.5rem; background: #ffffff; border: 1px dashed var(--border-color); border-radius: var(--radius-lg);">
          <div style="font-weight: 700; color: var(--navy-dark); font-size: 1.05rem; margin-bottom: 0.25rem;">No hosted sessions yet</div>
          <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 1rem;">Schedule a live interactive class or create a private meet with passkey.</div>
          <button class="btn btn-primary btn-sm" onclick="window.openScheduleModal()">+ Schedule Your First Meet</button>
        </div>
      `;
      return;
    }

    listEl.innerHTML = sessions.map(s => {
      const isLive = s.status === 'live';
      const isPrivate = s.is_private;
      return `
        <div class="card">
          <div class="card-header">
            <div>
              <span class="badge-role ${isPrivate ? 'badge-host' : (isLive ? 'badge-student' : 'badge-host')}">
                ${isPrivate ? 'PRIVATE MEET' : (isLive ? 'LIVE NOW' : 'SCHEDULED')}
              </span>
              <h3 class="card-title" style="margin-top: 0.35rem; font-size: 1.05rem;">${escapeHtml(s.title)}</h3>
              <div style="font-size: 0.78rem; color: var(--text-secondary); margin-top: 0.2rem;">
                Code: <strong>${escapeHtml(s.meet_code || 'Open')}</strong> ${isPrivate ? `• Passkey: <code>${escapeHtml(s.passkey)}</code>` : ''}
              </div>
            </div>
          </div>
          <div class="card-body">
            <div style="font-size: 0.82rem; color: var(--text-secondary);">
              <strong>Scheduled:</strong> ${new Date(s.scheduled_at).toLocaleString()}
            </div>
          </div>
          <div class="card-footer">
            <a href="/room.html?sessionId=${s.id}&room=${encodeURIComponent(s.livekit_room_name)}&isHost=true" class="btn btn-primary btn-sm" style="width: 100%;">
              Enter Studio Room &rarr;
            </a>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    listEl.innerHTML = `<div style="color: var(--text-muted); padding: 1.5rem;">Schedule a session to broadcast.</div>`;
  }
}

// --- 9. OVERVIEW DATA ---
async function loadOverviewData() {
  const sb = await getSupabase();
  const nextMeetEl = document.getElementById('overview-next-meet-banner');
  const upcomingGrid = document.getElementById('overview-upcoming-grid');

  // Stats elements
  const statEnrolledEl = document.getElementById('stat-enrolled-count');
  const statAttendedEl = document.getElementById('stat-attended-count');
  const statReplaysEl = document.getElementById('stat-replays-count');
  const statLearnerCohortsEl = document.getElementById('stat-learner-cohorts-count');

  const statRevenueEl = document.getElementById('stat-host-revenue');
  const statSalesEl = document.getElementById('stat-host-sales');
  const statAttendeesEl = document.getElementById('stat-host-attendees');
  const statHostedCountEl = document.getElementById('stat-hosted-count');

  try {
    const userId = currentUser?.user?.id;

    if (userId) {
      // 1. Learner Stats (Never show revenue or sales to learners)
      const { data: grants } = await sb
        .from('access_grants')
        .select('id, item_type')
        .eq('user_id', userId);

      if (grants) {
        if (statEnrolledEl) statEnrolledEl.textContent = grants.filter(g => g.item_type === 'course').length || grants.length;
        if (statReplaysEl) statReplaysEl.textContent = grants.filter(g => g.item_type === 'replay' || g.item_type === 'lesson').length;
      }

      // Attended sessions count
      try {
        const { count: attendedCount } = await sb
          .from('session_attendees')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', userId);
        if (statAttendedEl) statAttendedEl.textContent = attendedCount || 0;
      } catch (_) {}

      // Learner Cohorts count
      try {
        const { count: cohortCount } = await sb
          .from('cohort_members')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', userId);
        if (statLearnerCohortsEl) statLearnerCohortsEl.textContent = cohortCount || 0;
      } catch (_) {}

      // 2. Host Stats (Only for host mode widgets)
      try {
        const { data: hostPayments } = await sb
          .from('payments')
          .select('amount_kobo, status')
          .eq('status', 'success');

        if (hostPayments) {
          const totalKobo = hostPayments.reduce((acc, p) => acc + (p.amount_kobo || 0), 0);
          if (statRevenueEl) statRevenueEl.textContent = formatPrice(totalKobo);
          if (statSalesEl) statSalesEl.textContent = hostPayments.length;
        }
      } catch (_) {}

      try {
        const { count: hostedSessionsCount } = await sb
          .from('sessions')
          .select('*', { count: 'exact', head: true });
        if (statHostedCountEl) statHostedCountEl.textContent = hostedSessionsCount || 0;
      } catch (_) {}
    }

    // 3. Upcoming Sessions
    const { data: sessions } = await sb
      .from('sessions')
      .select('*')
      .gte('scheduled_at', new Date(Date.now() - 3600000).toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(4);

    if (sessions && sessions.length > 0) {
      const next = sessions[0];
      if (nextMeetEl) {
        nextMeetEl.innerHTML = `
          <div style="background: linear-gradient(135deg, var(--blue-primary) 0%, var(--blue-cobalt) 100%); color: #ffffff; border-radius: var(--radius-xl); padding: 1.75rem 2rem; margin-bottom: 2rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1rem;">
            <div>
              <div style="font-size: 0.75rem; font-weight: 700; color: #93c5fd; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 0.35rem;">NEXT SCHEDULED CLASS</div>
              <h2 style="font-size: 1.4rem; font-weight: 800; color: #ffffff; margin-bottom: 0.35rem;">${escapeHtml(next.title)}</h2>
              <div style="font-size: 0.85rem; color: #cbd5e1;">Time: ${new Date(next.scheduled_at).toLocaleString()} • Code: <strong>${escapeHtml(next.meet_code || 'Open')}</strong></div>
            </div>
            <a href="/room.html?sessionId=${next.id}&room=${encodeURIComponent(next.livekit_room_name)}" class="btn btn-secondary" style="background: #ffffff; color: var(--navy-dark); font-weight: 700;">
              Enter Live Class &rarr;
            </a>
          </div>
        `;
      }

      if (upcomingGrid) {
        upcomingGrid.innerHTML = sessions.map(s => `
          <div class="card">
            <div class="card-header">
              <div>
                <span class="badge-role ${s.status === 'live' ? 'badge-student' : 'badge-host'}">${s.status.toUpperCase()}</span>
                <h4 class="card-title" style="margin-top: 0.35rem; font-size: 1rem;">${escapeHtml(s.title)}</h4>
              </div>
            </div>
            <div class="card-body">
              <div style="font-size: 0.82rem; color: var(--text-secondary);">${new Date(s.scheduled_at).toLocaleString()}</div>
            </div>
            <div class="card-footer">
              <a href="/room.html?sessionId=${s.id}&room=${encodeURIComponent(s.livekit_room_name)}" class="btn btn-primary btn-sm" style="width: 100%;">
                Join Stage
              </a>
            </div>
          </div>
        `).join('');
      }
    } else {
      if (upcomingGrid) {
        upcomingGrid.innerHTML = `<div style="grid-column: 1 / -1; color: var(--text-muted); padding: 1.5rem; text-align: center; background: #ffffff; border-radius: 12px; border: 1px dashed var(--border-color);">No upcoming sessions scheduled right now. Use "Host a Meet" to create one!</div>`;
      }
    }
  } catch (_) {}
}

// --- 10. LIBRARY & BILLING DATA ---
async function loadLibraryData() {
  const sb = await getSupabase();
  const libEl = document.getElementById('library-items-grid');
  if (!libEl) return;

  libEl.innerHTML = `<div style="color: var(--text-muted); padding: 1.5rem;">Loading your library...</div>`;

  try {
    const { data: grants } = await sb
      .from('access_grants')
      .select('*')
      .eq('user_id', currentUser?.user?.id);

    if (!grants || grants.length === 0) {
      libEl.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 2.5rem; background: #ffffff; border: 1px dashed var(--border-color); border-radius: var(--radius-lg);">
          <div style="font-weight: 700; color: var(--navy-dark); font-size: 1.05rem; margin-bottom: 0.25rem;">Your library is empty</div>
          <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 1rem;">Enroll in courses or redeem promo codes to populate your learning space.</div>
          <button class="btn btn-primary btn-sm" onclick="window.switchDashboardView('browse')">Explore Courses & Classes</button>
        </div>
      `;
      return;
    }

    libEl.innerHTML = grants.map(g => `
      <div class="card">
        <div class="card-header">
          <div>
            <span class="badge-role badge-student">${g.item_type.toUpperCase()}</span>
            <h4 class="card-title" style="margin-top: 0.35rem; font-size: 1rem;">Item ${escapeHtml(g.item_id.substring(0, 8))}...</h4>
          </div>
        </div>
        <div class="card-body">
          <div style="font-size: 0.8rem; color: var(--text-muted);">Source: ${escapeHtml(g.source)}</div>
        </div>
        <div class="card-footer">
          <a href="/course.html?id=${g.item_id}" class="btn btn-secondary btn-sm" style="width: 100%;">Open Content</a>
        </div>
      </div>
    `).join('');
  } catch (err) {
    libEl.innerHTML = `<div style="color: var(--text-muted); padding: 1.5rem;">Library items will appear here upon enrollment.</div>`;
  }
}

async function loadBillingData() {
  const sb = await getSupabase();
  const listEl = document.getElementById('billing-history-list');
  if (!listEl) return;

  listEl.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">Loading payment history...</td></tr>`;

  try {
    const { data: payments } = await sb
      .from('payments')
      .select('*')
      .eq('user_id', currentUser?.user?.id)
      .order('created_at', { ascending: false });

    if (!payments || payments.length === 0) {
      listEl.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 2rem;">No transaction history found.</td></tr>`;
      return;
    }

    listEl.innerHTML = payments.map(p => `
      <tr>
        <td><strong style="font-family: var(--font-mono); color: var(--navy-dark);">${escapeHtml(p.paystack_reference)}</strong></td>
        <td>${p.item_type.toUpperCase()}</td>
        <td>${formatPrice(p.amount_kobo)}</td>
        <td><span class="badge-role ${p.status === 'success' ? 'badge-student' : 'badge-host'}">${p.status.toUpperCase()}</span></td>
      </tr>
    `).join('');
  } catch (err) {
    listEl.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">Payments processed via Paystack will be cataloged here.</td></tr>`;
  }
}

// --- 11. ACCOUNT & SETTINGS MANAGER ---
function setupSettingsManager() {
  const form = document.getElementById('profile-settings-form');
  const alertEl = document.getElementById('settings-alert');

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('settings-fullname');
      const bioInput = document.getElementById('settings-bio');
      const remindersCheck = document.getElementById('settings-email-reminders');
      const lowDataCheck = document.getElementById('settings-low-data');
      const btn = document.getElementById('btn-save-settings');

      btn.disabled = true;
      btn.textContent = 'Saving Settings...';

      try {
        const sb = await getSupabase();
        const updatedName = nameInput?.value.trim() || currentUser.profile.full_name;

        // Update profile
        await sb.from('profiles').upsert({
          id: currentUser.user.id,
          full_name: updatedName,
          email: currentUser.user.email
        });

        // Update preferences on server
        await apiFetch(`/api/user/preferences/${currentUser.user.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            emailNotificationsEnabled: remindersCheck ? remindersCheck.checked : true,
            lowDataModeDefault: lowDataCheck ? lowDataCheck.checked : false
          })
        });

        currentUser.profile.full_name = updatedName;
        renderUserProfileUI();

        if (alertEl) {
          alertEl.textContent = 'Your settings and preferences have been updated!';
          alertEl.className = 'alert alert-success';
          alertEl.style.display = 'block';
        }
      } catch (err) {
        if (alertEl) {
          alertEl.textContent = err.message || 'Could not save settings';
          alertEl.className = 'alert alert-error';
          alertEl.style.display = 'block';
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Save Changes';
      }
    });
  }
}

async function loadSettingsData() {
  const nameInput = document.getElementById('settings-fullname');
  const emailInput = document.getElementById('settings-email');
  const remindersCheck = document.getElementById('settings-email-reminders');
  const lowDataCheck = document.getElementById('settings-low-data');

  if (nameInput) nameInput.value = currentUser?.profile?.full_name || '';
  if (emailInput) emailInput.value = currentUser?.user?.email || '';

  try {
    const { data } = await apiFetch(`/api/user/preferences/${currentUser?.user?.id}`);
    if (remindersCheck && data.preferences) {
      remindersCheck.checked = data.preferences.email_notifications_enabled !== false;
    }
    if (lowDataCheck && data.preferences) {
      lowDataCheck.checked = !!data.preferences.low_data_mode_default;
    }
  } catch (_) {}
}

function setupChangePasswordManager() {
  const form = document.getElementById('change-password-form');
  const newPwdInput = document.getElementById('settings-new-password');
  const confirmPwdInput = document.getElementById('settings-confirm-password');
  const reqsBox = document.getElementById('settings-pwd-reqs');
  const matchError = document.getElementById('settings-pwd-match-error');
  const alertEl = document.getElementById('settings-password-alert');
  const submitBtn = document.getElementById('btn-save-password');

  if (!form || !newPwdInput) return;

  // Real-time password requirement indicator
  newPwdInput.addEventListener('focus', () => {
    if (reqsBox) reqsBox.style.display = 'block';
  });

  newPwdInput.addEventListener('input', () => {
    if (reqsBox) reqsBox.style.display = 'block';
    const val = newPwdInput.value;

    const lenEl = document.getElementById('spwd-len');
    const upperEl = document.getElementById('spwd-upper');
    const lowerEl = document.getElementById('spwd-lower');
    const numEl = document.getElementById('spwd-num');
    const specialEl = document.getElementById('spwd-special');

    if (lenEl) lenEl.classList.toggle('met', val.length >= 8);
    if (upperEl) upperEl.classList.toggle('met', /[A-Z]/.test(val));
    if (lowerEl) lowerEl.classList.toggle('met', /[a-z]/.test(val));
    if (numEl) numEl.classList.toggle('met', /[0-9]/.test(val));
    if (specialEl) specialEl.classList.toggle('met', /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(val));

    if (confirmPwdInput && confirmPwdInput.value) {
      if (matchError) matchError.style.display = (val === confirmPwdInput.value) ? 'none' : 'block';
    }
  });

  if (confirmPwdInput) {
    confirmPwdInput.addEventListener('input', () => {
      const match = (newPwdInput.value === confirmPwdInput.value);
      if (matchError) matchError.style.display = match ? 'none' : 'block';
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (alertEl) alertEl.style.display = 'none';

    const newPwd = newPwdInput.value;
    const confirmPwd = confirmPwdInput?.value;

    if (newPwd !== confirmPwd) {
      if (alertEl) {
        alertEl.textContent = 'Passwords do not match.';
        alertEl.className = 'alert alert-error';
        alertEl.style.display = 'block';
      }
      return;
    }

    const check = validateStrongPassword(newPwd);
    if (!check.valid) {
      if (alertEl) {
        alertEl.textContent = check.message;
        alertEl.className = 'alert alert-error';
        alertEl.style.display = 'block';
      }
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Updating Password...';
    }

    try {
      const sb = await getSupabase();
      const { data, error } = await sb.auth.updateUser({ password: newPwd });
      if (error) throw error;

      if (alertEl) {
        alertEl.textContent = 'Password updated successfully! Your new password is now active.';
        alertEl.className = 'alert alert-success';
        alertEl.style.display = 'block';
      }
      form.reset();
      if (reqsBox) reqsBox.style.display = 'none';
      if (matchError) matchError.style.display = 'none';
    } catch (err) {
      if (alertEl) {
        alertEl.textContent = err.message || 'Could not update password. Please try again.';
        alertEl.className = 'alert alert-error';
        alertEl.style.display = 'block';
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Update Password';
      }
    }
  });
}

function setupCourseCreation() {
  const form = document.getElementById('form-create-course');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = document.getElementById('course-title').value.trim();
      const desc = document.getElementById('course-desc').value.trim();
      const price = parseFloat(document.getElementById('course-price').value || 0) || 0;
      const priceKobo = Math.round(price * 100);
      const btn = document.getElementById('btn-submit-course');

      btn.disabled = true;
      btn.textContent = 'Publishing Course...';

      try {
        const sb = await getSupabase();
        const { data, error } = await sb.from('courses').insert({
          title,
          description: desc,
          price,
          price_kobo: priceKobo,
          host_id: currentUser?.user?.id
        }).select().single();

        if (error) throw error;

        alert(`Course "${title}" created successfully!`);
        form.reset();
        window.closeCreateCourseModal();
        triggerSearch('');
      } catch (err) {
        alert(`Could not create course: ${err.message}. If database tables are not yet initialized, run the SQL script in Supabase SQL editor.`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Publish Course';
      }
    });
  }
}

// Global modal triggers
window.openCreateCourseModal = function() {
  const m = document.getElementById('modal-create-course');
  if (m) m.classList.add('active');
};
window.closeCreateCourseModal = function() {
  const m = document.getElementById('modal-create-course');
  if (m) m.classList.remove('active');
};

// Global hook for inline buttons
window.switchDashboardView = switchView;

// --- 11. COHORTS, INNER CIRCLES & RECURRING SPACES ---
let activeCohortTab = 'my-cohorts'; // 'my-cohorts' | 'explore'
let activeCohortFilter = 'all';

function setupCohortsManager() {
  const myTabBtn = document.getElementById('tab-my-cohorts-btn');
  const exploreTabBtn = document.getElementById('tab-explore-cohorts-btn');

  myTabBtn?.addEventListener('click', () => {
    activeCohortTab = 'my-cohorts';
    myTabBtn.classList.add('active');
    exploreTabBtn?.classList.remove('active');
    loadCohortsData();
  });

  exploreTabBtn?.addEventListener('click', () => {
    activeCohortTab = 'explore';
    exploreTabBtn.classList.add('active');
    myTabBtn?.classList.remove('active');
    loadCohortsData();
  });

  // Filter pills
  document.querySelectorAll('#cohorts-filter-pills .filter-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#cohorts-filter-pills .filter-pill').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      activeCohortFilter = btn.dataset.cohortFilter || 'all';
      loadCohortsData();
    });
  });

  // Create Cohort Private Passkey Toggle
  const privCheck = document.getElementById('cohort-form-private');
  const passkeyGroup = document.getElementById('cohort-form-passkey-group');
  privCheck?.addEventListener('change', () => {
    if (passkeyGroup) passkeyGroup.style.display = privCheck.checked ? 'block' : 'none';
  });

  // Create Cohort Form Submission
  const createForm = document.getElementById('form-create-cohort');
  createForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-submit-create-cohort');
    btn.disabled = true;
    btn.textContent = 'Creating Program...';

    const title = document.getElementById('cohort-form-title').value.trim();
    const category = document.getElementById('cohort-form-category').value;
    const cadence = document.getElementById('cohort-form-cadence').value;
    const durationWeeks = parseInt(document.getElementById('cohort-form-duration').value, 10) || 4;
    const price = parseFloat(document.getElementById('cohort-form-price').value || 0) || 0;
    const priceKobo = Math.round(price * 100);
    const maxMembers = parseInt(document.getElementById('cohort-form-capacity').value, 10) || 30;
    const waitlistEnabled = document.getElementById('cohort-form-waitlist').checked;
    const isPrivate = document.getElementById('cohort-form-private').checked;
    const passkey = document.getElementById('cohort-form-passkey')?.value.trim();
    const desc = document.getElementById('cohort-form-desc').value.trim();

    try {
      const { res, data } = await apiFetch('/api/cohorts/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          category,
          cadence,
          durationWeeks,
          priceKobo,
          maxMembers,
          waitlistEnabled,
          isPrivate,
          passkey: isPrivate ? passkey : null,
          description: desc,
          hostId: currentUser?.user?.id,
          hostName: currentUser?.profile?.full_name || currentUser?.user?.email?.split('@')[0]
        })
      });

      if (!res.ok) throw new Error(data.error || 'Failed to create cohort');

      alert(`Cohort "${title}" created successfully! Opening your dedicated cohort page...`);
      createForm.reset();
      window.closeCreateCohortModal();
      window.location.href = `/cohort.html?id=${data.cohort.id}`;
    } catch (err) {
      alert(err.message || 'Error creating cohort');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create & Open Page';
    }
  });
}

async function loadCohortsData() {
  const container = document.getElementById('cohorts-grid');
  if (!container) return;

  container.innerHTML = `
    <div style="color: var(--text-muted); text-align: center; padding: 2rem; grid-column: 1 / -1;">
      Loading cohorts and inner circles...
    </div>
  `;

  try {
    let url = '/api/cohorts';
    const params = new URLSearchParams();

    if (activeCohortTab === 'my-cohorts' && currentUser) {
      params.append('hostId', currentUser.user.id);
    }
    if (activeCohortFilter !== 'all') {
      if (['monthly', 'weekly', 'free', 'one_time'].includes(activeCohortFilter)) {
        params.append('cadence', activeCohortFilter);
      } else {
        params.append('category', activeCohortFilter);
      }
    }

    if (params.toString()) {
      url += `?${params.toString()}`;
    }

    const { data } = await apiFetch(url);
    const cohorts = data.cohorts || [];

    if (cohorts.length === 0) {
      if (activeCohortTab === 'my-cohorts') {
        container.innerHTML = `
          <div class="empty-state" style="grid-column: 1 / -1;">
            <div class="empty-state-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
                <circle cx="9" cy="7" r="4"></circle>
              </svg>
            </div>
            <div class="empty-state-title">No Cohorts or Circles Yet</div>
            <div class="empty-state-desc">You haven't created or joined any recurring cohorts or inner circles. Create your first program to start hosting your people!</div>
            <button class="btn btn-primary btn-sm" onclick="window.openCreateCohortModal()">+ Create Cohort or Circle</button>
          </div>
        `;
      } else {
        container.innerHTML = `
          <div class="empty-state" style="grid-column: 1 / -1;">
            <div class="empty-state-title">No Programs Found</div>
            <div class="empty-state-desc">No active cohorts match the selected filter. Try selecting "All Programs" or create your own.</div>
          </div>
        `;
      }
      return;
    }

    const catLabels = {
      cohort: 'Cohort Course',
      inner_circle: 'Inner Circle',
      bootcamp: 'Bootcamp',
      private_space: 'Private Space'
    };

    const cadenceLabels = {
      monthly: 'Monthly Recurring',
      weekly: 'Weekly Recurring',
      one_time: 'Fixed Duration',
      free: 'Free Community'
    };

    container.innerHTML = cohorts.map(c => {
      const priceKobo = parseInt(c.price_kobo, 10) || 0;
      const isFree = priceKobo <= 0;
      const priceText = isFree ? 'FREE' : formatPrice(priceKobo);
      const cadenceText = cadenceLabels[c.cadence] || 'Recurring';
      const catText = catLabels[c.category] || 'Cohort';
      const durationText = c.duration_weeks ? `${c.duration_weeks} Weeks` : 'Ongoing';
      const max = c.max_members || 50;
      const enrolled = c.enrolled_count || 0;
      const waitlist = c.waitlist_count || 0;
      const isHostOfCohort = (currentUser && c.host_id === currentUser.user.id);
      const pct = Math.min(100, Math.round((enrolled / max) * 100));

      return `
        <div class="cohort-card">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 0.5rem; margin-bottom: 0.75rem;">
            <span class="badge-role ${c.category === 'inner_circle' ? 'badge-host' : 'badge-student'}">${catText}</span>
            <span style="font-size: 0.75rem; font-weight: 700; color: ${isFree ? 'var(--accent-success)' : 'var(--blue-primary)'}; background: var(--bg-surface); padding: 0.2rem 0.6rem; border-radius: var(--radius-pill); border: 1px solid var(--border-color);">
              ${priceText}${c.cadence === 'monthly' ? ' / mo' : c.cadence === 'weekly' ? ' / wk' : ''}
            </span>
          </div>

          <h3 style="font-size: 1.15rem; font-weight: 800; color: var(--navy-dark); margin-bottom: 0.35rem; line-height: 1.3;">
            ${escapeHtml(c.title)}
          </h3>

          <p style="font-size: 0.85rem; color: var(--text-secondary); line-height: 1.45; margin-bottom: 1rem; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">
            ${escapeHtml(c.description || 'Interactive recurring live stage program.')}
          </p>

          <div style="font-size: 0.78rem; color: var(--text-muted); display: flex; justify-content: space-between; margin-bottom: 0.35rem;">
            <span>Enrolled: <strong>${enrolled} / ${max}</strong></span>
            <span>Duration: <strong>${durationText}</strong></span>
          </div>

          <div style="width: 100%; height: 6px; background: #e2e8f0; border-radius: 999px; overflow: hidden; margin-bottom: 0.75rem;">
            <div style="width: ${pct}%; height: 100%; background: var(--blue-primary); border-radius: 999px;"></div>
          </div>

          ${c.waitlist_enabled ? `
            <div style="font-size: 0.75rem; color: #b45309; background: #fef3c7; border: 1px solid #fde68a; padding: 0.25rem 0.5rem; border-radius: 6px; margin-bottom: 0.85rem; display: flex; align-items: center; justify-content: space-between;">
              <span>Next-Period Waitlist</span>
              <strong>${waitlist} waiting</strong>
            </div>
          ` : ''}

          <div style="display: flex; justify-content: space-between; align-items: center; margin-top: auto; padding-top: 0.75rem; border-top: 1px solid var(--border-color);">
            <div style="font-size: 0.78rem; color: var(--text-secondary);">
              By <strong style="color: var(--navy-dark);">${escapeHtml(c.host_name || 'Instructor')}</strong>
            </div>
            <a href="/cohort.html?id=${encodeURIComponent(c.id)}" class="btn ${isHostOfCohort ? 'btn-primary' : 'btn-secondary'} btn-sm">
              ${isHostOfCohort ? 'Manage Program &rarr;' : 'View Program &rarr;'}
            </a>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    container.innerHTML = `
      <div class="alert alert-error" style="grid-column: 1 / -1;">Failed to load cohorts: ${err.message}</div>
    `;
  }
}

// Global modal triggers for cohorts
window.openCreateCohortModal = function() {
  const m = document.getElementById('modal-create-cohort');
  if (m) m.classList.add('active');
};
window.closeCreateCohortModal = function() {
  const m = document.getElementById('modal-create-cohort');
  if (m) m.classList.remove('active');
};
