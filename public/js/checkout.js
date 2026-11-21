/**
 * Rimostage Client Checkout Module (Phase 4: Paystack)
 * Handles payment initialization, server-side pricing, and free enrollments
 */

import { getSupabase } from './supabase.js';

/**
 * Format integer kobo amount into Nigerian Naira display string
 * e.g. 500000 kobo -> "₦5,000"
 */
export function formatKoboToNGN(kobo) {
  if (!kobo || kobo <= 0) return 'Free';
  const naira = Math.floor(kobo / 100);
  return '₦' + naira.toLocaleString();
}

/**
 * Format standard NGN amount to kobo
 */
export function nairaToKobo(naira) {
  if (!naira || isNaN(naira)) return 0;
  return Math.round(parseFloat(naira) * 100);
}

/**
 * Initiate checkout for any item: course, live session, replay, or video lesson
 * @param {Object} options
 * @param {string} options.itemType - 'course' | 'session' | 'recording' | 'course_video'
 * @param {string} options.itemId - UUID of the item
 * @param {string} [options.itemTitle] - Display title for user confirmation
 * @param {Function} [options.onSuccess] - Callback if free item is granted directly
 */
export async function initiateCheckout({ itemType, itemId, itemTitle, onSuccess }) {
  try {
    const sb = await getSupabase();
    const { data: { user } } = await sb.auth.getUser();

    if (!user) {
      // Store intended destination and send to login
      const returnUrl = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `/login.html?redirect=${returnUrl}`;
      return;
    }

    // Show loading state if button element triggered
    const activeBtn = document.activeElement;
    let originalText = '';
    if (activeBtn && activeBtn.tagName === 'BUTTON') {
      originalText = activeBtn.textContent;
      activeBtn.disabled = true;
      activeBtn.textContent = 'Processing...';
    }

    const callbackUrl = window.location.origin + '/checkout-callback.html';

    const res = await fetch('/api/payments/initialize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        itemType,
        itemId,
        userId: user.id,
        userEmail: user.email,
        redirectUrl: callbackUrl
      })
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Failed to initialize payment');
    }

    // 1. Free Item: Access granted immediately on the server
    if (data.free) {
      if (typeof onSuccess === 'function') {
        onSuccess(data);
      } else {
        alert(data.message || 'Access granted successfully!');
        window.location.reload();
      }
      return;
    }

    // 2. Paid Item: Redirect to Paystack Checkout URL
    if (data.authorization_url) {
      window.location.href = data.authorization_url;
    } else {
      throw new Error('No checkout URL received from payment server');
    }
  } catch (err) {
    console.error('Checkout error:', err);
    alert('Checkout Error: ' + err.message);
    const activeBtn = document.activeElement;
    if (activeBtn && activeBtn.tagName === 'BUTTON') {
      activeBtn.disabled = false;
      activeBtn.textContent = 'Retry Checkout';
    }
  }
}
