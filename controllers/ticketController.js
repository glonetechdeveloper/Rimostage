import crypto from 'crypto';
import { livekitUrl, paystackSecretKey } from '../config/env.js';
import { supabase } from '../config/supabase.js';
import { signTicketQr, verifyTicketQr } from '../utils/crypto.js';
import {
  inMemoryTickets,
  memoryEventsStore,
  memoryTiersStore,
  memoryTicketsE2Store,
  memoryWaitlistStore
} from '../models/memoryStore.js';
import { findEventById, sanitizeEventForPublic } from '../services/shareLinkService.js';
import { issueGuestLiveKitToken } from '../services/livekitService.js';
import { sendEmailWithRetry, buildTicketEmailHtml } from '../services/emailService.js';
import { notifyWaitlistForEvent, issueEventTicketsFromPayment } from '../services/ticketService.js';

export async function purchaseFreeTicket(req, res) {
  try {
    const {
      userId,
      buyerName,
      buyerEmail,
      itemType,
      itemId,
      itemTitle,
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

    if (totalKobo > 0) {
      return res.status(400).json({
        error: 'Paid tickets must be purchased directly through Paystack checkout (/api/tickets/checkout).'
      });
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
      newBalanceKobo: newStudentBal,   // potential bug I'll come back to this
      reference: ref
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Ticket purchase failed' });
  }
}

export async function getMyTickets(req, res) {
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
}

export async function createEventTier(req, res) {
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
}

export async function getEventTiers(req, res) {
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
}

export async function checkoutTickets(req, res) {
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

    res.json({
      pendingWebhook: true,
      reference,
      amount_kobo: totalKobo,
      ticketUrl: callbackUrl
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function getTicketsByReference(req, res) {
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
}

export async function findTicketsByEmail(req, res) {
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
}

export async function getTicketByCode(req, res) {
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
}

export async function joinWithTicket(req, res) {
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
}

export async function createScanner(req, res) {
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
}

export async function verifyScanner(req, res) {
  try {
    if (!supabase) return res.json({ valid: true, staffName: 'Door Staff' });
    const { data } = await supabase.from('scanner_links').select('*').eq('token', req.params.token).eq('active', true).maybeSingle();
    if (!data) return res.status(403).json({ valid: false, error: 'Scanner link is invalid or disabled.' });
    res.json({ valid: true, eventId: data.event_id, staffName: data.staff_name });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function checkinTicket(req, res) {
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
}

export async function getEventAttendees(req, res) {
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
}

export async function resendTicket(req, res) {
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
}

export async function transferTicket(req, res) {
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
}

export async function refundTicket(req, res) {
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
}

export async function joinWaitlist(req, res) {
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
}
