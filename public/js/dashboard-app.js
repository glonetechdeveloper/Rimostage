/**
 * Rimostage Modern Unified Dashboard Controller
 * Powers collapsible sidebar, learner hosting, live meet search, private passkey meets, promo codes & settings.
 */

import { getSupabase, getCurrentUser, getApiBaseUrl, parseJsonResponse, apiFetch } from './supabase.js';
import { validateStrongPassword } from './auth.js';
import { initInactivityAutoLogout } from './inactivity.js';
import { getRecentActivities, clearRecentActivities, formatRelativeTime } from './activity.js';

let currentUser = null;
let currentRole = 'student';
let activeView = 'overview';
let currentRoleMode = 'learner';

async function setupEventsAndShareLinks() {
  const hostGrid = document.getElementById('host-events-grid');
  const instantBtn = document.getElementById('btn-start-instant-meeting');
  const openCreateBtn = document.getElementById('btn-open-create-event');
  const createModal = document.getElementById('modal-create-event');
  const closeCreateBtn = document.getElementById('btn-close-create-event');
  const cancelCreateBtn = document.getElementById('btn-cancel-create-event');
  const createForm = document.getElementById('form-create-event');
  const evtTypeSelect = document.getElementById('evt-type');
  const venueFields = document.getElementById('evt-venue-fields');
  const coverFileInput = document.getElementById('evt-cover-file');

  let activeShareSlug = null;
  let activeShareActive = true;

  const openShareModal = ({ title, url, slug, active = true, hostRoomUrl = null }) => {
    const modal = document.getElementById('modal-share-qr');
    if (!modal) return;
    activeShareSlug = slug;
    activeShareActive = active;

    document.getElementById('share-qr-title').textContent = title || 'Shareable Link & QR';
    document.getElementById('share-qr-url-input').value = url;

    const qrBox = document.getElementById('share-qr-canvas');
    if (qrBox) {
      qrBox.innerHTML = '';
      if (window.QRCode) {
        new window.QRCode(qrBox, { text: url, width: 156, height: 156, colorDark: '#050d21', colorLight: '#ffffff' });
      }
    }

    const toggleBtn = document.getElementById('btn-toggle-share-link');
    if (toggleBtn) toggleBtn.textContent = active ? 'Disable Link' : 'Enable Link';

    const enterHostBtn = document.getElementById('btn-enter-event-host');
    if (enterHostBtn) {
      if (hostRoomUrl) {
        enterHostBtn.href = hostRoomUrl;
        enterHostBtn.style.display = 'inline-flex';
      } else {
        enterHostBtn.style.display = 'none';
      }
    }

    modal.style.display = 'flex';
    modal.classList.add('active');
  };

  document.getElementById('btn-close-share-qr')?.addEventListener('click', () => {
    const modal = document.getElementById('modal-share-qr');
    if (modal) {
      modal.style.display = 'none';
      modal.classList.remove('active');
    }
  });

  document.getElementById('btn-copy-qr-url')?.addEventListener('click', async () => {
    const input = document.getElementById('share-qr-url-input');
    const btn = document.getElementById('btn-copy-qr-url');
    if (!input) return;
    await navigator.clipboard.writeText(input.value).catch(() => {});
    if (btn) {
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = 'Copy'; }, 1800);
    }
  });

  document.getElementById('btn-regenerate-share-link')?.addEventListener('click', async () => {
    if (!activeShareSlug) return;
    const { res, data } = await apiFetch(`/api/links/${encodeURIComponent(activeShareSlug)}/regenerate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: currentUser?.user?.id })
    });
    if (res.ok && data.slug) {
      const fullUrl = `${window.location.origin}${data.path}`;
      openShareModal({ title: document.getElementById('share-qr-title')?.textContent, url: fullUrl, slug: data.slug, active: true });
      loadHostEvents();
    } else {
      alert(data?.error || 'Could not regenerate link.');
    }
  });

  document.getElementById('btn-toggle-share-link')?.addEventListener('click', async () => {
    if (!activeShareSlug) return;
    const { res, data } = await apiFetch(`/api/links/${encodeURIComponent(activeShareSlug)}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: currentUser?.user?.id, active: !activeShareActive })
    });
    if (res.ok && data.link) {
      activeShareActive = data.link.active;
      const toggleBtn = document.getElementById('btn-toggle-share-link');
      if (toggleBtn) toggleBtn.textContent = activeShareActive ? 'Disable Link' : 'Enable Link';
      loadHostEvents();
    }
  });

  async function loadHostEvents() {
    if (!hostGrid || !currentUser?.user?.id) return;
    hostGrid.innerHTML = '<div class="card" style="grid-column: 1 / -1; color: var(--text-muted);">Loading events...</div>';
    try {
      const { res, data } = await apiFetch(`/api/events/host/${encodeURIComponent(currentUser.user.id)}`);
      const events = (res.ok && Array.isArray(data.events)) ? data.events : [];
      if (events.length === 0) {
        hostGrid.innerHTML = `
          <div class="card" style="grid-column: 1 / -1; text-align: center; padding: 1.75rem; border: 1px dashed var(--border-color);">
            <div style="font-weight: 800; color: var(--navy-dark); margin-bottom: 0.25rem;">No events yet</div>
            <div style="font-size: 0.85rem; color: var(--text-secondary);">Click "Start Instant Meeting" or "+ Create Event" to generate a shareable link and QR code.</div>
          </div>
        `;
        return;
      }

      hostGrid.innerHTML = events.map(ev => {
        const shareUrl = `${window.location.origin}/e/${ev.slug}`;
        const hostRoomUrl = `/room.html?eventId=${encodeURIComponent(ev.id)}&room=${encodeURIComponent(ev.livekit_room_name)}&host=true`;
        const isOnline = !['physical'].includes(ev.event_type);
        return `
          <div class="card" style="display: flex; flex-direction: column; justify-content: space-between; gap: 0.85rem;">
            <div>
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem;">
                <span class="badge-role badge-student">${escapeHtml(ev.event_type.replace('_', ' '))}</span>
                <span style="font-size: 0.72rem; font-weight: 800; color: ${ev.share_active === false ? '#dc2626' : '#059669'};">
                  ${ev.share_active === false ? 'Link Disabled' : 'Link Active'}
                </span>
              </div>
              <div style="font-weight: 800; font-size: 1rem; color: var(--navy-dark);">${escapeHtml(ev.title)}</div>
              <div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.25rem;">
                ${new Date(ev.starts_at).toLocaleString()}
              </div>
            </div>
            <div style="display: flex; flex-wrap: wrap; gap: 0.4rem; justify-content: flex-end;">
              <button type="button" class="btn btn-secondary btn-sm btn-manage-evt-tickets" data-id="${escapeHtml(ev.id)}" data-title="${escapeHtml(ev.title)}">Tickets</button>
              <button type="button" class="btn btn-secondary btn-sm btn-open-share-qr" data-title="${escapeHtml(ev.title)}" data-url="${escapeHtml(shareUrl)}" data-slug="${escapeHtml(ev.slug)}" data-active="${ev.share_active !== false}" data-host-url="${isOnline ? escapeHtml(hostRoomUrl) : ''}">Share / QR</button>
              ${isOnline ? `<a href="${escapeHtml(hostRoomUrl)}" class="btn btn-primary btn-sm">Start / Enter</a>` : ''}
            </div>
          </div>
        `;
      }).join('');

      hostGrid.querySelectorAll('.btn-open-share-qr').forEach(btn => {
        btn.addEventListener('click', () => {
          openShareModal({
            title: btn.dataset.title,
            url: btn.dataset.url,
            slug: btn.dataset.slug,
            active: btn.dataset.active === 'true',
            hostRoomUrl: btn.dataset.hostUrl || null
          });
        });
      });

      hostGrid.querySelectorAll('.btn-manage-evt-tickets').forEach(btn => {
        btn.addEventListener('click', () => openEventTicketsModal(btn.dataset.id, btn.dataset.title));
      });
    } catch (err) {
      hostGrid.innerHTML = `<div class="card" style="grid-column: 1 / -1; text-align: center; padding: 1.5rem; color: var(--text-secondary);">Unable to load events right now. Make sure the server is running and E1 tables are created.</div>`;
    }
  }

  instantBtn?.addEventListener('click', async () => {
    instantBtn.disabled = true;
    instantBtn.textContent = 'Starting...';
    try {
      const { res, data } = await apiFetch('/api/events/instant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId: currentUser?.user?.id,
          title: `${currentUser?.profile?.full_name || 'Host'}'s Instant Meeting`
        })
      });
      if (!res.ok) throw new Error(data?.error || 'Could not start instant meeting');
      openShareModal({
        title: 'Instant Meeting Ready',
        url: data.shareUrl || `${window.location.origin}${data.sharePath}`,
        slug: data.shareLink?.slug,
        active: true,
        hostRoomUrl: data.hostRoomUrl
      });
      loadHostEvents();
    } catch (err) {
      alert(err.message);
    } finally {
      instantBtn.disabled = false;
      instantBtn.textContent = 'Start Instant Meeting';
    }
  });

  const closeCreateModal = () => {
    if (createModal) {
      createModal.style.display = 'none';
      createModal.classList.remove('active');
    }
  };
  openCreateBtn?.addEventListener('click', () => {
    if (createModal) {
      createModal.style.display = 'flex';
      createModal.classList.add('active');
    }
  });
  closeCreateBtn?.addEventListener('click', closeCreateModal);
  cancelCreateBtn?.addEventListener('click', closeCreateModal);

  evtTypeSelect?.addEventListener('change', () => {
    const isPhys = ['physical', 'hybrid'].includes(evtTypeSelect.value);
    if (venueFields) venueFields.style.display = isPhys ? 'block' : 'none';
  });

  coverFileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = document.getElementById('evt-cover-status');
    const url = await uploadImageFile(file, statusEl);
    if (url) {
      document.getElementById('evt-cover-url').value = url;
      if (statusEl) statusEl.textContent = 'Cover image uploaded!';
    }
  });

  createForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('btn-submit-create-event');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating...';
    try {
      const startsLocal = document.getElementById('evt-starts-at').value;
      const { res, data } = await apiFetch('/api/events/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId: currentUser?.user?.id,
          eventType: evtTypeSelect?.value || 'free_online',
          title: document.getElementById('evt-title').value.trim(),
          description: document.getElementById('evt-desc').value.trim(),
          startsAt: startsLocal ? new Date(startsLocal).toISOString() : new Date().toISOString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          maxAttendees: parseInt(document.getElementById('evt-max-attendees').value, 10) || 100,
          venueName: document.getElementById('evt-venue-name').value.trim() || null,
          venueAddress: document.getElementById('evt-venue-address').value.trim() || null,
          mapUrl: document.getElementById('evt-map-url').value.trim() || null,
          coverImageUrl: document.getElementById('evt-cover-url').value || null,
          passcode: document.getElementById('evt-passcode').value.trim() || null,
          waitingRoom: Boolean(document.getElementById('evt-waiting-room').checked),
          guestChatEnabled: Boolean(document.getElementById('evt-guest-chat').checked)
        })
      });
      if (!res.ok) throw new Error(data?.error || 'Could not create event');
      closeCreateModal();
      createForm.reset();
      openShareModal({
        title: data.event?.title,
        url: data.shareUrl || `${window.location.origin}${data.sharePath}`,
        slug: data.shareLink?.slug,
        active: true,
        hostRoomUrl: ['physical'].includes(data.event?.event_type)
          ? null
          : `/room.html?eventId=${encodeURIComponent(data.event.id)}&room=${encodeURIComponent(data.event.livekit_room_name)}&host=true`
      });
      loadHostEvents();
    } catch (err) {
      alert(err.message);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create & Get Share Link';
    }
  });

  let activeTicketsEventId = null;

  async function openEventTicketsModal(eventId, title) {
    activeTicketsEventId = eventId;
    const modal = document.getElementById('modal-event-tickets');
    if (!modal) return;
    document.getElementById('evt-tickets-modal-title').textContent = `Tickets: ${title || 'Event'}`;
    document.getElementById('btn-open-checkin-scanner').href = `/checkin.html?eventId=${encodeURIComponent(eventId)}`;
    document.getElementById('btn-export-attendees-csv').href = `/api/events/${encodeURIComponent(eventId)}/attendees?format=csv`;
    modal.style.display = 'flex';
    modal.classList.add('active');
    await refreshEventTicketsModal();
  }

  async function refreshEventTicketsModal() {
    if (!activeTicketsEventId) return;
    const tiersEl = document.getElementById('evt-tiers-list');
    const attEl = document.getElementById('evt-attendees-list');

    const [tRes, aRes] = await Promise.all([
      apiFetch(`/api/events/${encodeURIComponent(activeTicketsEventId)}/tiers`),
      apiFetch(`/api/events/${encodeURIComponent(activeTicketsEventId)}/attendees`)
    ]);

    const tiers = tRes.data?.tiers || [];
    if (tiersEl) {
      tiersEl.innerHTML = tiers.length === 0
        ? '<div style="font-size:0.82rem; color:var(--text-muted);">No tiers yet. Add one above.</div>'
        : tiers.map(t => `<div style="display:flex; justify-content:space-between; padding:0.45rem 0; border-bottom:1px solid var(--border-color); font-size:0.84rem;"><strong>${escapeHtml(t.name)}</strong><span>${t.price_kobo > 0 ? formatPrice(t.price_kobo) : 'FREE'} • ${t.quantity_sold || 0}/${t.quantity} sold</span></div>`).join('');
    }

    const statusFilter = document.getElementById('evt-attendee-filter')?.value || 'all';
    const rawTickets = aRes.data?.tickets || [];
    const tickets = statusFilter === 'all' ? rawTickets : rawTickets.filter(t => t.status === statusFilter);
    if (attEl) {
      attEl.innerHTML = tickets.length === 0
        ? '<div style="font-size:0.82rem; color:var(--text-muted);">No tickets issued yet.</div>'
        : tickets.map(t => `
          <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; padding:0.55rem 0; border-bottom:1px solid var(--border-color); font-size:0.82rem; flex-wrap:wrap;">
            <div>
              <strong>${escapeHtml(t.buyer_name || 'Guest')}</strong> (${escapeHtml(t.buyer_email || '')})<br>
              <span style="color:var(--text-muted);">${escapeHtml(t.ticket_code)} • ${escapeHtml(t.tier_name || 'General')} • ${escapeHtml(t.status)}</span>
            </div>
            <div style="display:flex; gap:0.35rem;">
              <button type="button" class="btn btn-secondary btn-sm btn-resend-tkt" data-id="${escapeHtml(t.id)}" style="font-size:0.72rem; padding:0.15rem 0.5rem;">Resend</button>
              <button type="button" class="btn btn-secondary btn-sm btn-transfer-tkt" data-id="${escapeHtml(t.id)}" style="font-size:0.72rem; padding:0.15rem 0.5rem;">Transfer</button>
              ${t.status !== 'refunded' ? `<button type="button" class="btn btn-danger btn-sm btn-refund-tkt" data-id="${escapeHtml(t.id)}" style="font-size:0.72rem; padding:0.15rem 0.5rem;">Refund</button>` : ''}
            </div>
          </div>
        `).join('');

      attEl.querySelectorAll('.btn-resend-tkt').forEach(b => b.addEventListener('click', async () => {
        await apiFetch(`/api/tickets/${encodeURIComponent(b.dataset.id)}/resend`, { method: 'POST' });
        alert('Ticket email resent.');
      }));
      attEl.querySelectorAll('.btn-transfer-tkt').forEach(b => b.addEventListener('click', async () => {
        const newName = prompt('New attendee full name:');
        const newEmail = prompt('New attendee email:');
        if (!newName || !newEmail) return;
        await apiFetch(`/api/tickets/${encodeURIComponent(b.dataset.id)}/transfer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newName, newEmail })
        });
        refreshEventTicketsModal();
      }));
      attEl.querySelectorAll('.btn-refund-tkt').forEach(b => b.addEventListener('click', async () => {
        if (!confirm('Refund and revoke this ticket? Waitlist will be notified.')) return;
        await apiFetch(`/api/tickets/${encodeURIComponent(b.dataset.id)}/refund`, { method: 'POST' });
        refreshEventTicketsModal();
      }));
    }
  }

  document.getElementById('btn-close-evt-tickets')?.addEventListener('click', () => {
    const m = document.getElementById('modal-event-tickets');
    if (m) { m.style.display = 'none'; m.classList.remove('active'); }
  });

  document.getElementById('evt-attendee-filter')?.addEventListener('change', refreshEventTicketsModal);

  document.getElementById('btn-invite-door-staff')?.addEventListener('click', async () => {
    if (!activeTicketsEventId) return;
    const staffName = prompt('Door staff name:', 'Gate Staff');
    if (!staffName) return;
    const { res, data } = await apiFetch(`/api/events/${encodeURIComponent(activeTicketsEventId)}/scanners`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ staffName })
    });
    if (res.ok && data.scannerUrl) {
      await navigator.clipboard.writeText(data.scannerUrl).catch(() => {});
      alert('Scan-only door staff link copied:\n' + data.scannerUrl);
    }
  });

  document.getElementById('form-add-ticket-tier')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeTicketsEventId) return;
    const priceNgn = parseFloat(document.getElementById('tier-price-ngn').value) || 0;
    const { res, data } = await apiFetch(`/api/events/${encodeURIComponent(activeTicketsEventId)}/tiers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: document.getElementById('tier-name-input').value.trim(),
        priceKobo: Math.round(priceNgn * 100),
        quantity: parseInt(document.getElementById('tier-qty-input').value, 10) || 50,
        perPersonLimit: parseInt(document.getElementById('tier-limit-input')?.value, 10) || 5
      })
    });
    if (!res.ok) return alert(data?.error || 'Could not add tier');
    document.getElementById('form-add-ticket-tier').reset();
    refreshEventTicketsModal();
  });

  loadHostEvents();
}

