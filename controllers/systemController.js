import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { paystackPublicKey } from '../config/env.js';
import { supabase } from '../config/supabase.js';
import { UPLOADS_DIR, ROOT_UPLOADS_DIR, ensureDir } from '../utils/paths.js';
import { getOrInitNotifs } from '../models/memoryStore.js';

export function getApiHealth(req, res) {
  res.json({
    status: 'ok',
    name: 'Rimostage Server (Phases 1-4: Live Stage, Replays, Paystack)',
    time: new Date().toISOString()
  });
}

export function getClientConfig(req, res) {
  res.json({
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
    livekitUrl: process.env.LIVEKIT_URL || '',
    paystackPublicKey
  });
}

export async function getSystemHealth(req, res) {
  let dbConnected = false;
  let dbLatencyMs = null;

  if (supabase) {
    const t0 = Date.now();
    try {
      const { error } = await supabase.from('profiles').select('id').limit(1);
      if (!error) {
        dbConnected = true;
        dbLatencyMs = Date.now() - t0;
      }
    } catch (e) {
      dbConnected = false;
    }
  }

  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    database: {
      connected: dbConnected,
      latencyMs: dbLatencyMs
    },
    version: '1.0.0'
  });
}

export async function uploadImage(req, res) {
  try {
    const { fileName, mimeType, dataBase64 } = req.body || {};
    if (!dataBase64) {
      return res.status(400).json({ error: 'Image payload is required' });
    }

    const allowedMimes = {
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/gif': 'gif'
    };

    let cleanBase64 = dataBase64;
    let detectedMime = (mimeType || '').toLowerCase();
    const dataUrlMatch = dataBase64.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (dataUrlMatch) {
      detectedMime = dataUrlMatch[1].toLowerCase();
      cleanBase64 = dataUrlMatch[2];
    }

    const ext = allowedMimes[detectedMime] || (fileName && /\.(jpg|jpeg|png|webp|gif)$/i.test(fileName) ? fileName.split('.').pop().toLowerCase() : null);
    if (!ext) {
      return res.status(400).json({ error: 'Unsupported image format. Use JPG, PNG, WEBP, or GIF.' });
    }

    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length > 8 * 1024 * 1024) {
      return res.status(400).json({ error: 'Image exceeds 8MB size limit.' });
    }

    const uniqueName = `img-${Date.now()}-${crypto.randomBytes(5).toString('hex')}.${ext}`;
    const destPath = path.join(UPLOADS_DIR, uniqueName);
    ensureDir(UPLOADS_DIR);
    fs.writeFileSync(destPath, buffer);

    // Mirror to root /uploads if root uploads exists or create it for root-served compatibility
    ensureDir(ROOT_UPLOADS_DIR);
    fs.writeFileSync(path.join(ROOT_UPLOADS_DIR, uniqueName), buffer);

    res.json({
      success: true,
      url: `/uploads/${uniqueName}`
    });
  } catch (err) {
    console.error('Image upload error:', err);
    res.status(500).json({ error: err.message || 'Image upload failed' });
  }
}

