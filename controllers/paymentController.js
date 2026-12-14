import crypto from 'crypto';
import { PORT, paystackSecretKey } from '../config/env.js';
import { supabase } from '../config/supabase.js';
import { NIGERIAN_BANKS, SUPPORTED_CURRENCIES } from '../utils/constants.js';
import {
  inMemoryCohorts,
  inMemoryCohortMembers,
  hostPayoutSettings,
  memoryCouponsStore,
  memoryBundlesStore,
  memorySubscriptionsStore,
  memoryPayoutsLedger
} from '../models/memoryStore.js';
import { issueEventTicketsFromPayment } from '../services/ticketService.js';
import {
  getPlatformFeeConfig,
  computeFeeBreakdown,
  resolveHostPayoutMeta,
  evaluateCoupon,
  resolveCheckoutItem
} from '../services/checkoutService.js';

export function walletRemovedHandler(req, res) {
  res.status(410).json({
    error: 'The internal wallet feature has been removed. All payments are processed directly via Paystack to the host bank account.'
  });
}

export async function getBillingHistory(req, res) {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'User ID is required' });

    const allItems = [];
    const seenRefs = new Set();

    if (supabase) {
      try {
        const { data: payments } = await supabase
          .from('payments')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(300);

        (payments || []).forEach((p, idx) => {
          const isHost = p.metadata?.hostId === userId || p.metadata?.itemHostId === userId;
          const isBuyer = p.user_id === userId;
          if (!isBuyer && !isHost) return;
          const ref = p.reference || p.paystack_reference || `RIMO-PAY-${String(p.id || idx).slice(0, 8).toUpperCase()}`;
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

    allItems.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    res.json({ success: true, transactions: allItems });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to load billing history' });
  }
}

export async function initializePayment(req, res) {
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

    if (amountKobo <= 0) {
      if (supabase) {
        await supabase.from('access_grants').upsert({
          user_id: userId,
          item_type: itemType,
          item_id: itemId,
          source: 'free_enrollment',
          is_revoked: false
        }, { onConflict: 'user_id, item_type, item_id' });

        if (parentCourseId) {
          await supabase.from('enrollments').upsert({
            student_id: userId,
            course_id: parentCourseId
          }, { onConflict: 'student_id, course_id' });
        }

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

    const reference = `rimo_${itemType.substring(0, 3)}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const callbackUrl = redirectUrl || `http://localhost:${PORT}/checkout-callback.html`;

    let paymentId = null;
    if (supabase) {
      const { data: insertedPay } = await supabase.from('payments').insert({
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
        metadata: { itemTitle, itemType, itemId, userId, hostId: itemHostId }
      }).select('id').maybeSingle();
      paymentId = insertedPay?.id || null;
    }

    let hostSubaccountCode = null;
    const platformCutKobo = Math.round(amountKobo * 0.10);
    const hostShareKobo = amountKobo - platformCutKobo;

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

      if (hostSubaccountCode) {
        payload.subaccount = hostSubaccountCode;
        payload.transaction_charge = platformCutKobo;
        payload.bearer = 'account';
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
        if (supabase) {
          await supabase.from('payments').update({ status: 'failed' }).eq('reference', reference);
        }
        throw new Error(paystackData.message || 'Paystack initialization failed');
      }

      return res.json({
        authorization_url: paystackData.data.authorization_url,
        access_code: paystackData.data.access_code,
        paymentId,
        reference,
        split_details: hostSubaccountCode ? { platform_cut_kobo: platformCutKobo, host_share_kobo: hostShareKobo } : null
      });
    } else {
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
}

export async function verifyPayment(req, res) {
  try {
    const { reference } = req.params;
    const isMock = req.query.mock === 'true';

    let verified = false;
    let paystackData = null;

    if (isMock || paystackSecretKey.includes('demo') || paystackSecretKey.includes('placeholder')) {
      verified = true;
      paystackData = { status: 'success', channel: 'mock_card' };
    } else {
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

    let paymentRecord = null;
    if (supabase) {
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
}

export async function trackPayment(req, res) {
  try {
    const ref = String(req.params.reference || '').trim();
    if (!ref) return res.status(400).json({ error: 'Payment reference is required' });
    if (!supabase) return res.status(404).json({ error: 'Database unavailable' });

    const { data: payment, error } = await supabase
      .from('payments')
      .select('id, reference, status, amount_kobo, currency, item_type, item_id, customer_email, channel, paid_at, refunded_at, created_at, metadata')
      .or(`reference.eq.${ref},id.eq.${ref}`)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!payment) return res.status(404).json({ error: 'Payment not found' });

    res.json({
      payment: {
        ...payment,
        paymentId: payment.id,
        reference: payment.reference,
        succeeded: payment.status === 'success',
        failed: payment.status === 'failed'
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error tracking payment' });
  }
}

export async function refundPayment(req, res) {
  try {
    const { paymentId, reason } = req.body;

    if (!paymentId) {
      return res.status(400).json({ error: 'paymentId is required' });
    }

    if (!supabase) {
      return res.status(500).json({ error: 'Supabase admin client not initialized' });
    }

    const { data: payment, error: pErr } = await supabase
      .from('payments')
      .select('*')
      .eq('id', paymentId)
      .single();

    if (pErr || !payment) {
      return res.status(404).json({ error: 'Payment record not found' });
    }

    await supabase
      .from('payments')
      .update({
        status: 'refunded',
        refund_reason: reason || 'Host initiated refund',
        refunded_at: new Date().toISOString()
      })
      .eq('id', paymentId);

    await supabase
      .from('access_grants')
      .update({ is_revoked: true })
      .eq('payment_id', paymentId);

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
}

export async function getBanks(req, res) {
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
}

export async function resolveAccount(req, res) {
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
}

export async function setupSubaccount(req, res) {
  try {
    const { hostId, businessName, bankCode, bankName, accountNumber, accountName } = req.body;
    if (!hostId || !bankCode || !accountNumber) {
      return res.status(400).json({ error: 'hostId, bankCode, and accountNumber are required' });
    }

    let subaccountCode = `ACCT_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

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
          percentage_charge: 10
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
}

export async function getPayoutSettings(req, res) {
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
}

export async function getPaymentsConfig(req, res) {
  const feeConfig = await getPlatformFeeConfig();
  res.json({
    currencies: SUPPORTED_CURRENCIES,
    platformFee: feeConfig
  });
}

export async function createCoupon(req, res) {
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
}

export async function getHostCoupons(req, res) {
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
}

export async function validateCoupon(req, res) {
  try {
    const { code, baseKobo = 0, itemType = null, itemId = null } = req.body || {};
    const result = await evaluateCoupon(code, Math.max(0, parseInt(baseKobo, 10) || 0), itemType, itemId);
    if (!result.valid) return res.status(400).json(result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function createBundle(req, res) {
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
}

export async function getHostBundles(req, res) {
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
}

export async function getBundleById(req, res) {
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
}

export async function previewCheckout(req, res) {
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
}

export async function initializeCheckout(req, res) {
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

    if (itemType === 'event_ticket') {
      const tickets = await issueEventTicketsFromPayment({ reference, metadata, totalAmountKobo: breakdown.buyerTotalKobo, baseUrl });
      return res.json({ testMode: true, reference, breakdown, ticketUrl: `${baseUrl}/ticket.html?code=${encodeURIComponent(tickets[0].ticket_code)}` });
    }
    res.json({ testMode: true, reference, breakdown, redirectUrl: `${baseUrl}/receipt.html?ref=${encodeURIComponent(reference)}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function createSubscription(req, res) {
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
}

export async function getMySubscriptions(req, res) {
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
}

export async function cancelSubscription(req, res) {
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
}

export async function updateFeeBearer(req, res) {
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
}

export async function getPayoutHistory(req, res) {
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
}
