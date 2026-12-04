/**
 * Rimostage Production Admin Dashboard Controller
 * Phase 1: Auth/Role Gate, Overview & System Health, Users & Access Management
 * Phase 2: Core Data CRUD + Bulk Actions, Moderation Queue, Audit Logs, System & Settings
 */
import { adminFetch, setAdminKey, downloadCsv } from './admin-api.js';

let adminActor = null;
let currentOverviewRange = '7d';
let usersPage = 1;
let currentDataEntity = 'events';
let currentDataRows = [];
let selectedDataIds = new Set();
let currentModerationStatus = 'open';
let settingsDirty = false;
let currentSettings = null;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNgn(kobo) {
  return `₦${((parseInt(kobo, 10) || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('admin-toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `admin-toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function confirmDestructive({ title, description, requireTyped = false }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('modal-admin-confirm');
    const titleEl = document.getElementById('confirm-modal-title');
    const descEl = document.getElementById('confirm-modal-desc');
    const typedWrap = document.getElementById('confirm-typed-wrap');
    const typedInput = document.getElementById('confirm-typed-input');
    const cancelBtn = document.getElementById('btn-confirm-cancel');
    const proceedBtn = document.getElementById('btn-confirm-proceed');

    titleEl.textContent = title || 'Confirm Action';
    descEl.textContent = description || 'Are you sure you want to proceed?';
    typedInput.value = '';
    typedWrap.style.display = requireTyped ? 'block' : 'none';
    modal.style.display = 'flex';
    modal.classList.add('active');

    const cleanup = (result) => {
      modal.style.display = 'none';
      modal.classList.remove('active');
      cancelBtn.onclick = null;
      proceedBtn.onclick = null;
      resolve(result);
    };

    cancelBtn.onclick = () => cleanup(false);
    proceedBtn.onclick = () => {
      if (requireTyped && typedInput.value.trim() !== 'CONFIRM') {
        showToast('Type CONFIRM exactly to proceed.', 'error');
        return;
      }
      cleanup(true);
    };
  });
}

function switchAdminView(viewName) {
  if (settingsDirty && !confirm('You have unsaved system settings changes. Discard them?')) {
    return;
  }
  settingsDirty = false;
  const badge = document.getElementById('settings-unsaved-badge');
  if (badge) badge.style.display = 'none';

  document.querySelectorAll('.sidebar-nav-button').forEach(b => {
    b.classList.toggle('active', b.dataset.adminView === viewName);
  });
  document.querySelectorAll('.dashboard-view-panel').forEach(p => {
    p.classList.toggle('active', p.id === `admin-view-${viewName}`);
  });

  if (viewName === 'overview') loadOverview();
  if (viewName === 'users') loadUsers();
  if (viewName === 'data') loadCoreData();
  if (viewName === 'moderation') loadModeration();
  if (viewName === 'audit') loadAuditLogs();
  if (viewName === 'settings') loadSettings();
}

function setupShellNavigation() {
  const wrapper = document.getElementById('dashboard-wrapper');
  const sidebar = document.getElementById('dashboard-sidebar');
  const backdrop = document.getElementById('dashboard-mobile-backdrop');

  document.getElementById('sidebar-collapse-btn')?.addEventListener('click', () => {
    wrapper?.classList.toggle('sidebar-minimized');
  });
  document.getElementById('sidebar-toggle-btn')?.addEventListener('click', () => {
    sidebar?.classList.toggle('mobile-open');
    backdrop?.classList.toggle('active');
  });
  backdrop?.addEventListener('click', () => {
    sidebar?.classList.remove('mobile-open');
    backdrop?.classList.remove('active');
  });

  document.querySelectorAll('[data-admin-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      sidebar?.classList.remove('mobile-open');
      backdrop?.classList.remove('active');
      switchAdminView(btn.dataset.adminView);
    });
  });

  document.getElementById('btn-admin-logout')?.addEventListener('click', () => {
    setAdminKey('');
    window.location.href = '/host-dashboard.html';
  });

  // Global quick search routes to active table filter or Users
  const globalSearch = document.getElementById('admin-global-search');
  globalSearch?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = globalSearch.value.trim();
      document.getElementById('users-search-input').value = q;
      usersPage = 1;
      switchAdminView('users');
    }
  });
}

