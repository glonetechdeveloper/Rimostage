/**
 * Client-side Error Tracking & Sentry Free Tier Integration
 * Catches unhandled exceptions and promise rejections, reporting telemetry to server/Sentry.
 */
(function() {
  const sentryDsn = window.SENTRY_DSN || '';

  if (sentryDsn && typeof window.Sentry !== 'undefined') {
    try {
      window.Sentry.init({
        dsn: sentryDsn,
        tracesSampleRate: 0.1,
        replaysSessionSampleRate: 0.05,
        replaysOnErrorSampleRate: 1.0
      });
      console.log('[Telemetry] Sentry error tracking active');
    } catch (e) {
      console.warn('Sentry initialization notice:', e.message);
    }
  }

  // Global browser error handler with server reporting
  window.addEventListener('error', (event) => {
    reportClientError({
      message: event.message || 'Script error',
      source: event.filename || '',
      lineno: event.lineno || 0,
      colno: event.colno || 0,
      stack: event.error ? event.error.stack : null,
      url: window.location.href,
      userAgent: navigator.userAgent
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    reportClientError({
      message: event.reason?.message || String(event.reason) || 'Unhandled promise rejection',
      stack: event.reason?.stack || null,
      url: window.location.href,
      userAgent: navigator.userAgent
    });
  });

  function reportClientError(errorPayload) {
    // Avoid infinite loop if reporting itself fails
    try {
      fetch('/api/log-client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(errorPayload)
      }).catch(() => {});
    } catch {
      // ignore
    }
  }
})();
