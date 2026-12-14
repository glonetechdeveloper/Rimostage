import crypto from 'crypto';
import { paystackSecretKey, muxTokenId } from '../config/env.js';
import { supabase } from '../config/supabase.js';
import { verifyLivekitWebhook } from '../services/livekitService.js';
import { verifyMuxWebhook, createMuxAssetFromUrl } from '../services/muxService.js';
import { sendEmail, generateReceiptEmailHtml, generateReplayReadyEmailHtml } from '../services/emailService.js';
import { issueEventTicketsFromPayment } from '../services/ticketService.js';

export async function handleLivekitWebhook(req, res) {
  try {
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
    const authHeader = req.headers['authorization'];

    let event = null;
    try {
      event = await verifyLivekitWebhook(rawBody, authHeader, req.body);
    } catch (sigErr) {
      console.warn('LiveKit webhook signature check failed:', sigErr.message);
      return res.status(401).json({ error: 'Invalid LiveKit signature' });
    }

    console.log(`LiveKit Webhook received: ${event?.event}`);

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
          const assetRes = await createMuxAssetFromUrl(fileUrl);
          muxAssetId = assetRes.muxAssetId;
          muxPlaybackId = assetRes.muxPlaybackId;
        } catch (muxErr) {
          console.error('Error creating Mux asset from Egress URL:', muxErr);
        }
      } else {
        const mockRes = await createMuxAssetFromUrl(null);
        muxAssetId = mockRes.muxAssetId;
        muxPlaybackId = mockRes.muxPlaybackId;
      }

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
}

export async function handleMuxWebhook(req, res) {
  try {
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
    let event = null;

    try {
      event = verifyMuxWebhook(rawBody, req.headers, req.body);
    } catch (sigErr) {
      console.warn('Mux webhook signature check failed:', sigErr.message);
      return res.status(401).json({ error: 'Invalid Mux signature' });
    }

    console.log(`Mux Webhook received: ${event?.type}`);

    if (event?.type === 'video.asset.ready') {
      const asset = event.data;
      const signedPlayback = asset.playback_ids?.find(p => p.policy === 'signed');
      const playbackId = signedPlayback ? signedPlayback.id : asset.playback_ids?.[0]?.id;
      const durationSeconds = Math.round(asset.duration || 0);

      console.log(`Mux Asset Ready: ${asset.id}, Playback ID: ${playbackId}`);

      if (supabase) {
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
}

export async function handlePaystackWebhook(req, res) {
  try {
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

    if (eventType === 'charge.success') {
      const reference = data.reference;
      console.log(`Paystack Webhook: charge.success for ref ${reference}`);

      if (supabase) {
        const { data: existingPayment } = await supabase
          .from('payments')
          .select('*')
          .eq('reference', reference)
          .single();

        if (existingPayment && existingPayment.status === 'success') {
          console.log(`Payment ref ${reference} already processed. Skipping duplicate grant.`);
          return res.status(200).send('Already processed');
        }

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
          await supabase.from('access_grants').upsert({
            user_id: paymentRecord.user_id,
            item_type: paymentRecord.item_type,
            item_id: paymentRecord.item_id,
            source: 'purchase',
            payment_id: paymentRecord.id,
            is_revoked: false
          }, { onConflict: 'user_id, item_type, item_id' });

          if (paymentRecord.item_type === 'course') {
            await supabase.from('enrollments').upsert({
              student_id: paymentRecord.user_id,
              course_id: paymentRecord.item_id
            }, { onConflict: 'student_id, course_id' });
          }

          if (paymentRecord.item_type === 'event_ticket' || paymentRecord.metadata?.kind === 'event_ticket') {
            await issueEventTicketsFromPayment({
              reference,
              metadata: paymentRecord.metadata || data.metadata || {},
              totalAmountKobo: paymentRecord.amount_kobo || data.amount || 0,
              baseUrl: `${req.protocol}://${req.get('host')}`
            }).catch(e => console.error('Webhook ticket issuance error:', e.message));
          }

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
    } else if (eventType === 'charge.failed') {
      const reference = data.reference;
      console.log(`Paystack Webhook: charge.failed for ref ${reference}`);
      if (supabase && reference) {
        await supabase
          .from('payments')
          .update({
            status: 'failed',
            channel: data.channel || null
          })
          .eq('reference', reference);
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
}