function updateImpersonationBanner() {
  const raw = sessionStorage.getItem('rimostage_impersonating');
  const banner = document.getElementById('impersonation-banner');
  const text = document.getElementById('impersonation-banner-text');
  if (!banner) return;
  if (raw) {
    const target = JSON.parse(raw);
    banner.style.display = 'flex';
    text.textContent = `VIEW-AS MODE ACTIVE: Viewing as ${target.full_name || target.email} (${target.role})`;
  } else {
    banner.style.display = 'none';
  }
}

// --- A. OVERVIEW ---
async function loadOverview() {
  try {
    const data = await adminFetch(`/api/admin/overview?range=${encodeURIComponent(currentOverviewRange)}`);
    document.getElementById('kpi-total-users').textContent = data.kpis.totalUsers;
    document.getElementById('kpi-new-users').textContent = `+${data.kpis.newUsersInRange} in ${currentOverviewRange}`;
    document.getElementById('kpi-active-users').textContent = data.kpis.activeUsers;
    document.getElementById('kpi-tx-count').textContent = data.kpis.transactionsCount;
    document.getElementById('kpi-tx-volume').textContent = fmtNgn(data.kpis.transactionsVolumeKobo);
    document.getElementById('kpi-pending-items').textContent = data.kpis.pendingItemsCount;

    const healthEl = document.getElementById('overview-health-list');
    const healthItems = [
      { label: 'Supabase Database', val: data.health.database },
      { label: 'Express API Server', val: data.health.api },
      { label: 'LiveKit WebRTC', val: data.health.livekit },
      { label: 'Paystack Gateway', val: data.health.paystack },
      { label: 'Email Delivery (Resend/Brevo)', val: data.health.email },
      { label: 'Recent Runtime Errors', val: String(data.health.recentErrorCount) }
    ];
    healthEl.innerHTML = healthItems.map(h => {
      const ok = ['healthy', 'configured', '0'].includes(h.val);
      return `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:0.5rem 0.75rem; background:var(--bg-input); border-radius:10px; font-size:0.84rem;">
          <strong style="color:var(--navy-dark);">${escapeHtml(h.label)}</strong>
          <span style="font-size:0.74rem; font-weight:800; padding:0.15rem 0.55rem; border-radius:999px; background:${ok ? 'rgba(5,150,105,0.12)' : 'rgba(217,119,6,0.14)'}; color:${ok ? '#059669' : '#d97706'};">
            ${escapeHtml(h.val)}
          </span>
        </div>
      `;
    }).join('');

    const alertsEl = document.getElementById('overview-alerts-list');
    try {
      const actData = await adminFetch('/api/admin/activity');
      const items = actData.activities || [];
      alertsEl.innerHTML = items.length === 0
        ? '<div style="color:var(--text-muted); font-size:0.85rem;">No software activity recorded yet.</div>'
        : items.map(a => `
          <div style="padding:0.65rem 0.85rem; border:1px solid var(--border-color); border-radius:10px; font-size:0.82rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.2rem;">
              <span class="badge-role badge-student" style="font-size:0.68rem;">${escapeHtml(a.type)}</span>
              <span style="color:var(--text-muted); font-size:0.74rem;">${new Date(a.created_at).toLocaleString()}</span>
            </div>
            <div style="font-weight:800; color:var(--navy-dark);">${escapeHtml(a.title)}</div>
            ${a.detail ? `<div style="color:var(--text-secondary); font-size:0.78rem;">${escapeHtml(a.detail)}</div>` : ''}
          </div>
        `).join('');
    } catch {
      alertsEl.innerHTML = '<div style="color:var(--text-muted); font-size:0.85rem;">Activity feed unavailable.</div>';
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- B. USERS & ACCESS ---
async function loadUsers() {
  const tbody = document.getElementById('users-table-body');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5"><div class="skeleton-line"></div></td></tr>';

  try {
    const q = document.getElementById('users-search-input')?.value.trim() || '';
    const status = document.getElementById('users-status-filter')?.value || 'all';
    const role = document.getElementById('users-role-filter')?.value || 'all';
    const sort = document.getElementById('users-sort-select')?.value || 'newest';

    const data = await adminFetch(`/api/admin/users?q=${encodeURIComponent(q)}&status=${status}&role=${role}&sort=${sort}&page=${usersPage}&limit=15`);
    document.getElementById('users-pagination-info').textContent = `Page ${data.page} of ${data.totalPages} (${data.total} users)`;
    document.getElementById('btn-users-prev').disabled = data.page <= 1;
    document.getElementById('btn-users-next').disabled = data.page >= data.totalPages;

    if (!data.users || data.users.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:2rem;">No matching users found.</td></tr>';
      return;
    }

    const isFullAdmin = adminActor?.role === 'admin';
    tbody.innerHTML = data.users.map(u => `
      <tr>
        <td>
          <div style="font-weight:800; color:var(--navy-dark);">${escapeHtml(u.full_name || 'Unnamed')}</div>
          <div style="font-size:0.76rem; color:var(--text-muted);">${escapeHtml(u.email || u.id)}</div>
        </td>
        <td><span class="badge-role badge-${u.role === 'host' || u.role === 'admin' ? 'host' : 'student'}">${escapeHtml(u.role)}</span></td>
        <td>
          <span style="font-size:0.75rem; font-weight:800; color:${u.is_suspended ? '#dc2626' : '#059669'};">
            ${u.is_suspended ? 'Suspended' : 'Active'}
          </span>
        </td>
        <td style="font-size:0.78rem; color:var(--text-secondary);">${u.created_at ? new Date(u.created_at).toLocaleDateString() : '-'}</td>
        <td style="text-align:right; white-space:nowrap;">
          <button type="button" class="btn btn-secondary btn-sm btn-user-detail" data-id="${escapeHtml(u.id)}">Inspect</button>
          <button type="button" class="btn ${u.is_suspended ? 'btn-primary' : 'btn-danger'} btn-sm btn-user-suspend" data-id="${escapeHtml(u.id)}" data-name="${escapeHtml(u.full_name || u.email)}" data-suspend="${!u.is_suspended}">
            ${u.is_suspended ? 'Reactivate' : 'Suspend'}
          </button>
          ${isFullAdmin ? `<button type="button" class="btn btn-secondary btn-sm btn-user-impersonate" data-id="${escapeHtml(u.id)}">View As</button>` : ''}
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('.btn-user-detail').forEach(b => b.addEventListener('click', () => openUserDetail(b.dataset.id)));
    tbody.querySelectorAll('.btn-user-suspend').forEach(b => b.addEventListener('click', async () => {
      const suspend = b.dataset.suspend === 'true';
      const ok = await confirmDestructive({
        title: suspend ? 'Suspend User Account' : 'Reactivate User Account',
        description: `You are about to ${suspend ? 'suspend' : 'reactivate'} ${b.dataset.name}.`,
        requireTyped: suspend
      });
      if (!ok) return;
      await adminFetch(`/api/admin/users/${encodeURIComponent(b.dataset.id)}/suspend`, {
        method: 'POST',
        body: JSON.stringify({ suspended: suspend })
      });
      showToast(suspend ? 'User suspended.' : 'User reactivated.', 'success');
      loadUsers();
    }));

    tbody.querySelectorAll('.btn-user-impersonate').forEach(b => b.addEventListener('click', async () => {
      const res = await adminFetch(`/api/admin/users/${encodeURIComponent(b.dataset.id)}/impersonate`, { method: 'POST' });
      sessionStorage.setItem('rimostage_impersonating', JSON.stringify(res.impersonating));
      updateImpersonationBanner();
      showToast(`Viewing as ${res.impersonating.email}`, 'success');
    }));
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:#dc2626;">${escapeHtml(err.message)}</td></tr>`;
  }
}

async function openUserDetail(userId) {
  const modal = document.getElementById('modal-user-detail');
  const body = document.getElementById('ud-body');
  modal.style.display = 'flex';
  modal.classList.add('active');
  body.innerHTML = '<div class="skeleton-line"></div>';

  try {
    const data = await adminFetch(`/api/admin/users/${encodeURIComponent(userId)}`);
    const u = data.user;
    const isFullAdmin = adminActor?.role === 'admin';
    document.getElementById('ud-title').textContent = u.full_name || u.email || 'User Details';

    body.innerHTML = `
      <div style="background:var(--bg-input); border-radius:12px; padding:1rem; margin-bottom:1rem; font-size:0.85rem;">
        <div><strong>ID:</strong> <span style="font-family:var(--font-mono);">${escapeHtml(u.id)}</span></div>
        <div><strong>Email:</strong> ${escapeHtml(u.email)}</div>
        <div><strong>Joined:</strong> ${new Date(u.created_at).toLocaleString()}</div>
      </div>
      ${isFullAdmin ? `
        <div style="display:flex; gap:0.5rem; align-items:center; flex-wrap:wrap; margin-bottom:1rem;">
          <select id="ud-role-select" class="form-control" style="max-width:160px;">
            <option value="student" ${u.role === 'student' ? 'selected' : ''}>student</option>
            <option value="host" ${u.role === 'host' ? 'selected' : ''}>host</option>
            <option value="moderator" ${u.role === 'moderator' ? 'selected' : ''}>moderator</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>admin</option>
          </select>
          <button type="button" id="btn-ud-save-role" class="btn btn-primary btn-sm">Update Role</button>
          <button type="button" id="btn-ud-reset-pwd" class="btn btn-secondary btn-sm">Send Password Reset</button>
        </div>
      ` : ''}
      <div style="font-weight:800; font-size:0.88rem; margin-bottom:0.4rem;">Recent Payments (${data.payments.length})</div>
      <div style="font-size:0.8rem; color:var(--text-secondary); margin-bottom:0.85rem;">
        ${data.payments.map(p => `${escapeHtml(p.reference)} • ${fmtNgn(p.amount_kobo)} • ${escapeHtml(p.status)}`).join('<br>') || 'None'}
      </div>
      <div style="font-weight:800; font-size:0.88rem; margin-bottom:0.4rem;">Hosted Events (${data.events.length})</div>
      <div style="font-size:0.8rem; color:var(--text-secondary);">
        ${data.events.map(e => `${escapeHtml(e.title)} (${escapeHtml(e.event_type)})`).join('<br>') || 'None'}
      </div>
    `;

    document.getElementById('btn-ud-save-role')?.addEventListener('click', async () => {
      const newRole = document.getElementById('ud-role-select').value;
      const ok = await confirmDestructive({
        title: 'Change User Role',
        description: `Change ${u.email}'s role to "${newRole}"?`,
        requireTyped: newRole === 'admin'
      });
      if (!ok) return;
      await adminFetch(`/api/admin/users/${encodeURIComponent(u.id)}/role`, {
        method: 'POST',
        body: JSON.stringify({ role: newRole })
      });
      showToast('Role updated.', 'success');
      loadUsers();
    });

    document.getElementById('btn-ud-reset-pwd')?.addEventListener('click', async () => {
      await adminFetch(`/api/admin/users/${encodeURIComponent(u.id)}/reset-password`, { method: 'POST' });
      showToast(`Password reset sent to ${u.email}`, 'success');
    });
  } catch (err) {
    body.innerHTML = `<div style="color:#dc2626;">${escapeHtml(err.message)}</div>`;
  }
}

// --- C. CORE DATA MANAGEMENT ---
async function loadCoreData() {
  const thead = document.getElementById('data-table-head');
  const tbody = document.getElementById('data-table-body');
  if (!tbody) return;
  selectedDataIds.clear();
  updateBulkBar();
  tbody.innerHTML = '<tr><td colspan="6"><div class="skeleton-line"></div></td></tr>';

  try {
    const q = document.getElementById('data-search-input')?.value.trim() || '';
    const status = document.getElementById('data-status-filter')?.value || 'all';
    const data = await adminFetch(`/api/admin/data/${encodeURIComponent(currentDataEntity)}?q=${encodeURIComponent(q)}&status=${status}`);
    currentDataRows = data.rows || [];

    thead.innerHTML = `
      <tr>
        <th style="width:36px;"><input type="checkbox" id="data-select-all"></th>
        <th>Title / Reference</th>
        <th>Type</th>
        <th>Status</th>
        <th>Created</th>
        <th style="text-align:right;">Actions</th>
      </tr>
    `;

    if (currentDataRows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:2rem;">No records found.</td></tr>';
      return;
    }

    const isFullAdmin = adminActor?.role === 'admin';
    tbody.innerHTML = currentDataRows.map(r => {
      const label = r.title || r.reference || r.slug || r.id;
      const type = r.event_type || r.item_type || r.target_type || currentDataEntity;
      const archived = Boolean(r.is_archived || r.active === false);
      return `
        <tr>
          <td><input type="checkbox" class="data-row-check" data-id="${escapeHtml(r.id)}"></td>
          <td><strong>${escapeHtml(label)}</strong><br><span style="font-size:0.72rem; color:var(--text-muted);">${escapeHtml(r.id)}</span></td>
          <td>${escapeHtml(type)}</td>
          <td><span style="font-weight:800; font-size:0.75rem; color:${archived ? '#dc2626' : '#059669'};">${archived ? 'Archived / Disabled' : (r.status || 'Active')}</span></td>
          <td style="font-size:0.78rem; color:var(--text-secondary);">${r.created_at ? new Date(r.created_at).toLocaleDateString() : '-'}</td>
          <td style="text-align:right;">
            ${isFullAdmin && currentDataEntity !== 'payments' ? `
              <button type="button" class="btn btn-secondary btn-sm btn-archive-row" data-id="${escapeHtml(r.id)}" data-arch="${!archived}">
                ${archived ? 'Restore' : 'Archive'}
              </button>
            ` : '-'}
          </td>
        </tr>
      `;
    }).join('');

    document.getElementById('data-select-all')?.addEventListener('change', (e) => {
      tbody.querySelectorAll('.data-row-check').forEach(cb => {
        cb.checked = e.target.checked;
        if (cb.checked) selectedDataIds.add(cb.dataset.id);
        else selectedDataIds.delete(cb.dataset.id);
      });
      updateBulkBar();
    });

    tbody.querySelectorAll('.data-row-check').forEach(cb => {
      cb.addEventListener('change', () => {
        if (cb.checked) selectedDataIds.add(cb.dataset.id);
        else selectedDataIds.delete(cb.dataset.id);
        updateBulkBar();
      });
    });

    tbody.querySelectorAll('.btn-archive-row').forEach(b => {
      b.addEventListener('click', async () => {
        const arch = b.dataset.arch === 'true';
        const payload = currentDataEntity === 'share_links' ? { active: !arch } : { is_archived: arch };
        await adminFetch(`/api/admin/data/${encodeURIComponent(currentDataEntity)}/${encodeURIComponent(b.dataset.id)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload)
        });
        showToast(arch ? 'Record archived.' : 'Record restored.', 'success');
        loadCoreData();
      });
    });
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:#dc2626;">${escapeHtml(err.message)}</td></tr>`;
  }
}

function updateBulkBar() {
  const bar = document.getElementById('bulk-action-bar');
  const countEl = document.getElementById('bulk-selected-count');
  if (!bar) return;
  if (selectedDataIds.size > 0) {
    bar.style.display = 'flex';
    countEl.textContent = `${selectedDataIds.size} selected`;
  } else {
    bar.style.display = 'none';
  }
}

// --- D. FEEDBACK & COMPLAINTS ---
async function loadModeration() {
  const tbody = document.getElementById('moderation-table-body');
  const betaEl = document.getElementById('admin-beta-feedback-list');
  const evFbEl = document.getElementById('admin-event-feedback-list');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5"><div class="skeleton-line"></div></td></tr>';

  try {
    const [data, fbData] = await Promise.all([
      adminFetch(`/api/admin/moderation?status=${encodeURIComponent(currentModerationStatus)}`),
      adminFetch('/api/admin/feedback').catch(() => ({ betaFeedback: [], eventFeedback: [] }))
    ]);

    if (betaEl) {
      const bf = fbData.betaFeedback || [];
      betaEl.innerHTML = bf.length === 0
        ? '<div style="color:var(--text-muted); font-size:0.84rem;">No in-app feedback submitted yet.</div>'
        : bf.map(f => `
          <div style="padding:0.65rem 0.85rem; border:1px solid var(--border-color); border-radius:10px; font-size:0.82rem;">
            <div style="display:flex; justify-content:space-between; margin-bottom:0.2rem;">
              <strong style="color:var(--navy-dark);">${escapeHtml(f.category || 'Feedback')} (${f.rating || 5}/5)</strong>
              <span style="color:var(--text-muted); font-size:0.74rem;">${new Date(f.created_at).toLocaleString()}</span>
            </div>
            <div style="color:var(--text-primary);">${escapeHtml(f.message)}</div>
            <div style="color:var(--text-muted); font-size:0.74rem; margin-top:0.2rem;">${escapeHtml(f.user_email || 'Anonymous')}</div>
          </div>
        `).join('');
    }

    if (evFbEl) {
      const ef = fbData.eventFeedback || [];
      evFbEl.innerHTML = ef.length === 0
        ? '<div style="color:var(--text-muted); font-size:0.84rem;">No live session feedback yet.</div>'
        : ef.map(f => `
          <div style="padding:0.65rem 0.85rem; border:1px solid var(--border-color); border-radius:10px; font-size:0.82rem;">
            <div style="display:flex; justify-content:space-between; margin-bottom:0.2rem;">
              <strong style="color:var(--navy-dark);">${escapeHtml(f.respondent_name || 'Attendee')} (${f.rating || 5}/5)</strong>
              <span style="color:var(--text-muted); font-size:0.74rem;">${new Date(f.created_at).toLocaleString()}</span>
            </div>
            <div style="color:var(--text-primary);">${escapeHtml(f.comment || 'No comment')}</div>
          </div>
        `).join('');
    }
    if (!data.reports || data.reports.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:2rem;">Moderation queue is clear.</td></tr>';
      return;
    }
    tbody.innerHTML = data.reports.map(r => `
      <tr>
        <td><strong>${escapeHtml(r.target_type)}</strong><br><span style="font-size:0.74rem; color:var(--text-muted);">${escapeHtml(r.target_id)}</span></td>
        <td>${escapeHtml(r.reason)}</td>
        <td><span style="font-weight:800; font-size:0.76rem; color:${r.status === 'open' ? '#d97706' : '#059669'};">${escapeHtml(r.status)}</span></td>
        <td style="font-size:0.78rem; color:var(--text-secondary);">${new Date(r.created_at).toLocaleString()}</td>
        <td style="text-align:right; white-space:nowrap;">
          ${r.status === 'open' ? `
            <button type="button" class="btn btn-primary btn-sm btn-mod-resolve" data-id="${escapeHtml(r.id)}" data-status="resolved">Resolve</button>
            <button type="button" class="btn btn-secondary btn-sm btn-mod-resolve" data-id="${escapeHtml(r.id)}" data-status="dismissed">Dismiss</button>
          ` : `<span style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(r.resolved_by || '')}</span>`}
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('.btn-mod-resolve').forEach(b => {
      b.addEventListener('click', async () => {
        const note = prompt('Optional resolution note:', '') || '';
        await adminFetch(`/api/admin/moderation/${encodeURIComponent(b.dataset.id)}/action`, {
          method: 'POST',
          body: JSON.stringify({ status: b.dataset.status, note })
        });
        showToast(`Report marked ${b.dataset.status}.`, 'success');
        loadModeration();
      });
    });
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:#dc2626;">${escapeHtml(err.message)}</td></tr>`;
  }
}

// --- E. AUDIT LOGS ---
async function loadAuditLogs() {
  const tbody = document.getElementById('audit-table-body');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5"><div class="skeleton-line"></div></td></tr>';
  try {
    const q = document.getElementById('audit-search-input')?.value.trim() || '';
    const data = await adminFetch(`/api/admin/audit-logs?q=${encodeURIComponent(q)}`);
    if (!data.logs || data.logs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:2rem;">No audit logs recorded yet.</td></tr>';
      return;
    }
    tbody.innerHTML = data.logs.map(l => `
      <tr>
        <td style="font-size:0.78rem; white-space:nowrap;">${new Date(l.created_at).toLocaleString()}</td>
        <td>${escapeHtml(l.admin_actor_email || l.admin_id)}</td>
        <td><strong>${escapeHtml(l.action)}</strong></td>
        <td style="font-size:0.78rem;">${escapeHtml(l.target_type || '-')} : ${escapeHtml(l.target_id || '-')}</td>
        <td style="font-size:0.74rem; font-family:var(--font-mono); color:var(--text-secondary); max-width:260px; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(JSON.stringify(l.details || {}))}</td>
      </tr>
    `).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:#dc2626;">${escapeHtml(err.message)}</td></tr>`;
  }
}

// --- F. SYSTEM SETTINGS & FEATURE FLAGS ---
async function loadSettings() {
  try {
    const data = await adminFetch('/api/admin/settings');
    currentSettings = data.settings;
    const flags = currentSettings.feature_flags || {};
    const flagsList = document.getElementById('settings-flags-list');
    const flagLabels = {
      guest_join: 'Guest Join (Free Events)',
      ticketing: 'Event Ticketing & QR',
      cohorts: 'Cohorts & Courses LMS',
      storefronts: 'Creator Storefronts',
      mux_replays: 'Protected Mux Replays',
      waitlist: 'Sold-Out Waitlists'
    };

    flagsList.innerHTML = Object.entries(flagLabels).map(([key, label]) => `
      <label style="display:flex; justify-content:space-between; align-items:center; padding:0.5rem 0.75rem; background:var(--bg-input); border-radius:10px; font-weight:700; font-size:0.86rem;">
        <span>${escapeHtml(label)}</span>
        <input type="checkbox" class="flag-toggle-cb" data-flag="${escapeHtml(key)}" ${flags[key] !== false ? 'checked' : ''}>
      </label>
    `).join('');

    document.getElementById('set-fee-pct').value = currentSettings.platform_fee_percent ?? 10;
    document.getElementById('set-max-upload').value = currentSettings.max_upload_mb ?? 12;
    document.getElementById('set-max-attendees').value = currentSettings.default_max_attendees ?? 100;
    document.getElementById('set-maint-mode').checked = Boolean(currentSettings.maintenance_mode);
    document.getElementById('set-maint-banner').value = currentSettings.maintenance_banner || '';
    settingsDirty = false;
    document.getElementById('settings-unsaved-badge').style.display = 'none';

    const markDirty = () => {
      settingsDirty = true;
      document.getElementById('settings-unsaved-badge').style.display = 'inline-block';
    };
    document.querySelectorAll('#form-admin-settings input').forEach(inp => inp.addEventListener('change', markDirty));
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- INIT & EVENT LISTENERS ---
async function initAdminConsole() {
  setupShellNavigation();
  updateImpersonationBanner();

  document.getElementById('btn-exit-impersonation')?.addEventListener('click', () => {
    sessionStorage.removeItem('rimostage_impersonating');
    updateImpersonationBanner();
    showToast('Exited View-As mode.', 'info');
  });

  document.getElementById('btn-close-user-detail')?.addEventListener('click', () => {
    const m = document.getElementById('modal-user-detail');
    m.style.display = 'none';
    m.classList.remove('active');
  });

  document.querySelectorAll('#overview-range-pills .filter-pill').forEach(p => {
    p.addEventListener('click', () => {
      document.querySelectorAll('#overview-range-pills .filter-pill').forEach(x => x.classList.remove('active'));
      p.classList.add('active');
      currentOverviewRange = p.dataset.range;
      loadOverview();
    });
  });

  ['users-search-input', 'users-status-filter', 'users-role-filter', 'users-sort-select'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', () => { usersPage = 1; loadUsers(); });
    document.getElementById(id)?.addEventListener('change', () => { usersPage = 1; loadUsers(); });
  });
  document.getElementById('btn-users-prev')?.addEventListener('click', () => { if (usersPage > 1) { usersPage--; loadUsers(); } });
  document.getElementById('btn-users-next')?.addEventListener('click', () => { usersPage++; loadUsers(); });

  document.querySelectorAll('#data-entity-tabs .filter-pill').forEach(p => {
    p.addEventListener('click', () => {
      document.querySelectorAll('#data-entity-tabs .filter-pill').forEach(x => x.classList.remove('active'));
      p.classList.add('active');
      currentDataEntity = p.dataset.entity;
      loadCoreData();
    });
  });
  ['data-search-input', 'data-status-filter'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', loadCoreData);
    document.getElementById(id)?.addEventListener('change', loadCoreData);
  });
  document.getElementById('btn-data-export-csv')?.addEventListener('click', () => {
    downloadCsv(`rimostage-${currentDataEntity}.csv`, currentDataRows);
  });

  document.getElementById('btn-bulk-archive')?.addEventListener('click', async () => {
    const ids = Array.from(selectedDataIds);
    const ok = await confirmDestructive({
      title: 'Bulk Archive Records',
      description: `You are about to archive/disable ${ids.length} ${currentDataEntity} record(s).`,
      requireTyped: true
    });
    if (!ok) return;
    await adminFetch(`/api/admin/data/${encodeURIComponent(currentDataEntity)}/bulk`, {
      method: 'POST',
      body: JSON.stringify({ ids, action: 'archive' })
    });
    showToast(`Archived ${ids.length} record(s).`, 'success');
    loadCoreData();
  });

  document.getElementById('btn-bulk-restore')?.addEventListener('click', async () => {
    const ids = Array.from(selectedDataIds);
    await adminFetch(`/api/admin/data/${encodeURIComponent(currentDataEntity)}/bulk`, {
      method: 'POST',
      body: JSON.stringify({ ids, action: 'restore' })
    });
    showToast(`Restored ${ids.length} record(s).`, 'success');
    loadCoreData();
  });

  document.getElementById('btn-bulk-export')?.addEventListener('click', () => {
    const selected = currentDataRows.filter(r => selectedDataIds.has(r.id));
    downloadCsv(`rimostage-selected-${currentDataEntity}.csv`, selected);
  });

  document.querySelectorAll('#moderation-status-pills .filter-pill').forEach(p => {
    p.addEventListener('click', () => {
      document.querySelectorAll('#moderation-status-pills .filter-pill').forEach(x => x.classList.remove('active'));
      p.classList.add('active');
      currentModerationStatus = p.dataset.modStatus;
      loadModeration();
    });
  });

  document.getElementById('audit-search-input')?.addEventListener('input', loadAuditLogs);

  document.getElementById('form-admin-settings')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ok = await confirmDestructive({
      title: 'Save System Settings',
      description: 'Apply updated feature flags, platform fees, and operational limits across Rimostage?',
      requireTyped: false
    });
    if (!ok) return;

    const flags = {};
    document.querySelectorAll('.flag-toggle-cb').forEach(cb => { flags[cb.dataset.flag] = cb.checked; });

    await adminFetch('/api/admin/settings', {
      method: 'POST',
      body: JSON.stringify({
        platform_fee_percent: parseFloat(document.getElementById('set-fee-pct').value),
        max_upload_mb: parseInt(document.getElementById('set-max-upload').value, 10),
        default_max_attendees: parseInt(document.getElementById('set-max-attendees').value, 10),
        maintenance_mode: document.getElementById('set-maint-mode').checked,
        maintenance_banner: document.getElementById('set-maint-banner').value.trim(),
        feature_flags: flags
      })
    });
    settingsDirty = false;
    document.getElementById('settings-unsaved-badge').style.display = 'none';
    showToast('System settings saved.', 'success');
  });

  document.getElementById('form-admin-key-unlock')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    setAdminKey(document.getElementById('admin-gate-key-input').value);
    await verifyAndBoot();
  });

  await verifyAndBoot();
}

async function verifyAndBoot() {
  const gate = document.getElementById('admin-auth-gate');
  try {
    const me = await adminFetch('/api/admin/me');
    adminActor = me.admin;
    gate.style.display = 'none';
    document.getElementById('admin-actor-email').textContent = adminActor.email || 'Admin';
    document.getElementById('admin-actor-role').textContent = adminActor.role || 'admin';
    const envBadge = document.getElementById('admin-env-badge');
    if (envBadge) {
      envBadge.textContent = me.environment || 'Staging';
      envBadge.classList.toggle('staging', (me.environment || 'Staging') !== 'Production');
    }

    // Hide Settings nav for non-full admins (moderators)
    if (adminActor.role !== 'admin') {
      document.querySelector('[data-admin-view="settings"]')?.style.setProperty('display', 'none');
    }

    loadOverview();
  } catch (err) {
    gate.style.display = 'flex';
    const msg = document.getElementById('admin-gate-msg');
    if (msg) msg.textContent = err.message || 'Admin authorization required.';
  }
}

initAdminConsole();
