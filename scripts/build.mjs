import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as esbuild from 'esbuild';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');

function rmrf(target) {
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

async function build() {
  rmrf(distDir);
  fs.mkdirSync(distDir, { recursive: true });

  const entryPoint = fs.existsSync(path.join(rootDir, 'src', 'main.js'))
    ? path.join(rootDir, 'src', 'main.js')
    : path.join(rootDir, 'game.js');

  await esbuild.build({
    entryPoints: [entryPoint],
    outfile: path.join(distDir, 'game.min.js'),
    bundle: true,
    format: 'iife',
    minify: true,
    sourcemap: true,
    target: ['es2018'],
  });

  if (fs.existsSync(path.join(rootDir, 'widget.js'))) {
    await esbuild.build({
      entryPoints: [path.join(rootDir, 'widget.js')],
      outfile: path.join(distDir, 'widget.js'),
      bundle: false,
      format: 'iife',
      minify: true,
      sourcemap: false,
      target: ['es2018'],
    });
  }

  const staticFiles = [
    'styles.css',
    'config.js',
    'analytics.js',
    'boot.js',
    'legal-page.js',
    'manifest.json',
    'icon.svg',
    'icon-192.png',
    'icon-512.png',
    'apple-touch-icon.png',
    'og-image.png',
    'robots.txt',
    'sitemap.xml',
  ];

  for (const f of staticFiles) {
    copyRecursive(path.join(rootDir, f), path.join(distDir, f));
  }

  const staticDirs = ['fonts', 'developers', 'dashboard', 'get-started', 'privacy-policy', 'terms-of-service', 'dpa'];
  for (const d of staticDirs) {
    copyRecursive(path.join(rootDir, d), path.join(distDir, d));
  }

  // Rewrite index.html to load dist/game.min.js
  let indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  indexHtml = indexHtml.replace(
    /<script\b[^>]*\bsrc="(?:src\/main\.js|game\.js)"[^>]*><\/script>/i,
    '<script defer src="game.min.js"></script>'
  );
  if (!indexHtml.includes('game.min.js')) {
    throw new Error('Failed to rewrite game script tag in dist/index.html');
  }
  fs.writeFileSync(path.join(distDir, 'index.html'), indexHtml, 'utf8');

  // Generate dist/sw.js with asset-derived cache hash & CORE_ASSETS
  const swTemplate = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  const coreCandidates = [
    './',
    './index.html',
    './styles.css',
    './boot.js',
    './config.js',
    './analytics.js',
    './game.min.js',
    './widget.js',
    './manifest.json',
    './icon.svg',
    './icon-192.png',
    './icon-512.png',
    './apple-touch-icon.png',
    './fonts/press-start-2p-latin.woff2',
    './fonts/vt323-latin.woff2',
  ];

  const existingCoreAssets = coreCandidates.filter((asset) => {
    if (asset === './') return true;
    return fs.existsSync(path.join(distDir, asset.replace(/^\.\//, '')));
  });

  const hash = crypto.createHash('sha256');
  for (const asset of existingCoreAssets) {
    hash.update(asset);
    if (asset !== './') {
      const p = path.join(distDir, asset.replace(/^\.\//, ''));
      hash.update(fs.readFileSync(p));
    }
  }
  const cacheVersion = `brainsweep-pwa-${hash.digest('hex').slice(0, 10)}`;

  const coreAssetsLiteral = `[\n${existingCoreAssets.map((a) => `  '${a}',`).join('\n')}\n]`;
  const builtSw = swTemplate
    .replace(/const CACHE_NAME = '[^']+';/, `const CACHE_NAME = '${cacheVersion}';`)
    .replace(/const CORE_ASSETS = \[[\s\S]*?\];/, `const CORE_ASSETS = ${coreAssetsLiteral};`);

  fs.writeFileSync(path.join(distDir, 'sw.js'), builtSw, 'utf8');

  const gameMinBytes = fs.statSync(path.join(distDir, 'game.min.js')).size;
  const widgetBytes = fs.existsSync(path.join(distDir, 'widget.js'))
    ? fs.statSync(path.join(distDir, 'widget.js')).size
    : 0;
  console.log(`Built dist/game.min.js (${gameMinBytes} bytes), dist/widget.js (${widgetBytes} bytes), SW cache=${cacheVersion}`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
