import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { AccessToken, EgressClient, EncodedFileOutput, WebhookReceiver, RoomServiceClient } from 'livekit-server-sdk';
import Mux from '@mux/mux-node';
import { createClient } from '@supabase/supabase-js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3030;

// Security Headers (Helmet)
app.use(helmet({
  contentSecurityPolicy: false, // Allows LiveKit, Mux player, KaTeX CDN resources
  crossOriginEmbedderPolicy: false
}));

// Rate Limiters
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' }
});

const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded on secure endpoint. Please try again later.' }
});

const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many payment requests. Please wait a few moments.' }
});

app.use(cors());

// Structured Request Logger
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    if (req.path.startsWith('/api') || req.path === '/health') {
      console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl || req.url} ${res.statusCode} ${duration}ms`);
    }
  });
  next();
});

// Apply rate limits
app.use('/api/', generalLimiter);
app.use('/api/livekit/token', sensitiveLimiter);
app.use('/api/mux/playback-token', sensitiveLimiter);
app.use('/api/payments/initialize', paymentLimiter);

// Retain rawBody for cryptographic webhook signature verification
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));

// Serve static frontend files from /public with strict cache-control for HTML
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
}));

// Initialize Supabase Admin Client (if configured)
const supabaseUrl = process.env.SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';
const supabase = (supabaseUrl && supabaseKey && !supabaseUrl.includes('placeholder'))
  ? createClient(supabaseUrl, supabaseKey)
  : null;

// Initialize LiveKit Clients
const livekitApiKey = process.env.LIVEKIT_API_KEY || '';
const livekitApiSecret = process.env.LIVEKIT_API_SECRET || '';
const livekitUrl = process.env.LIVEKIT_URL || '';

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

// Initialize Mux Client
const muxTokenId = process.env.MUX_TOKEN_ID || '';
const muxTokenSecret = process.env.MUX_TOKEN_SECRET || '';
const muxSigningKeyId = process.env.MUX_SIGNING_KEY_ID || '';
const muxSigningKeyPrivate = process.env.MUX_SIGNING_KEY_PRIVATE || '';
const muxWebhookSecret = process.env.MUX_WEBHOOK_SECRET || '';

const mux = new Mux({
  tokenId: muxTokenId,
  tokenSecret: muxTokenSecret,
  jwtSigningKey: muxSigningKeyId,
  jwtPrivateKey: muxSigningKeyPrivate,
  webhookSecret: muxWebhookSecret
});

// Initialize Paystack Configuration
const paystackSecretKey = process.env.PAYSTACK_SECRET_KEY || '';
const paystackPublicKey = process.env.PAYSTACK_PUBLIC_KEY || '';

// --- API Endpoints ---

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    name: 'Rimostage Server (Phases 1-4: Live Stage, Replays, Paystack)',
    time: new Date().toISOString()
  });
});

// Client configuration endpoint
app.get('/api/config', (req, res) => {
  res.json({
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
    livekitUrl: process.env.LIVEKIT_URL || '',
    paystackPublicKey
  });
});

// Helpers: Email Domain & Password Strength Enforcement
function isAllowedEmailDomain(email) {
  if (!email || typeof email !== 'string') return false;
  const parts = email.trim().toLowerCase().split('@');
  if (parts.length !== 2) return false;
  const domain = parts[1];
  if (domain === 'gmail.com') return true;
  if (domain === 'yahoo.com' || /^yahoo\.[a-z]{2,}(\.[a-z]{2})?$/.test(domain)) return true;
  return false;
}

function validateStrongPassword(password) {
  if (!password || typeof password !== 'string') {
    return { valid: false, message: 'Password is required' };
  }
  if (password.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one uppercase letter (A-Z).' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one lowercase letter (a-z).' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one number (0-9).' };
  }
  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?~`]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one special character (e.g. !@#$%^&*).' };
  }
  return { valid: true };
}

// Server-assisted user signup (creates user with email_confirm: true for instant login)
app.post('/api/auth/signup', async (req, res) => {
  try {
    const { email, password, full_name, role } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    if (!isAllowedEmailDomain(email)) {
      return res.status(400).json({
        error: 'Only @gmail and @yahoo email accounts are permitted on Rimostage.'
      });
    }

    const pwdCheck = validateStrongPassword(password);
    if (!pwdCheck.valid) {
      return res.status(400).json({ error: pwdCheck.message });
    }

    if (!supabase) {
      return res.status(503).json({ error: 'Supabase admin is not configured on the server' });
    }

    const assignedRole = (role === 'host') ? 'host' : 'student';
    const userName = full_name || email.split('@')[0];

    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: userName,
        role: assignedRole
      }
    });

    if (error) {
      if (error.message && (error.message.includes('Unregistered API key') || error.message.includes('API key') || error.message.includes('JWT') || error.status === 401)) {
        console.warn('[Server Auth Notice] Supabase admin key rejected (' + error.message + '). Handing off to client SDK.');
        return res.status(200).json({ success: false, fallbackToClient: true });
      }
      return res.status(400).json({ error: error.message });
    }

    // Upsert into profiles if table exists
    try {
      await supabase.from('profiles').upsert({
        id: data.user.id,
        email: data.user.email,
        full_name: userName,
        role: assignedRole
      });
    } catch (_) {}

    res.json({
      success: true,
      user: {
        id: data.user.id,
        email: data.user.email,
        role: assignedRole,
        full_name: userName
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Internal registration error' });
  }
});

// LiveKit room access token
app.post('/api/livekit/token', async (req, res) => {
  try {
    const { roomName, identity, name, isHost, sessionId, userId } = req.body;

    if (!roomName || !identity) {
      return res.status(400).json({ error: 'roomName and identity are required' });
    }

    // Phase 4: Access control check for students joining a live session
    if (!isHost && sessionId && userId && supabase) {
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

    const at = new AccessToken(livekitApiKey, livekitApiSecret, {
      identity,
      name: name || identity,
      ttl: '4h'
    });

    at.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canPublishData: true,
      canSubscribe: true,
      roomAdmin: Boolean(isHost)
    });

    const token = await at.toJwt();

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
});

// --- Phase 3: Recording Control Endpoints ---

/**
 * Start LiveKit Room Composite Egress recording
 * POST /api/recording/start { sessionId, roomName }
 */
