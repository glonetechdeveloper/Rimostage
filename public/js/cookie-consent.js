/**
 * Cookie & Privacy Consent Banner
 * Lightweight vanilla script that prompts users once and persists approval in localStorage
 */
(function() {
  const CONSENT_KEY = 'rimostage_cookie_consent';

  function initCookieConsent() {
    if (localStorage.getItem(CONSENT_KEY)) return;

    const banner = document.createElement('div');
    banner.className = 'cookie-banner';
    banner.innerHTML = `
      <div>
        We use essential cookies to maintain your login session, stream live classes via WebRTC, and preserve your playback settings. By using Rimostage, you agree to our <a href="privacy.html" style="color: #60a5fa; text-decoration: underline;">Privacy Policy</a>.
      </div>
      <div style="display: flex; gap: 0.5rem; align-items: center;">
        <button id="btn-accept-cookies" class="btn btn-primary btn-sm" style="background: #1e4287; border: 1px solid #3b82f6; white-space: nowrap;">Got it</button>
      </div>
    `;

    document.body.appendChild(banner);

    document.getElementById('btn-accept-cookies')?.addEventListener('click', () => {
      localStorage.setItem(CONSENT_KEY, 'accepted');
      banner.style.opacity = '0';
      banner.style.transition = 'opacity 0.3s ease';
      setTimeout(() => banner.remove(), 300);
    });
  }

  // Register service worker if supported
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(err => {
        console.warn('PWA service worker registration notice:', err);
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCookieConsent);
  } else {
    initCookieConsent();
  }
})();
