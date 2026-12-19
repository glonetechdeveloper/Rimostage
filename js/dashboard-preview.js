import { SAMPLE_MARKETPLACE_ITEMS, SAMPLE_PAYMENTS } from './preview-data.js?v=20261219i';
import { setPreviewSession, clearPreviewSession } from './theme.js?v=20261219i';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtNgn(kobo) {
  const n = Math.round((parseInt(kobo, 10) || 0) / 100);
  return n <= 0 ? 'FREE' : `₦${n.toLocaleString('en-NG')}`;
}

export function itemHref(it) {
  if (it.type === 'course') return `course.html?id=${encodeURIComponent(it.id)}`;
  if (it.type === 'cohort') return `cohort.html?id=${encodeURIComponent(it.id)}`;
  return `meet.html?id=${encodeURIComponent(it.id)}`;
}

export function initDashboardPreview({ role = 'host', user }) {
  setPreviewSession(user);

  const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setTxt('sidebar-user-name', user.name);
  setTxt('sidebar-user-avatar', user.initials);
  setTxt('sidebar-user-role', role === 'host' ? 'HOST STUDIO' : 'LEARNER');
  setTxt('topbar-account-name', user.name);
  setTxt('topbar-account-avatar', user.initials);
  setTxt('acct-menu-name', user.name);
  setTxt('acct-menu-email', user.email);

  // Embedded Marketplace view inside dashboard (keeps sidebar intact)
  const mpGrid = document.getElementById('dash-mp-grid');
  const mpSearch = document.getElementById('dash-mp-search');
  let mpFilter = 'all';

  function renderDashboardMarketplace() {
    if (!mpGrid) return;
    const q = (mpSearch?.value || '').trim().toLowerCase();
    const items = SAMPLE_MARKETPLACE_ITEMS.filter(it => {
      if (mpFilter === 'courses' && it.type !== 'course') return false;
      if (mpFilter === 'meets' && it.type !== 'meet') return false;
      if (mpFilter === 'cohorts' && it.type !== 'cohort') return false;
      if (mpFilter === 'free' && (it.price_kobo || 0) > 0) return false;
      if (q && !`${it.title} ${it.description} ${it.instructor}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (items.length === 0) {
      mpGrid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:2.5rem;border:1px dashed var(--rs-border);border-radius:14px;color:var(--rs-text-muted);">No matching listings found.</div>`;
      return;
    }

    mpGrid.innerHTML = items.map(it => `
      <a href="${itemHref(it)}" style="text-decoration:none;color:inherit;background:var(--rs-surface);border:1px solid var(--rs-border);border-radius:14px;overflow:hidden;display:flex;flex-direction:column;transition:transform 0.15s ease,border-color 0.15s ease;">
        <div style="aspect-ratio:16/10;background:var(--rs-surface-alt);overflow:hidden;position:relative;">
          <img src="${esc(it.image)}" alt="${esc(it.title)}" style="width:100%;height:100%;object-fit:cover;display:block;">
          <span style="position:absolute;top:0.65rem;left:0.65rem;background:rgba(15,23,42,0.8);color:#fff;font-size:0.66rem;font-weight:800;padding:0.2rem 0.55rem;border-radius:999px;text-transform:uppercase;">${esc(it.badgeLabel || it.type)}</span>
        </div>
        <div style="padding:0.95rem 1rem;display:flex;flex-direction:column;gap:0.4rem;flex:1;">
          <div style="display:flex;align-items:center;gap:0.45rem;font-size:0.76rem;color:var(--rs-text-muted);font-weight:600;">
            <span style="width:20px;height:20px;border-radius:50%;background:${it.avatarColor || '#0f2b5c'};color:#fff;font-size:0.6rem;font-weight:800;display:inline-flex;align-items:center;justify-content:center;">${esc(it.initials)}</span>
            <span>by ${esc(it.instructor)}</span>
          </div>
          <strong style="font-size:0.95rem;color:var(--rs-text);line-height:1.3;">${esc(it.title)}</strong>
          <div style="font-size:0.76rem;color:var(--rs-text-muted);font-weight:700;"><span style="color:#f59e0b;">&#9733;</span> ${(it.rating || 4.9).toFixed(1)} (${it.reviewCount || 24})</div>
          <div style="margin-top:auto;padding-top:0.65rem;border-top:1px solid var(--rs-border);display:flex;justify-content:space-between;align-items:center;">
            <strong style="color:${it.price_kobo > 0 ? 'var(--rs-accent)' : '#059669'};">${fmtNgn(it.price_kobo)}</strong>
            <span style="font-size:0.78rem;font-weight:700;color:var(--rs-accent);">Open &rarr;</span>
          </div>
        </div>
      </a>
    `).join('');
  }

  document.querySelectorAll('#dash-mp-filters .mp-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#dash-mp-filters .mp-filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      mpFilter = btn.dataset.filter || 'all';
      renderDashboardMarketplace();
    });
  });
  mpSearch?.addEventListener('input', renderDashboardMarketplace);
  renderDashboardMarketplace();

  // Topbar live search dropdown
  const topSearch = document.getElementById('topbar-search-input');
  const topDrop = document.getElementById('topbar-search-dropdown');
  if (topSearch && topDrop) {
    topSearch.addEventListener('input', () => {
      const q = topSearch.value.trim().toLowerCase();
      if (!q) {
        topDrop.style.display = 'none';
        topDrop.innerHTML = '';
        return;
      }
      const matches = SAMPLE_MARKETPLACE_ITEMS.filter(it => `${it.title} ${it.instructor} ${it.type}`.toLowerCase().includes(q));
      topDrop.style.display = 'block';
      topDrop.innerHTML = matches.length
        ? matches.map(it => `
            <a href="${itemHref(it)}" style="display:flex;justify-content:space-between;align-items:center;padding:0.65rem 0.9rem;text-decoration:none;color:var(--rs-text);border-bottom:1px solid var(--rs-border);font-size:0.85rem;">
              <span><strong>${esc(it.title)}</strong><br><small style="color:var(--rs-text-muted);">${esc(it.instructor)} • ${esc(it.type)}</small></span>
              <span style="font-weight:700;color:var(--rs-accent);">${fmtNgn(it.price_kobo)}</span>
            </a>
          `).join('')
        : `<div style="padding:0.8rem 1rem;font-size:0.84rem;color:var(--rs-text-muted);">No matching sessions or courses.</div>`;
    });
    document.addEventListener('click', (e) => {
      if (!topSearch.contains(e.target) && !topDrop.contains(e.target)) topDrop.style.display = 'none';
    });
  }

  // Billing search, filter & CSV export
  const billingList = document.getElementById('billing-history-list');
  const billingSearch = document.getElementById('billing-search-input');
  const billingFilter = document.getElementById('billing-filter-type');
  const basePayments = role === 'host' ? SAMPLE_PAYMENTS : SAMPLE_PAYMENTS.slice(0, 3);

  function renderBilling() {
    if (!billingList) return;
    const q = (billingSearch?.value || '').trim().toLowerCase();
    const f = billingFilter?.value || 'all';
    const rows = basePayments.filter(p => {
      if (f === 'status:success' && p.status !== 'SUCCEEDED') return false;
      if (f === 'status:failed' && p.status !== 'FAILED') return false;
      if (f === 'status:pending' && p.status !== 'PENDING') return false;
      if (f === 'ticket' && !p.type.toLowerCase().includes('ticket')) return false;
      if (q && !`${p.ref} ${p.desc} ${p.type} ${p.amount}`.toLowerCase().includes(q)) return false;
      return true;
    });
    billingList.innerHTML = rows.length
      ? rows.map(p => {
          const ok = p.status === 'SUCCEEDED';
          const bad = p.status === 'FAILED';
          const badgeStyle = ok ? 'background:rgba(5,150,105,0.12);color:#059669;' : bad ? 'background:rgba(220,38,38,0.12);color:#dc2626;' : 'background:rgba(217,119,6,0.14);color:#d97706;';
          return `
            <tr>
              <td>${esc(p.date)}</td>
              <td><code style="font-size:0.8rem;background:var(--rs-surface-alt);color:var(--rs-text);padding:0.2rem 0.45rem;border-radius:6px;border:1px solid var(--rs-border);">${esc(p.ref)}</code></td>
              <td>${esc(p.type)}</td>
              <td>${esc(p.desc)}</td>
              <td><strong>${esc(p.amount)}</strong></td>
              <td><span class="badge-role" style="${badgeStyle}">${esc(p.status)}</span></td>
            </tr>
          `;
        }).join('')
      : `<tr><td colspan="6" style="text-align:center;padding:1.5rem;color:var(--rs-text-muted);">No matching transactions.</td></tr>`;
  }
  billingSearch?.addEventListener('input', renderBilling);
  billingFilter?.addEventListener('change', renderBilling);
  renderBilling();

  document.getElementById('btn-export-billing-csv')?.addEventListener('click', () => {
    const csv = ['Date,Reference,Type,Description,Amount,Status', ...basePayments.map(p => `"${p.date}","${p.ref}","${p.type}","${p.desc}","${p.amount}","${p.status}"`)].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rimostage-payments.csv';
    a.click();
    URL.revokeObjectURL(url);
  });

  // Settings forms: Profile, Security, Bank Payout, Coupons, Close Account
  const showAlert = (id, msg) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = msg;
    el.style.display = 'block';
    setTimeout(() => { el.style.display = 'none'; }, 3500);
  };

  document.getElementById('profile-settings-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const newName = document.getElementById('settings-fullname')?.value?.trim() || user.name;
    const initials = newName.split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase() || user.initials;
    user.name = newName;
    user.initials = initials;
    setPreviewSession(user);
    setTxt('sidebar-user-name', newName);
    setTxt('sidebar-user-avatar', initials);
    setTxt('topbar-account-name', newName);
    setTxt('topbar-account-avatar', initials);
    setTxt('acct-menu-name', newName);
    setTxt('settings-avatar-preview', initials);
    showAlert('settings-alert', 'Profile changes saved.');
  });

  document.getElementById('change-password-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const p1 = document.getElementById('settings-new-password')?.value || '';
    const p2 = document.getElementById('settings-confirm-password')?.value || '';
    const errEl = document.getElementById('settings-pwd-match-error');
    if (p1 !== p2) {
      if (errEl) errEl.style.display = 'block';
      return;
    }
    if (errEl) errEl.style.display = 'none';
    showAlert('settings-password-alert', 'Password updated successfully.');
    e.target.reset();
  });

  // Host Payout Bank verification & save
  const bankSelect = document.getElementById('payout-bank-select');
  if (bankSelect && bankSelect.options.length <= 1) {
    ['Access Bank', 'GTBank', 'Zenith Bank', 'UBA', 'First Bank', 'Kuda Microfinance Bank', 'OPay', 'Moniepoint'].forEach(b => {
      const opt = document.createElement('option');
      opt.value = b.toLowerCase().replace(/\s+/g, '_');
      opt.textContent = b;
      bankSelect.appendChild(opt);
    });
  }

  document.getElementById('btn-verify-bank')?.addEventListener('click', () => {
    const nuban = document.getElementById('payout-account-number')?.value?.trim() || '';
    const wrap = document.getElementById('payout-account-name-container');
    const disp = document.getElementById('payout-account-name-display');
    const saveBtn = document.getElementById('btn-save-payout');
    if (nuban.length < 10) {
      showAlert('payout-alert', 'Enter a 10-digit NUBAN account number first.');
      return;
    }
    if (wrap && disp) {
      wrap.style.display = 'block';
      disp.textContent = user.name.toUpperCase();
    }
    if (saveBtn) saveBtn.disabled = false;
  });

  document.getElementById('host-payout-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    showAlert('payout-alert', 'Payout bank connected for direct Paystack T+1 settlements.');
  });

  // Promo codes copy & create
  document.getElementById('create-promo-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = (document.getElementById('promo-code-input')?.value || 'RIMO20').trim().toUpperCase();
    const disc = document.getElementById('promo-discount-input')?.value || '20';
    const max = document.getElementById('promo-max-uses-input')?.value || '25';
    const tbody = document.getElementById('promo-codes-list');
    if (tbody) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><code style="font-weight:800;">${esc(code)}</code></td>
        <td>${esc(disc)}% OFF</td>
        <td>0 / ${esc(max)}</td>
        <td><span class="badge-role" style="background:rgba(5,150,105,0.12);color:#059669;">ACTIVE</span></td>
        <td><button type="button" class="btn btn-secondary btn-sm js-copy-code" data-code="${esc(code)}">Copy</button></td>
      `;
      tbody.prepend(tr);
    }
    e.target.reset();
  });

  document.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('.js-copy-code');
    if (copyBtn) {
      try { navigator.clipboard.writeText(copyBtn.dataset.code || ''); } catch {}
      copyBtn.textContent = 'Copied!';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1600);
    }
  });

  // Private meet join
  document.getElementById('private-meet-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    window.location.href = 'room.html';
  });

  // Modal forms in preview mode
  ['schedule-meet-form', 'create-course-form', 'create-cohort-form'].forEach(formId => {
    document.getElementById(formId)?.addEventListener('submit', (e) => {
      e.preventDefault();
      e.target.closest('.modal, .modal-overlay')?.classList.remove('active');
      window.location.href = formId === 'create-course-form' ? 'course.html' : formId === 'create-cohort-form' ? 'cohort.html' : 'meet.html';
    });
  });

  // Close Account button feedback
  document.querySelectorAll('.settings-danger-card button').forEach(btn => {
    btn.addEventListener('click', () => {
      showAlert('settings-alert', 'Preview Mode: Account deactivation is disabled while previewing.');
    });
  });

  // Logout
  const handleLogout = () => {
    clearPreviewSession();
    window.location.href = 'index.html';
  };
  document.getElementById('sidebar-logout-btn')?.addEventListener('click', handleLogout);
  document.getElementById('topbar-logout-btn')?.addEventListener('click', handleLogout);
}