app.post('/api/recording/start', async (req, res) => {
  try {
    const { sessionId, roomName } = req.body;
    if (!sessionId || !roomName) {
      return res.status(400).json({ error: 'sessionId and roomName are required' });
    }

    let egressId = null;

    if (livekitEgressClient) {
      const output = new EncodedFileOutput({
        filepath: `recordings/${roomName}-${Date.now()}.mp4`
      });

      const info = await livekitEgressClient.startRoomCompositeEgress(roomName, {
        file: output
      });
      egressId = info.egressId;
    } else {
      // Mock / Dev fallback egress ID for local testing
      egressId = `mock-egress-${Date.now().toString(36)}`;
      console.log(`[Dev] Mock LiveKit Egress started for room ${roomName}: ${egressId}`);
    }

    // Persist egressId to session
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
});

/**
 * Stop LiveKit Egress recording
 * POST /api/recording/stop { sessionId, egressId }
 */
app.post('/api/recording/stop', async (req, res) => {
  try {
    const { sessionId, egressId } = req.body;

    if (livekitEgressClient && egressId && !egressId.startsWith('mock-')) {
      await livekitEgressClient.stopEgress(egressId);
    } else {
      console.log(`[Dev] Mock LiveKit Egress stopped: ${egressId}`);
    }

    res.json({ status: 'stopped', egressId, sessionId });
  } catch (err) {
    console.error('Error stopping room recording:', err);
    res.status(500).json({ error: err.message || 'Failed to stop recording' });
  }
});

// =========================================================
// PRIVATE MEETS, PROMO CODES & UNIFIED SEARCH
// =========================================================

const inMemoryPromoCodes = new Map();
const inMemoryPrivateMeets = new Map();

/**
 * Create Live Meet (Public or Private with Passkey)
 * POST /api/meets/create
 */
app.post('/api/meets/create', async (req, res) => {
  try {
    const {
      title,
      courseId,
      scheduledAt,
      recordEnabled,
      priceKobo,
      isPrivate,
      passkey,
      userId
    } = req.body || {};

    if (!title) {
      return res.status(400).json({ error: 'Meet title is required' });
    }

    const meetCode = `RIMO-${Math.floor(1000 + Math.random() * 9000)}`;
    const livekitRoomName = `room-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
    const sessionId = `meet-${Date.now()}`;

    const meetData = {
      id: sessionId,
      title,
      course_id: courseId || null,
      scheduled_at: scheduledAt || new Date().toISOString(),
      record_enabled: !!recordEnabled,
      price_kobo: parseInt(priceKobo, 10) || 0,
      price: (parseInt(priceKobo, 10) || 0) / 100,
      is_private: !!isPrivate,
      meet_code: meetCode,
      passkey: passkey || null,
      livekit_room_name: livekitRoomName,
      status: 'scheduled',
      creator_id: userId || null
    };

    // Attempt persist to Supabase sessions
    if (supabase) {
      try {
        const { data, error } = await supabase.from('sessions').insert({
          title: meetData.title,
          course_id: meetData.course_id,
          scheduled_at: meetData.scheduled_at,
          record_enabled: meetData.record_enabled,
          price_kobo: meetData.price_kobo,
          price: meetData.price,
          is_private: meetData.is_private,
          meet_code: meetData.meet_code,
          passkey: meetData.passkey,
          livekit_room_name: meetData.livekit_room_name,
          status: 'scheduled'
        }).select().single();

        if (!error && data) {
          meetData.id = data.id;
        }
      } catch (dbErr) {
        console.warn('Could not insert session into Supabase (falling back to memory):', dbErr.message);
      }
    }

    inMemoryPrivateMeets.set(meetCode, meetData);
    inMemoryPrivateMeets.set(meetData.id, meetData);

    res.json({
      success: true,
      meet: {
        id: meetData.id,
        title: meetData.title,
        meetCode: meetData.meet_code,
        isPrivate: meetData.is_private,
        passkey: meetData.passkey,
        livekitRoomName: meetData.livekit_room_name,
        scheduledAt: meetData.scheduled_at,
        priceKobo: meetData.price_kobo
      }
    });
  } catch (err) {
    console.error('Error creating meet:', err);
    res.status(500).json({ error: err.message || 'Failed to create meet' });
  }
});

/**
 * Verify Private Meet Code & Passkey
 * POST /api/meets/verify-passkey
 */
app.post('/api/meets/verify-passkey', async (req, res) => {
  try {
    const { meetCode, passkey, userId } = req.body || {};
    if (!meetCode || !passkey) {
      return res.status(400).json({ error: 'Meet code and passkey are required' });
    }

    const cleanCode = meetCode.trim().toUpperCase();
    let meet = inMemoryPrivateMeets.get(cleanCode);

    if (!meet && supabase) {
      try {
        const { data, error } = await supabase
          .from('sessions')
          .select('*')
          .eq('meet_code', cleanCode)
          .single();
        if (!error && data) {
          meet = data;
        }
      } catch (_) {}
    }

    if (!meet) {
      return res.status(404).json({ error: 'Meet not found with this code' });
    }

    if (meet.is_private && meet.passkey && meet.passkey.trim() !== passkey.trim()) {
      return res.status(401).json({ error: 'Incorrect passkey for this private meet' });
    }

    // Grant student access if verified
    if (userId && supabase) {
      try {
        await supabase.from('access_grants').upsert({
          user_id: userId,
          item_type: 'session',
          item_id: meet.id,
          source: 'passkey'
        }, { onConflict: 'user_id,item_type,item_id' });
      } catch (_) {}
    }

    res.json({
      valid: true,
      sessionId: meet.id,
      roomName: meet.livekit_room_name || meet.livekitRoomName,
      title: meet.title
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error verifying passkey' });
  }
});

/**
 * Create Promo Code
 * POST /api/promo/create
 */
app.post('/api/promo/create', async (req, res) => {
  try {
    const { code, discountPercent, maxUses, applicableCourseId, expiresAt, creatorId } = req.body || {};

    if (!code || !discountPercent) {
      return res.status(400).json({ error: 'Code and discount percentage are required' });
    }

    const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const discount = Math.min(100, Math.max(1, parseInt(discountPercent, 10) || 10));
    const usesLimit = Math.max(1, parseInt(maxUses, 10) || 50);

    const promoData = {
      id: `promo-${Date.now()}`,
      code: cleanCode,
      creator_id: creatorId || null,
      discount_percent: discount,
      max_uses: usesLimit,
      uses_count: 0,
      applicable_course_id: applicableCourseId || null,
      expires_at: expiresAt || null,
      is_active: true,
      created_at: new Date().toISOString()
    };

    if (supabase) {
      try {
        const { data, error } = await supabase.from('promo_codes').insert({
          code: promoData.code,
          creator_id: promoData.creator_id,
          discount_percent: promoData.discount_percent,
          max_uses: promoData.max_uses,
          applicable_course_id: promoData.applicable_course_id,
          expires_at: promoData.expires_at,
          is_active: true
        }).select().single();

        if (!error && data) {
          promoData.id = data.id;
        }
      } catch (dbErr) {
        console.warn('Could not save promo to Supabase (saving in-memory):', dbErr.message);
      }
    }

    inMemoryPromoCodes.set(cleanCode, promoData);

    res.json({ success: true, promoCode: promoData });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to create promo code' });
  }
});

/**
 * List Creator's Promo Codes
 * GET /api/promo/list?creatorId=...
 */
app.get('/api/promo/list', async (req, res) => {
  try {
    const { creatorId } = req.query;
    let list = [];

    if (supabase && creatorId) {
      try {
        const { data, error } = await supabase
          .from('promo_codes')
          .select('*')
          .eq('creator_id', creatorId)
          .order('created_at', { ascending: false });
        if (!error && data) {
          list = data;
        }
      } catch (_) {}
    }

    // Merge in-memory promo codes
    for (const p of inMemoryPromoCodes.values()) {
      if (!creatorId || p.creator_id === creatorId) {
        if (!list.some(x => x.code === p.code)) {
          list.push(p);
        }
      }
    }

    res.json({ promoCodes: list });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to list promo codes' });
  }
});

/**
 * Apply Promo Code
 * POST /api/promo/apply
 */
app.post('/api/promo/apply', async (req, res) => {
  try {
    const { code, itemType, itemId, userId, originalPriceKobo } = req.body || {};
    if (!code) {
      return res.status(400).json({ error: 'Promo code is required' });
    }

    const cleanCode = code.trim().toUpperCase();
    let promo = inMemoryPromoCodes.get(cleanCode);

    if (!promo && supabase) {
      try {
        const { data, error } = await supabase
          .from('promo_codes')
          .select('*')
          .eq('code', cleanCode)
          .single();
        if (!error && data) {
          promo = data;
        }
      } catch (_) {}
    }

    if (!promo) {
      return res.status(404).json({ error: 'Promo code does not exist' });
    }

    if (!promo.is_active) {
      return res.status(400).json({ error: 'This promo code is no longer active' });
    }

    if (promo.uses_count >= promo.max_uses) {
      return res.status(400).json({ error: 'This promo code has reached its maximum redemptions limit' });
    }

    if (promo.expires_at && new Date(promo.expires_at) < new Date()) {
      return res.status(400).json({ error: 'This promo code has expired' });
    }

    // Increment usage
    promo.uses_count = (promo.uses_count || 0) + 1;
    if (supabase) {
      try {
        await supabase
          .from('promo_codes')
          .update({ uses_count: promo.uses_count })
          .eq('id', promo.id);
      } catch (_) {}
    }

    const discountPercent = promo.discount_percent;

    // 100% discount: grant instant access
    if (discountPercent === 100) {
      if (userId && itemId && itemType && supabase) {
        try {
          await supabase.from('access_grants').upsert({
            user_id: userId,
            item_type: itemType,
            item_id: itemId,
            source: 'promo_free'
          }, { onConflict: 'user_id,item_type,item_id' });
        } catch (_) {}
      }

      return res.json({
        valid: true,
        discountPercent: 100,
        freeAccessGranted: true,
        message: '100% discount applied! You have been granted instant free access.'
      });
    }

    const price = parseInt(originalPriceKobo, 10) || 0;
    const discountedPriceKobo = Math.round(price * (1 - discountPercent / 100));

    res.json({
      valid: true,
      discountPercent,
      freeAccessGranted: false,
      originalPriceKobo: price,
      discountedPriceKobo,
      message: `${discountPercent}% discount applied!`
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to apply promo code' });
  }
});

/**
 * Unified Search for Meets, Courses & Replays
 * GET /api/meets/search?q=...&filter=...
 */
app.get('/api/meets/search', async (req, res) => {
  try {
    const query = (req.query.q || '').trim().toLowerCase();
    const filter = (req.query.filter || 'all').toLowerCase();

    let courses = [];
    let sessions = [];

    if (supabase) {
      try {
        const [cRes, sRes] = await Promise.all([
          supabase.from('courses').select('*, profiles:host_id(full_name)').order('created_at', { ascending: false }),
          supabase.from('sessions').select('*, courses:course_id(title)').order('scheduled_at', { ascending: false })
        ]);
        courses = cRes.data || [];
        sessions = sRes.data || [];
      } catch (_) {}
    }

    // Merge in-memory meets
    for (const m of inMemoryPrivateMeets.values()) {
      if (!sessions.some(s => s.meet_code === m.meet_code)) {
        sessions.push(m);
      }
    }

    // Filter results
    let results = [];

    if (filter === 'all' || filter === 'courses') {
      courses.forEach(c => {
        if (!query || c.title?.toLowerCase().includes(query) || c.description?.toLowerCase().includes(query)) {
          results.push({
            type: 'course',
            id: c.id,
            title: c.title,
            description: c.description,
            priceKobo: c.price_kobo || (c.price ? Math.round(c.price * 100) : 0),
            creator: c.profiles?.full_name || 'Instructor',
            link: `/course.html?id=${c.id}`
          });
        }
      });
    }

    if (filter === 'all' || filter === 'live' || filter === 'meets') {
      sessions.forEach(s => {
        if (!query || s.title?.toLowerCase().includes(query) || s.meet_code?.toLowerCase().includes(query)) {
          results.push({
            type: 'meet',
            id: s.id,
            title: s.title,
            courseTitle: s.courses?.title || 'Standalone Meet',
            scheduledAt: s.scheduled_at,
            isLive: s.status === 'live',
            isPrivate: !!s.is_private,
            meetCode: s.meet_code,
            priceKobo: s.price_kobo || (s.price ? Math.round(s.price * 100) : 0),
            link: `/room.html?sessionId=${s.id}&room=${encodeURIComponent(s.livekit_room_name || '')}`
          });
        }
      });
    }

    res.json({ results, total: results.length });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Search failed' });
  }
});

// =========================================================
// COHORTS, INNER CIRCLES & RECURRING SPACES
// =========================================================

const inMemoryCohorts = new Map();
const inMemoryCohortMembers = new Map(); // key: `${cohortId}:${userId}`
const inMemoryCohortAnnouncements = new Map(); // key: cohortId => []
const inMemoryCohortSessions = new Map(); // key: cohortId => []

// Seed sample programs if memory is empty
if (inMemoryCohorts.size === 0) {
  const seedCohort1 = {
    id: 'cohort-elite-mastermind',
    host_id: 'seed-host-1',
    host_name: 'Dr. Tunde Alabi',
    title: 'Elite Web3 & Cloud Architecture Mastermind',
    description: 'An exclusive monthly inner circle for senior engineers and technical founders. Weekly live interactive stages, architecture reviews, and high-level networking.',
    category: 'inner_circle',
    cadence: 'monthly',
    duration_weeks: 8,
    price_kobo: 2500000,
    price: 25000,
    max_members: 30,
    enrolled_count: 14,
    waitlist_enabled: true,
    is_private: false,
    passkey: null,
    livekit_room_name: 'cohort-elite-mastermind',
    created_at: new Date().toISOString()
  };

  const seedCohort2 = {
    id: 'cohort-product-design-sprint',
    host_id: 'seed-host-2',
    host_name: 'Amara Nwosu',
    title: '6-Week UI/UX & Design Systems Sprint',
    description: 'Hands-on cohort-based program building enterprise design systems in Figma. Real client briefs, stage critique sessions, and portfolio prep.',
    category: 'cohort',
    cadence: 'one_time',
    duration_weeks: 6,
    price_kobo: 3500000,
    price: 35000,
    max_members: 25,
    enrolled_count: 18,
    waitlist_enabled: true,
    is_private: false,
    passkey: null,
    livekit_room_name: 'cohort-product-design',
    created_at: new Date().toISOString()
  };

  const seedCohort3 = {
    id: 'cohort-devops-bootcamp',
    host_id: 'seed-host-3',
    host_name: 'Rimostage Engineering',
    title: 'Weekend Docker & Kubernetes Bootcamp',
    description: 'Free community sprint covering modern containerization and automated deployments for low-bandwidth environments.',
    category: 'bootcamp',
    cadence: 'free',
    duration_weeks: 4,
    price_kobo: 0,
    price: 0,
    max_members: 100,
    enrolled_count: 42,
    waitlist_enabled: true,
    is_private: false,
    passkey: null,
    livekit_room_name: 'cohort-devops-bootcamp',
    created_at: new Date().toISOString()
  };

  inMemoryCohorts.set(seedCohort1.id, seedCohort1);
  inMemoryCohorts.set(seedCohort2.id, seedCohort2);
  inMemoryCohorts.set(seedCohort3.id, seedCohort3);

  inMemoryCohortMembers.set(`${seedCohort1.id}:demo-u1`, {
    id: 'cm-1',
    cohort_id: seedCohort1.id,
    user_id: 'demo-u1',
    user_name: 'Femi Otedola',
    user_email: 'femi@gmail.com',
    status: 'active',
    paid_amount_kobo: 2500000,
    joined_at: new Date(Date.now() - 86400000 * 3).toISOString()
  });

  inMemoryCohortMembers.set(`${seedCohort1.id}:demo-u2`, {
    id: 'cm-2',
    cohort_id: seedCohort1.id,
    user_id: 'demo-u2',
    user_name: 'Bilikisu Musa',
    user_email: 'bilikisu@yahoo.com',
    status: 'waitlist',
    paid_amount_kobo: 0,
    joined_at: new Date(Date.now() - 86400000).toISOString()
  });
}

/**
 * 1. Create a Cohort or Inner Circle
 * POST /api/cohorts/create
 */
app.post('/api/cohorts/create', async (req, res) => {
  try {
    const {
      title,
      description,
      category,
      cadence,
      durationWeeks,
      priceKobo,
      maxMembers,
      waitlistEnabled,
      isPrivate,
      passkey,
      hostId,
      hostName
    } = req.body || {};

    if (!title || !title.trim()) {
      return res.status(400).json({ error: 'Cohort or Inner Circle title is required' });
    }

    const cohortId = `cohort-${Date.now()}`;
    const livekitRoomName = `cohort-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
    const duration = parseInt(durationWeeks, 10) || 4;
    const price = parseInt(priceKobo, 10) || 0;
    const cap = parseInt(maxMembers, 10) || 50;

    const cohortRecord = {
      id: cohortId,
      host_id: hostId || 'anonymous-host',
      host_name: hostName || 'Instructor',
      title: title.trim(),
      description: description || '',
      category: category || 'cohort',
      cadence: cadence || 'monthly',
      duration_weeks: duration,
      price_kobo: price,
      price: price / 100,
      max_members: cap,
      enrolled_count: 0,
      waitlist_count: 0,
      waitlist_enabled: waitlistEnabled !== false,
      is_private: !!isPrivate,
      passkey: passkey || null,
      livekit_room_name: livekitRoomName,
      created_at: new Date().toISOString()
    };

    if (supabase && hostId) {
      try {
        const { data, error } = await supabase.from('cohorts').insert({
          host_id: hostId,
          title: cohortRecord.title,
          description: cohortRecord.description,
          category: cohortRecord.category,
          cadence: cohortRecord.cadence,
          duration_weeks: cohortRecord.duration_weeks,
          price_kobo: cohortRecord.price_kobo,
          max_members: cohortRecord.max_members,
          waitlist_enabled: cohortRecord.waitlist_enabled,
          is_private: cohortRecord.is_private,
          passkey: cohortRecord.passkey,
          livekit_room_name: livekitRoomName
        }).select().single();

        if (!error && data) {
          cohortRecord.id = data.id;
        }
      } catch (dbErr) {
        console.warn('Could not persist cohort to Supabase (saving in memory):', dbErr.message);
      }
    }

    inMemoryCohorts.set(cohortRecord.id, cohortRecord);

    res.json({ success: true, cohort: cohortRecord });
  } catch (err) {
    console.error('Error creating cohort:', err);
    res.status(500).json({ error: err.message || 'Failed to create cohort' });
  }
});

/**
 * 2. List Cohorts & Inner Circles
 * GET /api/cohorts
 */
app.get('/api/cohorts', async (req, res) => {
  try {
    const { category, cadence, hostId, userId, q } = req.query || {};
    let list = [];

    if (supabase) {
      try {
        let query = supabase.from('cohorts').select('*, profiles:host_id(full_name)').order('created_at', { ascending: false });
        if (category && category !== 'all') query = query.eq('category', category);
        if (cadence && cadence !== 'all') query = query.eq('cadence', cadence);
        if (hostId) query = query.eq('host_id', hostId);

        const { data, error } = await query;
        if (!error && data) {
          list = data.map(c => ({
            ...c,
            host_name: c.profiles?.full_name || 'Instructor'
          }));
        }
      } catch (_) {}
    }

    // Merge in-memory cohorts
    for (const c of inMemoryCohorts.values()) {
      if (!list.some(x => x.id === c.id)) {
        let match = true;
        if (category && category !== 'all' && c.category !== category) match = false;
        if (cadence && cadence !== 'all' && c.cadence !== cadence) match = false;
        if (hostId && c.host_id !== hostId) match = false;
        if (match) list.push(c);
      }
    }

    // Calculate real member & waitlist counts
    const enriched = list.map(c => {
      let enrolled = c.enrolled_count || 0;
      let waitlisted = c.waitlist_count || 0;

      for (const m of inMemoryCohortMembers.values()) {
        if (m.cohort_id === c.id) {
          if (m.status === 'active') enrolled++;
          if (m.status === 'waitlist') waitlisted++;
        }
      }

      return {
        ...c,
        enrolled_count: enrolled,
        waitlist_count: waitlisted,
        is_full: enrolled >= (c.max_members || 50)
      };
    });

    res.json({ cohorts: enriched, total: enriched.length });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to fetch cohorts' });
  }
});

/**
 * 3. Get Single Cohort by ID
 * GET /api/cohorts/:id
 */
app.get('/api/cohorts/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { userId } = req.query;

    let cohort = inMemoryCohorts.get(id);

    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('cohorts')
          .select('*, profiles:host_id(full_name, email)')
          .eq('id', id)
          .single();
        if (!error && data) {
          cohort = {
            ...data,
            host_name: data.profiles?.full_name || cohort?.host_name || 'Instructor'
          };
        }
      } catch (_) {}
    }

    if (!cohort) {
      return res.status(404).json({ error: 'Cohort not found' });
    }

    // Fetch members and waitlist
    let membersList = [];
    if (supabase) {
      try {
        const { data: dbMembers } = await supabase
          .from('cohort_members')
          .select('*')
          .eq('cohort_id', id);
        if (dbMembers) membersList = dbMembers;
      } catch (_) {}
    }

    for (const m of inMemoryCohortMembers.values()) {
      if (m.cohort_id === id && !membersList.some(x => x.id === m.id || x.user_id === m.user_id)) {
        membersList.push(m);
      }
    }

    const activeMembers = membersList.filter(m => m.status === 'active');
    const waitlistMembers = membersList.filter(m => m.status === 'waitlist');

    // Fetch sessions & announcements
    let sessions = inMemoryCohortSessions.get(id) || [];
    let announcements = inMemoryCohortAnnouncements.get(id) || [];

    if (supabase) {
      try {
        const [sRes, aRes] = await Promise.all([
          supabase.from('cohort_sessions').select('*').eq('cohort_id', id).order('scheduled_at', { ascending: true }),
          supabase.from('cohort_announcements').select('*').eq('cohort_id', id).order('created_at', { ascending: false })
        ]);
        if (sRes.data) sessions = sRes.data;
        if (aRes.data) announcements = aRes.data;
      } catch (_) {}
    }

    // Determine current user relation
    let isHost = false;
    let isMember = false;
    let isWaitlisted = false;

    if (userId) {
      isHost = (cohort.host_id === userId);
      const userRecord = membersList.find(m => m.user_id === userId);
      if (userRecord) {
        if (userRecord.status === 'active') isMember = true;
        if (userRecord.status === 'waitlist') isWaitlisted = true;
      }
    }

    res.json({
      cohort: {
        ...cohort,
        enrolled_count: activeMembers.length,
        waitlist_count: waitlistMembers.length,
        is_full: activeMembers.length >= (cohort.max_members || 50)
      },
      isHost,
      isMember,
      isWaitlisted,
      members: activeMembers,
      waitlist: waitlistMembers,
      sessions,
      announcements
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to fetch cohort details' });
  }
});

