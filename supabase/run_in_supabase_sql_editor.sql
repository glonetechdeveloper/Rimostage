-- Rimostage Initial Schema Migration
-- Defines profiles, courses, sessions, enrollments, notes, resources, messages, recordings, payments
-- Enforces Row Level Security (RLS) and automatic profile provisioning

-- 1. PROFILES TABLE
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    full_name TEXT,
    role TEXT NOT NULL CHECK (role IN ('host', 'student')),
    avatar_url TEXT,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

-- Enable RLS on profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow public read access to profiles"
    ON public.profiles FOR SELECT
    TO authenticated
    USING (true);

CREATE POLICY "Allow users to insert their own profile"
    ON public.profiles FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = id);

CREATE POLICY "Allow users to update their own profile"
    ON public.profiles FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- 2. COURSES TABLE
CREATE TABLE IF NOT EXISTS public.courses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    host_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    price NUMERIC(10, 2) DEFAULT 0.00 NOT NULL,
    thumbnail_url TEXT,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow authenticated users to read courses"
    ON public.courses FOR SELECT
    TO authenticated
    USING (true);

CREATE POLICY "Allow hosts to create courses"
    ON public.courses FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = host_id AND
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role = 'host'
        )
    );

CREATE POLICY "Allow hosts to update their own courses"
    ON public.courses FOR UPDATE
    TO authenticated
    USING (auth.uid() = host_id)
    WITH CHECK (auth.uid() = host_id);

CREATE POLICY "Allow hosts to delete their own courses"
    ON public.courses FOR DELETE
    TO authenticated
    USING (auth.uid() = host_id);

-- 3. SESSIONS TABLE
CREATE TABLE IF NOT EXISTS public.sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    scheduled_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'ended')),
    record_enabled BOOLEAN DEFAULT true NOT NULL,
    livekit_room_name TEXT UNIQUE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow authenticated users to read sessions"
    ON public.sessions FOR SELECT
    TO authenticated
    USING (true);

CREATE POLICY "Allow course host to insert sessions"
    ON public.sessions FOR INSERT
    TO authenticated
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.courses
            WHERE id = course_id AND host_id = auth.uid()
        )
    );

CREATE POLICY "Allow course host to update sessions"
    ON public.sessions FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.courses
            WHERE id = course_id AND host_id = auth.uid()
        )
    );

CREATE POLICY "Allow course host to delete sessions"
    ON public.sessions FOR DELETE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.courses
            WHERE id = course_id AND host_id = auth.uid()
        )
    );

-- 4. ENROLLMENTS TABLE
CREATE TABLE IF NOT EXISTS public.enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    enrolled_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    UNIQUE (student_id, course_id)
);

ALTER TABLE public.enrollments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow users to read their own enrollments or course host read"
    ON public.enrollments FOR SELECT
    TO authenticated
    USING (
        student_id = auth.uid() OR
        EXISTS (
            SELECT 1 FROM public.courses
            WHERE id = course_id AND host_id = auth.uid()
        )
    );

CREATE POLICY "Allow students to enroll themselves"
    ON public.enrollments FOR INSERT
    TO authenticated
    WITH CHECK (student_id = auth.uid());

-- 5. NOTES TABLE
CREATE TABLE IF NOT EXISTS public.notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    session_id UUID REFERENCES public.sessions(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow enrolled students or host to read notes"
    ON public.notes FOR SELECT
    TO authenticated
    USING (
        created_by = auth.uid() OR
        EXISTS (
            SELECT 1 FROM public.courses
            WHERE id = course_id AND host_id = auth.uid()
        ) OR
        EXISTS (
            SELECT 1 FROM public.enrollments
            WHERE course_id = notes.course_id AND student_id = auth.uid()
        )
    );

CREATE POLICY "Allow course host to manage notes"
    ON public.notes FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.courses
            WHERE id = course_id AND host_id = auth.uid()
        )
    );

-- 6. RESOURCES TABLE
CREATE TABLE IF NOT EXISTS public.resources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    session_id UUID REFERENCES public.sessions(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'link' CHECK (type IN ('pdf', 'image', 'link', 'doc')),
    created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow enrolled students or host to read resources"
    ON public.resources FOR SELECT
    TO authenticated
    USING (
        created_by = auth.uid() OR
        EXISTS (
            SELECT 1 FROM public.courses
            WHERE id = course_id AND host_id = auth.uid()
        ) OR
        EXISTS (
            SELECT 1 FROM public.enrollments
            WHERE course_id = resources.course_id AND student_id = auth.uid()
        )
    );

CREATE POLICY "Allow course host to manage resources"
    ON public.resources FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.courses
            WHERE id = course_id AND host_id = auth.uid()
        )
    );

