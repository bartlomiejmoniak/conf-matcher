/**
 * Builds extension/dist/chrome (also for Edge) and extension/dist/firefox from one source.
 *
 *   npm run ext:build
 */
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { build as viteBuild, runnerImport } from 'vite';

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, '..');
const DIST = join(HERE, 'dist');
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

/** Colours come from the design system, like everywhere else. */
function iconColors() {
  const system = readdirSync(join(ROOT, '_ds')).find((d) => d.startsWith('modernist-'));
  const css = readFileSync(join(ROOT, '_ds', system, 'styles.css'), 'utf8');
  const token = (name) => {
    const hex = css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1];
    if (!hex) throw new Error(`design token --${name} not found`);
    return hex;
  };
  return { idle: token('color-neutral-600'), known: token('color-accent'), mark: token('color-bg') };
}

/** The design system loads its font from Google. Here that would be a network request, so the font is bundled. */
const dropRemoteImports = {
  name: 'confgraph:drop-remote-imports',
  enforce: 'pre',
  transform: (code, id) => (id.split('?')[0].endsWith('.css') ? code.replace(/@import\s+url\(['"]?https?:[^)]*\)[^;]*;/g, '') : null),
};

function png(size, pixels) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6], 8); // 8 bits per channel, RGBA
  const rows = Array.from({ length: size }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.from(pixels.buffer, y * size * 4, size * 4)]));
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

function manifests(patterns, sizes) {
  const icons = (state) => Object.fromEntries(sizes.map((n) => [n, `icons/${state}-${n}.png`]));
  const base = {
    manifest_version: 3,
    name: 'Confgraph page reader',
    version,
    description: 'Reads deadlines from the conference page you have open, on your device, and compares them with Confgraph.',
    icons: icons('known'),
    action: { default_title: 'Read this page with Confgraph', default_popup: 'popup.html', default_icon: icons('idle') },
    permissions: ['activeTab', 'scripting'],
    content_security_policy: {
      extension_pages: "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'",
    },
  };
  return {
    chrome: {
      ...base,
      minimum_chrome_version: '120',
      optional_permissions: ['declarativeContent'],
      background: { service_worker: 'background.js', type: 'module' },
    },
    firefox: {
      ...base,
      // Firefox compares addresses itself and shows this button in the address bar.
      page_action: { default_title: 'Confgraph knows this conference', default_popup: 'popup.html', default_icon: icons('known'), show_matches: patterns },
      browser_specific_settings: {
        gecko: { id: 'page-reader@confgraph', strict_min_version: '140.0', data_collection_permissions: { required: ['none'] } },
      },
    },
  };
}

const load = async (file) => (await runnerImport(join(HERE, 'src', file), { configFile: false, root: HERE, logLevel: 'error' })).module;

export async function build() {
  const [{ knownPages }, { firefoxPatterns }, { iconPixels, ICON_SIZES }, { venues }] = await Promise.all(['identify.ts', 'recognise.ts', 'icon.ts', 'data.ts'].map(load));
  const colors = iconColors();
  rmSync(DIST, { recursive: true, force: true });

  // React picks its development build by NODE_ENV, which a test runner sets to "test".
  const mode = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  await viteBuild({
    configFile: false,
    root: HERE,
    base: './',
    logLevel: 'warn',
    plugins: [dropRemoteImports, react()],
    define: { __ICON_COLORS__: JSON.stringify(colors) },
    build: {
      outDir: join(DIST, 'chrome'),
      target: 'es2022',
      modulePreload: false,
      rollupOptions: {
        input: { popup: join(HERE, 'popup.html'), background: join(HERE, 'src/background.ts') },
        output: { entryFileNames: '[name].js', chunkFileNames: 'assets/[name].js', assetFileNames: 'assets/[name][extname]' },
      },
    },
  }).finally(() => {
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
  });

  mkdirSync(join(DIST, 'chrome/icons'));
  for (const state of ['idle', 'known']) {
    for (const n of ICON_SIZES) writeFileSync(join(DIST, `chrome/icons/${state}-${n}.png`), png(n, iconPixels(n, state, colors)));
  }
  cpSync(join(DIST, 'chrome'), join(DIST, 'firefox'), { recursive: true });
  rmSync(join(DIST, 'firefox/background.js'));

  for (const [target, manifest] of Object.entries(manifests(firefoxPatterns(knownPages(venues)), ICON_SIZES))) {
    writeFileSync(join(DIST, target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await build();
  console.log(`Built ${join(DIST, 'chrome')} and ${join(DIST, 'firefox')}`);
}
