-- ============================================================================
-- Rimostage Migration 007 (E7): Admin Panel, Reports, Audit Logs & Stream Limits
-- Safe & idempotent: uses IF NOT EXISTS and DROP POLICY IF EXISTS.
-- ============================================================================

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE;

-- 1. Abuse / Content Reports
CREATE TABLE IF NOT EXISTS public.reports (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    target_type TEXT NOT NULL, -- 'event' | 'storefront' | 'course' | 'user'
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    reporter_email TEXT,
    status TEXT NOT NULL DEFAULT 'open', -- 'open' | 'resolved' | 'dismissed'
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read reports" ON public.reports;
CREATE POLICY "Admins read reports" ON public.reports
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

-- 2. Active Streams (Concurrent Stream Limiter for paid Mux content)
CREATE TABLE IF NOT EXISTS public.active_streams (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    playback_id TEXT NOT NULL,
    session_token TEXT NOT NULL,
    last_heartbeat TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(user_id, session_token)
);

CREATE INDEX IF NOT EXISTS idx_active_streams_user_id ON public.active_streams(user_id);
ALTER TABLE public.active_streams ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage own active_streams" ON public.active_streams;
CREATE POLICY "Users manage own active_streams" ON public.active_streams
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 3. Admin Audit Logs
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    admin_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    details JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read audit logs" ON public.admin_audit_logs;
CREATE POLICY "Admins read audit logs" ON public.admin_audit_logs
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));
