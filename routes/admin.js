import express from 'express';

/**
 * Modular Rimostage Admin Router
 * Handles role-protected Overview, Users & Access, Core Data CRUD, Moderation Queue, Audit Logs & System Settings.
 */
export function createAdminRouter({ supabase, sendEmail, recentErrorsRef }) {
  const router = express.Router();

  const memoryPlatformSettings = {
    key: 'default',
    platform_fee_percent: 10,
    platform_fee_fixed_kobo: 0,
    default_currency: 'NGN',
    feature_flags: {
      guest_join: true,
      ticketing: true,
      cohorts: true,
      storefronts: true,
      mux_replays: true,
      waitlist: true
    },
    maintenance_mode: false,
    maintenance_banner: '',
    max_upload_mb: 12,
    default_max_attendees: 100
  };
  const memoryAuditLogs = [];

  // Role verification middleware
  async function authenticateAdmin(req, allowedRoles = ['admin', 'moderator']) {
    const adminSecret = process.env.ADMIN_SECRET || '';
    const keyHeader = req.headers['x-admin-key'] || '';
    if (adminSecret && keyHeader && keyHeader === adminSecret) {
      return { ok: true, adminId: 'secret_admin', email: 'admin-key@rimostage.local', role: 'admin' };
    }

    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (supabase && token) {
      const { data: userData, error } = await supabase.auth.getUser(token);
      if (!error && userData?.user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('id, email, full_name, role, is_suspended')
          .eq('id', userData.user.id)
          .maybeSingle();

        if (profile && !profile.is_suspended && allowedRoles.includes(profile.role)) {
          return {
            ok: true,
            adminId: profile.id,
            email: profile.email || userData.user.email,
            role: profile.role
          };
        }
      }
    }

    return { ok: false };
  }

  function requireRole(allowedRoles = ['admin', 'moderator']) {
    return async (req, res, next) => {
      const auth = await authenticateAdmin(req, allowedRoles);
      if (!auth.ok) {
        return res.status(403).json({ error: 'Admin authorization required for this action.' });
      }
      req.admin = auth;
      next();
    };
  }

  async function writeAuditLog(req, { action, targetType, targetId, details = {} }) {
    const entry = {
      admin_id: req.admin?.adminId || 'unknown',
      admin_actor_email: req.admin?.email || 'unknown',
      action,
      target_type: targetType || null,
      target_id: targetId ? String(targetId) : null,
      details,
      created_at: new Date().toISOString()
    };
    memoryAuditLogs.unshift({ id: `aud-${Date.now()}`, ...entry });
    if (supabase) {
      await supabase.from('admin_audit_logs').insert(entry).catch(() => {});
    }
  }

  function getRangeCutoff(range) {
    const now = Date.now();
    if (range === '24h') return new Date(now - 24 * 3600000).toISOString();
    if (range === '7d') return new Date(now - 7 * 86400000).toISOString();
    if (range === '30d') return new Date(now - 30 * 86400000).toISOString();
    return null;
  }

  // Verify current admin session & role
  router.get('/me', requireRole(['admin', 'moderator']), (req, res) => {
    res.json({
      admin: req.admin,
      environment: process.env.NODE_ENV === 'production' ? 'Production' : 'Staging'
    });
  });

  // --------------------------------------------------------------------------
  // A. OVERVIEW & SYSTEM HEALTH
  // --------------------------------------------------------------------------
  router.get('/overview', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      const range = req.query.range || '7d';
      const cutoff = getRangeCutoff(range);

      let dbHealthy = false;
      let users = [];
      let payments = [];
      let reports = [];
      let events = [];
      let auditLogs = [];

      if (supabase) {
        const [uRes, pRes, rRes, eRes, aRes] = await Promise.all([
          supabase.from('profiles').select('id, role, is_suspended, created_at'),
          supabase.from('payments').select('id, amount_kobo, status, created_at'),
          supabase.from('reports').select('id, target_type, target_id, reason, status, created_at').order('created_at', { ascending: false }).limit(20),
          supabase.from('events').select('id, title, status, created_at'),
          supabase.from('admin_audit_logs').select('*').order('created_at', { ascending: false }).limit(15)
        ]);
        dbHealthy = !uRes.error;
        users = uRes.data || [];
        payments = pRes.data || [];
        reports = rRes.data || [];
        events = eRes.data || [];
        auditLogs = aRes.data || [];
      }

      const inRange = (iso) => !cutoff || (iso && iso >= cutoff);
      const activeUsers = users.filter(u => !u.is_suspended).length;
      const newUsersInRange = users.filter(u => inRange(u.created_at)).length;
      const rangePayments = payments.filter(p => inRange(p.created_at));
      const successPayments = rangePayments.filter(p => p.status === 'success');
      const totalVolumeKobo = successPayments.reduce((acc, p) => acc + (p.amount_kobo || 0), 0);
      const pendingReports = reports.filter(r => r.status === 'open').length;

      res.json({
        range,
        environment: process.env.NODE_ENV === 'production' ? 'Production' : 'Staging',
        kpis: {
          totalUsers: users.length,
          newUsersInRange,
          activeUsers,
          transactionsCount: rangePayments.length,
          transactionsVolumeKobo: totalVolumeKobo,
          pendingItemsCount: pendingReports,
          totalEvents: events.length
        },
        health: {
          database: dbHealthy ? 'healthy' : 'degraded',
          api: 'healthy',
          livekit: (process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET) ? 'configured' : 'demo',
          paystack: (process.env.PAYSTACK_SECRET_KEY && !process.env.PAYSTACK_SECRET_KEY.includes('placeholder')) ? 'configured' : 'test_fallback',
          email: (process.env.RESEND_API_KEY || process.env.BREVO_API_KEY) ? 'configured' : 'disabled',
          recentErrorCount: Array.isArray(recentErrorsRef) ? recentErrorsRef.length : 0
        },
        alerts: [
          ...reports.filter(r => r.status === 'open').slice(0, 5).map(r => ({
            type: 'report',
            severity: 'warning',
            title: `Open ${r.target_type} report`,
            detail: r.reason,
            created_at: r.created_at
          })),
          ...auditLogs.slice(0, 6).map(a => ({
            type: 'audit',
            severity: 'info',
            title: `${a.action} (${a.target_type || 'system'})`,
            detail: `By ${a.admin_actor_email || a.admin_id}`,
            created_at: a.created_at
          }))
        ]
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // --------------------------------------------------------------------------
  // B. USERS & ACCESS MANAGEMENT
  // --------------------------------------------------------------------------
  router.get('/users', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      const q = String(req.query.q || '').trim().toLowerCase();
      const status = req.query.status || 'all';
      const role = req.query.role || 'all';
      const sort = req.query.sort || 'newest';
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(50, Math.max(5, parseInt(req.query.limit, 10) || 15));

      let users = [];
      if (supabase) {
        const { data, error } = await supabase
          .from('profiles')
          .select('*')
          .order('created_at', { ascending: sort === 'oldest' });
        if (error) return res.status(500).json({ error: error.message });
        users = data || [];
      }

      let filtered = users.filter(u => {
        if (q) {
          const hay = `${u.full_name || ''} ${u.email || ''} ${u.id || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (status === 'suspended' && !u.is_suspended) return false;
        if (status === 'active' && u.is_suspended) return false;
        if (role !== 'all' && u.role !== role) return false;
        return true;
      });

      if (sort === 'name') {
        filtered.sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')));
      }

      const total = filtered.length;
      const start = (page - 1) * limit;
      const paged = filtered.slice(start, start + limit);

      res.json({ users: paged, total, page, totalPages: Math.max(1, Math.ceil(total / limit)) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/users/:id', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      if (!supabase) return res.status(404).json({ error: 'Database unavailable' });
      const { id } = req.params;
      const [uRes, pRes, eRes, tRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', id).maybeSingle(),
        supabase.from('payments').select('id, reference, amount_kobo, status, item_type, created_at').eq('user_id', id).order('created_at', { ascending: false }).limit(10),
        supabase.from('events').select('id, title, event_type, starts_at').eq('host_id', id).order('created_at', { ascending: false }).limit(10),
        supabase.from('tickets').select('id, ticket_code, item_title, status, created_at').eq('user_id', id).order('created_at', { ascending: false }).limit(10)
      ]);
      if (!uRes.data) return res.status(404).json({ error: 'User not found' });
      res.json({
        user: uRes.data,
        payments: pRes.data || [],
        events: eRes.data || [],
        tickets: tRes.data || []
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/users/:id/role', requireRole(['admin']), async (req, res) => {
    try {
      const { role } = req.body || {};
      if (!['student', 'host', 'moderator', 'admin'].includes(role)) {
        return res.status(400).json({ error: 'Invalid role' });
      }
      if (supabase) {
        const { data, error } = await supabase.from('profiles').update({ role }).eq('id', req.params.id).select('*').single();
        if (error) return res.status(500).json({ error: error.message });
        await supabase.auth.admin.updateUserById(req.params.id, { user_metadata: { role } }).catch(() => {});
        await writeAuditLog(req, { action: 'change_user_role', targetType: 'profile', targetId: req.params.id, details: { newRole: role } });
        return res.json({ user: data });
      }
      res.json({ updated: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/users/:id/suspend', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      const suspended = req.body?.suspended !== false;
      if (supabase) {
        const { data, error } = await supabase.from('profiles').update({ is_suspended: suspended }).eq('id', req.params.id).select('*').single();
        if (error) return res.status(500).json({ error: error.message });
        await writeAuditLog(req, { action: suspended ? 'suspend_user' : 'reactivate_user', targetType: 'profile', targetId: req.params.id, details: { suspended } });
        return res.json({ user: data });
      }
      res.json({ suspended });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/users/:id/reset-password', requireRole(['admin']), async (req, res) => {
    try {
      if (!supabase) return res.status(503).json({ error: 'Database unavailable' });
      const { data: prof } = await supabase.from('profiles').select('email').eq('id', req.params.id).maybeSingle();
      if (!prof?.email) return res.status(404).json({ error: 'User email not found' });

      const { data: linkData, error } = await supabase.auth.admin.generateLink({ type: 'recovery', email: prof.email });
      if (error) return res.status(500).json({ error: error.message });

      if (sendEmail && linkData?.properties?.action_link) {
        await sendEmail({
          to: prof.email,
          subject: 'Rimostage Password Reset',
          templateName: 'admin_password_reset',
          referenceId: `${req.params.id}_${Date.now()}`,
          html: `<p>An administrator initiated a password reset for your Rimostage account.</p><p><a href="${linkData.properties.action_link}">Reset Password</a></p>`
        }).catch(() => {});
      }

      await writeAuditLog(req, { action: 'trigger_password_reset', targetType: 'profile', targetId: req.params.id, details: { email: prof.email } });
      res.json({ sent: true, email: prof.email });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/users/:id/impersonate', requireRole(['admin']), async (req, res) => {
    try {
      if (!supabase) return res.status(404).json({ error: 'Database unavailable' });
      const { data: target } = await supabase.from('profiles').select('id, full_name, email, role').eq('id', req.params.id).maybeSingle();
      if (!target) return res.status(404).json({ error: 'User not found' });
      await writeAuditLog(req, { action: 'impersonate_user_view', targetType: 'profile', targetId: target.id, details: { targetEmail: target.email } });
      res.json({ impersonating: target });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // --------------------------------------------------------------------------
  // C. CORE DATA & OPERATIONS (Events, Courses, Cohorts, Payments, Share Links)
  // --------------------------------------------------------------------------
  const ENTITY_CONFIG = {
    events: { table: 'events', searchFields: ['title', 'id', 'event_type'] },
    courses: { table: 'courses', searchFields: ['title', 'id'] },
    cohorts: { table: 'cohorts', searchFields: ['title', 'id'] },
    payments: { table: 'payments', searchFields: ['reference', 'customer_email', 'id'] },
    share_links: { table: 'share_links', searchFields: ['slug', 'target_type', 'target_id'] }
  };

  router.get('/data/:entity', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      const cfg = ENTITY_CONFIG[req.params.entity];
      if (!cfg) return res.status(400).json({ error: 'Unsupported entity' });
      const q = String(req.query.q || '').trim().toLowerCase();
      const statusFilter = req.query.status || 'all';
      if (!supabase) return res.json({ rows: [] });

      const { data, error } = await supabase.from(cfg.table).select('*').order('created_at', { ascending: false }).limit(200);
      if (error) return res.status(500).json({ error: error.message });

      const rows = (data || []).filter(row => {
        if (q) {
          const hay = cfg.searchFields.map(f => String(row[f] || '')).join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (statusFilter === 'archived' && !row.is_archived) return false;
        if (statusFilter === 'active' && (row.is_archived || row.active === false)) return false;
        return true;
      });

      res.json({ rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.patch('/data/:entity/:id', requireRole(['admin']), async (req, res) => {
    try {
      const cfg = ENTITY_CONFIG[req.params.entity];
      if (!cfg) return res.status(400).json({ error: 'Unsupported entity' });
      const updates = req.body || {};
      if (!supabase) return res.json({ updated: true });

      const { data, error } = await supabase.from(cfg.table).update(updates).eq('id', req.params.id).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      await writeAuditLog(req, { action: 'update_entity', targetType: req.params.entity, targetId: req.params.id, details: updates });
      res.json({ row: data });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/data/:entity/bulk', requireRole(['admin']), async (req, res) => {
    try {
      const cfg = ENTITY_CONFIG[req.params.entity];
      const { ids = [], action } = req.body || {};
      if (!cfg || !Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ error: 'Valid entity and ids are required' });
      }
      if (!supabase) return res.json({ count: ids.length });

      if (action === 'archive') {
        if (req.params.entity === 'share_links') {
          await supabase.from('share_links').update({ active: false }).in('id', ids);
        } else {
          await supabase.from(cfg.table).update({ is_archived: true }).in('id', ids);
        }
      } else if (action === 'restore') {
        if (req.params.entity === 'share_links') {
          await supabase.from('share_links').update({ active: true }).in('id', ids);
        } else {
          await supabase.from(cfg.table).update({ is_archived: false }).in('id', ids);
        }
      }

      await writeAuditLog(req, { action: `bulk_${action}`, targetType: req.params.entity, targetId: ids.join(','), details: { count: ids.length } });
      res.json({ updated: true, count: ids.length });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // --------------------------------------------------------------------------
  // D. LIVE SOFTWARE ACTIVITY, FEEDBACK & COMPLAINTS + AUDIT LOGS
  // --------------------------------------------------------------------------
  router.get('/activity', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      if (!supabase) return res.json({ activities: [] });
      const [uRes, eRes, pRes, tRes, cRes] = await Promise.all([
        supabase.from('profiles').select('id, full_name, email, role, created_at').order('created_at', { ascending: false }).limit(15),
        supabase.from('events').select('id, title, event_type, created_at').order('created_at', { ascending: false }).limit(15),
        supabase.from('payments').select('id, reference, customer_email, amount_kobo, status, item_type, created_at').order('created_at', { ascending: false }).limit(15),
        supabase.from('tickets').select('id, ticket_code, buyer_name, item_title, status, created_at').order('created_at', { ascending: false }).limit(15),
        supabase.from('courses').select('id, title, created_at').order('created_at', { ascending: false }).limit(10)
      ]);

      const activities = [
        ...(uRes.data || []).map(u => ({
          type: 'Signup',
          title: `New ${u.role} account: ${u.full_name || u.email || u.id}`,
          detail: u.email || '',
          created_at: u.created_at
        })),
        ...(eRes.data || []).map(e => ({
          type: 'Event',
          title: `Event created: ${e.title}`,
          detail: e.event_type,
          created_at: e.created_at
        })),
        ...(pRes.data || []).map(p => ({
          type: 'Payment',
          title: `Payment ${p.status}: ${p.reference}`,
          detail: `${p.customer_email || 'Guest'} • ₦${((p.amount_kobo || 0) / 100).toLocaleString()}`,
          created_at: p.created_at
        })),
        ...(tRes.data || []).map(t => ({
          type: 'Ticket',
          title: `Ticket ${t.ticket_code} (${t.status})`,
          detail: `${t.buyer_name || 'Guest'} • ${t.item_title}`,
          created_at: t.created_at
        })),
        ...(cRes.data || []).map(c => ({
          type: 'Course',
          title: `Course created: ${c.title}`,
          detail: c.id,
          created_at: c.created_at
        }))
      ].filter(a => a.created_at).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 40);

      res.json({ activities });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/feedback', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      if (!supabase) return res.json({ betaFeedback: [], eventFeedback: [], complaints: [] });
      const [bRes, evRes, rRes] = await Promise.all([
        supabase.from('beta_feedback').select('*').order('created_at', { ascending: false }).limit(100),
        supabase.from('event_feedback').select('*').order('created_at', { ascending: false }).limit(100),
        supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(100)
      ]);
      res.json({
        betaFeedback: bRes.data || [],
        eventFeedback: evRes.data || [],
        complaints: rRes.data || []
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/moderation', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      const status = req.query.status || 'all';
      if (!supabase) return res.json({ reports: [] });
      let q = supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(100);
      if (status !== 'all') q = q.eq('status', status);
      const { data, error } = await q;
      if (error) return res.status(500).json({ error: error.message });
      res.json({ reports: data || [] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/moderation/:reportId/action', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      const { status = 'resolved', note = '' } = req.body || {};
      if (!['resolved', 'dismissed', 'open'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
      if (supabase) {
        const { data, error } = await supabase
          .from('reports')
          .update({ status, resolution_note: note, resolved_by: req.admin.email, resolved_at: new Date().toISOString() })
          .eq('id', req.params.reportId)
          .select('*')
          .single();
        if (error) return res.status(500).json({ error: error.message });
        await writeAuditLog(req, { action: `moderation_${status}`, targetType: 'report', targetId: req.params.reportId, details: { note } });
        return res.json({ report: data });
      }
      res.json({ updated: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/audit-logs', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      const q = String(req.query.q || '').trim().toLowerCase();
      const actionFilter = req.query.action || 'all';
      let logs = [];
      if (supabase) {
        const { data, error } = await supabase.from('admin_audit_logs').select('*').order('created_at', { ascending: false }).limit(200);
        if (!error) logs = data || [];
      } else {
        logs = memoryAuditLogs;
      }

      const filtered = logs.filter(l => {
        if (actionFilter !== 'all' && !String(l.action || '').includes(actionFilter)) return false;
        if (q) {
          const hay = `${l.admin_actor_email || ''} ${l.admin_id || ''} ${l.action || ''} ${l.target_type || ''} ${l.target_id || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      res.json({ logs: filtered });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // --------------------------------------------------------------------------
  // E. SYSTEM SETTINGS & FEATURE FLAGS
  // --------------------------------------------------------------------------
  router.get('/settings', requireRole(['admin', 'moderator']), async (req, res) => {
    try {
      if (supabase) {
        const { data } = await supabase.from('platform_settings').select('*').eq('key', 'default').maybeSingle();
        if (data) return res.json({ settings: { ...memoryPlatformSettings, ...data } });
      }
      res.json({ settings: memoryPlatformSettings });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/settings', requireRole(['admin']), async (req, res) => {
    try {
      const {
        platform_fee_percent,
        platform_fee_fixed_kobo,
        default_currency,
        feature_flags,
        maintenance_mode,
        maintenance_banner,
        max_upload_mb,
        default_max_attendees
      } = req.body || {};

      const updates = {
        key: 'default',
        platform_fee_percent: Math.min(50, Math.max(0, Number(platform_fee_percent ?? 10))),
        platform_fee_fixed_kobo: Math.max(0, parseInt(platform_fee_fixed_kobo ?? 0, 10) || 0),
        default_currency: default_currency || 'NGN',
        feature_flags: feature_flags || memoryPlatformSettings.feature_flags,
        maintenance_mode: Boolean(maintenance_mode),
        maintenance_banner: String(maintenance_banner || '').slice(0, 300),
        max_upload_mb: Math.min(100, Math.max(1, parseInt(max_upload_mb ?? 12, 10) || 12)),
        default_max_attendees: Math.min(10000, Math.max(1, parseInt(default_max_attendees ?? 100, 10) || 100)),
        updated_at: new Date().toISOString()
      };

      Object.assign(memoryPlatformSettings, updates);
      if (supabase) {
        const { data, error } = await supabase.from('platform_settings').upsert(updates, { onConflict: 'key' }).select('*').single();
        if (error) return res.status(500).json({ error: error.message });
        await writeAuditLog(req, { action: 'update_system_settings', targetType: 'platform_settings', targetId: 'default', details: updates });
        return res.json({ settings: data });
      }

      await writeAuditLog(req, { action: 'update_system_settings', targetType: 'platform_settings', targetId: 'default', details: updates });
      res.json({ settings: memoryPlatformSettings });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
