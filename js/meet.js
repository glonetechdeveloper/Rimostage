/**
 * Client Controller for Dedicated Scheduled Meet Page (meet.html)
 * Provides live countdown, banner customization, facilitator controls, passkey entry & room launcher.
 */

import { getSupabase, getCurrentUser, getApiBaseUrl } from './supabase.js';
import { initInactivityAutoLogout } from './inactivity.js';

let currentUser = null;
let currentSession = null;
let countdownInterval = null;
let isHost = false;

// Theme presets map
const THEME_GRADIENTS = {
  'theme-navy-mesh': 'linear-gradient(135deg, #071530 0%, #0f2b5c 55%, #163a75 100%)',
  'theme-emerald': 'linear-gradient(135deg, #022c22 0%, #065f46 55%, #047857 100%)',
  'theme-sunset': 'linear-gradient(135deg, #2e081d 0%, #831843 55%, #9d174d 100%)',
  'theme-cyber': 'linear-gradient(135deg, #0f0f2d 0%, #312e81 55%, #3730a3 100%)'
};

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function initMeetPage() {
  const params = new URLSearchParams(window.location.search);
  const meetId = params.get('id') || params.get('sessionId');
  const meetCode = params.get('code');

  currentUser = await getCurrentUser().catch(() => null);
  if (currentUser) {
    initInactivityAutoLogout();
  }

  // Update back to dashboard button
  const backBtn = document.getElementById('btn-back-dashboard');
  if (backBtn && currentUser) {
    const role = currentUser.profile?.role || 'student';
    backBtn.href = role === 'host' ? 'host-dashboard.html' : 'student-dashboard.html';
  }

  // Load meet details
  await loadMeetDetails(meetId, meetCode);

  // Setup share link copy
  const shareInput = document.getElementById('share-link-input');
  if (shareInput) {
    shareInput.value = window.location.href;
  }
  document.getElementById('btn-copy-share-link')?.addEventListener('click', () => {
    if (shareInput) {
      navigator.clipboard.writeText(shareInput.value).then(() => {
        const btn = document.getElementById('btn-copy-share-link');
        const orig = btn.textContent;
        btn.textContent = 'Copied!';
        btn.classList.add('btn-primary');
        setTimeout(() => {
          btn.textContent = orig;
          btn.classList.remove('btn-primary');
        }, 2000);
      });
    }
  });

  // Setup Edit Modal hooks
  setupEditModal();

  // Setup Passkey Unlock form
  setupPasskeyForm();
}

