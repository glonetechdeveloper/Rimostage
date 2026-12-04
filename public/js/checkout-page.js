/**
 * Unified Smooth Checkout Page Controller (E3)
 */
import { getCurrentUser } from './supabase.js';

let currentUser = null;
let checkoutParams = {};
let appliedCoupon = null;

function fmtAmount(kobo, currency = 'NGN') {
  const symbols = { NGN: '₦', USD: '$', GHS: '₵', KES: 'KSh', ZAR: 'R' };
  const sym = symbols[currency] || '₦';
  if (!kobo || kobo <= 0) return 'FREE';
  return `${sym}${(kobo / 100).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

async function refreshPreview() {
  const customNgn = document.getElementById('chk-pwyw-amount')?.value;
  const body = {
    ...checkoutParams,
    couponCode: appliedCoupon,
    customAmountKobo: customNgn !== '' && document.getElementById('chk-pwyw-group')?.style.display !== 'none'
      ? Math.round((parseFloat(customNgn) || 0) * 100)
      : null
  };

  const res = await fetch('/api/checkout/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not load checkout summary');

  if (data.requiresAccount && !currentUser) {
    window.location.href = `/login.html?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    return null;
  }

  document.getElementById('chk-title').textContent = data.title;
  document.getElementById('chk-subtotal').textContent = fmtAmount(data.originalKobo, data.currency);
  document.getElementById('chk-total').textContent = fmtAmount(data.buyerTotalKobo, data.currency);

  const discRow = document.getElementById('chk-discount-row');
  if (data.discountKobo > 0) {
    discRow.style.display = 'flex';
    document.getElementById('chk-discount').textContent = `-${fmtAmount(data.discountKobo, data.currency)}`;
  } else {
    discRow.style.display = 'none';
  }

  const feeRow = document.getElementById('chk-fee-row');
  if (data.feeBearer === 'buyer' && data.processingFeeKobo > 0) {
    feeRow.style.display = 'flex';
    document.getElementById('chk-fee').textContent = fmtAmount(data.processingFeeKobo, data.currency);
  } else {
    feeRow.style.display = 'none';
  }

  if (data.isPwyw) {
    document.getElementById('chk-pwyw-group').style.display = 'block';
  }

  const couponMsg = document.getElementById('chk-coupon-msg');
  if (appliedCoupon && couponMsg) {
    couponMsg.style.display = 'block';
    couponMsg.style.color = data.couponValid ? '#059669' : '#dc2626';
    couponMsg.textContent = data.couponValid ? `Coupon ${appliedCoupon} applied!` : (data.couponError || 'Invalid coupon');
  }

  const payBtn = document.getElementById('btn-chk-pay');
  if (payBtn) {
    payBtn.textContent = data.buyerTotalKobo > 0
      ? `Pay ${fmtAmount(data.buyerTotalKobo, data.currency)}`
      : 'Complete Free Order';
  }
  return data;
}

async function initCheckoutPage() {
  const params = new URLSearchParams(window.location.search);
  checkoutParams = {
    itemType: params.get('itemType') || 'course',
    itemId: params.get('itemId') || '',
    tierId: params.get('tierId') || null,
    quantity: parseInt(params.get('quantity'), 10) || 1
  };

  currentUser = await getCurrentUser().catch(() => null);
  if (currentUser) {
    const nameEl = document.getElementById('chk-name');
    const emailEl = document.getElementById('chk-email');
    if (nameEl && currentUser.profile?.full_name) nameEl.value = currentUser.profile.full_name;
    if (emailEl && currentUser.user?.email) emailEl.value = currentUser.user.email;
  }

  const loadingEl = document.getElementById('checkout-loading');
  const errBox = document.getElementById('checkout-error-box');
  const cardEl = document.getElementById('checkout-card');

  try {
    if (!checkoutParams.itemId) throw new Error('No checkout item specified.');
    const preview = await refreshPreview();
    if (!preview) return;
    loadingEl.style.display = 'none';
    cardEl.style.display = 'block';
  } catch (err) {
    loadingEl.style.display = 'none';
    errBox.style.display = 'block';
    document.getElementById('checkout-error-msg').textContent = err.message;
    return;
  }

  document.getElementById('btn-apply-coupon')?.addEventListener('click', async () => {
    appliedCoupon = document.getElementById('chk-coupon')?.value.trim().toUpperCase() || null;
    await refreshPreview().catch(() => {});
  });

  document.getElementById('chk-pwyw-amount')?.addEventListener('input', () => {
    refreshPreview().catch(() => {});
  });

  document.getElementById('form-unified-checkout')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-chk-pay');
    const errEl = document.getElementById('chk-submit-error');
    errEl.style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'Initializing...';

    try {
      const customNgn = document.getElementById('chk-pwyw-amount')?.value;
      const res = await fetch('/api/checkout/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...checkoutParams,
          buyerName: document.getElementById('chk-name').value.trim(),
          buyerEmail: document.getElementById('chk-email').value.trim(),
          userId: currentUser?.user?.id || null,
          couponCode: appliedCoupon,
          customAmountKobo: customNgn !== '' && document.getElementById('chk-pwyw-group')?.style.display !== 'none'
            ? Math.round((parseFloat(customNgn) || 0) * 100)
            : null
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Checkout failed.');

      if (data.authorization_url) {
        window.location.href = data.authorization_url;
      } else if (data.ticketUrl) {
        window.location.href = data.ticketUrl;
      } else if (data.redirectUrl) {
        window.location.href = data.redirectUrl;
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
      btn.disabled = false;
      refreshPreview().catch(() => {});
    }
  });
}

initCheckoutPage();
