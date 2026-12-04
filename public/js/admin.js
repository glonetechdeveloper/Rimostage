/**
 * Admin Panel Controller (E7)
 */
import { getCurrentUser } from './supabase.js';

let currentUser = null;

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function adminHeaders() {
  const key = document.getElementById('admin-secret-input')?.value.trim() || sessionStorage.getItem('rimostage_admin_key') || '';
  if (key) sessionStorage.setItem('rimostage_admin_key', key);
  return {
    'Content-Type': 'application/json',
    'x-admin-key': key,
    'x-user-id': currentUser?.user?.id || ''
  };
}

async function loadAdminData() {
  const msgEl = document.getElementById('admin-status-msg');
  msgEl.style.display = 'none';
  try {
    const res = await fetch('/api/admin/overview', { headers: adminHeaders() });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Admin access denied');

    document.getElementById('adm-users-count').textContent = (data.users || []).length;
    document.getElementById('adm-events-count').textContent = (data.events || []).length;
    document.getElementById('adm-payments-count').textContent = (data.payments || []).length;
    document.getElementById('adm-reports-count').textContent = (data.reports || []).filter(r => r.status === 'open').length;

    const usersEl = document.getElementById('adm-users-list');
    usersEl.innerHTML = (data.users || []).map(u => `
      <div style="display:flex; justify-content:space-between; align-items:center; padding:0.5rem 0; border-bottom:1px solid var(--border-color); font-size:0.82rem;">
        <div><strong>${escapeHtml(u.full_name || u.email)}</strong> (${escapeHtml(u.role)})</div>
        <button type="button" class="btn ${u.is_suspended ? 'btn-secondary' : 'btn-danger'} btn-sm btn-suspend-host" data-id="${escapeHtml(u.id)}" data-suspended="${!u.is_suspended}" style="font-size:0.7rem; padding:0.15rem 0.5rem;">
          ${u.is_suspended ? 'Unsuspend' : 'Suspend'}
        </button>
      </div>
    `).join('') || '<div style="color:var(--text-muted); font-size:0.82rem;">No users found.</div>';

    const reportsEl = document.getElementById('adm-reports-list');
    reportsEl.innerHTML = (data.reports || []).map(r => `
      <div style="display:flex; justify-content:space-between; align-items:center; padding:0.5rem 0; border-bottom:1px solid var(--border-color); font-size:0.82rem;">
        <div><strong>${escapeHtml(r.target_type)}</strong>: ${escapeHtml(r.reason)}<br><span style="color:var(--text-muted);">${escapeHtml(r.status)}</span></div>
        ${r.status === 'open' ? `<button type="button" class="btn btn-primary btn-sm btn-resolve-report" data-id="${escapeHtml(r.id)}" style="font-size:0.7rem; padding:0.15rem 0.5rem;">Resolve</button>` : ''}
      </div>
    `).join('') || '<div style="color:var(--text-muted); font-size:0.82rem;">No reports.</div>';

    const linksEl = document.getElementById('adm-links-list');
    linksEl.innerHTML = (data.shareLinks || []).map(l => `
      <div style="display:flex; justify-content:space-between; align-items:center; padding:0.5rem 0; border-bottom:1px solid var(--border-color); font-size:0.82rem;">
        <div><strong>/${l.target_type === 'event' ? 'e' : 's'}/${escapeHtml(l.slug)}</strong> (${escapeHtml(l.target_type)})</div>
        ${l.active ? `<button type="button" class="btn btn-danger btn-sm btn-disable-link" data-slug="${escapeHtml(l.slug)}" style="font-size:0.7rem; padding:0.15rem 0.5rem;">Disable</button>` : '<span style="color:#dc2626; font-size:0.72rem; font-weight:800;">Disabled</span>'}
      </div>
    `).join('') || '<div style="color:var(--text-muted); font-size:0.82rem;">No share links.</div>';

    const payEl = document.getElementById('adm-payments-list');
    payEl.innerHTML = (data.payments || []).map(p => `
      <div style="display:flex; justify-content:space-between; padding:0.5rem 0; border-bottom:1px solid var(--border-color); font-size:0.82rem;">
        <div><strong>${escapeHtml(p.reference)}</strong><br><span style="color:var(--text-muted);">${escapeHtml(p.customer_email || '')} • ${escapeHtml(p.status)}</span></div>
        <strong>₦${((p.amount_kobo || 0) / 100).toLocaleString()}</strong>
      </div>
    `).join('') || '<div style="color:var(--text-muted); font-size:0.82rem;">No payments.</div>';

    usersEl.querySelectorAll('.btn-suspend-host').forEach(b => b.addEventListener('click', async () => {
      await fetch(`/api/admin/hosts/${encodeURIComponent(b.dataset.id)}/suspend`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({ suspended: b.dataset.suspended === 'true' })
      });
      loadAdminData();
    }));

    reportsEl.querySelectorAll('.btn-resolve-report').forEach(b => b.addEventListener('click', async () => {
      await fetch(`/api/admin/reports/${encodeURIComponent(b.dataset.id)}/resolve`, { method: 'POST', headers: adminHeaders() });
      loadAdminData();
    }));

    linksEl.querySelectorAll('.btn-disable-link').forEach(b => b.addEventListener('click', async () => {
      await fetch(`/api/admin/links/${encodeURIComponent(b.dataset.slug)}/disable`, { method: 'POST', headers: adminHeaders() });
      loadAdminData();
    }));
  } catch (err) {
    msgEl.style.display = 'block';
    msgEl.style.color = '#dc2626';
    msgEl.textContent = err.message;
  }
}

async function initAdmin() {
  currentUser = await getCurrentUser().catch(() => null);
  document.getElementById('btn-load-admin')?.addEventListener('click', loadAdminData);
  loadAdminData();
}

initAdmin();
