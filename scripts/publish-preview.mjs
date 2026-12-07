// Copies the production build (dist/) to the project root so static
// previews that serve the repository folder can load the compiled app.
import { cpSync, existsSync, rmSync } from 'node:fs';

if (!existsSync('dist/index.html')) {
  console.error('dist/index.html not found. Run vite build first.');
  process.exit(1);
}

rmSync('assets', { recursive: true, force: true });
cpSync('dist/assets', 'assets', { recursive: true });
cpSync('dist/index.html', 'index.html');
console.log('Copied dist/ build to project root (index.html + assets/).');
