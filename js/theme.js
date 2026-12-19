/**
 * Rimostage Shared Theme (Light / Dark / System) & Session Helper
 * Persists user preference in localStorage under 'rimostage_theme'.
 */
const STORAGE_KEY = 'rimostage_theme';

export function getStoredTheme() {
  try {
    return localStorage.getItem(STORAGE_KEY) || 'dark';
  } catch {
    return 'dark';
  }
}

export function resolveTheme(pref) {
  if (pref === 'system') {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }
  return pref === 'dark' ? 'dark' : 'light';
}

export function applyTheme(pref) {
  const mode = resolveTheme(pref || getStoredTheme());
  document.documentElement.setAttribute('data-theme', mode);
  document.body?.setAttribute('data-theme', mode);
  try {
    localStorage.setItem(STORAGE_KEY, pref || mode);
  } catch {}
  updateThemeButtons(mode, pref || mode);
  return mode;
}

export function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  return applyTheme(current === 'dark' ? 'light' : 'dark');
}

function updateThemeButtons(resolved, pref) {
  const sunSvg = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>';
  const moonSvg = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';

  document.querySelectorAll('.js-theme-toggle').forEach(btn => {
    btn.innerHTML = resolved === 'dark' ? sunSvg : moonSvg;
    btn.title = resolved === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    btn.setAttribute('aria-label', btn.title);
  });

  document.querySelectorAll('[data-theme-choice]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.themeChoice === pref);
  });
}

export function upgradeBrandLogos() {
  document.querySelectorAll('a.brand img[src*="logo.png"], a.dashboard-brand img.brand-logo-full[src*="logo.png"], .auth-left-top a img[src*="logo.png"]').forEach(img => {
    const parent = img.parentElement;
    if (!parent || parent.dataset.logoUpgraded || img.closest('.rimo-logo-dual')) return;
    parent.dataset.logoUpgraded = '1';

    const wrap = document.createElement('span');
    wrap.className = img.classList.contains('brand-logo-full') ? 'rimo-logo-dual brand-logo-full' : 'rimo-logo-dual';

    const darkOverlay = document.createElement('img');
    darkOverlay.src = img.getAttribute('src');
    darkOverlay.alt = '';
    darkOverlay.setAttribute('aria-hidden', 'true');
    darkOverlay.className = 'rimo-logo-text-dark';

    img.classList.remove('brand-logo-full');
    img.classList.add('rimo-logo-base');
    img.parentNode.insertBefore(wrap, img);
    wrap.appendChild(img);
    wrap.appendChild(darkOverlay);
  });
}

function initNotificationPopup() {
  const panel = document.getElementById('notification-panel');
  const bellBtn = document.getElementById('topbar-notif-btn');
  const badge = document.getElementById('notif-unread-badge');
  const list = document.getElementById('notif-list');
  if (!panel || !bellBtn) return;

  const sampleNotifs = [
    { id: 1, title: 'New enrollment in Product Design Systems', time: '12 mins ago', unread: true },
    { id: 2, title: 'Paystack T+1 settlement ₦45,000 succeeded', time: '2 hours ago', unread: true },
    { id: 3, title: 'Live stage reminder: Open Career Q&A tomorrow', time: 'Yesterday', unread: false }
  ];

  function renderNotifs() {
    const unreadCount = sampleNotifs.filter(n => n.unread).length;
    if (badge) {
      badge.textContent = String(unreadCount);
      badge.style.display = unreadCount > 0 ? 'inline-flex' : 'none';
    }
    if (list) {
      list.innerHTML = sampleNotifs.map(n => `
        <div class="notif-item-row ${n.unread ? 'is-unread' : ''}" data-notif-id="${n.id}" style="padding:0.85rem 1.25rem;border-bottom:1px solid var(--rs-border);cursor:pointer;display:flex;gap:0.65rem;align-items:flex-start;">
          <span style="width:8px;height:8px;border-radius:50%;margin-top:6px;flex-shrink:0;background:${n.unread ? 'var(--rs-accent)' : 'transparent'};"></span>
          <div style="flex:1;min-width:0;">
            <div style="font-size:0.84rem;font-weight:${n.unread ? '700' : '600'};color:var(--rs-text);line-height:1.35;">${n.title}</div>
            <div style="font-size:0.74rem;color:var(--rs-text-muted);margin-top:0.2rem;">${n.time}</div>
          </div>
        </div>
      `).join('');
      list.querySelectorAll('.notif-item-row').forEach(row => {
        row.addEventListener('click', () => {
          const item = sampleNotifs.find(x => String(x.id) === row.dataset.notifId);
          if (item) item.unread = false;
          renderNotifs();
        });
      });
    }
  }

  renderNotifs();

  window.toggleNotificationPanel = function(e) {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    const acctMenu = document.getElementById('topbar-account-menu');
    if (acctMenu) acctMenu.classList.remove('open');
    const isOpen = panel.style.display === 'block';
    panel.style.display = isOpen ? 'none' : 'block';
  };

  window.markAllNotifsRead = function() {
    sampleNotifs.forEach(n => { n.unread = false; });
    renderNotifs();
  };

  if (!window.__rimoNotifOutsideBound) {
    window.__rimoNotifOutsideBound = true;
    document.addEventListener('click', (e) => {
      const p = document.getElementById('notification-panel');
      const b = document.getElementById('topbar-notif-btn');
      if (p && p.style.display === 'block' && !p.contains(e.target) && !b?.contains(e.target)) {
        p.style.display = 'none';
      }
    });
  }
}

