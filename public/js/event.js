/**
 * Public Event Page Controller (/e/:slug or /event.html?slug=...)
 */

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getSlugFromLocation() {
  const pathMatch = window.location.pathname.match(/^\/e\/([^/]+)/);
  if (pathMatch && pathMatch[1]) return decodeURIComponent(pathMatch[1]);
  const params = new URLSearchParams(window.location.search);
  return params.get('slug') || '';
}

function formatEventTypeLabel(type) {
  const map = {
    free_online: 'Free Online Event',
    paid_online: 'Paid Online Event',
    physical: 'Physical Event',
    hybrid: 'Hybrid Event',
    cohort: 'Cohort Program',
    instant_meeting: 'Instant Live Meeting'
  };
  return map[type] || 'Live Event';
}

function buildGoogleCalendarUrl(ev) {
  const start = new Date(ev.starts_at || Date.now());
  const end = ev.ends_at ? new Date(ev.ends_at) : new Date(start.getTime() + 60 * 60 * 1000);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title || 'Rimostage Event',
    dates: `${fmt(start)}/${fmt(end)}`,
    details: `${ev.description || ''}\n\nJoin link: ${window.location.href}`,
    location: ev.venue_address || ev.venue_name || window.location.href
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

async function initEventPage() {
  const slug = getSlugFromLocation();
  const skeleton = document.getElementById('event-skeleton');
  const errorBox = document.getElementById('event-error-state');
  const content = document.getElementById('event-content');

  if (!slug) {
    if (skeleton) skeleton.style.display = 'none';
    if (errorBox) errorBox.style.display = 'block';
    return;
  }

  try {
    const res = await fetch(`/api/events/by-slug/${encodeURIComponent(slug)}`);
    const data = await res.json();

    if (!res.ok || !data.event) {
      throw new Error(data.error || 'Event not found or link disabled.');
    }

    const ev = data.event;
    if (skeleton) skeleton.style.display = 'none';
    if (content) content.style.display = 'grid';

    // Media / Cover
    const mediaEl = document.getElementById('event-media-container');
    if (mediaEl) {
      if (ev.cover_image_url) {
        mediaEl.innerHTML = `<img src="${escapeHtml(ev.cover_image_url)}" alt="${escapeHtml(ev.title)}" class="event-cover">`;
      } else {
        mediaEl.innerHTML = `
          <div class="event-cover-placeholder">
            <div style="font-size: 0.78rem; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #93c5fd; margin-bottom: 0.4rem;">Rimostage Live</div>
            <div style="font-size: 1.65rem; font-weight: 900; line-height: 1.2;">${escapeHtml(ev.title)}</div>
          </div>
        `;
      }
    }

    document.getElementById('event-type-badge').textContent = formatEventTypeLabel(ev.event_type);
    document.getElementById('event-title').textContent = ev.title || 'Untitled Event';
    document.getElementById('event-description').textContent = ev.description || 'Join this live interactive session on Rimostage.';

    // Viewer's local timezone formatting
    const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local Time';
    const startDate = new Date(ev.starts_at || Date.now());
    const formattedDate = startDate.toLocaleString(undefined, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
    document.getElementById('event-local-datetime').textContent = formattedDate;
    document.getElementById('event-local-tz-note').textContent = `Timezone: ${localTz}`;
    document.getElementById('event-timezone-badge').textContent = localTz;

    // Physical / Hybrid Venue
    if (ev.venue_name || ev.venue_address) {
      const venueRow = document.getElementById('event-venue-row');
      venueRow.style.display = 'flex';
      document.getElementById('event-venue-text').textContent = [ev.venue_name, ev.venue_address].filter(Boolean).join(' — ');
      if (ev.map_url) {
        const mapLink = document.getElementById('event-map-link');
        mapLink.href = ev.map_url;
        mapLink.style.display = 'inline-block';
      }
    }

    // Host Info
    const hostName = ev.profiles?.full_name || 'Rimostage Host';
    document.getElementById('host-name').textContent = hostName;
    document.getElementById('host-tagline').textContent = ev.profiles?.tagline || ev.profiles?.bio || 'Live Event Host';
    if (ev.profiles?.avatar_url) {
      document.getElementById('host-avatar').src = ev.profiles.avatar_url;
    }

    // Calendar & Copy Link
    document.getElementById('btn-google-cal').href = buildGoogleCalendarUrl(ev);
    document.getElementById('btn-ics-download').href = `/api/events/${encodeURIComponent(ev.id)}/ics`;

    const copyBtn = document.getElementById('btn-copy-event-link');
    copyBtn?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        copyBtn.textContent = 'Link Copied!';
        setTimeout(() => { copyBtn.textContent = 'Copy Share Link'; }, 2000);
      } catch {
        alert(window.location.href);
      }
    });

    // QR Code
    const qrContainer = document.getElementById('event-qr-code');
    if (qrContainer && window.QRCode) {
      qrContainer.innerHTML = '';
      new window.QRCode(qrContainer, {
        text: window.location.href,
        width: 148,
        height: 148,
        colorDark: '#050d21',
        colorLight: '#ffffff'
      });
    }

    document.getElementById('btn-report-event')?.addEventListener('click', async () => {
      const reason = prompt('Please describe why you are reporting this event:');
      if (!reason) return;
      await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType: 'event', targetId: ev.id, reason })
      });
      alert('Thank you. Your report has been submitted to Rimostage Trust & Safety.');
    });

    // Free vs Paid/Ticketed Action Card
    const isFreeGuestAllowed = ['free_online', 'instant_meeting'].includes(ev.event_type);
    const guestForm = document.getElementById('form-event-guest-join');
    const paidNotice = document.getElementById('paid-event-notice');

    if (isFreeGuestAllowed) {
      if (ev.has_passcode) {
        document.getElementById('guest-passcode-group').style.display = 'block';
        document.getElementById('guest-passcode').required = true;
      }

      if (ev.is_locked) {
        document.getElementById('btn-guest-join-submit').disabled = true;
        document.getElementById('btn-guest-join-submit').textContent = 'Room Locked by Host';
      }

      guestForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = document.getElementById('guest-join-error');
        const submitBtn = document.getElementById('btn-guest-join-submit');
        errEl.style.display = 'none';
        submitBtn.disabled = true;
        submitBtn.textContent = 'Joining...';

        try {
          const displayName = document.getElementById('guest-display-name').value.trim();
          const email = document.getElementById('guest-email').value.trim();
          const passcode = document.getElementById('guest-passcode').value;
          const website = document.getElementById('guest-honeypot').value;

          const joinRes = await fetch('/api/guests/join', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ slug, eventId: ev.id, displayName, email: email || null, passcode, website })
          });
          const joinData = await joinRes.json();

          if (!joinRes.ok) {
            throw new Error(joinData.error || 'Could not join event.');
          }

          sessionStorage.setItem('rimostage_guest_name', displayName);
          sessionStorage.setItem('rimostage_guest_session', JSON.stringify(joinData));
          window.location.href = `/room.html?eventId=${encodeURIComponent(ev.id)}&slug=${encodeURIComponent(slug)}&guestToken=${encodeURIComponent(joinData.guestToken)}`;
        } catch (err) {
          errEl.textContent = err.message;
          errEl.style.display = 'block';
          submitBtn.disabled = false;
          submitBtn.textContent = 'Join Event Now';
        }
      });
    } else {
      if (guestForm) guestForm.style.display = 'none';
      if (paidNotice) paidNotice.style.display = 'block';
      document.getElementById('action-card-title').textContent = 'Get Your Ticket';
      document.getElementById('action-card-sub').textContent = 'Guest checkout — only your name and email are needed.';
      await setupTicketCheckoutForEvent(ev);
    }
  } catch (err) {
    if (skeleton) skeleton.style.display = 'none';
    if (errorBox) {
      errorBox.style.display = 'block';
      const msgEl = document.getElementById('event-error-msg');
      if (msgEl) msgEl.textContent = err.message;
    }
  }
}