async function setupE3PaymentsAndCoupons() {
  const feeSelect = document.getElementById('payout-fee-bearer-select');
  const couponForm = document.getElementById('form-create-coupon');
  const couponsList = document.getElementById('host-coupons-list');
  const ledgerEl = document.getElementById('host-payouts-ledger');
  const summaryEl = document.getElementById('payout-ledger-summary');
  const hostId = currentUser?.user?.id;
  if (!hostId) return;

  if (feeSelect) {
    if (currentUser?.profile?.fee_bearer) feeSelect.value = currentUser.profile.fee_bearer;
    feeSelect.addEventListener('change', async () => {
      await apiFetch('/api/payouts/fee-bearer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostId, feeBearer: feeSelect.value })
      });
    });
  }

  async function loadCoupons() {
    if (!couponsList) return;
    try {
      const { res, data } = await apiFetch(`/api/coupons/host/${encodeURIComponent(hostId)}`);
      const coupons = (res.ok && data.coupons) ? data.coupons : [];
      if (coupons.length === 0) {
        couponsList.innerHTML = '<div style="font-size:0.84rem; color:var(--text-muted);">No coupons created yet.</div>';
        return;
      }
      couponsList.innerHTML = coupons.map(c => `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:0.55rem 0; border-bottom:1px solid var(--border-color); font-size:0.85rem;">
          <div><strong>${escapeHtml(c.code)}</strong> — ${c.discount_type === 'fixed' ? formatPrice(c.discount_value) : `${c.discount_value}% off`}</div>
          <span style="color:var(--text-secondary);">${c.used_count || 0}${c.max_uses ? `/${c.max_uses}` : ''} used</span>
        </div>
      `).join('');
    } catch (_) {
      couponsList.innerHTML = '<div style="font-size:0.84rem; color:var(--text-muted);">No coupons created yet.</div>';
    }
  }

  async function loadPayoutLedger() {
    if (!ledgerEl) return;
    try {
      const { res, data } = await apiFetch(`/api/payouts/history/${encodeURIComponent(hostId)}`);
      const payouts = (res.ok && data.payouts) ? data.payouts : [];
      if (summaryEl) {
        summaryEl.textContent = `Net Settled: ${formatPrice(data.totalNetKobo || 0)}`;
      }
      if (payouts.length === 0) {
        ledgerEl.innerHTML = '<div style="font-size:0.84rem; color:var(--text-muted);">No split settlements recorded yet.</div>';
        return;
      }
      ledgerEl.innerHTML = payouts.map(p => `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:0.55rem 0; border-bottom:1px solid var(--border-color); font-size:0.84rem;">
          <div><strong>${escapeHtml(p.reference)}</strong><br><span style="color:var(--text-muted);">Fee bearer: ${escapeHtml(p.fee_bearer)} • Platform fee: ${formatPrice(p.platform_fee_kobo)}</span></div>
          <strong style="color:#059669;">+${formatPrice(p.net_host_kobo)}</strong>
        </div>
      `).join('');
    } catch (_) {
      ledgerEl.innerHTML = '<div style="font-size:0.84rem; color:var(--text-muted);">No split settlements recorded yet.</div>';
    }
  }

  couponForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = document.getElementById('cpn-type').value;
    const rawVal = parseInt(document.getElementById('cpn-value').value, 10) || 0;
    const maxUses = document.getElementById('cpn-max-uses').value;
    const { res, data } = await apiFetch('/api/coupons/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hostId,
        code: document.getElementById('cpn-code').value.trim(),
        discountType: type,
        discountValue: type === 'fixed' ? rawVal * 100 : rawVal,
        maxUses: maxUses ? parseInt(maxUses, 10) : null
      })
    });
    if (!res.ok) return alert(data?.error || 'Could not create coupon');
    couponForm.reset();
    loadCoupons();
  });

  loadCoupons();
  loadPayoutLedger();
}

