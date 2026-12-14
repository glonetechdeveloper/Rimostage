import { supabase } from '../config/supabase.js';
import {
  inMemoryPrivateMeets,
  inMemoryPromoCodes,
  inMemoryCourses,
  inMemoryCohorts
} from '../models/memoryStore.js';

export async function createMeet(req, res) {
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
}

export async function verifyPasskey(req, res) {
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
}

export async function createPromo(req, res) {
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
}

export async function listPromos(req, res) {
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
}

export async function applyPromo(req, res) {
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
}

export async function searchCatalog(req, res) {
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
}