export async function getUserPreferences(req, res) {
  try {
    const { userId } = req.params;
    if (!supabase) return res.json({ reminder_emails_enabled: true });

    const { data: profile, error } = await supabase
      .from('profiles')
      .select('reminder_emails_enabled, marketing_emails_enabled')
      .eq('id', userId)
      .maybeSingle();

    if (error || !profile) {
      return res.json({ reminder_emails_enabled: true, marketing_emails_enabled: true });
    }

    res.json(profile);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function updateUserPreferences(req, res) {
  try {
    const { userId } = req.params;
    const { reminder_emails_enabled, marketing_emails_enabled } = req.body;

    if (supabase) {
      await supabase.from('profiles').update({
        reminder_emails_enabled: Boolean(reminder_emails_enabled),
        marketing_emails_enabled: Boolean(marketing_emails_enabled),
        updated_at: new Date().toISOString()
      }).eq('id', userId);
    }

    res.json({ success: true, updated: { reminder_emails_enabled, marketing_emails_enabled } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function submitBetaFeedback(req, res) {
  try {
    const { userId, userEmail, category, rating, message, url } = req.body;
    if (!message || !category) {
      return res.status(400).json({ error: 'Message and category are required' });
    }

    if (supabase) {
      await supabase.from('beta_feedback').insert({
        user_id: userId || null,
        user_email: userEmail || null,
        category,
        rating: rating || 5,
        message,
        url: url || null,
        user_agent: req.headers['user-agent'] || null
      });
    }

    res.json({ success: true, message: 'Thank you for your feedback!' });
  } catch (err) {
    console.error('Error submitting feedback:', err);
    res.status(500).json({ error: err.message });
  }
}

export async function verifyBetaCode(req, res) {
  try {
    const { code } = req.body;
    if (!code) return res.status(400).json({ valid: false, message: 'Invite code required' });

    if (!supabase) {
      const demoValid = ['RIMO-EARLY-BETA', 'FOUNDER-VIP-2026'].includes(code.trim().toUpperCase());
      return res.json({ valid: demoValid });
    }

    const { data: invite } = await supabase
      .from('beta_invites')
      .select('*')
      .eq('code', code.trim().toUpperCase())
      .eq('active', true)
      .maybeSingle();

    if (!invite || (invite.max_uses && invite.used_count >= invite.max_uses)) {
      return res.json({ valid: false, message: 'Invalid or expired beta invite code.' });
    }

    res.json({ valid: true, inviteId: invite.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function getSystemSettings(req, res) {
  try {
    if (!supabase) return res.json({ inviteOnlyMode: false });

    const { data: setting } = await supabase
      .from('system_settings')
      .select('value')
      .eq('key', 'invite_only_mode')
      .maybeSingle();

    const inviteOnlyMode = setting?.value?.enabled === true;
    res.json({ inviteOnlyMode });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function getHostRevenue(req, res) {
  try {
    const { hostId } = req.params;

    if (!supabase) {
      return res.json({
        totalRevenueKobo: 0,
        totalRevenueNGN: '0.00',
        totalSalesCount: 0,
        totalAttendance: 0,
        totalReplayViews: 0,
        timeSeries: [],
        sessionAttendance: [],
        replayViews: [],
        recentTransactions: [],
        breakdownByItem: []
      });
    }

    const { data: courses } = await supabase
      .from('courses')
      .select('id, title')
      .eq('host_id', hostId);

    const courseIds = (courses || []).map(c => c.id);

    if (courseIds.length === 0) {
      return res.json({
        totalRevenueKobo: 0,
        totalRevenueNGN: '0.00',
        totalSalesCount: 0,
        totalAttendance: 0,
        totalReplayViews: 0,
        timeSeries: [],
        sessionAttendance: [],
        replayViews: [],
        recentTransactions: [],
        breakdownByItem: []
      });
    }

    const { data: payments, error } = await supabase
      .from('payments')
      .select('*, profiles:user_id(full_name, email)')
      .in('course_id', courseIds)
      .order('created_at', { ascending: false });

    if (error) throw error;

    let totalRevenueKobo = 0;
    let totalSalesCount = 0;
    const breakdownMap = {};
    const dateMap = {};

    (payments || []).forEach(p => {
      if (p.status === 'success') {
        const kobo = p.amount_kobo || Math.round((p.amount || 0) * 100);
        totalRevenueKobo += kobo;
        totalSalesCount += 1;

        const title = p.metadata?.itemTitle || 'Course Access';
        if (!breakdownMap[title]) {
          breakdownMap[title] = { title, count: 0, revenueKobo: 0 };
        }
        breakdownMap[title].count += 1;
        breakdownMap[title].revenueKobo += kobo;

        const dateKey = new Date(p.created_at).toISOString().slice(0, 10);
        if (!dateMap[dateKey]) {
          dateMap[dateKey] = { date: dateKey, revenueNGN: 0, count: 0 };
        }
        dateMap[dateKey].revenueNGN += (kobo / 100);
        dateMap[dateKey].count += 1;
      }
    });

    let sessionAttendanceList = [];
    let totalAttendance = 0;
    try {
      const { data: sessions } = await supabase
        .from('sessions')
        .select('id, title, scheduled_at, session_attendance(id)')
        .in('course_id', courseIds);

      sessionAttendanceList = (sessions || []).map(s => {
        const count = s.session_attendance?.length || 0;
        totalAttendance += count;
        return {
          id: s.id,
          title: s.title,
          scheduled_at: s.scheduled_at,
          attendees: count
        };
      });
    } catch (attErr) {
      console.warn('Attendance query notice:', attErr.message);
    }

    let replayViewsList = [];
    let totalReplayViews = 0;
    try {
      const { data: recordings } = await supabase
        .from('recordings')
        .select('id, title, view_count, sessions!inner(course_id)')
        .in('sessions.course_id', courseIds);

      (recordings || []).forEach(r => {
        const count = r.view_count || 0;
        totalReplayViews += count;
        replayViewsList.push({
          id: r.id,
          title: r.title || 'Live Replay',
          views: count,
          type: 'replay'
        });
      });

      const { data: videos } = await supabase
        .from('course_videos')
        .select('id, title, view_count, course_id')
        .in('course_id', courseIds);

      (videos || []).forEach(v => {
        const count = v.view_count || 0;
        totalReplayViews += count;
        replayViewsList.push({
          id: v.id,
          title: v.title || 'Lesson Video',
          views: count,
          type: 'video'
        });
      });
    } catch (viewErr) {
      console.warn('Views query notice:', viewErr.message);
    }

    const timeSeries = Object.values(dateMap).sort((a, b) => a.date.localeCompare(b.date));

    res.json({
      totalRevenueKobo,
      totalRevenueNGN: (totalRevenueKobo / 100).toFixed(2),
      totalSalesCount,
      totalAttendance,
      totalReplayViews,
      timeSeries,
      sessionAttendance: sessionAttendanceList,
      replayViews: replayViewsList,
      recentTransactions: payments || [],
      breakdownByItem: Object.values(breakdownMap)
    });
  } catch (err) {
    console.error('Error fetching host analytics:', err);
    res.status(500).json({ error: err.message });
  }
}

export function logClientError(req, res) {
  const { message, source, lineno, colno, stack, url } = req.body || {};
  console.error(`[Frontend Error Telemetry] ${message} | Source: ${source}:${lineno}:${colno} | URL: ${url}`);
  if (stack) console.error(`Stack: ${stack}`);
  res.json({ received: true });
}

export async function getNotifications(req, res) {
  const { userId, limit = 30 } = req.query;
  if (!userId) return res.status(400).json({ error: 'userId required' });
  try {
    if (supabase) {
      const { data, error } = await supabase.from('notifications')
        .select('*').eq('user_id', userId)
        .order('created_at', { ascending: false }).limit(parseInt(limit, 10));
      if (!error && data) {
        const unreadCount = data.filter(n => !n.is_read).length;
        return res.json({ notifications: data, unreadCount });
      }
    }
  } catch (err) {
    console.warn('Supabase notif fetch error, using in-memory store:', err.message);
  }

  const list = getOrInitNotifs(userId).slice(0, parseInt(limit, 10));
  res.json({ notifications: list, unreadCount: list.filter(n => !n.is_read).length });
}

export async function markNotificationRead(req, res) {
  const notifId = req.params.id;
  const { userId } = req.body || {};
  try {
    if (supabase) {
      await supabase.from('notifications').update({ is_read: true }).eq('id', notifId);
      return res.json({ success: true });
    }
  } catch (err) {
    console.warn('Supabase notif read error, using in-memory store:', err.message);
  }
  if (userId) {
    const list = getOrInitNotifs(userId);
    const n = list.find(item => item.id === notifId);
    if (n) n.is_read = true;
  }
  res.json({ success: true });
}

export async function markAllNotificationsRead(req, res) {
  const { userId } = req.body || {};
  if (!userId) return res.status(400).json({ error: 'userId required' });
  try {
    if (supabase) {
      await supabase.from('notifications').update({ is_read: true }).eq('user_id', userId).eq('is_read', false);
      return res.json({ success: true });
    }
  } catch (err) {
    console.warn('Supabase mark-all-read error, using in-memory store:', err.message);
  }
  const list = getOrInitNotifs(userId);
  list.forEach(n => { n.is_read = true; });
  res.json({ success: true });
}
