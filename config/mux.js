import Mux from '@mux/mux-node';
import {
  muxTokenId,
  muxTokenSecret,
  muxSigningKeyId,
  muxSigningKeyPrivate,
  muxWebhookSecret
} from './env.js';

export const mux = new Mux({
  tokenId: muxTokenId,
  tokenSecret: muxTokenSecret,
  jwtSigningKey: muxSigningKeyId,
  jwtPrivateKey: muxSigningKeyPrivate,
  webhookSecret: muxWebhookSecret
});