async function setupE6GrowthTools() {
  const hostId = currentUser?.user?.id;
  if (!hostId) return;

  const sfForm = document.getElementById('form-e6-storefront');
  const bcForm = document.getElementById('form-e6-broadcast');
  const analyticsEl = document.getElementById('e6-analytics-pills');

  try {
    const { res, data } = await apiFetch(`/api/analytics/host/${encodeURIComponent(hostId)}`);
    if (res.ok && analyticsEl) {
      analyticsEl.innerHTML = `
        <span class="badge-role badge-student">Views: ${data.views || 0}</span>
        <span class="badge-role badge-student">Conv: ${data.conversionRate || 0}%</span>
        <span class="badge-role badge-student">Replay Views: ${data.replayViews || 0}</span>
      `;
    }
  } catch (_) {}

  sfForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { res, data } = await apiFetch('/api/storefront/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hostId,
        slug: document.getElementById('sf-input-slug').value.trim(),
        displayName: document.getElementById('sf-input-name').value.trim(),
        tagline: document.getElementById('sf-input-tagline').value.trim()
      })
    });
    const msg = document.getElementById('sf-save-msg');
    if (msg) {
      msg.style.display = 'block';
      msg.style.color = res.ok ? '#059669' : '#dc2626';
      msg.textContent = res.ok ? `Saved! Live at ${data.storefrontUrl}` : (data.error || 'Could not save');
    }
  });

  document.getElementById('btn-copy-embed-snippet')?.addEventListener('click', async () => {
    const slug = document.getElementById('sf-input-slug')?.value.trim() || 'rimostage';
    const url = `${window.location.origin}/${slug}`;
    const snippet = `<a href="${url}" target="_blank" style="display:inline-block;background:#0f2b5c;color:#fff;padding:12px 22px;border-radius:999px;font-family:sans-serif;font-weight:700;text-decoration:none;">Join / Buy on Rimostage</a>`;
    await navigator.clipboard.writeText(snippet).catch(() => {});
    alert('Embeddable HTML button snippet copied to clipboard!');
  });

  bcForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { res, data } = await apiFetch('/api/broadcasts/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hostId,
        subject: document.getElementById('bc-subject').value.trim(),
        bodyText: document.getElementById('bc-body').value.trim()
      })
    });
    const msg = document.getElementById('bc-send-msg');
    if (msg) {
      msg.style.display = 'block';
      msg.style.color = res.ok ? '#059669' : '#dc2626';
      msg.textContent = res.ok ? `Broadcast sent to ${data.sentCount || 0} subscriber(s).` : (data.error || 'Failed');
    }
  });

  document.getElementById('btn-e6-create-referral')?.addEventListener('click', async () => {
    const name = prompt('Affiliate / Partner Name:');
    if (!name) return;
    const pct = prompt('Commission %:', '10') || '10';
    const { res, data } = await apiFetch('/api/referrals/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostId, referrerName: name, commissionPercent: parseFloat(pct) || 10 })
    });
    if (res.ok && data.referral) {
      alert(`Referral code created: ${data.referral.referrer_code}`);
    }
  });
}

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
  setupHostPayoutSettings();
  setupWalletManager();
  setupNotificationsManager();
  setupEventsAndShareLinks();
  setupE3PaymentsAndCoupons();
  setupE6GrowthTools();

  // Load initial view from URL hash or default to overview
  const hash = window.location.hash.replace('#', '') || 'overview';
  switchView(hash);

  // Load initial data
  loadOverviewData();
  loadWalletData();

  // Start automatic inactivity logout monitor
  initInactivityAutoLogout();
}

// Reusable image upload helper -> /api/upload/image
async function uploadImageFile(file, statusEl = null) {
  if (!file) return null;
  if (statusEl) statusEl.textContent = 'Uploading...';
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  const { res, data } = await apiFetch('/api/upload/image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type,
      dataBase64: dataUrl
    })
  });

  if (!res.ok || !data?.url) {
    if (statusEl) statusEl.textContent = 'Upload failed';
    throw new Error(data?.error || 'Image upload failed');
  }
  if (statusEl) statusEl.textContent = 'Uploaded';
  return data.url;
}

async function uploadMultipleImages(fileList, statusEl = null) {
  const files = Array.from(fileList || []).slice(0, 8);
  if (files.length === 0) return [];
  if (statusEl) statusEl.textContent = `Uploading ${files.length} image(s)...`;
  const urls = [];
  for (const f of files) {
    try {
      const url = await uploadImageFile(f);
      if (url) urls.push(url);
    } catch (_) {}
  }
  if (statusEl) statusEl.textContent = `${urls.length} image(s) uploaded`;
  return urls;
}

// --- 2. USER PROFILE & TOPBAR UI ---
function renderUserProfileUI() {
  const name = currentUser.profile?.full_name || currentUser.user.email.split('@')[0];
  const role = currentRole;
  const avatarUrl = currentUser.profile?.avatar_url;

  // Sidebar profile
  const userNameEl = document.getElementById('sidebar-user-name');
  const userRoleEl = document.getElementById('sidebar-user-role');
  const userAvatarEl = document.getElementById('sidebar-user-avatar');

  if (userNameEl) userNameEl.textContent = name;
  if (userRoleEl) userRoleEl.textContent = role === 'host' ? 'Instructor' : 'Learner';
  if (userAvatarEl) {
    if (avatarUrl) {
      userAvatarEl.innerHTML = `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`;
    } else {
      userAvatarEl.textContent = name.substring(0, 2).toUpperCase();
    }
  }

  // Account Settings circular preview
  const previewEl = document.getElementById('settings-avatar-preview');
  if (previewEl) {
    if (avatarUrl) {
      previewEl.innerHTML = `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}">`;
    } else {
      previewEl.textContent = name.substring(0, 2).toUpperCase();
    }
  }

  // Topbar quick greeting
  const greetingEl = document.getElementById('topbar-user-greeting');
  if (greetingEl) {
    greetingEl.textContent = `Welcome back, ${name}`;
  }
}

