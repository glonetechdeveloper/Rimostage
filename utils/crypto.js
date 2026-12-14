import crypto from 'crypto';
import { QR_SIGNING_SECRET } from '../config/env.js';
import { RESERVED_SLUGS } from './constants.js';

export function generateShortSlug(length = 8) {
  let slug = '';
  do {
    slug = crypto.randomBytes(8).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').slice(0, length);
  } while (slug.length < length || RESERVED_SLUGS.has(slug.toLowerCase()));
  return slug;
}

export function hashPasscode(passcode) {
  if (!passcode) return null;
  return crypto.createHash('sha256').update(String(passcode).trim()).digest('hex');
}

export function signTicketQr({ ticketCode, eventId, qrVersion = 1 }) {
  const payload = `${ticketCode}:${eventId}:${qrVersion}`;
  const sig = crypto.createHmac('sha256', QR_SIGNING_SECRET).update(payload).digest('hex').slice(0, 16);
  return `RIMO1.${ticketCode}.${eventId}.${qrVersion}.${sig}`;
}

export function verifyTicketQr(rawQr) {
  const str = String(rawQr || '').trim();
  if (!str.startsWith('RIMO1.')) return { isSignedFormat: false };
  const parts = str.split('.');
  if (parts.length !== 5) return { isSignedFormat: true, valid: false, error: 'Malformed QR payload' };
  const [, ticketCode, eventId, qrVersionStr, sig] = parts;
  const qrVersion = parseInt(qrVersionStr, 10) || 1;
  const expected = crypto.createHmac('sha256', QR_SIGNING_SECRET).update(`${ticketCode}:${eventId}:${qrVersion}`).digest('hex').slice(0, 16);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  const valid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  return { isSignedFormat: true, valid, ticketCode, eventId, qrVersion, error: valid ? null : 'Invalid QR signature' };
}
