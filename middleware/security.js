import helmet from 'helmet';
import cors from 'cors';

// Security Headers (Helmet) - allows LiveKit, Mux player, KaTeX CDN resources
export const helmetMiddleware = helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
});

export const corsMiddleware = cors();