// --- 2.5 ROLE MODE SWITCHER (LEARNER <-> HOST) ---
export function setRoleMode(mode, save = true) {
  // Enforce learner restriction: non-hosts cannot enter Host / Studio mode
  if (currentRole !== 'host' && mode === 'host') {
    mode = 'learner';
  }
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

  // Learners cannot switch into Host Studio — turn Host button into Instructor Sign-Up suggestion
  if (currentRole !== 'host') {
    if (btnHost) {
      btnHost.title = 'Sign up as an Instructor to unlock Hosting Studio';
      btnHost.innerHTML = `<span class="role-btn-text">Teach (Sign Up)</span>`;
      btnHost.addEventListener('click', () => {
        window.location.href = '/login.html?mode=signup&role=host';
      });
    }
    setRoleMode('learner', false);
    if (btnLearner) {
      btnLearner.addEventListener('click', () => setRoleMode('learner'));
    }
    return;
  }

  // For verified Hosts: allow switching between Learner & Host Studio
  let initialMode = sessionStorage.getItem('rimostage_session_role_mode');
  if (!initialMode) {
    if (window.location.pathname.includes('host-dashboard')) {
      initialMode = 'host';
    } else if (window.location.pathname.includes('student-dashboard')) {
      initialMode = 'learner';
    } else {
      initialMode = localStorage.getItem('rimostage_active_role_mode') || 'host';
    }
  }

  setRoleMode(initialMode, false);

  if (btnLearner) {
    btnLearner.addEventListener('click', () => {
      sessionStorage.setItem('rimostage_session_role_mode', 'learner');
      setRoleMode('learner');
    });
  }
  if (btnHost) {
    btnHost.addEventListener('click', () => {
      sessionStorage.setItem('rimostage_session_role_mode', 'host');
      setRoleMode('host');
    });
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
  } else if (viewName === 'wallet') {
    loadWalletData();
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

// --- 5. GLOBAL SEARCH ENGINE (COHORTS, COURSES, LIVE MEETS, IN-PERSON EVENTS) ---
function setupSearchEngine() {
  const topbarInput = document.getElementById('topbar-search-input');
  const topbarDropdown = document.getElementById('topbar-search-dropdown');
  const topbarWrapper = document.getElementById('topbar-search-wrapper');
  const browseInput = document.getElementById('browse-search-input');

  let dropdownTimer = null;
  if (topbarInput && topbarDropdown) {
    topbarInput.addEventListener('input', (e) => {
      const q = e.target.value.trim();
      clearTimeout(dropdownTimer);
      if (!q) {
        topbarDropdown.classList.remove('open');
        topbarDropdown.innerHTML = '';
        return;
      }
      dropdownTimer = setTimeout(async () => {
        try {
          const { data } = await apiFetch(`/api/meets/search?q=${encodeURIComponent(q)}&filter=all`);
          const items = (data?.results || []).slice(0, 8);
          if (items.length === 0) {
            topbarDropdown.innerHTML = `<div style="padding: 1rem; text-align: center; font-size: 0.84rem; color: var(--text-muted);">No cohorts, courses, or events found for "${escapeHtml(q)}"</div>`;
          } else {
            const typeMap = {
              cohort: 'COHORT',
              course: 'COURSE',
              event: 'IN-PERSON EVENT',
              meet: 'LIVE MEET'
            };
            topbarDropdown.innerHTML = items.map(item => `
              <a href="${escapeHtml(item.link)}" class="search-dropdown-item">
                ${item.bannerUrl
                  ? `<img src="${escapeHtml(item.bannerUrl)}" alt="" class="search-dropdown-thumb">`
                  : `<div class="search-dropdown-thumb">${(typeMap[item.type] || 'ITEM').slice(0, 4)}</div>`}
                <div style="flex: 1; min-width: 0;">
                  <div style="font-size: 0.68rem; font-weight: 800; color: var(--blue-primary); letter-spacing: 0.04em;">${typeMap[item.type] || 'PROGRAM'}</div>
                  <div style="font-weight: 700; font-size: 0.88rem; color: var(--navy-dark); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(item.title)}</div>
                  <div style="font-size: 0.75rem; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(item.venueAddress || item.creator || item.courseTitle || 'Rimostage')}</div>
                </div>
                <div style="font-weight: 800; font-size: 0.82rem; color: var(--navy-dark); flex-shrink: 0;">${formatPrice(item.priceKobo)}</div>
              </a>
            `).join('') + `
              <div style="border-top: 1px solid var(--border-color); margin-top: 0.35rem; padding-top: 0.35rem; text-align: center;">
                <button type="button" id="btn-view-all-search" class="btn btn-secondary btn-sm" style="width: 100%; font-size: 0.78rem;">View all results in Browse &rarr;</button>
              </div>
            `;
            topbarDropdown.querySelector('#btn-view-all-search')?.addEventListener('click', () => {
              topbarDropdown.classList.remove('open');
              switchView('browse');
              if (browseInput) browseInput.value = q;
              triggerSearch(q, 'all');
            });
          }
          topbarDropdown.classList.add('open');
        } catch (_) {}
      }, 220);
    });

    topbarInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        topbarDropdown.classList.remove('open');
        const q = topbarInput.value.trim();
        switchView('browse');
        if (browseInput) browseInput.value = q;
        triggerSearch(q, 'all');
      }
    });

    document.addEventListener('click', (e) => {
      if (topbarWrapper && !topbarWrapper.contains(e.target)) {
        topbarDropdown.classList.remove('open');
      }
    });
  }

  let browseDebounce = null;
  if (browseInput) {
    browseInput.addEventListener('input', (e) => {
      const query = e.target.value;
      clearTimeout(browseDebounce);
      browseDebounce = setTimeout(() => {
        triggerSearch(query);
      }, 250);
    });
  }

  // Filter pills
  document.querySelectorAll('#browse-filter-pills .filter-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('#browse-filter-pills .filter-pill').forEach(p => p.classList.remove('active'));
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
    const activePill = document.querySelector('#browse-filter-pills .filter-pill.active');
    filter = activePill?.dataset.filter || 'all';
  }

  resultsContainer.innerHTML = `
    <div style="grid-column: 1 / -1; text-align: center; padding: 2.5rem; color: var(--text-muted);">
      Searching cohorts, courses, live meets, and events...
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

    const labelMap = {
      course: 'FULL COURSE',
      cohort: 'COHORT / CIRCLE',
      event: 'IN-PERSON EVENT',
      meet: 'LIVE MEET'
    };

    resultsContainer.innerHTML = results.map(item => {
      const typeBadge = item.isPrivate ? 'PRIVATE MEET' : (labelMap[item.type] || 'PROGRAM');
      const badgeClass = (item.type === 'cohort' || item.type === 'event') ? 'badge-student' : 'badge-host';
      const priceBadge = formatPrice(item.priceKobo);
      const ctaText = item.type === 'cohort' ? 'View Cohort & Join'
        : item.type === 'event' ? 'Get Event Ticket'
        : item.type === 'meet' ? 'View Meet & Join'
        : 'View Course Curriculum';

      return `
        <div class="card" style="box-shadow: var(--shadow-sm); overflow: hidden;">
          ${item.bannerUrl ? `<img src="${escapeHtml(item.bannerUrl)}" alt="" style="width: 100%; height: 150px; object-fit: cover; border-bottom: 1px solid var(--border-color);">` : ''}
          <div class="card-header">
            <div>
              <span class="badge-role ${badgeClass}" style="margin-bottom: 0.5rem; display: inline-block;">${typeBadge}</span>
              <h3 class="card-title" style="font-size: 1.1rem;">${escapeHtml(item.title)}</h3>
              <div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.25rem;">
                ${item.venueAddress ? `Venue: <strong>${escapeHtml(item.venueAddress)}</strong>` : (item.meetCode ? `Code: <strong>${escapeHtml(item.meetCode)}</strong>` : `By ${escapeHtml(item.creator || 'Instructor')}`)}
              </div>
            </div>
            <span style="font-size: 0.95rem; font-weight: 800; color: var(--navy-dark);">${priceBadge}</span>
          </div>
          <div class="card-body">
            <p style="font-size: 0.85rem; color: var(--text-secondary); line-height: 1.5;">
              ${escapeHtml(item.description || 'Interactive learning experience on Rimostage.')}
            </p>
          </div>
          <div class="card-footer">
            <a href="${escapeHtml(item.link)}" class="btn btn-primary btn-sm" style="width: 100%;">${ctaText}</a>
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

// --- 8. STUDIO HOSTING & COURSE CREATION (HOST ONLY) ---
function setupStudioHosting() {
  const meetForm = document.getElementById('schedule-meet-form');
  const privateToggle = document.getElementById('meet-is-private-checkbox');
  const passkeyGroup = document.getElementById('meet-passkey-group');
  const formatSelect = document.getElementById('new-meet-format');
  const venueGroup = document.getElementById('new-meet-venue-group');
  const bannerFileInput = document.getElementById('new-meet-banner-file');
  const bannerStatus = document.getElementById('new-meet-banner-status');
  const bannerUrlInput = document.getElementById('new-meet-banner-url');
  const galleryFilesInput = document.getElementById('new-meet-gallery-files');
  const galleryStatus = document.getElementById('new-meet-gallery-status');
  let uploadedMeetGallery = [];

  if (formatSelect && venueGroup) {
    formatSelect.addEventListener('change', () => {
      venueGroup.style.display = (formatSelect.value === 'in_person' || formatSelect.value === 'hybrid') ? 'block' : 'none';
    });
  }

  if (bannerFileInput) {
    bannerFileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const url = await uploadImageFile(file, bannerStatus);
        if (bannerUrlInput) bannerUrlInput.value = url;
      } catch (err) {
        alert(err.message);
      }
    });
  }

  if (galleryFilesInput) {
    galleryFilesInput.addEventListener('change', async (e) => {
      uploadedMeetGallery = await uploadMultipleImages(e.target.files, galleryStatus);
    });
  }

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
      if (currentRole !== 'host') {
        alert('Only Instructors can create events or live meets. Please sign up as an Instructor.');
        window.location.href = '/login.html?mode=signup&role=host';
        return;
      }
      const titleInput = document.getElementById('new-meet-title');
      const timeInput = document.getElementById('new-meet-time');
      const descInput = document.getElementById('new-meet-desc');
      const priceInput = document.getElementById('new-meet-price');
      const capInput = document.getElementById('new-meet-capacity');
      const venueInput = document.getElementById('new-meet-venue');
      const isPrivate = document.getElementById('meet-is-private-checkbox')?.checked || false;
      const passkey = document.getElementById('new-meet-passkey')?.value.trim() || null;
      const btn = document.getElementById('btn-submit-new-meet');

      const priceNGN = parseFloat(priceInput?.value || 0) || 0;
      const priceKobo = Math.round(priceNGN * 100);

      btn.disabled = true;
      btn.textContent = 'Publishing...';

      try {
        const { res, data } = await apiFetch('/api/meets/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: titleInput.value.trim(),
            description: descInput?.value.trim() || '',
            scheduledAt: timeInput.value ? new Date(timeInput.value).toISOString() : new Date().toISOString(),
            isPrivate,
            passkey,
            priceKobo,
            maxTickets: parseInt(capInput?.value || 100, 10) || 100,
            eventFormat: formatSelect?.value || 'online',
            venueAddress: venueInput?.value.trim() || '',
            bannerUrl: bannerUrlInput?.value.trim() || null,
            galleryImages: uploadedMeetGallery,
            recordEnabled: true,
            userId: currentUser?.user?.id
          })
        });

        if (res.ok && data.success && data.meet) {
          meetForm.reset();
          uploadedMeetGallery = [];
          if (bannerStatus) bannerStatus.textContent = 'No file selected';
          window.closeScheduleModal?.();
          window.location.href = `meet.html?id=${encodeURIComponent(data.meet.id)}`;
          return;
        } else {
          alert(data.error || 'Failed to schedule meet');
        }
      } catch (err) {
        alert(err.message || 'Error creating meet');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Publish Meet / Event';
      }
    });
  }
}

