-- Phase 4 Migration: Payments and Access Control (Paystack)
-- Extends payments, adds access_grants, price_kobo tracking, access checking function, and RLS

-- 1. Extend payments table for generic items (courses, sessions, replays, video lessons)
ALTER TABLE public.payments
    ALTER COLUMN course_id DROP NOT NULL;

ALTER TABLE public.payments
    ADD COLUMN IF NOT EXISTS item_type TEXT DEFAULT 'course' CHECK (item_type IN ('course', 'session', 'recording', 'course_video')),
    ADD COLUMN IF NOT EXISTS item_id UUID,
    ADD COLUMN IF NOT EXISTS amount_kobo BIGINT DEFAULT 0 NOT NULL,
    ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS channel TEXT,
    ADD COLUMN IF NOT EXISTS customer_email TEXT,
    ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS refund_reason TEXT,
    ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;

-- Update status check constraint to include 'refunded' and 'abandoned'
ALTER TABLE public.payments
    DROP CONSTRAINT IF EXISTS payments_status_check;

ALTER TABLE public.payments
    ADD CONSTRAINT payments_status_check
    CHECK (status IN ('pending', 'success', 'failed', 'refunded', 'abandoned'));

-- Populate item_id from existing course_id for past records
UPDATE public.payments
SET item_id = course_id,
    amount_kobo = (COALESCE(amount, 0) * 100)::BIGINT
WHERE item_id IS NULL AND course_id IS NOT NULL;

-- 2. Add price_kobo columns to content tables (storing integer kobo to eliminate float rounding errors)
ALTER TABLE public.courses
    ADD COLUMN IF NOT EXISTS price_kobo BIGINT DEFAULT 0 NOT NULL;

ALTER TABLE public.sessions
    ADD COLUMN IF NOT EXISTS price NUMERIC(10, 2) DEFAULT 0.00 NOT NULL,
    ADD COLUMN IF NOT EXISTS price_kobo BIGINT DEFAULT 0 NOT NULL;

ALTER TABLE public.recordings
    ADD COLUMN IF NOT EXISTS price_kobo BIGINT DEFAULT 0 NOT NULL;

ALTER TABLE public.course_videos
    ADD COLUMN IF NOT EXISTS price_kobo BIGINT DEFAULT 0 NOT NULL;

-- Backfill price_kobo from existing price columns
UPDATE public.courses SET price_kobo = (COALESCE(price, 0) * 100)::BIGINT WHERE price_kobo = 0 AND price > 0;
UPDATE public.sessions SET price_kobo = (COALESCE(price, 0) * 100)::BIGINT WHERE price_kobo = 0 AND price > 0;
UPDATE public.recordings SET price_kobo = (COALESCE(price, 0) * 100)::BIGINT WHERE price_kobo = 0 AND price > 0;
UPDATE public.course_videos SET price_kobo = (COALESCE(price, 0) * 100)::BIGINT WHERE price_kobo = 0 AND price > 0;

-- 3. Create access_grants table (source of truth for granted student access)
CREATE TABLE IF NOT EXISTS public.access_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    item_type TEXT NOT NULL CHECK (item_type IN ('course', 'session', 'recording', 'course_video')),
    item_id UUID NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('free_enrollment', 'purchase', 'course_bundle', 'manual_grant')),
    payment_id UUID REFERENCES public.payments(id) ON DELETE SET NULL,
    is_revoked BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

-- Partial unique index ensuring only one active grant per user per item
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_grant
ON public.access_grants (user_id, item_type, item_id)
WHERE is_revoked = false;

CREATE INDEX IF NOT EXISTS idx_access_grants_user_id ON public.access_grants(user_id);
CREATE INDEX IF NOT EXISTS idx_access_grants_item ON public.access_grants(item_type, item_id);
CREATE INDEX IF NOT EXISTS idx_payments_reference ON public.payments(reference);

