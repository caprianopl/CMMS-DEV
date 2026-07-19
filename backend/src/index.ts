import 'dotenv/config';
console.log('CLOUDINARY_CLOUD_NAME:', process.env.CLOUDINARY_CLOUD_NAME);
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import rateLimit from 'express-rate-limit';
import authRouter from './routes/auth.js';
import adminRouter from './routes/admin.js';
import hallsRouter from './routes/halls.js';
import machinesRouter from './routes/machines.js';
import componentsRouter from './routes/components.js';
import componentTypesRouter from './routes/component-types.js';
import machineDocumentTypesRouter from './routes/machine-document-types.js';
import globalComponentManualsRouter from './routes/global-component-manuals.js';
import uploadRouter from './routes/upload.js';
import logsRouter from './routes/logs.js';
import appLogsRouter from './routes/appLogs.js';
import metricsRouter from './routes/metrics.js';
import credentialsRouter from './routes/credentials.js';
import equipmentRouter from './routes/equipment.js';
import { appLogError, appLogInfo, appLog } from './lib/appLogger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 8080;
app.set('trust proxy', 1);

// ─── Middleware: tylko błędy 4xx/5xx i wolne zapytania (>500ms) ──────────────
app.use((req, _res, next) => {
  const start = Date.now();
  _res.on('finish', () => {
    const ms     = Date.now() - start;
    const status = _res.statusCode;
    if (req.path === '/api/health') return;

    if (status >= 400) {
      appLog('ERROR', `HTTP ${status} ${req.method} ${req.path}`, {
        status,
        ms,
        ip: req.ip,
      });
    } else if (ms > 500) {
      appLog('WARN', `Wolne zapytanie ${req.method} ${req.path}`, {
        status,
        ms,
        ip: req.ip,
      });
    }
  });
  next();
});

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Zbyt wiele żądań, spróbuj ponownie za chwilę.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Zbyt wiele prób logowania, spróbuj ponownie za 15 minut.' },
});

const pageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Zbyt wiele żądań, spróbuj ponownie za chwilę.',
});

app.use(cors());
app.use(express.json());

// Serwuj pliki statyczne frontendu
app.use(express.static(path.join(__dirname, '../../frontend')));

// API routes
app.use('/api/login', authLimiter);
app.use('/api', apiLimiter, authRouter);
app.use('/api/admin', apiLimiter, adminRouter);
app.use('/api/halls', apiLimiter, hallsRouter);
app.use('/api/machines', apiLimiter, machinesRouter);
app.use('/api/components', apiLimiter, componentsRouter);
app.use('/api/component-types', apiLimiter, componentTypesRouter);
app.use('/api/machine-document-types', apiLimiter, machineDocumentTypesRouter);
app.use('/api/global-component-manuals', apiLimiter, globalComponentManualsRouter);
app.use('/api/upload', apiLimiter, uploadRouter);
app.use('/api/logs', apiLimiter, logsRouter);
app.use('/api/applogs', apiLimiter, appLogsRouter);
app.use('/api/metrics', apiLimiter, metricsRouter);
app.use('/api/credentials', apiLimiter, credentialsRouter);
app.use('/api/equipment', apiLimiter, equipmentRouter);

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

const appNavigationPaths = new Set([
  '/',
  '/halls',
  '/login',
  '/admin',
  '/machine',
  '/change-password',
  '/forgot-password',
  '/reset-password',
  '/pdf-viewer',
]);

// ─── Globalny handler błędów Express ─────────────────────────────────────────
app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  appLogError(`Unhandled error: ${err.message}`, {
    stack: err.stack,
    path: req.path,
    method: req.method,
  });
  res.status(500).json({ error: 'Błąd serwera' });
});

// SPA fallback (tylko dla nawigacji HTML, nie dla assetów/API)
app.get('*', pageLimiter, (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ error: 'Nie znaleziono zasobu' });
  }

  if (path.extname(req.path) && !req.path.endsWith('.html')) {
    return res.status(404).end();
  }

  const normalizedPath = req.path.endsWith('.html')
    ? req.path.slice(0, -5)
    : req.path;

  if (!appNavigationPaths.has(normalizedPath)) {
    return res.status(404).end();
  }

  const acceptHeader = req.headers.accept ?? '';
  const isDocumentNavigation =
    req.headers['sec-fetch-dest'] === 'document' || acceptHeader.includes('text/html');

  if (!isDocumentNavigation) {
    return res.status(404).end();
  }

  return res.sendFile(path.join(__dirname, '../../frontend/halls.html'));
});

// ─── Nieobsłużone błędy Node.js ───────────────────────────────────────────────
process.on('uncaughtException', (err) => {
  appLogError(`uncaughtException: ${err.message}`, { stack: err.stack });
  console.error('uncaughtException:', err);
});

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  appLogError(`unhandledRejection: ${msg}`);
  console.error('unhandledRejection:', reason);
});

app.listen(PORT, () => {
  console.log(`Serwer działa na http://localhost:${PORT}`);
  appLogInfo('Serwer uruchomiony', { port: PORT, env: process.env.NODE_ENV });
});