/**
 * 4. Join Cohort (Free Enrollment or Waitlist)
 * POST /api/cohorts/:id/join
 */
app.post('/api/cohorts/:id/join', async (req, res) => {
  try {
    const { id } = req.params;
    const { userId, userEmail, userName, waitlistOnly, passkey } = req.body || {};

    if (!userId || !userEmail) {
      return res.status(400).json({ error: 'userId and userEmail are required' });
    }

    let cohort = inMemoryCohorts.get(id);
    if (!cohort && supabase) {
      try {
        const { data } = await supabase.from('cohorts').select('*').eq('id', id).single();
        if (data) cohort = data;
      } catch (_) {}
    }

    if (!cohort) return res.status(404).json({ error: 'Cohort not found' });

    if (cohort.is_private && cohort.passkey && cohort.passkey.trim() !== (passkey || '').trim()) {
      return res.status(401).json({ error: 'Invalid private passkey' });
    }

    // Determine status
    const currentEnrolled = Array.from(inMemoryCohortMembers.values()).filter(m => m.cohort_id === id && m.status === 'active').length;
    const isFull = currentEnrolled >= (cohort.max_members || 50);

    let assignedStatus = 'active';
    let message = 'Enrolled successfully!';

    if (waitlistOnly || isFull) {
      assignedStatus = 'waitlist';
      message = 'You have been added to the priority waitlist for the next cohort period!';
    } else if (cohort.price_kobo > 0) {
      return res.status(400).json({ error: 'This is a paid cohort. Please use Paystack checkout.' });
    }

    const memberRecord = {
      id: `cm-${Date.now()}`,
      cohort_id: id,
      user_id: userId,
      user_email: userEmail,
      user_name: userName || userEmail.split('@')[0],
      status: assignedStatus,
      paid_amount_kobo: 0,
      joined_at: new Date().toISOString()
    };

    if (supabase) {
      try {
        await supabase.from('cohort_members').upsert({
          cohort_id: id,
          user_id: userId,
          user_email: userEmail,
          user_name: memberRecord.user_name,
          status: assignedStatus,
          paid_amount_kobo: 0
        }, { onConflict: 'cohort_id,user_id' });
      } catch (_) {}
    }

    inMemoryCohortMembers.set(`${id}:${userId}`, memberRecord);

    res.json({
      success: true,
      status: assignedStatus,
      message,
      member: memberRecord
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to join cohort' });
  }
});

/**
 * 5. Admit Waitlisted Member
 * POST /api/cohorts/:id/members/:memberId/admit
 */
app.post('/api/cohorts/:id/members/:memberId/admit', async (req, res) => {
  try {
    const { id, memberId } = req.params;

    // Search in-memory
    let target = null;
    for (const [key, m] of inMemoryCohortMembers.entries()) {
      if (m.cohort_id === id && (m.id === memberId || m.user_id === memberId)) {
        m.status = 'active';
        target = m;
        inMemoryCohortMembers.set(key, m);
        break;
      }
    }

    if (supabase) {
      try {
        await supabase
          .from('cohort_members')
          .update({ status: 'active' })
          .eq('cohort_id', id)
          .or(`id.eq.${memberId},user_id.eq.${memberId}`);
      } catch (_) {}
    }

    res.json({ success: true, message: 'Member admitted into active cohort!' });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to admit member' });
  }
});

/**
 * 6. Post Cohort Announcement
 * POST /api/cohorts/:id/announcements
 */
app.post('/api/cohorts/:id/announcements', async (req, res) => {
  try {
    const { id } = req.params;
    const { title, content, authorId } = req.body || {};

    if (!title || !content) {
      return res.status(400).json({ error: 'Title and content are required' });
    }

    const item = {
      id: `ann-${Date.now()}`,
      cohort_id: id,
      author_id: authorId || 'host',
      title: title.trim(),
      content: content.trim(),
      created_at: new Date().toISOString()
    };

    if (supabase) {
      try {
        await supabase.from('cohort_announcements').insert({
          cohort_id: id,
          author_id: authorId,
          title: item.title,
          content: item.content
        });
      } catch (_) {}
    }

    const list = inMemoryCohortAnnouncements.get(id) || [];
    list.unshift(item);
    inMemoryCohortAnnouncements.set(id, list);

    res.json({ success: true, announcement: item });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to post announcement' });
  }
});

/**
 * 7. Schedule Live Cohort Stage
 * POST /api/cohorts/:id/sessions
 */
app.post('/api/cohorts/:id/sessions', async (req, res) => {
  try {
    const { id } = req.params;
    const { title, scheduledAt, durationMinutes } = req.body || {};

    if (!title) return res.status(400).json({ error: 'Title is required' });

    let cohort = inMemoryCohorts.get(id);
    const roomName = cohort?.livekit_room_name || `cohort-${id}`;

    const session = {
      id: `cs-${Date.now()}`,
      cohort_id: id,
      title: title.trim(),
      scheduled_at: scheduledAt || new Date().toISOString(),
      duration_minutes: parseInt(durationMinutes, 10) || 60,
      livekit_room_name: roomName,
      status: 'scheduled',
      created_at: new Date().toISOString()
    };

    if (supabase) {
      try {
        await supabase.from('cohort_sessions').insert({
          cohort_id: id,
          title: session.title,
          scheduled_at: session.scheduled_at,
          duration_minutes: session.duration_minutes,
          livekit_room_name: roomName,
          status: 'scheduled'
        });
      } catch (_) {}
    }

    const list = inMemoryCohortSessions.get(id) || [];
    list.push(session);
    inMemoryCohortSessions.set(id, list);

    res.json({ success: true, session });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to schedule session' });
  }
});

// --- Phase 3: Mux Direct Upload & Playback Endpoints ---

/**
 * Request authenticated Mux Direct Upload URL for course videos
 * POST /api/mux/direct-upload { courseId, title, lessonNumber }
 */
app.post('/api/mux/direct-upload', async (req, res) => {
  try {
    const { courseId, title, lessonNumber } = req.body;

    if (!courseId || !title) {
      return res.status(400).json({ error: 'courseId and title are required' });
    }

    let uploadUrl = null;
    let uploadId = null;

    if (muxTokenId && muxTokenSecret && !muxTokenId.includes('demo')) {
      const upload = await mux.video.uploads.create({
        new_asset_settings: {
          playback_policy: ['signed']
        },
        cors_origin: '*'
      });
      uploadUrl = upload.url;
      uploadId = upload.id;
    } else {
      // Mock upload URL for dev testing
      uploadId = `mock-upload-${Date.now().toString(36)}`;
      uploadUrl = `/api/mock-upload/${uploadId}`;
      console.log(`[Dev] Mock Mux direct upload created: ${uploadId}`);
    }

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
});

/**
 * Generate signed Mux playback token
 * POST /api/mux/playback-token { playbackId, recordingId, videoId, userId }
 */
app.post('/api/mux/playback-token', async (req, res) => {
  try {
    const { playbackId, recordingId, videoId, userId, isHost } = req.body;

    if (!playbackId) {
      return res.status(400).json({ error: 'playbackId is required' });
    }

    // Phase 4: Token Gating with Access Control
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
    }

    let token = null;

    if (muxSigningKeyId && muxSigningKeyPrivate && !muxSigningKeyId.includes('demo')) {
      token = await mux.jwt.signPlaybackId(playbackId, {
        type: 'video',
        expiration: '2h'
      });
    } else {
      // Mock signed JWT for dev environment
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({
        sub: playbackId,
        aud: 'v',
        exp: Math.floor(Date.now() / 1000) + 7200,
        kid: muxSigningKeyId || 'mock-key'
      })).toString('base64url');
      token = `${header}.${payload}.mockSignaturePhase4`;
    }

    res.json({
      token,
      playbackId
    });
  } catch (err) {
    console.error('Error generating signed Mux playback token:', err);
    res.status(500).json({ error: err.message || 'Failed to sign playback token' });
  }
});

// Mock file upload receiver for local dev testing without live Mux credentials
app.put('/api/mock-upload/:id', (req, res) => {
  res.status(200).send('Uploaded successfully to mock storage');
});

// --- Phase 3: Webhook Endpoints ---

/**
 * LiveKit Webhook Receiver
 * POST /api/webhooks/livekit
 */
app.post('/api/webhooks/livekit', async (req, res) => {
  try {
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
    const authHeader = req.headers['authorization'];

    let event = null;

    if (livekitWebhookReceiver && authHeader) {
      try {
        event = await livekitWebhookReceiver.receive(rawBody, authHeader);
      } catch (sigErr) {
        console.warn('LiveKit webhook signature check failed:', sigErr.message);
        return res.status(401).json({ error: 'Invalid LiveKit signature' });
      }
    } else {
      // In development or test, allow unauthenticated mock testing
      event = req.body;
    }

    console.log(`LiveKit Webhook received: ${event?.event}`);

    // When an egress recording finishes, ingest output file into Mux
    if (event?.event === 'egress_ended' && event.egressInfo) {
      const egressInfo = event.egressInfo;
      const roomName = egressInfo.roomName;
      const fileUrl = egressInfo.fileResults?.[0]?.location || egressInfo.file?.location;
      const durationSeconds = Math.round((egressInfo.duration || 0) / 1000000000);

      console.log(`Egress completed for room ${roomName}. Output location: ${fileUrl}`);

      let muxAssetId = null;
      let muxPlaybackId = null;

      if (fileUrl && muxTokenId && !muxTokenId.includes('demo')) {
        try {
          const asset = await mux.video.assets.create({
            input: [{ url: fileUrl }],
            playback_policy: ['signed']
          });
          muxAssetId = asset.id;
          muxPlaybackId = asset.playback_ids?.find(p => p.policy === 'signed')?.id || asset.playback_ids?.[0]?.id;
        } catch (muxErr) {
          console.error('Error creating Mux asset from Egress URL:', muxErr);
        }
      } else {
        muxAssetId = `mock-mux-asset-${Date.now().toString(36)}`;
        muxPlaybackId = `mock-playback-${Date.now().toString(36)}`;
      }

      // Look up session by egress_id or room_name
      if (supabase) {
        const { data: session } = await supabase
          .from('sessions')
          .select('id, title')
          .or(`egress_id.eq.${egressInfo.egressId},livekit_room_name.eq.${roomName}`)
          .maybeSingle();

        if (session) {
          await supabase.from('recordings').insert({
            session_id: session.id,
            title: session.title + ' (Live Replay)',
            mux_asset_id: muxAssetId,
            mux_playback_id: muxPlaybackId,
            duration_seconds: durationSeconds || 0,
            status: muxPlaybackId && !muxPlaybackId.startsWith('mock-') ? 'processing' : 'ready',
            is_published: true,
            price: 0.00
          });
          console.log(`Inserted recording row for session: ${session.id}`);
        }
      }
    }

    res.json({ received: true });
  } catch (err) {
    console.error('Error processing LiveKit webhook:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Mux Webhook Receiver
 * POST /api/webhooks/mux
 */
app.post('/api/webhooks/mux', async (req, res) => {
  try {
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
    let event = null;

    if (muxWebhookSecret && !muxWebhookSecret.includes('demo') && req.headers['mux-signature']) {
      try {
        event = mux.webhooks.unwrap(rawBody, req.headers, muxWebhookSecret);
      } catch (sigErr) {
        console.warn('Mux webhook signature check failed:', sigErr.message);
        return res.status(401).json({ error: 'Invalid Mux signature' });
      }
    } else {
      event = req.body;
    }

    console.log(`Mux Webhook received: ${event?.type}`);

    if (event?.type === 'video.asset.ready') {
      const asset = event.data;
      const signedPlayback = asset.playback_ids?.find(p => p.policy === 'signed');
      const playbackId = signedPlayback ? signedPlayback.id : asset.playback_ids?.[0]?.id;
      const durationSeconds = Math.round(asset.duration || 0);

      console.log(`Mux Asset Ready: ${asset.id}, Playback ID: ${playbackId}`);

      if (supabase) {
        // 1. Update recordings table if matches asset ID
        const { data: updatedRec } = await supabase
          .from('recordings')
          .update({
            status: 'ready',
            mux_playback_id: playbackId,
            duration_seconds: durationSeconds
          })
          .eq('mux_asset_id', asset.id)
          .select('*, sessions(title, courses(title, profiles:host_id(email)))')
          .maybeSingle();

        if (updatedRec?.sessions?.courses?.profiles?.email) {
          sendEmail({
            to: updatedRec.sessions.courses.profiles.email,
            subject: `Replay Ready: ${updatedRec.sessions.title || 'Live Session'}`,
            templateName: 'replay_ready',
            referenceId: updatedRec.id,
            html: generateReplayReadyEmailHtml(updatedRec.sessions.title, updatedRec.sessions.courses.title)
          }).catch(e => console.error('Error sending replay ready email:', e.message));
        }

        // 2. Update course_videos table if matches asset or upload ID
        await supabase
          .from('course_videos')
          .update({
            status: 'ready',
            mux_asset_id: asset.id,
            mux_playback_id: playbackId,
            duration_seconds: durationSeconds
          })
          .or(`mux_asset_id.eq.${asset.id},mux_upload_id.eq.${asset.upload_id}`);
      }
    } else if (event?.type === 'video.asset.errored') {
      const asset = event.data;
      const errMsg = asset.errors?.messages?.[0] || 'Encoding failed';
      console.error(`Mux Asset Errored: ${asset.id} - ${errMsg}`);

      if (supabase) {
        await supabase
          .from('recordings')
          .update({ status: 'failed', error_message: errMsg })
          .eq('mux_asset_id', asset.id);

        await supabase
          .from('course_videos')
          .update({ status: 'failed', error_message: errMsg })
          .or(`mux_asset_id.eq.${asset.id},mux_upload_id.eq.${asset.upload_id}`);
      }
    }

    res.json({ received: true });
  } catch (err) {
    console.error('Error processing Mux webhook:', err);
    res.status(500).json({ error: err.message });
  }
});

// --- Phase 4: Paystack Payments & Access Control Endpoints ---

/**
 * 1. Initialize Paystack Transaction (or auto-grant if free)
 * POST /api/payments/initialize
 * Body: { itemType, itemId, userId, userEmail, redirectUrl }
 */
app.post('/api/payments/initialize', async (req, res) => {
  try {
    const { itemType, itemId, userId, userEmail, redirectUrl } = req.body;

    if (!itemType || !itemId || !userId || !userEmail) {
      return res.status(400).json({ error: 'itemType, itemId, userId, and userEmail are required' });
    }

    if (!['course', 'session', 'recording', 'course_video', 'cohort'].includes(itemType)) {
      return res.status(400).json({ error: 'Invalid itemType. Must be course, session, recording, course_video, or cohort' });
    }

    let itemTitle = 'Course Item';
    let amountKobo = 0;
    let parentCourseId = null;

    if (itemType === 'cohort') {
      let c = inMemoryCohorts.get(itemId);
      if (supabase) {
        try {
          const { data: dbC } = await supabase.from('cohorts').select('id, title, price_kobo').eq('id', itemId).single();
          if (dbC) c = dbC;
        } catch (_) {}
      }
      if (!c) return res.status(404).json({ error: 'Cohort or Inner Circle not found' });
      itemTitle = c.title;
      amountKobo = c.price_kobo || 0;
    } else if (supabase) {
      if (itemType === 'course') {
        const { data: c, error } = await supabase.from('courses').select('id, title, price, price_kobo').eq('id', itemId).single();
        if (error || !c) return res.status(404).json({ error: 'Course not found' });
        itemTitle = c.title;
        amountKobo = c.price_kobo > 0 ? c.price_kobo : Math.round((c.price || 0) * 100);
        parentCourseId = c.id;
      } else if (itemType === 'session') {
        const { data: s, error } = await supabase.from('sessions').select('id, title, price, price_kobo, course_id').eq('id', itemId).single();
        if (error || !s) return res.status(404).json({ error: 'Session not found' });
        itemTitle = s.title;
        amountKobo = s.price_kobo > 0 ? s.price_kobo : Math.round((s.price || 0) * 100);
        parentCourseId = s.course_id;
      } else if (itemType === 'recording') {
        const { data: r, error } = await supabase.from('recordings').select('id, title, price, price_kobo, sessions(course_id)').eq('id', itemId).single();
        if (error || !r) return res.status(404).json({ error: 'Replay not found' });
        itemTitle = r.title || 'Live Replay';
        amountKobo = r.price_kobo > 0 ? r.price_kobo : Math.round((r.price || 0) * 100);
        parentCourseId = r.sessions?.course_id || null;
      } else if (itemType === 'course_video') {
        const { data: cv, error } = await supabase.from('course_videos').select('id, title, price, price_kobo, course_id').eq('id', itemId).single();
        if (error || !cv) return res.status(404).json({ error: 'Video lesson not found' });
        itemTitle = cv.title;
        amountKobo = cv.price_kobo > 0 ? cv.price_kobo : Math.round((cv.price || 0) * 100);
        parentCourseId = cv.course_id;
      }
    }

    // A. Free Item Checkout -> Immediately grant access without Paystack redirect
    if (amountKobo <= 0) {
      if (supabase) {
        // Upsert access grant
        await supabase.from('access_grants').upsert({
          user_id: userId,
          item_type: itemType,
          item_id: itemId,
          source: 'free_enrollment',
          is_revoked: false
        }, { onConflict: 'user_id, item_type, item_id' });

        // If course or child item with parent course, also register enrollment
        if (parentCourseId) {
          await supabase.from('enrollments').upsert({
            student_id: userId,
            course_id: parentCourseId
          }, { onConflict: 'student_id, course_id' });
        }

        // If free cohort, register member
        if (itemType === 'cohort') {
          await supabase.from('cohort_members').upsert({
            cohort_id: itemId,
            user_id: userId,
            user_email: userEmail,
            status: 'active',
            paid_amount_kobo: 0
          }, { onConflict: 'cohort_id,user_id' });
        }
      }

      if (itemType === 'cohort') {
        inMemoryCohortMembers.set(`${itemId}:${userId}`, {
          id: `cm-${Date.now()}`,
          cohort_id: itemId,
          user_id: userId,
          user_email: userEmail,
          user_name: userEmail.split('@')[0],
          status: 'active',
          paid_amount_kobo: 0,
          joined_at: new Date().toISOString()
        });
      }

      return res.json({
        free: true,
        message: 'Successfully enrolled for free',
        itemType,
        itemId
      });
    }

    // B. Paid Item Checkout -> Initialize Paystack transaction
    const reference = `rimo_${itemType.substring(0, 3)}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const callbackUrl = redirectUrl || `http://localhost:${PORT}/checkout-callback.html`;

    // Record pending transaction in Supabase
    if (supabase) {
      await supabase.from('payments').insert({
        user_id: userId,
        item_type: itemType,
        item_id: itemId,
        course_id: parentCourseId,
        amount: (amountKobo / 100).toFixed(2),
        amount_kobo: amountKobo,
        currency: 'NGN',
        reference,
        status: 'pending',
        customer_email: userEmail,
        metadata: { itemTitle, itemType, itemId, userId }
      });
    }

    // Call Paystack API if live test key configured
    if (paystackSecretKey && !paystackSecretKey.includes('placeholder') && !paystackSecretKey.includes('demo')) {
      const paystackRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${paystackSecretKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: userEmail,
          amount: amountKobo,
          reference,
          callback_url: callbackUrl,
          metadata: {
            userId,
            itemType,
            itemId,
            itemTitle,
            custom_fields: [
              { display_name: 'Item Title', variable_name: 'item_title', value: itemTitle },
              { display_name: 'Item Type', variable_name: 'item_type', value: itemType }
            ]
          }
        })
      });

      const paystackData = await paystackRes.json();
      if (!paystackData.status) {
        throw new Error(paystackData.message || 'Paystack initialization failed');
      }

      return res.json({
        authorization_url: paystackData.data.authorization_url,
        access_code: paystackData.data.access_code,
        reference
      });
    } else {
      // Dev Mock Checkout Fallback
      return res.json({
        authorization_url: `/checkout-callback.html?reference=${reference}&mock=true`,
        reference,
        mock: true
      });
    }
  } catch (err) {
    console.error('Error initializing payment:', err);
    res.status(500).json({ error: err.message || 'Payment initialization failed' });
  }
});

/**
 * 2. Verify Paystack Transaction
 * GET /api/payments/verify/:reference
 */
app.get('/api/payments/verify/:reference', async (req, res) => {
  try {
    const { reference } = req.params;
    const isMock = req.query.mock === 'true';

    let verified = false;
    let paystackData = null;

    if (isMock || paystackSecretKey.includes('demo') || paystackSecretKey.includes('placeholder')) {
      // Mock verification for local testing
      verified = true;
      paystackData = { status: 'success', channel: 'mock_card' };
    } else {
      // Real Paystack verification API
      const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${paystackSecretKey}`
        }
      });
      const result = await verifyRes.json();
      if (result.status && result.data.status === 'success') {
        verified = true;
        paystackData = result.data;
      }
    }

    if (!verified) {
      if (supabase) {
        await supabase.from('payments').update({ status: 'failed' }).eq('reference', reference);
      }
      return res.status(400).json({ status: 'failed', error: 'Payment verification failed or was declined' });
    }

    // Idempotently activate payment and access grant
    let paymentRecord = null;
    if (supabase) {
      // 1. Update payment status to success
      const { data: updatedPayment } = await supabase
        .from('payments')
        .update({
          status: 'success',
          paid_at: new Date().toISOString(),
          channel: paystackData?.channel || 'card'
        })
        .eq('reference', reference)
        .select('*')
        .single();

      paymentRecord = updatedPayment;

      // 2. Grant access
      if (paymentRecord) {
        await supabase.from('access_grants').upsert({
          user_id: paymentRecord.user_id,
          item_type: paymentRecord.item_type,
          item_id: paymentRecord.item_id,
          source: 'purchase',
          payment_id: paymentRecord.id,
          is_revoked: false
        }, { onConflict: 'user_id, item_type, item_id' });

        // If purchased course, also insert enrollment
        if (paymentRecord.item_type === 'course') {
          await supabase.from('enrollments').upsert({
            student_id: paymentRecord.user_id,
            course_id: paymentRecord.item_id
          }, { onConflict: 'student_id, course_id' });
        }

        // If purchased cohort, add active membership
        if (paymentRecord.item_type === 'cohort') {
          await supabase.from('cohort_members').upsert({
            cohort_id: paymentRecord.item_id,
            user_id: paymentRecord.user_id,
            user_email: paymentRecord.customer_email,
            status: 'active',
            paid_amount_kobo: paymentRecord.amount_kobo,
            payment_reference: paymentRecord.reference
          }, { onConflict: 'cohort_id,user_id' });
        }
      }

      if (paymentRecord && paymentRecord.item_type === 'cohort') {
        inMemoryCohortMembers.set(`${paymentRecord.item_id}:${paymentRecord.user_id}`, {
          id: `cm-${Date.now()}`,
          cohort_id: paymentRecord.item_id,
          user_id: paymentRecord.user_id,
          user_email: paymentRecord.customer_email,
          user_name: paymentRecord.customer_email.split('@')[0],
          status: 'active',
          paid_amount_kobo: paymentRecord.amount_kobo,
          payment_reference: paymentRecord.reference,
          joined_at: new Date().toISOString()
        });
      }
    }

    res.json({
      status: 'success',
      reference,
      payment: paymentRecord
    });
  } catch (err) {
    console.error('Error verifying payment:', err);
    res.status(500).json({ error: err.message || 'Payment verification failed' });
  }
});

/**
 * 3. Paystack Webhook Handler (Source of Truth)
 * POST /api/webhooks/paystack
 */
app.post('/api/webhooks/paystack', async (req, res) => {
  try {
    // 1. Verify HMAC SHA512 signature using raw body
    const paystackSignature = req.headers['x-paystack-signature'];
    if (paystackSecretKey && !paystackSecretKey.includes('demo') && !paystackSecretKey.includes('placeholder')) {
      const hash = crypto.createHmac('sha512', paystackSecretKey).update(req.rawBody).digest('hex');
      if (hash !== paystackSignature) {
        console.warn('Paystack webhook signature mismatch');
        return res.status(400).send('Invalid signature');
      }
    }

    const event = req.body;
    const eventType = event.event;
    const data = event.data;

    // Handle Charge Success (Idempotent)
    if (eventType === 'charge.success') {
      const reference = data.reference;
      console.log(`Paystack Webhook: charge.success for ref ${reference}`);

      if (supabase) {
        // Check if payment is already processed
        const { data: existingPayment } = await supabase
          .from('payments')
          .select('*')
          .eq('reference', reference)
          .single();

        if (existingPayment && existingPayment.status === 'success') {
          console.log(`Payment ref ${reference} already processed. Skipping duplicate grant.`);
          return res.status(200).send('Already processed');
        }

        // Update payment to success
        const { data: paymentRecord } = await supabase
          .from('payments')
          .update({
            status: 'success',
            paid_at: new Date().toISOString(),
            channel: data.channel || 'card'
          })
          .eq('reference', reference)
          .select('*')
          .single();

        if (paymentRecord) {
          // Create access grant
          await supabase.from('access_grants').upsert({
            user_id: paymentRecord.user_id,
            item_type: paymentRecord.item_type,
            item_id: paymentRecord.item_id,
            source: 'purchase',
            payment_id: paymentRecord.id,
            is_revoked: false
          }, { onConflict: 'user_id, item_type, item_id' });

          // If course, update enrollments
          if (paymentRecord.item_type === 'course') {
            await supabase.from('enrollments').upsert({
              student_id: paymentRecord.user_id,
              course_id: paymentRecord.item_id
            }, { onConflict: 'student_id, course_id' });
          }

          // Dispatch purchase receipt email
          const buyerEmail = paymentRecord.customer_email || data.customer?.email;
          if (buyerEmail) {
            sendEmail({
              to: buyerEmail,
              subject: `Receipt: ${paymentRecord.metadata?.itemTitle || 'Your Rimostage Order'}`,
              templateName: 'purchase_receipt',
              referenceId: reference,
              html: generateReceiptEmailHtml(paymentRecord)
            }).catch(e => console.error('Error sending receipt email:', e.message));
          }
        }
      }
    } else if (eventType === 'refund.processed' || eventType === 'charge.refunded') {
      const reference = data.reference;
      console.log(`Paystack Webhook: refund for ref ${reference}`);

      if (supabase) {
        const { data: payment } = await supabase
          .from('payments')
          .update({
            status: 'refunded',
            refunded_at: new Date().toISOString()
          })
          .eq('reference', reference)
          .select('id')
          .single();

        if (payment) {
          await supabase
            .from('access_grants')
            .update({ is_revoked: true })
            .eq('payment_id', payment.id);
        }
      }
    }

    res.status(200).send('Webhook processed');
  } catch (err) {
    console.error('Error handling Paystack webhook:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 4. Host/Admin Refund Endpoint
 * POST /api/payments/refund
 * Body: { paymentId, reason, hostId }
 */
app.post('/api/payments/refund', async (req, res) => {
  try {
    const { paymentId, reason } = req.body;

    if (!paymentId) {
      return res.status(400).json({ error: 'paymentId is required' });
    }

    if (!supabase) {
      return res.status(500).json({ error: 'Supabase admin client not initialized' });
    }

    // 1. Fetch payment
    const { data: payment, error: pErr } = await supabase
      .from('payments')
      .select('*')
      .eq('id', paymentId)
      .single();

    if (pErr || !payment) {
      return res.status(404).json({ error: 'Payment record not found' });
    }

    // 2. Mark payment refunded
    await supabase
      .from('payments')
      .update({
        status: 'refunded',
        refund_reason: reason || 'Host initiated refund',
        refunded_at: new Date().toISOString()
      })
      .eq('id', paymentId);

    // 3. Revoke access grant
    await supabase
      .from('access_grants')
      .update({ is_revoked: true })
      .eq('payment_id', paymentId);

    // 4. If course, also remove from enrollments
    if (payment.item_type === 'course') {
      await supabase
        .from('enrollments')
        .delete()
        .eq('student_id', payment.user_id)
        .eq('course_id', payment.item_id);
    }

    res.json({
      success: true,
      message: 'Payment refunded successfully and student access has been revoked'
    });
  } catch (err) {
    console.error('Error processing refund:', err);
    res.status(500).json({ error: err.message || 'Refund failed' });
  }
});

/**
 * Email Delivery & Idempotent Reminder System (Phase 5-6)
 */
async function sendEmail({ to, subject, html, text, templateName, referenceId }) {
  if (!to) return { skipped: true, reason: 'No recipient' };

  // 1. Check idempotency in email_logs
  if (supabase && templateName && referenceId) {
    try {
      const { data: existing } = await supabase
        .from('email_logs')
        .select('id')
        .eq('recipient_email', to)
        .eq('template_name', templateName)
        .eq('reference_id', referenceId)
        .maybeSingle();

      if (existing) {
        console.log(`[Email] Skipped duplicate: ${templateName} to ${to} (ref: ${referenceId})`);
        return { skipped: true, reason: 'Already sent' };
      }
    } catch (e) {
      console.warn('Idempotency check warning:', e.message);
    }
  }

  const resendApiKey = process.env.RESEND_API_KEY || '';
  const brevoApiKey = process.env.BREVO_API_KEY || '';
  const fromEmail = process.env.EMAIL_FROM || 'Rimostage <notifications@rimostage.com>';
  let sent = false;
  let errorMsg = null;

  try {
    if (resendApiKey && !resendApiKey.includes('placeholder')) {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [to],
          subject,
          html,
          text: text || html.replace(/<[^>]*>?/gm, '')
        })
      });
      if (resp.ok) sent = true;
      else errorMsg = await resp.text();
    } else if (brevoApiKey && !brevoApiKey.includes('placeholder')) {
      const cleanFrom = fromEmail.includes('<') ? fromEmail.replace(/.*<(.+)>/, '$1') : fromEmail;
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoApiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sender: { email: cleanFrom, name: 'Rimostage' },
          to: [{ email: to }],
          subject,
          htmlContent: html
        })
      });
      if (resp.ok) sent = true;
      else errorMsg = await resp.text();
    } else {
      // Dev mode: simulated delivery
      console.log(`[Email Service (Dev Mode)] Delivered to ${to} | Subject: "${subject}" | Template: ${templateName || 'general'}`);
      sent = true;
    }
  } catch (err) {
    errorMsg = err.message;
    console.error(`[Email Service Error]`, err);
  }

  // Record delivery in email_logs
  if (supabase && templateName && referenceId) {
    try {
      await supabase.from('email_logs').insert({
        recipient_email: to,
        template_name: templateName,
        reference_id: referenceId,
        status: sent ? 'sent' : 'failed',
        error_message: errorMsg
      });
    } catch (e) {
      console.warn('Failed to insert email_logs:', e.message);
    }
  }

  return { sent, error: errorMsg };
}

function generateWelcomeEmailHtml(name) {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 2rem; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #0f2b5c; margin-top: 0;">Welcome to Rimostage</h2>
      <p style="color: #334155; font-size: 15px; line-height: 1.6;">Hello ${name || 'there'},</p>
      <p style="color: #334155; font-size: 15px; line-height: 1.6;">Your Rimostage account is ready. Experience live stage classes with real-time screen and camera compositing, crystal-clear replays, and video lessons tailored for fast, reliable delivery.</p>
      <div style="margin: 2rem 0;">
        <a href="http://localhost:${PORT}/login.html" style="background: #0f2b5c; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 20px; font-weight: 600; display: inline-block;">Go to Your Dashboard</a>
      </div>
      <p style="color: #64748b; font-size: 13px; border-top: 1px solid #e2e8f0; padding-top: 1rem;">Rimostage — Interactive Live Stage & Course Learning Platform</p>
    </div>
  `;
}

function generateReceiptEmailHtml(p) {
  const itemTitle = p.metadata?.itemTitle || p.item_type || 'Digital Content';
  const amountNGN = (p.amount_kobo ? (p.amount_kobo / 100) : (p.amount || 0)).toLocaleString();
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 2rem; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #0f2b5c; margin-top: 0;">Payment Receipt</h2>
      <p style="color: #334155; font-size: 15px; line-height: 1.6;">Thank you for your purchase on Rimostage. Your access has been confirmed.</p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 1.25rem; margin: 1.5rem 0;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Item:</td>
            <td style="padding: 6px 0; text-align: right; font-weight: 600; color: #0f2b5c;">${itemTitle}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Reference:</td>
            <td style="padding: 6px 0; text-align: right; font-family: monospace; color: #334155;">${p.reference}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Date:</td>
            <td style="padding: 6px 0; text-align: right; color: #334155;">${new Date().toLocaleDateString()}</td>
          </tr>
          <tr style="border-top: 1px solid #cbd5e1;">
            <td style="padding: 10px 0 0 0; font-weight: 700; color: #0f2b5c;">Amount Paid:</td>
            <td style="padding: 10px 0 0 0; text-align: right; font-size: 16px; font-weight: 800; color: #0f2b5c;">₦${amountNGN}</td>
          </tr>
        </table>
      </div>
      <p style="color: #334155; font-size: 14px;">You can view and access your purchased items in your Student Library at any time.</p>
      <p style="color: #64748b; font-size: 13px; border-top: 1px solid #e2e8f0; padding-top: 1rem;">Rimostage Transactions</p>
    </div>
  `;
}

function generateReminderEmailHtml(sessionTitle, timeRemaining, scheduledTime, courseTitle) {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 2rem; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #0f2b5c; margin-top: 0;">Class Reminder: ${timeRemaining} to Go</h2>
      <p style="color: #334155; font-size: 15px; line-height: 1.6;">Your upcoming live session is starting soon.</p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 1.25rem; margin: 1.5rem 0;">
        <h3 style="color: #0f2b5c; margin: 0 0 0.5rem 0;">${sessionTitle}</h3>
        <p style="color: #64748b; font-size: 14px; margin: 0 0 0.5rem 0;">Course: ${courseTitle || 'Live Course'}</p>
        <p style="color: #334155; font-size: 14px; font-weight: 600; margin: 0;">Scheduled for: ${scheduledTime}</p>
      </div>
      <div style="margin: 1.5rem 0;">
        <a href="http://localhost:${PORT}/student-dashboard.html" style="background: #0f2b5c; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 20px; font-weight: 600; display: inline-block;">Open Student Dashboard</a>
      </div>
      <p style="color: #64748b; font-size: 12px; border-top: 1px solid #e2e8f0; padding-top: 1rem;">To turn off session reminders, visit Settings in your Student Dashboard.</p>
    </div>
  `;
}

function generateReplayReadyEmailHtml(sessionTitle, courseTitle) {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 2rem; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #0f2b5c; margin-top: 0;">Replay Ready: ${sessionTitle}</h2>
      <p style="color: #334155; font-size: 15px; line-height: 1.6;">The recording for your class in <strong>${courseTitle || 'your course'}</strong> has been processed and is now available for on-demand playback.</p>
      <div style="margin: 1.5rem 0;">
        <a href="http://localhost:${PORT}/student-dashboard.html" style="background: #0f2b5c; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 20px; font-weight: 600; display: inline-block;">Watch Replay Now</a>
      </div>
      <p style="color: #64748b; font-size: 13px; border-top: 1px solid #e2e8f0; padding-top: 1rem;">Rimostage On-Demand Playback</p>
    </div>
  `;
}

/**
 * Automated Idempotent Reminder Dispatcher
 */
async function checkUpcomingClassReminders() {
  if (!supabase) return;
  try {
    const now = new Date();
    // 24h window: sessions scheduled between 23.5 and 24.5 hours from now
    const start24h = new Date(now.getTime() + 23.5 * 60 * 60 * 1000).toISOString();
    const end24h = new Date(now.getTime() + 24.5 * 60 * 60 * 1000).toISOString();

    // 1h window: sessions scheduled between 45 and 75 minutes from now
    const start1h = new Date(now.getTime() + 45 * 60 * 1000).toISOString();
    const end1h = new Date(now.getTime() + 75 * 60 * 1000).toISOString();

    const { data: sessions24h } = await supabase
      .from('sessions')
      .select('id, title, scheduled_at, course_id, courses(id, title)')
      .gte('scheduled_at', start24h)
      .lte('scheduled_at', end24h);

    const { data: sessions1h } = await supabase
      .from('sessions')
      .select('id, title, scheduled_at, course_id, courses(id, title)')
      .gte('scheduled_at', start1h)
      .lte('scheduled_at', end1h);

    for (const session of (sessions24h || [])) {
      await dispatchSessionReminders(session, 'reminder_24h', '24 hours');
    }
    for (const session of (sessions1h || [])) {
      await dispatchSessionReminders(session, 'reminder_1h', '1 hour');
    }
  } catch (err) {
    console.error('Error in reminder scheduler:', err);
  }
}

async function dispatchSessionReminders(session, templateName, timeLabel) {
  try {
    // Find students enrolled or with grant for this course/session whose reminder_emails_enabled = true
    const { data: enrollments } = await supabase
      .from('enrollments')
      .select('student_id, profiles:student_id(email, full_name, reminder_emails_enabled)')
      .eq('course_id', session.course_id);

    const recipients = (enrollments || [])
      .map(e => e.profiles)
      .filter(p => p && p.email && p.reminder_emails_enabled !== false);

    for (const recipient of recipients) {
      await sendEmail({
        to: recipient.email,
        subject: `Class in ${timeLabel}: ${session.title}`,
        templateName,
        referenceId: `${session.id}_${templateName}`,
        html: generateReminderEmailHtml(
          session.title,
          timeLabel,
          new Date(session.scheduled_at).toLocaleString(),
          session.courses?.title
        )
      });
    }
  } catch (err) {
    console.error(`Error dispatching reminder ${templateName} for session ${session.id}:`, err);
  }
}

// Start scheduler: initial check after 15s, then recurring every 15 minutes
setTimeout(checkUpcomingClassReminders, 15000);
setInterval(checkUpcomingClassReminders, 15 * 60 * 1000);

/**
 * System Diagnostic /health Endpoint
 * GET /health
 */
app.get('/health', async (req, res) => {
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
});

/**
 * Replay & Lesson View Counter Increment
 * POST /api/views/increment
 */
app.post('/api/views/increment', async (req, res) => {
  try {
    const { itemType, itemId } = req.body;
    if (!itemType || !itemId || !['recording', 'course_video'].includes(itemType)) {
      return res.status(400).json({ error: 'Valid itemType and itemId are required' });
    }

    if (supabase) {
      const table = itemType === 'recording' ? 'recordings' : 'course_videos';
      // Fetch current count and increment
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
});

/**
 * Session Attendance & Recording Consent Endpoint
 * POST /api/room/attendance
 */
app.post('/api/room/attendance', async (req, res) => {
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
});

/**
 * User Notification Preferences Endpoints
 * GET /api/user/preferences/:userId
 * POST /api/user/preferences/:userId
 */
app.get('/api/user/preferences/:userId', async (req, res) => {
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
});

app.post('/api/user/preferences/:userId', async (req, res) => {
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
});

/**
 * Room Moderation Endpoints (Host Kick, Mute, Message Deletion, Links Toggle)
 */
app.post('/api/room/mute-participant', async (req, res) => {
  try {
    const { roomName, participantIdentity, muteTrackSid } = req.body;
    if (livekitRoomService && roomName && participantIdentity && muteTrackSid) {
      await livekitRoomService.mutePublishedTrack(roomName, participantIdentity, muteTrackSid, true);
    }
    res.json({ success: true, message: 'Participant track muted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/room/remove-participant', async (req, res) => {
  try {
    const { roomName, participantIdentity } = req.body;
    if (livekitRoomService && roomName && participantIdentity) {
      await livekitRoomService.removeParticipant(roomName, participantIdentity);
    }
    res.json({ success: true, message: 'Participant removed from live stage' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/room/toggle-links', async (req, res) => {
  try {
    const { sessionId, linksAllowed } = req.body;
    if (supabase && sessionId) {
      await supabase.from('sessions').update({ links_allowed: Boolean(linksAllowed) }).eq('id', sessionId);
    }
    res.json({ success: true, linksAllowed: Boolean(linksAllowed) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/room/delete-message', async (req, res) => {
  try {
    const { messageId, hostId } = req.body;
    if (supabase && messageId) {
      await supabase.from('messages').update({ is_deleted: true, deleted_by: hostId || null }).eq('id', messageId);
    }
    res.json({ success: true, message: 'Message removed by host' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Beta Feedback & Invite System
 */
app.post('/api/feedback', async (req, res) => {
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
});

app.post('/api/beta/verify-code', async (req, res) => {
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
});

app.get('/api/system/settings', async (req, res) => {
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
});

/**
 * 5. Enhanced Host Analytics & Revenue Summary Endpoint
 * GET /api/host/revenue/:hostId
 */
app.get('/api/host/revenue/:hostId', async (req, res) => {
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

    // 1. Fetch courses owned by host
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

    // 2. Query transactions for host's courses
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

        // Daily time-series aggregation
        const dateKey = new Date(p.created_at).toISOString().slice(0, 10);
        if (!dateMap[dateKey]) {
          dateMap[dateKey] = { date: dateKey, revenueNGN: 0, count: 0 };
        }
        dateMap[dateKey].revenueNGN += (kobo / 100);
        dateMap[dateKey].count += 1;
      }
    });

    // 3. Query Session Attendance counts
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

    // 4. Query Replays & Video Lesson Views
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

    // Build sorted time-series array (last 14 days if sparse)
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
});

/**
 * Client Error Reporting Endpoint
 * POST /api/log-client-error
 */
app.post('/api/log-client-error', (req, res) => {
  const { message, source, lineno, colno, stack, url } = req.body || {};
  console.error(`[Frontend Error Telemetry] ${message} | Source: ${source}:${lineno}:${colno} | URL: ${url}`);
  if (stack) console.error(`Stack: ${stack}`);
  res.json({ received: true });
});

// Fallback route for SPA
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) {
    return next();
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Explicit JSON 404 handler for all unhandled /api/* routes (never return HTML for API requests)
app.all('/api/*', (req, res) => {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

// JSON error handler for any unhandled /api errors
app.use('/api', (err, req, res, next) => {
  console.error('[API Unhandled Error]', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal Server Error' });
});

app.listen(PORT, () => {
  console.log(`Rimostage server running at http://localhost:${PORT}`);
});
