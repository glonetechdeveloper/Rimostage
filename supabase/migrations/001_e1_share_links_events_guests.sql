-- ============================================================================
-- Rimostage Migration 001 (E1): Share Links, Events, Event Types & Guests
-- Safe & idempotent: uses IF NOT EXISTS and DROP POLICY IF EXISTS.
-- ============================================================================

-- 1. Event Types lookup table
CREATE TABLE IF NOT EXISTS public.event_types (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    requires_account BOOLEAN NOT NULL DEFAULT FALSE,
    is_ticketed BOOLEAN NOT NULL DEFAULT FALSE,
    is_physical BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.event_types (code, label, requires_account, is_ticketed, is_physical) VALUES
    ('free_online', 'Free Online Event / Meeting', FALSE, FALSE, FALSE),
    ('paid_online', 'Paid Online Event', FALSE, TRUE, FALSE),
    ('physical', 'Physical Event', FALSE, TRUE, TRUE),
    ('hybrid', 'Hybrid Event (In-Person + Online)', FALSE, TRUE, TRUE),
    ('cohort', 'Cohort Program', TRUE, TRUE, FALSE),
    ('instant_meeting', 'Instant Meeting', FALSE, FALSE, FALSE)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.event_types ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read event_types" ON public.event_types;
CREATE POLICY "Public read event_types" ON public.event_types
    FOR SELECT TO anon, authenticated USING (true);

-- 2. Events table
CREATE TABLE IF NOT EXISTS public.events (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL DEFAULT 'free_online' REFERENCES public.event_types(code),
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    cover_image_url TEXT,
    starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ends_at TIMESTAMPTZ,
    timezone TEXT DEFAULT 'UTC',
    venue_name TEXT,
    venue_address TEXT,
    map_url TEXT,
    livekit_room_name TEXT UNIQUE,
    is_instant BOOLEAN DEFAULT FALSE,
    waiting_room BOOLEAN DEFAULT FALSE,
    is_locked BOOLEAN DEFAULT FALSE,
    passcode_hash TEXT,
    guest_chat_enabled BOOLEAN DEFAULT TRUE,
    max_attendees INT DEFAULT 100,
    record_enabled BOOLEAN DEFAULT TRUE,
    status TEXT DEFAULT 'published',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_events_host_id ON public.events(host_id);
CREATE INDEX IF NOT EXISTS idx_events_starts_at ON public.events(starts_at);

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read published events" ON public.events;
CREATE POLICY "Public read published events" ON public.events
    FOR SELECT TO anon, authenticated USING (status <> 'cancelled');

DROP POLICY IF EXISTS "Hosts manage own events" ON public.events;
CREATE POLICY "Hosts manage own events" ON public.events
    FOR ALL TO authenticated USING (auth.uid() = host_id) WITH CHECK (auth.uid() = host_id);

-- 3. Share Links table (short unguessable slugs for everything)
CREATE TABLE IF NOT EXISTS public.share_links (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    target_type TEXT NOT NULL, -- 'event', 'session', 'cohort', 'course', 'lesson', 'replay', 'ticket'
    target_id TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_share_links_slug ON public.share_links(slug);
CREATE INDEX IF NOT EXISTS idx_share_links_target ON public.share_links(target_type, target_id);

ALTER TABLE public.share_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Hosts view own share links" ON public.share_links;
CREATE POLICY "Hosts view own share links" ON public.share_links
    FOR SELECT TO authenticated USING (auth.uid() = created_by);

DROP POLICY IF EXISTS "Hosts manage own share links" ON public.share_links;
CREATE POLICY "Hosts manage own share links" ON public.share_links
    FOR ALL TO authenticated USING (auth.uid() = created_by) WITH CHECK (auth.uid() = created_by);

-- 4. Guests table (no direct guest DB access; all guest actions go through server.js)
CREATE TABLE IF NOT EXISTS public.guests (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    email TEXT,
    guest_token TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'admitted', -- 'waiting', 'admitted', 'promoted', 'removed'
    can_publish BOOLEAN NOT NULL DEFAULT FALSE,
    ip_hash TEXT,
    joined_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_guests_event_id ON public.guests(event_id);
CREATE INDEX IF NOT EXISTS idx_guests_token ON public.guests(guest_token);

ALTER TABLE public.guests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Hosts view guests for own events" ON public.guests;
CREATE POLICY "Hosts view guests for own events" ON public.guests
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = guests.event_id AND e.host_id = auth.uid()));

-- 5. Add room control columns to existing sessions table safely
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS waiting_room BOOLEAN DEFAULT FALSE;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS is_locked BOOLEAN DEFAULT FALSE;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS passcode_hash TEXT;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS guest_chat_enabled BOOLEAN DEFAULT TRUE;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS max_attendees INT DEFAULT 100;
