/**
 * Ticket Viewer, Payment Confirmation Polling & Find-My-Ticket Controller (E2)
 */
function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function pollForWebhookTickets(reference) {
  const titleEl = document.getElementById('ticket-loading-title');
  const subEl = document.getElementById('ticket-loading-sub');
  if (titleEl) titleEl.textContent = 'Confirming your payment...';
  if (subEl) subEl.textContent = 'Waiting for Paystack webhook confirmation. This usually takes a few seconds.';

  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      const res = await fetch(`/api/tickets/by-reference/${encodeURIComponent(reference)}`);
      const data = await res.json();
      if (data.status === 'issued' && data.tickets?.length > 0) {
        return data.tickets[0].view_token || data.tickets[0].ticket_code;
      }
      if (data.status === 'failed') {
        throw new Error('Payment was not completed. Please try again.');
      }
    } catch (err) {
      if (attempt === 14) throw err;
    }
    await new Promise(r => setTimeout(r, 2000));
  }
  throw new Error('Payment is still confirming. Use "Find My Ticket" below with your checkout email in a moment.');
}

async function initTicketPage() {
  const params = new URLSearchParams(window.location.search);
  let code = params.get('token') || params.get('code');
  const verifyRef = params.get('verifyRef') || params.get('reference') || params.get('trxref');
  const autoJoin = params.get('join') === '1';

  const loadingEl = document.getElementById('ticket-loading');
  const errorEl = document.getElementById('ticket-error');
  const cardEl = document.getElementById('ticket-card');

  document.getElementById('form-find-my-ticket')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('find-ticket-email')?.value.trim();
    const resBox = document.getElementById('find-ticket-results');
    if (!email || !resBox) return;
    resBox.innerHTML = '<div style="font-size:0.84rem; color:var(--text-muted);">Searching...</div>';
    const r = await fetch('/api/tickets/find-by-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const d = await r.json();
    const list = d.tickets || [];
    resBox.innerHTML = list.length === 0
      ? '<div style="font-size:0.84rem; color:var(--text-muted);">No tickets found for that email.</div>'
      : list.map(t => `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:0.6rem 0; border-bottom:1px solid var(--border-color); font-size:0.84rem;">
          <div><strong>${escapeHtml(t.item_title)}</strong><br><span style="color:var(--text-muted);">${escapeHtml(t.ticket_code)} • ${escapeHtml(t.tier_name || 'General')}</span></div>
          <a href="/ticket.html?token=${encodeURIComponent(t.view_token || t.ticket_code)}" class="btn btn-primary btn-sm">Open</a>
        </div>
      `).join('');
  });

  try {
    if (!code && verifyRef) {
      code = await pollForWebhookTickets(verifyRef);
    }

    if (!code) {
      loadingEl.style.display = 'none';
      errorEl.style.display = 'block';
      return;
    }

    const res = await fetch(`/api/tickets/by-code/${encodeURIComponent(code)}`);
    const data = await res.json();
    if (!res.ok || !data.ticket) throw new Error(data.error || 'Ticket not found.');

    const { ticket, event } = data;
    loadingEl.style.display = 'none';
    cardEl.style.display = 'block';

    document.getElementById('ticket-tier-badge').textContent = ticket.tier_name || 'General';
    const statusBadge = document.getElementById('ticket-status-badge');
    statusBadge.textContent = String(ticket.status || 'valid').toUpperCase();
    if (ticket.status === 'used') {
      statusBadge.style.background = 'rgba(217, 119, 6, 0.14)';
      statusBadge.style.color = '#d97706';
    } else if (ticket.status === 'refunded' || ticket.status === 'cancelled') {
      statusBadge.style.background = 'rgba(220, 38, 38, 0.12)';
      statusBadge.style.color = '#dc2626';
    }

    document.getElementById('ticket-event-title').textContent = ticket.item_title || event?.title || 'Rimostage Event';
    if (ticket.scheduled_at || event?.starts_at) {
      document.getElementById('ticket-event-date').textContent = new Date(ticket.scheduled_at || event.starts_at).toLocaleString();
    }
    if (ticket.venue_address || event?.venue_address || event?.venue_name) {
      const venueEl = document.getElementById('ticket-event-venue');
      venueEl.style.display = 'block';
      venueEl.textContent = `Venue: ${ticket.venue_address || [event?.venue_name, event?.venue_address].filter(Boolean).join(' - ')}`;
    }

    document.getElementById('ticket-code-label').textContent = ticket.ticket_code;
    document.getElementById('ticket-holder-label').textContent = `${ticket.buyer_name || 'Guest'} (${ticket.buyer_email || ''})`;

    const qrBox = document.getElementById('ticket-qr-box');
    if (qrBox && window.QRCode) {
      qrBox.innerHTML = '';
      new window.QRCode(qrBox, {
        text: ticket.qr_code || ticket.ticket_code,
        width: 180,
        height: 180,
        colorDark: '#050d21',
        colorLight: '#ffffff'
      });
    }

    const joinBtn = document.getElementById('btn-join-online-ticket');
    if (ticket.join_token && ticket.status !== 'refunded' && ticket.status !== 'cancelled' && joinBtn) {
      joinBtn.style.display = 'inline-flex';
      const triggerJoin = async () => {
        joinBtn.disabled = true;
        joinBtn.textContent = 'Connecting...';
        try {
          const jRes = await fetch(`/api/tickets/join/${encodeURIComponent(ticket.join_token)}`);
          const jData = await jRes.json();
          if (!jRes.ok) throw new Error(jData.error || 'Cannot join room');
          sessionStorage.setItem('rimostage_guest_name', jData.displayName || 'Ticket Holder');
          window.location.href = `/room.html?eventId=${encodeURIComponent(jData.event.id)}&room=${encodeURIComponent(jData.roomName)}`;
        } catch (err) {
          alert(err.message);
          joinBtn.disabled = false;
          joinBtn.textContent = 'Join Live Online Event';
        }
      };
      joinBtn.addEventListener('click', triggerJoin);
      if (autoJoin) triggerJoin();
    }

    document.getElementById('btn-print-ticket')?.addEventListener('click', () => window.print());
  } catch (err) {
    loadingEl.style.display = 'none';
    errorEl.style.display = 'block';
    document.getElementById('ticket-error-msg').textContent = err.message;
  }
}

initTicketPage();
