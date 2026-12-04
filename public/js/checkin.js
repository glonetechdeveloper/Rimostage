/**
 * Host & Door-Staff QR Check-In Scanner + Manual Fallback (E2 Hardened)
 */
import { getCurrentUser } from './supabase.js';

let currentUser = null;
let eventId = null;
let scannerToken = null;
let attendees = [];
let html5Qr = null;
let scanCooldown = false;
let torchOn = false;

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function showResultBanner(resultCode, message) {
  const banner = document.getElementById('checkin-result-banner');
  if (!banner) return;
  banner.style.display = 'block';
  if (resultCode === 'valid') {
    banner.style.background = 'rgba(5, 150, 105, 0.14)';
    banner.style.borderColor = '#059669';
    banner.style.color = '#059669';
  } else if (resultCode === 'already_used') {
    banner.style.background = 'rgba(217, 119, 6, 0.14)';
    banner.style.borderColor = '#d97706';
    banner.style.color = '#d97706';
  } else {
    banner.style.background = 'rgba(220, 38, 38, 0.14)';
    banner.style.borderColor = '#dc2626';
    banner.style.color = '#dc2626';
  }
  banner.textContent = message;
}

async function performCheckin(code) {
  if (!code) return;
  try {
    const res = await fetch('/api/tickets/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        eventId,
        hostId: currentUser?.user?.id || null,
        scannerToken: scannerToken || null
      })
    });
    const data = await res.json();
    if (res.ok && data.checkedIn) {
      showResultBanner('valid', `VALID: Checked In ${data.ticket.buyer_name || 'Guest'} (${data.ticket.ticket_code})`);
      await loadAttendees();
    } else if (data.resultCode === 'already_used' || res.status === 409) {
      showResultBanner('already_used', `ALREADY USED: ${data.error}`);
    } else if (data.resultCode === 'wrong_event') {
      showResultBanner('wrong_event', `WRONG EVENT: ${data.error}`);
    } else {
      showResultBanner('invalid', `INVALID: ${data.error || 'Check-in failed.'}`);
    }
  } catch (err) {
    showResultBanner('invalid', `Network error: ${err.message}`);
  }
}

async function loadAttendees() {
  if (!eventId) return;
  try {
    const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/attendees`);
    const data = await res.json();
    attendees = data.tickets || [];
    renderAttendeesList();
  } catch (err) {
    console.warn('Could not load attendees:', err);
  }
}

function renderAttendeesList() {
  const listEl = document.getElementById('checkin-attendees-list');
  const statsEl = document.getElementById('checkin-stats');
  const query = (document.getElementById('attendee-search-input')?.value || '').trim().toLowerCase();

  const checkedCount = attendees.filter(t => t.status === 'used').length;
  if (statsEl) statsEl.textContent = `${checkedCount} of ${attendees.length} checked in`;

  const filtered = attendees.filter(t => {
    if (!query) return true;
    return [t.ticket_code, t.buyer_name, t.buyer_email, t.tier_name].some(v => String(v || '').toLowerCase().includes(query));
  });

  if (!listEl) return;
  if (filtered.length === 0) {
    listEl.innerHTML = '<div style="color: var(--text-muted); font-size: 0.85rem;">No matching tickets found.</div>';
    return;
  }

  listEl.innerHTML = filtered.map(t => `
    <div style="display:flex; justify-content:space-between; align-items:center; padding:0.65rem 0; border-bottom:1px solid var(--border-color); gap:0.5rem;">
      <div>
        <div style="font-weight:800; font-size:0.88rem; color:var(--navy-dark);">${escapeHtml(t.buyer_name || 'Guest')}</div>
        <div style="font-size:0.76rem; color:var(--text-secondary);">${escapeHtml(t.ticket_code)} • ${escapeHtml(t.tier_name || 'General')}</div>
      </div>
      ${t.status === 'used'
        ? '<span style="font-size:0.72rem; font-weight:800; color:#059669;">Checked In</span>'
        : `<button type="button" class="btn btn-primary btn-sm btn-manual-row-checkin" data-code="${escapeHtml(t.ticket_code)}">Check In</button>`}
    </div>
  `).join('');

  listEl.querySelectorAll('.btn-manual-row-checkin').forEach(btn => {
    btn.addEventListener('click', () => performCheckin(btn.dataset.code));
  });
}

async function initCheckinPage() {
  const params = new URLSearchParams(window.location.search);
  eventId = params.get('eventId');
  scannerToken = params.get('scannerToken');

  if (scannerToken) {
    const vRes = await fetch(`/api/scanners/verify/${encodeURIComponent(scannerToken)}`);
    const vData = await vRes.json();
    if (!vRes.ok || !vData.valid) {
      showResultBanner('invalid', vData.error || 'Invalid door-staff scanner link.');
      return;
    }
    const sub = document.getElementById('checkin-event-subtitle');
    if (sub) sub.textContent = `Door Staff Mode (${vData.staffName}) — Scan QR codes or search manually.`;
  } else {
    currentUser = await getCurrentUser().catch(() => null);
    if (!currentUser) {
      window.location.replace('/login.html');
      return;
    }
  }

  if (!eventId) {
    showResultBanner('invalid', 'No eventId specified in URL.');
    return;
  }

  await loadAttendees();

  document.getElementById('form-manual-checkin')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('manual-code-input');
    const val = input?.value.trim();
    if (val) {
      performCheckin(val);
      input.value = '';
    }
  });

  document.getElementById('attendee-search-input')?.addEventListener('input', renderAttendeesList);

  const startBtn = document.getElementById('btn-start-scanner');
  const stopBtn = document.getElementById('btn-stop-scanner');

  startBtn?.addEventListener('click', async () => {
    if (!window.Html5Qrcode) {
      showResultBanner('invalid', 'QR scanner library failed to load.');
      return;
    }
    try {
      html5Qr = new window.Html5Qrcode('qr-reader');
      await html5Qr.start(
        { facingMode: 'environment' },
        { fps: 12, qrbox: { width: 220, height: 220 }, aspectRatio: 1.0 },
        (decodedText) => {
          if (scanCooldown) return;
          scanCooldown = true;
          performCheckin(decodedText);
          setTimeout(() => { scanCooldown = false; }, 2000);
        }
      );
      startBtn.style.display = 'none';
      stopBtn.style.display = 'inline-flex';
    } catch (err) {
      showResultBanner('invalid', 'Camera access error: ' + err.message);
    }
  });

  stopBtn?.addEventListener('click', async () => {
    if (html5Qr) {
      await html5Qr.stop().catch(() => {});
      startBtn.style.display = 'inline-flex';
      stopBtn.style.display = 'none';
    }
  });
}

initCheckinPage();