async function loadStudioData() {
  const sb = await getSupabase();
  const listEl = document.getElementById('studio-sessions-list');
  const coursesEl = document.getElementById('studio-courses-list');

  // 1. Load Host Published Courses
  if (coursesEl) {
    coursesEl.innerHTML = `<div style="color: var(--text-muted); padding: 1.5rem;">Loading your courses...</div>`;
    try {
      const { data: courses, error } = await sb
        .from('courses')
        .select('*, sessions(id), enrollments(id)')
        .eq('host_id', currentUser?.user?.id)
        .order('created_at', { ascending: false });

      if (!courses || courses.length === 0) {
        coursesEl.innerHTML = `
          <div style="grid-column: 1 / -1; text-align: center; padding: 2.25rem; background: #ffffff; border: 1px dashed var(--border-color); border-radius: var(--radius-lg);">
            <div style="font-weight: 700; color: var(--navy-dark); font-size: 1.05rem; margin-bottom: 0.25rem;">No courses published yet</div>
            <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 1rem;">Create a comprehensive curriculum with lesson videos, live stages, and student access.</div>
            <button class="btn btn-primary btn-sm" onclick="window.openCreateCourseModal()">+ Create Your First Course</button>
          </div>
        `;
      } else {
        coursesEl.innerHTML = courses.map(c => {
          const priceKobo = c.price_kobo > 0 ? c.price_kobo : (c.price > 0 ? Math.round(c.price * 100) : 0);
          const priceDisplay = formatPrice(priceKobo);
          const sessionsCount = c.sessions?.length || 0;
          const studentsCount = c.enrollments?.length || 0;

          return `
            <div class="card" style="box-shadow: var(--shadow-sm); display: flex; flex-direction: column; cursor: pointer; transition: transform 0.15s ease;" onclick="if (!event.target.closest('button') && !event.target.closest('a')) window.location.href='course.html?id=${encodeURIComponent(c.id)}'">
              <div class="card-header">
                <div>
                  <span class="badge-role ${priceKobo > 0 ? 'badge-host' : 'badge-student'}" style="margin-bottom: 0.4rem; display: inline-block;">
                    ${priceDisplay}
                  </span>
                  <h3 class="card-title" style="font-size: 1.1rem; line-height: 1.3;">${escapeHtml(c.title)}</h3>
                </div>
              </div>
              <div class="card-body" style="flex: 1;">
                <p style="font-size: 0.84rem; color: var(--text-secondary); line-height: 1.5; margin-bottom: 1rem;">
                  ${escapeHtml(c.description || 'Masterclass curriculum with live stages and on-demand lesson videos.')}
                </p>
                <div style="display: flex; gap: 1rem; font-size: 0.8rem; color: var(--text-muted); border-top: 1px solid var(--border-color); padding-top: 0.75rem;">
                  <span><strong>${sessionsCount}</strong> Live Stages</span>
                  <span>•</span>
                  <span><strong>${studentsCount}</strong> Enrolled Students</span>
                </div>
              </div>
              <div class="card-footer" style="background: #ffffff; border-top: 1px solid var(--border-color); padding: 0.85rem 1.25rem;">
                <a href="course.html?id=${encodeURIComponent(c.id)}" class="btn btn-primary btn-sm" style="width: 100%;">
                  Open Course Hub &rarr;
                </a>
              </div>
            </div>
          `;
        }).join('');
      }
    } catch (cErr) {
      coursesEl.innerHTML = `<div style="grid-column: 1 / -1; color: var(--text-muted); padding: 1.5rem;">Could not load courses: ${cErr.message}</div>`;
    }
  }

  // 2. Load Scheduled & Active Meets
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
        <div class="card" style="box-shadow: var(--shadow-sm); cursor: pointer; transition: transform 0.15s ease;" onclick="if (!event.target.closest('button') && !event.target.closest('a')) window.location.href='meet.html?id=${encodeURIComponent(s.id)}'">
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
          <div class="card-footer" style="display: flex; gap: 0.5rem; background: #ffffff; border-top: 1px solid var(--border-color); padding: 0.85rem 1.25rem;">
            <a href="meet.html?id=${encodeURIComponent(s.id)}" class="btn btn-secondary btn-sm" style="flex: 1; text-align: center;">
              Event Page &rarr;
            </a>
            <a href="room.html?sessionId=${s.id}&room=${encodeURIComponent(s.livekit_room_name)}&isHost=true" class="btn btn-primary btn-sm" style="flex: 1; text-align: center;">
              Enter Room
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
function renderRecentActivities() {
  const grid = document.getElementById('overview-recent-activity-grid');
  const clearBtn = document.getElementById('btn-clear-recent-activity');
  if (!grid) return;

  const userId = currentUser?.user?.id;
  const items = getRecentActivities(userId, 6);

  if (clearBtn) {
    clearBtn.style.display = items.length > 0 ? 'inline-flex' : 'none';
    clearBtn.onclick = () => {
      clearRecentActivities(userId);
      renderRecentActivities();
    };
  }

  if (items.length === 0) {
    grid.innerHTML = `
      <div class="card" style="grid-column: 1 / -1; text-align: center; padding: 1.75rem; border: 1px dashed var(--border-color); background: var(--bg-surface);">
        <div style="font-weight: 800; color: var(--navy-dark); margin-bottom: 0.25rem;">No recent activity yet</div>
        <div style="font-size: 0.85rem; color: var(--text-secondary);">When you join a live meet, watch a course video, or open a replay, it will appear here for quick access.</div>
      </div>
    `;
    return;
  }

  const badgeColors = {
    'Live Meet': 'background: rgba(220, 38, 38, 0.1); color: #dc2626;',
    'Course Video': 'background: rgba(15, 43, 92, 0.1); color: var(--blue-primary);',
    'Replay': 'background: rgba(5, 150, 105, 0.1); color: #059669;',
    'Course': 'background: rgba(22, 58, 117, 0.1); color: var(--blue-cobalt);',
    'Cohort': 'background: rgba(217, 119, 6, 0.1); color: #d97706;'
  };

  const actionLabels = {
    'Live Meet': 'Rejoin Meet',
    'Course Video': 'Resume Video',
    'Replay': 'Watch Replay',
    'Course': 'Open Course',
    'Cohort': 'Open Cohort'
  };

  grid.innerHTML = items.map(item => `
    <div class="card" style="display: flex; flex-direction: column; justify-content: space-between; gap: 0.85rem;">
      <div>
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.55rem;">
          <span style="font-size: 0.7rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; padding: 0.2rem 0.6rem; border-radius: 999px; ${badgeColors[item.type] || 'background: var(--bg-input); color: var(--blue-primary);'}">
            ${escapeHtml(item.type)}
          </span>
          <span style="font-size: 0.75rem; color: var(--text-muted); font-weight: 600;">
            ${escapeHtml(formatRelativeTime(item.timestamp))}
          </span>
        </div>
        <div style="font-size: 1rem; font-weight: 800; color: var(--navy-dark); line-height: 1.35;">
          ${escapeHtml(item.title)}
        </div>
        ${item.subtitle ? `<div style="font-size: 0.82rem; color: var(--text-secondary); margin-top: 0.25rem;">${escapeHtml(item.subtitle)}</div>` : ''}
      </div>
      <div style="display: flex; justify-content: flex-end;">
        <a href="${escapeHtml(item.url)}" class="btn btn-primary btn-sm" style="border-radius: 999px;">
          ${escapeHtml(actionLabels[item.type] || 'Resume')}
        </a>
      </div>
    </div>
  `).join('');
}

async function loadOverviewData() {
  renderRecentActivities();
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
          <div class="card" style="box-shadow: var(--shadow-sm); cursor: pointer; transition: transform 0.15s ease;" onclick="if (!event.target.closest('button') && !event.target.closest('a')) window.location.href='meet.html?id=${encodeURIComponent(s.id)}'">
            <div class="card-header">
              <div>
                <span class="badge-role ${s.status === 'live' ? 'badge-student' : 'badge-host'}">${s.status.toUpperCase()}</span>
                <h4 class="card-title" style="margin-top: 0.35rem; font-size: 1rem;">${escapeHtml(s.title)}</h4>
              </div>
            </div>
            <div class="card-body">
              <div style="font-size: 0.82rem; color: var(--text-secondary);">${new Date(s.scheduled_at).toLocaleString()}</div>
            </div>
            <div class="card-footer" style="display: flex; gap: 0.5rem; background: #ffffff; border-top: 1px solid var(--border-color); padding: 0.85rem 1.25rem;">
              <a href="meet.html?id=${encodeURIComponent(s.id)}" class="btn btn-secondary btn-sm" style="flex: 1; text-align: center;">
                Event Page
              </a>
              <a href="/room.html?sessionId=${s.id}&room=${encodeURIComponent(s.livekit_room_name)}" class="btn btn-primary btn-sm" style="flex: 1; text-align: center;">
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

  libEl.innerHTML = `<div style="color: var(--text-muted); padding: 1.5rem;">Loading your library and event tickets...</div>`;

  try {
    const [{ data: grants }, ticketsRes] = await Promise.all([
      sb.from('access_grants').select('*').eq('user_id', currentUser?.user?.id),
      apiFetch(`/api/tickets/my?userId=${encodeURIComponent(currentUser?.user?.id || '')}`).catch(() => ({ data: { tickets: [] } }))
    ]);

    const tickets = ticketsRes?.data?.tickets || [];
    const hasGrants = grants && grants.length > 0;
    const hasTickets = tickets.length > 0;

    if (!hasGrants && !hasTickets) {
      libEl.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 2.5rem; background: #ffffff; border: 1px dashed var(--border-color); border-radius: var(--radius-lg);">
          <div style="font-weight: 700; color: var(--navy-dark); font-size: 1.05rem; margin-bottom: 0.25rem;">Your library is empty</div>
          <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 1rem;">Enroll in courses, cohorts, or purchase event tickets to see them here.</div>
          <button class="btn btn-primary btn-sm" onclick="window.switchDashboardView('browse')">Explore Courses &amp; Events</button>
        </div>
      `;
      return;
    }

    const ticketCards = tickets.map(t => `
      <div class="card" style="border-left: 4px solid var(--blue-primary);">
        <div class="card-header">
          <div>
            <span class="badge-role badge-student">EVENT TICKET (${t.quantity || 1}x)</span>
            <h4 class="card-title" style="margin-top: 0.35rem; font-size: 1rem;">${escapeHtml(t.item_title)}</h4>
          </div>
        </div>
        <div class="card-body">
          <div style="font-size: 0.82rem; color: var(--navy-dark); font-weight: 700; font-family: var(--font-mono); margin-bottom: 0.35rem;">Ticket Code: ${escapeHtml(t.ticket_code)}</div>
          <div style="font-size: 0.78rem; color: var(--text-secondary);">Ref: ${escapeHtml(t.reference)}</div>
          ${t.venue_address ? `<div style="font-size: 0.78rem; color: var(--text-secondary); margin-top: 0.2rem;">Venue: ${escapeHtml(t.venue_address)}</div>` : ''}
        </div>
        <div class="card-footer">
          <a href="${t.item_type === 'cohort' ? `/cohort.html?id=${encodeURIComponent(t.item_id)}` : `/meet.html?id=${encodeURIComponent(t.item_id)}`}" class="btn btn-secondary btn-sm" style="width: 100%;">View Event Pass</a>
        </div>
      </div>
    `).join('');

    const grantCards = (grants || []).map(g => `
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

    libEl.innerHTML = ticketCards + grantCards;
  } catch (err) {
    libEl.innerHTML = `<div style="color: var(--text-muted); padding: 1.5rem;">Library items and tickets will appear here upon enrollment.</div>`;
  }
}

let allBillingTransactions = [];
let billingControlsBound = false;

function renderFilteredBillingTable() {
  const listEl = document.getElementById('billing-history-list');
  if (!listEl) return;

  const query = (document.getElementById('billing-search-input')?.value || '').trim().toLowerCase();
  const typeFilter = (document.getElementById('billing-filter-type')?.value || 'all').toLowerCase();

  const filtered = allBillingTransactions.filter(tx => {
    if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
    if (query) {
      const hay = `${tx.reference} ${tx.categoryLabel} ${tx.description} ${tx.status} ${(tx.amount_kobo / 100)}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 2rem;">No matching transactions found.</td></tr>`;
    return;
  }

  listEl.innerHTML = filtered.map(tx => {
    const isCredit = tx.direction === 'credit';
    const amtFormatted = `₦${(tx.amount_kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const dateText = tx.created_at ? new Date(tx.created_at).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
    const statusOk = ['completed', 'success', 'paid'].includes((tx.status || '').toLowerCase());
    return `
      <tr>
        <td style="font-size: 0.82rem; color: var(--text-secondary); white-space: nowrap;">${escapeHtml(dateText)}</td>
        <td><code style="font-family: var(--font-mono); font-size: 0.8rem; background: #f1f5f9; padding: 0.2rem 0.45rem; border-radius: 6px; color: var(--navy-dark); font-weight: 700;">${escapeHtml(tx.reference)}</code></td>
        <td><span class="badge-role ${isCredit ? 'badge-student' : 'badge-host'}" style="font-size: 0.72rem;">${escapeHtml(tx.categoryLabel || tx.type.toUpperCase())}</span></td>
        <td style="font-size: 0.85rem; color: var(--navy-dark); max-width: 280px;">${escapeHtml(tx.description)}</td>
        <td style="font-weight: 800; color: ${isCredit ? '#059669' : 'var(--navy-dark)'}; white-space: nowrap;">${isCredit ? '+' : '-'}${amtFormatted}</td>
        <td><span class="badge-role ${statusOk ? 'badge-student' : 'badge-host'}">${escapeHtml((tx.status || 'completed').toUpperCase())}</span></td>
      </tr>
    `;
  }).join('');
}

function exportBillingCsv() {
  const query = (document.getElementById('billing-search-input')?.value || '').trim().toLowerCase();
  const typeFilter = (document.getElementById('billing-filter-type')?.value || 'all').toLowerCase();

  const filtered = allBillingTransactions.filter(tx => {
    if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
    if (query) {
      const hay = `${tx.reference} ${tx.categoryLabel} ${tx.description} ${tx.status} ${(tx.amount_kobo / 100)}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const escapeCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = ['Date', 'Reference', 'Type', 'Direction', 'Description', 'Amount (NGN)', 'Status'];
  const rows = filtered.map(tx => [
    tx.created_at ? new Date(tx.created_at).toISOString() : '',
    tx.reference,
    tx.categoryLabel || tx.type,
    tx.direction,
    tx.description,
    ((tx.amount_kobo || 0) / 100).toFixed(2),
    tx.status
  ]);

  const csvContent = '\uFEFF' + [headers, ...rows].map(r => r.map(escapeCsv).join(',')).join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rimostage-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function loadBillingData() {
  const listEl = document.getElementById('billing-history-list');
  if (!listEl || !currentUser) return;

  if (!billingControlsBound) {
    billingControlsBound = true;
    document.getElementById('billing-search-input')?.addEventListener('input', renderFilteredBillingTable);
    document.getElementById('billing-filter-type')?.addEventListener('change', renderFilteredBillingTable);
    document.getElementById('btn-export-billing-csv')?.addEventListener('click', exportBillingCsv);
  }

  listEl.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">Loading all wallet &amp; payment history...</td></tr>`;

  try {
    const { data } = await apiFetch(`/api/billing/history?userId=${encodeURIComponent(currentUser.user.id)}`);
    allBillingTransactions = data?.transactions || [];
    renderFilteredBillingTable();
  } catch (err) {
    listEl.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">Could not load billing history: ${escapeHtml(err.message)}</td></tr>`;
  }
}

// --- 11. ACCOUNT & SETTINGS MANAGER ---
function setupSettingsManager() {
  const form = document.getElementById('profile-settings-form');
  const alertEl = document.getElementById('settings-alert');
  const avatarFileInput = document.getElementById('settings-avatar-file');
  const avatarUrlInput = document.getElementById('settings-avatar');
  const avatarStatus = document.getElementById('settings-avatar-upload-status');
  const avatarPreview = document.getElementById('settings-avatar-preview');

  const updatePreview = (url) => {
    if (!avatarPreview) return;
    const name = document.getElementById('settings-fullname')?.value.trim() || currentUser?.profile?.full_name || 'U';
    if (url && url.trim()) {
      avatarPreview.innerHTML = `<img src="${escapeHtml(url.trim())}" alt="Avatar">`;
    } else {
      avatarPreview.textContent = name.substring(0, 2).toUpperCase();
    }
  };

  if (avatarUrlInput) {
    avatarUrlInput.addEventListener('input', () => updatePreview(avatarUrlInput.value));
  }

  if (avatarFileInput) {
    avatarFileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const url = await uploadImageFile(file, avatarStatus);
        if (avatarUrlInput) avatarUrlInput.value = url;
        updatePreview(url);
      } catch (err) {
        alert(err.message || 'Could not upload profile picture');
      }
    });
  }

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('settings-fullname');
      const remindersCheck = document.getElementById('settings-email-reminders');
      const lowDataCheck = document.getElementById('settings-low-data');
      const btn = document.getElementById('btn-save-settings');

      btn.disabled = true;
      btn.textContent = 'Saving Settings...';

      try {
        const sb = await getSupabase();
        const updatedName = nameInput?.value.trim() || currentUser.profile.full_name;
        const avatarUrl = document.getElementById('settings-avatar')?.value.trim() || '';
        const bio = document.getElementById('settings-bio')?.value.trim() || '';

        // Update profile
        await sb.from('profiles').upsert({
          id: currentUser.user.id,
          full_name: updatedName,
          email: currentUser.user.email,
          avatar_url: avatarUrl,
          bio: bio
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
        currentUser.profile.avatar_url = avatarUrl;
        currentUser.profile.bio = bio;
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
  const avatarInput = document.getElementById('settings-avatar');
  const bioInput = document.getElementById('settings-bio');
  const remindersCheck = document.getElementById('settings-email-reminders');
  const lowDataCheck = document.getElementById('settings-low-data');
  const avatarPreview = document.getElementById('settings-avatar-preview');

  if (nameInput) nameInput.value = currentUser?.profile?.full_name || '';
  if (emailInput) emailInput.value = currentUser?.user?.email || '';
  if (avatarInput) avatarInput.value = currentUser?.profile?.avatar_url || '';
  if (bioInput) bioInput.value = currentUser?.profile?.bio || '';

  if (avatarPreview) {
    const avUrl = currentUser?.profile?.avatar_url;
    const nm = currentUser?.profile?.full_name || currentUser?.user?.email || 'U';
    if (avUrl) {
      avatarPreview.innerHTML = `<img src="${escapeHtml(avUrl)}" alt="Avatar">`;
    } else {
      avatarPreview.textContent = nm.substring(0, 2).toUpperCase();
    }
  }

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
  const bannerFileInput = document.getElementById('course-banner-file');
  const bannerStatus = document.getElementById('course-banner-status');
  const bannerUrlInput = document.getElementById('course-banner-url');
  const galleryFilesInput = document.getElementById('course-gallery-files');
  const galleryStatus = document.getElementById('course-gallery-status');
  let uploadedCourseGallery = [];

  if (bannerFileInput) {
    bannerFileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const url = await uploadImageFile(file, bannerStatus);
        if (bannerUrlInput) bannerUrlInput.value = url;
      } catch (err) {
        alert(err.message);
      }
    });
  }

  if (galleryFilesInput) {
    galleryFilesInput.addEventListener('change', async (e) => {
      uploadedCourseGallery = await uploadMultipleImages(e.target.files, galleryStatus);
    });
  }

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (currentRole !== 'host') {
        alert('Only Instructors can publish courses. Please sign up as an Instructor.');
        window.location.href = '/login.html?mode=signup&role=host';
        return;
      }
      const title = document.getElementById('course-title').value.trim();
      const desc = document.getElementById('course-desc').value.trim();
      const price = parseFloat(document.getElementById('course-price').value || 0) || 0;
      const priceKobo = Math.round(price * 100);
      const bannerUrl = bannerUrlInput?.value.trim() || null;
      const btn = document.getElementById('btn-submit-course');

      btn.disabled = true;
      btn.textContent = 'Publishing Course...';

      try {
        const { res, data } = await apiFetch('/api/courses/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            description: desc,
            price,
            priceKobo,
            bannerUrl,
            galleryImages: uploadedCourseGallery,
            hostId: currentUser?.user?.id
          })
        });

        if (res.ok && data.success && data.course) {
          form.reset();
          uploadedCourseGallery = [];
          if (bannerStatus) bannerStatus.textContent = 'No file selected';
          window.closeCreateCourseModal?.();
          window.location.href = `course.html?id=${encodeURIComponent(data.course.id)}`;
          return;
        }
        throw new Error(data?.error || 'Failed to create course');
      } catch (err) {
        try {
          const sb = await getSupabase();
          const { data, error } = await sb.from('courses').insert({
            title,
            description: desc,
            price,
            price_kobo: priceKobo,
            banner_url: bannerUrl,
            gallery_images: uploadedCourseGallery,
            host_id: currentUser?.user?.id
          }).select().single();

          if (error) throw error;

          form.reset();
          uploadedCourseGallery = [];
          window.closeCreateCourseModal?.();
          window.location.href = `course.html?id=${encodeURIComponent(data.id)}`;
        } catch (sbErr) {
          alert('Could not create course: ' + (err.message || sbErr.message));
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Publish Course';
      }
    });
  }
}

