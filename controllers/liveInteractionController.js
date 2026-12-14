import crypto from 'crypto';
import { livekitUrl } from '../config/env.js';
import { supabase } from '../config/supabase.js';
import { memoryPollsStore, memoryQaStore, memoryCohostsStore } from '../models/memoryStore.js';
import { findEventById, sanitizeEventForPublic, ensureShareLink } from '../services/shareLinkService.js';
import { issueGuestLiveKitToken } from '../services/livekitService.js';

export async function createPoll(req, res) {
  try {
    const { roomId, question, options = [], createdBy = null } = req.body || {};
    if (!roomId || !question || !Array.isArray(options) || options.length < 2) {
      return res.status(400).json({ error: 'roomId, question, and at least 2 options are required' });
    }
    const formattedOpts = options.map((opt, idx) => ({ index: idx, text: String(opt).trim() })).filter(o => o.text);
    if (supabase) {
      const { data, error } = await supabase
        .from('polls')
        .insert({ room_id: roomId, question: String(question).trim(), options: formattedOpts, is_active: true, created_by: createdBy })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ poll: data });
    }
    const poll = { id: crypto.randomUUID(), room_id: roomId, question, options: formattedOpts, is_active: true, votes: [], created_at: new Date().toISOString() };
    const list = memoryPollsStore.get(roomId) || [];
    list.unshift(poll);
    memoryPollsStore.set(roomId, list);
    res.status(201).json({ poll });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function getPolls(req, res) {
  try {
    const { roomId } = req.params;
    if (supabase) {
      const { data: polls } = await supabase.from('polls').select('*').eq('room_id', roomId).order('created_at', { ascending: false });
      const pollIds = (polls || []).map(p => p.id);
      let votes = [];
      if (pollIds.length > 0) {
        const { data: vData } = await supabase.from('poll_votes').select('*').in('poll_id', pollIds);
        votes = vData || [];
      }
      const enriched = (polls || []).map(p => {
        const pVotes = votes.filter(v => v.poll_id === p.id);
        const counts = (p.options || []).map((_, idx) => pVotes.filter(v => v.option_index === idx).length);
        return { ...p, counts, totalVotes: pVotes.length };
      });
      return res.json({ polls: enriched });
    }
    const list = memoryPollsStore.get(roomId) || [];
    res.json({ polls: list.map(p => ({ ...p, counts: (p.options || []).map((_, idx) => (p.votes || []).filter(v => v.option_index === idx).length), totalVotes: (p.votes || []).length })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function votePoll(req, res) {
  try {
    const { pollId } = req.params;
    const { voterId, optionIndex } = req.body || {};
    if (!voterId || optionIndex === undefined) return res.status(400).json({ error: 'voterId and optionIndex required' });
    if (supabase) {
      const { error } = await supabase
        .from('poll_votes')
        .upsert({ poll_id: pollId, voter_id: String(voterId), option_index: parseInt(optionIndex, 10) }, { onConflict: 'poll_id, voter_id' });
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ voted: true });
    }
    for (const list of memoryPollsStore.values()) {
      const p = list.find(x => x.id === pollId);
      if (p) {
        p.votes = (p.votes || []).filter(v => v.voter_id !== voterId);
        p.votes.push({ voter_id: voterId, option_index: parseInt(optionIndex, 10) });
      }
    }
    res.json({ voted: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function closePoll(req, res) {
  try {
    if (supabase) {
      await supabase.from('polls').update({ is_active: false }).eq('id', req.params.pollId);
    }
    res.json({ closed: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function createQaQuestion(req, res) {
  try {
    const { roomId, authorId, authorName = 'Attendee', questionText } = req.body || {};
    if (!roomId || !questionText) return res.status(400).json({ error: 'roomId and questionText required' });
    if (supabase) {
      const { data, error } = await supabase
        .from('qa_questions')
        .insert({ room_id: roomId, author_id: String(authorId || 'anon'), author_name: authorName, question_text: String(questionText).trim(), upvotes: 1, upvoter_ids: [String(authorId || 'anon')] })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ question: data });
    }
    const q = { id: crypto.randomUUID(), room_id: roomId, author_id: authorId, author_name: authorName, question_text: questionText, upvotes: 1, upvoter_ids: [authorId], is_answered: false, created_at: new Date().toISOString() };
    const list = memoryQaStore.get(roomId) || [];
    list.push(q);
    memoryQaStore.set(roomId, list);
    res.status(201).json({ question: q });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function getQaQuestions(req, res) {
  try {
    if (supabase) {
      const { data } = await supabase.from('qa_questions').select('*').eq('room_id', req.params.roomId).order('upvotes', { ascending: false });
      return res.json({ questions: data || [] });
    }
    const list = (memoryQaStore.get(req.params.roomId) || []).slice().sort((a, b) => b.upvotes - a.upvotes);
    res.json({ questions: list });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function upvoteQaQuestion(req, res) {
  try {
    const { voterId } = req.body || {};
    if (!voterId) return res.status(400).json({ error: 'voterId required' });
    if (supabase) {
      const { data: q } = await supabase.from('qa_questions').select('*').eq('id', req.params.qaId).maybeSingle();
      if (!q) return res.status(404).json({ error: 'Question not found' });
      const ids = Array.isArray(q.upvoter_ids) ? q.upvoter_ids : [];
      if (!ids.includes(String(voterId))) {
        ids.push(String(voterId));
        await supabase.from('qa_questions').update({ upvoter_ids: ids, upvotes: ids.length }).eq('id', q.id);
      }
      return res.json({ upvotes: ids.length });
    }
    res.json({ upvotes: 1 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function answerQaQuestion(req, res) {
  try {
    if (supabase) {
      await supabase.from('qa_questions').update({ is_answered: true }).eq('id', req.params.qaId);
    }
    res.json({ answered: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function createCohostInvite(req, res) {
  try {
    const { eventId } = req.params;
    const { name = 'Co-Host', email = null } = req.body || {};
    const inviteToken = crypto.randomBytes(16).toString('hex');
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const ev = await findEventById(eventId);
    if (!ev) return res.status(404).json({ error: 'Event not found' });

    if (supabase) {
      await supabase.from('cohosts').insert({ event_id: eventId, invite_token: inviteToken, name, email, status: 'invited' });
    } else {
      memoryCohostsStore.set(inviteToken, { event_id: eventId, invite_token: inviteToken, name, email, status: 'invited' });
    }
    const cohostUrl = `${baseUrl}/room.html?eventId=${encodeURIComponent(eventId)}&room=${encodeURIComponent(ev.livekit_room_name)}&cohostToken=${encodeURIComponent(inviteToken)}`;
    res.status(201).json({ inviteToken, cohostUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function joinAsCohost(req, res) {
  try {
    let ch = null;
    if (supabase) {
      const { data } = await supabase.from('cohosts').select('*').eq('invite_token', req.params.token).maybeSingle();
      ch = data;
      if (ch) await supabase.from('cohosts').update({ status: 'joined' }).eq('id', ch.id);
    } else {
      ch = memoryCohostsStore.get(req.params.token) || null;
    }
    if (!ch) return res.status(404).json({ error: 'Invalid co-host invite' });
    const ev = await findEventById(ch.event_id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });

    const identity = `cohost_${ch.id || Date.now()}`;
    const livekitToken = await issueGuestLiveKitToken({
      roomName: ev.livekit_room_name,
      identity,
      displayName: `${ch.name} (Co-Host)`,
      canPublish: true,
      canPublishData: true
    });
    res.json({ cohost: ch, event: sanitizeEventForPublic(ev), identity, livekitToken, livekitUrl, roomName: ev.livekit_room_name });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function submitEventFeedback(req, res) {
  try {
    const { eventId } = req.params;
    const { respondentName = 'Attendee', rating = 5, comment = '' } = req.body || {};
    if (supabase) {
      await supabase.from('event_feedback').insert({ event_id: eventId, respondent_name: respondentName, rating: Math.min(5, Math.max(1, parseInt(rating, 10) || 5)), comment });
    }
    res.status(201).json({ submitted: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function sellEventReplay(req, res) {
  try {
    const { eventId } = req.params;
    const { title, priceKobo = 200000 } = req.body || {};
    const ev = await findEventById(eventId);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    const replayTitle = title || `${ev.title} (Replay)`;
    const price = Math.max(0, parseInt(priceKobo, 10) || 0);
    if (supabase) {
      const { data, error } = await supabase
        .from('recordings')
        .insert({ title: replayTitle, price_kobo: price, is_published: true })
        .select('*')
        .single();
      if (!error && data) {
        const link = await ensureShareLink('replay', data.id, ev.host_id);
        return res.status(201).json({ recording: data, sharePath: `/s/${link.slug}` });
      }
    }
    res.status(201).json({ recording: { id: crypto.randomUUID(), title: replayTitle, price_kobo: price } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
