/**
 * Drives the built extension in a real Chromium through its toolbar button, so `activeTab` is
 * granted exactly as it is for a person. Conference addresses are answered from ../fixtures; no site is contacted.
 *
 *   npm run ext:build && node extension/e2e/try-chrome.cjs [folder for screenshots]
 *
 * Needs Playwright with its Chromium, which is not a dependency of this repo.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const EXT = path.resolve(__dirname, '../dist/chrome');
const fixture = (name) => fs.readFileSync(path.resolve(__dirname, `../fixtures/${name}.html`), 'utf8');
const PAGES = {
  'https://iclr.cc/Conferences/2027/CallForPapers': fixture('table-extended'),
  'https://scia2027.org/': fixture('list-prose'),
  'https://symposium.example/2028?sessionid=abc': fixture('definition-cards'),
};
const shots = process.argv[2];

/** Playwright does not surface action popups as pages, so this speaks CDP to the popup directly. */
async function openPopup(cdp, extensionId, url) {
  const all = async () => (await cdp.send('Target.getTargets', { filter: [{}] })).targetInfos;
  const page = (await all()).find((t) => t.type === 'page' && t.url === url);
  await cdp.send('Extensions.triggerAction', { id: extensionId, targetId: (await all()).find((t) => t.type === 'tab' && t.url === url).targetId });
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await new Promise((r) => setTimeout(r, 100));
    target = (await all()).find((t) => t.type === 'page' && t.url.endsWith('/popup.html'));
  }
  assert(page && target, 'the popup opened');
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
  let next = 0;
  const waiting = new Map();
  const requests = [];
  const listen = (e) => {
    if (e.sessionId !== sessionId) return;
    const m = JSON.parse(e.message);
    if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
    if (m.id) waiting.get(m.id)?.(m);
  };
  cdp.on('Target.receivedMessageFromTarget', listen);
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).catch(reject);
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Network.enable');
  await evaluate(`new Promise(async (r) => { while (/Reading the page/.test(document.body.innerText) || !document.querySelector('.px-block')) await new Promise((t) => setTimeout(t, 50)); r(); })`);
  return {
    requests,
    evaluate,
    text: () => evaluate('document.body.innerText'),
    tick: (label) => evaluate(`[...document.querySelectorAll('.px-rows li')].find((l) => l.querySelector('strong').textContent === ${JSON.stringify(label)}).querySelector('input[type=checkbox]').click()`),
    press: (name) => evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(name)}).click()`),
    fill: (selector, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`),
    shot: async (name, scheme) => {
      if (!shots) return;
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      const [width, height] = await evaluate('[innerWidth, innerHeight]');
      const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 2 } });
      fs.writeFileSync(path.join(shots, `${name}-${scheme}.png`), Buffer.from(data, 'base64'));
    },
    close: async () => {
      cdp.off('Target.receivedMessageFromTarget', listen);
      await cdp.send('Target.closeTarget', { targetId: target.targetId });
    },
  };
}