// Global modal triggers (guarded for Hosts only)
window.openCreateCourseModal = function() {
  if (currentRole !== 'host') {
    window.location.href = '/login.html?mode=signup&role=host';
    return;
  }
  const m = document.getElementById('modal-create-course');
  if (m) m.classList.add('active');
};
window.closeCreateCourseModal = function() {
  const m = document.getElementById('modal-create-course');
  if (m) m.classList.remove('active');
};

// Global Wallet modal triggers
window.openWalletModal = function() {
  const m = document.getElementById('modal-wallet');
  if (m) m.classList.add('active');
  loadWalletData();
};
window.closeWalletModal = function() {
  const m = document.getElementById('modal-wallet');
  if (m) m.classList.remove('active');
};

// --- 10. UNIFIED WALLET MANAGER ---
let currentWalletBalanceKobo = 0;
let isWalletHidden = localStorage.getItem('rimostage_wallet_hidden') === 'true';

// Global Wallet Eye Toggle
window.toggleWalletVisibility = function(e) {
  if (e) {
    e.stopPropagation();
    e.preventDefault();
  }
  isWalletHidden = !isWalletHidden;
  localStorage.setItem('rimostage_wallet_hidden', isWalletHidden ? 'true' : 'false');
  updateWalletDisplays();
};

