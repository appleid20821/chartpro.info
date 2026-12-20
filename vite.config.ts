import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const ROOT_DIR = import.meta.dirname;

/**
 * Rewrites `import { IconA, IconB } from 'lucide-react'` into direct per-icon ESM imports
 * so Vite/Rolldown never loads the 1,650-file lucide-react barrel during build.
 * Cuts build module count by ~90% and prevents OOM `Killed` errors on low-RAM containers.
 */
function optimizeLucideImports(): Plugin {
  const iconMap = new Map<string, string>();
  const barrelPath = path.resolve(ROOT_DIR, 'node_modules/lucide-react/dist/esm/lucide-react.js');

  if (fs.existsSync(barrelPath)) {
    const content = fs.readFileSync(barrelPath, 'utf8');
    const lineRe = /export\s*\{([^}]+)\}\s*from\s*['"](\.\/icons\/[^'"]+)['"]/g;
    let match: RegExpExecArray | null;
    while ((match = lineRe.exec(content)) !== null) {
      const specifiers = match[1];
      const relTarget = match[2];
      const fullTarget = `lucide-react/dist/esm/${relTarget.replace(/^\.\//, '')}`;
      const aliasRe = /default\s+as\s+([A-Za-z0-9_]+)/g;
      let aliasMatch: RegExpExecArray | null;
      while ((aliasMatch = aliasRe.exec(specifiers)) !== null) {
        iconMap.set(aliasMatch[1], fullTarget);
      }
    }
  }

  return {
    name: 'optimize-lucide-imports',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (iconMap.size === 0 || !code.includes('lucide-react') || id.includes('node_modules')) {
        return null;
      }
      const importRe = /import\s*\{([^}]+)\}\s*from\s*['"]lucide-react['"]\s*;?/g;
      let changed = false;
      const rewritten = code.replace(importRe, (fullMatch, rawSpecifiers: string) => {
        const specs = rawSpecifiers
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const directLines: string[] = [];
        const fallbackSpecs: string[] = [];

        for (const spec of specs) {
          if (spec.startsWith('type ')) {
            fallbackSpecs.push(spec);
            continue;
          }
          const parts = spec.split(/\s+as\s+/);
          const importedName = parts[0].trim();
          const localName = (parts[1] ?? parts[0]).trim();
          const target = iconMap.get(importedName);
          if (target) {
            directLines.push(`import ${localName} from '${target}';`);
          } else {
            fallbackSpecs.push(spec);
          }
        }

        if (directLines.length === 0) return fullMatch;
        changed = true;
        if (fallbackSpecs.length > 0) {
          directLines.push(`import { ${fallbackSpecs.join(', ')} } from 'lucide-react';`);
        }
        return directLines.join('\n');
      });

      return changed ? {code: rewritten, map: null} : null;
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      optimizeLucideImports(),
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'lightweight-charts',
      ],
    },
    build: {
      sourcemap: false,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 1800,
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
