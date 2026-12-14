import express from 'express';
import {
  getLivekitToken,
  startRecording,
  stopRecording,
  recordAttendance,
  muteParticipant,
  removeParticipant,
  toggleLinks,
  deleteMessage
} from '../controllers/livekitController.js';

const router = express.Router();

router.post('/api/livekit/token', getLivekitToken);
router.post('/api/recording/start', startRecording);
router.post('/api/recording/stop', stopRecording);
router.post('/api/room/attendance', recordAttendance);
router.post('/api/room/mute-participant', muteParticipant);
router.post('/api/room/remove-participant', removeParticipant);
router.post('/api/room/toggle-links', toggleLinks);
router.post('/api/room/delete-message', deleteMessage);

export default router;