function formatPriceCompact(naira) {
  if (naira >= 1_000_000_000) {
    return `₦${(naira / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  }
  if (naira >= 1_000_000) {
    return `₦${(naira / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (naira >= 100_000) {
    return `₦${(naira / 1_000).toFixed(0)}k`;
  }
  return `₦${naira.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function updateWalletDisplays() {
  const nairaVal = currentWalletBalanceKobo / 100;
  const fullFormatted = `₦${nairaVal.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const displayVal = isWalletHidden ? '••••••' : fullFormatted;
  const compactVal = isWalletHidden ? '••••••' : formatPriceCompact(nairaVal);

  // Update text everywhere
  document.querySelectorAll('.wallet-balance-display').forEach(el => {
    el.textContent = displayVal;
  });

  const sidebarPill = document.getElementById('sidebar-wallet-pill');
  if (sidebarPill) {
    sidebarPill.textContent = compactVal;
    sidebarPill.title = fullFormatted;
  }

  const walletCardBal = document.getElementById('wallet-view-balance-text');
  if (walletCardBal) walletCardBal.textContent = displayVal;

  const modalBal = document.getElementById('modal-wallet-balance-text');
  if (modalBal) modalBal.textContent = displayVal;

  // Update eye icons
  const openEyeSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
  const closedEyeSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;

  document.querySelectorAll('.wallet-eye-toggle-btn').forEach(btn => {
    btn.innerHTML = isWalletHidden ? closedEyeSvg : openEyeSvg;
    btn.title = isWalletHidden ? 'Show Wallet Balance' : 'Hide Wallet Balance';
    btn.setAttribute('aria-label', isWalletHidden ? 'Show Wallet Balance' : 'Hide Wallet Balance');
  });
}

export async function loadWalletData() {
  if (!currentUser) return;
  try {
    const apiBase = getApiBaseUrl();
    const res = await fetch(`${apiBase}/api/wallet/balance?userId=${encodeURIComponent(currentUser.user.id)}`);
    if (res.ok) {
      const data = await res.json();
      currentWalletBalanceKobo = data.balanceKobo || 0;
      updateWalletDisplays();
    }

    await loadWalletTransactions();
  } catch (err) {
    console.warn('Could not load wallet data:', err);
  }
}

async function loadWalletTransactions() {
  const listEl = document.getElementById('wallet-transactions-list');
  if (!listEl || !currentUser) return;

  try {
    const apiBase = getApiBaseUrl();
    const res = await fetch(`${apiBase}/api/wallet/transactions?userId=${encodeURIComponent(currentUser.user.id)}`);
    if (res.ok) {
      const data = await res.json();
      const txs = data.transactions || [];
      if (txs.length === 0) {
        listEl.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">No wallet transactions recorded yet.</td></tr>`;
        return;
      }

      listEl.innerHTML = txs.map(tx => {
        const amtKobo = tx.amount_kobo || tx.amountKobo || 0;
        const isCredit = ['deposit', 'earning', 'refund'].includes(tx.type);
        const amtDisplay = `${isCredit ? '+' : '-'} ₦${(amtKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;
        const typeBadge = isCredit ? 'badge-student' : 'badge-host';
        const dateStr = tx.created_at ? new Date(tx.created_at).toLocaleString() : new Date().toLocaleString();
        const txJsonStr = encodeURIComponent(JSON.stringify(tx));

        return `
          <tr>
            <td><span class="badge-role ${typeBadge}" style="font-size: 0.72rem; text-transform: uppercase;">${escapeHtml(tx.type)}</span></td>
            <td style="font-size: 0.85rem; font-weight: 600; color: var(--navy-dark);">${escapeHtml(tx.description || tx.reference || 'Wallet Activity')}</td>
            <td style="font-size: 0.85rem; font-weight: 700; color: ${isCredit ? '#059669' : '#dc2626'};">${amtDisplay}</td>
            <td style="font-size: 0.78rem; color: var(--text-muted);">${escapeHtml(tx.status || 'completed')}</td>
            <td style="font-size: 0.78rem; color: var(--text-muted);">${dateStr}</td>
            <td>
              <button class="btn btn-secondary btn-sm" onclick="window.openWalletReceipt('${txJsonStr}')" style="font-size: 0.72rem; padding: 0.25rem 0.65rem; font-weight: 700; white-space: nowrap;">
                 Receipt
              </button>
            </td>
          </tr>
        `;
      }).join('');
    }
  } catch (err) {
    listEl.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">Could not load transaction ledger.</td></tr>`;
  }
}

function setupWalletManager() {
  // Preset buttons
  document.querySelectorAll('.wallet-preset-btn').forEach(btn => {
    btn.onclick = () => {
      const input = document.getElementById('wallet-deposit-amount');
      if (input) input.value = btn.dataset.amt;
      const modalInput = document.getElementById('modal-deposit-amount');
      if (modalInput) modalInput.value = btn.dataset.amt;
    };
  });

  // Modal deposit form
  const modalDepositForm = document.getElementById('form-modal-wallet-deposit');
  if (modalDepositForm) {
    modalDepositForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const amtInput = document.getElementById('modal-deposit-amount');
      const amtNGN = parseFloat(amtInput?.value || 0);
      if (!amtNGN || amtNGN <= 0) {
        alert('Please enter a valid deposit amount in ₦');
        return;
      }

      const btn = document.getElementById('btn-modal-deposit-submit');
      btn.disabled = true;
      btn.textContent = 'Processing Deposit...';

      try {
        const apiBase = getApiBaseUrl();
        const res = await fetch(`${apiBase}/api/wallet/deposit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: currentUser.user.id,
            amountNGN: amtNGN,
            description: 'Direct Wallet Deposit'
          })
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Deposit failed');
        }

        alert(`Celebrate Deposit of ₦${amtNGN.toLocaleString('en-NG', { minimumFractionDigits: 2 })} successful!`);
        modalDepositForm.reset();
        window.closeWalletModal();
        await loadWalletData();
      } catch (err) {
        alert(err.message || 'Deposit error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Deposit Funds';
      }
    });
  }

  // Panel Deposit form (View)
  const depositForm = document.getElementById('form-wallet-deposit');
  if (depositForm) {
    depositForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const amtInput = document.getElementById('wallet-deposit-amount');
      const amtNGN = parseFloat(amtInput?.value || 0);
      if (!amtNGN || amtNGN <= 0) {
        alert('Please enter a valid deposit amount in ₦');
        return;
      }

      const btn = document.getElementById('btn-wallet-deposit-submit');
      btn.disabled = true;
      btn.textContent = 'Processing Deposit...';

      try {
        const apiBase = getApiBaseUrl();
        const res = await fetch(`${apiBase}/api/wallet/deposit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: currentUser.user.id,
            amountNGN: amtNGN,
            description: 'Direct Wallet Deposit'
          })
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Deposit failed');
        }

        alert(`Celebrate Deposit of ₦${amtNGN.toLocaleString('en-NG', { minimumFractionDigits: 2 })} successful!`);
        depositForm.reset();
        await loadWalletData();
      } catch (err) {
        alert(err.message || 'Deposit error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Deposit Funds';
      }
    });
  }

  // Withdraw form
  const withdrawForm = document.getElementById('form-wallet-withdraw');
  if (withdrawForm) {
    withdrawForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const amtInput = document.getElementById('wallet-withdraw-amount');
      const bankInput = document.getElementById('wallet-withdraw-bank');
      const accNumInput = document.getElementById('wallet-withdraw-acc-num');
      const accNameInput = document.getElementById('wallet-withdraw-acc-name');

      const amtNGN = parseFloat(amtInput?.value || 0);
      const bankName = bankInput?.value.trim();
      const accountNumber = accNumInput?.value.trim();
      const accountName = accNameInput?.value.trim();

      if (!amtNGN || amtNGN <= 0) {
        alert('Please enter a withdrawal amount in ₦');
        return;
      }
      if (!bankName || !accountNumber || !accountName) {
        alert('Please enter complete bank payout details');
        return;
      }

      const btn = document.getElementById('btn-wallet-withdraw-submit');
      btn.disabled = true;
      btn.textContent = 'Submitting Request...';

      try {
        const apiBase = getApiBaseUrl();
        const res = await fetch(`${apiBase}/api/wallet/withdraw`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: currentUser.user.id,
            amountNGN: amtNGN,
            bankName,
            accountNumber,
            accountName
          })
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Withdrawal request failed');
        }

        alert(`✓ Payout request for ₦${amtNGN.toLocaleString('en-NG', { minimumFractionDigits: 2 })} submitted successfully! Funds will be routed to ${bankName} (${accountNumber}).`);
        withdrawForm.reset();
        await loadWalletData();
      } catch (err) {
        alert(err.message || 'Withdrawal error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Request Withdrawal';
      }
    });
  }
}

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

  // Format / Venue toggle & Banner / Gallery uploads for Cohorts
  const cohortFormatSel = document.getElementById('cohort-form-format');
  const cohortVenueGroup = document.getElementById('cohort-form-venue-group');
  const cohortBannerFile = document.getElementById('cohort-banner-file');
  const cohortBannerStatus = document.getElementById('cohort-banner-status');
  const cohortBannerUrl = document.getElementById('cohort-form-banner-url');
  const cohortGalleryFiles = document.getElementById('cohort-gallery-files');
  const cohortGalleryStatus = document.getElementById('cohort-gallery-status');
  let uploadedCohortGallery = [];

  cohortFormatSel?.addEventListener('change', () => {
    if (cohortVenueGroup) {
      cohortVenueGroup.style.display = (cohortFormatSel.value === 'in_person' || cohortFormatSel.value === 'hybrid') ? 'block' : 'none';
    }
  });

  cohortBannerFile?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await uploadImageFile(file, cohortBannerStatus);
      if (cohortBannerUrl) cohortBannerUrl.value = url;
    } catch (err) {
      alert(err.message);
    }
  });

  cohortGalleryFiles?.addEventListener('change', async (e) => {
    uploadedCohortGallery = await uploadMultipleImages(e.target.files, cohortGalleryStatus);
  });

  // Create Cohort Form Submission
  const createForm = document.getElementById('form-create-cohort');
  createForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (currentRole !== 'host') {
      alert('Only Instructors can create cohorts or inner circles. Please sign up as an Instructor.');
      window.location.href = '/login.html?mode=signup&role=host';
      return;
    }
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
    const eventFormat = cohortFormatSel?.value || 'online';
    const venueAddress = document.getElementById('cohort-form-venue')?.value.trim() || '';
    const bannerUrl = cohortBannerUrl?.value.trim() || null;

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
          eventFormat,
          venueAddress,
          bannerUrl,
          galleryImages: uploadedCohortGallery,
          hostId: currentUser?.user?.id,
          hostName: currentUser?.profile?.full_name || currentUser?.user?.email?.split('@')[0]
        })
      });

      if (!res.ok) throw new Error(data.error || 'Failed to create cohort');

      alert(`Cohort "${title}" created successfully! Opening your dedicated cohort page...`);
      createForm.reset();
      uploadedCohortGallery = [];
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
        <div class="cohort-card" style="cursor: pointer; transition: transform 0.15s ease;" onclick="if (!event.target.closest('button') && !event.target.closest('a')) window.location.href='cohort.html?id=${encodeURIComponent(c.id)}'">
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

// Global modal triggers for cohorts (guarded for Hosts only)
window.openCreateCohortModal = function() {
  if (currentRole !== 'host') {
    window.location.href = '/login.html?mode=signup&role=host';
    return;
  }
  const m = document.getElementById('modal-create-cohort');
  if (m) m.classList.add('active');
};
window.closeCreateCohortModal = function() {
  const m = document.getElementById('modal-create-cohort');
  if (m) m.classList.remove('active');
};

