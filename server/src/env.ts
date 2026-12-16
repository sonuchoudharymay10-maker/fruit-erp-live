import dotenv from 'dotenv';
import path from 'path';

// Load server/.env regardless of the current working directory.
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

// Local shells sometimes set PORT=0, so APP_PORT wins when it is a valid port.
// Hosting platforms (Render, Railway, Fly, Docker) set PORT instead.
function resolvePort(): number {
  const appPort = intEnv('APP_PORT', 0);
  if (appPort > 0) return appPort;
  const platformPort = intEnv('PORT', 0);
  if (platformPort > 0) return platformPort;
  return 4000;
}

function appOrigins(): string[] {
  const origins = (process.env.APP_ORIGIN || 'http://localhost:5173,http://localhost:4000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  // Render sets RENDER_EXTERNAL_URL to the public https://<name>.onrender.com URL.
  const publicUrl = (process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/$/, '');
  if (publicUrl && !origins.includes(publicUrl)) origins.push(publicUrl);
  return origins;
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  host: process.env.APP_HOST || '127.0.0.1',
  port: resolvePort(),
  databaseUrl: process.env.DATABASE_URL || '',
  timezone: process.env.BUSINESS_TIMEZONE || 'Asia/Kolkata',
  cookieName: process.env.SESSION_COOKIE_NAME || 'fruit_session',
  sessionHours: intEnv('SESSION_HOURS', 12),
  appOrigins: appOrigins(),
  seedAdminEmail: process.env.SEED_ADMIN_EMAIL || 'admin@fruiterp.local',
  seedAdminPassword: process.env.SEED_ADMIN_PASSWORD || 'Owner@12345',
  backupsDir: process.env.BACKUP_DIR
    ? path.resolve(process.env.BACKUP_DIR)
    : path.resolve(__dirname, '..', 'backups'),
  webDistDir: path.resolve(__dirname, '..', '..', 'web', 'dist'),
};
