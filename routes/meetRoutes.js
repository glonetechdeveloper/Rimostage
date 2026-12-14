import express from 'express';
import {
  createMeet,
  verifyPasskey,
  createPromo,
  listPromos,
  applyPromo,
  searchCatalog
} from '../controllers/meetController.js';

const router = express.Router();

router.post('/api/meets/create', createMeet);
router.post('/api/meets/verify-passkey', verifyPasskey);
router.get('/api/meets/search', searchCatalog);

router.post('/api/promo/create', createPromo);
router.get('/api/promo/list', listPromos);
router.post('/api/promo/apply', applyPromo);

export default router;
