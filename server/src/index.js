import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Load repo-root .env before anything reads process.env
const envFile = resolve(dirname(fileURLToPath(import.meta.url)), '../../.env');
if (existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(envFile);
  } catch (e) {
    console.warn('[server] could not parse .env:', e.message);
  }
}

// The server must NEVER crash: log and keep serving.
process.on('uncaughtException', (err) => console.error('[server] uncaughtException (ignored):', err));
process.on('unhandledRejection', (err) => console.error('[server] unhandledRejection (ignored):', err));

const { createApp } = await import('./app.js');

const PORT = Number(process.env.PORT) || 3001;
const app = createApp();
const server = app.listen(PORT, () => {
  const gemini = (process.env.GEMINI_API_KEY || '').trim() && process.env.GEMINI_API_KEY !== 'your_gemini_api_key_here';
  console.log(`\n  Kiro-Ops API  http://localhost:${PORT}`);
  console.log(`  Gemini        ${gemini ? 'enabled' : 'offline fail-safe mode (set GEMINI_API_KEY to enable)'}\n`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(`[server] Port ${PORT} is already in use. Set PORT in .env or stop the other process.`);
  else console.error('[server] listen error:', err);
  process.exit(1);
});

const shutdown = () => {
  app.locals.stop?.();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
