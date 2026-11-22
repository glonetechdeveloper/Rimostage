-- Migration: Cohorts, Inner Circles & Recurring Spaces (Phase 5-6 Extension)

-- 1. Main Cohorts & Spaces Table
CREATE TABLE IF NOT EXISTS public.cohorts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    host_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    title TEXT NOT NULL,
    slug TEXT,
    description TEXT,
    category TEXT NOT NULL DEFAULT 'cohort', -- 'cohort', 'inner_circle', 'mastermind', 'bootcamp', 'private_space'
    cadence TEXT NOT NULL DEFAULT 'monthly', -- 'monthly', 'weekly', 'quarterly', 'one_time', 'free'
    duration_weeks INT NOT NULL DEFAULT 4,   -- Duration set manually (e.g. 1 week, 4 weeks, 6 weeks, ongoing)
    price_kobo BIGINT NOT NULL DEFAULT 0,    -- 0 for free, or integer kobo (e.g. 1500000 = ₦15,000)
    max_members INT DEFAULT 50,              -- Member cap / capacity
    waitlist_enabled BOOLEAN DEFAULT true,   -- Enable waitlist for next month/cohort
    is_private BOOLEAN DEFAULT false,        -- Private / invite-only
    passkey TEXT,                            -- Optional access passkey if private
    livekit_room_name TEXT,                  -- Dedicated live room for the cohort
    start_date TIMESTAMPTZ,
    end_date TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cohorts_host ON public.cohorts(host_id);
CREATE INDEX IF NOT EXISTS idx_cohorts_category ON public.cohorts(category);

-- 2. Cohort Members and Waitlist Table
CREATE TABLE IF NOT EXISTS public.cohort_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE NOT NULL,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    user_email TEXT,
    user_name TEXT,
    status TEXT NOT NULL DEFAULT 'active', -- 'active' (enrolled/paid), 'waitlist' (waiting for next cohort/cycle), 'expired'
    paid_amount_kobo BIGINT DEFAULT 0,
    payment_reference TEXT,
    cycle_start TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()),
    cycle_end TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    CONSTRAINT unique_cohort_member UNIQUE (cohort_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_cohort_members_cohort ON public.cohort_members(cohort_id);
CREATE INDEX IF NOT EXISTS idx_cohort_members_user ON public.cohort_members(user_id);
CREATE INDEX IF NOT EXISTS idx_cohort_members_status ON public.cohort_members(status);

-- 3. Cohort Announcements / Community Updates Table
CREATE TABLE IF NOT EXISTS public.cohort_announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE NOT NULL,
    author_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    pinned BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

-- 4. Cohort Scheduled Live Stages Table
CREATE TABLE IF NOT EXISTS public.cohort_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cohort_id UUID REFERENCES public.cohorts(id) ON DELETE CASCADE NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    scheduled_at TIMESTAMPTZ NOT NULL,
    duration_minutes INT DEFAULT 60,
    livekit_room_name TEXT,
    status TEXT DEFAULT 'scheduled', -- 'scheduled', 'live', 'completed'
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

-- 5. Enable Row Level Security (RLS)
ALTER TABLE public.cohorts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cohort_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cohort_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cohort_sessions ENABLE ROW LEVEL SECURITY;

-- 6. RLS Policies for Cohorts
DROP POLICY IF EXISTS "Public cohorts viewable by all" ON public.cohorts;
CREATE POLICY "Public cohorts viewable by all" ON public.cohorts
    FOR SELECT USING (is_private = false OR host_id = auth.uid());

DROP POLICY IF EXISTS "Hosts can insert cohorts" ON public.cohorts;
CREATE POLICY "Hosts can insert cohorts" ON public.cohorts
    FOR INSERT TO authenticated WITH CHECK (host_id = auth.uid());

DROP POLICY IF EXISTS "Hosts can update cohorts" ON public.cohorts;
CREATE POLICY "Hosts can update cohorts" ON public.cohorts
    FOR UPDATE TO authenticated USING (host_id = auth.uid());

DROP POLICY IF EXISTS "Hosts can delete cohorts" ON public.cohorts;
CREATE POLICY "Hosts can delete cohorts" ON public.cohorts
    FOR DELETE TO authenticated USING (host_id = auth.uid());

-- 7. RLS Policies for Cohort Members
DROP POLICY IF EXISTS "Members viewable by host and member" ON public.cohort_members;
CREATE POLICY "Members viewable by host and member" ON public.cohort_members
    FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR cohort_id IN (SELECT id FROM public.cohorts WHERE host_id = auth.uid()));

DROP POLICY IF EXISTS "Users can join cohort or waitlist" ON public.cohort_members;
CREATE POLICY "Users can join cohort or waitlist" ON public.cohort_members
    FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Hosts can update member status" ON public.cohort_members;
CREATE POLICY "Hosts can update member status" ON public.cohort_members
    FOR UPDATE TO authenticated
    USING (cohort_id IN (SELECT id FROM public.cohorts WHERE host_id = auth.uid()));

-- 8. RLS Policies for Announcements
DROP POLICY IF EXISTS "Announcements viewable by enrolled members and host" ON public.cohort_announcements;
CREATE POLICY "Announcements viewable by enrolled members and host" ON public.cohort_announcements
    FOR SELECT TO authenticated
    USING (
        cohort_id IN (SELECT id FROM public.cohorts WHERE host_id = auth.uid()) OR
        cohort_id IN (SELECT cohort_id FROM public.cohort_members WHERE user_id = auth.uid() AND status = 'active')
    );

DROP POLICY IF EXISTS "Hosts can insert announcements" ON public.cohort_announcements;
CREATE POLICY "Hosts can insert announcements" ON public.cohort_announcements
    FOR INSERT TO authenticated WITH CHECK (author_id = auth.uid());

-- 9. RLS Policies for Cohort Sessions
DROP POLICY IF EXISTS "Sessions viewable by enrolled members and host" ON public.cohort_sessions;
CREATE POLICY "Sessions viewable by enrolled members and host" ON public.cohort_sessions
    FOR SELECT TO authenticated
    USING (
        cohort_id IN (SELECT id FROM public.cohorts WHERE host_id = auth.uid()) OR
        cohort_id IN (SELECT cohort_id FROM public.cohort_members WHERE user_id = auth.uid() AND status = 'active')
    );

DROP POLICY IF EXISTS "Hosts can manage sessions" ON public.cohort_sessions;
CREATE POLICY "Hosts can manage sessions" ON public.cohort_sessions
    FOR ALL TO authenticated USING (cohort_id IN (SELECT id FROM public.cohorts WHERE host_id = auth.uid()));
