-- ============================================================================
-- Rimostage Migration 004 (E4): Cohorts, Sections, Lessons, Drip, Quizzes,
-- Assignments, Progress, Discussions & Certificates
-- Safe & idempotent: uses IF NOT EXISTS and DROP POLICY IF EXISTS.
-- ============================================================================

ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS start_date TIMESTAMPTZ;
ALTER TABLE public.cohorts ADD COLUMN IF NOT EXISTS end_date TIMESTAMPTZ;

-- 1. Course Sections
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
CREATE POLICY "Public read sections" ON public.sections
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Hosts manage own course sections" ON public.sections;
CREATE POLICY "Hosts manage own course sections" ON public.sections
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = sections.course_id AND c.host_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = sections.course_id AND c.host_id = auth.uid()));

-- 2. Lessons (video, text, file, live_session + drip)
CREATE TABLE IF NOT EXISTS public.lessons (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    section_id UUID REFERENCES public.sections(id) ON DELETE CASCADE,
    course_id UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    lesson_type TEXT NOT NULL DEFAULT 'text', -- 'video' | 'text' | 'file' | 'live_session'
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
CREATE POLICY "Public read lessons metadata" ON public.lessons
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Hosts manage own lessons" ON public.lessons;
CREATE POLICY "Hosts manage own lessons" ON public.lessons
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = lessons.course_id AND c.host_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = lessons.course_id AND c.host_id = auth.uid()));

-- 3. Lesson Completion Progress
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

-- 4. Quizzes & Submissions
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

-- 5. Assignments & Submissions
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

-- 6. Completion Certificates (Verifiable)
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
CREATE POLICY "Public verify certificates" ON public.certificates
    FOR SELECT TO anon, authenticated USING (true);

-- 7. Discussion / Q&A Threads per Lesson or Cohort
CREATE TABLE IF NOT EXISTS public.discussions (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    target_type TEXT NOT NULL, -- 'course' | 'lesson' | 'cohort'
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
