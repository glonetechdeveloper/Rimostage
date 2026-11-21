/**
 * Host Revenue & Sales Management Module (Phase 4: Paystack)
 * Displays earnings overview, buyer attendees list, and handles refunds
 */

import { getSupabase } from './supabase.js';

let hostPayments = [];

/**
 * Initialize and load host revenue analytics
 */
export async function loadHostRevenue(hostId) {
  const container = document.getElementById('host-revenue-section');
  if (!container) return;

  try {
    const res = await fetch(`/api/host/revenue/${encodeURIComponent(hostId)}`);
    const data = await res.json();

    if (!res.ok) throw new Error(data.error || 'Failed to load revenue metrics');

    hostPayments = data.recentTransactions || [];

    // 1. Render Metrics Cards
    const totalNGN = data.totalRevenueNGN || '0.00';
    const totalSales = data.totalSalesCount || 0;
    const avgSale = totalSales > 0 ? (parseFloat(totalNGN.replace(/,/g, '')) / totalSales).toFixed(2) : '0.00';

    document.getElementById('stat-total-revenue').textContent = '₦' + parseFloat(totalNGN).toLocaleString();
    document.getElementById('stat-total-sales').textContent = totalSales.toString();
    document.getElementById('stat-avg-sale').textContent = '₦' + parseFloat(avgSale).toLocaleString();

    // 2. Render Item Breakdown Pills
    const breakdownEl = document.getElementById('revenue-breakdown-list');
    if (breakdownEl) {
      if (!data.breakdownByItem || data.breakdownByItem.length === 0) {
        breakdownEl.innerHTML = '<span style="color: var(--text-muted); font-size: 0.85rem;">No sales recorded yet.</span>';
      } else {
        breakdownEl.innerHTML = data.breakdownByItem.map(item => `
          <div style="background: #ffffff; border: 1px solid var(--border-color); border-radius: 10px; padding: 0.75rem 1rem; display: flex; justify-content: space-between; align-items: center;">
            <div>
              <strong style="color: var(--navy-dark); font-size: 0.9rem;">${escapeHtml(item.title)}</strong>
              <div style="font-size: 0.75rem; color: var(--text-muted);">${item.count} sale${item.count > 1 ? 's' : ''}</div>
            </div>
            <span style="font-weight: 700; color: var(--blue-primary); font-size: 0.95rem;">₦${(item.revenueKobo / 100).toLocaleString()}</span>
          </div>
        `).join('');
      }
    }

    // 3. Render Buyers & Recent Transactions Table
    const tbody = document.getElementById('host-sales-table-body');
    if (tbody) {
      if (hostPayments.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" style="padding: 2rem; text-align: center; color: var(--text-muted);">
              No attendee purchases or transactions found.
            </td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = hostPayments.map(p => {
        const buyerName = p.profiles?.full_name || 'Student';
        const buyerEmail = p.profiles?.email || p.customer_email || 'student@email.com';
        const itemTitle = p.metadata?.itemTitle || p.item_type || 'Content';
        const amountDisplay = '₦' + (p.amount || '0');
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
 * Handle Host-initiated Refund
 */
export async function executeRefund(paymentId, reason) {
  try {
    const res = await fetch('/api/payments/refund', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ paymentId, reason })
    });

    const data = await res.json();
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
