import dotenv from 'dotenv';

dotenv.config();

export const PORT = process.env.PORT || 3030;

export const supabaseUrl = process.env.SUPABASE_URL || '';
export const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';
export const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';

export const livekitApiKey = process.env.LIVEKIT_API_KEY || '';
export const livekitApiSecret = process.env.LIVEKIT_API_SECRET || '';
export const livekitUrl = process.env.LIVEKIT_URL || '';

export const muxTokenId = process.env.MUX_TOKEN_ID || '';
export const muxTokenSecret = process.env.MUX_TOKEN_SECRET || '';
export const muxSigningKeyId = process.env.MUX_SIGNING_KEY_ID || '';
export const muxSigningKeyPrivate = process.env.MUX_SIGNING_KEY_PRIVATE || '';
export const muxWebhookSecret = process.env.MUX_WEBHOOK_SECRET || '';

export const paystackSecretKey = process.env.PAYSTACK_SECRET_KEY || '';
export const paystackPublicKey = process.env.PAYSTACK_PUBLIC_KEY || '';

export const QR_SIGNING_SECRET = process.env.QR_SIGNING_SECRET || process.env.PAYSTACK_SECRET_KEY || 'rimostage-qr-dev-secret';

export function getAppBaseUrl(req) {
  if (req) {
    return `${req.protocol}://${req.get('host')}`;
  }
  return `http://localhost:${PORT}`;
}