async function setupTicketCheckoutForEvent(ev) {
  const tiersContainer = document.getElementById('ticket-tiers-list');
  const checkoutForm = document.getElementById('form-ticket-checkout');
  const waitlistForm = document.getElementById('form-event-waitlist');
  const questionsBox = document.getElementById('tkt-custom-questions');
  const errEl = document.getElementById('tkt-checkout-error');
  const submitBtn = document.getElementById('btn-tkt-checkout-submit');

  let tiers = [];
  let selectedTier = null;

  try {
    const res = await fetch(`/api/events/${encodeURIComponent(ev.id)}/tiers`);
    const data = await res.json();
    tiers = data.tiers || [];
    const questions = data.registration_questions || ev.registration_questions || [];

    if (questionsBox && Array.isArray(questions) && questions.length > 0) {
      questionsBox.innerHTML = questions.map((q, idx) => `
        <div class="form-group" style="margin-bottom: 0;">
          <label class="form-label" for="reg-q-${idx}">${escapeHtml(q.label || q)} ${q.required ? '*' : ''}</label>
          <input type="text" id="reg-q-${idx}" data-question="${escapeHtml(q.label || q)}" class="form-control reg-question-input" ${q.required ? 'required' : ''}>
        </div>
      `).join('');
    }
  } catch (_) {}

  if (!tiersContainer) return;

  if (tiers.length === 0) {
    tiersContainer.innerHTML = '<div style="font-size:0.85rem; color:var(--text-secondary);">No ticket tiers published yet. Check back soon.</div>';
    if (checkoutForm) checkoutForm.style.display = 'none';
    return;
  }

  const updateSelectedUI = () => {
    const allSoldOut = tiers.every(t => t.remaining <= 0);
    if (selectedTier && selectedTier.remaining <= 0) {
      if (checkoutForm) checkoutForm.style.display = 'none';
      if (waitlistForm) waitlistForm.style.display = 'flex';
    } else if (allSoldOut) {
      if (checkoutForm) checkoutForm.style.display = 'none';
      if (waitlistForm) waitlistForm.style.display = 'flex';
    } else {
      if (checkoutForm) checkoutForm.style.display = 'flex';
      if (waitlistForm) waitlistForm.style.display = 'none';
      const qtyInput = document.getElementById('tkt-quantity');
      if (qtyInput && selectedTier) {
        qtyInput.max = Math.min(selectedTier.per_person_limit || 5, selectedTier.remaining);
      }
      if (submitBtn && selectedTier) {
        const priceLabel = selectedTier.price_kobo > 0
          ? `Pay ₦${((selectedTier.price_kobo * (parseInt(qtyInput?.value, 10) || 1)) / 100).toLocaleString()}`
          : 'Get Free Ticket';
        submitBtn.textContent = priceLabel;
      }
    }
  };

  selectedTier = tiers.find(t => t.remaining > 0) || tiers[0];

  tiersContainer.innerHTML = tiers.map((t, idx) => {
    const priceStr = t.price_kobo > 0 ? `₦${(t.price_kobo / 100).toLocaleString()}` : 'FREE';
    const isSelected = selectedTier?.id === t.id;
    return `
      <label style="display:flex; justify-content:space-between; align-items:center; padding:0.75rem 0.9rem; border:1.5px solid ${isSelected ? 'var(--blue-primary)' : 'var(--border-color)'}; border-radius:10px; cursor:pointer; background:${isSelected ? 'var(--blue-subtle)' : '#fff'};">
        <div style="display:flex; align-items:center; gap:0.55rem;">
          <input type="radio" name="ticket_tier" value="${escapeHtml(t.id)}" ${isSelected ? 'checked' : ''}>
          <div>
            <div style="font-weight:800; font-size:0.9rem; color:var(--navy-dark);">${escapeHtml(t.name)}</div>
            <div style="font-size:0.75rem; color:var(--text-secondary);">${t.remaining > 0 ? `${t.remaining} left` : 'Sold out'}</div>
          </div>
        </div>
        <div style="font-weight:900; color:var(--blue-primary);">${priceStr}</div>
      </label>
    `;
  }).join('');

  tiersContainer.querySelectorAll('input[name="ticket_tier"]').forEach(radio => {
    radio.addEventListener('change', () => {
      selectedTier = tiers.find(t => t.id === radio.value);
      updateSelectedUI();
    });
  });

  document.getElementById('tkt-quantity')?.addEventListener('input', updateSelectedUI);
  updateSelectedUI();

  checkoutForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selectedTier) return;
    errEl.style.display = 'none';
    submitBtn.disabled = true;
    submitBtn.textContent = 'Processing...';

    try {
      const answers = {};
      document.querySelectorAll('.reg-question-input').forEach(inp => {
        if (inp.dataset.question) answers[inp.dataset.question] = inp.value.trim();
      });

      const res = await fetch('/api/tickets/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: ev.id,
          tierId: selectedTier.id,
          quantity: parseInt(document.getElementById('tkt-quantity').value, 10) || 1,
          buyerName: document.getElementById('tkt-buyer-name').value.trim(),
          buyerEmail: document.getElementById('tkt-buyer-email').value.trim(),
          answers
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ticket checkout failed.');

      if (data.authorization_url) {
        window.location.href = data.authorization_url;
      } else if (data.ticketUrl) {
        window.location.href = data.ticketUrl;
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
      submitBtn.disabled = false;
      updateSelectedUI();
    }
  });

  waitlistForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await fetch(`/api/events/${encodeURIComponent(ev.id)}/waitlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tierId: selectedTier?.id || null,
        name: document.getElementById('wl-name').value.trim(),
        email: document.getElementById('wl-email').value.trim()
      })
    });
    const data = await res.json();
    const msgEl = document.getElementById('wl-status-msg');
    if (msgEl) {
      msgEl.style.display = 'block';
      msgEl.style.color = res.ok ? '#059669' : '#dc2626';
      msgEl.textContent = data.message || data.error;
    }
  });
}

initEventPage();
