-- Migration: Promo Codes and Private Meets Support (Phase 5-6 Extension)

-- 1. Extend sessions table with private meet fields
ALTER TABLE public.sessions
ADD COLUMN IF NOT EXISTS is_private BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS meet_code TEXT,
ADD COLUMN IF NOT EXISTS passkey TEXT;

CREATE INDEX IF NOT EXISTS idx_sessions_meet_code ON public.sessions(meet_code);

-- 2. Promo Codes Table
CREATE TABLE IF NOT EXISTS public.promo_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    creator_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    discount_percent INT NOT NULL CHECK (discount_percent > 0 AND discount_percent <= 100),
    max_uses INT NOT NULL DEFAULT 50,
    uses_count INT NOT NULL DEFAULT 0,
    applicable_course_id UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

-- Enable RLS
ALTER TABLE public.promo_codes ENABLE ROW LEVEL SECURITY;

-- Creators can manage their own promo codes
CREATE POLICY "Creators can view their promo codes"
    ON public.promo_codes FOR SELECT
    TO authenticated
    USING (creator_id = auth.uid());

CREATE POLICY "Creators can insert their promo codes"
    ON public.promo_codes FOR INSERT
    TO authenticated
    WITH CHECK (creator_id = auth.uid());

CREATE POLICY "Creators can update their promo codes"
    ON public.promo_codes FOR UPDATE
    TO authenticated
    USING (creator_id = auth.uid());

CREATE POLICY "Creators can delete their promo codes"
    ON public.promo_codes FOR DELETE
    TO authenticated
    USING (creator_id = auth.uid());

-- Allow anyone authenticated to validate active promo codes
CREATE POLICY "Authenticated users can query active promo codes for validation"
    ON public.promo_codes FOR SELECT
    TO authenticated
    USING (is_active = true AND (expires_at IS NULL OR expires_at > NOW()) AND uses_count < max_uses);
