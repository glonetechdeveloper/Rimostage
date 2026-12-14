import { supabase } from '../config/supabase.js';
import { generateShortSlug } from '../utils/crypto.js';
import { memoryEventsStore, memoryShareLinksStore } from '../models/memoryStore.js';

export async function ensureShareLink(targetType, targetId, createdBy = null) {
  if (!targetType || !targetId) throw new Error('targetType and targetId are required');

  if (supabase) {
    const { data: existing } = await supabase
      .from('share_links')
      .select('*')
      .eq('target_type', targetType)
      .eq('target_id', String(targetId))
      .maybeSingle();

    if (existing) return existing;

    const slug = generateShortSlug(8);
    const { data: inserted, error } = await supabase
      .from('share_links')
      .insert({
        slug,
        target_type: targetType,
        target_id: String(targetId),
        active: true,
        created_by: createdBy || null
      })
      .select('*')
      .single();

    if (!error && inserted) return inserted;
    if (error) console.warn('share_links insert notice:', error.message);
  }

  for (const link of memoryShareLinksStore.values()) {
    if (link.target_type === targetType && link.target_id === String(targetId)) {
      return link;
    }
  }
  const slug = generateShortSlug(8);
  const linkObj = {
    id: `link-${Date.now()}`,
    slug,
    target_type: targetType,
    target_id: String(targetId),
    active: true,
    created_by: createdBy || null,
    created_at: new Date().toISOString()
  };
  memoryShareLinksStore.set(slug, linkObj);
  return linkObj;
}

export async function findShareLinkBySlug(slug) {
  if (!slug) return null;
  if (supabase) {
    const { data } = await supabase
      .from('share_links')
      .select('*')
      .eq('slug', slug)
      .maybeSingle();
    if (data) return data;
  }
  return memoryShareLinksStore.get(slug) || null;
}

export async function findEventById(eventId) {
  if (!eventId) return null;
  if (supabase) {
    const { data } = await supabase
      .from('events')
      .select('*, profiles:host_id(id, full_name, avatar_url, tagline, bio)')
      .eq('id', eventId)
      .maybeSingle();
    if (data) return data;
  }
  return memoryEventsStore.get(eventId) || null;
}

export function sanitizeEventForPublic(ev, slug = null) {
  if (!ev) return null;
  const { passcode_hash, ...safe } = ev;
  return {
    ...safe,
    has_passcode: Boolean(passcode_hash),
    slug: slug || ev.slug || null
  };
}
