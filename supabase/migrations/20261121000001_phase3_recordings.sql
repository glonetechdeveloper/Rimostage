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
