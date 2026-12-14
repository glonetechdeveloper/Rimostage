import express from 'express';
import {
  createCohort,
  updateCohort,
  listCohorts,
  getCohortById,
  joinCohort,
  admitCohortMember,
  postCohortAnnouncement,
  scheduleCohortSession
} from '../controllers/cohortController.js';

const router = express.Router();

router.post('/create', createCohort);
router.post('/update', updateCohort);
router.get('/', listCohorts);
router.get('/:id', getCohortById);
router.post('/:id/join', joinCohort);
router.post('/:id/members/:memberId/admit', admitCohortMember);
router.post('/:id/announcements', postCohortAnnouncement);
router.post('/:id/sessions', scheduleCohortSession);

export default router;
