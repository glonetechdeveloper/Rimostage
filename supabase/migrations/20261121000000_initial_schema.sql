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
