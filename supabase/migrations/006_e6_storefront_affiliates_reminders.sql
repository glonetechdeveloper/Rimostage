-- ============================================================================
-- Rimostage Migration 006 (E6): Host Storefront, Email Broadcast, Reminders,
-- Affiliates & Analytics
-- Safe & idempotent: uses IF NOT EXISTS and DROP POLICY IF EXISTS.
-- ============================================================================

-- 1. Host Storefront Profiles
CREATE TABLE IF NOT EXISTS public.host_profiles (
    host_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    slug TEXT UNIQUE NOT NULL,
    display_name TEXT,
    tagline TEXT DEFAULT '',
    bio TEXT DEFAULT '',
    logo_url TEXT,
    banner_url TEXT,
    accent_color TEXT DEFAULT '#0f2b5c',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_host_profiles_slug ON public.host_profiles(slug);
ALTER TABLE public.host_profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read host_profiles" ON public.host_profiles;
CREATE POLICY "Public read host_profiles" ON public.host_profiles FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Hosts manage own storefront" ON public.host_profiles;
CREATE POLICY "Hosts manage own storefront" ON public.host_profiles
    FOR ALL TO authenticated USING (auth.uid() = host_id) WITH CHECK (auth.uid() = host_id);

-- 2. Email Subscribers & Opt-Out
CREATE TABLE IF NOT EXISTS public.email_subscribers (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    name TEXT DEFAULT '',
    consent BOOLEAN NOT NULL DEFAULT TRUE,
    opt_out_token TEXT UNIQUE NOT NULL,
    unsubscribed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(host_id, email)
);

ALTER TABLE public.email_subscribers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts view own subscribers" ON public.email_subscribers;
CREATE POLICY "Hosts view own subscribers" ON public.email_subscribers
    FOR SELECT TO authenticated USING (auth.uid() = host_id);

-- 3. Email Broadcasts
CREATE TABLE IF NOT EXISTS public.email_broadcasts (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    target_type TEXT DEFAULT 'subscribers',
    target_id TEXT,
    subject TEXT NOT NULL,
    body_html TEXT NOT NULL,
    sent_count INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.email_broadcasts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts view own broadcasts" ON public.email_broadcasts;
CREATE POLICY "Hosts view own broadcasts" ON public.email_broadcasts
    FOR ALL TO authenticated USING (auth.uid() = host_id) WITH CHECK (auth.uid() = host_id);

-- 4. Idempotent Event Reminders (24h / 1h)
CREATE TABLE IF NOT EXISTS public.email_reminders (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    recipient_email TEXT NOT NULL,
    reminder_type TEXT NOT NULL, -- '24h' | '1h'
    sent_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(event_id, recipient_email, reminder_type)
);

ALTER TABLE public.email_reminders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts view reminders for own events" ON public.email_reminders;
CREATE POLICY "Hosts view reminders for own events" ON public.email_reminders
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = email_reminders.event_id AND e.host_id = auth.uid()));

-- 5. Referrals / Affiliates
CREATE TABLE IF NOT EXISTS public.referrals (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    referrer_code TEXT UNIQUE NOT NULL,
    referrer_name TEXT NOT NULL,
    referrer_email TEXT,
    commission_percent NUMERIC NOT NULL DEFAULT 10,
    clicks INT NOT NULL DEFAULT 0,
    conversions INT NOT NULL DEFAULT 0,
    earned_kobo BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts manage own referrals" ON public.referrals;
CREATE POLICY "Hosts manage own referrals" ON public.referrals
    FOR ALL TO authenticated USING (auth.uid() = host_id) WITH CHECK (auth.uid() = host_id);

-- 6. Analytics Events
CREATE TABLE IF NOT EXISTS public.analytics_events (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    item_type TEXT,
    item_id TEXT,
    amount_kobo BIGINT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analytics_host_id ON public.analytics_events(host_id);
ALTER TABLE public.analytics_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts view own analytics" ON public.analytics_events;
CREATE POLICY "Hosts view own analytics" ON public.analytics_events
    FOR SELECT TO authenticated USING (auth.uid() = host_id);
