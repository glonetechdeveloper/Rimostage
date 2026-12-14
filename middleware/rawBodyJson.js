import express from 'express';

// Retain rawBody for cryptographic webhook signature verification & allow image uploads
export const rawBodyJsonMiddleware = express.json({
  limit: '12mb',
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
});
