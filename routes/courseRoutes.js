import express from 'express';
import {
  createCourse,
  updateCourse,
  postCourseReview,
  getCourseReviews,
  createSection,
  createLesson,
  getCurriculum,
  completeLesson,
  createQuiz,
  submitQuiz,
  createAssignment,
  submitAssignment,
  gradeAssignment,
  verifyCertificate,
  getProgressOverview,
  getDiscussions,
  postDiscussion
} from '../controllers/courseController.js';

const router = express.Router();

router.post('/api/courses/create', createCourse);
router.post('/api/courses/update', updateCourse);
router.post('/api/courses/:id/reviews', postCourseReview);
router.get('/api/courses/:id/reviews', getCourseReviews);

router.post('/api/courses/:courseId/sections', createSection);
router.post('/api/courses/:courseId/lessons', createLesson);
router.get('/api/courses/:courseId/curriculum', getCurriculum);
router.post('/api/lessons/:lessonId/complete', completeLesson);

router.post('/api/quizzes/create', createQuiz);
router.post('/api/quizzes/:quizId/submit', submitQuiz);

router.post('/api/assignments/create', createAssignment);
router.post('/api/assignments/:assignmentId/submit', submitAssignment);
router.post('/api/assignments/submissions/:subId/grade', gradeAssignment);

router.get('/api/certificates/verify/:code', verifyCertificate);
router.get('/api/courses/:courseId/progress-overview', getProgressOverview);

router.get('/api/discussions/:targetType/:targetId', getDiscussions);
router.post('/api/discussions', postDiscussion);

export default router;
