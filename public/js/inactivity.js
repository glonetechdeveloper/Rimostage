/**
 * Rimostage Inactivity Auto-Logout Manager
 * Automatically signs out inactive users after 20 minutes of no interaction,
 * displaying a 60-second warning banner first so active users can stay signed in.
 */

import { getSupabase } from './supabase.js';

const INACTIVITY_TIMEOUT_MS = 20 * 60 * 1000; // 20 minutes
const WARNING_BEFORE_MS = 60 * 1000;       // 60 seconds warning before logout

let warningTimer = null;
let logoutTimer = null;
let countdownInterval = null;
let warningBannerEl = null;
let initialized = false;

function ensureWarningBanner() {
  if (warningBannerEl) return warningBannerEl;
  const el = document.createElement('div');
  el.id = 'inactivity-warning-toast';
  el.className = 'inactivity-warning-toast';
  el.innerHTML = `
    <div style="font-weight: 800; font-size: 0.95rem; margin-bottom: 0.35rem;">Session Expiring Due to Inactivity</div>
    <div style="font-size: 0.82rem; color: #cbd5e1; margin-bottom: 0.75rem;">
      For your security, you will be signed out in <strong id="inactivity-countdown-sec">60</strong>s.
    </div>
    <div style="display: flex; gap: 0.5rem;">
      <button type="button" id="btn-stay-logged-in" class="btn btn-primary btn-sm" style="flex: 1;">Stay Signed In</button>
      <button type="button" id="btn-logout-now" class="btn btn-secondary btn-sm">Sign Out</button>
    </div>
  `;
  document.body.appendChild(el);

  el.querySelector('#btn-stay-logged-in')?.addEventListener('click', () => {
    resetInactivityTimers();
  });
  el.querySelector('#btn-logout-now')?.addEventListener('click', () => {
    performAutoLogout('manual');
  });

  warningBannerEl = el;
  return el;
}

async function performAutoLogout(reason = 'inactivity') {
  clearTimeout(warningTimer);
  clearTimeout(logoutTimer);
  clearInterval(countdownInterval);
  try {
    const sb = await getSupabase();
    await sb.auth.signOut();
  } catch (_) {}
  try {
    sessionStorage.clear();
  } catch (_) {}
  window.location.replace(`/login.html?reason=${encodeURIComponent(reason)}`);
}

function showWarning() {
  const banner = ensureWarningBanner();
  banner.style.display = 'block';
  let remaining = Math.floor(WARNING_BEFORE_MS / 1000);
  const secEl = banner.querySelector('#inactivity-countdown-sec');
  if (secEl) secEl.textContent = String(remaining);

  clearInterval(countdownInterval);
  countdownInterval = setInterval(() => {
    remaining -= 1;
    if (secEl) secEl.textContent = String(Math.max(0, remaining));
    if (remaining <= 0) {
      clearInterval(countdownInterval);
    }
  }, 1000);
}

export function resetInactivityTimers() {
  if (warningBannerEl) {
    warningBannerEl.style.display = 'none';
  }
  clearTimeout(warningTimer);
  clearTimeout(logoutTimer);
  clearInterval(countdownInterval);

  warningTimer = setTimeout(showWarning, INACTIVITY_TIMEOUT_MS - WARNING_BEFORE_MS);
  logoutTimer = setTimeout(() => performAutoLogout('inactivity'), INACTIVITY_TIMEOUT_MS);
}

export function initInactivityAutoLogout() {
  if (initialized) return;
  initialized = true;

  const events = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'];
  let throttle = null;
  const onActivity = () => {
    // Only reset if warning is not currently showing (unless user explicitly clicks Stay Signed In)
    if (warningBannerEl && warningBannerEl.style.display === 'block') return;
    if (throttle) return;
    throttle = setTimeout(() => {
      throttle = null;
    }, 1000);
    resetInactivityTimers();
  };

  events.forEach((evt) => {
    window.addEventListener(evt, onActivity, { passive: true });
  });

  resetInactivityTimers();
}
