import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { AccessToken, EgressClient, EncodedFileOutput, WebhookReceiver } from 'livekit-server-sdk';
import Mux from '@mux/mux-node';
import { createClient } from '@supabase/supabase-js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3030;

app.use(cors());

// Retain rawBody for cryptographic webhook signature verification
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));

// Serve static frontend files from /public
app.use(express.static(path.join(__dirname, 'public')));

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

if (livekitApiKey && livekitApiSecret) {
  livekitWebhookReceiver = new WebhookReceiver(livekitApiKey, livekitApiSecret);
  if (livekitUrl && !livekitUrl.includes('demo')) {
    livekitEgressClient = new EgressClient(livekitUrl, livekitApiKey, livekitApiSecret);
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
        await supabase
          .from('recordings')
          .update({
            status: 'ready',
            mux_playback_id: playbackId,
            duration_seconds: durationSeconds
          })
          .eq('mux_asset_id', asset.id);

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

    if (!['course', 'session', 'recording', 'course_video'].includes(itemType)) {
      return res.status(400).json({ error: 'Invalid itemType. Must be course, session, recording, or course_video' });
    }

    let itemTitle = 'Course Item';
    let amountKobo = 0;
    let parentCourseId = null;

    if (supabase) {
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
 * 5. Host Revenue Summary Endpoint
 * GET /api/host/revenue/:hostId
 */
app.get('/api/host/revenue/:hostId', async (req, res) => {
  try {
    const { hostId } = req.params;

    if (!supabase) {
      return res.json({ totalRevenueKobo: 0, totalSalesCount: 0, recentTransactions: [], breakdownByItem: [] });
    }

    // Fetch all courses owned by host to locate related payments
    const { data: courses } = await supabase
      .from('courses')
      .select('id, title')
      .eq('host_id', hostId);

    const courseIds = (courses || []).map(c => c.id);

    if (courseIds.length === 0) {
      return res.json({ totalRevenueKobo: 0, totalSalesCount: 0, recentTransactions: [], breakdownByItem: [] });
    }

    // Query payments associated with host's courses
    const { data: payments, error } = await supabase
      .from('payments')
      .select('*, profiles:user_id(full_name, email)')
      .in('course_id', courseIds)
      .order('created_at', { ascending: false });

    if (error) throw error;

    let totalRevenueKobo = 0;
    let totalSalesCount = 0;
    const breakdownMap = {};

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
      }
    });

    res.json({
      totalRevenueKobo,
      totalRevenueNGN: (totalRevenueKobo / 100).toFixed(2),
      totalSalesCount,
      recentTransactions: payments || [],
      breakdownByItem: Object.values(breakdownMap)
    });
  } catch (err) {
    console.error('Error fetching host revenue:', err);
    res.status(500).json({ error: err.message });
  }
});

// Fallback route for SPA
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) {
    return next();
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Rimostage server running at http://localhost:${PORT}`);
});
