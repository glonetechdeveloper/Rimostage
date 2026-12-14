import express from 'express';
import {
  saveStorefront,
  getStorefront,
  joinSubscribers,
  optOutSubscriber,
  sendBroadcast,
  runReminders,
  createReferral,
  getHostReferrals,
  trackAnalytics,
  getHostAnalytics
} from '../controllers/storefrontController.js';

const router = express.Router();

router.post('/api/storefront/save', saveStorefront);
router.get('/api/storefront/:slug', getStorefront);

router.post('/api/subscribers/join', joinSubscribers);
router.get('/api/subscribers/opt-out/:token', optOutSubscriber);
router.post('/api/broadcasts/send', sendBroadcast);
router.post('/api/reminders/run', runReminders);

router.post('/api/referrals/create', createReferral);
router.get('/api/referrals/host/:hostId', getHostReferrals);

router.post('/api/analytics/track', trackAnalytics);
router.get('/api/analytics/host/:hostId', getHostAnalytics);

export default router;
