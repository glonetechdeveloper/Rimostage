import express from 'express';
import { serveStorefrontBySlug, serveSpaFallback } from '../controllers/storefrontController.js';

const router = express.Router();

// Host Storefront Public Route (checks RESERVED_SLUGS before SPA fallback)
router.get('/:hostSlug', serveStorefrontBySlug);

// Fallback route for SPA
router.get('*', serveSpaFallback);

export default router;
