import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { AccessToken, EgressClient, EncodedFileOutput, WebhookReceiver, RoomServiceClient } from 'livekit-server-sdk';
import Mux from '@mux/mux-node';
import { createClient } from '@supabase/supabase-js';
import { createAdminRouter } from './routes/admin.js';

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

// Retain rawBody for cryptographic webhook signature verification & allow image uploads
app.use(express.json({
  limit: '12mb',
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));

// Ensure public/uploads directory exists for avatar, banner & gallery image uploads
const UPLOADS_DIR = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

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

      const isAlreadyRegistered = error.message && /already|exists|registered/i.test(error.message);
      if (isAlreadyRegistered && assignedRole === 'host') {
        try {
          const anonKey = process.env.SUPABASE_ANON_KEY || supabaseKey;
          const tempClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
          const { data: verifyData, error: verifyErr } = await tempClient.auth.signInWithPassword({ email, password });

          if (verifyErr || !verifyData?.user) {
            return res.status(400).json({
              error: 'An account with this email already exists. Enter your existing account password to upgrade to Instructor, or sign in.'
            });
          }

          const existingUser = verifyData.user;
          const updatedName = full_name || existingUser.user_metadata?.full_name || userName;
          await supabase.auth.admin.updateUserById(existingUser.id, {
            user_metadata: {
              ...(existingUser.user_metadata || {}),
              full_name: updatedName,
              role: 'host'
            }
          });

          await supabase.from('profiles').upsert({
            id: existingUser.id,
            email: existingUser.email,
            full_name: updatedName,
            role: 'host'
          });

          return res.json({
            success: true,
            upgraded: true,
            user: {
              id: existingUser.id,
              email: existingUser.email,
              role: 'host',
              full_name: updatedName
            }
          });
        } catch (upgradeErr) {
          return res.status(400).json({ error: upgradeErr.message || 'Could not upgrade account to instructor.' });
        }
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

// Server-assisted user login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const { createClient } = await import('@supabase/supabase-js');
    const clientSb = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_ANON_KEY
    );

    const { data, error } = await clientSb.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password
    });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    let role = data.user?.user_metadata?.role || 'student';
    if (supabase) {
      try {
        const { data: prof } = await supabase
          .from('profiles')
          .select('role, full_name')
          .eq('id', data.user.id)
          .maybeSingle();
        if (prof?.role) role = prof.role;
      } catch (_) {}
    }

    return res.json({
      success: true,
      session: data.session,
      user: data.user,
      role
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Internal login error' });
  }
});

// Server-assisted password reset (instant without email rate limits)
app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { email, newPassword } = req.body || {};
    if (!email || !newPassword) {
      return res.status(400).json({ error: 'Email and new password are required' });
    }

    if (!supabase) {
      return res.status(503).json({ error: 'Supabase admin is not configured on the server' });
    }

    const pwdCheck = validateStrongPassword(newPassword);
    if (!pwdCheck.valid) {
      return res.status(400).json({ error: pwdCheck.message });
    }

    // Find user by email
    const { data: usersData, error: listErr } = await supabase.auth.admin.listUsers();
    if (listErr) throw listErr;

    const user = usersData?.users?.find(u => u.email.toLowerCase() === email.trim().toLowerCase());
    if (!user) {
      return res.status(404).json({ error: 'No account found with this email address.' });
    }

    const { error: updateErr } = await supabase.auth.admin.updateUserById(user.id, {
      password: newPassword
    });

    if (updateErr) throw updateErr;

    return res.json({
      success: true,
      message: 'Password updated successfully! You can now sign in with your new password.'
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error updating password' });
  }
});

// LiveKit room access token
app.post('/api/livekit/token', async (req, res) => {
  try {
    const { roomName, identity, name, isHost, sessionId, userId } = req.body;

    if (!roomName || !identity) {
      return res.status(400).json({ error: 'roomName and identity are required' });
    }

    // Phase 4: Access control check for students joining a live session (Exempt guest mode)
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
const inMemoryWallets = new Map(); // userId -> balanceKobo
const inMemoryTransactions = new Map(); // userId -> Array of transactions
const inMemoryPayoutRequests = [];
const inMemoryCourses = new Map();

/**
 * UNIFIED WALLET & FINANCIAL LEDGER SYSTEM
 * Fully synchronized between Learners (Students) and Hosts
 */

// 1. Get Wallet Balance
app.get('/api/wallet/balance', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) {
      return res.status(400).json({ error: 'User ID is required' });
    }

    let balanceKobo = inMemoryWallets.get(userId) || 0;
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('wallets')
          .select('balance_kobo')
          .eq('user_id', userId)
          .maybeSingle();

        if (data) {
          balanceKobo = parseInt(data.balance_kobo, 10) || 0;
        } else if (!error) {
          // Provision initial wallet
          await supabase.from('wallets').insert({ user_id: userId, balance_kobo: balanceKobo });
        }
      } catch (dbErr) {
        console.warn('Wallet fetch DB fallback:', dbErr.message);
      }
    }

    inMemoryWallets.set(userId, balanceKobo);
    const balanceNGN = `₦${(balanceKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;

    res.json({
      success: true,
      userId,
      balanceKobo,
      balanceNGN,
      currency: 'NGN'
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error fetching wallet balance' });
  }
});

// 2. Deposit into Wallet (Learner or Host)
app.post('/api/wallet/deposit', async (req, res) => {
  try {
    const { userId, amountKobo, amountNGN, reference, description } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'User ID is required' });

    let depositKobo = parseInt(amountKobo, 10);
    if (!depositKobo && amountNGN) {
      depositKobo = Math.round(parseFloat(amountNGN) * 100);
    }
    if (!depositKobo || depositKobo <= 0) {
      return res.status(400).json({ error: 'Deposit amount must be greater than zero' });
    }

    let currentBalanceKobo = inMemoryWallets.get(userId) || 0;
    let walletId = null;

    if (supabase) {
      try {
        const { data: w } = await supabase
          .from('wallets')
          .select('id, balance_kobo')
          .eq('user_id', userId)
          .maybeSingle();

        if (w) {
          walletId = w.id;
          currentBalanceKobo = parseInt(w.balance_kobo, 10) || 0;
        }
      } catch (_) {}
    }

    const newBalanceKobo = currentBalanceKobo + depositKobo;
    const ref = reference || `DEP-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const desc = description || 'Wallet Deposit';

    if (supabase) {
      try {
        if (walletId) {
          await supabase
            .from('wallets')
            .update({ balance_kobo: newBalanceKobo, updated_at: new Date().toISOString() })
            .eq('user_id', userId);
        } else {
          const { data: createdW } = await supabase
            .from('wallets')
            .insert({ user_id: userId, balance_kobo: newBalanceKobo })
            .select()
            .single();
          if (createdW) walletId = createdW.id;
        }

        await supabase.from('wallet_transactions').insert({
          wallet_id: walletId,
          user_id: userId,
          type: 'deposit',
          amount_kobo: depositKobo,
          balance_after_kobo: newBalanceKobo,
          status: 'completed',
          reference: ref,
          description: desc
        });
      } catch (dbErr) {
        console.warn('Wallet deposit DB fallback:', dbErr.message);
      }
    }

    inMemoryWallets.set(userId, newBalanceKobo);

    const userTxList = inMemoryTransactions.get(userId) || [];
    userTxList.unshift({
      id: `tx-${Date.now()}`,
      type: 'deposit',
      amountKobo: depositKobo,
      balanceAfterKobo: newBalanceKobo,
      status: 'completed',
      reference: ref,
      description: desc,
      createdAt: new Date().toISOString()
    });
    inMemoryTransactions.set(userId, userTxList);

    res.json({
      success: true,
      message: `Successfully deposited ₦${(depositKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}!`,
      newBalanceKobo,
      balanceNGN: `₦${(newBalanceKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`,
      reference: ref
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error processing deposit' });
  }
});

