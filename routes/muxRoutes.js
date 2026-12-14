import express from 'express';
import {
  createDirectUpload,
  getPlaybackToken,
  mockUpload,
  incrementViews
} from '../controllers/muxController.js';

const router = express.Router();

router.post('/api/mux/direct-upload', createDirectUpload);
router.post('/api/mux/playback-token', getPlaybackToken);
router.put('/api/mock-upload/:id', mockUpload);
router.post('/api/views/increment', incrementViews);

export default router;
