-- ============================================================================
-- Rimostage Migration 005 (E5): Live Polls, Q&A Upvotes, Co-Hosts & Feedback
-- Safe & idempotent: uses IF NOT EXISTS and DROP POLICY IF EXISTS.
-- ============================================================================

-- 1. Live Polls
CREATE TABLE IF NOT EXISTS public.polls (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    room_id TEXT NOT NULL,
    question TEXT NOT NULL,
    options JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_polls_room_id ON public.polls(room_id);
ALTER TABLE public.polls ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read polls" ON public.polls;
CREATE POLICY "Public read polls" ON public.polls FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Authenticated create polls" ON public.polls;
CREATE POLICY "Authenticated create polls" ON public.polls FOR INSERT TO authenticated WITH CHECK (true);

-- 2. Poll Votes
CREATE TABLE IF NOT EXISTS public.poll_votes (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    poll_id UUID REFERENCES public.polls(id) ON DELETE CASCADE,
    voter_id TEXT NOT NULL,
    option_index INT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(poll_id, voter_id)
);

ALTER TABLE public.poll_votes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read poll_votes" ON public.poll_votes;
CREATE POLICY "Public read poll_votes" ON public.poll_votes FOR SELECT TO anon, authenticated USING (true);

-- 3. Live Q&A Questions with Upvotes
CREATE TABLE IF NOT EXISTS public.qa_questions (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    room_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    question_text TEXT NOT NULL,
    upvotes INT NOT NULL DEFAULT 0,
    upvoter_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_answered BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_qa_questions_room_id ON public.qa_questions(room_id);
ALTER TABLE public.qa_questions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read qa_questions" ON public.qa_questions;
CREATE POLICY "Public read qa_questions" ON public.qa_questions FOR SELECT TO anon, authenticated USING (true);

-- 4. Co-Hosts
CREATE TABLE IF NOT EXISTS public.cohosts (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    invite_token TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    email TEXT,
    status TEXT NOT NULL DEFAULT 'invited',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.cohosts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts manage cohosts for own events" ON public.cohosts;
CREATE POLICY "Hosts manage cohosts for own events" ON public.cohosts
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = cohosts.event_id AND e.host_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.events e WHERE e.id = cohosts.event_id AND e.host_id = auth.uid()));

-- 5. Post-Event Feedback
CREATE TABLE IF NOT EXISTS public.event_feedback (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id TEXT NOT NULL,
    respondent_name TEXT DEFAULT 'Attendee',
    rating INT NOT NULL DEFAULT 5,
    comment TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.event_feedback ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read event_feedback" ON public.event_feedback;
CREATE POLICY "Public read event_feedback" ON public.event_feedback FOR SELECT TO authenticated USING (true);
