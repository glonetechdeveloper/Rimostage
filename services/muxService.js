import {
  muxTokenId,
  muxTokenSecret,
  muxSigningKeyId,
  muxSigningKeyPrivate,
  muxWebhookSecret
} from '../config/env.js';
import { mux } from '../config/mux.js';

export async function createMuxDirectUpload() {
  if (muxTokenId && muxTokenSecret && !muxTokenId.includes('demo')) {
    const upload = await mux.video.uploads.create({
      new_asset_settings: {
        playback_policy: ['signed']
      },
      cors_origin: '*'
    });
    return { uploadUrl: upload.url, uploadId: upload.id };
  }
  const uploadId = `mock-upload-${Date.now().toString(36)}`;
  const uploadUrl = `/api/mock-upload/${uploadId}`;
  console.log(`[Dev] Mock Mux direct upload created: ${uploadId}`);
  return { uploadUrl, uploadId };
}

export async function signMuxPlaybackToken(playbackId) {
  if (muxSigningKeyId && muxSigningKeyPrivate && !muxSigningKeyId.includes('demo')) {
    return mux.jwt.signPlaybackId(playbackId, {
      type: 'video',
      expiration: '2h'
    });
  }
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    sub: playbackId,
    aud: 'v',
    exp: Math.floor(Date.now() / 1000) + 7200,
    kid: muxSigningKeyId || 'mock-key'
  })).toString('base64url');
  return `${header}.${payload}.mockSignaturePhase4`;
}

export function verifyMuxWebhook(rawBody, headers, fallbackBody) {
  if (muxWebhookSecret && !muxWebhookSecret.includes('demo') && headers['mux-signature']) {
    return mux.webhooks.unwrap(rawBody, headers, muxWebhookSecret);
  }
  return fallbackBody;
}

export async function createMuxAssetFromUrl(fileUrl) {
  if (fileUrl && muxTokenId && !muxTokenId.includes('demo')) {
    const asset = await mux.video.assets.create({
      input: [{ url: fileUrl }],
      playback_policy: ['signed']
    });
    return {
      muxAssetId: asset.id,
      muxPlaybackId: asset.playback_ids?.find(p => p.policy === 'signed')?.id || asset.playback_ids?.[0]?.id
    };
  }
  return {
    muxAssetId: `mock-mux-asset-${Date.now().toString(36)}`,
    muxPlaybackId: `mock-playback-${Date.now().toString(36)}`
  };
}
