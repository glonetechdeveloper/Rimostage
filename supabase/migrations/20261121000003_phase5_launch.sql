-- Phase 5-6 Migration: Polish, Safety, and Launch Readiness
-- Adds email idempotency logs, notification preferences, chat moderation, recording consent,
-- session attendance tracking, beta feedback, beta invite codes, and system settings.

-- 1. NOTIFICATION PREFERENCES & METRICS
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS reminder_emails_enabled BOOLEAN DEFAULT true NOT NULL,
    ADD COLUMN IF NOT EXISTS marketing_emails_enabled BOOLEAN DEFAULT true NOT NULL;

ALTER TABLE public.recordings
    ADD COLUMN IF NOT EXISTS view_count INTEGER DEFAULT 0 NOT NULL;

ALTER TABLE public.course_videos
    ADD COLUMN IF NOT EXISTS view_count INTEGER DEFAULT 0 NOT NULL;

-- 2. EMAIL LOGS (Guarantees transactional email idempotency)
CREATE TABLE IF NOT EXISTS public.email_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_email TEXT NOT NULL,
    template_name TEXT NOT NULL,
    reference_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed', 'skipped')),
    error_message TEXT,
    sent_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

-- Unique index ensuring no duplicate email for the same recipient, template, and reference
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_email_delivery
ON public.email_logs (recipient_email, template_name, reference_id);

CREATE INDEX IF NOT EXISTS idx_email_logs_lookup
ON public.email_logs (template_name, reference_id);

ALTER TABLE public.email_logs ENABLE ROW LEVEL SECURITY;

-- Allow service role full access; users cannot see system email logs
CREATE POLICY "Allow service role full access to email_logs"
    ON public.email_logs FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- 3. CHAT MODERATION & RECORDING CONSENT
ALTER TABLE public.sessions
    ADD COLUMN IF NOT EXISTS links_allowed BOOLEAN DEFAULT true NOT NULL;

ALTER TABLE public.messages
    ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN DEFAULT false NOT NULL,
    ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id);

-- Update messages RLS policy so session host can soft-delete messages
CREATE POLICY "Allow session host to moderate messages"
    ON public.messages FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.sessions s
            JOIN public.courses c ON s.course_id = c.id
            WHERE s.id = messages.session_id AND c.host_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.sessions s
            JOIN public.courses c ON s.course_id = c.id
            WHERE s.id = messages.session_id AND c.host_id = auth.uid()
        )
    );

-- 4. SESSION ATTENDANCE & RECORDING CONSENT LOGS
CREATE TABLE IF NOT EXISTS public.session_attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    joined_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    left_at TIMESTAMPTZ,
    recording_consent_given BOOLEAN DEFAULT false NOT NULL,
    recording_consent_at TIMESTAMPTZ,
    CONSTRAINT uq_session_user_attendance UNIQUE (session_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_attendance_session ON public.session_attendance(session_id);
CREATE INDEX IF NOT EXISTS idx_attendance_user ON public.session_attendance(user_id);

ALTER TABLE public.session_attendance ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow users to view and insert their own attendance"
    ON public.session_attendance FOR ALL
    TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

CREATE POLICY "Allow hosts to view attendance for their sessions"
    ON public.session_attendance FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.sessions s
            JOIN public.courses c ON s.course_id = c.id
            WHERE s.id = session_attendance.session_id AND c.host_id = auth.uid()
        )
    );

-- 5. BETA FEEDBACK TABLE
CREATE TABLE IF NOT EXISTS public.beta_feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    user_email TEXT,
    category TEXT NOT NULL CHECK (category IN ('bug', 'feature', 'ux', 'general')),
    rating INT CHECK (rating >= 1 AND rating <= 5),
    message TEXT NOT NULL,
    url TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

ALTER TABLE public.beta_feedback ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow authenticated users to submit feedback"
    ON public.beta_feedback FOR INSERT
    TO authenticated
    WITH CHECK (true);

CREATE POLICY "Allow anonymous users to submit feedback"
    ON public.beta_feedback FOR INSERT
    TO anon
    WITH CHECK (true);

CREATE POLICY "Allow hosts to read feedback"
    ON public.beta_feedback FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'host'
        )
    );

-- 6. BETA INVITES & SYSTEM SETTINGS
CREATE TABLE IF NOT EXISTS public.beta_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    max_uses INT DEFAULT 1 NOT NULL,
    used_count INT DEFAULT 0 NOT NULL,
    active BOOLEAN DEFAULT true NOT NULL,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    expires_at TIMESTAMPTZ
);

ALTER TABLE public.beta_invites ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow anyone to check invite validity"
    ON public.beta_invites FOR SELECT
    TO anon, authenticated
    USING (active = true);

CREATE POLICY "Allow hosts to manage invite codes"
    ON public.beta_invites FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'host'
        )
    );

-- System Settings Table (invite-only toggle, announcement banners)
CREATE TABLE IF NOT EXISTS public.system_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow public read of system settings"
    ON public.system_settings FOR SELECT
    TO anon, authenticated
    USING (true);

-- Seed initial settings
INSERT INTO public.system_settings (key, value)
VALUES ('invite_only_mode', '{"enabled": false}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Seed default beta invite codes
INSERT INTO public.beta_invites (code, max_uses, active)
VALUES 
    ('RIMO-EARLY-BETA', 100, true),
    ('FOUNDER-VIP-2026', 50, true)
ON CONFLICT (code) DO NOTHING;