-- 4. Centralized Access Verification Function
CREATE OR REPLACE FUNCTION public.has_access(
    p_user_id UUID,
    p_item_type TEXT,
    p_item_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
    v_parent_course_id UUID;
    v_price_kobo BIGINT;
    v_is_published BOOLEAN;
BEGIN
    IF p_user_id IS NULL OR p_item_id IS NULL THEN
        RETURN false;
    END IF;

    -- CASE 1: Course Access
    IF p_item_type = 'course' THEN
        -- Host always has access to their own course
        IF EXISTS (SELECT 1 FROM public.courses WHERE id = p_item_id AND host_id = p_user_id) THEN
            RETURN true;
        END IF;

        -- Direct active access grant
        IF EXISTS (
            SELECT 1 FROM public.access_grants
            WHERE user_id = p_user_id AND item_type = 'course' AND item_id = p_item_id AND is_revoked = false
        ) THEN
            RETURN true;
        END IF;

        -- Free course enrollment check
        SELECT price_kobo INTO v_price_kobo FROM public.courses WHERE id = p_item_id;
        IF (v_price_kobo IS NOT NULL AND v_price_kobo = 0) AND EXISTS (
            SELECT 1 FROM public.enrollments WHERE course_id = p_item_id AND student_id = p_user_id
        ) THEN
            RETURN true;
        END IF;

        RETURN false;

    -- CASE 2: Live Session Access
    ELSIF p_item_type = 'session' THEN
        -- Check if user is the course host
        SELECT s.course_id, s.price_kobo INTO v_parent_course_id, v_price_kobo
        FROM public.sessions s WHERE s.id = p_item_id;

        IF v_parent_course_id IS NULL THEN
            RETURN false;
        END IF;

        IF EXISTS (SELECT 1 FROM public.courses WHERE id = v_parent_course_id AND host_id = p_user_id) THEN
            RETURN true;
        END IF;

        -- Direct active session grant
        IF EXISTS (
            SELECT 1 FROM public.access_grants
            WHERE user_id = p_user_id AND item_type = 'session' AND item_id = p_item_id AND is_revoked = false
        ) THEN
            RETURN true;
        END IF;

        -- Umbrella Course Grant: Buying the course unlocks all sessions
        IF public.has_access(p_user_id, 'course', v_parent_course_id) THEN
            RETURN true;
        END IF;

        -- Free session in enrolled course
        IF v_price_kobo = 0 AND EXISTS (
            SELECT 1 FROM public.enrollments WHERE course_id = v_parent_course_id AND student_id = p_user_id
        ) THEN
            RETURN true;
        END IF;

        RETURN false;

    -- CASE 3: Recording / Replay Access
    ELSIF p_item_type = 'recording' THEN
        SELECT s.course_id, r.price_kobo, r.is_published INTO v_parent_course_id, v_price_kobo, v_is_published
        FROM public.recordings r
        JOIN public.sessions s ON r.session_id = s.id
        WHERE r.id = p_item_id;

        IF v_parent_course_id IS NULL THEN
            RETURN false;
        END IF;

        -- Host check
        IF EXISTS (SELECT 1 FROM public.courses WHERE id = v_parent_course_id AND host_id = p_user_id) THEN
            RETURN true;
        END IF;

        -- Direct replay grant
        IF EXISTS (
            SELECT 1 FROM public.access_grants
            WHERE user_id = p_user_id AND item_type = 'recording' AND item_id = p_item_id AND is_revoked = false
        ) THEN
            RETURN true;
        END IF;

        -- Umbrella Course Grant
        IF public.has_access(p_user_id, 'course', v_parent_course_id) THEN
            RETURN true;
        END IF;

        -- Free published replay in enrolled course
        IF (v_is_published = true AND v_price_kobo = 0) AND EXISTS (
            SELECT 1 FROM public.enrollments WHERE course_id = v_parent_course_id AND student_id = p_user_id
        ) THEN
            RETURN true;
        END IF;

        RETURN false;

    -- CASE 4: Pre-recorded Course Video Lesson Access
    ELSIF p_item_type = 'course_video' THEN
        SELECT cv.course_id, cv.price_kobo, cv.is_published INTO v_parent_course_id, v_price_kobo, v_is_published
        FROM public.course_videos cv
        WHERE cv.id = p_item_id;

        IF v_parent_course_id IS NULL THEN
            RETURN false;
        END IF;

        -- Host check
        IF EXISTS (SELECT 1 FROM public.courses WHERE id = v_parent_course_id AND host_id = p_user_id) THEN
            RETURN true;
        END IF;

        -- Direct video lesson grant
        IF EXISTS (
            SELECT 1 FROM public.access_grants
            WHERE user_id = p_user_id AND item_type = 'course_video' AND item_id = p_item_id AND is_revoked = false
        ) THEN
            RETURN true;
        END IF;

        -- Umbrella Course Grant
        IF public.has_access(p_user_id, 'course', v_parent_course_id) THEN
            RETURN true;
        END IF;

        -- Free published lesson in enrolled course
        IF (v_is_published = true AND v_price_kobo = 0) AND EXISTS (
            SELECT 1 FROM public.enrollments WHERE course_id = v_parent_course_id AND student_id = p_user_id
        ) THEN
            RETURN true;
        END IF;

        RETURN false;
    END IF;

    RETURN false;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 5. Row Level Security for access_grants and payments
ALTER TABLE public.access_grants ENABLE ROW LEVEL SECURITY;

-- Students can read their own access grants
DROP POLICY IF EXISTS "Students can view own access grants" ON public.access_grants;
CREATE POLICY "Students can view own access grants"
    ON public.access_grants FOR SELECT
    TO authenticated
    USING (user_id = auth.uid());

-- Hosts can view access grants for their own content
DROP POLICY IF EXISTS "Hosts can view grants for their items" ON public.access_grants;
CREATE POLICY "Hosts can view grants for their items"
    ON public.access_grants FOR SELECT
    TO authenticated
    USING (
        (item_type = 'course' AND EXISTS (SELECT 1 FROM public.courses c WHERE c.id = item_id AND c.host_id = auth.uid()))
        OR
        (item_type = 'session' AND EXISTS (SELECT 1 FROM public.sessions s JOIN public.courses c ON s.course_id = c.id WHERE s.id = item_id AND c.host_id = auth.uid()))
        OR
        (item_type = 'recording' AND EXISTS (SELECT 1 FROM public.recordings r JOIN public.sessions s ON r.session_id = s.id JOIN public.courses c ON s.course_id = c.id WHERE r.id = item_id AND c.host_id = auth.uid()))
        OR
        (item_type = 'course_video' AND EXISTS (SELECT 1 FROM public.course_videos cv JOIN public.courses c ON cv.course_id = c.id WHERE cv.id = item_id AND c.host_id = auth.uid()))
    );

-- Update RLS policies on payments
DROP POLICY IF EXISTS "Allow user to read their own payments" ON public.payments;
DROP POLICY IF EXISTS "Users can view own payments" ON public.payments;
CREATE POLICY "Users can view own payments"
    ON public.payments FOR SELECT
    TO authenticated
    USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Hosts can view sales of their content" ON public.payments;
CREATE POLICY "Hosts can view sales of their content"
    ON public.payments FOR SELECT
    TO authenticated
    USING (
        (item_type = 'course' AND EXISTS (SELECT 1 FROM public.courses c WHERE c.id = item_id AND c.host_id = auth.uid()))
        OR
        (item_type = 'session' AND EXISTS (SELECT 1 FROM public.sessions s JOIN public.courses c ON s.course_id = c.id WHERE s.id = item_id AND c.host_id = auth.uid()))
        OR
        (item_type = 'recording' AND EXISTS (SELECT 1 FROM public.recordings r JOIN public.sessions s ON r.session_id = s.id JOIN public.courses c ON s.course_id = c.id WHERE r.id = item_id AND c.host_id = auth.uid()))
        OR
        (item_type = 'course_video' AND EXISTS (SELECT 1 FROM public.course_videos cv JOIN public.courses c ON cv.course_id = c.id WHERE cv.id = item_id AND c.host_id = auth.uid()))
    );