export function initThemeAndMenus() {
  applyTheme(getStoredTheme());
  upgradeBrandLogos();
  initNotificationPopup();

  document.querySelectorAll('.js-theme-toggle').forEach(btn => {
    if (btn.dataset.themeBound) return;
    btn.dataset.themeBound = '1';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleTheme();
    });
  });

  document.querySelectorAll('[data-theme-choice]').forEach(btn => {
    if (btn.dataset.themeBound) return;
    btn.dataset.themeBound = '1';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      applyTheme(btn.dataset.themeChoice);
    });
  });

  // Topbar account dropdown toggle
  const acctBtn = document.getElementById('topbar-account-btn');
  const acctMenu = document.getElementById('topbar-account-menu');
  if (acctBtn && acctMenu && !acctBtn.dataset.bound) {
    acctBtn.dataset.bound = '1';
    acctBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const notifPanel = document.getElementById('notification-panel');
      if (notifPanel) notifPanel.style.display = 'none';
      acctMenu.classList.toggle('open');
    });
  }

  // Close menus on outside click (query dynamically so hydrated menus always close)
  if (!window.__rimoMenusBound) {
    window.__rimoMenusBound = true;
    document.addEventListener('click', (e) => {
      const menu = document.getElementById('topbar-account-menu');
      const btn = document.getElementById('topbar-account-btn');
      if (menu && !menu.contains(e.target) && !btn?.contains(e.target)) {
        menu.classList.remove('open');
      }
    });
    document.addEventListener('keydown', (e) => {
      const menu = document.getElementById('topbar-account-menu');
      if (e.key === 'Escape' && menu) menu.classList.remove('open');
    });
  }

  // Sidebar expandable dropdown sub-menus
  document.querySelectorAll('.sidebar-dropdown-trigger').forEach(trigger => {
    if (trigger.dataset.ddBound) return;
    trigger.dataset.ddBound = '1';
    trigger.addEventListener('click', () => {
      const group = trigger.closest('.sidebar-dropdown-group');
      if (group) group.classList.toggle('open');
    });
  });

  // Settings tab switcher
  document.querySelectorAll('[data-settings-tab]').forEach(tab => {
    if (tab.dataset.tabBound) return;
    tab.dataset.tabBound = '1';
    tab.addEventListener('click', () => {
      const target = tab.dataset.settingsTab;
      document.querySelectorAll('[data-settings-tab]').forEach(t => t.classList.toggle('active', t.dataset.settingsTab === target));
      document.querySelectorAll('.settings-pane').forEach(p => p.classList.toggle('active', p.id === `settings-pane-${target}`));
    });
  });
}

