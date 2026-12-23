import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectDB } from './config/db.js';
import apiRoutes, { warmFingerprintGalleryCache } from './routes/api.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;

// Connect to MongoDB & pre-warm the lightweight fingerprint gallery cache (no blocking on first scan)
connectDB().then(() => {
  if (!process.env.VERCEL) {
    warmFingerprintGalleryCache().catch(() => {});
  }
});

// Disable ETag completely to prevent 304 Not Modified responses and guarantee fresh 200 OK data
app.disable('etag');

// Middleware: allow CORS + Chrome/Edge Private Network Access (Vercel HTTPS -> local kiosk 127.0.0.1:5000)
app.use((req, res, next) => {
  const origin = req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  if (origin) res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Cache-Control, Pragma, Expires, X-Requested-With'
  );
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
});
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Global no-cache headers for all API requests to ensure real-time fresh updates
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  next();
});

// REST API routes (supports both /api, /canteen-module/api, and serverless root)
app.use('/api', apiRoutes);
app.use('/canteen-module/api', apiRoutes);
app.use('/', apiRoutes);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', serverTime: new Date().toISOString() });
});
app.get('/canteen-module/health', (req, res) => {
  res.json({ status: 'ok', serverTime: new Date().toISOString() });
});

// Serve frontend in production if built
const distPath = path.join(__dirname, '..', 'dist');
app.use(express.static(distPath));
app.use('/canteen-module', express.static(distPath));

// For React Router HTML5 History fallback in production (Express 5 compatible)
app.use((req, res, next) => {
  if (
    req.path.startsWith('/api') ||
    req.path.startsWith('/canteen-module/api') ||
    req.path.startsWith('/health') ||
    req.path.startsWith('/canteen-module/health')
  ) {
    return next();
  }
  res.sendFile(path.join(distPath, 'index.html'), (err) => {
    if (err) res.status(404).send('Not Found');
  });
});

if (!process.env.VERCEL) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Smart Canteen Server] Backend listening on http://localhost:${PORT}`);
    console.log(`[Smart Canteen Server] API endpoints available at http://localhost:${PORT}/api`);
    console.log(`[Smart Canteen Server] Base path: http://localhost:${PORT}/canteen-module/`);
  });
}

export default app;
