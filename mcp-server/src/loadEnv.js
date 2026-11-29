import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Loads the repo-root .env (if present) without overriding real environment variables. */
export function loadRootEnv() {
  const file = resolve(dirname(fileURLToPath(import.meta.url)), '../../.env');
  if (existsSync(file) && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(file);
    } catch {
      /* ignore malformed .env */
    }
  }
}
