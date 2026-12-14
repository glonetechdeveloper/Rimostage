import express from 'express';
import { PUBLIC_DIR } from '../utils/paths.js';

// Serve static frontend files from /public with strict cache-control for HTML
export const staticFilesMiddleware = express.static(PUBLIC_DIR, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
});
