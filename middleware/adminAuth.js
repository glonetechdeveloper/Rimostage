import { supabase } from '../config/supabase.js';

export async function isAdminRequest(req) {
  const adminSecret = process.env.ADMIN_SECRET || '';
  const key = req.headers['x-admin-key'] || '';
  if (adminSecret && key && key === adminSecret) return { ok: true, adminId: 'secret_admin' };
  const userId = req.headers['x-user-id'] || '';
  if (supabase && userId) {
    const { data } = await supabase.from('profiles').select('role').eq('id', userId).maybeSingle();
    if (data?.role === 'admin') return { ok: true, adminId: userId };
  }
  return { ok: false };
}
