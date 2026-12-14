import express from 'express';
import { guestJoinLimiter } from '../middleware/rateLimiters.js';
import {
  generateLink,
  resolveLink,
  regenerateLink,
  toggleLink,
  getMyLinks,
  createEvent,
  createInstantEvent,
  getEventBySlug,
  getHostEvents,
  updateEventControls,
  getEventGuests,
  getEventIcs,
  joinAsGuest,
  getGuestStatus,
  admitGuest,
  promoteGuest,
  renderEventOgPage,
  redirectShortLink
} from '../controllers/eventController.js';

const router = express.Router();

router.post('/api/links/generate', generateLink);
router.get('/api/links/resolve/:slug', resolveLink);
router.post('/api/links/:slug/regenerate', regenerateLink);
router.post('/api/links/:slug/toggle', toggleLink);
router.get('/api/links/my/:userId', getMyLinks);

router.post('/api/events/create', createEvent);
router.post('/api/events/instant', createInstantEvent);
router.get('/api/events/by-slug/:slug', getEventBySlug);
router.get('/api/events/host/:hostId', getHostEvents);
router.post('/api/events/:id/controls', updateEventControls);
router.get('/api/events/:id/guests', getEventGuests);
router.get('/api/events/:id/ics', getEventIcs);

router.post('/api/guests/join', guestJoinLimiter, joinAsGuest);
router.get('/api/guests/status/:guestToken', getGuestStatus);
router.post('/api/guests/:guestId/admit', admitGuest);
router.post('/api/guests/:guestId/promote', promoteGuest);

router.get('/e/:slug', renderEventOgPage);
router.get('/s/:slug', redirectShortLink);

export default router;