(async () => {
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-dl-'));
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--enable-unsafe-extension-debugging', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  try {
    await context.route(/^https?:/, (r) => {
      const body = PAGES[r.request().url()];
      return body ? r.fulfill({ contentType: 'text/html', body }) : r.abort();
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const id = worker.url().split('/')[2];
    const cdp = await context.browser().newBrowserCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    const tab = await context.newPage();
    const visit = async (url) => {
      await tab.goto(url);
      await tab.bringToFront();
      return openPopup(cdp, id, tab.url());
    };
    const saved = async (popup) => {
      const before = new Set(fs.readdirSync(downloads));
      await popup.press('Download');
      for (let i = 0; i < 50; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const file = fs.readdirSync(downloads).find((f) => !before.has(f) && f.endsWith('.json'));
        if (file) return { file, json: JSON.parse(fs.readFileSync(path.join(downloads, file), 'utf8')) };
      }
      throw new Error('nothing was downloaded');
    };

    // A known page: recognised, compared, exported.
    let p = await visit('https://iclr.cc/Conferences/2027/CallForPapers');
    let text = await p.text();
    assert.match(text, /Recognised by its address/);
    assert.match(text, /0 changes/);
    assert.equal(await p.evaluate(`document.querySelectorAll('.px-rows input[type=checkbox]:checked').length`), 0, 'nothing is ticked for the reader');
    assert.equal(await p.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Download').disabled`), true);
    assert.equal(await p.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'), false, 'no sideways scrolling');
    await p.shot('known', 'light');
    await p.shot('known', 'dark');
    await p.fill('.px-year input', '2027');
    await p.evaluate(`new Promise((r) => setTimeout(r, 50))`);
    await p.press('Use year');
    const settle = () => p.evaluate(`new Promise((r) => setTimeout(r, 50))`);
    const focused = () => p.evaluate(`document.activeElement.tagName + ' ' + document.activeElement.type`);
    await settle();
    assert.equal(await focused(), 'INPUT checkbox', 'focus moves on to the row');
    await p.press('Undo');
    await settle();
    assert.equal(await focused(), 'INPUT text', 'undo asks for the year again');
    await p.fill('.px-year input', '2027');
    await settle();
    await p.press('Use year');
    await settle();
    await p.evaluate(`document.querySelectorAll('.px-rows input[type=checkbox]:not(:disabled)').forEach((c) => c.click())`);
    await p.shot('ticked', 'dark');
    let { file, json } = await saved(p);
    assert.match(file, /^confgraph-iclr-2027-/);
    assert(json.changes.length > 0);
    assert(json.record.deadlines.some((d) => d.stage === 'Camera-ready' && d.date === '2027-03-01'));
    assert.deepEqual(json.otherDeadlines.map((d) => d.stage), ['Workshop proposals']);
    await p.press('Copy proposal');
    assert.match(await p.evaluate(`new Promise((r) => setTimeout(() => r(document.body.innerText), 200))`), /Copied\./);
    assert.equal(await p.evaluate(`fetch('https://iclr.cc/').then(() => 'sent', () => 'blocked')`), 'blocked', 'the extension cannot send');
    assert.deepEqual(p.requests.filter((u) => /^https?:/.test(u) && u !== 'https://iclr.cc/'), []);

    // Marking known pages: off, on, off.
    const rules = () => p.evaluate(`new Promise((r) => chrome.declarativeContent ? chrome.declarativeContent.onPageChanged.getRules(undefined, (x) => r(x.map((y) => y.conditions.length))) : r('no access'))`);
    const mark = async () => {
      await p.evaluate(`[...document.querySelectorAll('label.px-row')].at(-1).querySelector('input').click()`);
      await new Promise((r) => setTimeout(r, 500));
    };
    assert.equal(await rules(), 'no access');
    await mark();
    const [count] = await rules();
    assert(count > 50, `the browser holds ${count} addresses`);
    await mark();
    assert.equal(await p.evaluate(`chrome.permissions.contains({ permissions: ['declarativeContent'] })`), false);
    await p.close();

    // Prose, an ambiguous date and an unknown timezone.
    p = await visit('https://scia2027.org/');
    text = await p.text();
    assert.match(text, /The page says CET/);
    await p.evaluate(`document.querySelector('details').open = true`);
    assert.match(await p.text(), /Day and month could be either way round/);
    await p.shot('prose', 'light');
    await p.shot('prose', 'dark');
    await p.close();

    // A page nobody knows: a new conference, with its session parameter removed.
    p = await visit('https://symposium.example/2028?sessionid=abc');
    assert.match(await p.text(), /Choose the conference/);
    await p.press('Not listed? Propose it');
    assert.equal(await p.evaluate(`document.querySelector('#addition').value`), 'new');
    for (const [i, v] of ['EST', 'Example Symposium on Testing'].entries()) await p.evaluate(`document.querySelectorAll('.px-form input')[${i}].id = 'f${i}'`).then(() => p.fill(`#f${i}`, v));
    await p.tick('Abstract');
    await p.tick('Paper');
    await p.fill('select[aria-label^="Which deadline"]', 'Supplementary');
    await p.evaluate(`new Promise((r) => setTimeout(r, 50))`);
    for (const l of ['Abstract', 'Paper', 'Supplementary']) await p.tick(l);
    await p.shot('new', 'light');
    ({ json } = await saved(p));
    assert.equal(json.series.id, 'est');
    assert.equal(json.record.id, 'est-2028');
    assert.equal(json.source.url, 'https://symposium.example/2028');
    assert.equal(json.record.deadlines.length, 3);
    await p.close();

    // A page no extension may read.
    p = await visit('chrome://version/');
    assert.match(await p.text(), /This page can’t be read/);
    await p.close();
    console.log('ok: read, compared, exported, marked, refused');
  } finally {
    await context.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
