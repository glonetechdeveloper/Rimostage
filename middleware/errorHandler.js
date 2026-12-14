// Explicit JSON 404 handler for all unhandled /api/* routes (never return HTML for API requests)
export function apiNotFoundHandler(req, res) {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
}

// JSON error handler for any unhandled /api errors
export function apiErrorHandler(err, req, res, next) {
  console.error('[API Unhandled Error]', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal Server Error' });
}
