export function initRoomPreview() {
  const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setTxt('room-title', 'Open Career Q&A for Junior Developers — Live Stage');
  setTxt('room-host-name', 'Fatima Bello');
  setTxt('room-participants-count', '48 watching');

  // Seed chat
  const chatFeed = document.getElementById('chat-messages');
  if (chatFeed) {
    chatFeed.innerHTML = `
      <div style="padding:0.45rem 0.65rem;border-radius:8px;background:rgba(255,255,255,0.04);font-size:0.84rem;">
        <strong style="color:#60a5fa;">Fatima Bello (Host):</strong> Welcome everyone! Drop your GitHub or portfolio link in chat for live feedback.
      </div>
      <div style="padding:0.45rem 0.65rem;border-radius:8px;background:rgba(255,255,255,0.04);font-size:0.84rem;">
        <strong style="color:#34d399;">Chidi Okeke:</strong> Audio-only mode on 3G is super crisp today!
      </div>
      <div style="padding:0.45rem 0.65rem;border-radius:8px;background:rgba(255,255,255,0.04);font-size:0.84rem;">
        <strong style="color:#f472b6;">Zainab M.:</strong> Should I lead with backend projects or full-stack demos on my CV?
      </div>
    `;
  }

  document.getElementById('chat-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const chatInput = document.getElementById('chat-input');
    const msg = chatInput?.value?.trim();
    if (!msg || !chatFeed) return;
    const row = document.createElement('div');
    row.style.cssText = 'padding:0.45rem 0.65rem;border-radius:8px;background:rgba(37,99,235,0.14);font-size:0.84rem;';
    row.innerHTML = '<strong style="color:#93c5fd;">You:</strong> ';
    row.appendChild(document.createTextNode(msg));
    chatFeed.appendChild(row);
    chatFeed.scrollTop = chatFeed.scrollHeight;
    chatInput.value = '';
  });

  // View toggle (Speaker / Grid)
  const btnSpeaker = document.getElementById('btn-view-speaker');
  const btnGrid = document.getElementById('btn-view-grid');
  [btnSpeaker, btnGrid].forEach(btn => {
    btn?.addEventListener('click', () => {
      btnSpeaker?.classList.toggle('active', btn === btnSpeaker);
      btnGrid?.classList.toggle('active', btn === btnGrid);
    });
  });

  // Fullscreen
  document.getElementById('btn-fullscreen')?.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  // Dismiss consent banner
  document.getElementById('btn-dismiss-consent')?.addEventListener('click', (e) => {
    const banner = e.target.closest('.consent-banner, #consent-banner, div');
    if (banner) banner.style.display = 'none';
  });

  // Mic / Cam / Screen / Raise Hand toggles
  ['btn-toggle-mic', 'btn-toggle-cam', 'btn-toggle-screen', 'btn-raise-hand'].forEach(id => {
    const btn = document.getElementById(id);
    btn?.addEventListener('click', () => {
      btn.classList.toggle('is-active');
      btn.classList.toggle('is-muted');
    });
  });

  // Drawer tabs (People / Chat / Notes / Effects)
  const drawer = document.querySelector('.yt-drawer, #room-drawer');
  function openDrawerTab(tabId) {
    if (drawer) drawer.style.display = 'flex';
    document.querySelectorAll('.tab-content').forEach(tc => tc.classList.toggle('active', tc.id === tabId));
    document.querySelectorAll('.ctrl-icon-btn').forEach(b => b.classList.remove('is-active'));
  }
  document.getElementById('btn-drawer-people')?.addEventListener('click', (e) => { openDrawerTab('tab-people'); e.currentTarget.classList.add('is-active'); });
  document.getElementById('btn-drawer-chat')?.addEventListener('click', (e) => { openDrawerTab('tab-chat'); e.currentTarget.classList.add('is-active'); });
  document.getElementById('btn-drawer-notes')?.addEventListener('click', (e) => { openDrawerTab('tab-notes'); e.currentTarget.classList.add('is-active'); });
  document.getElementById('btn-drawer-overlays')?.addEventListener('click', (e) => { openDrawerTab('tab-overlays'); e.currentTarget.classList.add('is-active'); });
  document.getElementById('btn-close-drawer')?.addEventListener('click', () => {
    if (drawer) drawer.style.display = 'none';
  });

  // Layout menu & buttons
  const layoutMenu = document.getElementById('layout-popover, #layout-dropdown')?.parentElement;
  document.getElementById('btn-layout-menu')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = e.currentTarget.nextElementSibling;
    if (pop) pop.style.display = pop.style.display === 'block' ? 'none' : 'block';
  });
  document.querySelectorAll('.btn-layout').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.btn-layout').forEach(b => {
        b.classList.toggle('btn-primary', b === btn);
        b.classList.toggle('btn-secondary', b !== btn);
      });
      const pop = btn.closest('div[style*="position: absolute"], .popover-menu');
      if (pop) pop.style.display = 'none';
    });
  });

  // Reactions menu & buttons
  document.getElementById('btn-reactions-menu')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = e.currentTarget.nextElementSibling;
    if (pop) pop.style.display = pop.style.display === 'block' ? 'none' : 'block';
  });
  document.querySelectorAll('.btn-reaction').forEach(btn => {
    btn.addEventListener('click', () => {
      if (chatFeed) {
        const row = document.createElement('div');
        row.style.cssText = 'padding:0.35rem 0.65rem;border-radius:8px;background:rgba(255,255,255,0.06);font-size:0.8rem;color:#fbbf24;';
        row.textContent = `You reacted: ${btn.dataset.emoji}`;
        chatFeed.appendChild(row);
        chatFeed.scrollTop = chatFeed.scrollHeight;
      }
      const pop = btn.closest('div[style*="position: absolute"], .popover-menu');
      if (pop) pop.style.display = 'none';
    });
  });

  // Copy room invite link
  document.getElementById('btn-copy-room-link')?.addEventListener('click', (e) => {
    try { navigator.clipboard.writeText(window.location.href); } catch {}
    const btn = e.currentTarget;
    const prev = btn.title;
    btn.title = 'Copied!';
    btn.classList.add('is-active');
    setTimeout(() => { btn.title = prev; btn.classList.remove('is-active'); }, 1500);
  });

  // Export notes .txt
  document.getElementById('btn-export-notes')?.addEventListener('click', () => {
    const notes = document.getElementById('room-notes-input')?.value || 'Rimostage Live Session Notes';
    const blob = new Blob([notes], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rimostage-session-notes.txt';
    a.click();
    URL.revokeObjectURL(url);
  });

  // Leave call -> return to marketplace or dashboard
  document.getElementById('btn-leave-room')?.addEventListener('click', () => {
    window.location.href = 'marketplace.html';
  });
}