// 3. Withdraw from Wallet (Learner or Host)
app.post('/api/wallet/withdraw', async (req, res) => {
  try {
    const { userId, amountKobo, amountNGN, bankName, accountNumber, accountName } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'User ID is required' });
    if (!bankName || !accountNumber || !accountName) {
      return res.status(400).json({ error: 'Bank name, account number, and account name are required' });
    }

    let withdrawKobo = parseInt(amountKobo, 10);
    if (!withdrawKobo && amountNGN) {
      withdrawKobo = Math.round(parseFloat(amountNGN) * 100);
    }
    if (!withdrawKobo || withdrawKobo <= 0) {
      return res.status(400).json({ error: 'Withdrawal amount must be greater than zero' });
    }

    let currentBalanceKobo = inMemoryWallets.get(userId) || 0;
    let walletId = null;

    if (supabase) {
      try {
        const { data: w } = await supabase
          .from('wallets')
          .select('id, balance_kobo')
          .eq('user_id', userId)
          .maybeSingle();

        if (w) {
          walletId = w.id;
          currentBalanceKobo = parseInt(w.balance_kobo, 10) || 0;
        }
      } catch (_) {}
    }

    if (currentBalanceKobo < withdrawKobo) {
      return res.status(400).json({
        error: `Insufficient wallet balance. Available: ₦${(currentBalanceKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}, Requested: ₦${(withdrawKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}.`
      });
    }

    const newBalanceKobo = currentBalanceKobo - withdrawKobo;
    const ref = `WTH-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const desc = `Withdrawal payout to ${bankName} (${accountNumber})`;

    if (supabase) {
      try {
        await supabase
          .from('wallets')
          .update({ balance_kobo: newBalanceKobo, updated_at: new Date().toISOString() })
          .eq('user_id', userId);

        await supabase.from('wallet_transactions').insert({
          wallet_id: walletId,
          user_id: userId,
          type: 'withdrawal',
          amount_kobo: withdrawKobo,
          balance_after_kobo: newBalanceKobo,
          status: 'pending',
          reference: ref,
          description: desc
        });

        await supabase.from('payout_requests').insert({
          user_id: userId,
          amount_kobo: withdrawKobo,
          bank_name: bankName,
          account_number: accountNumber,
          account_name: accountName,
          status: 'pending'
        });
      } catch (err) {
        console.warn('Withdrawal DB fallback:', err.message);
      }
    }

    inMemoryWallets.set(userId, newBalanceKobo);
    const userTxList = inMemoryTransactions.get(userId) || [];
    userTxList.unshift({
      id: `tx-${Date.now()}`,
      type: 'withdrawal',
      amountKobo: withdrawKobo,
      balanceAfterKobo: newBalanceKobo,
      status: 'pending',
      reference: ref,
      description: desc,
      createdAt: new Date().toISOString()
    });
    inMemoryTransactions.set(userId, userTxList);

    res.json({
      success: true,
      message: `Withdrawal request for ₦${(withdrawKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })} submitted successfully! Funds will be transferred to ${bankName} (${accountNumber}).`,
      newBalanceKobo,
      balanceNGN: `₦${(newBalanceKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`,
      reference: ref
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error processing withdrawal' });
  }
});

// 4. Get Wallet Transaction Ledger
app.get('/api/wallet/transactions', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'User ID is required' });

    let transactions = [];
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('wallet_transactions')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(100);

        if (!error && data && data.length > 0) {
          transactions = data;
        }
      } catch (_) {}
    }

    if (transactions.length === 0) {
      transactions = inMemoryTransactions.get(userId) || [];
    }

    // Ensure every transaction has a reference number
    transactions = transactions.map((tx, idx) => ({
      ...tx,
      reference: tx.reference || `RIMO-TX-${String(tx.id || idx).slice(0, 8).toUpperCase()}`
    }));

    res.json({
      success: true,
      transactions
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error fetching transactions' });
  }
});

// 4b. Unified Billing & Transaction History (Payments + Wallet Deposits/Withdrawals + Tickets + Earnings)
const inMemoryTickets = new Map(); // userId => []

app.get('/api/billing/history', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'User ID is required' });

    const allItems = [];
    const seenRefs = new Set();

    // 1. Fetch wallet_transactions
    let walletTxs = [];
    if (supabase) {
      try {
        const { data } = await supabase
          .from('wallet_transactions')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(200);
        if (data) walletTxs = data;
      } catch (_) {}
    }
    const memTxs = inMemoryTransactions.get(userId) || [];
    const mergedWalletTxs = [...walletTxs, ...memTxs];

    mergedWalletTxs.forEach((tx, idx) => {
      const ref = tx.reference || `RIMO-WLT-${String(tx.id || idx).slice(0, 8).toUpperCase()}`;
      if (seenRefs.has(ref)) return;
      seenRefs.add(ref);
      const txType = (tx.type || 'deposit').toLowerCase();
      const isCredit = ['deposit', 'earning', 'refund'].includes(txType);
      allItems.push({
        id: tx.id || ref,
        reference: ref,
        type: txType,
        categoryLabel: txType === 'deposit' ? 'Wallet Deposit'
          : txType === 'withdrawal' ? 'Wallet Withdrawal'
          : txType === 'earning' ? 'Creator Earning'
          : txType === 'refund' ? 'Refund'
          : txType === 'ticket' ? 'Event / Cohort Ticket'
          : 'Program Purchase',
        description: tx.description || 'Wallet Transaction',
        amount_kobo: parseInt(tx.amount_kobo ?? tx.amountKobo ?? 0, 10) || 0,
        direction: isCredit ? 'credit' : 'debit',
        status: tx.status || 'completed',
        created_at: tx.created_at || tx.createdAt || new Date().toISOString()
      });
    });

    // 2. Fetch Paystack / direct payments table
    if (supabase) {
      try {
        const { data: payments } = await supabase
          .from('payments')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(200);

        (payments || []).forEach((p, idx) => {
          const ref = p.paystack_reference || `RIMO-PAY-${String(p.id || idx).slice(0, 8).toUpperCase()}`;
          if (seenRefs.has(ref)) return;
          seenRefs.add(ref);
          const itemType = (p.item_type || 'course').toLowerCase();
          allItems.push({
            id: p.id || ref,
            reference: ref,
            type: itemType === 'ticket' || itemType === 'in_person_event' ? 'ticket' : 'purchase',
            categoryLabel: itemType === 'cohort' ? 'Cohort Enrollment'
              : (itemType === 'ticket' || itemType === 'in_person_event') ? 'Event Ticket'
              : itemType === 'meet' ? 'Live Meet Access'
              : 'Course Purchase',
            description: p.description || `Checkout: ${itemType.toUpperCase()} (${p.item_id || ''})`,
            amount_kobo: parseInt(p.amount_kobo, 10) || 0,
            direction: 'debit',
            status: p.status === 'success' ? 'completed' : (p.status || 'pending'),
            created_at: p.created_at || new Date().toISOString()
          });
        });
      } catch (_) {}
    }

    // 3. Sort chronologically (newest first)
    allItems.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    res.json({ success: true, transactions: allItems });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to load billing history' });
  }
});

// 4c. Image Upload Endpoint (Avatars, Banners, Event/Cohort/Course Gallery Images)
app.post('/api/upload/image', async (req, res) => {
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
    fs.writeFileSync(destPath, buffer);

    // Mirror to root /uploads if root uploads exists or create it for root-served compatibility
    const rootUploadsDir = path.join(__dirname, 'uploads');
    if (!fs.existsSync(rootUploadsDir)) {
      fs.mkdirSync(rootUploadsDir, { recursive: true });
    }
    fs.writeFileSync(path.join(rootUploadsDir, uniqueName), buffer);

    res.json({
      success: true,
      url: `/uploads/${uniqueName}`
    });
  } catch (err) {
    console.error('Image upload error:', err);
    res.status(500).json({ error: err.message || 'Image upload failed' });
  }
});

// 4d. Purchase Ticket for In-Person Event, Cohort, or Live Meet
app.post('/api/tickets/purchase', async (req, res) => {
  try {
    const {
      userId,
      buyerName,
      buyerEmail,
      itemType,
      itemId,
      itemTitle,
      hostId,
      eventFormat,
      venueAddress,
      scheduledAt,
      quantity,
      unitPriceKobo
    } = req.body || {};

    if (!userId || !itemId || !itemTitle) {
      return res.status(400).json({ error: 'User ID, Item ID, and Title are required' });
    }

    const qty = Math.max(1, Math.min(10, parseInt(quantity, 10) || 1));
    const unitKobo = Math.max(0, parseInt(unitPriceKobo, 10) || 0);
    const totalKobo = qty * unitKobo;
    const ref = `TKT-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const ticketCode = `RIMO-TKT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    let studentBal = inMemoryWallets.get(userId) || 0;
    let studentWalletId = null;

    if (supabase) {
      try {
        const { data: sW } = await supabase.from('wallets').select('id, balance_kobo').eq('user_id', userId).maybeSingle();
        if (sW) {
          studentWalletId = sW.id;
          studentBal = parseInt(sW.balance_kobo, 10) || 0;
        }
      } catch (_) {}
    }

    if (totalKobo > 0 && studentBal < totalKobo) {
      return res.status(400).json({
        error: `Insufficient wallet balance. Required: ₦${(totalKobo / 100).toLocaleString('en-NG')}, Available: ₦${(studentBal / 100).toLocaleString('en-NG')}. Please deposit into your wallet first.`
      });
    }

    const newStudentBal = Math.max(0, studentBal - totalKobo);
    const hostShareKobo = Math.round(totalKobo * 0.9);

    if (totalKobo > 0) {
      inMemoryWallets.set(userId, newStudentBal);
      const buyerTxList = inMemoryTransactions.get(userId) || [];
      buyerTxList.unshift({
        id: `tx-${Date.now()}`,
        type: 'ticket',
        amountKobo: totalKobo,
        balanceAfterKobo: newStudentBal,
        status: 'completed',
        reference: ref,
        description: `Ticket (${qty}x): ${itemTitle}`,
        createdAt: new Date().toISOString()
      });
      inMemoryTransactions.set(userId, buyerTxList);

      if (hostId && hostId !== userId) {
        const hostPrev = inMemoryWallets.get(hostId) || 0;
        const hostNew = hostPrev + hostShareKobo;
        inMemoryWallets.set(hostId, hostNew);
        const hostTxList = inMemoryTransactions.get(hostId) || [];
        hostTxList.unshift({
          id: `tx-host-${Date.now()}`,
          type: 'earning',
          amountKobo: hostShareKobo,
          balanceAfterKobo: hostNew,
          status: 'completed',
          reference: `EARN-${ref}`,
          description: `Ticket Sale (${qty}x): ${itemTitle}`,
          createdAt: new Date().toISOString()
        });
        inMemoryTransactions.set(hostId, hostTxList);
      }

      if (supabase) {
        try {
          await supabase.from('wallets').upsert({ user_id: userId, balance_kobo: newStudentBal, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
          await supabase.from('wallet_transactions').insert({
            wallet_id: studentWalletId,
            user_id: userId,
            type: 'ticket',
            amount_kobo: totalKobo,
            balance_after_kobo: newStudentBal,
            status: 'completed',
            reference: ref,
            description: `Ticket (${qty}x): ${itemTitle}`
          });

          if (hostId && hostId !== userId) {
            const { data: hW } = await supabase.from('wallets').select('id, balance_kobo').eq('user_id', hostId).maybeSingle();
            const hNewBal = (parseInt(hW?.balance_kobo, 10) || 0) + hostShareKobo;
            await supabase.from('wallets').upsert({ user_id: hostId, balance_kobo: hNewBal, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
            await supabase.from('wallet_transactions').insert({
              wallet_id: hW?.id || null,
              user_id: hostId,
              type: 'earning',
              amount_kobo: hostShareKobo,
              balance_after_kobo: hNewBal,
              status: 'completed',
              reference: `EARN-${ref}`,
              description: `Ticket Sale (${qty}x): ${itemTitle}`
            });
          }
        } catch (dbErr) {
          console.warn('Ticket wallet DB sync fallback:', dbErr.message);
        }
      }
    }

    const ticketRecord = {
      id: `tkt-${Date.now()}`,
      ticket_code: ticketCode,
      user_id: userId,
      buyer_name: buyerName || 'Attendee',
      buyer_email: buyerEmail || '',
      item_type: itemType || 'in_person_event',
      item_id: itemId,
      item_title: itemTitle,
      event_format: eventFormat || 'in_person',
      venue_address: venueAddress || '',
      scheduled_at: scheduledAt || null,
      quantity: qty,
      amount_kobo: totalKobo,
      reference: ref,
      status: 'valid',
      created_at: new Date().toISOString()
    };

    if (supabase) {
      try {
        await supabase.from('tickets').insert(ticketRecord);
      } catch (_) {}
    }

    const userTickets = inMemoryTickets.get(userId) || [];
    userTickets.unshift(ticketRecord);
    inMemoryTickets.set(userId, userTickets);

    res.json({
      success: true,
      ticket: ticketRecord,
      newBalanceKobo: newStudentBal,
      reference: ref
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Ticket purchase failed' });
  }
});

app.get('/api/tickets/my', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'User ID is required' });

    let tickets = [];
    if (supabase) {
      try {
        const { data } = await supabase
          .from('tickets')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false });
        if (data) tickets = data;
      } catch (_) {}
    }

    const mem = inMemoryTickets.get(userId) || [];
    const seen = new Set(tickets.map(t => t.ticket_code));
    mem.forEach(t => {
      if (!seen.has(t.ticket_code)) tickets.push(t);
    });

    res.json({ success: true, tickets });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to load tickets' });
  }
});

// 5. Pay for Course or Paid Meet using Wallet Balance
app.post('/api/wallet/pay-course', async (req, res) => {
  try {
    const { userId, courseId, hostId, amountKobo, courseTitle } = req.body || {};
    if (!userId || !courseId) {
      return res.status(400).json({ error: 'User ID and Course ID are required' });
    }

    const priceKobo = parseInt(amountKobo, 10) || 0;
    let studentBal = inMemoryWallets.get(userId) || 0;
    let studentWalletId = null;
    let hostWalletId = null;

    if (supabase) {
      try {
        const { data: sW } = await supabase.from('wallets').select('id, balance_kobo').eq('user_id', userId).maybeSingle();
        if (sW) {
          studentWalletId = sW.id;
          studentBal = parseInt(sW.balance_kobo, 10) || 0;
        }
      } catch (_) {}
    }

    if (priceKobo > 0 && studentBal < priceKobo) {
      return res.status(400).json({
        error: `Insufficient wallet balance. You have ₦${(studentBal / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}, but this course requires ₦${(priceKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}. Please deposit funds first.`
      });
    }

    const newStudentBalance = Math.max(0, studentBal - priceKobo);
    const hostShareKobo = Math.round(priceKobo * 0.9); // 90% creator, 10% platform
    const platformFeeKobo = priceKobo - hostShareKobo;
    const ref = `CRS-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    if (supabase) {
      try {
        if (priceKobo > 0) {
          await supabase.from('wallets').update({ balance_kobo: newStudentBalance, updated_at: new Date().toISOString() }).eq('user_id', userId);
          await supabase.from('wallet_transactions').insert({
            wallet_id: studentWalletId,
            user_id: userId,
            type: 'purchase',
            amount_kobo: priceKobo,
            balance_after_kobo: newStudentBalance,
            status: 'completed',
            reference: ref,
            description: `Enrolled in Course: ${courseTitle || courseId}`
          });

          if (hostId && hostId !== userId) {
            const { data: hW } = await supabase.from('wallets').select('id, balance_kobo').eq('user_id', hostId).maybeSingle();
            let hostNewBal = hostShareKobo;
            if (hW) {
              hostWalletId = hW.id;
              hostNewBal = (parseInt(hW.balance_kobo, 10) || 0) + hostShareKobo;
              await supabase.from('wallets').update({ balance_kobo: hostNewBal, updated_at: new Date().toISOString() }).eq('user_id', hostId);
            } else {
              const { data: createdHW } = await supabase.from('wallets').insert({ user_id: hostId, balance_kobo: hostShareKobo }).select().single();
              if (createdHW) hostWalletId = createdHW.id;
            }

            await supabase.from('wallet_transactions').insert({
              wallet_id: hostWalletId,
              user_id: hostId,
              type: 'earning',
              amount_kobo: hostShareKobo,
              fee_kobo: platformFeeKobo,
              balance_after_kobo: hostNewBal,
              status: 'completed',
              reference: ref,
              description: `Earnings from Course Enrollment: ${courseTitle || courseId}`
            });
            inMemoryWallets.set(hostId, (inMemoryWallets.get(hostId) || 0) + hostShareKobo);
          }
        }

        await supabase.from('enrollments').upsert({
          student_id: userId,
          course_id: courseId
        }, { onConflict: 'student_id,course_id' });

        await supabase.from('access_grants').upsert({
          user_id: userId,
          item_type: 'course',
          item_id: courseId,
          source: 'wallet'
        }, { onConflict: 'user_id,item_type,item_id' });
      } catch (dbErr) {
        console.warn('pay-course DB fallback:', dbErr.message);
      }
    }

    inMemoryWallets.set(userId, newStudentBalance);

    res.json({
      success: true,
      message: `Enrolled in "${courseTitle || 'Course'}" successfully!`,
      newBalanceKobo: newStudentBalance,
      balanceNGN: `₦${(newStudentBalance / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error processing course payment' });
  }
});

// 6. Robust Course Creation Endpoint
app.post('/api/courses/create', async (req, res) => {
  try {
    const {
      title,
      description,
      price,
      priceKobo,
      bannerUrl,
      thumbnailUrl,
      galleryImages,
      category,
      level,
      hostId,
      cohorts,
      modules
    } = req.body || {};

    if (!title) {
      return res.status(400).json({ error: 'Course title is required' });
    }

    const finalPriceKobo = parseInt(priceKobo, 10) || (parseFloat(price || 0) * 100) || 0;
    const finalPrice = finalPriceKobo / 100;
    const courseId = `course-${Date.now()}`;
    const safeGallery = Array.isArray(galleryImages) ? galleryImages : [];

    const newCourse = {
      id: courseId,
      title: title.trim(),
      description: description || '',
      price: finalPrice,
      price_kobo: finalPriceKobo,
      banner_url: bannerUrl || thumbnailUrl || null,
      thumbnail_url: thumbnailUrl || bannerUrl || null,
      gallery_images: safeGallery,
      category: category || 'Technology',
      level: level || 'All Levels',
      host_id: hostId || null,
      cohorts: cohorts || [],
      modules: modules || [],
      published: true,
      created_at: new Date().toISOString()
    };

    if (supabase) {
      try {
        const { data, error } = await supabase.from('courses').insert({
          title: newCourse.title,
          description: newCourse.description,
          price: newCourse.price,
          price_kobo: newCourse.price_kobo,
          banner_url: newCourse.banner_url,
          thumbnail_url: newCourse.thumbnail_url,
          gallery_images: newCourse.gallery_images,
          category: newCourse.category,
          level: newCourse.level,
          host_id: newCourse.host_id,
          cohorts: newCourse.cohorts,
          modules: newCourse.modules,
          published: true
        }).select().single();

        if (!error && data) {
          newCourse.id = data.id;
        }
      } catch (dbErr) {
        console.warn('Course create DB fallback:', dbErr.message);
      }
    }

    inMemoryCourses.set(newCourse.id, newCourse);

    res.json({
      success: true,
      course: newCourse,
      message: `Course "${newCourse.title}" published successfully!`
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error creating course' });
  }
});

// 7. Robust Course Update Endpoint (Allows Creator to customize banner, profile, modules)
app.post('/api/courses/update', async (req, res) => {
  try {
    const { id, title, description, price, priceKobo, bannerUrl, thumbnailUrl, galleryImages, cohorts, modules } = req.body || {};
    if (!id) return res.status(400).json({ error: 'Course ID is required' });

    if (supabase) {
      try {
        const updates = {};
        if (title !== undefined) updates.title = title;
        if (description !== undefined) updates.description = description;
        if (bannerUrl !== undefined) updates.banner_url = bannerUrl;
        if (thumbnailUrl !== undefined) updates.thumbnail_url = thumbnailUrl;
        if (galleryImages !== undefined) updates.gallery_images = galleryImages;
        if (cohorts !== undefined) updates.cohorts = cohorts;
        if (modules !== undefined) updates.modules = modules;
        if (priceKobo !== undefined) {
          updates.price_kobo = parseInt(priceKobo, 10);
          updates.price = updates.price_kobo / 100;
        }

        await supabase.from('courses').update(updates).eq('id', id);
      } catch (dbErr) {
        console.warn('Course update DB error:', dbErr.message);
      }
    }

    const existing = inMemoryCourses.get(id) || {};
    inMemoryCourses.set(id, { ...existing, ...req.body });

    res.json({ success: true, message: 'Course updated successfully!' });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error updating course' });
  }
});

/**
 * Create Live Meet / In-Person Event (Public or Private with Passkey)
 * POST /api/meets/create
 */
app.post('/api/meets/create', async (req, res) => {
  try {
    const {
      title,
      description,
      courseId,
      scheduledAt,
      recordEnabled,
      priceKobo,
      isPrivate,
      passkey,
      bannerUrl,
      galleryImages,
      eventFormat,
      venueAddress,
      maxTickets,
      userId
    } = req.body || {};

    if (!title) {
      return res.status(400).json({ error: 'Meet title is required' });
    }

    const meetCode = `RIMO-${Math.floor(1000 + Math.random() * 9000)}`;
    const livekitRoomName = `room-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
    const sessionId = `meet-${Date.now()}`;
    const safeGallery = Array.isArray(galleryImages) ? galleryImages : [];

    const meetData = {
      id: sessionId,
      title,
      description: description || '',
      course_id: courseId || null,
      scheduled_at: scheduledAt || new Date().toISOString(),
      record_enabled: !!recordEnabled,
      price_kobo: parseInt(priceKobo, 10) || 0,
      price: (parseInt(priceKobo, 10) || 0) / 100,
      is_private: !!isPrivate,
      meet_code: meetCode,
      passkey: passkey || null,
      banner_url: bannerUrl || null,
      gallery_images: safeGallery,
      event_format: eventFormat || 'online',
      venue_address: venueAddress || '',
      max_tickets: parseInt(maxTickets, 10) || 100,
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
          banner_url: meetData.banner_url,
          gallery_images: meetData.gallery_images,
          event_format: meetData.event_format,
          venue_address: meetData.venue_address,
          max_tickets: meetData.max_tickets,
          livekit_room_name: meetData.livekit_room_name,
          creator_id: meetData.creator_id,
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
        description: meetData.description,
        meetCode: meetData.meet_code,
        isPrivate: meetData.is_private,
        passkey: meetData.passkey,
        bannerUrl: meetData.banner_url,
        galleryImages: meetData.gallery_images,
        eventFormat: meetData.event_format,
        venueAddress: meetData.venue_address,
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
 * Global Unified Search for Courses, Cohorts/Circles, Live Meets & In-Person Events
 * GET /api/meets/search?q=...&filter=...
 */
app.get('/api/meets/search', async (req, res) => {
  try {
    const query = (req.query.q || '').trim().toLowerCase();
    const filter = (req.query.filter || 'all').toLowerCase();

    let courses = [];
    let sessions = [];
    let cohorts = [];

    if (supabase) {
      try {
        const [cRes, sRes, chRes] = await Promise.all([
          supabase.from('courses').select('*, profiles:host_id(full_name)').order('created_at', { ascending: false }),
          supabase.from('sessions').select('*, courses:course_id(title)').order('scheduled_at', { ascending: false }),
          supabase.from('cohorts').select('*, profiles:host_id(full_name)').order('created_at', { ascending: false })
        ]);
        courses = cRes.data || [];
        sessions = sRes.data || [];
        cohorts = chRes.data || [];
      } catch (_) {}
    }

    // Merge in-memory courses, meets & cohorts
    for (const c of inMemoryCourses.values()) {
      if (!courses.some(item => item.id === c.id)) {
        courses.push(c);
      }
    }
    for (const m of inMemoryPrivateMeets.values()) {
      if (!sessions.some(s => s.id === m.id || (m.meet_code && s.meet_code === m.meet_code))) {
        sessions.push(m);
      }
    }
    for (const ch of inMemoryCohorts.values()) {
      if (!cohorts.some(item => item.id === ch.id)) {
        cohorts.push(ch);
      }
    }

    let results = [];

    if (filter === 'all' || filter === 'courses') {
      courses.forEach(c => {
        const hostName = c.profiles?.full_name || c.host_name || 'Instructor';
        if (!query || c.title?.toLowerCase().includes(query) || c.description?.toLowerCase().includes(query) || c.category?.toLowerCase().includes(query) || hostName.toLowerCase().includes(query)) {
          results.push({
            type: 'course',
            id: c.id,
            title: c.title,
            description: c.description,
            bannerUrl: c.banner_url || c.thumbnail_url || null,
            priceKobo: c.price_kobo || (c.price ? Math.round(c.price * 100) : 0),
            creator: hostName,
            link: `/course.html?id=${c.id}`
          });
        }
      });
    }

    if (filter === 'all' || filter === 'cohorts' || filter === 'circles') {
      cohorts.forEach(ch => {
        const hostName = ch.profiles?.full_name || ch.host_name || 'Instructor';
        if (!query || ch.title?.toLowerCase().includes(query) || ch.description?.toLowerCase().includes(query) || ch.category?.toLowerCase().includes(query) || ch.venue_address?.toLowerCase().includes(query) || hostName.toLowerCase().includes(query)) {
          results.push({
            type: 'cohort',
            id: ch.id,
            title: ch.title,
            description: ch.description,
            category: ch.category || 'cohort',
            cadence: ch.cadence || 'monthly',
            eventFormat: ch.event_format || 'online',
            venueAddress: ch.venue_address || '',
            bannerUrl: ch.banner_url || null,
            priceKobo: ch.price_kobo || (ch.price ? Math.round(ch.price * 100) : 0),
            creator: hostName,
            link: `/cohort.html?id=${ch.id}`
          });
        }
      });
    }

    if (filter === 'all' || filter === 'live' || filter === 'meets' || filter === 'events' || filter === 'in_person') {
      sessions.forEach(s => {
        const isInPerson = s.event_format === 'in_person' || s.event_format === 'hybrid';
        if (filter === 'events' || filter === 'in_person') {
          if (!isInPerson) return;
        }
        if (!query || s.title?.toLowerCase().includes(query) || s.description?.toLowerCase().includes(query) || s.meet_code?.toLowerCase().includes(query) || s.venue_address?.toLowerCase().includes(query)) {
          results.push({
            type: isInPerson ? 'event' : 'meet',
            id: s.id,
            title: s.title,
            description: s.description || '',
            courseTitle: s.courses?.title || (isInPerson ? 'In-Person Event' : 'Live Meet'),
            scheduledAt: s.scheduled_at,
            isLive: s.status === 'live',
            isPrivate: !!s.is_private,
            meetCode: s.meet_code,
            eventFormat: s.event_format || 'online',
            venueAddress: s.venue_address || '',
            bannerUrl: s.banner_url || null,
            priceKobo: s.price_kobo || (s.price ? Math.round(s.price * 100) : 0),
            link: `/meet.html?id=${s.id}`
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
const hostPayoutSettings = new Map(); // key: hostId => { subaccount_code, bank_name, bank_code, account_number, account_name, percentage_charge }

// Supported Nigerian Commercial & Digital Banks
const NIGERIAN_BANKS = [
  { name: 'Access Bank', code: '044', slug: 'access-bank' },
  { name: 'Guaranty Trust Bank (GTBank)', code: '058', slug: 'gtbank' },
  { name: 'Zenith Bank', code: '057', slug: 'zenith-bank' },
  { name: 'First Bank of Nigeria', code: '011', slug: 'first-bank' },
  { name: 'United Bank for Africa (UBA)', code: '033', slug: 'uba' },
  { name: 'Kuda Bank', code: '50211', slug: 'kuda-bank' },
  { name: 'OPay Digital Services', code: '999992', slug: 'opay' },
  { name: 'Palmpay', code: '999991', slug: 'palmpay' },
  { name: 'Moniepoint Microfinance Bank', code: '50515', slug: 'moniepoint' },
  { name: 'Stanbic IBTC Bank', code: '221', slug: 'stanbic-ibtc' },
  { name: 'Sterling Bank', code: '232', slug: 'sterling-bank' },
  { name: 'Fidelity Bank', code: '070', slug: 'fidelity-bank' },
  { name: 'First City Monument Bank (FCMB)', code: '214', slug: 'fcmb' },
  { name: 'Union Bank of Nigeria', code: '032', slug: 'union-bank' },
  { name: 'Wema Bank', code: '035', slug: 'wema-bank' }
];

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
      bannerUrl,
      galleryImages,
      eventFormat,
      venueAddress,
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
    const safeGallery = Array.isArray(galleryImages) ? galleryImages : [];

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
      banner_url: bannerUrl || null,
      gallery_images: safeGallery,
      event_format: eventFormat || 'online',
      venue_address: venueAddress || '',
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
          banner_url: cohortRecord.banner_url,
          gallery_images: cohortRecord.gallery_images,
          event_format: cohortRecord.event_format,
          venue_address: cohortRecord.venue_address,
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
 * Update Cohort & Banner / Facilitator Settings
 * POST /api/cohorts/update
 */
app.post('/api/cohorts/update', async (req, res) => {
  try {
    const {
      id,
      title,
      description,
      banner_url,
      bannerUrl,
      gallery_images,
      galleryImages,
      event_format,
      eventFormat,
      venue_address,
      venueAddress,
      host_name,
      hostName,
      host_bio,
      hostBio,
      host_avatar_url,
      hostAvatarUrl,
      max_members,
      maxMembers,
      price_kobo,
      priceKobo,
      is_private,
      isPrivate,
      passkey
    } = req.body || {};

    if (!id) {
      return res.status(400).json({ error: 'Cohort ID is required' });
    }

    const banner = banner_url || bannerUrl;
    const gallery = gallery_images || galleryImages;
    const format = event_format || eventFormat;
    const venue = venue_address !== undefined ? venue_address : venueAddress;
    const name = host_name || hostName;
    const bio = host_bio || hostBio;
    const avatar = host_avatar_url || hostAvatarUrl;
    const max = max_members !== undefined ? max_members : maxMembers;
    const price = price_kobo !== undefined ? price_kobo : priceKobo;
    const priv = is_private !== undefined ? is_private : isPrivate;

    // Supabase update if available
    if (supabase) {
      try {
        const updatePayload = {};
        if (title) updatePayload.title = title;
        if (description !== undefined) updatePayload.description = description;
        if (banner) updatePayload.banner_url = banner;
        if (Array.isArray(gallery)) updatePayload.gallery_images = gallery;
        if (format) updatePayload.event_format = format;
        if (venue !== undefined) updatePayload.venue_address = venue;
        if (name) updatePayload.host_name = name;
        if (bio) updatePayload.host_bio = bio;
        if (avatar) updatePayload.host_avatar_url = avatar;
        if (max) updatePayload.max_members = parseInt(max, 10);
        if (price !== undefined) updatePayload.price_kobo = parseInt(price, 10);
        if (priv !== undefined) updatePayload.is_private = !!priv;
        if (passkey !== undefined) updatePayload.passkey = passkey;

        await supabase.from('cohorts').update(updatePayload).eq('id', id);
      } catch (dbErr) {
        console.warn('Supabase cohort update fallback:', dbErr.message);
      }
    }

    // In-memory update
    const existing = inMemoryCohorts.get(id) || { id };
    if (title) existing.title = title;
    if (description !== undefined) existing.description = description;
    if (banner) existing.banner_url = banner;
    if (Array.isArray(gallery)) existing.gallery_images = gallery;
    if (format) existing.event_format = format;
    if (venue !== undefined) existing.venue_address = venue;
    if (name) existing.host_name = name;
    if (bio) existing.host_bio = bio;
    if (avatar) existing.host_avatar_url = avatar;
    if (max) existing.max_members = parseInt(max, 10);
    if (price !== undefined) {
      existing.price_kobo = parseInt(price, 10);
      existing.price = existing.price_kobo / 100;
    }
    if (priv !== undefined) existing.is_private = !!priv;
    if (passkey !== undefined) existing.passkey = passkey;

    inMemoryCohorts.set(id, existing);

    res.json({ success: true, cohort: existing });
  } catch (err) {
    console.error('Error updating cohort:', err);
    res.status(500).json({ error: err.message || 'Failed to update cohort' });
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
          .select('*, profiles:host_id(full_name, email, avatar_url, bio)')
          .eq('id', id)
          .single();
        if (!error && data) {
          cohort = {
            ...data,
            host_name: data.profiles?.full_name || cohort?.host_name || 'Instructor',
            host_avatar_url: data.profiles?.avatar_url || cohort?.host_avatar_url || '',
            host_bio: data.profiles?.bio || cohort?.host_bio || ''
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

      // E7: Limit concurrent streams (max 2 active sessions per account within 2 minutes)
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
    let itemHostId = null;

    if (itemType === 'cohort') {
      let c = inMemoryCohorts.get(itemId);
      if (supabase) {
        try {
          const { data: dbC } = await supabase.from('cohorts').select('id, title, price_kobo, host_id').eq('id', itemId).single();
          if (dbC) c = dbC;
        } catch (_) {}
      }
      if (!c) return res.status(404).json({ error: 'Cohort or Inner Circle not found' });
      itemTitle = c.title;
      amountKobo = c.price_kobo || 0;
      itemHostId = c.host_id || null;
    } else if (supabase) {
      if (itemType === 'course') {
        const { data: c, error } = await supabase.from('courses').select('id, title, price, price_kobo, host_id').eq('id', itemId).single();
        if (error || !c) return res.status(404).json({ error: 'Course not found' });
        itemTitle = c.title;
        amountKobo = c.price_kobo > 0 ? c.price_kobo : Math.round((c.price || 0) * 100);
        parentCourseId = c.id;
        itemHostId = c.host_id || null;
      } else if (itemType === 'session') {
        const { data: s, error } = await supabase.from('sessions').select('id, title, price, price_kobo, course_id, host_id').eq('id', itemId).single();
        if (error || !s) return res.status(404).json({ error: 'Session not found' });
        itemTitle = s.title;
        amountKobo = s.price_kobo > 0 ? s.price_kobo : Math.round((s.price || 0) * 100);
        parentCourseId = s.course_id;
        itemHostId = s.host_id || null;
      } else if (itemType === 'recording') {
        const { data: r, error } = await supabase.from('recordings').select('id, title, price, price_kobo, host_id, sessions(course_id, host_id)').eq('id', itemId).single();
        if (error || !r) return res.status(404).json({ error: 'Replay not found' });
        itemTitle = r.title || 'Live Replay';
        amountKobo = r.price_kobo > 0 ? r.price_kobo : Math.round((r.price || 0) * 100);
        parentCourseId = r.sessions?.course_id || null;
        itemHostId = r.host_id || r.sessions?.host_id || null;
      } else if (itemType === 'course_video') {
        const { data: cv, error } = await supabase.from('course_videos').select('id, title, price, price_kobo, course_id, courses(host_id)').eq('id', itemId).single();
        if (error || !cv) return res.status(404).json({ error: 'Video lesson not found' });
        itemTitle = cv.title;
        amountKobo = cv.price_kobo > 0 ? cv.price_kobo : Math.round((cv.price || 0) * 100);
        parentCourseId = cv.course_id;
        itemHostId = cv.courses?.host_id || null;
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

    // Check if host has an automated settlement subaccount configured
    let hostSubaccountCode = null;
    let platformCutKobo = Math.round(amountKobo * 0.10); // 10% platform commission retained by Rimostage
    let hostShareKobo = amountKobo - platformCutKobo;

    if (itemHostId) {
      const payout = hostPayoutSettings.get(itemHostId);
      if (payout?.subaccount_code) {
        hostSubaccountCode = payout.subaccount_code;
      } else if (supabase) {
        try {
          const { data: prof } = await supabase.from('profiles').select('subaccount_code').eq('id', itemHostId).single();
          if (prof?.subaccount_code) hostSubaccountCode = prof.subaccount_code;
        } catch (_) {}
      }
    }

    // Call Paystack API if live test key configured
    if (paystackSecretKey && !paystackSecretKey.includes('placeholder') && !paystackSecretKey.includes('demo')) {
      const payload = {
        email: userEmail,
        amount: amountKobo,
        reference,
        callback_url: callbackUrl,
        metadata: {
          userId,
          itemType,
          itemId,
          itemTitle,
          itemHostId,
          hostSubaccountCode,
          platformCutKobo,
          hostShareKobo,
          custom_fields: [
            { display_name: 'Item Title', variable_name: 'item_title', value: itemTitle },
            { display_name: 'Item Type', variable_name: 'item_type', value: itemType }
          ]
        }
      };

      // Direct Split Payment: Paystack routes host share to host bank, platform cut stays in main balance
      if (hostSubaccountCode) {
        payload.subaccount = hostSubaccountCode;
        payload.transaction_charge = platformCutKobo;
        payload.bearer = 'account'; // Platform bears standard gateway processing fees or host
      }

      const paystackRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${paystackSecretKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      const paystackData = await paystackRes.json();
      if (!paystackData.status) {
        throw new Error(paystackData.message || 'Paystack initialization failed');
      }

      return res.json({
        authorization_url: paystackData.data.authorization_url,
        access_code: paystackData.data.access_code,
        reference,
        split_details: hostSubaccountCode ? { platform_cut_kobo: platformCutKobo, host_share_kobo: hostShareKobo } : null
      });
    } else {
      // Dev Mock Checkout Fallback
      return res.json({
        authorization_url: `/checkout-callback.html?reference=${reference}&mock=true`,
        reference,
        mock: true,
        split_details: {
          platform_cut_kobo: platformCutKobo,
          host_share_kobo: hostShareKobo,
          host_subaccount: hostSubaccountCode || 'MOCK_SUBACCOUNT_PENDING'
        }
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

          // E2: If event_ticket, issue QR tickets & email idempotently
          if (paymentRecord.item_type === 'event_ticket' || paymentRecord.metadata?.kind === 'event_ticket') {
            await issueEventTicketsFromPayment({
              reference,
              metadata: paymentRecord.metadata || data.metadata || {},
              totalAmountKobo: paymentRecord.amount_kobo || data.amount || 0,
              baseUrl: `${req.protocol}://${req.get('host')}`
            }).catch(e => console.error('Webhook ticket issuance error:', e.message));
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

          // E3: Grant bundle items if item_type === 'bundle'
          if (paymentRecord.item_type === 'bundle' && Array.isArray(paymentRecord.metadata?.bundleItems) && paymentRecord.user_id) {
            for (const bItem of paymentRecord.metadata.bundleItems) {
              if (bItem.itemType && bItem.itemId) {
                await supabase.from('access_grants').upsert({
                  user_id: paymentRecord.user_id,
                  item_type: bItem.itemType,
                  item_id: bItem.itemId,
                  source: 'bundle',
                  payment_id: paymentRecord.id,
                  is_revoked: false
                }, { onConflict: 'user_id, item_type, item_id' }).catch(() => {});
              }
            }
          }

          // E3: Record host payout ledger entry (idempotent by reference)
          const metaHostId = paymentRecord.metadata?.hostId || null;
          if (metaHostId) {
            const { data: existingPayout } = await supabase.from('payouts').select('id').eq('reference', reference).maybeSingle();
            if (!existingPayout) {
              const gross = paymentRecord.amount_kobo || 0;
              const pFee = paymentRecord.platform_fee_kobo || Math.round(gross * 0.10);
              const procFee = paymentRecord.processing_fee_kobo || 0;
              await supabase.from('payouts').insert({
                host_id: metaHostId,
                payment_id: paymentRecord.id,
                reference,
                gross_amount_kobo: gross,
                platform_fee_kobo: pFee,
                processing_fee_kobo: procFee,
                net_host_kobo: Math.max(0, gross - pFee - (paymentRecord.fee_bearer === 'host' ? procFee : 0)),
                currency: paymentRecord.currency || 'NGN',
                fee_bearer: paymentRecord.fee_bearer || 'host',
                subaccount_code: paymentRecord.metadata?.subaccountCode || null,
                status: 'settled'
              }).catch(() => {});
            }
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
          .select('id, reference')
          .single();

        if (payment) {
          await supabase
            .from('access_grants')
            .update({ is_revoked: true })
            .eq('payment_id', payment.id);

          await supabase
            .from('tickets')
            .update({ status: 'refunded', join_token: null })
            .eq('reference', reference);
        }
      }
    } else if (eventType === 'subscription.disable' || eventType === 'subscription.not_renew') {
      const subCode = data.subscription_code;
      if (supabase && subCode) {
        await supabase
          .from('subscriptions')
          .update({ status: 'cancelled' })
          .eq('paystack_subscription_code', subCode);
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

// =========================================================
// HOST PAYOUTS & AUTOMATED PAYSTACK SUBACCOUNTS
// =========================================================

/**
 * 1. List Supported Nigerian Banks
 * GET /api/payouts/banks
 */
app.get('/api/payouts/banks', async (req, res) => {
  try {
    if (paystackSecretKey && !paystackSecretKey.includes('placeholder') && !paystackSecretKey.includes('demo')) {
      const bankRes = await fetch('https://api.paystack.co/bank?country=nigeria', {
        headers: { 'Authorization': `Bearer ${paystackSecretKey}` }
      });
      const data = await bankRes.json();
      if (data.status && Array.isArray(data.data)) {
        return res.json({ banks: data.data });
      }
    }
    res.json({ banks: NIGERIAN_BANKS });
  } catch (err) {
    res.json({ banks: NIGERIAN_BANKS });
  }
});

/**
 * 2. Resolve Nigerian Bank Account (NUBAN Verification)
 * POST /api/payouts/resolve-account
 * Body: { accountNumber, bankCode }
 */
app.post('/api/payouts/resolve-account', async (req, res) => {
  try {
    const { accountNumber, bankCode } = req.body;
    if (!accountNumber || !bankCode) {
      return res.status(400).json({ error: 'accountNumber and bankCode are required' });
    }

    if (accountNumber.length !== 10) {
      return res.status(400).json({ error: 'Nigerian account number must be exactly 10 digits' });
    }

    if (paystackSecretKey && !paystackSecretKey.includes('placeholder') && !paystackSecretKey.includes('demo')) {
      const resolveRes = await fetch(`https://api.paystack.co/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`, {
        headers: { 'Authorization': `Bearer ${paystackSecretKey}` }
      });
      const data = await resolveRes.json();
      if (!data.status) {
        return res.status(400).json({ error: data.message || 'Could not verify account number with bank' });
      }

      return res.json({
        valid: true,
        accountName: data.data.account_name,
        accountNumber: data.data.account_number,
        bankCode
      });
    } else {
      // Mock account verification for local dev
      return res.json({
        valid: true,
        accountName: 'CHUKWUDI PRINCE OKAFOR',
        accountNumber,
        bankCode,
        mock: true
      });
    }
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error resolving bank account' });
  }
});

/**
 * 3. Setup Host Paystack Subaccount for Automated Split Settlement
 * POST /api/payouts/setup-subaccount
 * Body: { hostId, businessName, bankCode, bankName, accountNumber, accountName }
 */
app.post('/api/payouts/setup-subaccount', async (req, res) => {
  try {
    const { hostId, businessName, bankCode, bankName, accountNumber, accountName } = req.body;
    if (!hostId || !bankCode || !accountNumber) {
      return res.status(400).json({ error: 'hostId, bankCode, and accountNumber are required' });
    }

    let subaccountCode = `ACCT_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

    // Create live Paystack subaccount if live credentials available
    if (paystackSecretKey && !paystackSecretKey.includes('placeholder') && !paystackSecretKey.includes('demo')) {
      const subRes = await fetch('https://api.paystack.co/subaccount', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${paystackSecretKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          business_name: businessName || accountName || 'Rimostage Instructor',
          settlement_bank: bankCode,
          account_number: accountNumber,
          percentage_charge: 10 // Rimostage 10% platform commission retained automatically
        })
      });
      const data = await subRes.json();
      if (!data.status) {
        return res.status(400).json({ error: data.message || 'Failed to create Paystack settlement subaccount' });
      }
      subaccountCode = data.data.subaccount_code;
    }

    const payoutRecord = {
      host_id: hostId,
      subaccount_code: subaccountCode,
      bank_code: bankCode,
      bank_name: bankName || 'Bank',
      account_number: accountNumber,
      account_name: accountName || 'Verified Host',
      percentage_charge: 10,
      updated_at: new Date().toISOString()
    };

    hostPayoutSettings.set(hostId, payoutRecord);

    if (supabase) {
      try {
        await supabase.from('profiles').update({
          subaccount_code: subaccountCode
        }).eq('id', hostId);
      } catch (_) {}
    }

    res.json({
      success: true,
      message: 'Bank payout account connected successfully! All sales will automatically settle directly to your bank account with Rimostage 10% commission split.',
      payoutSettings: payoutRecord
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error setting up payout subaccount' });
  }
});

/**
 * 4. Get Host Payout Settings
 * GET /api/payouts/settings/:hostId
 */
app.get('/api/payouts/settings/:hostId', async (req, res) => {
  try {
    const { hostId } = req.params;
    const settings = hostPayoutSettings.get(hostId);
    if (settings) {
      return res.json({ connected: true, settings });
    }

    if (supabase) {
      const { data: prof } = await supabase.from('profiles').select('subaccount_code').eq('id', hostId).single();
      if (prof?.subaccount_code) {
        return res.json({
          connected: true,
          settings: {
            host_id: hostId,
            subaccount_code: prof.subaccount_code,
            bank_name: 'Verified Nigerian Bank',
            account_name: 'Connected Host',
            account_number: '••••••••••',
            percentage_charge: 10
          }
        });
      }
    }

    res.json({ connected: false });
  } catch (err) {
    res.status(500).json({ error: err.message });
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

// ===== COURSE REVIEWS & RATINGS =====
const reviewsStore = new Map(); // fallback: courseId -> [reviews]

app.post('/api/courses/:id/reviews', async (req, res) => {
  const courseId = req.params.id;
  const { userId, rating, reviewText } = req.body || {};
  if (!userId || !rating) return res.status(400).json({ error: 'userId and rating required' });
  const ratingNum = parseInt(rating, 10);
  if (ratingNum < 1 || ratingNum > 5) return res.status(400).json({ error: 'Rating must be between 1 and 5' });

  try {
    if (supabase) {
      const { data: existing } = await supabase
        .from('course_reviews').select('id').eq('course_id', courseId).eq('user_id', userId).maybeSingle();
      if (existing) {
        const { data, error } = await supabase.from('course_reviews')
          .update({ rating: ratingNum, review_text: reviewText || '', updated_at: new Date().toISOString() })
          .eq('course_id', courseId).eq('user_id', userId).select().single();
        if (error) throw error;
        return res.json({ review: data, updated: true });
      }
      const { data, error } = await supabase.from('course_reviews')
        .insert({ course_id: courseId, user_id: userId, rating: ratingNum, review_text: reviewText || '' })
        .select().single();
      if (error) throw error;
      return res.json({ review: data });
    }
  } catch (err) {
    console.warn('Supabase review insert error, using in-memory store:', err.message);
  }

  // Fallback
  const list = reviewsStore.get(courseId) || [];
  const existingIndex = list.findIndex(r => r.user_id === userId);
  const reviewObj = {
    id: 'rev_' + Date.now(),
    course_id: courseId,
    user_id: userId,
    rating: ratingNum,
    review_text: reviewText || '',
    created_at: new Date().toISOString(),
    profiles: { full_name: 'Verified Student' }
  };
  if (existingIndex >= 0) {
    list[existingIndex] = { ...list[existingIndex], rating: ratingNum, review_text: reviewText || '' };
  } else {
    list.unshift(reviewObj);
  }
  reviewsStore.set(courseId, list);
  res.json({ review: reviewObj });
});

app.get('/api/courses/:id/reviews', async (req, res) => {
  const courseId = req.params.id;
  try {
    if (supabase) {
      const { data, error } = await supabase.from('course_reviews')
        .select('id, rating, review_text, created_at, user_id, profiles(full_name, avatar_url)')
        .eq('course_id', courseId).order('created_at', { ascending: false });
      if (!error && data) {
        const avg = data.length ? (data.reduce((s, r) => s + r.rating, 0) / data.length).toFixed(1) : '0.0';
        return res.json({ reviews: data, averageRating: avg, totalCount: data.length });
      }
    }
  } catch (err) {
    console.warn('Supabase review fetch error, using in-memory store:', err.message);
  }

  const list = reviewsStore.get(courseId) || [];
  const avg = list.length ? (list.reduce((s, r) => s + r.rating, 0) / list.length).toFixed(1) : '0.0';
  res.json({ reviews: list, averageRating: avg, totalCount: list.length });
});

// ===== NOTIFICATIONS SYSTEM =====
const notificationsStore = new Map(); // in-memory fallback: userId -> [notifications]

function getOrInitNotifs(userId) {
  if (!notificationsStore.has(userId)) notificationsStore.set(userId, []);
  return notificationsStore.get(userId);
}

app.get('/api/notifications', async (req, res) => {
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
});

app.post('/api/notifications/:id/read', async (req, res) => {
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
});

app.post('/api/notifications/mark-all-read', async (req, res) => {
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
});

// ============================================================================
// E1: SHARE LINKS, EVENTS, PUBLIC OG PAGES & GUEST JOIN (SUBSCRIBE-ONLY)
// ============================================================================

const RESERVED_SLUGS = new Set([
  'login', 'signup', 'admin', 'e', 's', 'api', 'dashboard',
  'host-dashboard', 'student-dashboard', 'checkout', 'checkout-callback',
  'course', 'cohort', 'meet', 'room', 'replay', 'receipt', 'ticket',
  'checkin', 'lobby', 'privacy', 'terms', 'refund', 'health',
  'uploads', 'css', 'js', 'assets', 'static'
]);

const guestJoinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many guest join attempts. Please wait a few minutes.' }
});

// In-memory fallback stores for local testing when Supabase is not configured
const memoryEventsStore = new Map();
const memoryShareLinksStore = new Map(); // slug -> linkObj
const memoryGuestsStore = new Map(); // guestToken -> guestObj

function generateShortSlug(length = 8) {
  let slug = '';
  do {
    slug = crypto.randomBytes(8).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').slice(0, length);
  } while (slug.length < length || RESERVED_SLUGS.has(slug.toLowerCase()));
  return slug;
}

function hashPasscode(passcode) {
  if (!passcode) return null;
  return crypto.createHash('sha256').update(String(passcode).trim()).digest('hex');
}

function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function ensureShareLink(targetType, targetId, createdBy = null) {
  if (!targetType || !targetId) throw new Error('targetType and targetId are required');

  if (supabase) {
    const { data: existing } = await supabase
      .from('share_links')
      .select('*')
      .eq('target_type', targetType)
      .eq('target_id', String(targetId))
      .maybeSingle();

    if (existing) return existing;

    const slug = generateShortSlug(8);
    const { data: inserted, error } = await supabase
      .from('share_links')
      .insert({
        slug,
        target_type: targetType,
        target_id: String(targetId),
        active: true,
        created_by: createdBy || null
      })
      .select('*')
      .single();

    if (!error && inserted) return inserted;
    if (error) console.warn('share_links insert notice:', error.message);
  }

  // Fallback memory store
  for (const link of memoryShareLinksStore.values()) {
    if (link.target_type === targetType && link.target_id === String(targetId)) {
      return link;
    }
  }
  const slug = generateShortSlug(8);
  const linkObj = {
    id: `link-${Date.now()}`,
    slug,
    target_type: targetType,
    target_id: String(targetId),
    active: true,
    created_by: createdBy || null,
    created_at: new Date().toISOString()
  };
  memoryShareLinksStore.set(slug, linkObj);
  return linkObj;
}

async function findShareLinkBySlug(slug) {
  if (!slug) return null;
  if (supabase) {
    const { data } = await supabase
      .from('share_links')
      .select('*')
      .eq('slug', slug)
      .maybeSingle();
    if (data) return data;
  }
  return memoryShareLinksStore.get(slug) || null;
}

async function findEventById(eventId) {
  if (!eventId) return null;
  if (supabase) {
    const { data } = await supabase
      .from('events')
      .select('*, profiles:host_id(id, full_name, avatar_url, tagline, bio)')
      .eq('id', eventId)
      .maybeSingle();
    if (data) return data;
  }
  return memoryEventsStore.get(eventId) || null;
}

async function issueGuestLiveKitToken({ roomName, identity, displayName, canPublish = false, canPublishData = true }) {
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

function sanitizeEventForPublic(ev, slug = null) {
  if (!ev) return null;
  const { passcode_hash, ...safe } = ev;
  return {
    ...safe,
    has_passcode: Boolean(passcode_hash),
    slug: slug || ev.slug || null
  };
}

// 1. Share Links API
app.post('/api/links/generate', async (req, res) => {
  try {
    const { targetType, targetId, userId } = req.body || {};
    if (!targetType || !targetId) {
      return res.status(400).json({ error: 'targetType and targetId are required' });
    }
    const link = await ensureShareLink(targetType, targetId, userId || null);
    const prefix = targetType === 'event' ? '/e/' : '/s/';
    res.json({
      link,
      slug: link.slug,
      url: `${req.protocol}://${req.get('host')}${prefix}${link.slug}`,
      path: `${prefix}${link.slug}`
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to generate share link' });
  }
});

app.get('/api/links/resolve/:slug', async (req, res) => {
  try {
    const link = await findShareLinkBySlug(req.params.slug);
    if (!link || !link.active) {
      return res.status(404).json({ error: 'Share link not found or disabled' });
    }
    res.json({ link });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/links/:slug/regenerate', async (req, res) => {
  try {
    const { slug } = req.params;
    const { userId } = req.body || {};
    const existing = await findShareLinkBySlug(slug);
    if (!existing) return res.status(404).json({ error: 'Share link not found' });
    if (existing.created_by && userId && existing.created_by !== userId) {
      return res.status(403).json({ error: 'Not authorized to regenerate this link' });
    }

    const newSlug = generateShortSlug(8);
    if (supabase && existing.id && !String(existing.id).startsWith('link-')) {
      const { data: updated, error } = await supabase
        .from('share_links')
        .update({ slug: newSlug, updated_at: new Date().toISOString() })
        .eq('id', existing.id)
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      const prefix = updated.target_type === 'event' ? '/e/' : '/s/';
      return res.json({ link: updated, slug: newSlug, path: `${prefix}${newSlug}` });
    }

    memoryShareLinksStore.delete(slug);
    const updated = { ...existing, slug: newSlug, updated_at: new Date().toISOString() };
    memoryShareLinksStore.set(newSlug, updated);
    const prefix = updated.target_type === 'event' ? '/e/' : '/s/';
    res.json({ link: updated, slug: newSlug, path: `${prefix}${newSlug}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/links/:slug/toggle', async (req, res) => {
  try {
    const { slug } = req.params;
    const { userId, active } = req.body || {};
    const existing = await findShareLinkBySlug(slug);
    if (!existing) return res.status(404).json({ error: 'Share link not found' });
    if (existing.created_by && userId && existing.created_by !== userId) {
      return res.status(403).json({ error: 'Not authorized to update this link' });
    }

    const nextActive = typeof active === 'boolean' ? active : !existing.active;
    if (supabase && existing.id && !String(existing.id).startsWith('link-')) {
      const { data: updated, error } = await supabase
        .from('share_links')
        .update({ active: nextActive, updated_at: new Date().toISOString() })
        .eq('id', existing.id)
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ link: updated });
    }

    existing.active = nextActive;
    memoryShareLinksStore.set(slug, existing);
    res.json({ link: existing });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/links/my/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    if (supabase) {
      const { data, error } = await supabase
        .from('share_links')
        .select('*')
        .eq('created_by', userId)
        .order('created_at', { ascending: false });
      if (!error) return res.json({ links: data || [] });
    }
    const links = Array.from(memoryShareLinksStore.values()).filter(l => l.created_by === userId);
    res.json({ links });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Events & Instant Meeting API
app.post('/api/events/create', async (req, res) => {
  try {
    const {
      hostId,
      eventType = 'free_online',
      title,
      description = '',
      coverImageUrl = null,
      startsAt,
      endsAt = null,
      timezone = 'UTC',
      venueName = null,
      venueAddress = null,
      mapUrl = null,
      waitingRoom = false,
      passcode = null,
      guestChatEnabled = true,
      maxAttendees = 100,
      recordEnabled = true
    } = req.body || {};

    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'Event title is required' });
    }

    const roomName = `evt-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const payload = {
      host_id: hostId || null,
      event_type: eventType,
      title: String(title).trim(),
      description: String(description || ''),
      cover_image_url: coverImageUrl || null,
      starts_at: startsAt || new Date().toISOString(),
      ends_at: endsAt || null,
      timezone,
      venue_name: venueName || null,
      venue_address: venueAddress || null,
      map_url: mapUrl || null,
      livekit_room_name: roomName,
      is_instant: eventType === 'instant_meeting',
      waiting_room: Boolean(waitingRoom),
      is_locked: false,
      passcode_hash: passcode ? hashPasscode(passcode) : null,
      guest_chat_enabled: guestChatEnabled !== false,
      max_attendees: Math.max(1, parseInt(maxAttendees, 10) || 100),
      record_enabled: recordEnabled !== false,
      status: 'published'
    };

    let createdEvent = null;
    if (supabase) {
      const { data, error } = await supabase.from('events').insert(payload).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      createdEvent = data;
    } else {
      const id = crypto.randomUUID();
      createdEvent = { id, ...payload, created_at: new Date().toISOString() };
      memoryEventsStore.set(id, createdEvent);
    }

    const link = await ensureShareLink('event', createdEvent.id, hostId || null);
    const sharePath = `/e/${link.slug}`;
    res.status(201).json({
      event: sanitizeEventForPublic(createdEvent, link.slug),
      shareLink: link,
      sharePath,
      shareUrl: `${req.protocol}://${req.get('host')}${sharePath}`
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to create event' });
  }
});

app.post('/api/events/instant', async (req, res) => {
  try {
    const { hostId, title, waitingRoom = false, passcode = null } = req.body || {};
    const roomName = `instant-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const payload = {
      host_id: hostId || null,
      event_type: 'instant_meeting',
      title: (title && String(title).trim()) || 'Instant Live Meeting',
      description: 'Live meeting room on Rimostage. Join directly with your name.',
      starts_at: new Date().toISOString(),
      timezone: 'UTC',
      livekit_room_name: roomName,
      is_instant: true,
      waiting_room: Boolean(waitingRoom),
      is_locked: false,
      passcode_hash: passcode ? hashPasscode(passcode) : null,
      guest_chat_enabled: true,
      max_attendees: 100,
      record_enabled: true,
      status: 'live'
    };

    let createdEvent = null;
    if (supabase) {
      const { data, error } = await supabase.from('events').insert(payload).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      createdEvent = data;
    } else {
      const id = crypto.randomUUID();
      createdEvent = { id, ...payload, created_at: new Date().toISOString() };
      memoryEventsStore.set(id, createdEvent);
    }

    const link = await ensureShareLink('event', createdEvent.id, hostId || null);
    const sharePath = `/e/${link.slug}`;
    res.status(201).json({
      event: sanitizeEventForPublic(createdEvent, link.slug),
      shareLink: link,
      sharePath,
      shareUrl: `${req.protocol}://${req.get('host')}${sharePath}`,
      hostRoomUrl: `/room.html?eventId=${encodeURIComponent(createdEvent.id)}&room=${encodeURIComponent(roomName)}&host=true`
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to start instant meeting' });
  }
});

app.get('/api/events/by-slug/:slug', async (req, res) => {
  try {
    const link = await findShareLinkBySlug(req.params.slug);
    if (!link || !link.active || link.target_type !== 'event') {
      return res.status(404).json({ error: 'Event link not found or has been disabled.' });
    }
    const event = await findEventById(link.target_id);
    if (!event || event.status === 'cancelled') {
      return res.status(404).json({ error: 'This event is no longer available.' });
    }
    res.json({
      event: sanitizeEventForPublic(event, link.slug),
      shareLink: { slug: link.slug, active: link.active }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/events/host/:hostId', async (req, res) => {
  try {
    const { hostId } = req.params;
    let events = [];
    if (supabase) {
      const { data, error } = await supabase
        .from('events')
        .select('*')
        .eq('host_id', hostId)
        .order('created_at', { ascending: false });
      if (!error) events = data || [];
    } else {
      events = Array.from(memoryEventsStore.values()).filter(e => e.host_id === hostId);
    }

    const enriched = await Promise.all(events.map(async (ev) => {
      const link = await ensureShareLink('event', ev.id, hostId);
      return {
        ...sanitizeEventForPublic(ev, link.slug),
        share_active: link.active,
        share_path: `/e/${link.slug}`
      };
    }));

    res.json({ events: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/events/:id/controls', async (req, res) => {
  try {
    const { id } = req.params;
    const { hostId, waitingRoom, isLocked, guestChatEnabled, maxAttendees, passcode } = req.body || {};
    const existing = await findEventById(id);
    if (!existing) return res.status(404).json({ error: 'Event not found' });
    if (existing.host_id && hostId && existing.host_id !== hostId) {
      return res.status(403).json({ error: 'Only the host can update room controls' });
    }

    const updates = { updated_at: new Date().toISOString() };
    if (typeof waitingRoom === 'boolean') updates.waiting_room = waitingRoom;
    if (typeof isLocked === 'boolean') updates.is_locked = isLocked;
    if (typeof guestChatEnabled === 'boolean') updates.guest_chat_enabled = guestChatEnabled;
    if (maxAttendees !== undefined) updates.max_attendees = Math.max(1, parseInt(maxAttendees, 10) || 100);
    if (passcode !== undefined) updates.passcode_hash = passcode ? hashPasscode(passcode) : null;

    if (supabase) {
      const { data, error } = await supabase.from('events').update(updates).eq('id', id).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ event: sanitizeEventForPublic(data) });
    }

    const updated = { ...existing, ...updates };
    memoryEventsStore.set(id, updated);
    res.json({ event: sanitizeEventForPublic(updated) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/events/:id/guests', async (req, res) => {
  try {
    const { id } = req.params;
    if (supabase) {
      const { data, error } = await supabase
        .from('guests')
        .select('id, event_id, display_name, email, status, can_publish, joined_at')
        .eq('event_id', id)
        .order('joined_at', { ascending: false });
      if (!error) return res.json({ guests: data || [] });
    }
    const guests = Array.from(memoryGuestsStore.values())
      .filter(g => g.event_id === id)
      .map(({ guest_token, ip_hash, ...safe }) => safe);
    res.json({ guests });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/events/:id/ics', async (req, res) => {
  try {
    const ev = await findEventById(req.params.id);
    if (!ev) return res.status(404).send('Event not found');

    const start = new Date(ev.starts_at || Date.now());
    const end = ev.ends_at ? new Date(ev.ends_at) : new Date(start.getTime() + 60 * 60 * 1000);
    const fmt = (d) => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    const location = ev.venue_address || ev.venue_name || `${req.protocol}://${req.get('host')}`;

    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Rimostage//Events//EN',
      'BEGIN:VEVENT',
      `UID:${ev.id}@rimostage.com`,
      `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(start)}`,
      `DTEND:${fmt(end)}`,
      `SUMMARY:${(ev.title || 'Rimostage Event').replace(/\r?\n/g, ' ')}`,
      `DESCRIPTION:${(ev.description || '').replace(/\r?\n/g, '\\n')}`,
      `LOCATION:${String(location).replace(/\r?\n/g, ' ')}`,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="rimostage-event-${ev.id.slice(0, 8)}.ics"`);
    res.send(ics);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Guest Join & Subscribe-Only LiveKit Tokens
app.post('/api/guests/join', guestJoinLimiter, async (req, res) => {
  try {
    const { slug, eventId, displayName, email = null, passcode = '', website = '' } = req.body || {};

    // Bot honeypot check
    if (website && String(website).trim().length > 0) {
      return res.status(400).json({ error: 'Invalid submission.' });
    }

    if (!displayName || String(displayName).trim().length < 2) {
      return res.status(400).json({ error: 'Please enter a display name (at least 2 characters).' });
    }

    let resolvedEvent = null;
    if (slug) {
      const link = await findShareLinkBySlug(slug);
      if (!link || !link.active || link.target_type !== 'event') {
        return res.status(404).json({ error: 'This invite link is invalid or has been disabled.' });
      }
      resolvedEvent = await findEventById(link.target_id);
    } else if (eventId) {
      resolvedEvent = await findEventById(eventId);
    }

    if (!resolvedEvent || resolvedEvent.status === 'cancelled') {
      return res.status(404).json({ error: 'Event not found or cancelled.' });
    }

    // Only free online / instant meetings allow guest join without ticket/account
    if (!['free_online', 'instant_meeting'].includes(resolvedEvent.event_type)) {
      return res.status(403).json({ error: 'This event requires a ticket or account to join.' });
    }

    if (resolvedEvent.is_locked) {
      return res.status(423).json({ error: 'This room has been locked by the host.' });
    }

    if (resolvedEvent.passcode_hash) {
      if (!passcode || hashPasscode(passcode) !== resolvedEvent.passcode_hash) {
        return res.status(401).json({ error: 'Incorrect event passcode.', code: 'PASSCODE_REQUIRED' });
      }
    }

    // Check max attendees
    let currentGuestCount = 0;
    if (supabase) {
      const { count } = await supabase
        .from('guests')
        .select('*', { count: 'exact', head: true })
        .eq('event_id', resolvedEvent.id)
        .in('status', ['admitted', 'promoted']);
      currentGuestCount = count || 0;
    } else {
      currentGuestCount = Array.from(memoryGuestsStore.values())
        .filter(g => g.event_id === resolvedEvent.id && ['admitted', 'promoted'].includes(g.status)).length;
    }

    if (resolvedEvent.max_attendees && currentGuestCount >= resolvedEvent.max_attendees) {
      return res.status(429).json({ error: 'This event has reached its maximum attendee capacity.' });
    }

    const guestToken = crypto.randomBytes(24).toString('hex');
    const cleanName = String(displayName).trim().slice(0, 60);
    const ipHash = crypto.createHash('sha256').update(req.ip || 'unknown').digest('hex').slice(0, 16);
    const status = resolvedEvent.waiting_room ? 'waiting' : 'admitted';

    const guestRecord = {
      event_id: resolvedEvent.id,
      display_name: cleanName,
      email: email ? String(email).trim().slice(0, 120) : null,
      guest_token: guestToken,
      status,
      can_publish: false,
      ip_hash: ipHash
    };

    let savedGuest = null;
    if (supabase) {
      const { data, error } = await supabase.from('guests').insert(guestRecord).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      savedGuest = data;
    } else {
      savedGuest = { id: crypto.randomUUID(), ...guestRecord, joined_at: new Date().toISOString() };
      memoryGuestsStore.set(guestToken, savedGuest);
    }

    if (status === 'waiting') {
      return res.json({
        status: 'waiting',
        guestId: savedGuest.id,
        guestToken,
        event: sanitizeEventForPublic(resolvedEvent, slug),
        message: 'You are in the waiting room. The host will admit you shortly.'
      });
    }

    const lkIdentity = `guest_${savedGuest.id}`;
    const livekitToken = await issueGuestLiveKitToken({
      roomName: resolvedEvent.livekit_room_name,
      identity: lkIdentity,
      displayName: cleanName,
      canPublish: false,
      canPublishData: resolvedEvent.guest_chat_enabled !== false
    });

    res.json({
      status: 'admitted',
      guestId: savedGuest.id,
      guestToken,
      identity: lkIdentity,
      displayName: cleanName,
      canPublish: false,
      guestChatEnabled: resolvedEvent.guest_chat_enabled !== false,
      livekitToken,
      livekitUrl,
      roomName: resolvedEvent.livekit_room_name,
      event: sanitizeEventForPublic(resolvedEvent, slug)
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to join as guest' });
  }
});

app.get('/api/guests/status/:guestToken', async (req, res) => {
  try {
    const { guestToken } = req.params;
    let guest = null;
    if (supabase) {
      const { data } = await supabase.from('guests').select('*').eq('guest_token', guestToken).maybeSingle();
      guest = data;
    } else {
      guest = memoryGuestsStore.get(guestToken) || null;
    }

    if (!guest) return res.status(404).json({ error: 'Guest session not found' });
    if (guest.status === 'removed') return res.status(403).json({ status: 'removed', error: 'You were removed from this room.' });
    if (guest.status === 'waiting') return res.json({ status: 'waiting' });

    const ev = await findEventById(guest.event_id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });

    const lkIdentity = `guest_${guest.id}`;
    const livekitToken = await issueGuestLiveKitToken({
      roomName: ev.livekit_room_name,
      identity: lkIdentity,
      displayName: guest.display_name,
      canPublish: Boolean(guest.can_publish),
      canPublishData: ev.guest_chat_enabled !== false
    });

    res.json({
      status: guest.status,
      guestId: guest.id,
      identity: lkIdentity,
      displayName: guest.display_name,
      canPublish: Boolean(guest.can_publish),
      guestChatEnabled: ev.guest_chat_enabled !== false,
      livekitToken,
      livekitUrl,
      roomName: ev.livekit_room_name,
      event: sanitizeEventForPublic(ev)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/guests/:guestId/admit', async (req, res) => {
  try {
    const { guestId } = req.params;
    const { action = 'admit' } = req.body || {};
    const nextStatus = action === 'deny' ? 'removed' : 'admitted';

    if (supabase) {
      const { data, error } = await supabase
        .from('guests')
        .update({ status: nextStatus })
        .eq('id', guestId)
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ guest: data });
    }

    for (const [tok, g] of memoryGuestsStore.entries()) {
      if (g.id === guestId) {
        g.status = nextStatus;
        memoryGuestsStore.set(tok, g);
        return res.json({ guest: g });
      }
    }
    res.status(404).json({ error: 'Guest not found' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/guests/:guestId/promote', async (req, res) => {
  try {
    const { guestId } = req.params;
    const { canPublish = true } = req.body || {};
    let updatedGuest = null;

    if (supabase) {
      const { data, error } = await supabase
        .from('guests')
        .update({ can_publish: Boolean(canPublish), status: canPublish ? 'promoted' : 'admitted' })
        .eq('id', guestId)
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      updatedGuest = data;
    } else {
      for (const [tok, g] of memoryGuestsStore.entries()) {
        if (g.id === guestId) {
          g.can_publish = Boolean(canPublish);
          g.status = canPublish ? 'promoted' : 'admitted';
          memoryGuestsStore.set(tok, g);
          updatedGuest = g;
          break;
        }
      }
    }

    if (!updatedGuest) return res.status(404).json({ error: 'Guest not found' });

    const ev = await findEventById(updatedGuest.event_id);
    if (livekitRoomService && ev?.livekit_room_name) {
      try {
        await livekitRoomService.updateParticipant(ev.livekit_room_name, `guest_${updatedGuest.id}`, undefined, {
          canPublish: Boolean(canPublish),
          canSubscribe: true,
          canPublishData: true
        });
      } catch (lkErr) {
        console.warn('LiveKit updateParticipant notice:', lkErr.message);
      }
    }

    res.json({ guest: updatedGuest });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Public Share Routes with Open Graph Meta Tags
app.get('/e/:slug', async (req, res) => {
  try {
    const { slug } = req.params;
    const link = await findShareLinkBySlug(slug);
    const eventHtmlPath = path.join(__dirname, 'public', 'event.html');
    let html = fs.readFileSync(eventHtmlPath, 'utf8');

    if (link && link.active && link.target_type === 'event') {
      const ev = await findEventById(link.target_id);
      if (ev && ev.status !== 'cancelled') {
        const title = escapeHtmlAttr(`${ev.title} — Rimostage`);
        const desc = escapeHtmlAttr((ev.description || 'Join this live event on Rimostage.').slice(0, 180));
        const img = escapeHtmlAttr(ev.cover_image_url || `${req.protocol}://${req.get('host')}/logo.png`);
        const url = escapeHtmlAttr(`${req.protocol}://${req.get('host')}/e/${slug}`);

        const ogTags = `
  <meta property="og:type" content="website">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${desc}">
  <meta property="og:image" content="${img}">
  <meta property="og:url" content="${url}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${desc}">
  <meta name="twitter:image" content="${img}">`;

        html = html.replace('<title>Event — Rimostage</title>', `<title>${title}</title>${ogTags}`);
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.send(html);
  } catch (err) {
    console.error('Error serving /e/:slug:', err);
    res.sendFile(path.join(__dirname, 'public', 'event.html'));
  }
});

app.get('/s/:slug', async (req, res) => {
  try {
    const link = await findShareLinkBySlug(req.params.slug);
    if (!link || !link.active) {
      return res.status(404).sendFile(path.join(__dirname, 'public', 'event.html'));
    }
    const id = encodeURIComponent(link.target_id);
    switch (link.target_type) {
      case 'event':
        return res.redirect(`/e/${link.slug}`);
      case 'session':
        return res.redirect(`/meet.html?id=${id}`);
      case 'course':
        return res.redirect(`/course.html?id=${id}`);
      case 'cohort':
        return res.redirect(`/cohort.html?id=${id}`);
      case 'replay':
        return res.redirect(`/replay.html?recordingId=${id}`);
      case 'ticket':
        return res.redirect(`/ticket.html?code=${id}`);
      default:
        return res.redirect('/');
    }
  } catch (err) {
    res.redirect('/');
  }
});

// ============================================================================
// E2: TICKETING, GUEST CHECKOUT, QR TICKETS, WAITLIST & CHECK-IN SCANNER
// ============================================================================

const memoryTiersStore = new Map(); // eventId -> [tier]
const memoryTicketsE2Store = new Map(); // ticketCode -> ticketObj
const memoryWaitlistStore = new Map(); // eventId -> [waitlistEntry]

const QR_SIGNING_SECRET = process.env.QR_SIGNING_SECRET || process.env.PAYSTACK_SECRET_KEY || 'rimostage-qr-dev-secret';

function signTicketQr({ ticketCode, eventId, qrVersion = 1 }) {
  const payload = `${ticketCode}:${eventId}:${qrVersion}`;
  const sig = crypto.createHmac('sha256', QR_SIGNING_SECRET).update(payload).digest('hex').slice(0, 16);
  return `RIMO1.${ticketCode}.${eventId}.${qrVersion}.${sig}`;
}

function verifyTicketQr(rawQr) {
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

async function sendEmailWithRetry(opts, maxRetries = 2) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await sendEmail(opts);
      if (res && !res.error) return res;
    } catch (e) {
      if (attempt === maxRetries) throw e;
    }
    await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
  }
}

function buildTicketEmailHtml({ ticket, event, ticketUrl, joinUrl }) {
  const startStr = event?.starts_at ? new Date(event.starts_at).toUTCString() : 'Scheduled';
  const venueBlock = (event?.venue_name || event?.venue_address)
    ? `<p style="margin:6px 0;"><strong>Venue:</strong> ${escapeHtmlAttr([event.venue_name, event.venue_address].filter(Boolean).join(' - '))}</p>`
    : '';
  const joinBlock = joinUrl
    ? `<p style="margin:14px 0;"><a href="${escapeHtmlAttr(joinUrl)}" style="display:inline-block;background:#0f2b5c;color:#ffffff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold;">Join Online Event</a></p>`
    : '';

  return `
    <div style="font-family:Nunito,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:14px;background:#ffffff;color:#050d21;">
      <h2 style="margin:0 0 8px 0;color:#0f2b5c;">Your Rimostage Ticket</h2>
      <p style="margin:0 0 14px 0;color:#475569;">Hi ${escapeHtmlAttr(ticket.buyer_name || 'Guest')}, your ticket for <strong>${escapeHtmlAttr(ticket.item_title)}</strong> is confirmed.</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin-bottom:14px;">
        <p style="margin:4px 0;"><strong>Ticket Code:</strong> ${escapeHtmlAttr(ticket.ticket_code)}</p>
        <p style="margin:4px 0;"><strong>Tier:</strong> ${escapeHtmlAttr(ticket.tier_name || 'General')}</p>
        <p style="margin:4px 0;"><strong>Date:</strong> ${escapeHtmlAttr(startStr)}</p>
        ${venueBlock}
      </div>
      <p style="margin:12px 0;"><a href="${escapeHtmlAttr(ticketUrl)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold;">View Ticket &amp; QR Code</a></p>
      ${joinBlock}
      <p style="font-size:12px;color:#64748b;margin-top:18px;">Present your QR code at check-in or use your private online join link.</p>
    </div>
  `;
}

async function notifyWaitlistForEvent(eventId, tierId = null, baseUrl = `http://localhost:${PORT}`) {
  try {
    const ev = await findEventById(eventId);
    if (!ev) return;
    let entries = [];
    if (supabase) {
      let q = supabase.from('waitlist').select('*').eq('event_id', eventId).is('notified_at', null);
      if (tierId) q = q.eq('tier_id', tierId);
      const { data } = await q.limit(20);
      entries = data || [];
    } else {
      entries = (memoryWaitlistStore.get(eventId) || []).filter(w => !w.notified_at && (!tierId || w.tier_id === tierId));
    }

    if (entries.length === 0) return;
    const link = await ensureShareLink('event', eventId, ev.host_id);
    const eventUrl = `${baseUrl}/e/${link.slug}`;

    for (const entry of entries) {
      await sendEmail({
        to: entry.email,
        subject: `Tickets Available: ${ev.title}`,
        templateName: 'waitlist_available',
        referenceId: `${eventId}_${entry.id}`,
        html: `<p>Hi ${escapeHtmlAttr(entry.name)},</p><p>A ticket spot just opened up for <strong>${escapeHtmlAttr(ev.title)}</strong>!</p><p><a href="${escapeHtmlAttr(eventUrl)}">Grab your ticket now</a></p>`
      }).catch(() => {});

      if (supabase) {
        await supabase.from('waitlist').update({ notified_at: new Date().toISOString() }).eq('id', entry.id);
      } else {
        entry.notified_at = new Date().toISOString();
      }
    }
  } catch (err) {
    console.warn('Waitlist notification notice:', err.message);
  }
}

async function issueEventTicketsFromPayment({ reference, metadata, totalAmountKobo, baseUrl }) {
  const { eventId, tierId, quantity = 1, buyerName, buyerEmail, answers = {} } = metadata || {};
  if (!eventId || !tierId || !buyerEmail) {
    throw new Error('Missing ticket metadata');
  }

  // Idempotency check
  if (supabase) {
    const { data: existing } = await supabase.from('tickets').select('*').eq('reference', reference);
    if (existing && existing.length > 0) {
      return existing;
    }
  } else {
    const memExisting = Array.from(memoryTicketsE2Store.values()).filter(t => t.reference === reference);
    if (memExisting.length > 0) return memExisting;
  }

  const ev = await findEventById(eventId);
  if (!ev) throw new Error('Event not found');

  let tier = null;
  if (supabase) {
    const { data } = await supabase.from('ticket_tiers').select('*').eq('id', tierId).maybeSingle();
    tier = data;
  } else {
    tier = (memoryTiersStore.get(eventId) || []).find(t => t.id === tierId);
  }
  if (!tier) throw new Error('Ticket tier not found');

  const qty = Math.max(1, Math.min(tier.per_person_limit || 10, parseInt(quantity, 10) || 1));
  const isOnlineCapable = ['paid_online', 'hybrid', 'free_online', 'instant_meeting'].includes(ev.event_type);

  // Record registration answers
  if (supabase) {
    await supabase.from('registrations').insert({
      event_id: eventId,
      tier_id: tierId,
      buyer_name: buyerName,
      buyer_email: buyerEmail,
      answers: answers || {},
      reference
    });
  }

  const issued = [];
  for (let i = 0; i < qty; i++) {
    const ticketCode = `RIMO-TKT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const qrVersion = 1;
    const qrCode = signTicketQr({ ticketCode, eventId, qrVersion });
    const viewToken = crypto.randomBytes(24).toString('hex');
    const joinToken = isOnlineCapable ? crypto.randomBytes(24).toString('hex') : null;
    const ticketPayload = {
      ticket_code: ticketCode,
      user_id: null,
      buyer_name: buyerName,
      buyer_email: buyerEmail,
      item_type: 'event_ticket',
      item_id: eventId,
      item_title: ev.title,
      event_format: ev.event_type,
      venue_address: ev.venue_address || ev.venue_name || null,
      scheduled_at: ev.starts_at,
      quantity: 1,
      amount_kobo: Math.round((totalAmountKobo || 0) / qty),
      reference,
      status: 'valid',
      event_id: eventId,
      tier_id: tierId,
      tier_name: tier.name,
      qr_code: qrCode,
      qr_version: qrVersion,
      view_token: viewToken,
      join_token: joinToken
    };

    if (supabase) {
      const { data: inserted, error } = await supabase.from('tickets').insert(ticketPayload).select('*').single();
      if (error) throw new Error(error.message);
      issued.push(inserted);
    } else {
      const tObj = { id: crypto.randomUUID(), ...ticketPayload, created_at: new Date().toISOString() };
      memoryTicketsE2Store.set(ticketCode, tObj);
      issued.push(tObj);
    }
  }

  // Mark reservation completed and increment tier quantity_sold
  if (supabase) {
    await supabase.from('ticket_reservations').update({ status: 'completed' }).eq('reference', reference);
    await supabase.from('ticket_tiers').update({ quantity_sold: (tier.quantity_sold || 0) + qty }).eq('id', tierId);
  } else {
    tier.quantity_sold = (tier.quantity_sold || 0) + qty;
  }

  // Email tickets with retry; always viewable via view_token & find-by-email
  for (const t of issued) {
    const ticketUrl = `${baseUrl}/ticket.html?token=${encodeURIComponent(t.view_token || t.ticket_code)}`;
    const joinUrl = t.join_token ? `${baseUrl}/ticket.html?token=${encodeURIComponent(t.view_token || t.ticket_code)}&join=1` : null;
    await sendEmailWithRetry({
      to: buyerEmail,
      subject: `Your Ticket: ${ev.title} (${t.ticket_code})`,
      templateName: 'event_ticket',
      referenceId: t.ticket_code,
      html: buildTicketEmailHtml({ ticket: t, event: ev, ticketUrl, joinUrl })
    }).catch((err) => console.warn('Ticket email delivery warning:', err.message));
  }

  return issued;
}

// 1. Ticket Tiers & Custom Registration Questions
app.post('/api/events/:eventId/tiers', async (req, res) => {
  try {
    const { eventId } = req.params;
    const { name, description = '', priceKobo = 0, quantity = 100, perPersonLimit = 5, saleStart = null, saleEnd = null, registrationQuestions = null } = req.body || {};

    if (Array.isArray(registrationQuestions)) {
      if (supabase) {
        await supabase.from('events').update({ registration_questions: registrationQuestions }).eq('id', eventId);
      } else {
        const ev = memoryEventsStore.get(eventId);
        if (ev) ev.registration_questions = registrationQuestions;
      }
    }

    if (!name || !String(name).trim()) {
      return res.json({ updatedQuestions: true });
    }

    const tierPayload = {
      event_id: eventId,
      name: String(name).trim(),
      description: String(description || ''),
      price_kobo: Math.max(0, parseInt(priceKobo, 10) || 0),
      quantity: Math.max(1, parseInt(quantity, 10) || 100),
      quantity_sold: 0,
      per_person_limit: Math.max(1, parseInt(perPersonLimit, 10) || 5),
      sale_start: saleStart || null,
      sale_end: saleEnd || null,
      is_active: true
    };

    if (supabase) {
      const { data, error } = await supabase.from('ticket_tiers').insert(tierPayload).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ tier: data });
    }

    const tier = { id: crypto.randomUUID(), ...tierPayload, created_at: new Date().toISOString() };
    const list = memoryTiersStore.get(eventId) || [];
    list.push(tier);
    memoryTiersStore.set(eventId, list);
    res.status(201).json({ tier });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/events/:eventId/tiers', async (req, res) => {
  try {
    const { eventId } = req.params;
    const ev = await findEventById(eventId);
    let tiers = [];
    if (supabase) {
      const { data, error } = await supabase
        .from('ticket_tiers')
        .select('*')
        .eq('event_id', eventId)
        .eq('is_active', true)
        .order('price_kobo', { ascending: true });
      if (!error) tiers = data || [];
    } else {
      tiers = (memoryTiersStore.get(eventId) || []).filter(t => t.is_active);
    }

    res.json({
      tiers: tiers.map(t => ({
        ...t,
        remaining: Math.max(0, (t.quantity || 0) - (t.quantity_sold || 0))
      })),
      registration_questions: ev?.registration_questions || []
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Guest Ticket Checkout (Atomic Inventory Reservation + Webhook-Only Paid Issuance)
app.post('/api/tickets/checkout', paymentLimiter, async (req, res) => {
  try {
    const { eventId, tierId, quantity = 1, buyerName, buyerEmail, answers = {}, redirectUrl = null } = req.body || {};
    if (!eventId || !tierId || !buyerName || !buyerEmail) {
      return res.status(400).json({ error: 'Event, tier, buyer name, and email are required.' });
    }

    const ev = await findEventById(eventId);
    if (!ev || ev.status === 'cancelled') return res.status(404).json({ error: 'Event not found.' });

    const qty = Math.max(1, parseInt(quantity, 10) || 1);
    const reference = `rimo_tkt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const cleanEmail = String(buyerEmail).trim().toLowerCase();
    const baseUrl = `${req.protocol}://${req.get('host')}`;

    let unitPriceKobo = 0;
    if (supabase) {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('reserve_ticket_tier', {
        p_event_id: eventId,
        p_tier_id: tierId,
        p_buyer_email: cleanEmail,
        p_quantity: qty,
        p_reference: reference,
        p_hold_minutes: 10
      });
      if (rpcErr) {
        return res.status(500).json({ error: rpcErr.message });
      }
      if (!rpcRes?.ok) {
        return res.status(rpcRes?.soldOut ? 409 : 400).json({ error: rpcRes?.error || 'Could not reserve tickets.', soldOut: Boolean(rpcRes?.soldOut) });
      }
      unitPriceKobo = parseInt(rpcRes.price_kobo, 10) || 0;
    } else {
      const tier = (memoryTiersStore.get(eventId) || []).find(t => t.id === tierId);
      if (!tier || !tier.is_active) return res.status(404).json({ error: 'Ticket tier not found or inactive.' });
      const remaining = (tier.quantity || 0) - (tier.quantity_sold || 0);
      if (remaining < qty) return res.status(409).json({ error: remaining <= 0 ? 'Sold out! Join the waitlist.' : `Only ${remaining} ticket(s) remaining.`, soldOut: remaining <= 0 });
      unitPriceKobo = parseInt(tier.price_kobo, 10) || 0;
    }

    // Server-side integer kobo calculation
    const totalKobo = Math.max(0, unitPriceKobo) * qty;
    const metadata = { kind: 'event_ticket', eventId, tierId, quantity: qty, buyerName: String(buyerName).trim(), buyerEmail: cleanEmail, answers };

    if (totalKobo === 0) {
      const tickets = await issueEventTicketsFromPayment({ reference, metadata, totalAmountKobo: 0, baseUrl });
      return res.json({
        free: true,
        reference,
        tickets,
        ticketUrl: `${baseUrl}/ticket.html?token=${encodeURIComponent(tickets[0].view_token || tickets[0].ticket_code)}`
      });
    }

    if (supabase) {
      await supabase.from('payments').insert({
        user_id: null,
        item_type: 'event_ticket',
        item_id: eventId,
        amount: (totalKobo / 100).toFixed(2),
        amount_kobo: totalKobo,
        currency: 'NGN',
        reference,
        status: 'pending',
        customer_email: cleanEmail,
        metadata
      });
    }

    const callbackUrl = redirectUrl || `${baseUrl}/ticket.html?verifyRef=${encodeURIComponent(reference)}`;

    if (paystackSecretKey && !paystackSecretKey.includes('placeholder') && !paystackSecretKey.includes('demo')) {
      const psRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${paystackSecretKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: cleanEmail,
          amount: totalKobo,
          reference,
          callback_url: callbackUrl,
          metadata
        })
      });
      const psData = await psRes.json();
      if (!psRes.ok || !psData.status) {
        if (supabase) await supabase.from('ticket_reservations').update({ status: 'released' }).eq('reference', reference);
        return res.status(502).json({ error: psData.message || 'Paystack initialization failed' });
      }
      return res.json({
        authorization_url: psData.data.authorization_url,
        reference,
        amount_kobo: totalKobo
      });
    }

    // Without live Paystack key, return pending polling URL so webhook simulation can be tested
    res.json({
      pendingWebhook: true,
      reference,
      amount_kobo: totalKobo,
      ticketUrl: callbackUrl
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Poll-only endpoint: NEVER issues tickets itself (webhook is source of truth)
app.get('/api/tickets/by-reference/:reference', async (req, res) => {
  try {
    const { reference } = req.params;
    if (supabase) {
      const { data: tickets } = await supabase.from('tickets').select('*').eq('reference', reference);
      if (tickets && tickets.length > 0) {
        return res.json({ status: 'issued', tickets });
      }
      const { data: payment } = await supabase.from('payments').select('status').eq('reference', reference).maybeSingle();
      return res.json({ status: payment?.status === 'failed' ? 'failed' : 'pending', tickets: [] });
    }
    const memTickets = Array.from(memoryTicketsE2Store.values()).filter(t => t.reference === reference);
    res.json({ status: memTickets.length > 0 ? 'issued' : 'pending', tickets: memTickets });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Find My Ticket lookup by email
app.post('/api/tickets/find-by-email', sensitiveLimiter, async (req, res) => {
  try {
    const { email, eventId = null } = req.body || {};
    if (!email) return res.status(400).json({ error: 'Email is required' });
    const cleanEmail = String(email).trim().toLowerCase();
    if (supabase) {
      let q = supabase.from('tickets').select('ticket_code, view_token, item_title, tier_name, status, scheduled_at, event_id').ilike('buyer_email', cleanEmail).order('created_at', { ascending: false }).limit(20);
      if (eventId) q = q.eq('event_id', eventId);
      const { data } = await q;
      return res.json({ tickets: data || [] });
    }
    const list = Array.from(memoryTicketsE2Store.values()).filter(t => String(t.buyer_email).toLowerCase() === cleanEmail);
    res.json({ tickets: list });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Ticket View (by unguessable view_token or ticket_code) & Online Private Join Link
app.get('/api/tickets/by-code/:code', async (req, res) => {
  try {
    const code = req.params.code;
    let ticket = null;
    if (supabase) {
      const { data } = await supabase
        .from('tickets')
        .select('*')
        .or(`view_token.eq.${code},ticket_code.eq.${code}`)
        .maybeSingle();
      ticket = data;
    } else {
      for (const t of memoryTicketsE2Store.values()) {
        if (t.view_token === code || t.ticket_code === code) {
          ticket = t;
          break;
        }
      }
    }
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
    const event = ticket.event_id ? await findEventById(ticket.event_id) : null;
    res.json({ ticket, event: sanitizeEventForPublic(event) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/tickets/join/:joinToken', async (req, res) => {
  try {
    const { joinToken } = req.params;
    let ticket = null;
    if (supabase) {
      const { data } = await supabase.from('tickets').select('*').eq('join_token', joinToken).maybeSingle();
      ticket = data;
    } else {
      for (const t of memoryTicketsE2Store.values()) {
        if (t.join_token === joinToken) {
          ticket = t;
          break;
        }
      }
    }
    if (!ticket || ticket.status === 'refunded' || ticket.status === 'cancelled') {
      return res.status(403).json({ error: 'This ticket join link is invalid or has been revoked.' });
    }
    const ev = await findEventById(ticket.event_id);
    if (!ev || !ev.livekit_room_name) return res.status(404).json({ error: 'Event room not found' });

    const identity = `guest_tkt_${ticket.ticket_code}`;
    const livekitToken = await issueGuestLiveKitToken({
      roomName: ev.livekit_room_name,
      identity,
      displayName: ticket.buyer_name || 'Ticket Holder',
      canPublish: false,
      canPublishData: ev.guest_chat_enabled !== false
    });

    res.json({
      ticket,
      event: sanitizeEventForPublic(ev),
      identity,
      displayName: ticket.buyer_name || 'Ticket Holder',
      canPublish: false,
      guestChatEnabled: ev.guest_chat_enabled !== false,
      livekitToken,
      livekitUrl,
      roomName: ev.livekit_room_name
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Door-Staff Scan-Only Links & Hardened HMAC Check-In
app.post('/api/events/:eventId/scanners', async (req, res) => {
  try {
    const { eventId } = req.params;
    const { staffName = 'Door Staff' } = req.body || {};
    const token = crypto.randomBytes(20).toString('hex');
    if (supabase) {
      const { data, error } = await supabase
        .from('scanner_links')
        .insert({ event_id: eventId, token, staff_name: String(staffName).trim(), active: true })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({
        scanner: data,
        scannerUrl: `${req.protocol}://${req.get('host')}/checkin.html?eventId=${encodeURIComponent(eventId)}&scannerToken=${encodeURIComponent(token)}`
      });
    }
    res.status(201).json({ scanner: { event_id: eventId, token, staff_name: staffName }, scannerUrl: `/checkin.html?eventId=${encodeURIComponent(eventId)}&scannerToken=${encodeURIComponent(token)}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/scanners/verify/:token', async (req, res) => {
  try {
    if (!supabase) return res.json({ valid: true, staffName: 'Door Staff' });
    const { data } = await supabase.from('scanner_links').select('*').eq('token', req.params.token).eq('active', true).maybeSingle();
    if (!data) return res.status(403).json({ valid: false, error: 'Scanner link is invalid or disabled.' });
    res.json({ valid: true, eventId: data.event_id, staffName: data.staff_name });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tickets/checkin', async (req, res) => {
  try {
    const { code, eventId = null, hostId = null, scannerToken = null } = req.body || {};
    if (!code || !String(code).trim()) return res.status(400).json({ error: 'Ticket code or QR value is required' });
    const cleanCode = String(code).trim();

    if (scannerToken && supabase) {
      const { data: sc } = await supabase.from('scanner_links').select('event_id, active').eq('token', scannerToken).maybeSingle();
      if (!sc || !sc.active || (eventId && sc.event_id !== eventId)) {
        return res.status(403).json({ error: 'Invalid or disabled door-staff scanner link.', resultCode: 'invalid' });
      }
    }

    // Verify HMAC-signed QR payload if scanned
    const qrCheck = verifyTicketQr(cleanCode);
    let lookupTicketCode = cleanCode;
    if (qrCheck.isSignedFormat) {
      if (!qrCheck.valid) {
        return res.status(400).json({ error: 'Invalid or forged QR code.', resultCode: 'invalid' });
      }
      if (eventId && qrCheck.eventId !== eventId) {
        return res.status(403).json({ error: 'Wrong event: this ticket is for a different event.', resultCode: 'wrong_event' });
      }
      lookupTicketCode = qrCheck.ticketCode;
    }

    let ticket = null;
    if (supabase) {
      const { data } = await supabase.from('tickets').select('*').eq('ticket_code', lookupTicketCode).maybeSingle();
      ticket = data;
    } else {
      ticket = memoryTicketsE2Store.get(lookupTicketCode) || null;
    }

    if (!ticket) return res.status(404).json({ error: 'Invalid ticket: not found.', resultCode: 'invalid' });
    if (eventId && ticket.event_id !== eventId) {
      return res.status(403).json({ error: 'Wrong event: this ticket belongs to another event.', resultCode: 'wrong_event', ticket });
    }
    if (qrCheck.isSignedFormat && (ticket.qr_version || 1) !== qrCheck.qrVersion) {
      return res.status(403).json({ error: 'Outdated QR code: this ticket was transferred or reissued.', resultCode: 'invalid', ticket });
    }
    if (ticket.status === 'refunded' || ticket.status === 'cancelled') {
      return res.status(403).json({ error: `Ticket was ${ticket.status} and cannot be used.`, resultCode: 'invalid', ticket });
    }
    if (ticket.status === 'used' || ticket.checked_in_at) {
      return res.status(409).json({
        error: `Already used at ${new Date(ticket.checked_in_at).toLocaleString()}`,
        resultCode: 'already_used',
        duplicate: true,
        ticket
      });
    }

    const nowIso = new Date().toISOString();
    if (supabase) {
      const { data: updated, error } = await supabase
        .from('tickets')
        .update({ status: 'used', checked_in_at: nowIso, checked_in_by: hostId || null })
        .eq('id', ticket.id)
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ checkedIn: true, resultCode: 'valid', ticket: updated });
    }

    ticket.status = 'used';
    ticket.checked_in_at = nowIso;
    memoryTicketsE2Store.set(ticket.ticket_code, ticket);
    res.json({ checkedIn: true, resultCode: 'valid', ticket });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Attendee List, CSV Export, Resend, Transfer, Refund & Waitlist
app.get('/api/events/:eventId/attendees', async (req, res) => {
  try {
    const { eventId } = req.params;
    let tickets = [];
    let waitlistCount = 0;

    if (supabase) {
      const [tRes, wRes] = await Promise.all([
        supabase.from('tickets').select('*').eq('event_id', eventId).order('created_at', { ascending: false }),
        supabase.from('waitlist').select('*', { count: 'exact', head: true }).eq('event_id', eventId)
      ]);
      tickets = tRes.data || [];
      waitlistCount = wRes.count || 0;
    } else {
      tickets = Array.from(memoryTicketsE2Store.values()).filter(t => t.event_id === eventId);
      waitlistCount = (memoryWaitlistStore.get(eventId) || []).length;
    }

    if (req.query.format === 'csv') {
      const header = 'Ticket Code,Buyer Name,Buyer Email,Tier,Status,Amount NGN,Checked In At,Created At\n';
      const rows = tickets.map(t => [
        t.ticket_code,
        `"${String(t.buyer_name || '').replace(/"/g, '""')}"`,
        `"${String(t.buyer_email || '').replace(/"/g, '""')}"`,
        `"${String(t.tier_name || '').replace(/"/g, '""')}"`,
        t.status,
        ((t.amount_kobo || 0) / 100).toFixed(2),
        t.checked_in_at || '',
        t.created_at || ''
      ].join(',')).join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="attendees-${eventId.slice(0, 8)}.csv"`);
      return res.send('\uFEFF' + header + rows);
    }

    res.json({ tickets, waitlistCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tickets/:ticketId/resend', async (req, res) => {
  try {
    let ticket = null;
    if (supabase) {
      const { data: existing } = await supabase.from('tickets').select('*').eq('id', req.params.ticketId).maybeSingle();
      if (existing) {
        const nextVer = (existing.qr_version || 1) + 1;
        const newQr = signTicketQr({ ticketCode: existing.ticket_code, eventId: existing.event_id, qrVersion: nextVer });
        const { data: updated } = await supabase
          .from('tickets')
          .update({ qr_version: nextVer, qr_code: newQr })
          .eq('id', existing.id)
          .select('*')
          .single();
        ticket = updated || existing;
      }
    } else {
      for (const t of memoryTicketsE2Store.values()) {
        if (t.id === req.params.ticketId) {
          t.qr_version = (t.qr_version || 1) + 1;
          t.qr_code = signTicketQr({ ticketCode: t.ticket_code, eventId: t.event_id, qrVersion: t.qr_version });
          ticket = t;
          break;
        }
      }
    }
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
    const ev = ticket.event_id ? await findEventById(ticket.event_id) : null;
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const ticketUrl = `${baseUrl}/ticket.html?token=${encodeURIComponent(ticket.view_token || ticket.ticket_code)}`;
    const joinUrl = ticket.join_token ? `${baseUrl}/ticket.html?token=${encodeURIComponent(ticket.view_token || ticket.ticket_code)}&join=1` : null;

    await sendEmailWithRetry({
      to: ticket.buyer_email,
      subject: `Resent Ticket (New QR): ${ticket.item_title} (${ticket.ticket_code})`,
      templateName: 'event_ticket_resend',
      referenceId: `${ticket.ticket_code}_v${ticket.qr_version}`,
      html: buildTicketEmailHtml({ ticket, event: ev, ticketUrl, joinUrl })
    });

    res.json({ sent: true, email: ticket.buyer_email, qrVersion: ticket.qr_version });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tickets/:ticketId/transfer', async (req, res) => {
  try {
    const { newName, newEmail } = req.body || {};
    if (!newName || !newEmail) return res.status(400).json({ error: 'New holder name and email are required' });

    let ticket = null;
    if (supabase) {
      const { data: existing } = await supabase.from('tickets').select('*').eq('id', req.params.ticketId).maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Ticket not found' });
      const nextVer = (existing.qr_version || 1) + 1;
      const newQr = signTicketQr({ ticketCode: existing.ticket_code, eventId: existing.event_id, qrVersion: nextVer });
      const newViewToken = crypto.randomBytes(24).toString('hex');
      const { data: updated, error } = await supabase
        .from('tickets')
        .update({
          transferred_from: existing.buyer_email,
          buyer_name: String(newName).trim(),
          buyer_email: String(newEmail).trim().toLowerCase(),
          qr_version: nextVer,
          qr_code: newQr,
          view_token: newViewToken
        })
        .eq('id', existing.id)
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      ticket = updated;
    } else {
      for (const t of memoryTicketsE2Store.values()) {
        if (t.id === req.params.ticketId) {
          t.transferred_from = t.buyer_email;
          t.buyer_name = String(newName).trim();
          t.buyer_email = String(newEmail).trim().toLowerCase();
          t.qr_version = (t.qr_version || 1) + 1;
          t.qr_code = signTicketQr({ ticketCode: t.ticket_code, eventId: t.event_id, qrVersion: t.qr_version });
          ticket = t;
          break;
        }
      }
    }

    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
    const ev = ticket.event_id ? await findEventById(ticket.event_id) : null;
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const ticketUrl = `${baseUrl}/ticket.html?token=${encodeURIComponent(ticket.view_token || ticket.ticket_code)}`;
    const joinUrl = ticket.join_token ? `${baseUrl}/ticket.html?token=${encodeURIComponent(ticket.view_token || ticket.ticket_code)}&join=1` : null;

    await sendEmailWithRetry({
      to: ticket.buyer_email,
      subject: `Ticket Transferred to You: ${ticket.item_title} (${ticket.ticket_code})`,
      templateName: 'event_ticket_transfer',
      referenceId: `${ticket.ticket_code}_xfer_v${ticket.qr_version}`,
      html: buildTicketEmailHtml({ ticket, event: ev, ticketUrl, joinUrl })
    }).catch(() => {});

    res.json({ transferred: true, ticket });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tickets/:ticketId/refund', async (req, res) => {
  try {
    let ticket = null;
    if (supabase) {
      const { data: existing } = await supabase.from('tickets').select('*').eq('id', req.params.ticketId).maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Ticket not found' });
      const { data: updated, error } = await supabase
        .from('tickets')
        .update({ status: 'refunded', join_token: null })
        .eq('id', existing.id)
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      ticket = updated;

      if (ticket.tier_id) {
        const { data: tier } = await supabase.from('ticket_tiers').select('quantity_sold').eq('id', ticket.tier_id).maybeSingle();
        if (tier) {
          await supabase.from('ticket_tiers').update({ quantity_sold: Math.max(0, (tier.quantity_sold || 1) - 1) }).eq('id', ticket.tier_id);
        }
      }
    } else {
      for (const t of memoryTicketsE2Store.values()) {
        if (t.id === req.params.ticketId) {
          t.status = 'refunded';
          t.join_token = null;
          ticket = t;
          break;
        }
      }
    }

    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
    if (ticket.event_id) {
      await notifyWaitlistForEvent(ticket.event_id, ticket.tier_id, `${req.protocol}://${req.get('host')}`);
    }
    res.json({ refunded: true, ticket });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/events/:eventId/waitlist', async (req, res) => {
  try {
    const { eventId } = req.params;
    const { tierId = null, name, email } = req.body || {};
    if (!name || !email) return res.status(400).json({ error: 'Name and email are required to join the waitlist.' });

    if (supabase) {
      const { data, error } = await supabase
        .from('waitlist')
        .insert({ event_id: eventId, tier_id: tierId, name: String(name).trim(), email: String(email).trim() })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ entry: data, message: 'Added to waitlist. You will be emailed if a spot opens up.' });
    }

    const entry = { id: crypto.randomUUID(), event_id: eventId, tier_id: tierId, name, email, notified_at: null, created_at: new Date().toISOString() };
    const list = memoryWaitlistStore.get(eventId) || [];
    list.push(entry);
    memoryWaitlistStore.set(eventId, list);
    res.status(201).json({ entry, message: 'Added to waitlist. You will be emailed if a spot opens up.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// E3: SPLIT PAYOUTS, COUPONS, BUNDLES, PWYW, SUBSCRIPTIONS & UNIFIED CHECKOUT
// ============================================================================

const SUPPORTED_CURRENCIES = {
  NGN: { code: 'NGN', symbol: '₦', minorUnit: 100, paystackSupported: true },
  USD: { code: 'USD', symbol: '$', minorUnit: 100, paystackSupported: true },
  GHS: { code: 'GHS', symbol: '₵', minorUnit: 100, paystackSupported: true },
  KES: { code: 'KES', symbol: 'KSh', minorUnit: 100, paystackSupported: true },
  ZAR: { code: 'ZAR', symbol: 'R', minorUnit: 100, paystackSupported: true }
};

const memoryCouponsStore = new Map(); // code -> coupon
const memoryBundlesStore = new Map(); // id -> bundle
const memorySubscriptionsStore = new Map(); // id -> sub
const memoryPayoutsLedger = [];

async function getPlatformFeeConfig() {
  const defaults = { platform_fee_percent: 10, platform_fee_fixed_kobo: 0, default_currency: 'NGN' };
  if (!supabase) return defaults;
  try {
    const { data } = await supabase.from('platform_settings').select('*').eq('key', 'default').maybeSingle();
    if (data) return data;
  } catch (_) {}
  return defaults;
}

function estimatePaystackFeeKobo(amountKobo, currency = 'NGN') {
  if (!amountKobo || amountKobo <= 0) return 0;
  if (currency === 'NGN') {
    const flat = amountKobo >= 250000 ? 10000 : 0; // ₦100 waived under ₦2,500
    return Math.min(200000, Math.round(amountKobo * 0.015) + flat);
  }
  return Math.round(amountKobo * 0.029);
}

function computeFeeBreakdown({ baseKobo, feeBearer = 'host', platformFeePercent = 10, platformFeeFixedKobo = 0, currency = 'NGN' }) {
  const safeBase = Math.max(0, parseInt(baseKobo, 10) || 0);
  if (safeBase === 0) {
    return { baseKobo: 0, platformFeeKobo: 0, processingFeeKobo: 0, buyerTotalKobo: 0, netHostKobo: 0, feeBearer };
  }
  const platformFeeKobo = Math.round(safeBase * (Number(platformFeePercent) / 100)) + (parseInt(platformFeeFixedKobo, 10) || 0);
  const processingFeeKobo = estimatePaystackFeeKobo(safeBase, currency);
  const buyerTotalKobo = feeBearer === 'buyer' ? safeBase + processingFeeKobo : safeBase;
  const netHostKobo = feeBearer === 'buyer'
    ? Math.max(0, safeBase - platformFeeKobo)
    : Math.max(0, safeBase - platformFeeKobo - processingFeeKobo);

  return { baseKobo: safeBase, platformFeeKobo, processingFeeKobo, buyerTotalKobo, netHostKobo, feeBearer };
}

async function resolveHostPayoutMeta(hostId) {
  let subaccountCode = null;
  let feeBearer = 'host';
  if (!hostId) return { subaccountCode, feeBearer };

  const mem = hostPayoutSettings.get(hostId);
  if (mem) {
    subaccountCode = mem.subaccount_code || null;
    if (mem.fee_bearer) feeBearer = mem.fee_bearer;
  }

  if (supabase) {
    try {
      const { data } = await supabase.from('profiles').select('subaccount_code, fee_bearer').eq('id', hostId).maybeSingle();
      if (data) {
        if (data.subaccount_code) subaccountCode = data.subaccount_code;
        if (data.fee_bearer) feeBearer = data.fee_bearer;
      }
    } catch (_) {}
  }
  return { subaccountCode, feeBearer };
}

app.get('/api/payments/config', async (req, res) => {
  const feeConfig = await getPlatformFeeConfig();
  res.json({
    currencies: SUPPORTED_CURRENCIES,
    platformFee: feeConfig
  });
});

// 1. Coupons API
app.post('/api/coupons/create', async (req, res) => {
  try {
    const { hostId, code, discountType = 'percentage', discountValue = 10, maxUses = null, expiresAt = null, itemType = null, itemId = null } = req.body || {};
    if (!code || !String(code).trim()) return res.status(400).json({ error: 'Coupon code is required' });
    const cleanCode = String(code).trim().toUpperCase();
    const val = Math.max(1, parseInt(discountValue, 10) || 0);
    if (discountType === 'percentage' && val > 100) return res.status(400).json({ error: 'Percentage discount cannot exceed 100%' });

    const payload = {
      host_id: hostId || null,
      code: cleanCode,
      discount_type: discountType === 'fixed' ? 'fixed' : 'percentage',
      discount_value: val,
      max_uses: maxUses ? parseInt(maxUses, 10) : null,
      used_count: 0,
      expires_at: expiresAt || null,
      item_type: itemType || null,
      item_id: itemId || null,
      active: true
    };

    if (supabase) {
      const { data, error } = await supabase.from('coupons').insert(payload).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ coupon: data });
    }

    const coupon = { id: crypto.randomUUID(), ...payload, created_at: new Date().toISOString() };
    memoryCouponsStore.set(cleanCode, coupon);
    res.status(201).json({ coupon });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/coupons/host/:hostId', async (req, res) => {
  try {
    const { hostId } = req.params;
    if (supabase) {
      const { data, error } = await supabase.from('coupons').select('*').eq('host_id', hostId).order('created_at', { ascending: false });
      if (!error) return res.json({ coupons: data || [] });
    }
    const coupons = Array.from(memoryCouponsStore.values()).filter(c => c.host_id === hostId);
    res.json({ coupons });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function evaluateCoupon(code, baseKobo, itemType = null, itemId = null) {
  if (!code) return { valid: false, discountKobo: 0, finalKobo: baseKobo };
  const cleanCode = String(code).trim().toUpperCase();
  let coupon = null;
  if (supabase) {
    const { data } = await supabase.from('coupons').select('*').eq('code', cleanCode).maybeSingle();
    coupon = data;
  } else {
    coupon = memoryCouponsStore.get(cleanCode) || null;
  }

  if (!coupon || !coupon.active) return { valid: false, error: 'Coupon not found or inactive', discountKobo: 0, finalKobo: baseKobo };
  if (coupon.expires_at && new Date(coupon.expires_at).getTime() < Date.now()) {
    return { valid: false, error: 'Coupon has expired', discountKobo: 0, finalKobo: baseKobo };
  }
  if (coupon.max_uses && coupon.used_count >= coupon.max_uses) {
    return { valid: false, error: 'Coupon usage limit reached', discountKobo: 0, finalKobo: baseKobo };
  }
  if (coupon.item_id && itemId && String(coupon.item_id) !== String(itemId)) {
    return { valid: false, error: 'Coupon does not apply to this item', discountKobo: 0, finalKobo: baseKobo };
  }

  const discountKobo = coupon.discount_type === 'fixed'
    ? Math.min(baseKobo, coupon.discount_value)
    : Math.min(baseKobo, Math.round(baseKobo * (coupon.discount_value / 100)));

  return {
    valid: true,
    coupon,
    discountKobo,
    finalKobo: Math.max(0, baseKobo - discountKobo)
  };
}

app.post('/api/coupons/validate', async (req, res) => {
  try {
    const { code, baseKobo = 0, itemType = null, itemId = null } = req.body || {};
    const result = await evaluateCoupon(code, Math.max(0, parseInt(baseKobo, 10) || 0), itemType, itemId);
    if (!result.valid) return res.status(400).json(result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Bundles & PWYW API
app.post('/api/bundles/create', async (req, res) => {
  try {
    const { hostId, title, description = '', priceKobo = 0, currency = 'NGN', items = [], isPwyw = false, minPriceKobo = 0 } = req.body || {};
    if (!title) return res.status(400).json({ error: 'Bundle title is required' });
    const payload = {
      host_id: hostId || null,
      title: String(title).trim(),
      description: String(description || ''),
      price_kobo: Math.max(0, parseInt(priceKobo, 10) || 0),
      currency: SUPPORTED_CURRENCIES[currency] ? currency : 'NGN',
      items: Array.isArray(items) ? items : [],
      is_pwyw: Boolean(isPwyw),
      min_price_kobo: Math.max(0, parseInt(minPriceKobo, 10) || 0),
      active: true
    };

    if (supabase) {
      const { data, error } = await supabase.from('bundles').insert(payload).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ bundle: data });
    }
    const bundle = { id: crypto.randomUUID(), ...payload, created_at: new Date().toISOString() };
    memoryBundlesStore.set(bundle.id, bundle);
    res.status(201).json({ bundle });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/bundles/host/:hostId', async (req, res) => {
  try {
    const { hostId } = req.params;
    if (supabase) {
      const { data, error } = await supabase.from('bundles').select('*').eq('host_id', hostId).order('created_at', { ascending: false });
      if (!error) return res.json({ bundles: data || [] });
    }
    const bundles = Array.from(memoryBundlesStore.values()).filter(b => b.host_id === hostId);
    res.json({ bundles });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/bundles/:id', async (req, res) => {
  try {
    let bundle = null;
    if (supabase) {
      const { data } = await supabase.from('bundles').select('*').eq('id', req.params.id).maybeSingle();
      bundle = data;
    } else {
      bundle = memoryBundlesStore.get(req.params.id) || null;
    }
    if (!bundle) return res.status(404).json({ error: 'Bundle not found' });
    res.json({ bundle });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Unified Checkout Preview & Initialize (Supports guest for tickets/bundles, coupons, PWYW, split)
async function resolveCheckoutItem({ itemType, itemId, tierId = null, quantity = 1, customAmountKobo = null }) {
  let title = 'Rimostage Order';
  let baseKobo = 0;
  let hostId = null;
  let currency = 'NGN';
  let isPwyw = false;
  let bundleItems = [];
  let requiresAccount = ['course', 'cohort', 'subscription'].includes(itemType);

  if (itemType === 'event_ticket') {
    const ev = await findEventById(itemId);
    if (!ev) throw new Error('Event not found');
    let tier = null;
    if (supabase && tierId) {
      const { data } = await supabase.from('ticket_tiers').select('*').eq('id', tierId).maybeSingle();
      tier = data;
    } else if (tierId) {
      tier = (memoryTiersStore.get(itemId) || []).find(t => t.id === tierId);
    }
    if (!tier) throw new Error('Ticket tier not found');
    const qty = Math.max(1, Math.min(tier.per_person_limit || 10, parseInt(quantity, 10) || 1));
    title = `${ev.title} (${tier.name} x${qty})`;
    baseKobo = (parseInt(tier.price_kobo, 10) || 0) * qty;
    hostId = ev.host_id;
    requiresAccount = false;
  } else if (itemType === 'bundle') {
    let bundle = null;
    if (supabase) {
      const { data } = await supabase.from('bundles').select('*').eq('id', itemId).maybeSingle();
      bundle = data;
    } else {
      bundle = memoryBundlesStore.get(itemId) || null;
    }
    if (!bundle) throw new Error('Bundle not found');
    title = bundle.title;
    hostId = bundle.host_id;
    currency = bundle.currency || 'NGN';
    isPwyw = Boolean(bundle.is_pwyw);
    bundleItems = bundle.items || [];
    baseKobo = isPwyw && customAmountKobo !== null
      ? Math.max(bundle.min_price_kobo || 0, parseInt(customAmountKobo, 10) || 0)
      : (parseInt(bundle.price_kobo, 10) || 0);
    requiresAccount = bundleItems.some(i => ['course', 'cohort'].includes(i.itemType));
  } else if (itemType === 'course' && supabase) {
    const { data: c } = await supabase.from('courses').select('id, title, price_kobo, host_id').eq('id', itemId).maybeSingle();
    if (!c) throw new Error('Course not found');
    title = c.title;
    baseKobo = parseInt(c.price_kobo, 10) || 0;
    hostId = c.host_id;
  } else if (itemType === 'cohort') {
    let c = inMemoryCohorts.get(itemId);
    if (supabase) {
      const { data } = await supabase.from('cohorts').select('id, title, price_kobo, host_id').eq('id', itemId).maybeSingle();
      if (data) c = data;
    }
    if (!c) throw new Error('Cohort not found');
    title = c.title;
    baseKobo = parseInt(c.price_kobo, 10) || 0;
    hostId = c.host_id;
  } else if (itemType === 'recording' && supabase) {
    const { data: r } = await supabase.from('recordings').select('id, title, price_kobo, sessions(courses(host_id))').eq('id', itemId).maybeSingle();
    if (!r) throw new Error('Replay not found');
    title = r.title || 'Recorded Replay';
    baseKobo = parseInt(r.price_kobo, 10) || 0;
    hostId = r.sessions?.courses?.host_id || null;
  } else {
    throw new Error('Unsupported checkout item');
  }

  return { title, baseKobo, hostId, currency, isPwyw, bundleItems, requiresAccount };
}

app.post('/api/checkout/preview', async (req, res) => {
  try {
    const { itemType, itemId, tierId = null, quantity = 1, couponCode = null, customAmountKobo = null } = req.body || {};
    const item = await resolveCheckoutItem({ itemType, itemId, tierId, quantity, customAmountKobo });
    const couponEval = couponCode ? await evaluateCoupon(couponCode, item.baseKobo, itemType, itemId) : { valid: false, discountKobo: 0, finalKobo: item.baseKobo };
    const { feeBearer, subaccountCode } = await resolveHostPayoutMeta(item.hostId);
    const feeConfig = await getPlatformFeeConfig();
    const breakdown = computeFeeBreakdown({
      baseKobo: couponEval.finalKobo,
      feeBearer,
      platformFeePercent: feeConfig.platform_fee_percent,
      platformFeeFixedKobo: feeConfig.platform_fee_fixed_kobo,
      currency: item.currency
    });

    res.json({
      title: item.title,
      currency: item.currency,
      isPwyw: item.isPwyw,
      requiresAccount: item.requiresAccount,
      originalKobo: item.baseKobo,
      discountKobo: couponEval.discountKobo || 0,
      couponValid: couponEval.valid,
      couponError: couponEval.error || null,
      subaccountConfigured: Boolean(subaccountCode),
      ...breakdown
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/checkout/initialize', paymentLimiter, async (req, res) => {
  try {
    const { itemType, itemId, tierId = null, quantity = 1, buyerName = '', buyerEmail, userId = null, couponCode = null, customAmountKobo = null, redirectUrl = null } = req.body || {};
    if (!itemType || !itemId || !buyerEmail) {
      return res.status(400).json({ error: 'itemType, itemId, and buyerEmail are required.' });
    }

    const item = await resolveCheckoutItem({ itemType, itemId, tierId, quantity, customAmountKobo });
    if (item.requiresAccount && !userId) {
      return res.status(401).json({ error: 'An account is required for courses, cohorts, and memberships. Please sign in first.' });
    }

    const couponEval = couponCode ? await evaluateCoupon(couponCode, item.baseKobo, itemType, itemId) : { valid: false, discountKobo: 0, finalKobo: item.baseKobo };
    const { feeBearer, subaccountCode } = await resolveHostPayoutMeta(item.hostId);
    const feeConfig = await getPlatformFeeConfig();
    const breakdown = computeFeeBreakdown({
      baseKobo: couponEval.finalKobo,
      feeBearer,
      platformFeePercent: feeConfig.platform_fee_percent,
      platformFeeFixedKobo: feeConfig.platform_fee_fixed_kobo,
      currency: item.currency
    });

    const reference = `rimo_chk_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const metadata = {
      kind: itemType === 'event_ticket' ? 'event_ticket' : itemType,
      itemType,
      itemId,
      itemTitle: item.title,
      hostId: item.hostId,
      subaccountCode,
      tierId,
      quantity,
      buyerName: buyerName || buyerEmail.split('@')[0],
      buyerEmail,
      userId,
      bundleItems: item.bundleItems
    };

    // Free item after coupon / PWYW / 0 price
    if (breakdown.buyerTotalKobo === 0) {
      if (itemType === 'event_ticket') {
        const tickets = await issueEventTicketsFromPayment({ reference, metadata, totalAmountKobo: 0, baseUrl });
        return res.json({ free: true, reference, ticketUrl: `${baseUrl}/ticket.html?code=${encodeURIComponent(tickets[0].ticket_code)}` });
      }
      if (supabase && userId) {
        await supabase.from('access_grants').upsert({ user_id: userId, item_type: itemType, item_id: itemId, source: 'free', is_revoked: false });
      }
      return res.json({ free: true, reference, redirectUrl: redirectUrl || `${baseUrl}/student-dashboard.html` });
    }

    if (supabase) {
      await supabase.from('payments').insert({
        user_id: userId || null,
        item_type: itemType,
        item_id: itemId,
        amount: (breakdown.buyerTotalKobo / 100).toFixed(2),
        amount_kobo: breakdown.buyerTotalKobo,
        currency: item.currency,
        reference,
        status: 'pending',
        customer_email: buyerEmail,
        coupon_code: couponEval.valid ? couponCode.toUpperCase() : null,
        discount_kobo: couponEval.discountKobo || 0,
        platform_fee_kobo: breakdown.platformFeeKobo,
        processing_fee_kobo: breakdown.processingFeeKobo,
        fee_bearer: feeBearer,
        metadata
      });

      if (couponEval.valid && couponEval.coupon?.id) {
        await supabase.from('coupons').update({ used_count: (couponEval.coupon.used_count || 0) + 1 }).eq('id', couponEval.coupon.id);
      }
    }

    const callbackUrl = redirectUrl || (itemType === 'event_ticket'
      ? `${baseUrl}/ticket.html?verifyRef=${encodeURIComponent(reference)}`
      : `${baseUrl}/checkout-callback.html`);

    if (paystackSecretKey && !paystackSecretKey.includes('placeholder') && !paystackSecretKey.includes('demo')) {
      const psPayload = {
        email: buyerEmail,
        amount: breakdown.buyerTotalKobo,
        currency: item.currency,
        reference,
        callback_url: callbackUrl,
        metadata
      };
      if (subaccountCode) {
        psPayload.subaccount = subaccountCode;
        psPayload.transaction_charge = breakdown.platformFeeKobo;
        psPayload.bearer = feeBearer === 'buyer' ? 'subaccount' : 'account';
      }

      const psRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${paystackSecretKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(psPayload)
      });
      const psData = await psRes.json();
      if (!psRes.ok || !psData.status) {
        return res.status(502).json({ error: psData.message || 'Paystack checkout initialization failed' });
      }
      return res.json({ authorization_url: psData.data.authorization_url, reference, breakdown });
    }

    // Test-mode instant settlement when Paystack key is placeholder/demo
    if (itemType === 'event_ticket') {
      const tickets = await issueEventTicketsFromPayment({ reference, metadata, totalAmountKobo: breakdown.buyerTotalKobo, baseUrl });
      return res.json({ testMode: true, reference, breakdown, ticketUrl: `${baseUrl}/ticket.html?code=${encodeURIComponent(tickets[0].ticket_code)}` });
    }
    res.json({ testMode: true, reference, breakdown, redirectUrl: `${baseUrl}/receipt.html?ref=${encodeURIComponent(reference)}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Subscriptions (Paystack Plans)
app.post('/api/subscriptions/create', async (req, res) => {
  try {
    const { userId, userEmail, hostId = null, planName = 'Monthly Membership', interval = 'monthly', amountKobo = 500000 } = req.body || {};
    if (!userId || !userEmail) return res.status(400).json({ error: 'Account sign-in is required for subscriptions.' });

    const amt = Math.max(10000, parseInt(amountKobo, 10) || 500000);
    const paystackInterval = interval === 'yearly' ? 'annually' : 'monthly';
    let planCode = `PLN_DEMO_${Date.now()}`;

    if (paystackSecretKey && !paystackSecretKey.includes('placeholder') && !paystackSecretKey.includes('demo')) {
      const planRes = await fetch('https://api.paystack.co/plan', {
        method: 'POST',
        headers: { Authorization: `Bearer ${paystackSecretKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: planName, amount: amt, interval: paystackInterval })
      });
      const planData = await planRes.json();
      if (planRes.ok && planData.data?.plan_code) {
        planCode = planData.data.plan_code;
      }
    }

    const periodEnd = new Date(Date.now() + (interval === 'yearly' ? 365 : 30) * 86400000).toISOString();
    const subPayload = {
      user_id: userId,
      host_id: hostId || null,
      plan_name: planName,
      interval: interval === 'yearly' ? 'yearly' : 'monthly',
      amount_kobo: amt,
      currency: 'NGN',
      paystack_plan_code: planCode,
      status: 'active',
      current_period_end: periodEnd
    };

    if (supabase) {
      const { data, error } = await supabase.from('subscriptions').insert(subPayload).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ subscription: data });
    }
    const sub = { id: crypto.randomUUID(), ...subPayload, created_at: new Date().toISOString() };
    memorySubscriptionsStore.set(sub.id, sub);
    res.status(201).json({ subscription: sub });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/subscriptions/my/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    if (supabase) {
      const { data, error } = await supabase.from('subscriptions').select('*').eq('user_id', userId).order('created_at', { ascending: false });
      if (!error) return res.json({ subscriptions: data || [] });
    }
    const subscriptions = Array.from(memorySubscriptionsStore.values()).filter(s => s.user_id === userId);
    res.json({ subscriptions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/subscriptions/:id/cancel', async (req, res) => {
  try {
    if (supabase) {
      const { data, error } = await supabase.from('subscriptions').update({ status: 'cancelled' }).eq('id', req.params.id).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ subscription: data });
    }
    const sub = memorySubscriptionsStore.get(req.params.id);
    if (!sub) return res.status(404).json({ error: 'Subscription not found' });
    sub.status = 'cancelled';
    res.json({ subscription: sub });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Host Fee-Bearer Setting & Payout History
app.post('/api/payouts/fee-bearer', async (req, res) => {
  try {
    const { hostId, feeBearer = 'host' } = req.body || {};
    if (!hostId || !['host', 'buyer'].includes(feeBearer)) {
      return res.status(400).json({ error: 'hostId and valid feeBearer (host or buyer) are required' });
    }
    const existing = hostPayoutSettings.get(hostId) || { host_id: hostId };
    hostPayoutSettings.set(hostId, { ...existing, fee_bearer: feeBearer });

    if (supabase) {
      await supabase.from('profiles').update({ fee_bearer: feeBearer }).eq('id', hostId);
    }
    res.json({ updated: true, feeBearer });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/payouts/history/:hostId', async (req, res) => {
  try {
    const { hostId } = req.params;
    let payouts = [];
    if (supabase) {
      const { data, error } = await supabase.from('payouts').select('*').eq('host_id', hostId).order('created_at', { ascending: false });
      if (!error) payouts = data || [];
    } else {
      payouts = memoryPayoutsLedger.filter(p => p.host_id === hostId);
    }
    const totalNetKobo = payouts.reduce((acc, p) => acc + (p.net_host_kobo || 0), 0);
    const totalPlatformFeeKobo = payouts.reduce((acc, p) => acc + (p.platform_fee_kobo || 0), 0);
    res.json({ payouts, totalNetKobo, totalPlatformFeeKobo });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// E4: COHORTS, COURSE STRUCTURE, DRIP, PROGRESS, QUIZZES, DISCUSSIONS & CERTS
// ============================================================================

const memorySectionsStore = new Map();
const memoryLessonsStore = new Map();
const memoryProgressStore = new Map();
const memoryCertificatesStore = new Map();
const memoryDiscussionsStore = new Map();

app.post('/api/courses/:courseId/sections', async (req, res) => {
  try {
    const { courseId } = req.params;
    const { title, sortOrder = 0 } = req.body || {};
    if (!title) return res.status(400).json({ error: 'Section title is required' });

    if (supabase) {
      const { data, error } = await supabase
        .from('sections')
        .insert({ course_id: courseId, title: String(title).trim(), sort_order: parseInt(sortOrder, 10) || 0 })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ section: data });
    }
    const sec = { id: crypto.randomUUID(), course_id: courseId, title, sort_order: sortOrder };
    const list = memorySectionsStore.get(courseId) || [];
    list.push(sec);
    memorySectionsStore.set(courseId, list);
    res.status(201).json({ section: sec });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/courses/:courseId/lessons', async (req, res) => {
  try {
    const { courseId } = req.params;
    const { sectionId, title, lessonType = 'text', contentText = '', fileUrl = null, videoId = null, sessionId = null, unlockAt = null, requirePrevious = false, sortOrder = 0 } = req.body || {};
    if (!title) return res.status(400).json({ error: 'Lesson title is required' });

    const payload = {
      course_id: courseId,
      section_id: sectionId || null,
      title: String(title).trim(),
      lesson_type: lessonType,
      content_text: contentText || '',
      file_url: fileUrl || null,
      video_id: videoId || null,
      session_id: sessionId || null,
      unlock_at: unlockAt || null,
      require_previous: Boolean(requirePrevious),
      sort_order: parseInt(sortOrder, 10) || 0
    };

    if (supabase) {
      const { data, error } = await supabase.from('lessons').insert(payload).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ lesson: data });
    }
    const lesson = { id: crypto.randomUUID(), ...payload, created_at: new Date().toISOString() };
    const list = memoryLessonsStore.get(courseId) || [];
    list.push(lesson);
    memoryLessonsStore.set(courseId, list);
    res.status(201).json({ lesson });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/courses/:courseId/curriculum', async (req, res) => {
  try {
    const { courseId } = req.params;
    const userId = req.query.userId || null;
    let sections = [];
    let lessons = [];
    let completedIds = new Set();
    let quizzes = [];
    let assignments = [];
    let certificate = null;

    if (supabase) {
      const [secRes, lesRes, quizRes, asgRes] = await Promise.all([
        supabase.from('sections').select('*').eq('course_id', courseId).order('sort_order', { ascending: true }),
        supabase.from('lessons').select('*').eq('course_id', courseId).order('sort_order', { ascending: true }),
        supabase.from('quizzes').select('*').eq('course_id', courseId),
        supabase.from('assignments').select('*').eq('course_id', courseId)
      ]);
      sections = secRes.data || [];
      lessons = lesRes.data || [];
      quizzes = quizRes.data || [];
      assignments = asgRes.data || [];

      if (userId) {
        const [progRes, certRes] = await Promise.all([
          supabase.from('lesson_progress').select('lesson_id').eq('course_id', courseId).eq('user_id', userId).eq('completed', true),
          supabase.from('certificates').select('*').eq('course_id', courseId).eq('user_id', userId).maybeSingle()
        ]);
        (progRes.data || []).forEach(p => completedIds.add(p.lesson_id));
        certificate = certRes.data || null;
      }
    } else {
      sections = memorySectionsStore.get(courseId) || [];
      lessons = memoryLessonsStore.get(courseId) || [];
      if (userId) {
        completedIds = memoryProgressStore.get(`${userId}:${courseId}`) || new Set();
      }
    }

    const now = Date.now();
    const enrichedLessons = lessons.map((l, idx) => {
      const dateLocked = l.unlock_at && new Date(l.unlock_at).getTime() > now;
      const prevLesson = idx > 0 ? lessons[idx - 1] : null;
      const progressLocked = Boolean(l.require_previous && prevLesson && !completedIds.has(prevLesson.id));
      return {
        ...l,
        completed: completedIds.has(l.id),
        locked: Boolean(dateLocked || progressLocked),
        lockReason: dateLocked
          ? `Unlocks on ${new Date(l.unlock_at).toLocaleDateString()}`
          : (progressLocked ? `Complete "${prevLesson.title}" first` : null)
      };
    });

    const totalLessons = enrichedLessons.length;
    const completedCount = enrichedLessons.filter(l => l.completed).length;
    const progressPercent = totalLessons > 0 ? Math.round((completedCount / totalLessons) * 100) : 0;

    res.json({
      sections,
      lessons: enrichedLessons,
      quizzes,
      assignments,
      progressPercent,
      completedCount,
      totalLessons,
      certificate
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/lessons/:lessonId/complete', async (req, res) => {
  try {
    const { lessonId } = req.params;
    const { userId, courseId } = req.body || {};
    if (!userId || !courseId) return res.status(400).json({ error: 'userId and courseId are required' });

    if (supabase) {
      await supabase.from('lesson_progress').upsert({
        user_id: userId,
        course_id: courseId,
        lesson_id: lessonId,
        completed: true,
        completed_at: new Date().toISOString()
      }, { onConflict: 'user_id, lesson_id' });

      const [lesRes, progRes, certRes, courseRes, userRes] = await Promise.all([
        supabase.from('lessons').select('id').eq('course_id', courseId),
        supabase.from('lesson_progress').select('lesson_id').eq('course_id', courseId).eq('user_id', userId).eq('completed', true),
        supabase.from('certificates').select('*').eq('course_id', courseId).eq('user_id', userId).maybeSingle(),
        supabase.from('courses').select('title, profiles:host_id(full_name)').eq('id', courseId).maybeSingle(),
        supabase.from('profiles').select('full_name').eq('id', userId).maybeSingle()
      ]);

      const total = (lesRes.data || []).length;
      const done = (progRes.data || []).length;
      let certificate = certRes.data || null;

      if (total > 0 && done >= total && !certificate) {
        const certCode = `RIMO-CERT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        const { data: newCert } = await supabase.from('certificates').insert({
          certificate_code: certCode,
          user_id: userId,
          recipient_name: userRes.data?.full_name || 'Rimostage Graduate',
          course_id: courseId,
          course_title: courseRes.data?.title || 'Rimostage Course',
          host_name: courseRes.data?.profiles?.full_name || 'Rimostage Instructor'
        }).select('*').single();
        certificate = newCert;
      }

      return res.json({
        completed: true,
        progressPercent: total > 0 ? Math.round((done / total) * 100) : 100,
        certificate
      });
    }

    const set = memoryProgressStore.get(`${userId}:${courseId}`) || new Set();
    set.add(lessonId);
    memoryProgressStore.set(`${userId}:${courseId}`, set);
    res.json({ completed: true, progressPercent: 100, certificate: null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Quizzes & Auto-Grading
app.post('/api/quizzes/create', async (req, res) => {
  try {
    const { courseId, lessonId = null, title, questions = [], passingScore = 70 } = req.body || {};
    if (!courseId || !title) return res.status(400).json({ error: 'courseId and title are required' });
    if (supabase) {
      const { data, error } = await supabase
        .from('quizzes')
        .insert({ course_id: courseId, lesson_id: lessonId, title, questions, passing_score: parseInt(passingScore, 10) || 70 })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ quiz: data });
    }
    res.status(201).json({ quiz: { id: crypto.randomUUID(), course_id: courseId, title, questions, passing_score: passingScore } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/quizzes/:quizId/submit', async (req, res) => {
  try {
    const { quizId } = req.params;
    const { userId, answers = [] } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    if (!supabase) return res.json({ score: 100, passed: true });

    const { data: quiz } = await supabase.from('quizzes').select('*').eq('id', quizId).maybeSingle();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });

    const qs = Array.isArray(quiz.questions) ? quiz.questions : [];
    let correct = 0;
    qs.forEach((q, idx) => {
      if (answers[idx] !== undefined && Number(answers[idx]) === Number(q.correctIndex)) correct++;
    });
    const score = qs.length > 0 ? Math.round((correct / qs.length) * 100) : 100;
    const passed = score >= (quiz.passing_score || 70);

    const { data: sub, error } = await supabase
      .from('quiz_submissions')
      .insert({ quiz_id: quizId, user_id: userId, answers, score, passed })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    res.json({ submission: sub, score, passed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Assignments & Grading
app.post('/api/assignments/create', async (req, res) => {
  try {
    const { courseId, lessonId = null, title, instructions = '' } = req.body || {};
    if (!courseId || !title) return res.status(400).json({ error: 'courseId and title are required' });
    if (supabase) {
      const { data, error } = await supabase
        .from('assignments')
        .insert({ course_id: courseId, lesson_id: lessonId, title, instructions })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ assignment: data });
    }
    res.status(201).json({ assignment: { id: crypto.randomUUID(), course_id: courseId, title, instructions } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/assignments/:assignmentId/submit', async (req, res) => {
  try {
    const { assignmentId } = req.params;
    const { userId, submissionText = '', submissionUrl = null } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    if (supabase) {
      const { data, error } = await supabase
        .from('assignment_submissions')
        .insert({ assignment_id: assignmentId, user_id: userId, submission_text: submissionText, submission_url: submissionUrl, status: 'submitted' })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ submission: data });
    }
    res.status(201).json({ submission: { id: crypto.randomUUID(), assignment_id: assignmentId, status: 'submitted' } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/assignments/submissions/:subId/grade', async (req, res) => {
  try {
    const { grade, feedback = '' } = req.body || {};
    if (!supabase) return res.json({ graded: true });
    const { data, error } = await supabase
      .from('assignment_submissions')
      .update({ grade: parseInt(grade, 10) || 0, feedback, status: 'graded' })
      .eq('id', req.params.subId)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    res.json({ submission: data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Certificate Verification
app.get('/api/certificates/verify/:code', async (req, res) => {
  try {
    let cert = null;
    if (supabase) {
      const { data } = await supabase.from('certificates').select('*').eq('certificate_code', req.params.code).maybeSingle();
      cert = data;
    } else {
      cert = memoryCertificatesStore.get(req.params.code) || null;
    }
    if (!cert) return res.status(404).json({ valid: false, error: 'Certificate not found' });
    res.json({ valid: true, certificate: cert });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Host Student Progress Overview
app.get('/api/courses/:courseId/progress-overview', async (req, res) => {
  try {
    const { courseId } = req.params;
    if (!supabase) return res.json({ students: [], totalLessons: 0 });

    const [enrRes, lesRes, progRes, certRes] = await Promise.all([
      supabase.from('enrollments').select('student_id, profiles:student_id(full_name, email)').eq('course_id', courseId),
      supabase.from('lessons').select('id').eq('course_id', courseId),
      supabase.from('lesson_progress').select('user_id, lesson_id').eq('course_id', courseId).eq('completed', true),
      supabase.from('certificates').select('user_id, certificate_code').eq('course_id', courseId)
    ]);

    const totalLessons = (lesRes.data || []).length;
    const progressByUser = new Map();
    (progRes.data || []).forEach(p => {
      progressByUser.set(p.user_id, (progressByUser.get(p.user_id) || 0) + 1);
    });
    const certByUser = new Map();
    (certRes.data || []).forEach(c => certByUser.set(c.user_id, c.certificate_code));

    const students = (enrRes.data || []).map(e => {
      const completed = progressByUser.get(e.student_id) || 0;
      return {
        userId: e.student_id,
        name: e.profiles?.full_name || 'Student',
        email: e.profiles?.email || '',
        completedLessons: completed,
        totalLessons,
        progressPercent: totalLessons > 0 ? Math.round((completed / totalLessons) * 100) : 0,
        certificateCode: certByUser.get(e.student_id) || null
      };
    });

    res.json({ students, totalLessons });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Discussion / Q&A Threads
app.get('/api/discussions/:targetType/:targetId', async (req, res) => {
  try {
    const { targetType, targetId } = req.params;
    if (supabase) {
      const { data, error } = await supabase
        .from('discussions')
        .select('*')
        .eq('target_type', targetType)
        .eq('target_id', targetId)
        .order('created_at', { ascending: true });
      if (!error) return res.json({ posts: data || [] });
    }
    res.json({ posts: memoryDiscussionsStore.get(`${targetType}:${targetId}`) || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/discussions', async (req, res) => {
  try {
    const { targetType, targetId, userId, authorName = 'Member', content, parentId = null } = req.body || {};
    if (!targetType || !targetId || !userId || !content) {
      return res.status(400).json({ error: 'targetType, targetId, userId, and content are required' });
    }
    if (supabase) {
      const { data, error } = await supabase
        .from('discussions')
        .insert({ target_type: targetType, target_id: String(targetId), user_id: userId, author_name: authorName, content: String(content).trim(), parent_id: parentId })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ post: data });
    }
    const post = { id: crypto.randomUUID(), target_type: targetType, target_id: targetId, user_id: userId, author_name: authorName, content, created_at: new Date().toISOString() };
    const key = `${targetType}:${targetId}`;
    const list = memoryDiscussionsStore.get(key) || [];
    list.push(post);
    memoryDiscussionsStore.set(key, list);
    res.status(201).json({ post });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// E5: LIVE POLLS, Q&A UPVOTES, CO-HOSTS, PIN-TO-STAGE & POST-EVENT FEEDBACK
// ============================================================================

const memoryPollsStore = new Map();
const memoryQaStore = new Map();
const memoryCohostsStore = new Map();

app.post('/api/live/polls', async (req, res) => {
  try {
    const { roomId, question, options = [], createdBy = null } = req.body || {};
    if (!roomId || !question || !Array.isArray(options) || options.length < 2) {
      return res.status(400).json({ error: 'roomId, question, and at least 2 options are required' });
    }
    const formattedOpts = options.map((opt, idx) => ({ index: idx, text: String(opt).trim() })).filter(o => o.text);
    if (supabase) {
      const { data, error } = await supabase
        .from('polls')
        .insert({ room_id: roomId, question: String(question).trim(), options: formattedOpts, is_active: true, created_by: createdBy })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ poll: data });
    }
    const poll = { id: crypto.randomUUID(), room_id: roomId, question, options: formattedOpts, is_active: true, votes: [], created_at: new Date().toISOString() };
    const list = memoryPollsStore.get(roomId) || [];
    list.unshift(poll);
    memoryPollsStore.set(roomId, list);
    res.status(201).json({ poll });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/live/polls/:roomId', async (req, res) => {
  try {
    const { roomId } = req.params;
    if (supabase) {
      const { data: polls } = await supabase.from('polls').select('*').eq('room_id', roomId).order('created_at', { ascending: false });
      const pollIds = (polls || []).map(p => p.id);
      let votes = [];
      if (pollIds.length > 0) {
        const { data: vData } = await supabase.from('poll_votes').select('*').in('poll_id', pollIds);
        votes = vData || [];
      }
      const enriched = (polls || []).map(p => {
        const pVotes = votes.filter(v => v.poll_id === p.id);
        const counts = (p.options || []).map((_, idx) => pVotes.filter(v => v.option_index === idx).length);
        return { ...p, counts, totalVotes: pVotes.length };
      });
      return res.json({ polls: enriched });
    }
    const list = memoryPollsStore.get(roomId) || [];
    res.json({ polls: list.map(p => ({ ...p, counts: (p.options || []).map((_, idx) => (p.votes || []).filter(v => v.option_index === idx).length), totalVotes: (p.votes || []).length })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/live/polls/:pollId/vote', async (req, res) => {
  try {
    const { pollId } = req.params;
    const { voterId, optionIndex } = req.body || {};
    if (!voterId || optionIndex === undefined) return res.status(400).json({ error: 'voterId and optionIndex required' });
    if (supabase) {
      const { error } = await supabase
        .from('poll_votes')
        .upsert({ poll_id: pollId, voter_id: String(voterId), option_index: parseInt(optionIndex, 10) }, { onConflict: 'poll_id, voter_id' });
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ voted: true });
    }
    for (const list of memoryPollsStore.values()) {
      const p = list.find(x => x.id === pollId);
      if (p) {
        p.votes = (p.votes || []).filter(v => v.voter_id !== voterId);
        p.votes.push({ voter_id: voterId, option_index: parseInt(optionIndex, 10) });
      }
    }
    res.json({ voted: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/live/polls/:pollId/close', async (req, res) => {
  try {
    if (supabase) {
      await supabase.from('polls').update({ is_active: false }).eq('id', req.params.pollId);
    }
    res.json({ closed: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Live Q&A with Upvotes
app.post('/api/live/qa', async (req, res) => {
  try {
    const { roomId, authorId, authorName = 'Attendee', questionText } = req.body || {};
    if (!roomId || !questionText) return res.status(400).json({ error: 'roomId and questionText required' });
    if (supabase) {
      const { data, error } = await supabase
        .from('qa_questions')
        .insert({ room_id: roomId, author_id: String(authorId || 'anon'), author_name: authorName, question_text: String(questionText).trim(), upvotes: 1, upvoter_ids: [String(authorId || 'anon')] })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ question: data });
    }
    const q = { id: crypto.randomUUID(), room_id: roomId, author_id: authorId, author_name: authorName, question_text: questionText, upvotes: 1, upvoter_ids: [authorId], is_answered: false, created_at: new Date().toISOString() };
    const list = memoryQaStore.get(roomId) || [];
    list.push(q);
    memoryQaStore.set(roomId, list);
    res.status(201).json({ question: q });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/live/qa/:roomId', async (req, res) => {
  try {
    if (supabase) {
      const { data } = await supabase.from('qa_questions').select('*').eq('room_id', req.params.roomId).order('upvotes', { ascending: false });
      return res.json({ questions: data || [] });
    }
    const list = (memoryQaStore.get(req.params.roomId) || []).slice().sort((a, b) => b.upvotes - a.upvotes);
    res.json({ questions: list });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/live/qa/:qaId/upvote', async (req, res) => {
  try {
    const { voterId } = req.body || {};
    if (!voterId) return res.status(400).json({ error: 'voterId required' });
    if (supabase) {
      const { data: q } = await supabase.from('qa_questions').select('*').eq('id', req.params.qaId).maybeSingle();
      if (!q) return res.status(404).json({ error: 'Question not found' });
      const ids = Array.isArray(q.upvoter_ids) ? q.upvoter_ids : [];
      if (!ids.includes(String(voterId))) {
        ids.push(String(voterId));
        await supabase.from('qa_questions').update({ upvoter_ids: ids, upvotes: ids.length }).eq('id', q.id);
      }
      return res.json({ upvotes: ids.length });
    }
    res.json({ upvotes: 1 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/live/qa/:qaId/answer', async (req, res) => {
  try {
    if (supabase) {
      await supabase.from('qa_questions').update({ is_answered: true }).eq('id', req.params.qaId);
    }
    res.json({ answered: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Co-Host Invite & Join
app.post('/api/events/:eventId/cohosts', async (req, res) => {
  try {
    const { eventId } = req.params;
    const { name = 'Co-Host', email = null } = req.body || {};
    const inviteToken = crypto.randomBytes(16).toString('hex');
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const ev = await findEventById(eventId);
    if (!ev) return res.status(404).json({ error: 'Event not found' });

    if (supabase) {
      await supabase.from('cohosts').insert({ event_id: eventId, invite_token: inviteToken, name, email, status: 'invited' });
    } else {
      memoryCohostsStore.set(inviteToken, { event_id: eventId, invite_token: inviteToken, name, email, status: 'invited' });
    }
    const cohostUrl = `${baseUrl}/room.html?eventId=${encodeURIComponent(eventId)}&room=${encodeURIComponent(ev.livekit_room_name)}&cohostToken=${encodeURIComponent(inviteToken)}`;
    res.status(201).json({ inviteToken, cohostUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/cohosts/join/:token', async (req, res) => {
  try {
    let ch = null;
    if (supabase) {
      const { data } = await supabase.from('cohosts').select('*').eq('invite_token', req.params.token).maybeSingle();
      ch = data;
      if (ch) await supabase.from('cohosts').update({ status: 'joined' }).eq('id', ch.id);
    } else {
      ch = memoryCohostsStore.get(req.params.token) || null;
    }
    if (!ch) return res.status(404).json({ error: 'Invalid co-host invite' });
    const ev = await findEventById(ch.event_id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });

    const identity = `cohost_${ch.id || Date.now()}`;
    const livekitToken = await issueGuestLiveKitToken({
      roomName: ev.livekit_room_name,
      identity,
      displayName: `${ch.name} (Co-Host)`,
      canPublish: true,
      canPublishData: true
    });
    res.json({ cohost: ch, event: sanitizeEventForPublic(ev), identity, livekitToken, livekitUrl, roomName: ev.livekit_room_name });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Post-Event Feedback & One-Click Sell Replay
app.post('/api/events/:eventId/feedback', async (req, res) => {
  try {
    const { eventId } = req.params;
    const { respondentName = 'Attendee', rating = 5, comment = '' } = req.body || {};
    if (supabase) {
      await supabase.from('event_feedback').insert({ event_id: eventId, respondent_name: respondentName, rating: Math.min(5, Math.max(1, parseInt(rating, 10) || 5)), comment });
    }
    res.status(201).json({ submitted: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/events/:eventId/sell-replay', async (req, res) => {
  try {
    const { eventId } = req.params;
    const { title, priceKobo = 200000 } = req.body || {};
    const ev = await findEventById(eventId);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    const replayTitle = title || `${ev.title} (Replay)`;
    const price = Math.max(0, parseInt(priceKobo, 10) || 0);
    if (supabase) {
      const { data, error } = await supabase
        .from('recordings')
        .insert({ title: replayTitle, price_kobo: price, is_published: true })
        .select('*')
        .single();
      if (!error && data) {
        const link = await ensureShareLink('replay', data.id, ev.host_id);
        return res.status(201).json({ recording: data, sharePath: `/s/${link.slug}` });
      }
    }
    res.status(201).json({ recording: { id: crypto.randomUUID(), title: replayTitle, price_kobo: price } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// E6: HOST STOREFRONT, EMBEDS, EMAIL BROADCAST, REMINDERS, AFFILIATES & ANALYTICS
// ============================================================================

const memoryHostProfiles = new Map(); // slug -> profile

app.post('/api/storefront/save', async (req, res) => {
  try {
    const { hostId, slug, displayName, tagline = '', bio = '', logoUrl = null, bannerUrl = null, accentColor = '#0f2b5c' } = req.body || {};
    if (!hostId || !slug) return res.status(400).json({ error: 'hostId and slug are required' });
    const cleanSlug = String(slug).trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!cleanSlug || cleanSlug.length < 2 || RESERVED_SLUGS.has(cleanSlug)) {
      return res.status(400).json({ error: 'That URL slug is reserved or invalid. Please choose another.' });
    }

    const payload = {
      host_id: hostId,
      slug: cleanSlug,
      display_name: displayName || cleanSlug,
      tagline,
      bio,
      logo_url: logoUrl,
      banner_url: bannerUrl,
      accent_color: accentColor,
      updated_at: new Date().toISOString()
    };

    if (supabase) {
      const { data, error } = await supabase.from('host_profiles').upsert(payload, { onConflict: 'host_id' }).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ profile: data, storefrontUrl: `${req.protocol}://${req.get('host')}/${cleanSlug}` });
    }

    memoryHostProfiles.set(cleanSlug, payload);
    res.json({ profile: payload, storefrontUrl: `${req.protocol}://${req.get('host')}/${cleanSlug}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/storefront/:slug', async (req, res) => {
  try {
    const cleanSlug = String(req.params.slug || '').toLowerCase();
    let profile = null;
    let events = [];
    let courses = [];

    if (supabase) {
      const { data } = await supabase.from('host_profiles').select('*').eq('slug', cleanSlug).maybeSingle();
      profile = data;
      if (profile) {
        const [evRes, crRes] = await Promise.all([
          supabase.from('events').select('*').eq('host_id', profile.host_id).neq('status', 'cancelled').order('starts_at', { ascending: true }),
          supabase.from('courses').select('id, title, description, price_kobo, banner_url').eq('host_id', profile.host_id)
        ]);
        events = await Promise.all((evRes.data || []).map(async (e) => {
          const link = await ensureShareLink('event', e.id, profile.host_id);
          return sanitizeEventForPublic(e, link.slug);
        }));
        courses = crRes.data || [];
      }
    } else {
      profile = memoryHostProfiles.get(cleanSlug) || null;
    }

    if (!profile) return res.status(404).json({ error: 'Storefront not found' });
    res.json({ profile, events, courses });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Email Subscribers & Opt-Out
app.post('/api/subscribers/join', async (req, res) => {
  try {
    const { hostId, name = '', email, consent = true } = req.body || {};
    if (!hostId || !email || !consent) return res.status(400).json({ error: 'Host ID, email, and consent are required' });
    const optOutToken = crypto.randomBytes(16).toString('hex');
    if (supabase) {
      const { error } = await supabase.from('email_subscribers').upsert({
        host_id: hostId,
        email: String(email).trim().toLowerCase(),
        name: String(name).trim(),
        consent: true,
        opt_out_token: optOutToken,
        unsubscribed_at: null
      }, { onConflict: 'host_id, email' });
      if (error) return res.status(500).json({ error: error.message });
    }
    res.status(201).json({ subscribed: true, message: 'Subscribed successfully!' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/subscribers/opt-out/:token', async (req, res) => {
  try {
    if (supabase) {
      await supabase.from('email_subscribers').update({ unsubscribed_at: new Date().toISOString() }).eq('opt_out_token', req.params.token);
    }
    res.send('<html><body style="font-family:Nunito,sans-serif;text-align:center;padding:3rem;"><h2>You have been unsubscribed.</h2><p>You will no longer receive broadcast emails from this creator.</p></body></html>');
  } catch (err) {
    res.status(500).send('Could not process opt-out.');
  }
});

app.post('/api/broadcasts/send', async (req, res) => {
  try {
    const { hostId, subject, bodyText } = req.body || {};
    if (!hostId || !subject || !bodyText) return res.status(400).json({ error: 'hostId, subject, and message are required' });

    let recipients = [];
    if (supabase) {
      const { data } = await supabase
        .from('email_subscribers')
        .select('email, name, opt_out_token')
        .eq('host_id', hostId)
        .is('unsubscribed_at', null);
      recipients = data || [];
    }

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    let sentCount = 0;
    for (const r of recipients) {
      const optOutUrl = `${baseUrl}/api/subscribers/opt-out/${r.opt_out_token}`;
      await sendEmail({
        to: r.email,
        subject,
        templateName: 'host_broadcast',
        referenceId: `${hostId}_${Date.now()}_${r.email}`,
        html: `<div style="font-family:Nunito,sans-serif;max-width:560px;margin:0 auto;"><p>${escapeHtmlAttr(bodyText).replace(/\n/g, '<br>')}</p><hr><p style="font-size:12px;color:#64748b;"><a href="${optOutUrl}">Unsubscribe</a></p></div>`
      }).catch(() => {});
      sentCount++;
    }

    if (supabase) {
      await supabase.from('email_broadcasts').insert({ host_id: hostId, subject, body_html: bodyText, sent_count: sentCount });
    }
    res.json({ sentCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Idempotent 24h & 1h Event Reminders
async function runScheduledEventReminders() {
  if (!supabase) return { processed: 0 };
  let sent = 0;
  try {
    const now = Date.now();
    const in25h = new Date(now + 25 * 3600000).toISOString();
    const { data: events } = await supabase.from('events').select('*').gte('starts_at', new Date(now).toISOString()).lte('starts_at', in25h);
    for (const ev of (events || [])) {
      const diffHours = (new Date(ev.starts_at).getTime() - now) / 3600000;
      const reminderType = diffHours <= 1.5 ? '1h' : (diffHours <= 24.5 ? '24h' : null);
      if (!reminderType) continue;
      const { data: tickets } = await supabase.from('tickets').select('buyer_email, buyer_name').eq('event_id', ev.id).eq('status', 'valid');
      for (const t of (tickets || [])) {
        if (!t.buyer_email) continue;
        const { data: already } = await supabase
          .from('email_reminders')
          .select('id')
          .eq('event_id', ev.id)
          .eq('recipient_email', t.buyer_email)
          .eq('reminder_type', reminderType)
          .maybeSingle();
        if (already) continue;
        await sendEmail({
          to: t.buyer_email,
          subject: `Reminder (${reminderType}): ${ev.title}`,
          templateName: `reminder_${reminderType}`,
          referenceId: `${ev.id}_${t.buyer_email}`,
          html: `<p>Hi ${escapeHtmlAttr(t.buyer_name || 'Attendee')},</p><p><strong>${escapeHtmlAttr(ev.title)}</strong> starts in about ${reminderType}.</p>`
        }).catch(() => {});
        await supabase.from('email_reminders').insert({ event_id: ev.id, recipient_email: t.buyer_email, reminder_type: reminderType }).catch(() => {});
        sent++;
      }
    }
  } catch (_) {}
  return { sent };
}

app.post('/api/reminders/run', async (req, res) => {
  const result = await runScheduledEventReminders();
  res.json(result);
});
setInterval(() => { runScheduledEventReminders().catch(() => {}); }, 15 * 60 * 1000);

// Affiliates / Referrals
app.post('/api/referrals/create', async (req, res) => {
  try {
    const { hostId, referrerName, referrerEmail = null, commissionPercent = 10 } = req.body || {};
    if (!hostId || !referrerName) return res.status(400).json({ error: 'hostId and referrerName required' });
    const code = `REF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    if (supabase) {
      const { data, error } = await supabase
        .from('referrals')
        .insert({ host_id: hostId, referrer_code: code, referrer_name: referrerName, referrer_email: referrerEmail, commission_percent: Number(commissionPercent) || 10 })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ referral: data });
    }
    res.status(201).json({ referral: { referrer_code: code, referrer_name: referrerName, commission_percent: commissionPercent } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/referrals/host/:hostId', async (req, res) => {
  try {
    if (!supabase) return res.json({ referrals: [] });
    const { data } = await supabase.from('referrals').select('*').eq('host_id', req.params.hostId).order('created_at', { ascending: false });
    res.json({ referrals: data || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Analytics
app.post('/api/analytics/track', async (req, res) => {
  try {
    const { hostId, eventType, itemType = null, itemId = null, amountKobo = 0 } = req.body || {};
    if (supabase && hostId && eventType) {
      await supabase.from('analytics_events').insert({ host_id: hostId, event_type: eventType, item_type: itemType, item_id: itemId, amount_kobo: amountKobo });
    }
    res.json({ tracked: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/analytics/host/:hostId', async (req, res) => {
  try {
    const { hostId } = req.params;
    if (!supabase) return res.json({ views: 0, ticketSales: 0, conversionRate: 0, replayViews: 0, totalRevenueKobo: 0 });
    const [anRes, payRes] = await Promise.all([
      supabase.from('analytics_events').select('*').eq('host_id', hostId),
      supabase.from('payouts').select('gross_amount_kobo').eq('host_id', hostId)
    ]);
    const evs = anRes.data || [];
    const views = evs.filter(e => e.event_type === 'page_view').length;
    const purchases = evs.filter(e => e.event_type === 'purchase').length;
    const replayViews = evs.filter(e => e.event_type === 'replay_view').length;
    const totalRevenueKobo = (payRes.data || []).reduce((acc, p) => acc + (p.gross_amount_kobo || 0), 0);
    res.json({
      views,
      ticketSales: purchases,
      conversionRate: views > 0 ? Number(((purchases / views) * 100).toFixed(1)) : 0,
      replayViews,
      totalRevenueKobo
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// ADMIN PANEL ROUTER & TRUST MODERATION
// ============================================================================
const recentAdminErrors = [];
app.use('/api/admin', createAdminRouter({ supabase, sendEmail, recentErrorsRef: recentAdminErrors }));

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

async function isAdminRequest(req) {
  const adminSecret = process.env.ADMIN_SECRET || '';
  const key = req.headers['x-admin-key'] || '';
  if (adminSecret && key && key === adminSecret) return { ok: true, adminId: 'secret_admin' };
  const userId = req.headers['x-user-id'] || '';
  if (supabase && userId) {
    const { data } = await supabase.from('profiles').select('role').eq('id', userId).maybeSingle();
    if (data?.role === 'admin') return { ok: true, adminId: userId };
  }
  return { ok: false };
}

app.post('/api/reports', sensitiveLimiter, async (req, res) => {
  try {
    const { targetType, targetId, reason, reporterEmail = null } = req.body || {};
    if (!targetType || !targetId || !reason) return res.status(400).json({ error: 'targetType, targetId, and reason required' });
    if (supabase) {
      await supabase.from('reports').insert({
        target_type: targetType,
        target_id: String(targetId),
        reason: String(reason).trim().slice(0, 500),
        reporter_email: reporterEmail,
        status: 'open'
      });
    }
    res.status(201).json({ reported: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/overview', async (req, res) => {
  try {
    const auth = await isAdminRequest(req);
    if (!auth.ok) return res.status(403).json({ error: 'Admin access denied. Provide valid ADMIN_SECRET or sign in as admin.' });
    if (!supabase) return res.json({ users: [], events: [], payments: [], reports: [], shareLinks: [] });

    const [uRes, eRes, pRes, rRes, lRes] = await Promise.all([
      supabase.from('profiles').select('id, full_name, email, role, is_suspended, created_at').order('created_at', { ascending: false }).limit(50),
      supabase.from('events').select('id, title, event_type, status, starts_at').order('created_at', { ascending: false }).limit(50),
      supabase.from('payments').select('id, reference, customer_email, amount_kobo, status, created_at').order('created_at', { ascending: false }).limit(50),
      supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.from('share_links').select('*').order('created_at', { ascending: false }).limit(50)
    ]);

    res.json({
      users: uRes.data || [],
      events: eRes.data || [],
      payments: pRes.data || [],
      reports: rRes.data || [],
      shareLinks: lRes.data || []
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/links/:slug/disable', async (req, res) => {
  try {
    const auth = await isAdminRequest(req);
    if (!auth.ok) return res.status(403).json({ error: 'Admin access denied' });
    if (supabase) {
      await supabase.from('share_links').update({ active: false }).eq('slug', req.params.slug);
      await supabase.from('admin_audit_logs').insert({ admin_id: auth.adminId, action: 'disable_link', target_type: 'share_link', target_id: req.params.slug });
    }
    res.json({ disabled: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/hosts/:hostId/suspend', async (req, res) => {
  try {
    const auth = await isAdminRequest(req);
    if (!auth.ok) return res.status(403).json({ error: 'Admin access denied' });
    const suspended = req.body?.suspended !== false;
    if (supabase) {
      await supabase.from('profiles').update({ is_suspended: suspended }).eq('id', req.params.hostId);
      await supabase.from('admin_audit_logs').insert({ admin_id: auth.adminId, action: suspended ? 'suspend_host' : 'unsuspend_host', target_type: 'profile', target_id: req.params.hostId });
    }
    res.json({ suspended });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/reports/:reportId/resolve', async (req, res) => {
  try {
    const auth = await isAdminRequest(req);
    if (!auth.ok) return res.status(403).json({ error: 'Admin access denied' });
    if (supabase) {
      await supabase.from('reports').update({ status: 'resolved' }).eq('id', req.params.reportId);
      await supabase.from('admin_audit_logs').insert({ admin_id: auth.adminId, action: 'resolve_report', target_type: 'report', target_id: req.params.reportId });
    }
    res.json({ resolved: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Host Storefront Public Route (checks RESERVED_SLUGS before SPA fallback)
app.get('/:hostSlug', async (req, res, next) => {
  const slug = String(req.params.hostSlug || '').toLowerCase();
  if (!slug || slug.includes('.') || RESERVED_SLUGS.has(slug)) {
    return next();
  }
  try {
    let profile = null;
    if (supabase) {
      const { data } = await supabase.from('host_profiles').select('*').eq('slug', slug).maybeSingle();
      profile = data;
    } else {
      profile = memoryHostProfiles.get(slug) || null;
    }
    if (!profile) return next();
    res.sendFile(path.join(__dirname, 'public', 'storefront.html'));
  } catch {
    next();
  }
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
