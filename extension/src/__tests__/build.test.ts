import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript build script
import { build } from '../../build.mjs';

const DIST = resolve(import.meta.dirname, '../../dist');
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
const manifest = (target: string) => JSON.parse(readFileSync(join(DIST, target, 'manifest.json'), 'utf8')) as Record<string, any>;

beforeAll(() => build(), 60_000);

describe('the built extension', () => {
  it('asks for nothing beyond the page you click on', () => {
    for (const t of ['chrome', 'firefox']) {
      const m = manifest(t);
      expect(m.permissions).toEqual(['activeTab', 'scripting']);
      for (const key of ['host_permissions', 'optional_host_permissions', 'content_scripts', 'externally_connectable', 'web_accessible_resources']) expect(m[key], key).toBeUndefined();
    }
    expect(manifest('chrome').optional_permissions).toEqual(['declarativeContent']);
    expect(manifest('firefox').optional_permissions).toBeUndefined();
  });
  it('is not allowed to connect anywhere', () => {
    for (const t of ['chrome', 'firefox']) {
      const csp = manifest(t).content_security_policy.extension_pages as string;
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("connect-src 'none'");
      expect(csp).not.toMatch(/https?:|\*|unsafe/);
    }
  });
  it('lets Firefox match known pages by itself', () => {
    const m = manifest('firefox');
    expect(m.page_action.show_matches).toContain('*://iclr.cc/Conferences/2027*');
    expect(m.background).toBeUndefined();
    expect(m.browser_specific_settings.gecko.data_collection_permissions).toEqual({ required: ['none'] });
  });
  it.each(['chrome', 'firefox'])('%s: no file loads anything remote or can send anything', (t) => {
    for (const f of files(join(DIST, t))) {
      if (!/\.(js|css|html)$/.test(f)) continue;
      const code = readFileSync(f, 'utf8');
      expect(code, f).not.toMatch(/@import|fonts\.googleapis|url\(["']?https?:|src=["']https?:/);
      expect(code, f).not.toMatch(/\bXMLHttpRequest\b|sendBeacon|new WebSocket|EventSource|\bfetch\(/);
    }
  });
  it('ships the production build of React', () =>
    expect(readFileSync(join(DIST, 'chrome/popup.js'), 'utf8')).not.toMatch(/react-dom[-_]client\.development|Download the React DevTools/));
  it.each(['chrome', 'firefox'])('%s: every file the manifest names exists', (t) => {
    const m = manifest(t);
    const named = [...Object.values(m.icons), m.action.default_popup, ...Object.values(m.action.default_icon), m.background?.service_worker].filter(Boolean) as string[];
    for (const f of named) expect(statSync(join(DIST, t, f)).size).toBeGreaterThan(0);
  });
});
