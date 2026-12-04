/**
 * Vercel entrypoint (service "server"). Vercel runs the exported Express app as a function and
 * owns the HTTP listener, so this file must NOT call app.listen. Local dev keeps using src/index.js.
 */
import { createApp } from './app.js';

// Same safety net as src/index.js: the API must never crash on a stray rejection.
process.on('uncaughtException', (err) => console.error('[server] uncaughtException (ignored):', err));
process.on('unhandledRejection', (err) => console.error('[server] unhandledRejection (ignored):', err));

export default createApp();