-- 7. MESSAGES TABLE
CREATE TABLE IF NOT EXISTS public.messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    sender_name TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow participants to read messages"
    ON public.messages FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.sessions s
            JOIN public.courses c ON s.course_id = c.id
            LEFT JOIN public.enrollments e ON e.course_id = c.id
            WHERE s.id = messages.session_id
              AND (c.host_id = auth.uid() OR e.student_id = auth.uid())
        )
    );

CREATE POLICY "Allow participants to insert messages"
    ON public.messages FOR INSERT
    TO authenticated
    WITH CHECK (
        sender_id = auth.uid() AND
        EXISTS (
            SELECT 1 FROM public.sessions s
            JOIN public.courses c ON s.course_id = c.id
            LEFT JOIN public.enrollments e ON e.course_id = c.id
            WHERE s.id = messages.session_id
              AND (c.host_id = auth.uid() OR e.student_id = auth.uid())
        )
    );

-- 8. RECORDINGS TABLE (Future Mux phase placeholder)
CREATE TABLE IF NOT EXISTS public.recordings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
    mux_playback_id TEXT,
    mux_asset_id TEXT,
    duration_seconds INTEGER,
    status TEXT DEFAULT 'processing',
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

ALTER TABLE public.recordings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow read recordings for course members"
    ON public.recordings FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.sessions s
            JOIN public.courses c ON s.course_id = c.id
            LEFT JOIN public.enrollments e ON e.course_id = c.id
            WHERE s.id = recordings.session_id
              AND (c.host_id = auth.uid() OR e.student_id = auth.uid())
        )
    );

-- 9. PAYMENTS TABLE (Future Paystack phase placeholder)
CREATE TABLE IF NOT EXISTS public.payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    amount NUMERIC(10, 2) NOT NULL,
    currency TEXT DEFAULT 'NGN',
    reference TEXT UNIQUE NOT NULL,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed')),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow user to read their own payments"
    ON public.payments FOR SELECT
    TO authenticated
    USING (user_id = auth.uid());

-- 10. AUTH TRIGGER FOR AUTO PROFILES CREATION
-- Automatically creates a profile record when a user signs up with Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.profiles (id, email, full_name, role)
    VALUES (
        new.id,
        new.email,
        COALESCE(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
        COALESCE(new.raw_user_meta_data->>'role', 'student')
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Drop trigger if exists and recreate
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
-- Phase 3 Migration: Recordings, LiveKit Egress & Course Videos
-- Extends sessions & recordings, adds course_videos table with RLS

-- 1. Extend sessions table with egress_id
ALTER TABLE public.sessions
    ADD COLUMN IF NOT EXISTS egress_id TEXT;

-- 2. Extend recordings table
ALTER TABLE public.recordings
    ADD COLUMN IF NOT EXISTS title TEXT,
    ADD COLUMN IF NOT EXISTS is_published BOOLEAN DEFAULT false NOT NULL,
    ADD COLUMN IF NOT EXISTS price NUMERIC(10, 2) DEFAULT 0.00 NOT NULL,
    ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'NGN' NOT NULL,
    ADD COLUMN IF NOT EXISTS error_message TEXT;

-- Update RLS policies for recordings to ensure host can manage and students can view published
DROP POLICY IF EXISTS "Allow read recordings for course members" ON public.recordings;
DROP POLICY IF EXISTS "Allow hosts to manage recordings" ON public.recordings;

-- Hosts can manage recordings of sessions in their courses
CREATE POLICY "Allow hosts to manage recordings"
    ON public.recordings FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.sessions s
            JOIN public.courses c ON s.course_id = c.id
            WHERE s.id = recordings.session_id AND c.host_id = auth.uid()
        )
    );

-- Enrolled students can view published recordings
CREATE POLICY "Allow enrolled students to view published recordings"
    ON public.recordings FOR SELECT
    TO authenticated
    USING (
        is_published = true AND
        EXISTS (
            SELECT 1 FROM public.sessions s
            JOIN public.enrollments e ON e.course_id = s.course_id
            WHERE s.id = recordings.session_id AND e.student_id = auth.uid()
        )
    );

