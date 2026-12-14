import { livekitApiKey, livekitApiSecret } from '../config/env.js';
import {
  AccessToken,
  EncodedFileOutput,
  livekitWebhookReceiver,
  livekitEgressClient,
  livekitRoomService
} from '../config/livekit.js';

export async function createLivekitToken({ roomName, identity, name, isHost, isGuestParticipant }) {
  const at = new AccessToken(livekitApiKey, livekitApiSecret, {
    identity,
    name: name || identity,
    ttl: isGuestParticipant ? '2h' : '4h'
  });

  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: !isGuestParticipant,
    canPublishData: true,
    canSubscribe: true,
    roomAdmin: Boolean(isHost)
  });

  return at.toJwt();
}

export async function issueGuestLiveKitToken({ roomName, identity, displayName, canPublish = false, canPublishData = true }) {
  if (!livekitApiKey || !livekitApiSecret) {
    return null;
  }
  const at = new AccessToken(livekitApiKey, livekitApiSecret, {
    identity,
    name: displayName,
    ttl: '2h'
  });
  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: Boolean(canPublish),
    canPublishData: Boolean(canPublishData),
    canSubscribe: true,
    roomAdmin: false
  });
  return at.toJwt();
}

export async function startRoomRecording(roomName) {
  if (livekitEgressClient) {
    const output = new EncodedFileOutput({
      filepath: `recordings/${roomName}-${Date.now()}.mp4`
    });
    const info = await livekitEgressClient.startRoomCompositeEgress(roomName, {
      file: output
    });
    return info.egressId;
  }
  const egressId = `mock-egress-${Date.now().toString(36)}`;
  console.log(`[Dev] Mock LiveKit Egress started for room ${roomName}: ${egressId}`);
  return egressId;
}

export async function stopRoomRecording(egressId) {
  if (livekitEgressClient && egressId && !egressId.startsWith('mock-')) {
    await livekitEgressClient.stopEgress(egressId);
  } else {
    console.log(`[Dev] Mock LiveKit Egress stopped: ${egressId}`);
  }
}

export async function muteParticipantTrack(roomName, participantIdentity, muteTrackSid) {
  if (livekitRoomService && roomName && participantIdentity && muteTrackSid) {
    await livekitRoomService.mutePublishedTrack(roomName, participantIdentity, muteTrackSid, true);
  }
}

export async function removeParticipantFromRoom(roomName, participantIdentity) {
  if (livekitRoomService && roomName && participantIdentity) {
    await livekitRoomService.removeParticipant(roomName, participantIdentity);
  }
}

export async function updateParticipantPermissions(roomName, identity, permissions) {
  if (livekitRoomService && roomName) {
    await livekitRoomService.updateParticipant(roomName, identity, undefined, permissions);
  }
}

export async function verifyLivekitWebhook(rawBody, authHeader, fallbackBody) {
  if (livekitWebhookReceiver && authHeader) {
    return livekitWebhookReceiver.receive(rawBody, authHeader);
  }
  return fallbackBody;
}
