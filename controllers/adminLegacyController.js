import { supabase } from '../config/supabase.js';
import { publicFile } from '../utils/paths.js';
import { isAdminRequest } from '../middleware/adminAuth.js';

export function serveAdminPage(req, res) {
  res.sendFile(publicFile('admin.html'));
}

export async function submitReport(req, res) {
  try {
    const { targetType, targetId, reason, reporterEmail = null } = req.body || {};
    if (!targetType || !targetId || !reason) return res.status(400).json({ error: 'targetType, targetId, and reason required' });
    if (supabase) {
      await supabase.from('reports').insert({
        target_type: targetType,
        target_id: String(targetId),
        reason: String(reason).trim().slice(0, 500),
        reporter_email: reporterEmail,
        status: 'open'
      });
    }
    res.status(201).json({ reported: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function getLegacyOverview(req, res) {
  try {
    const auth = await isAdminRequest(req);
    if (!auth.ok) return res.status(403).json({ error: 'Admin access denied. Provide valid ADMIN_SECRET or sign in as admin.' });
    if (!supabase) return res.json({ users: [], events: [], payments: [], reports: [], shareLinks: [] });

    const [uRes, eRes, pRes, rRes, lRes] = await Promise.all([
      supabase.from('profiles').select('id, full_name, email, role, is_suspended, created_at').order('created_at', { ascending: false }).limit(50),
      supabase.from('events').select('id, title, event_type, status, starts_at').order('created_at', { ascending: false }).limit(50),
      supabase.from('payments').select('id, reference, customer_email, amount_kobo, status, created_at').order('created_at', { ascending: false }).limit(50),
      supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.from('share_links').select('*').order('created_at', { ascending: false }).limit(50)
    ]);

    res.json({
      users: uRes.data || [],
      events: eRes.data || [],
      payments: pRes.data || [],
      reports: rRes.data || [],
      shareLinks: lRes.data || []
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function disableLink(req, res) {
  try {
    const auth = await isAdminRequest(req);
    if (!auth.ok) return res.status(403).json({ error: 'Admin access denied' });
    if (supabase) {
      await supabase.from('share_links').update({ active: false }).eq('slug', req.params.slug);
      await supabase.from('admin_audit_logs').insert({ admin_id: auth.adminId, action: 'disable_link', target_type: 'share_link', target_id: req.params.slug });
    }
    res.json({ disabled: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function suspendHost(req, res) {
  try {
    const auth = await isAdminRequest(req);
    if (!auth.ok) return res.status(403).json({ error: 'Admin access denied' });
    const suspended = req.body?.suspended !== false;
    if (supabase) {
      await supabase.from('profiles').update({ is_suspended: suspended }).eq('id', req.params.hostId);
      await supabase.from('admin_audit_logs').insert({ admin_id: auth.adminId, action: suspended ? 'suspend_host' : 'unsuspend_host', target_type: 'profile', target_id: req.params.hostId });
    }
    res.json({ suspended });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function resolveReport(req, res) {
  try {
    const auth = await isAdminRequest(req);
    if (!auth.ok) return res.status(403).json({ error: 'Admin access denied' });
    if (supabase) {
      await supabase.from('reports').update({ status: 'resolved' }).eq('id', req.params.reportId);
      await supabase.from('admin_audit_logs').insert({ admin_id: auth.adminId, action: 'resolve_report', target_type: 'report', target_id: req.params.reportId });
    }
    res.json({ resolved: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
