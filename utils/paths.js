import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Project root (one level above utils/)
export const ROOT_DIR = path.resolve(__dirname, '..');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');
export const ROOT_UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');

export function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function publicFile(filename) {
  return path.join(PUBLIC_DIR, filename);
}

// Ensure public/uploads directory exists on module load
ensureDir(UPLOADS_DIR);
