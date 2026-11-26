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