async function loadMeetDetails(id, code) {
  const titleEl = document.getElementById('meet-title');
  const descEl = document.getElementById('meet-desc');
  const heroHeader = document.getElementById('meet-hero-header');
  const apiBase = getApiBaseUrl();

  let session = null;

  // Try direct Supabase lookup
  try {
    const sb = await getSupabase();
    let query = sb.from('sessions').select('*');
    if (id) {
      query = query.eq('id', id);
    } else if (code) {
      query = query.eq('meet_code', code);
    }
    const { data, error } = await query.maybeSingle();
    if (!error && data) {
      session = data;
    }
  } catch (sbErr) {
    console.warn('Supabase session fetch fallback:', sbErr.message);
  }

  // Fallback to server search endpoint
  if (!session && (id || code)) {
    try {
      const q = encodeURIComponent(id || code);
      const res = await fetch(`${apiBase}/api/meets/search?q=${q}`);
      const data = await res.json();
      if (data && data.session) {
        session = data.session;
      }
    } catch (_) {}
  }

  // Fallback default if new/unfound
  if (!session) {
    session = {
      id: id || 'demo-meet-1',
      title: 'Scheduled Interactive Masterclass',
      description: 'Join the facilitator on stage for low-bandwidth live learning with synchronized dynamic whiteboard and chat.',
      scheduled_at: new Date(Date.now() + 3600000 * 2).toISOString(),
      creator_id: currentUser ? currentUser.user.id : null,
      meet_code: code || (id ? id.substring(0, 8).toUpperCase() : 'RIMO-LIVE'),
      is_private: false,
      banner_url: 'theme-navy-mesh'
    };
  }

  currentSession = session;

  // Check if current user is host/creator
  isHost = currentUser && (
    currentUser.user.id === session.creator_id ||
    currentUser.profile?.role === 'host'
  );

  // Render UI
  titleEl.textContent = session.title || 'Untitled Meet';
  if (descEl) descEl.textContent = session.description || 'Interactive live classroom stage on Rimostage.';
  document.title = `${session.title || 'Scheduled Meet'} — Rimostage`;

  // Apply Banner Theme or Image URL + Gallery Thumbnails
  applyBannerStyle(session.banner_url || 'theme-navy-mesh');
  const galleryWrap = document.getElementById('program-gallery-thumbs');
  if (galleryWrap) {
    const rawGallery = Array.isArray(session.gallery_images) ? session.gallery_images : [];
    const allImgs = [session.banner_url, ...rawGallery].filter(u => u && (u.startsWith('http://') || u.startsWith('https://') || u.startsWith('/')));
    const uniqueImgs = [...new Set(allImgs)];
    if (uniqueImgs.length > 0) {
      galleryWrap.style.display = 'flex';
      galleryWrap.innerHTML = uniqueImgs.map((imgUrl, idx) => `
        <img src="${escapeHtml(imgUrl)}" alt="Event photo ${idx + 1}" class="selfany-gallery-thumb ${idx === 0 ? 'active' : ''}" onclick="document.getElementById('program-banner-img').src='${escapeHtml(imgUrl)}'; document.getElementById('program-banner-img').style.display='block'; document.getElementById('program-banner-fallback').style.display='none'; document.querySelectorAll('#program-gallery-thumbs .selfany-gallery-thumb').forEach(el=>el.classList.remove('active')); this.classList.add('active');">
      `).join('');
    } else {
      galleryWrap.style.display = 'none';
    }
  }

  // Event Format, Venue & Price
  const formatBadge = document.getElementById('meet-format-badge');
  const venueEl = document.getElementById('meet-venue-display');
  if (session.event_format === 'in_person' || session.event_format === 'hybrid') {
    if (formatBadge) {
      formatBadge.style.display = 'inline-block';
      formatBadge.textContent = session.event_format === 'in_person' ? 'IN-PERSON EVENT' : 'HYBRID EVENT';
    }
    if (venueEl && session.venue_address) {
      venueEl.style.display = 'block';
      venueEl.textContent = `Venue: ${session.venue_address}`;
    }
  }

  const priceKobo = parseInt(session.price_kobo, 10) || (session.price ? Math.round(session.price * 100) : 0);
  const priceText = priceKobo > 0 ? `₦${(priceKobo / 100).toLocaleString('en-NG')}` : 'FREE';
  const meetPriceEl = document.getElementById('meet-price-display');
  const ticketPriceEl = document.getElementById('ticket-price-display');
  if (meetPriceEl) meetPriceEl.textContent = priceText;
  if (ticketPriceEl) ticketPriceEl.textContent = priceText;

  // Badges
  const codeBadge = document.getElementById('meet-code-badge');
  if (codeBadge) {
    codeBadge.textContent = `CODE: ${session.meet_code || session.id.substring(0, 8).toUpperCase()}`;
  }

  const typeBadge = document.getElementById('meet-type-badge');
  if (typeBadge) {
    typeBadge.textContent = session.is_private ? ' PRIVATE STAGE' : ' PUBLIC CLASS';
  }

  // Time & Countdown
  const timeDisplay = document.getElementById('meet-time-display');
  const targetDate = session.scheduled_at ? new Date(session.scheduled_at) : new Date(Date.now() + 3600000);
  if (timeDisplay) {
    timeDisplay.textContent = targetDate.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  startCountdown(targetDate);

  // Calendar Sync (Google Cal & iCal export)
  setupCalendarIntegration(session, targetDate);

  // Host Info & Creator Credibility (Selfany Style)
  const hostName = session.host_name || (isHost && currentUser?.profile?.full_name) || 'Lead Instructor';
  const creatorNameEl = document.getElementById('creator-name');
  if (creatorNameEl) creatorNameEl.textContent = hostName;
  const sigNameEl = document.getElementById('signature-creator-name');
  if (sigNameEl) sigNameEl.textContent = hostName;

  const hostBio = session.host_bio || session.description || 'Live interactive broadcast host on Rimostage.';
  const creatorBioEl = document.getElementById('creator-bio');
  if (creatorBioEl) creatorBioEl.textContent = hostBio;

  const avatarUrl = session.host_avatar_url || currentUser?.profile?.avatar_url;
  const avImg = document.getElementById('creator-avatar-img');
  const avFb = document.getElementById('creator-avatar-fallback');
  const sigImg = document.getElementById('signature-avatar-img');
  const sigFb = document.getElementById('signature-avatar-fallback');

  if (avatarUrl && (avatarUrl.startsWith('http') || avatarUrl.startsWith('/'))) {
    if (avImg) { avImg.src = avatarUrl; avImg.style.display = 'block'; }
    if (avFb) avFb.style.display = 'none';
    if (sigImg) { sigImg.src = avatarUrl; sigImg.style.display = 'block'; }
    if (sigFb) sigFb.style.display = 'none';
  } else {
    const initials = hostName.substring(0, 2).toUpperCase();
    if (avImg) avImg.style.display = 'none';
    if (avFb) { avFb.textContent = initials; avFb.style.display = 'flex'; }
    if (sigImg) sigImg.style.display = 'none';
    if (sigFb) { sigFb.textContent = initials; sigFb.style.display = 'flex'; }
  }

  // Host Edit button visibility
  const hostEditWrap = document.getElementById('host-edit-action-wrap');
  if (hostEditWrap && isHost) {
    hostEditWrap.style.display = 'block';
  }

  // Render Stage CTA
  renderStageCta();
}

function applyBannerStyle(banner) {
  const bannerImg = document.getElementById('program-banner-img');
  const bannerFallback = document.getElementById('program-banner-fallback');
  const bannerTitle = document.getElementById('banner-fallback-title');
  if (bannerTitle && currentSession) bannerTitle.textContent = currentSession.title;

  if (banner && (banner.startsWith('http://') || banner.startsWith('https://') || banner.startsWith('/'))) {
    if (bannerImg) {
      bannerImg.src = banner;
      bannerImg.style.display = 'block';
    }
    if (bannerFallback) bannerFallback.style.display = 'none';
  } else {
    if (bannerImg) bannerImg.style.display = 'none';
    if (bannerFallback) {
      bannerFallback.style.display = 'flex';
      bannerFallback.style.background = THEME_GRADIENTS[banner] || THEME_GRADIENTS['theme-navy-mesh'];
    }
  }
}

function startCountdown(targetDate) {
  const countdownEl = document.getElementById('meet-countdown');
  const statusBadge = document.getElementById('meet-status-badge');
  if (!countdownEl) return;

  if (countdownInterval) clearInterval(countdownInterval);

  function tick() {
    const now = new Date().getTime();
    const distance = targetDate.getTime() - now;

    if (distance <= 0) {
      countdownEl.textContent = 'LIVE NOW';
      countdownEl.style.color = '#34d399';
      if (statusBadge) {
        statusBadge.textContent = 'IN PROGRESS';
        statusBadge.className = 'badge-role badge-student';
      }
      return;
    }

    const days = Math.floor(distance / (1000 * 60 * 60 * 24));
    const hours = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((distance % (1000 * 60)) / 1000);

    const pad = n => String(n).padStart(2, '0');
    if (days > 0) {
      countdownEl.textContent = `${days}d : ${pad(hours)}h : ${pad(minutes)}m : ${pad(seconds)}s`;
    } else {
      countdownEl.textContent = `${pad(hours)}h : ${pad(minutes)}m : ${pad(seconds)}s`;
    }
  }

  tick();
  countdownInterval = setInterval(tick, 1000);
}

function setupCalendarIntegration(session, targetDate) {
  const gCalBtn = document.getElementById('btn-add-google-cal');
  const iCalBtn = document.getElementById('btn-download-ical');

  const title = session.title || 'Rimostage Live Class';
  const desc = session.description || 'Live interactive stage on Rimostage.';
  const meetUrl = window.location.href;

  const start = new Date(targetDate);
  const end = new Date(start.getTime() + (60 * 60 * 1000)); // Default 1 hour

  const formatToICSDate = (d) => {
    return d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  };

  const startISO = formatToICSDate(start);
  const endISO = formatToICSDate(end);

  // 1. Google Calendar URL
  if (gCalBtn) {
    const gCalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${startISO}/${endISO}&details=${encodeURIComponent(desc + '\n\nJoin live stage here:\n' + meetUrl)}&location=${encodeURIComponent(meetUrl)}`;
    gCalBtn.href = gCalUrl;
  }

  // 2. iCal (.ics) Generator
  if (iCalBtn) {
    iCalBtn.onclick = () => {
      const icsContent = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Rimostage//Live Stage Calendar//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        `UID:rimostage-${session.id}@rimostage.com`,
        `DTSTAMP:${formatToICSDate(new Date())}`,
        `DTSTART:${startISO}`,
        `DTEND:${endISO}`,
        `SUMMARY:${title.replace(/[\r\n]+/g, ' ')}`,
        `DESCRIPTION:${(desc + ' - Join: ' + meetUrl).replace(/[\r\n]+/g, '\\n')}`,
        `URL:${meetUrl}`,
        `LOCATION:${meetUrl}`,
        'STATUS:CONFIRMED',
        'END:VEVENT',
        'END:VCALENDAR'
      ].join('\r\n');

      const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `rimostage-meet-${session.id.substring(0, 8)}.ics`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(link.href);
    };
  }
}

function renderStageCta() {
  const wrap = document.getElementById('stage-action-cta-wrap');
  const passkeyCard = document.getElementById('passkey-unlock-card');
  if (!wrap) return;

  const roomCode = currentSession.meet_code || currentSession.id;
  const roomUrl = `room.html?sessionId=${encodeURIComponent(currentSession.id)}&room=${encodeURIComponent(roomCode)}`;
  const priceKobo = parseInt(currentSession.price_kobo, 10) || (currentSession.price ? Math.round(currentSession.price * 100) : 0);
  const isInPerson = currentSession.event_format === 'in_person' || currentSession.event_format === 'hybrid';

  if (isHost) {
    wrap.innerHTML = `
      <a href="${roomUrl}&role=host" class="btn btn-primary" style="font-weight: 800; font-size: 1rem; padding: 0.75rem 1.75rem;">
         Launch Stage as Host
      </a>
    `;
    if (passkeyCard) passkeyCard.style.display = 'none';
  } else if (priceKobo > 0 || isInPerson) {
    const priceLabel = priceKobo > 0 ? `₦${(priceKobo / 100).toLocaleString('en-NG')}` : 'FREE';
    wrap.innerHTML = `
      <div style="display: flex; gap: 0.65rem; align-items: center; flex-wrap: wrap;">
        <div style="display: inline-flex; align-items: center; border: 1px solid var(--border-color); border-radius: 8px; overflow: hidden; background: #fff;">
          <button type="button" id="meet-qty-minus" style="border: none; background: #f8fafc; padding: 0.55rem 0.85rem; font-weight: 800; cursor: pointer;">-</button>
          <span id="meet-ticket-qty" style="padding: 0 0.85rem; font-weight: 800; font-size: 0.95rem;">1</span>
          <button type="button" id="meet-qty-plus" style="border: none; background: #f8fafc; padding: 0.55rem 0.85rem; font-weight: 800; cursor: pointer;">+</button>
        </div>
        <button type="button" id="btn-buy-meet-ticket" class="btn btn-primary" style="font-weight: 800; font-size: 1rem; padding: 0.75rem 1.5rem; flex: 1;">
          ${isInPerson ? 'Purchase Event Ticket' : 'Get Access Pass'} — ${priceLabel}
        </button>
        ${currentSession.event_format !== 'in_person' ? `<a href="${roomUrl}" class="btn btn-secondary" style="font-weight: 700;">Enter Live Stage</a>` : ''}
      </div>
    `;
    if (passkeyCard) passkeyCard.style.display = 'none';

    let qty = 1;
    const qtyEl = document.getElementById('meet-ticket-qty');
    const buyBtn = document.getElementById('btn-buy-meet-ticket');
    const updateBtn = () => {
      if (qtyEl) qtyEl.textContent = String(qty);
      const totalLabel = priceKobo > 0 ? `₦${((priceKobo * qty) / 100).toLocaleString('en-NG')}` : 'FREE';
      if (buyBtn) buyBtn.textContent = `${isInPerson ? 'Purchase Event Ticket' : 'Get Access Pass'} — ${totalLabel}`;
    };
    document.getElementById('meet-qty-minus')?.addEventListener('click', () => { if (qty > 1) { qty--; updateBtn(); } });
    document.getElementById('meet-qty-plus')?.addEventListener('click', () => { if (qty < 10) { qty++; updateBtn(); } });
    buyBtn?.addEventListener('click', async () => {
      if (!currentUser) {
        sessionStorage.setItem('rimostage_redirect_after_login', window.location.pathname + window.location.search);
        window.location.href = '/login.html';
        return;
      }
      buyBtn.disabled = true;
      buyBtn.textContent = 'Processing Ticket...';
      try {
        const res = await fetch(`${getApiBaseUrl()}/api/tickets/purchase`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: currentUser.user.id,
            buyerName: currentUser.profile?.full_name || currentUser.user.email,
            buyerEmail: currentUser.user.email,
            itemType: isInPerson ? 'in_person_event' : 'meet',
            itemId: currentSession.id,
            itemTitle: currentSession.title,
            hostId: currentSession.creator_id,
            eventFormat: currentSession.event_format || 'online',
            venueAddress: currentSession.venue_address || '',
            scheduledAt: currentSession.scheduled_at,
            quantity: qty,
            unitPriceKobo: priceKobo
          })
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Ticket purchase failed');
        wrap.innerHTML = `
          <div style="background: #ecfdf5; border: 1px solid #10b981; border-radius: 12px; padding: 1rem;">
            <div style="font-weight: 800; color: #065f46; font-size: 1rem; margin-bottom: 0.25rem;">Ticket Confirmed (${qty}x)</div>
            <div style="font-size: 0.85rem; color: #047857; font-family: monospace; font-weight: 700;">Ticket Code: ${escapeHtml(data.ticket.ticket_code)}</div>
            <div style="font-size: 0.78rem; color: #065f46; margin-top: 0.2rem;">Reference: ${escapeHtml(data.reference)}</div>
          </div>
        `;
      } catch (err) {
        alert(err.message || 'Could not purchase ticket');
        buyBtn.disabled = false;
        updateBtn();
      }
    });
  } else if (currentSession.is_private && !sessionStorage.getItem(`unlocked_${currentSession.id}`)) {
    wrap.innerHTML = `
      <button class="btn btn-secondary" onclick="document.getElementById('input-meet-passkey')?.focus()">
         Enter Passkey to Join
      </button>
    `;
    if (passkeyCard) passkeyCard.style.display = 'block';
  } else {
    wrap.innerHTML = `
      <a href="${roomUrl}" class="btn btn-primary" style="font-weight: 800; font-size: 1rem; padding: 0.75rem 1.75rem;">
        Enter Live Stage
      </a>
    `;
    if (passkeyCard) passkeyCard.style.display = 'none';
  }
}

function setupPasskeyForm() {
  const form = document.getElementById('form-unlock-passkey');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('input-meet-passkey');
    const entered = (input?.value || '').trim();

    if (!entered) return;

    const apiBase = getApiBaseUrl();
    try {
      const res = await fetch(`${apiBase}/api/meets/verify-passkey`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: currentSession.id,
          passkey: entered
        })
      });
      const data = await res.json();
      if (res.ok && data.valid) {
        sessionStorage.setItem(`unlocked_${currentSession.id}`, 'true');
        alert('Passkey verified successfully! Access granted.');
        renderStageCta();
      } else {
        alert(data.error || 'Incorrect passkey. Please check with the facilitator.');
      }
    } catch (_) {
      // Fallback client check if offline/sandbox
      if (currentSession.passkey && currentSession.passkey.toString().trim() === entered) {
        sessionStorage.setItem(`unlocked_${currentSession.id}`, 'true');
        alert('Passkey verified! Access granted.');
        renderStageCta();
      } else {
        alert('Incorrect passkey.');
      }
    }
  });
}

function setupEditModal() {
  window.openEditMeetModal = function() {
    const modal = document.getElementById('modal-edit-meet');
    if (!modal) return;

    document.getElementById('edit-meet-title').value = currentSession.title || '';
    if (currentSession.scheduled_at) {
      const dt = new Date(currentSession.scheduled_at);
      const tzOffset = dt.getTimezoneOffset() * 60000;
      const localISOTime = (new Date(dt - tzOffset)).toISOString().slice(0, 16);
      document.getElementById('edit-meet-time').value = localISOTime;
    }
    document.getElementById('edit-meet-passkey').value = currentSession.passkey || '';

    modal.classList.add('active');
  };

  window.closeEditMeetModal = function() {
    document.getElementById('modal-edit-meet')?.classList.remove('active');
  };

  // Preset buttons
  document.querySelectorAll('.btn-banner-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.preset;
      document.getElementById('edit-meet-banner-preset').value = preset;
      document.querySelectorAll('.btn-banner-preset').forEach(b => {
        b.style.borderColor = (b === btn) ? '#3b82f6' : 'var(--border-color)';
        b.style.borderWidth = (b === btn) ? '2px' : '1px';
      });
    });
  });

  // Form submit handler
  document.getElementById('form-edit-meet')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newTitle = document.getElementById('edit-meet-title').value.trim();
    const newTime = document.getElementById('edit-meet-time').value;
    const customBanner = document.getElementById('edit-meet-custom-banner').value.trim();
    const presetBanner = document.getElementById('edit-meet-banner-preset').value;
    const newPasskey = document.getElementById('edit-meet-passkey').value.trim();

    const bannerToSave = customBanner || presetBanner;
    const isPrivate = Boolean(newPasskey);

    const saveBtn = document.getElementById('btn-save-meet');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
    }

    try {
      const apiBase = getApiBaseUrl();
      const payload = {
        id: currentSession.id,
        title: newTitle,
        scheduled_at: newTime ? new Date(newTime).toISOString() : currentSession.scheduled_at,
        banner_url: bannerToSave,
        passkey: newPasskey,
        is_private: isPrivate
      };

      // Call API
      await fetch(`${apiBase}/api/meets/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(() => {});

      // Update local state and UI immediately
      currentSession.title = newTitle;
      currentSession.scheduled_at = payload.scheduled_at;
      currentSession.banner_url = bannerToSave;
      currentSession.passkey = newPasskey;
      currentSession.is_private = isPrivate;

      document.getElementById('meet-title').textContent = newTitle;
      applyBannerStyle(bannerToSave);
      const typeBadge = document.getElementById('meet-type-badge');
      if (typeBadge) typeBadge.textContent = isPrivate ? ' PRIVATE STAGE' : ' PUBLIC CLASS';

      startCountdown(new Date(payload.scheduled_at));
      renderStageCta();

      window.closeEditMeetModal();
    } catch (err) {
      alert('Could not save meet: ' + err.message);
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save & Update Live Page';
      }
    }
  });
}

// Auto-run on DOM ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initMeetPage);
} else {
  initMeetPage();
}