// Track active preview session so navigating between dashboards & marketplace stays signed in
export function setPreviewSession(user) {
  try {
    localStorage.setItem('rimostage_preview_user', JSON.stringify(user));
  } catch {}
}

export function getPreviewSession() {
  try {
    const raw = localStorage.getItem('rimostage_preview_user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearPreviewSession() {
  try {
    localStorage.removeItem('rimostage_preview_user');
  } catch {}
}

function escapeHtml(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Hydrates a public topbar action container (#mp-nav-actions, #nav-user, etc.)
 * with theme toggle + persistent signed-in user dropdown (Preview Mode or Supabase).
 */
export async function hydratePublicNavbar(containerEl, { previewMode = true, supabase = null } = {}) {
  if (!containerEl) return;
  let activeUser = null;

  if (previewMode) {
    activeUser = getPreviewSession();
  } else if (supabase) {
    try {
      const { data } = await supabase.auth.getUser();
      if (data?.user) {
        const meta = data.user.user_metadata || {};
        const name = meta.full_name || data.user.email?.split('@')[0] || 'Account';
        activeUser = {
          name,
          email: data.user.email || '',
          role: meta.role === 'host' ? 'host' : 'student',
          initials: name.split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase() || 'R'
        };
      }
    } catch {}
  }

  const hasSiblingToggle = !!document.querySelector('.navbar .js-theme-toggle') && !containerEl.querySelector('.js-theme-toggle');
  const toggleHtml = hasSiblingToggle
    ? ''
    : '<button type="button" class="topbar-icon-btn js-theme-toggle" title="Toggle Light/Dark Mode" aria-label="Toggle Light/Dark Mode"></button>';

  if (activeUser) {
    const dashHref = activeUser.role === 'host' ? 'host-dashboard.html' : 'student-dashboard.html';
    const dashLabel = activeUser.role === 'host' ? 'Host Studio' : 'My Learning Space';
    containerEl.innerHTML = `
      ${toggleHtml}
      <a href="${dashHref}" class="btn btn-secondary btn-sm hide-mobile-topbar" style="white-space:nowrap;">${dashLabel}</a>
      <div class="topbar-account-wrap">
        <button type="button" class="topbar-account-btn" id="topbar-account-btn" aria-haspopup="menu">
          <span class="topbar-account-avatar">${escapeHtml(activeUser.initials || 'R')}</span>
          <span>${escapeHtml(activeUser.name)}</span>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"></polyline></svg>
        </button>
        <div class="topbar-account-menu" id="topbar-account-menu" role="menu">
          <div class="acct-menu-header">
            <div class="acct-menu-title">${escapeHtml(activeUser.name)}</div>
            <div class="acct-menu-email">${escapeHtml(activeUser.email || '')}</div>
          </div>
          <a href="${dashHref}" class="acct-menu-item">Go to Dashboard</a>
          <a href="marketplace.html" class="acct-menu-item">Marketplace</a>
          <div class="acct-menu-divider"></div>
          <div style="font-size:0.72rem;font-weight:700;color:var(--rs-text-muted);padding:0.2rem 0.75rem;">Appearance</div>
          <div class="acct-theme-row">
            <button type="button" class="acct-theme-chip" data-theme-choice="light">Light</button>
            <button type="button" class="acct-theme-chip" data-theme-choice="dark">Dark</button>
            <button type="button" class="acct-theme-chip" data-theme-choice="system">System</button>
          </div>
          <div class="acct-menu-divider"></div>
          <button type="button" class="acct-menu-item acct-menu-logout" id="pub-logout-btn">Log out</button>
        </div>
      </div>
    `;
    document.getElementById('pub-logout-btn')?.addEventListener('click', async () => {
      clearPreviewSession();
      if (!previewMode && supabase) {
        try { await supabase.auth.signOut(); } catch {}
      }
      window.location.reload();
    });
  } else {
    containerEl.innerHTML = `
      ${toggleHtml}
      <a href="login.html" class="btn btn-secondary btn-sm">Sign In</a>
      <a href="login.html?tab=signup" class="btn btn-primary btn-sm">Get Started</a>
    `;
  }
  initThemeAndMenus();
}
