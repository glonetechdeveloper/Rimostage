import express from 'express';
import { paymentLimiter, sensitiveLimiter } from '../middleware/rateLimiters.js';
import {
  purchaseFreeTicket,
  getMyTickets,
  createEventTier,
  getEventTiers,
  checkoutTickets,
  getTicketsByReference,
  findTicketsByEmail,
  getTicketByCode,
  joinWithTicket,
  createScanner,
  verifyScanner,
  checkinTicket,
  getEventAttendees,
  resendTicket,
  transferTicket,
  refundTicket,
  joinWaitlist
} from '../controllers/ticketController.js';

const router = express.Router();

router.post('/api/tickets/purchase', purchaseFreeTicket);
router.get('/api/tickets/my', getMyTickets);

router.post('/api/events/:eventId/tiers', createEventTier);
router.get('/api/events/:eventId/tiers', getEventTiers);

router.post('/api/tickets/checkout', paymentLimiter, checkoutTickets);
router.get('/api/tickets/by-reference/:reference', getTicketsByReference);
router.post('/api/tickets/find-by-email', sensitiveLimiter, findTicketsByEmail);
router.get('/api/tickets/by-code/:code', getTicketByCode);
router.get('/api/tickets/join/:joinToken', joinWithTicket);

router.post('/api/events/:eventId/scanners', createScanner);
router.get('/api/scanners/verify/:token', verifyScanner);
router.post('/api/tickets/checkin', checkinTicket);

router.get('/api/events/:eventId/attendees', getEventAttendees);
router.post('/api/tickets/:ticketId/resend', resendTicket);
router.post('/api/tickets/:ticketId/transfer', transferTicket);
router.post('/api/tickets/:ticketId/refund', refundTicket);
router.post('/api/events/:eventId/waitlist', joinWaitlist);

export default router;
