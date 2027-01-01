import path from 'node:path';
import { build } from 'vite';

export default async function globalSetup(): Promise<void> {
  const frontendRoot = path.resolve(import.meta.dirname, '..');
  await build({
    root: frontendRoot,
    configFile: path.join(frontendRoot, 'vite.config.ts'),
    logLevel: 'warn',
  });
}