// --- 12. HOST PAYOUT & PAYSTACK AUTOMATED SETTLEMENT ---
async function setupHostPayoutSettings() {
  const form = document.getElementById('host-payout-form');
  const bankSelect = document.getElementById('payout-bank-select');
  const accountInput = document.getElementById('payout-account-number');
  const verifyBtn = document.getElementById('btn-verify-bank');
  const saveBtn = document.getElementById('btn-save-payout');
  const nameBox = document.getElementById('payout-account-name-container');
  const nameDisplay = document.getElementById('payout-account-name-display');
  const alertEl = document.getElementById('payout-alert');
  const statusBadge = document.getElementById('payout-status-badge');

  if (!form || !bankSelect) return;

  let verifiedAccountName = '';

  // 1. Populate banks list
  try {
    const { data } = await apiFetch('/api/payouts/banks');
    if (data?.banks && Array.isArray(data.banks)) {
      bankSelect.innerHTML = `<option value="">Select your settlement bank...</option>` +
        data.banks.map(b => `<option value="${escapeHtml(b.code)}" data-bank-name="${escapeHtml(b.name)}">${escapeHtml(b.name)}</option>`).join('');
    }
  } catch (_) {}

  // 2. Fetch existing payout settings if connected
  if (currentUser?.user?.id) {
    try {
      const { data } = await apiFetch(`/api/payouts/settings/${currentUser.user.id}`);
      if (data?.connected && data.settings) {
        if (statusBadge) {
          statusBadge.textContent = 'CONNECTED & ACTIVE (T+1)';
          statusBadge.className = 'badge-role badge-student';
        }
        if (accountInput) accountInput.value = data.settings.account_number;
        if (bankSelect && data.settings.bank_code) bankSelect.value = data.settings.bank_code;
        if (nameBox && nameDisplay) {
          nameBox.style.display = 'block';
          nameDisplay.textContent = `${data.settings.account_name} (${data.settings.bank_name})`;
        }
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Update Payout Bank';
        }
      }
    } catch (_) {}
  }

  // 3. Verify Account Number & Bank
  async function triggerVerifyAccount() {
    const bankCode = bankSelect.value;
    const accountNumber = accountInput.value.trim();

    if (!bankCode) {
      showPayoutAlert('Please select your settlement bank first.', true);
      return;
    }
    if (accountNumber.length !== 10) {
      showPayoutAlert('Nigerian bank account numbers must be exactly 10 digits.', true);
      return;
    }

    if (verifyBtn) {
      verifyBtn.disabled = true;
      verifyBtn.textContent = 'Verifying with Bank...';
    }

    try {
      const { res, data } = await apiFetch('/api/payouts/resolve-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountNumber, bankCode })
      });

      if (res.ok && data.valid && data.accountName) {
        verifiedAccountName = data.accountName;
        if (nameBox && nameDisplay) {
          nameBox.style.display = 'block';
          nameDisplay.textContent = verifiedAccountName;
        }
        showPayoutAlert(`Account verified: ${verifiedAccountName}. Ready to connect!`, false);
        if (saveBtn) saveBtn.disabled = false;
      } else {
        throw new Error(data.error || 'Could not verify account name');
      }
    } catch (err) {
      showPayoutAlert(err.message || 'Account resolution failed', true);
      if (nameBox) nameBox.style.display = 'none';
      if (saveBtn) saveBtn.disabled = true;
    } finally {
      if (verifyBtn) {
        verifyBtn.disabled = false;
        verifyBtn.textContent = 'Verify Account Name';
      }
    }
  }

  if (verifyBtn) {
    verifyBtn.addEventListener('click', triggerVerifyAccount);
  }

  // Auto-verify when 10 digits entered and bank selected
  if (accountInput) {
    accountInput.addEventListener('input', () => {
      const val = accountInput.value.replace(/\D/g, '').substring(0, 10);
      accountInput.value = val;
      if (val.length === 10 && bankSelect.value) {
        triggerVerifyAccount();
      }
    });
  }

  // 4. Save Payout Setup
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const bankCode = bankSelect.value;
    const selectedOption = bankSelect.options[bankSelect.selectedIndex];
    const bankName = selectedOption?.dataset?.bankName || selectedOption?.text || 'Bank';
    const accountNumber = accountInput.value.trim();

    if (!verifiedAccountName) {
      await triggerVerifyAccount();
      if (!verifiedAccountName) return;
    }

    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Connecting Bank with Paystack...';
    }

    try {
      const { res, data } = await apiFetch('/api/payouts/setup-subaccount', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId: currentUser?.user?.id,
          businessName: currentUser?.profile?.full_name || 'Rimostage Instructor',
          bankCode,
          bankName,
          accountNumber,
          accountName: verifiedAccountName,
          percentageCharge: 10
        })
      });

      if (res.ok && data.success) {
        showPayoutAlert('Payout bank connected successfully! 90% of all future payments will route directly into your bank account, and 10% platform fee is retained by Rimostage.', false);
        if (statusBadge) {
          statusBadge.textContent = 'CONNECTED & ACTIVE (T+1)';
          statusBadge.className = 'badge-role badge-student';
        }
      } else {
        throw new Error(data.error || 'Failed to connect payout subaccount');
      }
    } catch (err) {
      showPayoutAlert(err.message || 'Could not connect payout bank account', true);
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Connect Payout Bank';
      }
    }
  });

  function showPayoutAlert(msg, isError) {
    if (!alertEl) return;
    alertEl.textContent = msg;
    alertEl.className = isError ? 'alert alert-error' : 'alert alert-success';
    alertEl.style.display = 'block';
  }
}


/* ========================================================
   NOTIFICATION CENTER & WALLET RECEIPTS SYSTEM
   ======================================================== */
let notifPanelOpen = false;
let notifPollInterval = null;

function setupNotificationsManager() {
  loadNotifications();
  // Poll notifications every 45s
  if (notifPollInterval) clearInterval(notifPollInterval);
  notifPollInterval = setInterval(loadNotifications, 45000);

  // Close notifications on outside click
  document.addEventListener('click', (e) => {
    const panel = document.getElementById('notification-panel');
    const btn = document.getElementById('topbar-notif-btn');
    if (panel && btn && notifPanelOpen && !panel.contains(e.target) && !btn.contains(e.target)) {
      panel.style.display = 'none';
      notifPanelOpen = false;
    }
  });
}

window.toggleNotificationPanel = function() {
  const panel = document.getElementById('notification-panel');
  if (!panel) return;
  notifPanelOpen = !notifPanelOpen;
  panel.style.display = notifPanelOpen ? 'block' : 'none';
  if (notifPanelOpen) {
    loadNotifications();
  }
};

window.markAllNotifsRead = async function() {
  if (!currentUser) return;
  const apiBase = getApiBaseUrl();
  try {
    await fetch(`${apiBase}/api/notifications/mark-all-read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: currentUser.user.id })
    });
    document.querySelectorAll('.notif-item.unread').forEach(el => el.classList.remove('unread'));
    updateNotifBadge(0);
  } catch (err) {
    console.warn('Could not mark notifications read:', err);
  }
};

async function loadNotifications() {
  if (!currentUser) return;
  const apiBase = getApiBaseUrl();
  try {
    const resp = await fetch(`${apiBase}/api/notifications?userId=${encodeURIComponent(currentUser.user.id)}&limit=30`);
    if (!resp.ok) return;
    const data = await resp.json();
    renderNotifications(data.notifications || []);
    updateNotifBadge(data.unreadCount || 0);
  } catch (err) {
    console.warn('Failed to load notifications:', err);
  }
}

function updateNotifBadge(count) {
  const badge = document.getElementById('notif-unread-badge');
  if (!badge) return;
  if (count > 0) {
    badge.textContent = count > 99 ? '99+' : count;
    badge.style.display = 'block';
  } else {
    badge.style.display = 'none';
  }
}

function renderNotifications(notifs) {
  const listEl = document.getElementById('notif-list');
  const emptyEl = document.getElementById('notif-empty');
  if (!listEl) return;

  if (notifs.length === 0) {
    listEl.innerHTML = '';
    if (emptyEl) {
      emptyEl.style.display = 'block';
      listEl.appendChild(emptyEl);
    }
    return;
  }

  if (emptyEl) emptyEl.style.display = 'none';
  const iconMap = {
    enrollment: '',
    payment: '',
    meet_reminder: '',
    cohort_update: '',
    announcement: '',
    wallet: '',
    default: ''
  };

  listEl.innerHTML = notifs.map(n => {
    const icon = iconMap[n.type] || iconMap.default;
    const timeAgo = formatNotifTime(new Date(n.created_at || Date.now()));
    const unreadClass = n.is_read ? '' : 'unread';
    const clickHandler = n.link_url ? `onclick="window.location.href='${n.link_url}'"` : '';

    return `
      <div class="notif-item ${unreadClass}" data-id="${n.id}" ${clickHandler}>
        <div class="notif-icon">${icon}</div>
        <div class="notif-body">
          <div class="notif-title">${escapeHtml(n.title)}</div>
          ${n.body ? `<div class="notif-desc">${escapeHtml(n.body)}</div>` : ''}
          <div class="notif-time">${timeAgo}</div>
        </div>
      </div>
    `;
  }).join('');
}

function formatNotifTime(date) {
  const now = new Date();
  const diffSec = Math.floor((now - date) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return date.toLocaleDateString('en-NG', { day: 'numeric', month: 'short' });
}

// ===== WALLET PRINTABLE RECEIPT GENERATOR =====
window.openWalletReceipt = function(txJsonEncoded) {
  try {
    const tx = JSON.parse(decodeURIComponent(txJsonEncoded));
    const name = currentUser?.profile?.full_name || currentUser?.user?.email?.split('@')[0] || 'Valued Learner';
    const email = currentUser?.user?.email || '';
    const amtKobo = tx.amount_kobo || tx.amountKobo || (tx.amount ? Math.round(parseFloat(tx.amount) * 100) : 0);

    const query = new URLSearchParams({
      amount: String(amtKobo),
      type: tx.type || 'transaction',
      ref: tx.reference || tx.id || ('TX-' + Date.now()),
      name,
      email,
      desc: tx.description || tx.type || 'Rimostage Wallet Transaction',
      date: tx.created_at || new Date().toISOString()
    });

    window.open(`receipt.html?${query.toString()}`, '_blank', 'width=740,height=820');
  } catch (err) {
    console.error('Could not generate receipt:', err);
    alert('Unable to load receipt details.');
  }
};
