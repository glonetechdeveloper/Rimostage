import crypto from 'crypto';
import { supabase } from '../config/supabase.js';
import { createMuxDirectUpload, signMuxPlaybackToken } from '../services/muxService.js';

export async function createDirectUpload(req, res) {
  try {
    const { courseId, title } = req.body;

    if (!courseId || !title) {
      return res.status(400).json({ error: 'courseId and title are required' });
    }

    const { uploadUrl, uploadId } = await createMuxDirectUpload();

    res.json({
      uploadUrl,
      uploadId,
      courseId,
      title
    });
  } catch (err) {
    console.error('Error creating Mux direct upload:', err);
    res.status(500).json({ error: err.message || 'Failed to create upload URL' });
  }
}

export async function getPlaybackToken(req, res) {
  try {
    const { playbackId, recordingId, videoId, userId, isHost } = req.body;

    if (!playbackId) {
      return res.status(400).json({ error: 'playbackId is required' });
    }

    if (!isHost && userId && supabase) {
      const itemType = recordingId ? 'recording' : (videoId ? 'course_video' : null);
      const itemId = recordingId || videoId;

      if (itemType && itemId) {
        try {
          const { data: hasAccess, error: accessErr } = await supabase.rpc('has_access', {
            p_user_id: userId,
            p_item_type: itemType,
            p_item_id: itemId
          });

          if (!accessErr && hasAccess === false) {
            return res.status(403).json({
              error: 'Access denied: Payment or enrollment required to stream this replay',
              code: 'PAYMENT_REQUIRED'
            });
          }
        } catch (checkErr) {
          console.warn('Playback access check error (proceeding):', checkErr.message);
        }
      }

      try {
        const twoMinsAgo = new Date(Date.now() - 120000).toISOString();
        await supabase.from('active_streams').delete().eq('user_id', userId).lt('last_heartbeat', twoMinsAgo);
        const { data: activeList } = await supabase.from('active_streams').select('id').eq('user_id', userId);
        if ((activeList || []).length >= 2) {
          return res.status(429).json({ error: 'Concurrent stream limit reached (max 2 devices). Close another player to continue.' });
        }
        const streamSessionToken = crypto.randomBytes(12).toString('hex');
        await supabase.from('active_streams').insert({ user_id: userId, playback_id: playbackId, session_token: streamSessionToken });
      } catch (_) {}
    }

    const token = await signMuxPlaybackToken(playbackId);

    res.json({
      token,
      playbackId
    });
  } catch (err) {
    console.error('Error generating signed Mux playback token:', err);
    res.status(500).json({ error: err.message || 'Failed to sign playback token' });
  }
}

export function mockUpload(req, res) {
  res.status(200).send('Uploaded successfully to mock storage');
}

export async function incrementViews(req, res) {
  try {
    const { itemType, itemId } = req.body;
    if (!itemType || !itemId || !['recording', 'course_video'].includes(itemType)) {
      return res.status(400).json({ error: 'Valid itemType and itemId are required' });
    }

    if (supabase) {
      const table = itemType === 'recording' ? 'recordings' : 'course_videos';
      const { data: row } = await supabase.from(table).select('view_count').eq('id', itemId).maybeSingle();
      const current = (row?.view_count || 0) + 1;
      await supabase.from(table).update({ view_count: current }).eq('id', itemId);
      return res.json({ success: true, viewCount: current });
    }

    res.json({ success: true, viewCount: 1 });
  } catch (err) {
    console.error('Error incrementing view count:', err);
    res.status(500).json({ error: err.message });
  }
}
