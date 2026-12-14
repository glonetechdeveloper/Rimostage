import crypto from 'crypto';
import { supabase } from '../config/supabase.js';
import {
  inMemoryCourses,
  reviewsStore,
  memorySectionsStore,
  memoryLessonsStore,
  memoryProgressStore,
  memoryCertificatesStore,
  memoryDiscussionsStore
} from '../models/memoryStore.js';

export async function createCourse(req, res) {
  try {
    const {
      title,
      description,
      price,
      priceKobo,
      bannerUrl,
      thumbnailUrl,
      galleryImages,
      category,
      level,
      hostId,
      cohorts,
      modules
    } = req.body || {};

    if (!title) {
      return res.status(400).json({ error: 'Course title is required' });
    }

    const finalPriceKobo = parseInt(priceKobo, 10) || (parseFloat(price || 0) * 100) || 0;
    const finalPrice = finalPriceKobo / 100;
    const courseId = `course-${Date.now()}`;
    const safeGallery = Array.isArray(galleryImages) ? galleryImages : [];

    const newCourse = {
      id: courseId,
      title: title.trim(),
      description: description || '',
      price: finalPrice,
      price_kobo: finalPriceKobo,
      banner_url: bannerUrl || thumbnailUrl || null,
      thumbnail_url: thumbnailUrl || bannerUrl || null,
      gallery_images: safeGallery,
      category: category || 'Technology',
      level: level || 'All Levels',
      host_id: hostId || null,
      cohorts: cohorts || [],
      modules: modules || [],
      published: true,
      created_at: new Date().toISOString()
    };

    if (supabase) {
      try {
        const { data, error } = await supabase.from('courses').insert({
          title: newCourse.title,
          description: newCourse.description,
          price: newCourse.price,
          price_kobo: newCourse.price_kobo,
          banner_url: newCourse.banner_url,
          thumbnail_url: newCourse.thumbnail_url,
          gallery_images: newCourse.gallery_images,
          category: newCourse.category,
          level: newCourse.level,
          host_id: newCourse.host_id,
          cohorts: newCourse.cohorts,
          modules: newCourse.modules,
          published: true
        }).select().single();

        if (!error && data) {
          newCourse.id = data.id;
        }
      } catch (dbErr) {
        console.warn('Course create DB fallback:', dbErr.message);
      }
    }

    inMemoryCourses.set(newCourse.id, newCourse);

    res.json({
      success: true,
      course: newCourse,
      message: `Course "${newCourse.title}" published successfully!`
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error creating course' });
  }
}

export async function updateCourse(req, res) {
  try {
    const { id, title, description, priceKobo, bannerUrl, thumbnailUrl, galleryImages, cohorts, modules } = req.body || {};
    if (!id) return res.status(400).json({ error: 'Course ID is required' });

    if (supabase) {
      try {
        const updates = {};
        if (title !== undefined) updates.title = title;
        if (description !== undefined) updates.description = description;
        if (bannerUrl !== undefined) updates.banner_url = bannerUrl;
        if (thumbnailUrl !== undefined) updates.thumbnail_url = thumbnailUrl;
        if (galleryImages !== undefined) updates.gallery_images = galleryImages;
        if (cohorts !== undefined) updates.cohorts = cohorts;
        if (modules !== undefined) updates.modules = modules;
        if (priceKobo !== undefined) {
          updates.price_kobo = parseInt(priceKobo, 10);
          updates.price = updates.price_kobo / 100;
        }

        await supabase.from('courses').update(updates).eq('id', id);
      } catch (dbErr) {
        console.warn('Course update DB error:', dbErr.message);
      }
    }

    const existing = inMemoryCourses.get(id) || {};
    inMemoryCourses.set(id, { ...existing, ...req.body });

    res.json({ success: true, message: 'Course updated successfully!' });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error updating course' });
  }
}

export async function postCourseReview(req, res) {
  const courseId = req.params.id;
  const { userId, rating, reviewText } = req.body || {};
  if (!userId || !rating) return res.status(400).json({ error: 'userId and rating required' });
  const ratingNum = parseInt(rating, 10);
  if (ratingNum < 1 || ratingNum > 5) return res.status(400).json({ error: 'Rating must be between 1 and 5' });

  try {
    if (supabase) {
      const { data: existing } = await supabase
        .from('course_reviews').select('id').eq('course_id', courseId).eq('user_id', userId).maybeSingle();
      if (existing) {
        const { data, error } = await supabase.from('course_reviews')
          .update({ rating: ratingNum, review_text: reviewText || '', updated_at: new Date().toISOString() })
          .eq('course_id', courseId).eq('user_id', userId).select().single();
        if (error) throw error;
        return res.json({ review: data, updated: true });
      }
      const { data, error } = await supabase.from('course_reviews')
        .insert({ course_id: courseId, user_id: userId, rating: ratingNum, review_text: reviewText || '' })
        .select().single();
      if (error) throw error;
      return res.json({ review: data });
    }
  } catch (err) {
    console.warn('Supabase review insert error, using in-memory store:', err.message);
  }

  const list = reviewsStore.get(courseId) || [];
  const existingIndex = list.findIndex(r => r.user_id === userId);
  const reviewObj = {
    id: 'rev_' + Date.now(),
    course_id: courseId,
    user_id: userId,
    rating: ratingNum,
    review_text: reviewText || '',
    created_at: new Date().toISOString(),
    profiles: { full_name: 'Verified Student' }
  };
  if (existingIndex >= 0) {
    list[existingIndex] = { ...list[existingIndex], rating: ratingNum, review_text: reviewText || '' };
  } else {
    list.unshift(reviewObj);
  }
  reviewsStore.set(courseId, list);
  res.json({ review: reviewObj });
}

export async function getCourseReviews(req, res) {
  const courseId = req.params.id;
  try {
    if (supabase) {
      const { data, error } = await supabase.from('course_reviews')
        .select('id, rating, review_text, created_at, user_id, profiles(full_name, avatar_url)')
        .eq('course_id', courseId).order('created_at', { ascending: false });
      if (!error && data) {
        const avg = data.length ? (data.reduce((s, r) => s + r.rating, 0) / data.length).toFixed(1) : '0.0';
        return res.json({ reviews: data, averageRating: avg, totalCount: data.length });
      }
    }
  } catch (err) {
    console.warn('Supabase review fetch error, using in-memory store:', err.message);
  }

  const list = reviewsStore.get(courseId) || [];
  const avg = list.length ? (list.reduce((s, r) => s + r.rating, 0) / list.length).toFixed(1) : '0.0';
  res.json({ reviews: list, averageRating: avg, totalCount: list.length });
}

export async function createSection(req, res) {
  try {
    const { courseId } = req.params;
    const { title, sortOrder = 0 } = req.body || {};
    if (!title) return res.status(400).json({ error: 'Section title is required' });

    if (supabase) {
      const { data, error } = await supabase
        .from('sections')
        .insert({ course_id: courseId, title: String(title).trim(), sort_order: parseInt(sortOrder, 10) || 0 })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ section: data });
    }
    const sec = { id: crypto.randomUUID(), course_id: courseId, title, sort_order: sortOrder };
    const list = memorySectionsStore.get(courseId) || [];
    list.push(sec);
    memorySectionsStore.set(courseId, list);
    res.status(201).json({ section: sec });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function createLesson(req, res) {
  try {
    const { courseId } = req.params;
    const { sectionId, title, lessonType = 'text', contentText = '', fileUrl = null, videoId = null, sessionId = null, unlockAt = null, requirePrevious = false, sortOrder = 0 } = req.body || {};
    if (!title) return res.status(400).json({ error: 'Lesson title is required' });

    const payload = {
      course_id: courseId,
      section_id: sectionId || null,
      title: String(title).trim(),
      lesson_type: lessonType,
      content_text: contentText || '',
      file_url: fileUrl || null,
      video_id: videoId || null,
      session_id: sessionId || null,
      unlock_at: unlockAt || null,
      require_previous: Boolean(requirePrevious),
      sort_order: parseInt(sortOrder, 10) || 0
    };

    if (supabase) {
      const { data, error } = await supabase.from('lessons').insert(payload).select('*').single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ lesson: data });
    }
    const lesson = { id: crypto.randomUUID(), ...payload, created_at: new Date().toISOString() };
    const list = memoryLessonsStore.get(courseId) || [];
    list.push(lesson);
    memoryLessonsStore.set(courseId, list);
    res.status(201).json({ lesson });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function getCurriculum(req, res) {
  try {
    const { courseId } = req.params;
    const userId = req.query.userId || null;
    let sections = [];
    let lessons = [];
    let completedIds = new Set();
    let quizzes = [];
    let assignments = [];
    let certificate = null;

    if (supabase) {
      const [secRes, lesRes, quizRes, asgRes] = await Promise.all([
        supabase.from('sections').select('*').eq('course_id', courseId).order('sort_order', { ascending: true }),
        supabase.from('lessons').select('*').eq('course_id', courseId).order('sort_order', { ascending: true }),
        supabase.from('quizzes').select('*').eq('course_id', courseId),
        supabase.from('assignments').select('*').eq('course_id', courseId)
      ]);
      sections = secRes.data || [];
      lessons = lesRes.data || [];
      quizzes = quizRes.data || [];
      assignments = asgRes.data || [];

      if (userId) {
        const [progRes, certRes] = await Promise.all([
          supabase.from('lesson_progress').select('lesson_id').eq('course_id', courseId).eq('user_id', userId).eq('completed', true),
          supabase.from('certificates').select('*').eq('course_id', courseId).eq('user_id', userId).maybeSingle()
        ]);
        (progRes.data || []).forEach(p => completedIds.add(p.lesson_id));
        certificate = certRes.data || null;
      }
    } else {
      sections = memorySectionsStore.get(courseId) || [];
      lessons = memoryLessonsStore.get(courseId) || [];
      if (userId) {
        completedIds = memoryProgressStore.get(`${userId}:${courseId}`) || new Set();
      }
    }

    const now = Date.now();
    const enrichedLessons = lessons.map((l, idx) => {
      const dateLocked = l.unlock_at && new Date(l.unlock_at).getTime() > now;
      const prevLesson = idx > 0 ? lessons[idx - 1] : null;
      const progressLocked = Boolean(l.require_previous && prevLesson && !completedIds.has(prevLesson.id));
      return {
        ...l,
        completed: completedIds.has(l.id),
        locked: Boolean(dateLocked || progressLocked),
        lockReason: dateLocked
          ? `Unlocks on ${new Date(l.unlock_at).toLocaleDateString()}`
          : (progressLocked ? `Complete "${prevLesson.title}" first` : null)
      };
    });

    const totalLessons = enrichedLessons.length;
    const completedCount = enrichedLessons.filter(l => l.completed).length;
    const progressPercent = totalLessons > 0 ? Math.round((completedCount / totalLessons) * 100) : 0;

    res.json({
      sections,
      lessons: enrichedLessons,
      quizzes,
      assignments,
      progressPercent,
      completedCount,
      totalLessons,
      certificate
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function completeLesson(req, res) {
  try {
    const { lessonId } = req.params;
    const { userId, courseId } = req.body || {};
    if (!userId || !courseId) return res.status(400).json({ error: 'userId and courseId are required' });

    if (supabase) {
      await supabase.from('lesson_progress').upsert({
        user_id: userId,
        course_id: courseId,
        lesson_id: lessonId,
        completed: true,
        completed_at: new Date().toISOString()
      }, { onConflict: 'user_id, lesson_id' });

      const [lesRes, progRes, certRes, courseRes, userRes] = await Promise.all([
        supabase.from('lessons').select('id').eq('course_id', courseId),
        supabase.from('lesson_progress').select('lesson_id').eq('course_id', courseId).eq('user_id', userId).eq('completed', true),
        supabase.from('certificates').select('*').eq('course_id', courseId).eq('user_id', userId).maybeSingle(),
        supabase.from('courses').select('title, profiles:host_id(full_name)').eq('id', courseId).maybeSingle(),
        supabase.from('profiles').select('full_name').eq('id', userId).maybeSingle()
      ]);

      const total = (lesRes.data || []).length;
      const done = (progRes.data || []).length;
      let certificate = certRes.data || null;

      if (total > 0 && done >= total && !certificate) {
        const certCode = `RIMO-CERT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        const { data: newCert } = await supabase.from('certificates').insert({
          certificate_code: certCode,
          user_id: userId,
          recipient_name: userRes.data?.full_name || 'Rimostage Graduate',
          course_id: courseId,
          course_title: courseRes.data?.title || 'Rimostage Course',
          host_name: courseRes.data?.profiles?.full_name || 'Rimostage Instructor'
        }).select('*').single();
        certificate = newCert;
      }

      return res.json({
        completed: true,
        progressPercent: total > 0 ? Math.round((done / total) * 100) : 100,
        certificate
      });
    }

    const set = memoryProgressStore.get(`${userId}:${courseId}`) || new Set();
    set.add(lessonId);
    memoryProgressStore.set(`${userId}:${courseId}`, set);
    res.json({ completed: true, progressPercent: 100, certificate: null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function createQuiz(req, res) {
  try {
    const { courseId, lessonId = null, title, questions = [], passingScore = 70 } = req.body || {};
    if (!courseId || !title) return res.status(400).json({ error: 'courseId and title are required' });
    if (supabase) {
      const { data, error } = await supabase
        .from('quizzes')
        .insert({ course_id: courseId, lesson_id: lessonId, title, questions, passing_score: parseInt(passingScore, 10) || 70 })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ quiz: data });
    }
    res.status(201).json({ quiz: { id: crypto.randomUUID(), course_id: courseId, title, questions, passing_score: passingScore } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function submitQuiz(req, res) {
  try {
    const { quizId } = req.params;
    const { userId, answers = [] } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    if (!supabase) return res.json({ score: 100, passed: true });

    const { data: quiz } = await supabase.from('quizzes').select('*').eq('id', quizId).maybeSingle();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });

    const qs = Array.isArray(quiz.questions) ? quiz.questions : [];
    let correct = 0;
    qs.forEach((q, idx) => {
      if (answers[idx] !== undefined && Number(answers[idx]) === Number(q.correctIndex)) correct++;
    });
    const score = qs.length > 0 ? Math.round((correct / qs.length) * 100) : 100;
    const passed = score >= (quiz.passing_score || 70);

    const { data: sub, error } = await supabase
      .from('quiz_submissions')
      .insert({ quiz_id: quizId, user_id: userId, answers, score, passed })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    res.json({ submission: sub, score, passed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function createAssignment(req, res) {
  try {
    const { courseId, lessonId = null, title, instructions = '' } = req.body || {};
    if (!courseId || !title) return res.status(400).json({ error: 'courseId and title are required' });
    if (supabase) {
      const { data, error } = await supabase
        .from('assignments')
        .insert({ course_id: courseId, lesson_id: lessonId, title, instructions })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ assignment: data });
    }
    res.status(201).json({ assignment: { id: crypto.randomUUID(), course_id: courseId, title, instructions } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function submitAssignment(req, res) {
  try {
    const { assignmentId } = req.params;
    const { userId, submissionText = '', submissionUrl = null } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    if (supabase) {
      const { data, error } = await supabase
        .from('assignment_submissions')
        .insert({ assignment_id: assignmentId, user_id: userId, submission_text: submissionText, submission_url: submissionUrl, status: 'submitted' })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ submission: data });
    }
    res.status(201).json({ submission: { id: crypto.randomUUID(), assignment_id: assignmentId, status: 'submitted' } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function gradeAssignment(req, res) {
  try {
    const { grade, feedback = '' } = req.body || {};
    if (!supabase) return res.json({ graded: true });
    const { data, error } = await supabase
      .from('assignment_submissions')
      .update({ grade: parseInt(grade, 10) || 0, feedback, status: 'graded' })
      .eq('id', req.params.subId)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    res.json({ submission: data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function verifyCertificate(req, res) {
  try {
    let cert = null;
    if (supabase) {
      const { data } = await supabase.from('certificates').select('*').eq('certificate_code', req.params.code).maybeSingle();
      cert = data;
    } else {
      cert = memoryCertificatesStore.get(req.params.code) || null;
    }
    if (!cert) return res.status(404).json({ valid: false, error: 'Certificate not found' });
    res.json({ valid: true, certificate: cert });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function getProgressOverview(req, res) {
  try {
    const { courseId } = req.params;
    if (!supabase) return res.json({ students: [], totalLessons: 0 });

    const [enrRes, lesRes, progRes, certRes] = await Promise.all([
      supabase.from('enrollments').select('student_id, profiles:student_id(full_name, email)').eq('course_id', courseId),
      supabase.from('lessons').select('id').eq('course_id', courseId),
      supabase.from('lesson_progress').select('user_id, lesson_id').eq('course_id', courseId).eq('completed', true),
      supabase.from('certificates').select('user_id, certificate_code').eq('course_id', courseId)
    ]);

    const totalLessons = (lesRes.data || []).length;
    const progressByUser = new Map();
    (progRes.data || []).forEach(p => {
      progressByUser.set(p.user_id, (progressByUser.get(p.user_id) || 0) + 1);
    });
    const certByUser = new Map();
    (certRes.data || []).forEach(c => certByUser.set(c.user_id, c.certificate_code));

    const students = (enrRes.data || []).map(e => {
      const completed = progressByUser.get(e.student_id) || 0;
      return {
        userId: e.student_id,
        name: e.profiles?.full_name || 'Student',
        email: e.profiles?.email || '',
        completedLessons: completed,
        totalLessons,
        progressPercent: totalLessons > 0 ? Math.round((completed / totalLessons) * 100) : 0,
        certificateCode: certByUser.get(e.student_id) || null
      };
    });

    res.json({ students, totalLessons });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function getDiscussions(req, res) {
  try {
    const { targetType, targetId } = req.params;
    if (supabase) {
      const { data, error } = await supabase
        .from('discussions')
        .select('*')
        .eq('target_type', targetType)
        .eq('target_id', targetId)
        .order('created_at', { ascending: true });
      if (!error) return res.json({ posts: data || [] });
    }
    res.json({ posts: memoryDiscussionsStore.get(`${targetType}:${targetId}`) || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function postDiscussion(req, res) {
  try {
    const { targetType, targetId, userId, authorName = 'Member', content, parentId = null } = req.body || {};
    if (!targetType || !targetId || !userId || !content) {
      return res.status(400).json({ error: 'targetType, targetId, userId, and content are required' });
    }
    if (supabase) {
      const { data, error } = await supabase
        .from('discussions')
        .insert({ target_type: targetType, target_id: String(targetId), user_id: userId, author_name: authorName, content: String(content).trim(), parent_id: parentId })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ post: data });
    }
    const post = { id: crypto.randomUUID(), target_type: targetType, target_id: targetId, user_id: userId, author_name: authorName, content, created_at: new Date().toISOString() };
    const key = `${targetType}:${targetId}`;
    const list = memoryDiscussionsStore.get(key) || [];
    list.push(post);
    memoryDiscussionsStore.set(key, list);
    res.status(201).json({ post });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