-- 3. Create course_videos table for pre-recorded lessons
CREATE TABLE IF NOT EXISTS public.course_videos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    lesson_number INTEGER DEFAULT 1 NOT NULL,
    position INTEGER DEFAULT 1 NOT NULL,
    mux_asset_id TEXT,
    mux_playback_id TEXT,
    mux_upload_id TEXT,
    duration_seconds INTEGER,
    status TEXT DEFAULT 'uploading' CHECK (status IN ('uploading', 'processing', 'ready', 'failed')),
    is_published BOOLEAN DEFAULT false NOT NULL,
    price NUMERIC(10, 2) DEFAULT 0.00 NOT NULL,
    currency TEXT DEFAULT 'NGN' NOT NULL,
    error_message TEXT,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

ALTER TABLE public.course_videos ENABLE ROW LEVEL SECURITY;

-- Host can manage videos for courses they host
CREATE POLICY "Allow hosts to manage course videos"
    ON public.course_videos FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.courses c
            WHERE c.id = course_videos.course_id AND c.host_id = auth.uid()
        )
    );

-- Enrolled students can view published course videos
CREATE POLICY "Allow enrolled students to view published course videos"
    ON public.course_videos FOR SELECT
    TO authenticated
    USING (
        is_published = true AND
        EXISTS (
            SELECT 1 FROM public.enrollments e
            WHERE e.course_id = course_videos.course_id AND e.student_id = auth.uid()
        )
    );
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


-- ==============================================================================
-- Migration: Cohorts, Inner Circles & Recurring Spaces (Phase 5-6 Extension)
-- ==============================================================================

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


-- =========================================================
-- PHASE 7: UNIFIED WALLET & FINANCIAL LEDGER SYSTEM
-- Synchronized for both Learners (Students) and Hosts
-- =========================================================

-- 1. Wallets Table
CREATE TABLE IF NOT EXISTS public.wallets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE UNIQUE,
    balance_kobo BIGINT DEFAULT 0 NOT NULL CHECK (balance_kobo >= 0),
    currency TEXT DEFAULT 'NGN' NOT NULL,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wallets_user ON public.wallets(user_id);

-- 2. Wallet Transactions (Double-Entry Ledger)
CREATE TABLE IF NOT EXISTS public.wallet_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet_id UUID REFERENCES public.wallets(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('deposit', 'withdrawal', 'purchase', 'earning', 'payout', 'refund')),
    amount_kobo BIGINT NOT NULL,
    fee_kobo BIGINT DEFAULT 0 NOT NULL,
    balance_after_kobo BIGINT,
    status TEXT DEFAULT 'completed' CHECK (status IN ('pending', 'completed', 'failed', 'reversed')),
    reference TEXT,
    description TEXT,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_user ON public.wallet_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_wallet ON public.wallet_transactions(wallet_id);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_created ON public.wallet_transactions(created_at DESC);

-- 3. Payout Requests Table (Host / Learner Withdrawals)
CREATE TABLE IF NOT EXISTS public.payout_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    amount_kobo BIGINT NOT NULL CHECK (amount_kobo > 0),
    bank_name TEXT NOT NULL,
    account_number TEXT NOT NULL,
    account_name TEXT NOT NULL,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'paid')),
    admin_notes TEXT,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_payout_user ON public.payout_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_payout_status ON public.payout_requests(status);

-- Enable RLS on Wallets & Ledger
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;

-- Wallets RLS Policies
DROP POLICY IF EXISTS "Users can view their own wallet" ON public.wallets;
CREATE POLICY "Users can view their own wallet" ON public.wallets
    FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can update their own wallet" ON public.wallets;
CREATE POLICY "Users can update their own wallet" ON public.wallets
    FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can insert their own wallet" ON public.wallets;
CREATE POLICY "Users can insert their own wallet" ON public.wallets
    FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

-- Transactions RLS Policies
DROP POLICY IF EXISTS "Users can view their own transactions" ON public.wallet_transactions;
CREATE POLICY "Users can view their own transactions" ON public.wallet_transactions
    FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can insert transactions" ON public.wallet_transactions;
CREATE POLICY "Users can insert transactions" ON public.wallet_transactions
    FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

-- Payouts RLS Policies
DROP POLICY IF EXISTS "Users can view their own payouts" ON public.payout_requests;
CREATE POLICY "Users can view their own payouts" ON public.payout_requests
    FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can request payouts" ON public.payout_requests;
CREATE POLICY "Users can request payouts" ON public.payout_requests
    FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

