import express from 'express';
import {
  getApiHealth,
  getClientConfig,
  getSystemHealth,
  uploadImage,
  getUserPreferences,
  updateUserPreferences,
  submitBetaFeedback,
  verifyBetaCode,
  getSystemSettings,
  getHostRevenue,
  logClientError,
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead
} from '../controllers/systemController.js';
import { walletRemovedHandler, getBillingHistory } from '../controllers/paymentController.js';

const router = express.Router();

router.get('/api/health', getApiHealth);
router.get('/api/config', getClientConfig);
router.get('/health', getSystemHealth);

router.get('/api/wallet/balance', walletRemovedHandler);
router.post('/api/wallet/deposit', walletRemovedHandler);
router.post('/api/wallet/withdraw', walletRemovedHandler);
router.get('/api/wallet/transactions', walletRemovedHandler);
router.post('/api/wallet/pay-course', walletRemovedHandler);

router.get('/api/billing/history', getBillingHistory);
router.post('/api/upload/image', uploadImage);

router.get('/api/user/preferences/:userId', getUserPreferences);
router.post('/api/user/preferences/:userId', updateUserPreferences);

router.post('/api/feedback', submitBetaFeedback);
router.post('/api/beta/verify-code', verifyBetaCode);
router.get('/api/system/settings', getSystemSettings);

router.get('/api/host/revenue/:hostId', getHostRevenue);
router.post('/api/log-client-error', logClientError);

router.get('/api/notifications', getNotifications);
router.post('/api/notifications/:id/read', markNotificationRead);
router.post('/api/notifications/mark-all-read', markAllNotificationsRead);

export default router;
