// Checks PWA configuration consistency: service worker cache list, versions, relative paths.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_VERSION } from '../js/config.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

function listFiles(dir) {
  if (!existsSync(join(ROOT, dir))) return [];
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    return statSync(join(ROOT, rel)).isDirectory() ? listFiles(rel) : [rel];
  });
}

const sw = read('sw.js');
const assets = [...sw.match(/const ASSETS = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

describe('service worker', () => {
  it('cache name contains the app version', () => {
    expect(sw).toContain(`const CACHE_NAME = 'prueffit-v${APP_VERSION}';`);
  });

  it('every cached path is relative and exists', () => {
    const missing = assets.filter((a) => a !== './' && !existsSync(join(ROOT, a)));
    expect(assets.every((a) => a.startsWith('./'))).toBe(true);
    expect(missing).toEqual([]);
  });

  it('caches every app file (css, js, data, icons, vendor, img)', () => {
    const appFiles = ['css', 'js', 'data', 'icons', 'vendor', 'img']
      .flatMap(listFiles)
      .filter((f) => !f.endsWith('.md'))
      .map((f) => `./${f}`);
    const notCached = appFiles.filter((f) => !assets.includes(f));
    expect(notCached).toEqual([]);
  });

  it('caches the entry files and has no duplicates', () => {
    for (const f of ['./', './index.html', './manifest.webmanifest']) expect(assets).toContain(f);
    expect(new Set(assets).size).toBe(assets.length);
  });
});

describe('versions', () => {
  it('package.json and config.js agree', () => {
    expect(JSON.parse(read('package.json')).version).toBe(APP_VERSION);
  });
});

describe('manifest and index.html', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  const html = read('index.html');

  it('manifest is configured for GitHub Pages subpaths', () => {
    expect(manifest.name).toContain('PrüfFit');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    for (const icon of manifest.icons) expect(existsSync(join(ROOT, icon.src)), icon.src).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512')).toBe(true);
  });

  it('index.html has the iPhone meta tags', () => {
    expect(html).toMatch(/name="viewport"[^>]*viewport-fit=cover/);
    expect(html).toContain('name="apple-mobile-web-app-capable"');
    expect(html).toContain('name="apple-mobile-web-app-title" content="PrüfFit"');
    expect(html).toContain('name="theme-color"');
    expect(html).toContain('rel="apple-touch-icon" href="./icons/apple-touch-icon.png"');
  });

  it('uses only relative paths in src/href/fetch', () => {
    const files = ['index.html', 'sw.js', ...listFiles('js')];
    const offenders = [];
    for (const f of files) {
      const text = read(f);
      for (const m of text.matchAll(/(?:src|href)="\/|fetch\(['"`]\/|register\(['"`]\//g)) offenders.push(`${f}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });

  it('logic modules do not touch the DOM', () => {
    const offenders = ['grading', 'stats', 'storage', 'questions', 'quiz', 'leitner', 'exam', 'transfer']
      .filter((m) => /\b(document|window)\b/.test(read(`js/${m}.js`)));
    expect(offenders).toEqual([]);
  });

  it('never uses alert(), confirm() or prompt()', () => {
    const offenders = listFiles('js').filter((f) => /(?<![.\w])(alert|confirm|prompt)\(/.test(read(f)));
    expect(offenders).toEqual([]);
  });
});

describe('service worker: runtime cache', () => {
  /** Runs sw.js with stubs; returns the paths put into the cache for one request answered with `status`. */
  async function cachedAfter(status, { match = async () => undefined, mode = 'no-cors', path = 'pdf/a.pdf' } = {}) {
    const handlers = {};
    const puts = [];
    const self = { location: new URL('https://x.test/prueffit/sw.js'), addEventListener: (type, fn) => { handlers[type] = fn; } };
    const caches = { match, open: async () => ({ put: async (req) => { puts.push(new URL(req.url).pathname); } }) };
    const response = { ok: true, status, type: 'basic', clone: () => response };
    new Function('self', 'caches', 'fetch', read('sw.js'))(self, caches, async () => response);
    let answer;
    handlers.fetch({ request: { method: 'GET', mode, url: `https://x.test/prueffit/${path}` }, respondWith: (p) => { answer = p; } });
    expect(await answer).toBe(response);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    return puts;
  }

  it('caches complete files but not partial answers to range requests (Cache.put would reject)', async () => {
    expect(await cachedAfter(200)).toEqual(['/prueffit/pdf/a.pdf']);
    expect(await cachedAfter(206)).toEqual([]);
  });

  it('a cache that cannot be read counts as a miss: the file comes from the network', async () => {
    const match = async () => { throw new Error('broken cache'); };
    expect(await cachedAfter(200, { match, path: 'js/app.js' })).toEqual(['/prueffit/js/app.js']);
    expect(await cachedAfter(200, { match, mode: 'navigate', path: '' })).toEqual([]);
  });
});
