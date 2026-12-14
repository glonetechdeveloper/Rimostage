import express from 'express';
import {
  createPoll,
  getPolls,
  votePoll,
  closePoll,
  createQaQuestion,
  getQaQuestions,
  upvoteQaQuestion,
  answerQaQuestion,
  createCohostInvite,
  joinAsCohost,
  submitEventFeedback,
  sellEventReplay
} from '../controllers/liveInteractionController.js';

const router = express.Router();

router.post('/api/live/polls', createPoll);
router.get('/api/live/polls/:roomId', getPolls);
router.post('/api/live/polls/:pollId/vote', votePoll);
router.post('/api/live/polls/:pollId/close', closePoll);

router.post('/api/live/qa', createQaQuestion);
router.get('/api/live/qa/:roomId', getQaQuestions);
router.post('/api/live/qa/:qaId/upvote', upvoteQaQuestion);
router.post('/api/live/qa/:qaId/answer', answerQaQuestion);

router.post('/api/events/:eventId/cohosts', createCohostInvite);
router.get('/api/cohosts/join/:token', joinAsCohost);

router.post('/api/events/:eventId/feedback', submitEventFeedback);
router.post('/api/events/:eventId/sell-replay', sellEventReplay);

export default router;
