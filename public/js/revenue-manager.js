/**
 * Host Revenue, Analytics & Sales Management Module (Phase 5-6 Polish)
 * Displays earnings overview, lightweight canvas chart, attendance metrics, replay views, and handles refunds
 */

import { getSupabase, apiFetch } from './supabase.js';

let hostPayments = [];

/**
 * Initialize and load host revenue analytics
 */
export async function loadHostRevenue(hostId) {
  const container = document.getElementById('host-revenue-section');
  if (!container) return;

  try {
    const { res, data } = await apiFetch(`/api/host/revenue/${encodeURIComponent(hostId)}`);

    if (!res.ok) throw new Error(data.error || 'Failed to load revenue metrics');

    hostPayments = data.recentTransactions || [];

    // 1. Render Metrics Cards
    const totalNGN = data.totalRevenueNGN || '0.00';
    const totalSales = data.totalSalesCount || 0;
    const avgSale = totalSales > 0 ? (parseFloat(totalNGN.replace(/,/g, '')) / totalSales).toFixed(2) : '0.00';
    const totalAttendance = data.totalAttendance || 0;
    const totalViews = data.totalReplayViews || 0;

    const elTotalRev = document.getElementById('stat-total-revenue');
    if (elTotalRev) elTotalRev.textContent = '₦' + parseFloat(totalNGN).toLocaleString();

    const elTotalSales = document.getElementById('stat-total-sales');
    if (elTotalSales) elTotalSales.textContent = totalSales.toString();

    const elAvgSale = document.getElementById('stat-avg-sale-label');
    if (elAvgSale) elAvgSale.textContent = 'Avg: ₦' + parseFloat(avgSale).toLocaleString();

    const elAttendees = document.getElementById('stat-total-attendees');
    if (elAttendees) elAttendees.textContent = totalAttendance.toString();

    const elViews = document.getElementById('stat-total-views');
    if (elViews) elViews.textContent = totalViews.toString();

    // 2. Render Revenue Over Time Canvas Chart
    renderRevenueChart('host-revenue-chart', data.timeSeries || []);

    // 3. Render Session Attendance Breakdown
    const attendanceEl = document.getElementById('session-attendance-list');
    if (attendanceEl) {
      const sessions = data.sessionAttendance || [];
      if (sessions.length === 0) {
        attendanceEl.innerHTML = `
          <div style="text-align: center; padding: 1.5rem 0.5rem; color: var(--text-muted); font-size: 0.85rem;">
            No live class sessions held yet.
          </div>
        `;
      } else {
        attendanceEl.innerHTML = sessions.map(s => {
          const dateStr = s.scheduled_at ? new Date(s.scheduled_at).toLocaleDateString() : 'Scheduled';
          return `
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 0.5rem 0.75rem; background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 8px;">
              <div>
                <strong style="color: var(--navy-dark); font-size: 0.85rem;">${escapeHtml(s.title)}</strong>
                <div style="font-size: 0.75rem; color: var(--text-muted);">${dateStr}</div>
              </div>
              <span class="badge-role badge-student" style="font-size: 0.75rem;">${s.attendees} attendee${s.attendees === 1 ? '' : 's'}</span>
            </div>
          `;
        }).join('');
      }
    }

    // 4. Render Replay Views Breakdown
    const replayViewsEl = document.getElementById('replay-views-list');
    if (replayViewsEl) {
      const viewsList = data.replayViews || [];
      if (viewsList.length === 0) {
        replayViewsEl.innerHTML = `
          <div style="text-align: center; padding: 1.5rem 0.5rem; color: var(--text-muted); font-size: 0.85rem;">
            No recordings or uploaded lesson videos available yet.
          </div>
        `;
      } else {
        replayViewsEl.innerHTML = viewsList.map(v => `
          <div style="display: flex; justify-content: space-between; align-items: center; padding: 0.5rem 0.75rem; background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 8px;">
            <div>
              <strong style="color: var(--navy-dark); font-size: 0.85rem;">${escapeHtml(v.title)}</strong>
              <div style="font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase;">${v.type === 'replay' ? 'Live Replay' : 'Lesson Video'}</div>
            </div>
            <span class="badge-role badge-host" style="font-size: 0.75rem;">${v.views} view${v.views === 1 ? '' : 's'}</span>
          </div>
        `).join('');
      }
    }

    // 5. Render Item Breakdown Pills
    const breakdownEl = document.getElementById('revenue-breakdown-list');
    if (breakdownEl) {
      if (!data.breakdownByItem || data.breakdownByItem.length === 0) {
        breakdownEl.innerHTML = '<span style="color: var(--text-muted); font-size: 0.85rem;">No verified item sales recorded yet.</span>';
      } else {
        breakdownEl.innerHTML = data.breakdownByItem.map(item => `
          <div style="background: #ffffff; border: 1px solid var(--border-color); border-radius: 10px; padding: 0.75rem 1rem; display: flex; justify-content: space-between; align-items: center; box-shadow: var(--shadow-sm);">
            <div>
              <strong style="color: var(--navy-dark); font-size: 0.9rem;">${escapeHtml(item.title)}</strong>
              <div style="font-size: 0.75rem; color: var(--text-muted);">${item.count} sale${item.count > 1 ? 's' : ''}</div>
            </div>
            <span style="font-weight: 700; color: var(--blue-primary); font-size: 0.95rem;">₦${(item.revenueKobo / 100).toLocaleString()}</span>
          </div>
        `).join('');
      }
    }

    // 6. Render Buyers & Recent Transactions Table
    const tbody = document.getElementById('host-sales-table-body');
    if (tbody) {
      if (hostPayments.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" style="padding: 2.5rem 1rem; text-align: center; color: var(--text-muted);">
              <div style="display: flex; flex-direction: column; align-items: center; gap: 0.5rem;">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="2" y="5" width="20" height="14" rx="2"></rect>
                  <line x1="2" y1="10" x2="22" y2="10"></line>
                </svg>
                <div style="font-weight: 600; color: var(--navy-dark); font-size: 0.95rem;">No customer transactions found</div>
                <div style="font-size: 0.8rem; max-width: 320px;">When students enroll in paid courses, live sessions or replays via Paystack, records will display here.</div>
              </div>
            </td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = hostPayments.map(p => {
        const buyerName = p.profiles?.full_name || 'Student';
        const buyerEmail = p.profiles?.email || p.customer_email || 'student@email.com';
        const itemTitle = p.metadata?.itemTitle || p.item_type || 'Content';
        const amountDisplay = '₦' + (p.amount_kobo ? (p.amount_kobo / 100).toLocaleString() : (p.amount || '0'));
        const dateDisplay = new Date(p.created_at).toLocaleDateString();

        let statusBadge = '';
        let canRefund = false;

        if (p.status === 'success') {
          statusBadge = '<span class="badge-role badge-student">SUCCESS</span>';
          canRefund = true;
        } else if (p.status === 'refunded') {
          statusBadge = '<span class="badge-role" style="background: rgba(239,68,68,0.15); color: var(--accent-danger);">REFUNDED</span>';
        } else if (p.status === 'failed') {
          statusBadge = '<span class="badge-role" style="background: rgba(239,68,68,0.15); color: var(--accent-danger);">FAILED</span>';
        } else {
          statusBadge = '<span class="badge-role badge-host">PENDING</span>';
        }

        return `
          <tr style="border-bottom: 1px solid var(--border-color);">
            <td style="padding: 1rem 1.25rem; color: var(--text-secondary);">${dateDisplay}</td>
            <td style="padding: 1rem 1.25rem;">
              <strong style="color: var(--navy-dark);">${escapeHtml(buyerName)}</strong>
              <div style="font-size: 0.75rem; color: var(--text-muted);">${escapeHtml(buyerEmail)}</div>
            </td>
            <td style="padding: 1rem 1.25rem; font-weight: 600; color: var(--navy-dark);">${escapeHtml(itemTitle)}</td>
            <td style="padding: 1rem 1.25rem; font-family: var(--font-mono); font-size: 0.75rem; color: var(--text-muted);">${escapeHtml(p.reference)}</td>
            <td style="padding: 1rem 1.25rem; font-weight: 700; color: var(--blue-primary);">${amountDisplay}</td>
            <td style="padding: 1rem 1.25rem;">${statusBadge}</td>
            <td style="padding: 1rem 1.25rem; text-align: right;">
              ${canRefund ? `
                <button class="btn btn-secondary btn-sm" onclick="window.confirmRefund('${p.id}', '${escapeHtml(buyerName)}')">
                  Refund
                </button>
              ` : `
                <span style="font-size: 0.75rem; color: var(--text-muted);">&mdash;</span>
              `}
            </td>
          </tr>
        `;
      }).join('');
    }
  } catch (err) {
    console.error('Error loading host revenue:', err);
  }
}

/**
 * High-DPI Vanilla HTML5 Canvas Line Chart Renderer
 */
function renderRevenueChart(canvasId, timeSeries) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = rect.width || 600;
  const height = 240;

  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.scale(dpr, dpr);

  ctx.clearRect(0, 0, width, height);

  // If timeSeries is empty, generate last 7 days placeholder baseline
  let dataPoints = timeSeries;
  if (!dataPoints || dataPoints.length === 0) {
    const today = new Date();
    dataPoints = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
      dataPoints.push({
        date: d.toISOString().slice(5, 10), // MM-DD
        revenueNGN: 0
      });
    }
  }

  const paddingLeft = 60;
  const paddingRight = 24;
  const paddingTop = 24;
  const paddingBottom = 36;
  const plotWidth = width - paddingLeft - paddingRight;
  const plotHeight = height - paddingTop - paddingBottom;

  const maxVal = Math.max(...dataPoints.map(d => d.revenueNGN), 10000);
  const minVal = 0;

  // Draw Horizontal Grid Lines
  const gridLines = 4;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'right';

  for (let i = 0; i <= gridLines; i++) {
    const val = minVal + (maxVal - minVal) * (i / gridLines);
    const y = paddingTop + plotHeight - (i / gridLines) * plotHeight;

    ctx.beginPath();
    ctx.moveTo(paddingLeft, y);
    ctx.lineTo(width - paddingRight, y);
    ctx.stroke();

    ctx.fillText('₦' + (val >= 1000 ? Math.round(val / 1000) + 'k' : Math.round(val)), paddingLeft - 8, y + 4);
  }

  // Calculate coordinates
  const points = dataPoints.map((d, index) => {
    const x = paddingLeft + (index / (dataPoints.length - 1 || 1)) * plotWidth;
    const y = paddingTop + plotHeight - ((d.revenueNGN - minVal) / (maxVal - minVal)) * plotHeight;
    return { x, y, ...d };
  });

  // Area Fill Gradient (Deep Royal Blue)
  const grad = ctx.createLinearGradient(0, paddingTop, 0, paddingTop + plotHeight);
  grad.addColorStop(0, 'rgba(15, 43, 92, 0.25)');
  grad.addColorStop(1, 'rgba(15, 43, 92, 0.01)');

  ctx.beginPath();
  ctx.moveTo(points[0].x, paddingTop + plotHeight);
  points.forEach(p => ctx.lineTo(p.x, p.y));
  ctx.lineTo(points[points.length - 1].x, paddingTop + plotHeight);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Draw Line
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.strokeStyle = '#0f2b5c';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Draw Data Point Dots & X-axis Labels
  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748b';
  points.forEach((p, idx) => {
    // Dot
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#0f2b5c';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Date label (show every 1st, middle, last or step)
    const label = p.date.length > 5 ? p.date.slice(5) : p.date;
    ctx.fillStyle = '#64748b';
    ctx.fillText(label, p.x, height - 12);
  });
}

/**
 * Handle Host-initiated Refund
 */
export async function executeRefund(paymentId, reason) {
  try {
    const { res, data } = await apiFetch('/api/payments/refund', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ paymentId, reason })
    });

    if (!res.ok) throw new Error(data.error || 'Failed to process refund');

    alert('Refund processed: ' + data.message);
    window.location.reload();
  } catch (err) {
    alert('Refund Error: ' + err.message);
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>'"]/g, tag => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag] || tag));
}
