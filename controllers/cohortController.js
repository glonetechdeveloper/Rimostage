import { supabase } from '../config/supabase.js';
import {
  inMemoryCohorts,
  inMemoryCohortMembers,
  inMemoryCohortAnnouncements,
  inMemoryCohortSessions
} from '../models/memoryStore.js';

export async function createCohort(req, res) {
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
}

export async function updateCohort(req, res) {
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
}

export async function listCohorts(req, res) {
  try {
    const { category, cadence, hostId } = req.query || {};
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

    for (const c of inMemoryCohorts.values()) {
      if (!list.some(x => x.id === c.id)) {
        let match = true;
        if (category && category !== 'all' && c.category !== category) match = false;
        if (cadence && cadence !== 'all' && c.cadence !== cadence) match = false;
        if (hostId && c.host_id !== hostId) match = false;
        if (match) list.push(c);
      }
    }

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
}

export async function getCohortById(req, res) {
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
}

export async function joinCohort(req, res) {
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
}

export async function admitCohortMember(req, res) {
  try {
    const { id, memberId } = req.params;

    for (const [key, m] of inMemoryCohortMembers.entries()) {
      if (m.cohort_id === id && (m.id === memberId || m.user_id === memberId)) {
        m.status = 'active';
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
}

export async function postCohortAnnouncement(req, res) {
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
}

export async function scheduleCohortSession(req, res) {
  try {
    const { id } = req.params;
    const { title, scheduledAt, durationMinutes } = req.body || {};

    if (!title) return res.status(400).json({ error: 'Title is required' });

    const cohort = inMemoryCohorts.get(id);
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
}
