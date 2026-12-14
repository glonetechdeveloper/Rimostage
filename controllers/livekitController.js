import { livekitApiKey, livekitApiSecret, livekitUrl } from '../config/env.js';
import { supabase } from '../config/supabase.js';
import {
  createLivekitToken,
  startRoomRecording,
  stopRoomRecording,
  muteParticipantTrack,
  removeParticipantFromRoom
} from '../services/livekitService.js';

export async function getLivekitToken(req, res) {
  try {
    const { roomName, identity, name, isHost, sessionId, userId } = req.body;

    if (!roomName || !identity) {
      return res.status(400).json({ error: 'roomName and identity are required' });
    }

    if (!isHost && sessionId && userId && supabase && !userId.startsWith('guest_')) {
      try {
        const { data: hasAccess, error: accessErr } = await supabase.rpc('has_access', {
          p_user_id: userId,
          p_item_type: 'session',
          p_item_id: sessionId
        });

        if (!accessErr && hasAccess === false) {
          return res.status(403).json({
            error: 'Access denied: Payment or enrollment required to join this live session',
            code: 'PAYMENT_REQUIRED'
          });
        }
      } catch (checkErr) {
        console.warn('Access check error (proceeding with fallback):', checkErr.message);
      }
    }

    if (!livekitApiKey || !livekitApiSecret) {
      return res.status(500).json({
        error: 'LiveKit server credentials are not configured in .env'
      });
    }

    const isGuestParticipant = !isHost && (
      String(userId || '').startsWith('guest_') ||
      String(identity || '').startsWith('guest_')
    );

    const token = await createLivekitToken({
      roomName,
      identity,
      name,
      isHost,
      isGuestParticipant
    });

    res.json({
      token,
      livekitUrl,
      roomName,
      identity,
      isHost: Boolean(isHost)
    });
  } catch (error) {
    console.error('Error generating LiveKit token:', error);
    res.status(500).json({ error: error.message || 'Failed to generate token' });
  }
}

export async function startRecording(req, res) {
  try {
    const { sessionId, roomName } = req.body;
    if (!sessionId || !roomName) {
      return res.status(400).json({ error: 'sessionId and roomName are required' });
    }

    const egressId = await startRoomRecording(roomName);

    if (supabase) {
      await supabase
        .from('sessions')
        .update({ egress_id: egressId })
        .eq('id', sessionId);
    }

    res.json({
      status: 'recording',
      egressId,
      sessionId,
      roomName
    });
  } catch (err) {
    console.error('Error starting room recording:', err);
    res.status(500).json({ error: err.message || 'Failed to start recording' });
  }
}

export async function stopRecording(req, res) {
  try {
    const { sessionId, egressId } = req.body;
    await stopRoomRecording(egressId);
    res.json({ status: 'stopped', egressId, sessionId });
  } catch (err) {
    console.error('Error stopping room recording:', err);
    res.status(500).json({ error: err.message || 'Failed to stop recording' });
  }
}

export async function recordAttendance(req, res) {
  try {
    const { sessionId, userId, recordingConsentGiven } = req.body;
    if (!sessionId || !userId) {
      return res.status(400).json({ error: 'sessionId and userId are required' });
    }

    if (supabase) {
      await supabase.from('session_attendance').upsert({
        session_id: sessionId,
        user_id: userId,
        joined_at: new Date().toISOString(),
        recording_consent_given: Boolean(recordingConsentGiven),
        recording_consent_at: recordingConsentGiven ? new Date().toISOString() : null
      }, { onConflict: 'session_id, user_id' });
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Error recording attendance:', err);
    res.status(500).json({ error: err.message });
  }
}

export async function muteParticipant(req, res) {
  try {
    const { roomName, participantIdentity, muteTrackSid } = req.body;
    await muteParticipantTrack(roomName, participantIdentity, muteTrackSid);
    res.json({ success: true, message: 'Participant track muted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function removeParticipant(req, res) {
  try {
    const { roomName, participantIdentity } = req.body;
    await removeParticipantFromRoom(roomName, participantIdentity);
    res.json({ success: true, message: 'Participant removed from live stage' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function toggleLinks(req, res) {
  try {
    const { sessionId, linksAllowed } = req.body;
    if (supabase && sessionId) {
      await supabase.from('sessions').update({ links_allowed: Boolean(linksAllowed) }).eq('id', sessionId);
    }
    res.json({ success: true, linksAllowed: Boolean(linksAllowed) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function deleteMessage(req, res) {
  try {
    const { messageId, hostId } = req.body;
    if (supabase && messageId) {
      await supabase.from('messages').update({ is_deleted: true, deleted_by: hostId || null }).eq('id', messageId);
    }
    res.json({ success: true, message: 'Message removed by host' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