-- Auto-provision Wallet on User Creation
CREATE OR REPLACE FUNCTION public.handle_user_wallet_provision()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.wallets (user_id, balance_kobo, currency)
    VALUES (NEW.id, 0, 'NGN')
    ON CONFLICT (user_id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_profile_created_create_wallet ON public.profiles;
CREATE TRIGGER on_profile_created_create_wallet
    AFTER INSERT ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.handle_user_wallet_provision();

-- Make sessions.course_id nullable so standalone meets never fail!
ALTER TABLE public.sessions ALTER COLUMN course_id DROP NOT NULL;

-- Schema migration columns for courses, sessions, and profiles:
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS banner_url TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bio TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS headline TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS account_bank TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS account_number TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS account_name TEXT;

ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS banner_url TEXT;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS price_kobo BIGINT DEFAULT 0;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'General';
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS level TEXT DEFAULT 'All Levels';
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS cohorts JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS modules JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS resources JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS published BOOLEAN DEFAULT true;

ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS creator_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS banner_url TEXT;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS price NUMERIC(10, 2) DEFAULT 0.00;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS price_kobo BIGINT DEFAULT 0;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS is_private BOOLEAN DEFAULT false;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS meet_code TEXT;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS passkey TEXT;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;

-- Cohorts customizations:
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS banner_url TEXT;
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS host_bio TEXT;
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS host_avatar_url TEXT;

-- Relax courses creation policy so any authenticated learner or host can publish/create courses
DROP POLICY IF EXISTS "Allow hosts to create courses" ON public.courses;
CREATE POLICY "Allow authenticated users to create courses" ON public.courses
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = host_id);

DROP POLICY IF EXISTS "Allow course host to insert sessions" ON public.sessions;
CREATE POLICY "Allow authenticated users to insert sessions" ON public.sessions
    FOR INSERT TO authenticated WITH CHECK (
        creator_id = auth.uid() OR
        course_id IS NULL OR
        EXISTS (
            SELECT 1 FROM public.courses WHERE id = course_id AND host_id = auth.uid()
        )
    );


-- ==========================================
-- COURSE REVIEWS & RATINGS TABLE
-- ==========================================
CREATE TABLE IF NOT EXISTS public.course_reviews (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    course_id UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    rating INT CHECK (rating >= 1 AND rating <= 5) NOT NULL,
    review_text TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(course_id, user_id)
);

ALTER TABLE public.course_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read course reviews" ON public.course_reviews;
CREATE POLICY "Anyone can read course reviews" ON public.course_reviews
    FOR SELECT TO public USING (true);

DROP POLICY IF EXISTS "Authenticated users can submit reviews" ON public.course_reviews;
CREATE POLICY "Authenticated users can submit reviews" ON public.course_reviews
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own reviews" ON public.course_reviews;
CREATE POLICY "Users can update own reviews" ON public.course_reviews
    FOR UPDATE TO authenticated USING (auth.uid() = user_id);

-- ==========================================
-- NOTIFICATIONS TABLE
-- ==========================================
CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    type TEXT NOT NULL, -- 'enrollment', 'payment', 'meet_reminder', 'cohort_update', 'announcement', 'wallet'
    title TEXT NOT NULL,
    body TEXT,
    is_read BOOLEAN DEFAULT false,
    link_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read own notifications" ON public.notifications;
CREATE POLICY "Users can read own notifications" ON public.notifications
    FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own notifications" ON public.notifications;
CREATE POLICY "Users can update own notifications" ON public.notifications
    FOR UPDATE TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Service or authenticated insert notifications" ON public.notifications;
CREATE POLICY "Service or authenticated insert notifications" ON public.notifications
    FOR INSERT TO authenticated WITH CHECK (true);

-- ==========================================
-- PROFILES & CREATOR CUSTOMIZATIONS (SELFANY COMPATIBILITY)
-- ==========================================
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bio TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS tagline TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url TEXT;

ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS banner_url TEXT;
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS gallery_images JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS event_format TEXT DEFAULT 'online';
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS venue_address TEXT;
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS host_bio TEXT;
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS host_avatar_url TEXT;

ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS banner_url TEXT;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS gallery_images JSONB DEFAULT '[]'::jsonb;

ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS banner_url TEXT;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS gallery_images JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS event_format TEXT DEFAULT 'online';
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS venue_address TEXT;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS max_tickets INT DEFAULT 100;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS tickets_sold INT DEFAULT 0;

