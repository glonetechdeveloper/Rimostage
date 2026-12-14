import express from 'express';
import {
  handleLivekitWebhook,
  handleMuxWebhook,
  handlePaystackWebhook
} from '../controllers/webhookController.js';

const router = express.Router();

router.post('/livekit', handleLivekitWebhook);
router.post('/mux', handleMuxWebhook);
router.post('/paystack', handlePaystackWebhook);

export default router;
