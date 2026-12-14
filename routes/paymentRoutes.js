import express from 'express';
import { paymentLimiter } from '../middleware/rateLimiters.js';
import {
  initializePayment,
  verifyPayment,
  trackPayment,
  refundPayment,
  getBanks,
  resolveAccount,
  setupSubaccount,
  getPayoutSettings,
  getPaymentsConfig,
  createCoupon,
  getHostCoupons,
  validateCoupon,
  createBundle,
  getHostBundles,
  getBundleById,
  previewCheckout,
  initializeCheckout,
  createSubscription,
  getMySubscriptions,
  cancelSubscription,
  updateFeeBearer,
  getPayoutHistory
} from '../controllers/paymentController.js';

const router = express.Router();

router.post('/api/payments/initialize', initializePayment);
router.get('/api/payments/verify/:reference', verifyPayment);
router.get('/api/payments/track/:reference', trackPayment);
router.post('/api/payments/refund', refundPayment);
router.get('/api/payments/config', getPaymentsConfig);

router.get('/api/payouts/banks', getBanks);
router.post('/api/payouts/resolve-account', resolveAccount);
router.post('/api/payouts/setup-subaccount', setupSubaccount);
router.get('/api/payouts/settings/:hostId', getPayoutSettings);
router.post('/api/payouts/fee-bearer', updateFeeBearer);
router.get('/api/payouts/history/:hostId', getPayoutHistory);

router.post('/api/coupons/create', createCoupon);
router.get('/api/coupons/host/:hostId', getHostCoupons);
router.post('/api/coupons/validate', validateCoupon);

router.post('/api/bundles/create', createBundle);
router.get('/api/bundles/host/:hostId', getHostBundles);
router.get('/api/bundles/:id', getBundleById);

router.post('/api/checkout/preview', previewCheckout);
router.post('/api/checkout/initialize', paymentLimiter, initializeCheckout);

router.post('/api/subscriptions/create', createSubscription);
router.get('/api/subscriptions/my/:userId', getMySubscriptions);
router.post('/api/subscriptions/:id/cancel', cancelSubscription);

export default router;
