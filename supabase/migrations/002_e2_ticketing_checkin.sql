-- ============================================================================
-- Rimostage Migration 002 (E2): Ticketing, Tiers, Registrations, Waitlist & Check-In
-- Safe & idempotent: uses IF NOT EXISTS and DROP POLICY IF EXISTS.
-- ============================================================================

-- 1. Custom registration questions on events
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS registration_questions JSONB DEFAULT '[]'::jsonb;

-- 2. Ticket Tiers per event
CREATE TABLE IF NOT EXISTS public.ticket_tiers (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    price_kobo BIGINT NOT NULL DEFAULT 0,
    quantity INT NOT NULL DEFAULT 100,
    quantity_sold INT NOT NULL DEFAULT 0,
    per_person_limit INT NOT NULL DEFAULT 5,
    sale_start TIMESTAMPTZ,
    sale_end TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ticket_tiers_event_id ON public.ticket_tiers(event_id);

ALTER TABLE public.ticket_tiers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read active ticket_tiers" ON public.ticket_tiers;
CREATE POLICY "Public read active ticket_tiers" ON public.ticket_tiers
    FOR SELECT TO anon, authenticated USING (is_active = TRUE);

DROP POLICY IF EXISTS "Hosts manage own event ticket_tiers" ON public.ticket_tiers;
CREATE POLICY "Hosts manage own event ticket_tiers" ON public.ticket_tiers
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = ticket_tiers.event_id AND e.host_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.events e WHERE e.id = ticket_tiers.event_id AND e.host_id = auth.uid()));

-- 3. Registrations (custom question answers per checkout)
CREATE TABLE IF NOT EXISTS public.registrations (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    tier_id UUID REFERENCES public.ticket_tiers(id) ON DELETE SET NULL,
    buyer_name TEXT NOT NULL,
    buyer_email TEXT NOT NULL,
    answers JSONB DEFAULT '{}'::jsonb,
    reference TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_registrations_event_id ON public.registrations(event_id);

ALTER TABLE public.registrations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Hosts view registrations for own events" ON public.registrations;
CREATE POLICY "Hosts view registrations for own events" ON public.registrations
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = registrations.event_id AND e.host_id = auth.uid()));

-- 4. Waitlist
CREATE TABLE IF NOT EXISTS public.waitlist (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    tier_id UUID REFERENCES public.ticket_tiers(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    notified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_waitlist_event_id ON public.waitlist(event_id);

ALTER TABLE public.waitlist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Hosts view waitlist for own events" ON public.waitlist;
CREATE POLICY "Hosts view waitlist for own events" ON public.waitlist
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = waitlist.event_id AND e.host_id = auth.uid()));

-- 5. Extend tickets table safely with QR, event/tier refs, online join_token, and check-in fields
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS event_id UUID REFERENCES public.events(id) ON DELETE SET NULL;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS tier_id UUID REFERENCES public.ticket_tiers(id) ON DELETE SET NULL;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS tier_name TEXT;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS qr_code TEXT;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS join_token TEXT;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS checked_in_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS transferred_from TEXT;

CREATE INDEX IF NOT EXISTS idx_tickets_event_id ON public.tickets(event_id);
CREATE INDEX IF NOT EXISTS idx_tickets_qr_code ON public.tickets(qr_code);
CREATE INDEX IF NOT EXISTS idx_tickets_join_token ON public.tickets(join_token);
