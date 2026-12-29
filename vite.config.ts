import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Produces a portable, double-click-ready index.html (works over file:// without a web server):
 * - Bundles JS as classic IIFE (no type="module" / CORS restriction) and inlines JS + CSS into index.html
 * - Embeds public/styles/*.jpt directly into index.html
 * - Emits sample-data.js alongside index.html so the large built-in sample image loads on demand over file://
 */
function jigsawPortableSingleFilePlugin(): Plugin {
  return {
    name: 'jigsaw-portable-single-file',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const htmlAsset = bundle['index.html'];
      if (!htmlAsset || htmlAsset.type !== 'asset' || typeof htmlAsset.source !== 'string') {
        return;
      }

      let html = htmlAsset.source;

      // Inline CSS assets into <head>
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === 'asset' && fileName.endsWith('.css') && typeof item.source === 'string') {
          const escapedCss = item.source.replace(/<\/style/gi, '<\\/style');
          const linkRe = new RegExp(
            `<link\\s+[^>]*href=["']\\.?/?${fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`,
            'gi'
          );
          html = html.replace(linkRe, '');
          html = html.replace('</head>', () => `    <style>\n${escapedCss}\n    </style>\n  </head>`);
          delete bundle[fileName];
        }
      }

      // Collect embedded styles from public/
      const publicDir = resolve(process.cwd(), 'public');
      const stylesDir = join(publicDir, 'styles');
      const embeddedStyles: Record<string, string> = {};
      if (existsSync(stylesDir)) {
        for (const entry of readdirSync(stylesDir)) {
          if (entry.toLowerCase().endsWith('.jpt')) {
            embeddedStyles[entry] = readFileSync(join(stylesDir, entry), 'utf8');
          }
        }
      }

      const embeddedBootstrap =
        `window.__JIGSAW_EMBEDDED_STYLES__=${JSON.stringify(embeddedStyles)};`;

      // Prepare third-party license banner for bundled runtime dependencies
      const earcutLicensePath = resolve(process.cwd(), 'node_modules', 'earcut', 'LICENSE');
      let licenseBanner = '';
      if (existsSync(earcutLicensePath)) {
        const rawLicense = readFileSync(earcutLicensePath, 'utf8')
          .trim()
          .replace(/\*\//g, '*\\/')
          .replace(/<\/script/gi, '<\\/script');
        licenseBanner = `/*!\n * Third-Party Licenses (bundled runtime dependencies)\n *\n * earcut (https://github.com/mapbox/earcut)\n${rawLicense
          .split(/\r?\n/)
          .map((line: string) => (line ? ` * ${line}` : ' *'))
          .join('\n')}\n */\n`;
      }

      // Inline entry JS chunk as a classic <script> before </body>
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === 'chunk' && item.isEntry) {
          const escapedJs = item.code.replace(/<\/script/gi, '<\\/script');
          const escapedBootstrap = embeddedBootstrap.replace(/<\/script/gi, '<\\/script');
          const scriptRe = new RegExp(
            `<script\\s+[^>]*src=["']\\.?/?${fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>\\s*</script>`,
            'gi'
          );
          html = html.replace(scriptRe, '');
          html = html.replace(
            '</body>',
            () => `    <script>${escapedBootstrap}</script>\n    <script>\n${licenseBanner}${escapedJs}\n    </script>\n  </body>`
          );
          delete bundle[fileName];
        }
      }

      htmlAsset.source = html;

      // Emit lazy-loadable sample-data.js for file:// sample image support
      const samplePath = join(publicDir, 'sample.jpg');
      if (existsSync(samplePath)) {
        const sampleB64 = readFileSync(samplePath).toString('base64');
        this.emitFile({
          type: 'asset',
          fileName: 'sample-data.js',
          source: `window.__JIGSAW_SAMPLE_B64__=${JSON.stringify(sampleB64)};\n`,
        });
      }
    },
  };
}

export default defineConfig({
  base: './',
  build: {
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
      },
    },
  },
  plugins: [jigsawPortableSingleFilePlugin()],
  server: {
    port: 5173,
    open: false,
  },
});
