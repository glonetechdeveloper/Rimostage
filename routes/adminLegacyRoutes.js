import express from 'express';
import { sensitiveLimiter } from '../middleware/rateLimiters.js';
import {
  serveAdminPage,
  submitReport,
  getLegacyOverview,
  disableLink,
  suspendHost,
  resolveReport
} from '../controllers/adminLegacyController.js';

const router = express.Router();

router.get('/admin', serveAdminPage);
router.post('/api/reports', sensitiveLimiter, submitReport);

router.get('/api/admin/overview', getLegacyOverview);
router.post('/api/admin/links/:slug/disable', disableLink);
router.post('/api/admin/hosts/:hostId/suspend', suspendHost);
router.post('/api/admin/reports/:reportId/resolve', resolveReport);

export default router;
