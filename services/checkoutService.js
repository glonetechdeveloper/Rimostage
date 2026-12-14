import { supabase } from '../config/supabase.js';
import {
  hostPayoutSettings,
  memoryCouponsStore,
  memoryBundlesStore,
  memoryTiersStore,
  inMemoryCohorts
} from '../models/memoryStore.js';
import { findEventById } from './shareLinkService.js';

export async function getPlatformFeeConfig() {
  const defaults = { platform_fee_percent: 10, platform_fee_fixed_kobo: 0, default_currency: 'NGN' };
  if (!supabase) return defaults;
  try {
    const { data } = await supabase.from('platform_settings').select('*').eq('key', 'default').maybeSingle();
    if (data) return data;
  } catch (_) {}
  return defaults;
}

export function estimatePaystackFeeKobo(amountKobo, currency = 'NGN') {
  if (!amountKobo || amountKobo <= 0) return 0;
  if (currency === 'NGN') {
    const flat = amountKobo >= 250000 ? 10000 : 0; // ₦100 waived under ₦2,500
    return Math.min(200000, Math.round(amountKobo * 0.015) + flat);
  }
  return Math.round(amountKobo * 0.029);
}

export function computeFeeBreakdown({ baseKobo, feeBearer = 'host', platformFeePercent = 10, platformFeeFixedKobo = 0, currency = 'NGN' }) {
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

export async function resolveHostPayoutMeta(hostId) {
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

export async function evaluateCoupon(code, baseKobo, itemType = null, itemId = null) {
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

export async function resolveCheckoutItem({ itemType, itemId, tierId = null, quantity = 1, customAmountKobo = null }) {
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