-- ==========================================
-- EVENT & COHORT TICKETS TABLE
-- ==========================================
CREATE TABLE IF NOT EXISTS public.tickets (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    ticket_code TEXT UNIQUE NOT NULL,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    buyer_name TEXT,
    buyer_email TEXT,
    item_type TEXT NOT NULL, -- 'in_person_event', 'cohort', 'meet', 'course'
    item_id TEXT NOT NULL,
    item_title TEXT NOT NULL,
    event_format TEXT DEFAULT 'in_person',
    venue_address TEXT,
    scheduled_at TIMESTAMPTZ,
    quantity INT DEFAULT 1 NOT NULL,
    amount_kobo BIGINT DEFAULT 0 NOT NULL,
    reference TEXT NOT NULL,
    status TEXT DEFAULT 'valid' NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own tickets" ON public.tickets;
CREATE POLICY "Users can view their own tickets" ON public.tickets
    FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Authenticated users can create tickets" ON public.tickets;
CREATE POLICY "Authenticated users can create tickets" ON public.tickets
    FOR INSERT TO authenticated WITH CHECK (true);



-- ============================================================================
-- E1 MIGRATION: SHARE LINKS, EVENTS, EVENT TYPES & GUESTS
-- ============================================================================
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

CREATE TABLE IF NOT EXISTS public.share_links (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    target_type TEXT NOT NULL,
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

CREATE TABLE IF NOT EXISTS public.guests (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    email TEXT,
    guest_token TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'admitted',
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

ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS waiting_room BOOLEAN DEFAULT FALSE;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS is_locked BOOLEAN DEFAULT FALSE;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS passcode_hash TEXT;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS guest_chat_enabled BOOLEAN DEFAULT TRUE;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS max_attendees INT DEFAULT 100;


-- ============================================================================
-- E2 MIGRATION: TICKETING, TIERS, REGISTRATIONS, WAITLIST & CHECK-IN
-- ============================================================================
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS registration_questions JSONB DEFAULT '[]'::jsonb;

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


-- ============================================================================
-- E3 MIGRATION: SPLIT PAYOUTS, COUPONS, BUNDLES, SUBSCRIPTIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.platform_settings (
    key TEXT PRIMARY KEY,
    platform_fee_percent NUMERIC NOT NULL DEFAULT 10,
    platform_fee_fixed_kobo BIGINT NOT NULL DEFAULT 0,
    default_currency TEXT NOT NULL DEFAULT 'NGN',
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.platform_settings (key, platform_fee_percent, platform_fee_fixed_kobo, default_currency)
VALUES ('default', 10, 0, 'NGN')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read platform_settings" ON public.platform_settings;
CREATE POLICY "Public read platform_settings" ON public.platform_settings
    FOR SELECT TO anon, authenticated USING (true);

CREATE TABLE IF NOT EXISTS public.coupons (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    code TEXT UNIQUE NOT NULL,
    discount_type TEXT NOT NULL DEFAULT 'percentage',
    discount_value BIGINT NOT NULL DEFAULT 0,
    max_uses INT,
    used_count INT NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ,
    item_type TEXT,
    item_id TEXT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coupons_code ON public.coupons(code);
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts manage own coupons" ON public.coupons;
CREATE POLICY "Hosts manage own coupons" ON public.coupons
    FOR ALL TO authenticated USING (auth.uid() = host_id) WITH CHECK (auth.uid() = host_id);

CREATE TABLE IF NOT EXISTS public.bundles (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    price_kobo BIGINT NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'NGN',
    items JSONB DEFAULT '[]'::jsonb,
    is_pwyw BOOLEAN DEFAULT FALSE,
    min_price_kobo BIGINT DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.bundles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read active bundles" ON public.bundles;
CREATE POLICY "Public read active bundles" ON public.bundles
    FOR SELECT TO anon, authenticated USING (active = TRUE);
DROP POLICY IF EXISTS "Hosts manage own bundles" ON public.bundles;
CREATE POLICY "Hosts manage own bundles" ON public.bundles
    FOR ALL TO authenticated USING (auth.uid() = host_id) WITH CHECK (auth.uid() = host_id);

CREATE TABLE IF NOT EXISTS public.subscriptions (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    plan_name TEXT NOT NULL,
    interval TEXT NOT NULL DEFAULT 'monthly',
    amount_kobo BIGINT NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'NGN',
    paystack_plan_code TEXT,
    paystack_subscription_code TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    current_period_end TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id ON public.subscriptions(user_id);
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users view own subscriptions" ON public.subscriptions;
CREATE POLICY "Users view own subscriptions" ON public.subscriptions
    FOR SELECT TO authenticated USING (auth.uid() = user_id OR auth.uid() = host_id);

CREATE TABLE IF NOT EXISTS public.payouts (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    host_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    payment_id UUID,
    reference TEXT,
    gross_amount_kobo BIGINT NOT NULL DEFAULT 0,
    platform_fee_kobo BIGINT NOT NULL DEFAULT 0,
    processing_fee_kobo BIGINT NOT NULL DEFAULT 0,
    net_host_kobo BIGINT NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'NGN',
    fee_bearer TEXT NOT NULL DEFAULT 'host',
    subaccount_code TEXT,
    status TEXT NOT NULL DEFAULT 'settled',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payouts_host_id ON public.payouts(host_id);
ALTER TABLE public.payouts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts view own payouts" ON public.payouts;
CREATE POLICY "Hosts view own payouts" ON public.payouts
    FOR SELECT TO authenticated USING (auth.uid() = host_id);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS fee_bearer TEXT DEFAULT 'host';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS preferred_currency TEXT DEFAULT 'NGN';
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS discount_kobo BIGINT DEFAULT 0;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS platform_fee_kobo BIGINT DEFAULT 0;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS processing_fee_kobo BIGINT DEFAULT 0;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS fee_bearer TEXT DEFAULT 'host';


-- ============================================================================
-- E4 MIGRATION: COHORTS, SECTIONS, LESSONS, QUIZZES, PROGRESS & CERTIFICATES
-- ============================================================================
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS start_date TIMESTAMPTZ;
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS end_date TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.sections (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    course_id UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sections_course_id ON public.sections(course_id);
ALTER TABLE public.sections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read sections" ON public.sections;
CREATE POLICY "Public read sections" ON public.sections FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Hosts manage own course sections" ON public.sections;
CREATE POLICY "Hosts manage own course sections" ON public.sections
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = sections.course_id AND c.host_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = sections.course_id AND c.host_id = auth.uid()));

CREATE TABLE IF NOT EXISTS public.lessons (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    section_id UUID REFERENCES public.sections(id) ON DELETE CASCADE,
    course_id UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    lesson_type TEXT NOT NULL DEFAULT 'text',
    content_text TEXT DEFAULT '',
    file_url TEXT,
    video_id TEXT,
    session_id TEXT,
    unlock_at TIMESTAMPTZ,
    require_previous BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lessons_course_id ON public.lessons(course_id);
ALTER TABLE public.lessons ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read lessons metadata" ON public.lessons;
CREATE POLICY "Public read lessons metadata" ON public.lessons FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Hosts manage own lessons" ON public.lessons;
CREATE POLICY "Hosts manage own lessons" ON public.lessons
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = lessons.course_id AND c.host_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = lessons.course_id AND c.host_id = auth.uid()));

CREATE TABLE IF NOT EXISTS public.lesson_progress (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    course_id UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    lesson_id UUID REFERENCES public.lessons(id) ON DELETE CASCADE,
    completed BOOLEAN NOT NULL DEFAULT TRUE,
    completed_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id, lesson_id)
);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_course ON public.lesson_progress(user_id, course_id);
ALTER TABLE public.lesson_progress ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage own lesson progress" ON public.lesson_progress;
CREATE POLICY "Users manage own lesson progress" ON public.lesson_progress
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Hosts view student progress" ON public.lesson_progress;
CREATE POLICY "Hosts view student progress" ON public.lesson_progress
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = lesson_progress.course_id AND c.host_id = auth.uid()));

CREATE TABLE IF NOT EXISTS public.quizzes (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    course_id UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    lesson_id UUID REFERENCES public.lessons(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    questions JSONB NOT NULL DEFAULT '[]'::jsonb,
    passing_score INT NOT NULL DEFAULT 70,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read quizzes" ON public.quizzes;
CREATE POLICY "Public read quizzes" ON public.quizzes FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Hosts manage own quizzes" ON public.quizzes;
CREATE POLICY "Hosts manage own quizzes" ON public.quizzes
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = quizzes.course_id AND c.host_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = quizzes.course_id AND c.host_id = auth.uid()));

CREATE TABLE IF NOT EXISTS public.quiz_submissions (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    quiz_id UUID REFERENCES public.quizzes(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    answers JSONB DEFAULT '[]'::jsonb,
    score INT NOT NULL DEFAULT 0,
    passed BOOLEAN NOT NULL DEFAULT FALSE,
    submitted_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.quiz_submissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage own quiz submissions" ON public.quiz_submissions;
CREATE POLICY "Users manage own quiz submissions" ON public.quiz_submissions
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.assignments (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    course_id UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    lesson_id UUID REFERENCES public.lessons(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    instructions TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Authenticated read assignments" ON public.assignments;
CREATE POLICY "Authenticated read assignments" ON public.assignments FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Hosts manage own assignments" ON public.assignments;
CREATE POLICY "Hosts manage own assignments" ON public.assignments
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = assignments.course_id AND c.host_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = assignments.course_id AND c.host_id = auth.uid()));

CREATE TABLE IF NOT EXISTS public.assignment_submissions (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    assignment_id UUID REFERENCES public.assignments(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    submission_text TEXT DEFAULT '',
    submission_url TEXT,
    grade INT,
    feedback TEXT,
    status TEXT NOT NULL DEFAULT 'submitted',
    submitted_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.assignment_submissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage own assignment submissions" ON public.assignment_submissions;
CREATE POLICY "Users manage own assignment submissions" ON public.assignment_submissions
    FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.certificates (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    certificate_code TEXT UNIQUE NOT NULL,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    recipient_name TEXT NOT NULL,
    course_id UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    course_title TEXT NOT NULL,
    host_name TEXT DEFAULT 'Rimostage Instructor',
    issued_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id, course_id)
);
CREATE INDEX IF NOT EXISTS idx_certificates_code ON public.certificates(certificate_code);
ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public verify certificates" ON public.certificates;
CREATE POLICY "Public verify certificates" ON public.certificates FOR SELECT TO anon, authenticated USING (true);

CREATE TABLE IF NOT EXISTS public.discussions (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    author_name TEXT NOT NULL,
    content TEXT NOT NULL,
    parent_id UUID,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_discussions_target ON public.discussions(target_type, target_id);
ALTER TABLE public.discussions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Authenticated read discussions" ON public.discussions;
CREATE POLICY "Authenticated read discussions" ON public.discussions FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Authenticated post discussions" ON public.discussions;
CREATE POLICY "Authenticated post discussions" ON public.discussions
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);


-- ============================================================================
-- E5 MIGRATION: LIVE POLLS, Q&A UPVOTES, CO-HOSTS & POST-EVENT FEEDBACK
-- ============================================================================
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


-- ============================================================================
-- E6 MIGRATION: STOREFRONT, SUBSCRIBERS, BROADCASTS, REMINDERS, AFFILIATES
-- ============================================================================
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
CREATE POLICY "Hosts view own subscribers" ON public.email_subscribers FOR SELECT TO authenticated USING (auth.uid() = host_id);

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

CREATE TABLE IF NOT EXISTS public.email_reminders (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    recipient_email TEXT NOT NULL,
    reminder_type TEXT NOT NULL,
    sent_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(event_id, recipient_email, reminder_type)
);
ALTER TABLE public.email_reminders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts view reminders for own events" ON public.email_reminders;
CREATE POLICY "Hosts view reminders for own events" ON public.email_reminders
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = email_reminders.event_id AND e.host_id = auth.uid()));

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
CREATE POLICY "Hosts view own analytics" ON public.analytics_events FOR SELECT TO authenticated USING (auth.uid() = host_id);


-- ============================================================================
-- E7 MIGRATION: ADMIN PANEL, REPORTS, AUDIT LOGS & CONCURRENT STREAM LIMITS
-- ============================================================================
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.reports (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    reporter_email TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read reports" ON public.reports;
CREATE POLICY "Admins read reports" ON public.reports
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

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


-- ============================================================================
-- E2 HARDENING MIGRATION: SIGNED QR VERSIONS, ATOMIC RESERVATIONS & SCANNERS
-- ============================================================================
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS view_token TEXT;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS qr_version INT NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_view_token ON public.tickets(view_token);

CREATE TABLE IF NOT EXISTS public.ticket_reservations (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    tier_id UUID REFERENCES public.ticket_tiers(id) ON DELETE CASCADE,
    buyer_email TEXT NOT NULL,
    quantity INT NOT NULL DEFAULT 1,
    reference TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'reserved',
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ticket_res_tier_status ON public.ticket_reservations(tier_id, status, expires_at);
ALTER TABLE public.ticket_reservations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts view reservations for own events" ON public.ticket_reservations;
CREATE POLICY "Hosts view reservations for own events" ON public.ticket_reservations
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = ticket_reservations.event_id AND e.host_id = auth.uid()));

CREATE TABLE IF NOT EXISTS public.scanner_links (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
    token TEXT UNIQUE NOT NULL,
    staff_name TEXT NOT NULL DEFAULT 'Door Staff',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_scanner_links_token ON public.scanner_links(token);
ALTER TABLE public.scanner_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hosts manage scanner links for own events" ON public.scanner_links;
CREATE POLICY "Hosts manage scanner links for own events" ON public.scanner_links
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = scanner_links.event_id AND e.host_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.events e WHERE e.id = scanner_links.event_id AND e.host_id = auth.uid()));

CREATE OR REPLACE FUNCTION public.reserve_ticket_tier(
    p_event_id UUID,
    p_tier_id UUID,
    p_buyer_email TEXT,
    p_quantity INT,
    p_reference TEXT,
    p_hold_minutes INT DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_tier RECORD;
    v_reserved_qty INT;
    v_existing_buyer_qty INT;
    v_remaining INT;
    v_email TEXT := LOWER(TRIM(p_buyer_email));
BEGIN
    IF p_quantity IS NULL OR p_quantity < 1 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Invalid quantity');
    END IF;

    SELECT * INTO v_tier FROM public.ticket_tiers WHERE id = p_tier_id AND event_id = p_event_id FOR UPDATE;
    IF NOT FOUND OR NOT v_tier.is_active THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ticket tier not found or inactive');
    END IF;
    IF v_tier.sale_start IS NOT NULL AND v_tier.sale_start > NOW() THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ticket sales have not started yet');
    END IF;
    IF v_tier.sale_end IS NOT NULL AND v_tier.sale_end < NOW() THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ticket sales have ended');
    END IF;

    UPDATE public.ticket_reservations SET status = 'expired' WHERE tier_id = p_tier_id AND status = 'reserved' AND expires_at < NOW();
    SELECT COALESCE(SUM(quantity), 0) INTO v_reserved_qty FROM public.ticket_reservations WHERE tier_id = p_tier_id AND status = 'reserved' AND expires_at >= NOW();

    SELECT (
        COALESCE((SELECT SUM(quantity) FROM public.tickets WHERE tier_id = p_tier_id AND LOWER(buyer_email) = v_email AND status IN ('valid', 'used')), 0) +
        COALESCE((SELECT SUM(quantity) FROM public.ticket_reservations WHERE tier_id = p_tier_id AND LOWER(buyer_email) = v_email AND status = 'reserved' AND expires_at >= NOW()), 0)
    ) INTO v_existing_buyer_qty;

    IF (v_existing_buyer_qty + p_quantity) > COALESCE(v_tier.per_person_limit, 5) THEN
        RETURN jsonb_build_object('ok', false, 'error', format('Per-person limit (%s) exceeded for %s', COALESCE(v_tier.per_person_limit, 5), v_email));
    END IF;

    v_remaining := GREATEST(0, COALESCE(v_tier.quantity, 0) - COALESCE(v_tier.quantity_sold, 0) - v_reserved_qty);
    IF v_remaining < p_quantity THEN
        RETURN jsonb_build_object('ok', false, 'soldOut', v_remaining <= 0, 'remaining', v_remaining, 'error', CASE WHEN v_remaining <= 0 THEN 'Sold out! Join the waitlist.' ELSE format('Only %s ticket(s) remaining.', v_remaining) END);
    END IF;

    INSERT INTO public.ticket_reservations (event_id, tier_id, buyer_email, quantity, reference, status, expires_at)
    VALUES (p_event_id, p_tier_id, v_email, p_quantity, p_reference, 'reserved', NOW() + make_interval(mins => p_hold_minutes));

    RETURN jsonb_build_object('ok', true, 'price_kobo', v_tier.price_kobo, 'tier_name', v_tier.name, 'remaining', v_remaining - p_quantity);
END;
$$;


-- ============================================================================
-- MIGRATION 009: PRODUCTION ADMIN DASHBOARD SETTINGS & SOFT-ARCHIVE
-- ============================================================================
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS feature_flags JSONB DEFAULT '{"guest_join":true,"ticketing":true,"cohorts":true,"storefronts":true,"mux_replays":true,"waitlist":true}'::jsonb;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS maintenance_mode BOOLEAN DEFAULT FALSE;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS maintenance_banner TEXT DEFAULT '';
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS max_upload_mb INT DEFAULT 12;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS default_max_attendees INT DEFAULT 100;

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.admin_audit_logs ADD COLUMN IF NOT EXISTS admin_actor_email TEXT;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS resolution_note TEXT;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS resolved_by TEXT;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;
