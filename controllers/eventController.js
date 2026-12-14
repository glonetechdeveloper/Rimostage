import fs from 'fs';
import crypto from 'crypto';
import { livekitUrl } from '../config/env.js';
import { supabase } from '../config/supabase.js';
import { publicFile } from '../utils/paths.js';
import { generateShortSlug, hashPasscode } from '../utils/crypto.js';
import { escapeHtmlAttr } from '../utils/validators.js';
import {
  memoryEventsStore,
  memoryShareLinksStore,
  memoryGuestsStore
} from '../models/memoryStore.js';
import {
  ensureShareLink,
  findShareLinkBySlug,
  findEventById,
  sanitizeEventForPublic
} from '../services/shareLinkService.js';
import {
  issueGuestLiveKitToken,
  updateParticipantPermissions
} from '../services/livekitService.js';

export async function generateLink(req, res) {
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
}

export async function resolveLink(req, res) {
  try {
    const link = await findShareLinkBySlug(req.params.slug);
    if (!link || !link.active) {
      return res.status(404).json({ error: 'Share link not found or disabled' });
    }
    res.json({ link });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function regenerateLink(req, res) {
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
}

export async function toggleLink(req, res) {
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
}

export async function getMyLinks(req, res) {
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
}

export async function createEvent(req, res) {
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
}

export async function createInstantEvent(req, res) {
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
}

export async function getEventBySlug(req, res) {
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
}

export async function getHostEvents(req, res) {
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
}

export async function updateEventControls(req, res) {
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
}

export async function getEventGuests(req, res) {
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
}

export async function getEventIcs(req, res) {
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
}

export async function joinAsGuest(req, res) {
  try {
    const { slug, eventId, displayName, email = null, passcode = '', website = '' } = req.body || {};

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
}

export async function getGuestStatus(req, res) {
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
}

export async function admitGuest(req, res) {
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
}

export async function promoteGuest(req, res) {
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
    if (ev?.livekit_room_name) {
      try {
        await updateParticipantPermissions(ev.livekit_room_name, `guest_${updatedGuest.id}`, {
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
}

export async function renderEventOgPage(req, res) {
  try {
    const { slug } = req.params;
    const link = await findShareLinkBySlug(slug);
    const eventHtmlPath = publicFile('event.html');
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
    res.sendFile(publicFile('event.html'));
  }
}

export async function redirectShortLink(req, res) {
  try {
    const link = await findShareLinkBySlug(req.params.slug);
    if (!link || !link.active) {
      return res.status(404).sendFile(publicFile('event.html'));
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
}
