import {
  AccessToken,
  EgressClient,
  EncodedFileOutput,
  WebhookReceiver,
  RoomServiceClient
} from 'livekit-server-sdk';
import { livekitApiKey, livekitApiSecret, livekitUrl } from './env.js';

let livekitWebhookReceiver = null;
let livekitEgressClient = null;
let livekitRoomService = null;

if (livekitApiKey && livekitApiSecret) {
  livekitWebhookReceiver = new WebhookReceiver(livekitApiKey, livekitApiSecret);
  if (livekitUrl && !livekitUrl.includes('demo')) {
    livekitEgressClient = new EgressClient(livekitUrl, livekitApiKey, livekitApiSecret);
    livekitRoomService = new RoomServiceClient(livekitUrl, livekitApiKey, livekitApiSecret);
  }
}

export {
  AccessToken,
  EncodedFileOutput,
  livekitWebhookReceiver,
  livekitEgressClient,
  livekitRoomService
};
