import express from 'express';
import './config/env.js';
import { supabase } from './config/supabase.js';
import { recentAdminErrors } from './models/memoryStore.js';
import { sendEmail } from './services/emailService.js';

import { helmetMiddleware, corsMiddleware } from './middleware/security.js';
import { requestLogger } from './middleware/requestLogger.js';
import { generalLimiter, sensitiveLimiter, paymentLimiter } from './middleware/rateLimiters.js';
import { rawBodyJsonMiddleware } from './middleware/rawBodyJson.js';
import { staticFilesMiddleware } from './middleware/staticFiles.js';
import { apiNotFoundHandler, apiErrorHandler } from './middleware/errorHandler.js';

import systemRoutes from './routes/systemRoutes.js';
import authRoutes from './routes/auth.js';
import livekitRoutes from './routes/livekitRoutes.js';
import muxRoutes from './routes/muxRoutes.js';
import webhookRoutes from './routes/webhookRoutes.js';
import courseRoutes from './routes/courseRoutes.js';
import meetRoutes from './routes/meetRoutes.js';
import cohortRoutes from './routes/cohortRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import eventRoutes from './routes/eventRoutes.js';
import ticketRoutes from './routes/ticketRoutes.js';
import liveInteractionRoutes from './routes/liveInteractionRoutes.js';
import storefrontRoutes from './routes/storefrontRoutes.js';
import { createAdminRouter } from './routes/admin.js';
import adminLegacyRoutes from './routes/adminLegacyRoutes.js';
import publicFallbackRoutes from './routes/publicFallbackRoutes.js';

const app = express();

// Security & CORS
app.use(helmetMiddleware);
app.use(corsMiddleware);

// Structured Request Logger
app.use(requestLogger);

// Apply rate limits
app.use('/api/', generalLimiter);
app.use('/api/livekit/token', sensitiveLimiter);
app.use('/api/mux/playback-token', sensitiveLimiter);
app.use('/api/payments/initialize', paymentLimiter);

// Retain rawBody for cryptographic webhook signature verification & allow image uploads
app.use(rawBodyJsonMiddleware);

// Serve static frontend files from /public with strict cache-control for HTML
app.use(staticFilesMiddleware);

// Modular API & Web Routes
app.use(systemRoutes);
app.use('/api/auth', authRoutes);
app.use(livekitRoutes);
app.use(muxRoutes);
app.use('/api/webhooks', webhookRoutes);
app.use(courseRoutes);
app.use(meetRoutes);
app.use('/api/cohorts', cohortRoutes);
app.use(paymentRoutes);
app.use(eventRoutes);
app.use(ticketRoutes);
app.use(liveInteractionRoutes);
app.use(storefrontRoutes);

// Admin Panel Router & Legacy Moderation Routes
app.use('/api/admin', createAdminRouter({ supabase, sendEmail, recentErrorsRef: recentAdminErrors }));
app.use(adminLegacyRoutes);

// Host Storefront Slug & SPA Fallback
app.use(publicFallbackRoutes);

// Explicit JSON 404 & Error Handlers for /api/*
app.all('/api/*', apiNotFoundHandler);
app.use('/api', apiErrorHandler);

export default app;
