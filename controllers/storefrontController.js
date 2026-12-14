import crypto from 'crypto';
import { supabase } from '../config/supabase.js';
import { RESERVED_SLUGS } from '../utils/constants.js';
import { publicFile } from '../utils/paths.js';
import { escapeHtmlAttr } from '../utils/validators.js';
import { memoryHostProfiles } from '../models/memoryStore.js';
import { ensureShareLink, sanitizeEventForPublic } from '../services/shareLinkService.js';
import { sendEmail } from '../services/emailService.js';
import { runScheduledEventReminders } from '../services/reminderService.js';

export async function saveStorefront(req, res) {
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
}

export async function getStorefront(req, res) {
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
}

export async function joinSubscribers(req, res) {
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
}

export async function optOutSubscriber(req, res) {
  try {
    if (supabase) {
      await supabase.from('email_subscribers').update({ unsubscribed_at: new Date().toISOString() }).eq('opt_out_token', req.params.token);
    }
    res.send('<html><body style="font-family:Nunito,sans-serif;text-align:center;padding:3rem;"><h2>You have been unsubscribed.</h2><p>You will no longer receive broadcast emails from this creator.</p></body></html>');
  } catch (err) {
    res.status(500).send('Could not process opt-out.');
  }
}

export async function sendBroadcast(req, res) {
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
}

export async function runReminders(req, res) {
  const result = await runScheduledEventReminders();
  res.json(result);
}

export async function createReferral(req, res) {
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
}

export async function getHostReferrals(req, res) {
  try {
    if (!supabase) return res.json({ referrals: [] });
    const { data } = await supabase.from('referrals').select('*').eq('host_id', req.params.hostId).order('created_at', { ascending: false });
    res.json({ referrals: data || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function trackAnalytics(req, res) {
  try {
    const { hostId, eventType, itemType = null, itemId = null, amountKobo = 0 } = req.body || {};
    if (supabase && hostId && eventType) {
      await supabase.from('analytics_events').insert({ host_id: hostId, event_type: eventType, item_type: itemType, item_id: itemId, amount_kobo: amountKobo });
    }
    res.json({ tracked: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function getHostAnalytics(req, res) {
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
}

export async function serveStorefrontBySlug(req, res, next) {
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
    res.sendFile(publicFile('storefront.html'));
  } catch {
    next();
  }
}

export function serveSpaFallback(req, res, next) {
  if (req.path.startsWith('/api')) {
    return next();
  }
  res.sendFile(publicFile('index.html'));
}
