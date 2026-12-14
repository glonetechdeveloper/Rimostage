import crypto from 'crypto';
import { PORT } from '../config/env.js';
import { supabase } from '../config/supabase.js';
import { signTicketQr } from '../utils/crypto.js';
import { escapeHtmlAttr } from '../utils/validators.js';
import {
  memoryTiersStore,
  memoryTicketsE2Store,
  memoryWaitlistStore
} from '../models/memoryStore.js';
import { sendEmail, sendEmailWithRetry, buildTicketEmailHtml } from './emailService.js';
import { ensureShareLink, findEventById } from './shareLinkService.js';

export async function notifyWaitlistForEvent(eventId, tierId = null, baseUrl = `http://localhost:${PORT}`) {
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

export async function issueEventTicketsFromPayment({ reference, metadata, totalAmountKobo, baseUrl }) {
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

  if (supabase) {
    await supabase.from('ticket_reservations').update({ status: 'completed' }).eq('reference', reference);
    await supabase.from('ticket_tiers').update({ quantity_sold: (tier.quantity_sold || 0) + qty }).eq('id', tierId);
  } else {
    tier.quantity_sold = (tier.quantity_sold || 0) + qty;
  }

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
