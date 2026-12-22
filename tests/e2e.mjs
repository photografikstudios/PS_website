// Browser tests (Playwright, Chromium). Run: node tests/e2e.mjs
// Remote media is intercepted and replaced with a local fixture so tests are deterministic.
import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import { start } from './serve.mjs';
import { loadWork } from '../src/lib/work-load.js';
const loadWorkRecords = () => loadWork(new URL('..', import.meta.url).pathname);

// Oct 19: this suite serves dist/ as it is and never builds it. A dist/ older than the content or code tests the old
// site (a stale one reported James's new Barba photo as missing), so say so first instead of failing elsewhere.
const { statSync, readdirSync, existsSync } = await import('node:fs');
const newest = (d) => readdirSync(d, { withFileTypes: true }).reduce((t, e) => Math.max(t, e.isDirectory() ? newest(`${d}/${e.name}`) : statSync(`${d}/${e.name}`).mtimeMs), 0);
const repo = new URL('..', import.meta.url).pathname;
let staleDist = null;
try {
  const built = statSync(`${repo}dist/index.html`).mtimeMs; const src = Math.max(...['content', 'src', 'static'].map((d) => newest(repo + d)));
  if (src > built) staleDist = `dist/ was built ${Math.round((src - built) / 1000)} s before the latest change in content/, src/ or static/`;
} catch { staleDist = 'dist/ has not been built'; }
if (staleDist) console.log(`\nWARNING  PREREQUISITE: ${staleDist}. Run npm run build, then npm run test:e2e. Results below test the old site.\n`);

const fixture = await readFile(new URL('./fixtures/vertical.webm', import.meta.url));
const server = await start(0);
const base = `http://localhost:${server.address().port}`;
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
const results = [];
const shots = new URL('../docs/screenshots/', import.meta.url).pathname;
await mkdir(shots, { recursive: true });

const mp4Tracks = (buf) => { // handler types of every trak in the moov box
  const b = Buffer.from(buf); let i = 0; let moov = null;
  while (i + 8 <= b.length) { let size = b.readUInt32BE(i); const type = b.toString('latin1', i + 4, i + 8); if (size === 1) size = Number(b.readBigUInt64BE(i + 8)); if (size < 8) break; if (type === 'moov') { moov = b.subarray(i, i + size); break; } i += size; }
  if (!moov) return null; const out = []; let j = 0;
  while ((j = moov.indexOf('hdlr', j, 'latin1')) !== -1) { out.push(moov.toString('latin1', j + 12, j + 16)); j += 4; }
  return out;
};
async function newPage(viewport = { width: 1280, height: 900 }, opts = {}) {
  const ctx = await browser.newContext({ viewport, ...opts });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.route(/\/media\/photografik-2027\//, (r) => r.fulfill({ status: 200, contentType: 'video/webm', body: fixture }));
  await page.route(/\/v\/[^/]+\.mp4/, (r) => r.fulfill({ status: 200, contentType: 'video/webm', body: fixture }));
  await page.route(/\/v\/[^/]+\.webp/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="100%" height="100%" fill="#55615c"/></svg>' }));
  await page.route(/\/images\/photografik-2027\//, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1000"><rect width="100%" height="100%" fill="#6b7a78"/></svg>' }));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  return page;
}

async function check(name, fn) {
  if (process.env.E2E_TEST_FILTER && !new RegExp(process.env.E2E_TEST_FILTER).test(name)) return;
  try { await fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, err: e.message.split('\n')[0] }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

await check('prerequisite: dist/ is built from the current content and code', async () => { assert(!staleDist, `${staleDist}. Run npm run build, then rerun npm run test:e2e.`); });

await check('a11y: Skip to content moves keyboard focus into the main landmark', async () => {
  for (const width of [1440, 390]) for (const route of ['/', '/contact']) {
    const p = await newPage({ width, height: 900 }, { reducedMotion: 'reduce' });
    await p.goto(base + route);
    await p.keyboard.press('Tab');
    assert(await p.evaluate(() => document.activeElement.classList.contains('skip')), 'skip link is the first keyboard stop');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.activeElement.id === 'main');
    await p.keyboard.press('Tab');
    assert(await p.locator('main').evaluate((main) => main.contains(document.activeElement)), 'next Tab stays in content instead of repeating header navigation');
    await p.context().close();
  }
});

// ---------- Pricing ----------
await check('pricing: starting prices shown before entry', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate/pricing');
  const lux = await p.textContent('[data-price-for="luxury-media"]');
  assert(lux.includes('Starting at') && lux.includes('$1,970'), lux);
  await p.context().close();
});

const boundaryCases = [
  [2500, { 'luxury-media': '$1,970', 'signature': '$2,985', 'photography': '$250' }],
  [2501, { 'luxury-media': '$2,140', 'signature': '$3,155', 'photography': '$305' }],
  [3500, { 'luxury-media': '$2,140', 'listing-starter': '$795' }],
  [3501, { 'luxury-media': '$2,315', 'listing-starter': '$870' }],
  [4500, { 'social-media': '$1,320', 'video-both': '$1,535' }],
  [4501, { 'social-media': '$1,420', 'video-both': '$1,640' }],
  [5500, { 'social-media': '$1,420', 'twilight': '$575' }],
  [5501, { 'social-media': '$1,515', 'floor-plan': '$350' }],
  [30000, { 'signature': '$7,560', 'floor-plan': '$950' }],
];
await check('pricing: every boundary updates all cards from one table', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate/pricing');
  for (const [sq, exp] of boundaryCases) {
    await p.fill('#sqft', String(sq));
    for (const [id, amt] of Object.entries(exp)) {
      const t = await p.textContent(`[data-price-for="${id}"]`);
      assert(t.includes(amt) && t.includes('Price for'), `${sq} ${id}: ${t}`);
    }
  }
  await p.context().close();
});

await check('pricing: 30,001 shows custom quote, fixed add-ons unchanged', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate/pricing');
  await p.fill('#sqft', '30001');
  const t = await p.textContent('[data-price-for="signature"]');
  assert(t.includes('Request a custom quote'), t);
  const fixed = await p.textContent('[data-fixed="listing-engine"]');
  assert(fixed.includes('$1,000'), fixed);
  await p.context().close();
});

await check('pricing: invalid input rejected politely on blur', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate/pricing');
  for (const [v, msg] of [['abc', 'as a number'], ['0', 'greater than zero'], ['-50', 'greater than zero'], ['2500.5', 'whole number']]) {
    await p.fill('#sqft', v);
    await p.locator('#sqft').blur();
    const err = await p.textContent('#sqft-error');
    assert(err.includes(msg), `${v}: ${err}`);
    assert((await p.getAttribute('#sqft', 'aria-invalid')) === 'true', 'aria-invalid');
    const lux = await p.textContent('[data-price-for="luxury-media"]');
    assert(lux.includes('Starting at'), 'reverts to starting');
  }
  await p.fill('#sqft', '');
  await p.locator('#sqft').blur();
  assert(await p.isHidden('#sqft-error'), 'blank shows no error');
  await p.context().close();
});

await check('pricing: live region announces band once (debounced)', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate/pricing');
  await p.type('#sqft', '3200', { delay: 30 });
  await p.waitForTimeout(900);
  const live = await p.textContent('#price-live');
  assert(live === 'Prices updated for 3,200 sq ft.', live);
  await p.context().close();
});

await check('pricing: tabs work by keyboard', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate/pricing');
  await p.focus('#tab-packages');
  await p.keyboard.press('ArrowRight');
  assert((await p.getAttribute('#tab-photo', 'aria-selected')) === 'true', 'photo selected');
  assert(await p.isVisible('#panel-photo'), 'photo panel visible');
  await p.keyboard.press('End');
  assert((await p.getAttribute('#tab-addons', 'aria-selected')) === 'true', 'addons selected');
  await p.context().close();
});

await check('pricing: ?sqft= deep link', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate/pricing?sqft=4501');
  const t = await p.textContent('[data-price-for="luxury-media"]');
  assert(t.includes('$2,485'), t);
  await p.context().close();
});

// ---------- Compare table: James's Sep 25 corrections ----------
await check('compare: Book Now CTA to the booking portal; common inclusions shown as rows; Day-to-night video label', async () => {
  for (const vp of [{ width: 1440, height: 1000 }, { width: 375, height: 812 }]) {
    const p = await newPage(vp);
    await p.goto(base + '/real-estate#compare');
    const cta = p.locator('.cmp__cta a').first();
    assert((await cta.textContent()).trim().replace(/\s+/g, ' ').startsWith('Book Now'), `label ${await cta.textContent()}`);
    assert((await cta.getAttribute('href')) === 'https://photografikstudios.hd.pics/order', await cta.getAttribute('href'));
    assert((await p.textContent('.cmp__cta .small')).includes('Travel fees and sales tax are added at checkout'), 'checkout note kept');
    assert(await p.getByText('Book on HD Photo Hub').count() === 0, 'old label gone');
    const panel = p.locator('#cmp-panel-packages');
    const rows = await panel.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => ({ h: tr.querySelector('th').textContent.trim(), cells: [...tr.querySelectorAll('td')].filter((td) => getComputedStyle(td).display !== 'none').map((td) => td.textContent.trim()) })));
    for (const label of ['Standard interior and exterior photos', 'Drone photography']) {
      const r = rows.find((x) => x.h === label);
      assert(r && r.cells.length >= 2 && r.cells.every((c) => c === 'Included'), `${label}: ${JSON.stringify(r)}`);
      assert(await panel.locator('tr', { hasText: label }).isVisible(), `${label} visible`);
    }
    assert(rows.some((x) => x.h === 'Day-to-night video') && !rows.some((x) => x.h === 'Day-to-night'), 'day-to-night label');
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no overflow at ${vp.width}`);
    await p.context().close();
  }
});

// ---------- Service portfolios (no Work page, James Sep 25) ----------
await check('portfolios: every approved item appears on its own service page, once, and nowhere links to /work', async () => {
  const work = await loadWorkRecords();
  // Items marked gallery:false (e.g. the pricing floor-plan composite) are page art, not portfolio pieces.
  const approved = work.media.filter((m) => m.rights === 'approved' && m.published !== false && m.gallery !== false);
  const route = { 'real-estate': '/real-estate', 'agent-content': '/agent-content', 'architecture-design': '/architecture-design', commercial: '/commercial', 'creator-studios': '/creator-studios' };
  const p = await newPage();
  for (const [cat, path] of Object.entries(route)) {
    await p.goto(base + path);
    const html = await p.locator(cat === 'creator-studios' || cat === 'agent-content' ? 'main' : '#portfolio').evaluate((el) => el.outerHTML);
    const mine = approved.filter((m) => m.category === cat);
    let pageHtml = html;
    // Commercial (James, Sep 26): the index shows one card per project; every item lives on its project page.
    if (cat === 'commercial') for (const slug of new Set(mine.map((m) => m.project))) pageHtml += await (await fetch(`${base}/commercial/${slug}`)).text();
    // Architecture & design (owner correction, Sep 27): one card per project; the full set lives on each project page.
    if (cat === 'architecture-design') { pageHtml += await p.locator('main').evaluate((el) => el.outerHTML); for (const slug of new Set(mine.map((m) => m.project).filter(Boolean))) pageHtml += await (await fetch(`${base}/architecture-design/${slug}`)).text(); }
    // Creator Studios (James, Sep 26): media sit beside their sections across the page; the full set is on All sessions.
    if (cat === 'creator-studios') pageHtml += (await p.locator('main').evaluate((el) => el.outerHTML)) + await (await fetch(`${base}/creator-studios/sessions`)).text();
    const missing = mine.filter((m) => !pageHtml.includes(m.id) && !(m.src && pageHtml.includes(m.src)) && !(m.poster && pageHtml.includes(m.poster)));
    assert(missing.length === 0, `${path} missing ${missing.map((m) => m.id)}`);
  }
  for (const path of ['/', '/real-estate', '/agent-content', '/architecture-design', '/commercial', '/creator-studios', '/about', '/field-notes', '/404', '/commercial/revivaluxe']) {
    const r = await fetch(base + path); const h = await r.text();
    assert(!/href="\/work/.test(h), `${path} links to /work`);
  }
  await p.context().close();
});

await check('portfolios: /work and old project URLs redirect to their service destination, keeping intent without a stale ?category=', async () => {
  const cases = {
    '/work': '/#selected-work',
    '/work?category=real-estate': '/real-estate#portfolio',
    '/work?category=agent-content': '/agent-content#portfolio',
    '/work?category=Architecture-Design': '/architecture-design#portfolio',
    '/work?category=architecture-design': '/architecture-design#portfolio',
    '/work?category=commercial': '/commercial#portfolio',
    '/work?category=creator-studios': '/creator-studios',
    '/work?category=unknown': '/#selected-work',
    '/work?service=video&category=real-estate': '/real-estate?service=video#portfolio',
    '/work?service=video&category=commercial&utm_source=x': '/commercial#portfolio',
    '/work/revivaluxe': '/commercial/revivaluxe',
    '/work/lauryn-koke-daniel-gale-sothebys': '/real-estate/lauryn-koke-daniel-gale-sothebys',
    '/work/property-tour-agent-media': '/agent-content/property-tour-agent-media',
    '/work/yankee-home-builders': '/architecture-design/yankee-barn-builders', '/architecture-design/yankee-home-builders': '/architecture-design/yankee-barn-builders', '/architecture-design/99-hedges-lane': '/architecture-design/yankee-barn-builders',
    '/work/peterson-ramlowtan': '/architecture-design/peterson-ramlowtan',
    '/work/creator-studios': '/creator-studios/sessions',
    '/portfolio': '/#selected-work',
  };
  for (const [from, to] of Object.entries(cases)) {
    const r = await fetch(base + from, { redirect: 'manual' });
    assert([307, 308].includes(r.status) && r.headers.get('location') === to, `${from} -> ${r.status} ${r.headers.get('location')}`);
    const final = await fetch(base + to.split('#')[0]);
    assert(final.status === 200, `${to} ${final.status}`);
    // the anchor a legacy link lands on must exist on the page
    const anchor = to.split('#')[1];
    if (anchor) assert((await final.text()).includes(`id="${anchor}"`), `${to} has no #${anchor}`);
  }
  const p = await newPage();
  await p.goto(base + '/work?service=video&category=real-estate');
  assert((await p.inputValue('#rg-type')) === 'video', 'old service=video intent kept in the Real Estate gallery');
  await p.context().close();
});

// ---------- Video ----------
await check('video: plays inline in its frame, no dialog/route change, one at a time', async () => {
  const p = await newPage();
  await p.goto(base + '/commercial');
  const url = p.url();
  const players = p.locator('[data-video]');
  assert((await players.count()) >= 2, 'need two players');
  await players.nth(0).locator('.vplayer__start').click();
  // Optional on hosts without working audio output: use the player's mute state, never alter site behavior.
  if (process.env.E2E_MUTE_AUDIO === '1') await players.nth(0).locator('video').evaluate(v => { v.muted = true; });
  await p.waitForFunction(() => { const v = document.querySelectorAll('[data-video] video')[0]; return v && !v.paused && v.currentTime > 0; }, null, { timeout: 8000 }).catch(async e => { const state = await p.locator('[data-video] video').first().evaluate(v => ({ paused: v.paused, time: v.currentTime, ready: v.readyState, error: v.error?.message })); throw new Error(`First inline playback: ${JSON.stringify(state)} (${e.message})`); });
  assert((await p.locator('dialog[open], [role="dialog"]:visible').count()) === 0, 'no open dialog during inline playback');
  assert(p.url() === url, 'no route change');
  assert((await p.context().pages()).length === 1, 'no new tab');
  const inFrame = await players.nth(0).evaluate((el) => { const v = el.querySelector('video'); const a = el.getBoundingClientRect(), b = v.getBoundingClientRect(); return b.width <= a.width + 1 && b.height <= a.height + 1 && v.controls; });
  assert(inFrame, 'video stays inside frame with controls');
  await players.nth(1).scrollIntoViewIfNeeded();
  await players.nth(1).locator('.vplayer__start').click();
  await p.waitForFunction(() => { const v = document.querySelectorAll('[data-video] video'); return !v[1].paused && v[0].paused; }, null, { timeout: 8000 });
  await p.context().close();
});

await check('video: start button is keyboard operable and labelled', async () => {
  const p = await newPage();
  await p.goto(base + '/commercial');
  const btn = p.locator('[data-video] .vplayer__start').first();
  const label = await btn.getAttribute('aria-label');
  assert(label && label.startsWith('Play '), label);
  await btn.focus();
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => !document.querySelector('[data-video] video').paused, null, { timeout: 8000 });
  await p.context().close();
});

await check('video: pauses when scrolled offscreen', async () => {
  const p = await newPage({ width: 390, height: 780 });
  await p.goto(base + '/commercial');
  await p.locator('[data-video] .vplayer__start').first().click();
  await p.waitForFunction(() => !document.querySelector('[data-video] video').paused, null, { timeout: 8000 });
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.waitForFunction(() => document.querySelector('[data-video] video').paused, null, { timeout: 5000 });
  await p.context().close();
});

await check('video: every player has a real source (no "Unable to play media")', async () => {
  const p = await newPage();
  for (const path of ['/', '/agent-content', '/architecture-design', '/creator-studios', '/real-estate/pricing', '/commercial']) {
    await p.goto(base + path);
    const missing = await p.locator('video').evaluateAll((vs) => vs.filter((v) => !v.getAttribute('src') && !v.querySelector('source[src]')).length);
    assert(missing === 0, `${path}: ${missing} videos without src`);
  }
  await p.context().close();
});

await check('video: vertical frames are 9:16', async () => {
  const p = await newPage();
  await p.goto(base + '/agent-content');
  const ratios = await p.locator('.vplayer--vertical').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return +(r.width / r.height).toFixed(3); }));
  assert(ratios.length && ratios.every((r) => Math.abs(r - 0.5625) < 0.01), ratios.join());
  await p.context().close();
});

// ---------- Forms, links, redirects ----------
await check('contact: only acknowledged JSON counts as sent; malformed responses and timeout preserve the brief', async () => {
  for (const mode of ['accepted', 'rejected', 'html', 'timeout']) {
    const p = await newPage();
    if (mode === 'timeout') await p.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (url, init) => url === '/api/inquiry' ? new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }) : realFetch(url, init);
      const realTimeout = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...args) => realTimeout(fn, ms === 19500 ? 50 : ms, ...args);
    });
    else await p.route('**/api/inquiry', (r) => r.fulfill({ status: 200, contentType: mode === 'html' ? 'text/html' : 'application/json', body: mode === 'html' ? '<html>Sign in</html>' : JSON.stringify({ ok: mode === 'accepted', lead: mode === 'accepted' }) }));
    await p.goto(base + '/contact?type=commercial');
    await p.fill('#i-name', 'Test Person'); await p.fill('#i-email', 'test@example.com');
    await p.fill('[name=deliverables]', 'TEST: project brief must survive a failed send');
    await p.click('#inquiry button[type=submit]');
    await p.locator(mode === 'accepted' ? '#form-done' : '#form-fallback').waitFor({ state: 'visible' });
    const events = await p.evaluate(() => (window.dataLayer || []).map((e) => e.event));
    assert(events.includes('inquiry_submit') === (mode === 'accepted'), mode + ': truthful analytics');
    if (mode !== 'accepted') {
      assert((await p.textContent('#fallback-text')).includes('project brief must survive'), mode + ': brief preserved');
      await p.click('#fallback-back');
      assert(!(await p.locator('#inquiry button[type=submit]').isDisabled()), mode + ': retry enabled');
    }
    await p.context().close();
  }
});

await check('contact: required-field errors, then mailto fallback without email key', async () => {
  const p = await newPage();
  await p.goto(base + '/contact?type=agency');
  assert((await p.inputValue('#i-type')) === 'agency', 'type preselected from URL');
  await p.click('#inquiry button[type=submit]');
  assert(await p.isVisible('#i-name-err'), 'name error');
  assert((await p.getAttribute('#i-email', 'aria-invalid')) === 'true', 'email invalid');
  assert(await p.evaluate(() => document.activeElement.id === 'i-name'), 'focus moved to first error');
  await p.fill('#i-name', 'Test Person');
  await p.fill('#i-email', 'test@example.com');
  let mailto = null;
  p.on('request', (r) => { if (r.url().startsWith('mailto:')) mailto = r.url(); });
  await p.click('#inquiry button[type=submit]');
  await p.waitForSelector('#form-fallback:not([hidden])');
  const href = await p.getAttribute('#fallback-mailto', 'href');
  assert(href.startsWith('mailto:info@photografikstudios.com') && href.includes('Test%20Person'), href);
  assert(mailto === null, 'email app must not open automatically');
  const events = await p.evaluate(() => (window.dataLayer || []).map((e) => e.event));
  assert(!events.includes('inquiry_submit') && events.includes('inquiry_draft_prepared'), events.join());
  assert((await p.textContent('#form-fallback h2')).includes('not been sent'), 'labelled unsent');
  await p.click('#fallback-back');
  assert((await p.inputValue('#i-name')) === 'Test Person', 'details retained after going back');
  await p.context().close();
});

// Oct 13 2026 accessibility follow-up: axe aria-prohibited-attr (an aria-label on a plain div is ignored by screen
// readers) and the keyboard walk (native-control videos had no focus ring).
await check('a11y: no aria-label on role-less div/span/p on any page; native-control video shows a focus ring', async () => {
  const p = await newPage();
  const sm = await (await fetch(base + '/sitemap.xml')).text();
  const paths = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname).concat(['/contact']);
  const bad = [];
  for (const path of paths) {
    await p.goto(base + path);
    const found = await p.evaluate(() => [...document.querySelectorAll('div[aria-label]:not([role]), span[aria-label]:not([role]), p[aria-label]:not([role])')].map((e) => e.className || e.tagName));
    if (found.length) bad.push(path + ': ' + found.join(','));
  }
  assert(bad.length === 0, 'role-less aria-label: ' + bad.join(' | '));
  await p.goto(base + '/creator-studios');
  await p.focus('video.cs-space-reel__video');
  assert(await p.evaluate(() => getComputedStyle(document.activeElement).outlineStyle) === 'solid', 'video focus ring');
  await p.context().close();
});

// Oct 13 2026: review-only variant for James's decision (old podcast clips left out, four slots swapped to approved
// Creator media). The live review pages keep the old clips until he decides; the variant is noindex and not in the sitemap.
await check('podcast-omit variant: pending replacements omitted, retained Noah preserved on current pages', async () => {
  const p = await newPage();
  const OLD = /cs-jm2-architecture|cs-tick/;
  for (const r of ['/', '/creator-studios', '/creator-studios/sessions', '/architecture-design']) {
    await p.goto(base + '/_variants/podcast-omit' + (r === '/' ? '/' : r));
    const html = await p.content();
    assert(!OLD.test(html), 'old clip in variant ' + r);
    assert(await p.locator('meta[name=robots][content*=noindex]').count() === 1 && /Variant for James/.test(html), 'variant labelled and noindex ' + r);
  }
  await p.goto(base + '/_variants/podcast-omit/creator-studios');
  assert(await p.locator('.cs-loops .cs-loop').count() === 3 && await p.locator('.cs-loops video').count() === 1 && await p.locator('.cs-loops img').count() === 2, 'loops: Island Federal + two stills');
  const sm = await (await fetch(base + '/sitemap.xml')).text();
  assert(!/_variants/.test(sm), 'variant not in sitemap');
  await p.goto(base + '/creator-studios');
  assert(/cs-noah-knows-short/.test(await p.content()), 'James retained Noah on current Creator page');
  await p.context().close();
});

// The preview stays silent even with the former debug flag. A local recorder checks the event payload.
await check('GA4: preview stays silent and the unsent draft event carries no personal data', async () => {
  const p = await newPage();
  const gaReq = [];
  p.on('request', r => { if (/google-analytics|googletagmanager/.test(r.url())) gaReq.push(r.url()); });
  await p.route(/googletagmanager\.com|google-analytics\.com/, r => r.abort());
  await p.goto(base + '/contact?ga_debug=1');
  assert(await p.evaluate(() => typeof window.gtag) === 'undefined' && gaReq.length === 0, 'no GA even with the former preview debug flag');
  await p.evaluate(() => { window.gtag = function () { window.dataLayer.push(arguments); }; });
  await p.fill('#i-name', 'Pat Privatename');
  await p.fill('#i-email', 'pat.private@example.com');
  await p.selectOption('#i-type', 'other');
  await p.click('#more-details summary').catch(() => {});
  await p.fill('#i-phone', '631 555 0199').catch(() => {});
  await p.fill('#i-deliverables', 'Secret brief text 631-555-0199').catch(() => {});
  await p.click('#inquiry button[type=submit]');
  await p.waitForSelector('#form-fallback:not([hidden])');
  await p.click('#fallback-mailto', { modifiers: [] }).catch(() => {});
  const hits = await p.evaluate(() => (window.dataLayer || []).filter((a) => a && a[0] === 'event').map((a) => [a[1], a[2]]));
  const names = hits.map((h) => h[0]);
  assert(names.includes('inquiry_draft_prepared') && !names.includes('inquiry_submit'), 'draft is not a submission: ' + names.join());
  const blob = JSON.stringify(hits);
  assert(!/Privatename|pat\.private|example\.com|555|Secret brief/.test(blob), 'no personal data in GA hits: ' + blob);
  await p.context().close();
});

await check('inquiry attribution: accepted brief records the landing page and source without form content', async () => {
  const p = await newPage();
  await p.route('**/api/inquiry', request => request.fulfill({ json: { ok: true, lead: true } }));
  await p.goto(base + '/real-estate?utm_source=instagram&utm_medium=social');
  await p.goto(base + '/contact');
  await p.evaluate(() => { window.gtag = function () { window.dataLayer.push(arguments); }; });
  await p.fill('#i-name', 'Private Test Name');
  await p.fill('#i-email', 'test@example.com');
  await p.selectOption('#i-type', 'other');
  await p.click('#inquiry button[type=submit]');
  await p.waitForSelector('#form-done:not([hidden])');
  const conversions = await p.evaluate(() => window.dataLayer.filter(entry => entry[0] === 'event' && entry[1] === 'inquiry_submit').map(entry => entry[2]));
  assert(conversions.length === 1, 'exactly one accepted inquiry event');
  const [conversion] = conversions;
  assert(conversion.page === '/contact' && conversion.landing_path === '/real-estate' &&
    conversion.service_path === '/real-estate' && conversion.visit_source === 'instagram', JSON.stringify(conversion));
  assert(!/Private Test Name|test@example\.com/.test(JSON.stringify(conversion)), 'form values stay out of analytics');
  await p.context().close();
});

await check('inquiry attribution: reviewed sales pitches never send a lead event', async () => {
  const p = await newPage();
  await p.route('**/api/inquiry', request => request.fulfill({ status: 202, json: { received: true } }));
  await p.goto(base + '/contact');
  await p.evaluate(() => { window.gtag = function () { window.dataLayer.push(arguments); }; });
  await p.fill('#i-name', 'Example Vendor');
  await p.fill('#i-email', 'vendor@example.com');
  await p.selectOption('#i-type', 'other');
  await p.click('#inquiry button[type=submit]');
  await p.waitForSelector('#form-done:not([hidden])');
  assert(await p.evaluate(() => !window.dataLayer?.some(entry => entry[1] === 'inquiry_submit' || entry.event === 'inquiry_submit')), 'reviewed briefs must never become leads');
  await p.context().close();
});

await check('contact: verification errors retain the brief and emit no lead', async () => {
  const p = await newPage();
  await p.route('**/contact', async route => {
    const response = await route.fetch();
    const html = (await response.text()).replace('data-turnstile-key=""', 'data-turnstile-key="fixture"');
    await route.fulfill({ response, body: html });
  });
  await p.route('https://challenges.cloudflare.com/**', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.turnstile={render(el, options){options.callback('fixture-token');return 'fixture';},reset(){}};",
  }));
  let payload;
  await p.route('**/api/inquiry', route => {
    payload = route.request().postDataJSON();
    return route.fulfill({ status: 422, json: { ok: false, verification: 'invalid' } });
  });
  await p.goto(base + '/contact');
  await p.fill('#i-name', 'Example Visitor');
  await p.fill('#i-email', 'visitor@example.com');
  await p.selectOption('#i-type', 'other');
  await p.fill('#i-deliverables', 'Please photograph our newly completed remodel.');
  await p.waitForFunction(() => Boolean(window.turnstile));
  await p.click('#inquiry button[type=submit]');
  await p.locator('#form-error').getByText('Verification expired or could not be confirmed.', { exact: false }).waitFor();
  assert(payload?.turnstileToken === 'fixture-token', 'the widget token reaches server verification');
  assert(await p.locator('#i-deliverables').inputValue() === 'Please photograph our newly completed remodel.');
  assert(await p.evaluate(() => !window.dataLayer?.some(entry => entry.event === 'inquiry_submit')));
  await p.context().close();
});

await check('contact: first view is short; extra questions are optional and collapsed', async () => {
  const p = await newPage();
  await p.goto(base + '/contact');
  const visibleFields = await p.locator('#inquiry input:visible:not([name=website]), #inquiry select:visible, #inquiry textarea:visible').count();
  assert(visibleFields <= 4, `visible fields ${visibleFields}`);
  await p.click('#more-details summary');
  assert(await p.isVisible('#i-timing'), 'optional details open');
  await p.context().close();
});

await check('booking CTAs point to HD Photo Hub', async () => {
  const p = await newPage();
  for (const path of ['/', '/real-estate', '/real-estate/pricing']) {
    await p.goto(base + path);
    const hrefs = await p.locator('[data-track="book_click"]').evaluateAll((els) => els.map((e) => e.href));
    assert(hrefs.length && hrefs.every((h) => h === 'https://photografikstudios.hd.pics/order'), path + ' ' + hrefs.join());
  }
  await p.context().close();
});

await check('redirects from old Squarespace and Replit routes', async () => {
  const cases = { '/articles/how-to-prep-a-home-for-photos': '/field-notes/how-to-prepare-a-home-for-listing-photos', '/blog-1': '/field-notes', '/articles': '/field-notes', '/articles/why-you-should-get-a-real-estate-video-done': '/real-estate#video', '/articles/2023/10/24/real-estate-marketing-the-importance-of-drone-video-photography': '/field-notes/twilight-drone-floor-plans', '/articles/2023/11/17/elevate-your-long-island-real-estate-social-media-strategy-in-2024-a-comprehensive-guide': '/agent-content', '/pricing': '/real-estate/pricing', '/hamptons-real-estate-photography': '/real-estate', '/real-estate-media': '/real-estate', '/portfolio': '/#selected-work', '/about-photografik-studios': '/about', '/podcast': '/creator-studios' };
  for (const [from, to] of Object.entries(cases)) {
    const r = await fetch(base + from, { redirect: 'manual' });
    assert([307, 308].includes(r.status) && r.headers.get('location') === to, `${from} -> ${r.status} ${r.headers.get('location')}`);
  }
});

await check('all internal links resolve (no 404s)', async () => {
  const p = await newPage();
  const pages = ['/', '/real-estate', '/real-estate/pricing', '/agent-content', '/architecture-design', '/commercial', '/agency-partnerships', '/creator-studios', '/about', '/contact', '/field-notes', '/field-notes/listing-video-horizontal-or-vertical', '/field-notes/twilight-drone-floor-plans'];
  const hrefs = new Set();
  for (const path of pages) {
    await p.goto(base + path);
    (await p.locator('a[href^="/"]').evaluateAll((els) => els.map((e) => e.getAttribute('href')))).forEach((h) => hrefs.add(h.split('#')[0].split('?')[0]));
  }
  const bad = [];
  for (const h of hrefs) { const r = await fetch(base + h, { redirect: 'manual' }); if (r.status >= 400) bad.push(`${h} ${r.status}`); }
  assert(!bad.length, bad.join(', '));
  await p.context().close();
});

await check('a11y basics: one h1, labelled controls, alt on images, no JS errors', async () => {
  const p = await newPage();
  const pages = ['/', '/real-estate', '/real-estate/pricing', '/agent-content', '/architecture-design', '/commercial', '/agency-partnerships', '/creator-studios', '/commercial/revivaluxe', '/about', '/contact'];
  const issues = [];
  for (const path of pages) {
    await p.goto(base + path);
    const r = await p.evaluate(() => ({
      h1: document.querySelectorAll('h1').length,
      noAlt: [...document.images].filter((i) => !i.hasAttribute('alt')).length,
      unlabeled: [...document.querySelectorAll('input:not([type=hidden]):not([tabindex="-1"]), select, textarea')].filter((el) => !(el.labels?.length || el.getAttribute('aria-label'))).length,
      emptyButtons: [...document.querySelectorAll('button')].filter((b) => !(b.textContent.trim() || b.getAttribute('aria-label'))).length,
      dupIds: (() => { const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i); })(),
    }));
    if (r.h1 !== 1) issues.push(`${path}: ${r.h1} h1`);
    if (r.noAlt) issues.push(`${path}: ${r.noAlt} img without alt`);
    if (r.unlabeled) issues.push(`${path}: ${r.unlabeled} unlabeled controls`);
    if (r.emptyButtons) issues.push(`${path}: ${r.emptyButtons} empty buttons`);
    if (r.dupIds.length) issues.push(`${path}: duplicate ids ${r.dupIds.join(',')}`);
  }
  if (p.errors.length) issues.push('JS errors: ' + p.errors.join(' | '));
  assert(!issues.length, issues.join('; '));
  await p.context().close();
});

await check('mobile: no horizontal overflow at 360px', async () => {
  const p = await newPage({ width: 360, height: 780 }, { isMobile: true, hasTouch: true });
  const over = [];
  for (const path of ['/', '/real-estate', '/real-estate/pricing', '/contact', '/agent-content', '/commercial', '/real-estate/lauryn-koke-daniel-gale-sothebys']) {
    await p.goto(base + path);
    const w = await p.evaluate(() => document.documentElement.scrollWidth);
    if (w > 361) over.push(`${path} ${w}px`);
  }
  assert(!over.length, over.join(', '));
  await p.context().close();
});

await check('mobile: menu opens and closes with Escape', async () => {
  const p = await newPage({ width: 390, height: 800 }, { isMobile: true, hasTouch: true });
  for (const path of ['/', '/real-estate/pricing', '/commercial', '/contact']) {
    await p.goto(base + path);
    await p.click('.menu-toggle');
    assert(await p.isVisible('#site-nav'), `open on ${path}`);
    await p.keyboard.press('Escape');
    assert(!(await p.isVisible('#site-nav')), `closed on ${path}`);
  }
  await p.context().close();
});

// ---------- Home ----------
await check('home: video hero, two quick-book tiles, four video path tiles', async () => {
  const p = await newPage();
  await p.goto(base + '/');
  assert((await p.locator('.hero video[data-ambient]').count()) === 1, 'hero video');
  assert((await p.locator('.quick__tile').count()) === 2, 'quick tiles');
  const book = await p.locator('.quick__tile').first().locator('a[href*="hd.pics/order"]').count();
  assert(book === 1, 'listing tile books via HD Photo Hub');
  const project = await p.locator('.quick__tile').nth(1).locator('a[href="/contact"]').count();
  assert(project === 1, 'brand tile starts a project');
  const tiles = await p.locator('.paths--4 .path').evaluateAll((els) => els.map((e) => [e.getAttribute('href'), !!e.querySelector('video[data-ambient] source')]));
  assert(tiles.length === 4 && tiles.every(([, v]) => v) && tiles[3][0] === '/creator-studios', JSON.stringify(tiles));
  assert(!(await p.locator('text=Good-enough media').count()), 'old statement removed');
  await p.context().close();
});

await check('home: background video respects reduced motion and has a pause control', async () => {
  const p = await newPage({ width: 1280, height: 900 }, { reducedMotion: 'reduce' });
  await p.goto(base + '/');
  await p.waitForTimeout(400);
  const playing = await p.locator('video[data-ambient]').evaluateAll((vs) => vs.filter((v) => !v.paused).length);
  assert(playing === 0, `playing under reduced motion: ${playing}`);
  assert((await p.getAttribute('[data-motion-toggle]', 'aria-pressed')) === 'true', 'toggle reflects paused');
  for (const width of [1280,390,320]) {
    await p.setViewportSize({width,height:900});
    const targets=await p.locator('[data-motion-toggle], header .btn--small').evaluateAll(es=>es.filter(e=>e.getClientRects().length).map(e=>({name:e.getAttribute('aria-label')||e.textContent.trim(),w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height})));
    assert(targets.every(t=>t.w>=44&&t.h>=44),`comfortable controls at ${width}: ${JSON.stringify(targets)}`);
  }
  await p.context().close();
});

await check('home showcase: Videos/Photos × category, lightbox, View more', async () => {
  const p = await newPage();
  await p.goto(base + '/');
  const shown = () => p.locator('#sw-grid .sw-card:not([hidden])').evaluateAll((els) => els.map((e) => [e.dataset.kind, e.dataset.category]));
  let v = await shown();
  assert(v.length > 0 && v.length <= 10 && v.every(([k]) => k === 'image') && new Set(v.map(([, c]) => c)).size >= 3, JSON.stringify(v));
  assert((await p.inputValue('#sw-cat')) === '', 'curated photos across all services initially');
  assert((await p.getAttribute('#sw-more', 'href')) === '/real-estate?type=photo#portfolio', 'view more href');
  await p.selectOption('#sw-kind', 'image');
  await p.selectOption('#sw-cat', 'architecture-design');
  v = await shown();
  assert(v.length > 0 && v.every(([k, c]) => k === 'image' && c === 'architecture-design'), JSON.stringify(v));
  assert((await p.getAttribute('#sw-more', 'href')) === '/architecture-design?type=photo#portfolio', 'photo view more preserves the selected media type');
  await p.locator('#sw-grid .sw-card:not([hidden])').first().click();
  await p.locator('#lightbox[open] img').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  assert(await p.locator('#lightbox[open] img').isVisible(), 'photo lightbox');
  const t1 = await p.textContent('#lb-caption');
  await p.keyboard.press('ArrowRight');
  assert((await p.textContent('#lb-caption')) !== t1, 'next photo');
  await p.keyboard.press('Escape');
  assert(!(await p.locator('#lightbox[open]').count()), 'closed on Escape');
  assert(await p.evaluate(() => document.activeElement.classList.contains('sw-card')), 'focus returns to card');
  await p.selectOption('#sw-kind', 'video');
  await p.selectOption('#sw-cat', 'commercial');
  await p.locator('#sw-grid .sw-card:not([hidden])').first().click();
  assert(await p.locator('#lightbox[open] video[controls]').count() === 1, 'video lightbox');
  assert(p.url().endsWith('/'), 'no route change');
  await p.click('[data-lb-close]');
  assert(!(await p.locator('#lightbox video').count()), 'video removed on close');
  await p.context().close();
});

// ---------- Compare what's included (/real-estate#compare) ----------
const { resolvePrice: rp, formatUSD: usd } = await import('../src/lib/pricing-core.js');
const pricingJson = JSON.parse(await readFile(new URL('../content/pricing.json', import.meta.url)));
const allRecs = [...pricingJson.packages, ...pricingJson.services];
const cmpText = (p, id) => p.locator(`[data-cmp-price="${id}"]`).first().textContent();

await check('compare: 2,800 sq ft gives the same HDPH amounts on compare and pricing pages', async () => {
  const p = await newPage();
  const exp = { 'luxury-media': '$2,140', 'signature': '$3,155', 'social-media': '$1,220', 'listing-starter': '$795' };
  await p.goto(base + '/real-estate?sqft=2800');
  for (const [id, amt] of Object.entries(exp)) { const t = await cmpText(p, id); assert(t.includes(amt) && t.includes('2,501–3,500 sq ft'), `${id}: ${t}`); }
  assert((await p.getAttribute('#cmp-pricing', 'href')) === '/real-estate/pricing?sqft=2800', 'link carries size');
  await p.goto(base + '/real-estate/pricing?sqft=2800');
  for (const [id, amt] of Object.entries(exp)) assert((await p.textContent(`[data-price-for="${id}"]`)).includes(amt), id);
  assert((await p.getAttribute('#to-compare', 'href')) === '/real-estate?sqft=2800#compare', 'pricing → compare link carries size');
  await p.context().close();
});

await check('compare: every tier boundary of every compared item matches the pricing function', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate');
  const ids = pricingJson.compare.views.flatMap((v) => v.records);
  const sizes = [...new Set(ids.flatMap((id) => { const r = allRecs.find((x) => x.id === id); return [...r.tiers.flatMap(([m]) => [m - 1, m]), r.max, r.max + 1]; }))].filter((n) => n > 0).sort((a, b) => a - b);
  let checks = 0;
  for (const sq of sizes) {
    await p.fill('#cmp-sqft', String(sq));
    const got = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-cmp-price]')].map((e) => [e.dataset.cmpPrice, e.textContent])));
    for (const id of ids) {
      const s = rp(allRecs.find((x) => x.id === id), sq);
      const want = s.kind === 'custom' ? 'Custom quote' : usd(s.amount);
      assert(got[id].includes(want), `${id} @ ${sq}: ${got[id]} (want ${want})`);
      checks++;
    }
  }
  assert(checks > 300, `only ${checks} checks`);
  await p.context().close();
});

await check('compare: inclusions come from the same data as package cards', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate#compare');
  const cell = (row, id) => p.evaluate(([row, id]) => { const tr = [...document.querySelectorAll('#cmp-panel-packages tbody tr')].find((t) => t.querySelector('th').textContent === row); return tr.querySelector(`td[data-col="${id}"]`).textContent.trim(); }, [row, id]);
  assert((await cell('Floor plan', 'social-media')) === 'Not included', 'social floor plan');
  assert((await cell('Agent on camera', 'signature')).includes('Included'), 'signature agent');
  assert((await cell('Vertical reel', 'listing-starter')) === 'Not included', 'starter reel');
  assert((await cell('Horizontal film', 'luxury-media')).includes('Included'), 'luxury film');
  await p.click('#cmp-tab-video');
  assert(await p.isVisible('#cmp-panel-video'), 'video view');
  assert((await p.textContent('#cmp-panel-video')).includes('Film or reel, your choice'), 'video-one note');
  await p.goto(base + '/real-estate/pricing');
  const cardList = await p.locator('[data-record="social-media"] .checks li').allTextContents();
  assert(!cardList.some((t) => /floor plan/i.test(t)) && cardList.some((t) => /reel/i.test(t)), cardList.join('|'));
  await p.context().close();
});

await check('compare: keyboard tabs, column choice limit, phone shows two columns without overflow', async () => {
  const p = await newPage({ width: 390, height: 900 });
  await p.goto(base + '/real-estate');
  const cols = () => p.locator('#cmp-panel-packages thead th:not([hidden])').evaluateAll((e) => e.map((x) => x.dataset.col));
  assert((await cols()).length === 2, `phone cols ${await cols()}`);
  await p.click('#cmp-panel-packages .cmp__chip[data-col="signature"]');
  const c = await cols();
  assert(c.length === 2 && c.includes('signature'), `after choose: ${c}`);
  const sw = await p.evaluate(() => document.documentElement.scrollWidth);
  assert(sw <= 390, `overflow ${sw}`);
  await p.focus('#cmp-tab-packages');
  await p.keyboard.press('ArrowRight');
  assert((await p.getAttribute('#cmp-tab-video', 'aria-selected')) === 'true' && await p.evaluate(() => document.activeElement.id) === 'cmp-tab-video', 'arrow key tab');
  await p.context().close();
  const d = await newPage();
  await d.goto(base + '/real-estate');
  assert((await d.locator('#cmp-panel-packages thead th:not([hidden])').count()) === 4, 'desktop shows four');
  await d.context().close();
});

// ---------- Real Estate gallery ----------
// Fixture tags (test only, not real claims): two Luxury Media pieces (one film, one photo) and one Signature film.
const FIXTURE_TAGS = { 're-hamptons-beachfront': ['luxury-media'], 'ph-oceanfront-twilight-pool': ['luxury-media'], 're-hamptons-calm': ['signature'] };
async function reWithTags(p, path = '/real-estate') {
  await p.route(/\/real-estate(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    let html = await res.text();
    html = html.replace(/(<section[^>]*data-regallery[\s\S]*?<script type="application\/json" data-gallery-items>)([\s\S]*?)(<\/script>)/, (m, a, json, c) => {
      const items = JSON.parse(json).map((it) => ({ ...it, packages: FIXTURE_TAGS[it.id] || [] }));
      return a + JSON.stringify(items) + c;
    });
    // The server renders the package control only for packages with verified examples; mirror that for the fixture.
    html = html.replace(/(<form[^>]*data-rg-filters[^>]*>)/, '$1<div class="filters__field"><label for="rg-package">Package</label><select id="rg-package" name="package"><option value="">All packages</option><option value="luxury-media">Luxury Media (2)</option><option value="signature">Signature (1)</option></select></div>');
    await route.fulfill({ response: res, body: html, headers: { ...res.headers(), 'content-type': 'text/html' } });
  });
  await p.goto(base + path);
}
const rgShown = (p) => p.locator('#rg-grid .gcard:not([hidden])').count();

await check('RE gallery: package matches, package × type intersection, zero result, reset', async () => {
  const p = await newPage();
  await reWithTags(p);
  const total = await p.locator('#rg-grid .gcard').count();
  assert(total >= 12, `total ${total}`);
  await p.selectOption('#rg-package', 'luxury-media');
  assert(await rgShown(p) === 2 && (await p.textContent('#rg-count')) === '2 results', 'luxury 2');
  assert(p.url().includes('package=luxury-media'), 'url');
  await p.selectOption('#rg-package', 'signature');
  assert(await rgShown(p) === 1, 'signature 1');
  await p.selectOption('#rg-package', 'luxury-media');
  await p.selectOption('#rg-type', 'photo');
  assert(await rgShown(p) === 1, 'luxury + photo 1');
  await p.selectOption('#rg-package', 'signature');
  assert(await rgShown(p) === 0 && await p.isVisible('#rg-empty'), 'signature + photo empty');
  assert((await p.textContent('#rg-empty-title')).includes('Signature'), 'empty names package');
  // James, Sep 28 2026: no visible catalog statistics; option labels carry no counts.
  assert(!/\(\d+\)/.test(await p.textContent('#rg-package')) && !/\(\d+\)/.test(await p.textContent('#rg-type')), 'no counts in option labels');
  await p.click('[data-rg-show-all]');
  assert(await p.inputValue('#rg-package') === '' && await rgShown(p) > 1, 'show all');
  await p.click('.filters__clear');
  assert(await p.inputValue('#rg-type') === '' && (await p.textContent('#rg-count')) === `${total} results`, 'reset');
  await p.context().close();
});

await check('RE gallery: untagged catalog hides the package control (no (0) options), honest note, type filter, reset, keyboard, 375 px', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate?package=signature');
  const total = await p.locator('#rg-grid .gcard').count();
  assert(await p.locator('#rg-package').count() === 0, 'no package control while nothing is tagged');
  assert(!(await p.locator('#portfolio').textContent()).match(/\(0\)/), 'no zero-result options');
  assert(!(await p.isVisible('#rg-empty')) && (await p.textContent('#rg-count')) === `${total} results`, 'stale ?package= link falls back to all work');
  // James, Sep 28 2026: no note about pieces or tagging; the gallery shows the media only.
  assert(await p.locator('#portfolio .regallery__note').count() === 0 && !/piece/i.test(await p.textContent('#portfolio')), 'no pieces note');
  assert(await p.locator('#rg-grid .gcard__meta, #rg-grid figcaption').count() === 0, 'no captions under RE tiles');
  await p.focus('#rg-type');
  await p.keyboard.press('ArrowDown');
  await p.selectOption('#rg-type', 'video');
  const kinds = await p.locator('#rg-grid .gcard:not([hidden])').evaluateAll((e) => e.map((x) => x.dataset.kind));
  assert(kinds.length && kinds.every((k) => k === 'video'), kinds.join());
  assert(await p.isVisible('.filters__clear'), 'reset appears');
  await p.click('.filters__clear');
  assert(await p.inputValue('#rg-type') === '' && (await p.textContent('#rg-count')) === `${total} results`, 'reset to all');
  assert(await p.evaluate(() => document.activeElement.id) === 'rg-type', 'focus returns to the media filter');
  await p.context().close();
  const ph = await newPage({ width: 375, height: 812 });
  await ph.goto(base + '/real-estate?type=photo');
  assert(await ph.locator('#rg-package').count() === 0, 'phone: no package control');
  assert(await ph.evaluate(() => document.documentElement.scrollWidth) <= 375, 'phone overflow');
  await ph.context().close();
});

await check('RE gallery: Load More reveals the next batch, keeps filters, never plays hidden video', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate');
  const total = await p.locator('#rg-grid .gcard').count();
  assert(await rgShown(p) === 9, 'first batch 9');
  await p.click('#rg-more');
  assert(await rgShown(p) === Math.min(18, total), 'second batch');
  await p.selectOption('#rg-type', 'photo');
  const photos = await p.locator('#rg-grid .gcard[data-kind="image"]').count();
  assert(await rgShown(p) === Math.min(9, photos), 'filter resets to first batch');
  if (photos > 9) { await p.click('#rg-more'); assert(await rgShown(p) === Math.min(18, photos), 'more within filter'); assert(await p.inputValue('#rg-type') === 'photo', 'filter kept'); }
  assert(!(await p.locator('#rg-grid .gcard[hidden] video').count()), 'no hidden videos');
  await p.context().close();
});

await check('RE gallery: inline mode plays in the card (horizontal and vertical), one at a time', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate?type=video');
  assert((await p.getAttribute('[data-regallery]', 'data-mode')) === 'inline', 'default inline');
  await p.locator('#rg-grid .gcard--horizontal:not([hidden]) button.gcard__open').first().click();
  assert(await p.locator('#rg-grid .gcard video[controls]').count() === 1 && !(await p.locator('dialog[open]').count()), 'inline, no dialog');
  const vert = p.locator('#rg-grid .gcard--vertical button.gcard__open').first();
  if (await vert.count()) {
    await vert.scrollIntoViewIfNeeded(); await vert.click();
    const playing = await p.locator('#rg-grid video').evaluateAll((vs) => vs.filter((v) => !v.paused).length);
    assert(playing <= 1, `playing ${playing}`);
  }
  assert(!(await p.locator('#rg-grid .gcard[data-kind="image"] button').count()), 'photos not buttons inline');
  await p.context().close();
});

await check('RE gallery on a phone: a portrait film plays in a portrait frame (9:16), not letterboxed in the 16:10 tile', async () => {
  for (const [w, h] of [[390, 844], [320, 568]]) {
    const p = await newPage({ width: w, height: h });
    await p.goto(base + '/real-estate?type=video');
    const btn = p.locator('#rg-grid .gcard--vertical:not([hidden]) button.gcard__open').first();
    await btn.scrollIntoViewIfNeeded(); await btn.click(); await p.waitForTimeout(700);
    const r = await p.evaluate(() => { const v = document.querySelector('#rg-grid .gcard--vertical .gcard__video'); const b = v.getBoundingClientRect(); return { w: b.width, h: b.height, top: b.top, bottom: b.bottom, vh: innerHeight, ov: document.documentElement.scrollWidth - innerWidth, controls: v.controls, inline: v.playsInline, dialog: !!document.querySelector('dialog[open]') }; });
    assert(r.h / r.w > 1.25 && r.h <= r.vh * 0.81 && r.controls && r.inline && !r.dialog && r.ov <= 0, `${w}px portrait frame ${JSON.stringify(r)}`);
    await p.context().close();
  }
  const d = await newPage({ width: 1280, height: 900 });
  await d.goto(base + '/real-estate?type=video');
  await d.locator('#rg-grid .gcard--vertical:not([hidden]) button.gcard__open').first().click(); await d.waitForTimeout(400);
  const dr = await d.evaluate(() => { const b = document.querySelector('#rg-grid .gcard--vertical .gcard__video').getBoundingClientRect(); return b.width / b.height; });
  assert(Math.abs(dr - 1.6) < 0.02, 'desktop keeps the 16:10 tile ' + dr);
  await d.context().close();
});

await check('RE gallery: lightbox mode (review override) with Escape and focus return', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate?player=lightbox');
  assert((await p.getAttribute('[data-regallery]', 'data-mode')) === 'lightbox', 'override');
  await p.selectOption('#rg-type', 'video');
  const btn = p.locator('#rg-grid .gcard[data-kind="video"]:not([hidden]) .gcard__open').first();
  await btn.focus(); await p.keyboard.press('Enter');
  assert(await p.locator('#lightbox[open] video[controls]').count() === 1, 'video lightbox');
  await p.keyboard.press('Escape');
  assert(!(await p.locator('#lightbox[open]').count()), 'closed');
  assert(await p.evaluate(() => document.activeElement.classList.contains('gcard__open')), 'focus returned');
  await p.selectOption('#rg-type', 'photo');
  await p.locator('#rg-grid .gcard:not([hidden]) .gcard__open').first().click();
  assert(await p.locator('#lightbox[open] img').count() === 1, 'photo lightbox');
  await p.context().close();
});

await check('one media collection: the same record drives Home, the Real Estate gallery and Commercial', async () => {
  const p = await newPage();
  const ids = async (path, sel) => { await p.goto(base + path); return p.evaluate((s) => JSON.parse(document.querySelector(s).textContent).map((x) => x.id), sel); };
  const home = await ids('/', '[data-showcase] [data-gallery-items]');
  const re = await ids('/real-estate', '[data-regallery] [data-gallery-items]');
  for (const id of ['re-hamptons-beachfront', 're-hamptons-calm']) assert(home.includes(id) && re.includes(id), id);
  await p.goto(base + '/commercial');
  const com = await p.locator('#portfolio [data-video]').evaluateAll((e) => e.map((x) => x.dataset.id));
  assert(com.includes('biz-rachel-lynch-pools') && home.includes('biz-rachel-lynch-pools'), 'commercial film shared with Home');
  assert(new Set(re).size === re.length && new Set(home).size === home.length && new Set(com).size === com.length, 'no duplicates');
  await p.context().close();
});

// ---------- Field Notes ----------
await check('Field Notes: nav, index, article answer-first with truthful schema', async () => {
  const p = await newPage();
  await p.goto(base + '/');
  assert(await p.locator('#site-nav a[href="/field-notes"]').count() === 1, 'primary nav');
  assert(await p.locator('.site-footer a[href="/field-notes"]').count() === 1, 'footer');
  await p.goto(base + '/field-notes');
  assert((await p.textContent('h1')).length > 5, 'index h1');
  const cards = await p.locator('.fn-card').count();
  assert(cards === 3, `cards ${cards}`);
  // James, Sep 30 2026: the three Day 1 articles are approved; no draft or review labels remain.
  assert(await p.locator('main .needs-approval, main .fn-draft').count() === 0 && !/draft for review/i.test(await p.locator('main').innerText()), 'no draft tags');
  await p.click('.fn-card__title a >> nth=0');
  await p.waitForURL(/\/field-notes\/.+/);
  const h1 = (await p.textContent('h1')).trim();
  const answer = await p.textContent('.fn-answer');
  assert(answer.length > 120, 'direct answer first');
  const ld = await p.locator('script[type="application/ld+json"]').evaluateAll((els) => els.flatMap((e) => { const x = JSON.parse(e.textContent); return x['@graph'] || [x]; }));
  const post = ld.find((x) => x['@type'] === 'BlogPosting');
  const crumbs = ld.find((x) => x['@type'] === 'BreadcrumbList');
  assert(post && post.headline === h1, 'BlogPosting headline matches h1');
  assert(post.datePublished === '2026-09-30' && (await p.getAttribute('meta[property="article:published_time"]', 'content')) === '2026-09-30', 'publish date');
  assert(await p.locator('main .fn-draft, main .needs-approval').count() === 0, 'no draft banner');
  assert((await p.textContent('.fn-byline')).includes(post.author.name), 'author matches byline');
  assert(crumbs.itemListElement.length === 2, 'breadcrumb');
  assert((await p.getAttribute('link[rel=canonical]', 'href')).endsWith(new URL(p.url()).pathname), 'canonical');
  assert((await p.getAttribute('meta[property="og:type"]', 'content')) === 'article', 'og:type');
  assert(await p.locator('meta[name=robots][content*=noindex]').count() === 1, 'review noindex');
  await p.context().close();
});

await check('Field Notes: phone reading, keyboard TOC, inline video, sitemap excludes drafts', async () => {
  const p = await newPage({ width: 375, height: 812 });
  await p.goto(base + '/field-notes/listing-video-horizontal-or-vertical');
  assert(await p.evaluate(() => document.documentElement.scrollWidth) <= 375, 'no overflow');
  const toc = p.locator('.fn-toc a').first();
  await toc.focus(); await p.keyboard.press('Enter');
  assert(p.url().includes('#'), 'toc anchor');
  assert(await p.locator('.fn-section [data-video]').count() >= 2, 'real films inline');
  const fontSize = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.fn-body p')).fontSize));
  assert(fontSize >= 16, `body ${fontSize}px`);
  const sm = await (await fetch(base + '/sitemap.xml')).text();
  for (const slug of ['listing-video-horizontal-or-vertical', 'twilight-drone-floor-plans', 'how-to-prepare-a-home-for-listing-photos']) assert(sm.includes(`/field-notes/${slug}<`), 'published article in sitemap: ' + slug);
  assert(!sm.includes('/admin'), 'editor not in sitemap');
  await p.goto(base + '/real-estate');
  assert(await p.locator('.fn-teaser .fn-card').count() >= 2, 'teaser on Real Estate');
  await p.context().close();
});

await check('no Replit requests; legacy media served from the site', async () => {
  const p = await newPage();
  const hits = [];
  p.on('request', (r) => { if (/replit/.test(r.url())) hits.push(r.url()); });
  for (const path of ['/', '/real-estate', '/agent-content', '/commercial', '/creator-studios', '/about', '/field-notes', '/real-estate/lauryn-koke-daniel-gale-sothebys']) {
    await p.goto(base + path);
    await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  }
  const html = await (await fetch(base + '/')).text();
  assert(!/replit/.test(html) && hits.length === 0, `replit refs: ${hits.slice(0, 3).join(', ')}`);
  await p.context().close();
});

await check('call-to-action labels match their destinations', async () => {
  const p = await newPage();
  await p.goto(base + '/commercial');
  const labels = await p.locator('a[href^="/contact"]').allTextContents();
  assert(!labels.some((t) => /schedule/i.test(t)), labels.join('|'));
  for (const path of ['/', '/real-estate', '/agent-content', '/architecture-design', '/agency-partnerships', '/creator-studios', '/about']) {
    await p.goto(base + path);
    const bad = await p.locator('a[href^="/contact"]').evaluateAll((els) => els.map((e) => e.textContent.trim()).filter((t) => /schedule|book a call|book a studio/i.test(t)));
    assert(!bad.length, `${path}: ${bad}`);
  }
  await p.context().close();
});

// ---------- Owner direction, Sep 24: nav, hero films, Home stills, Commercial groups, Creator Studios ----------
await check('nav: Creator Studios replaces Agencies; agency partnerships stay reachable', async () => {
  const p = await newPage();
  await p.goto(base + '/');
  const labels = (await p.locator('#site-nav > ul > li > a, #site-nav .nav__item > a').allTextContents()).map((t) => t.trim());
  assert(!labels.some((l) => /^Agencies$/i.test(l)), 'Agencies still in nav: ' + labels.join('|'));
  assert(await p.locator('#site-nav a[href="/creator-studios"]').count() === 1, 'exactly one Creator Studios link in the primary nav');
  assert(await p.locator('#site-nav a[href="/agency-partnerships"]').count() === 0, 'agency page not in primary nav');
  assert(await p.locator('.site-footer a[href="/agency-partnerships"]').count() === 1, 'footer keeps agency partnerships');
  await p.goto(base + '/commercial');
  assert(await p.locator('main a[href="/agency-partnerships"]').count() >= 1, 'Commercial links to agency partnerships');
  const r = await fetch(base + '/agency-partnerships');
  assert(r.status === 200, 'agency page still served');
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(base + '/');
  await p.click('.nav-toggle, [aria-controls="site-nav"]');
  assert(await p.locator('#site-nav a[href="/creator-studios"]').isVisible(), 'mobile menu shows Creator Studios');
  await p.context().close();
});

const currentWork = await loadWorkRecords();
const currentMedia = new Map(currentWork.media.map(m=>[m.id,m]));
const pageChoices = Object.fromEntries(await Promise.all(['home','real-estate','architecture-design','commercial','creator-studios'].map(async name=>[name,JSON.parse(await readFile(new URL(`../content/page-media/${name}.json`,import.meta.url),'utf8'))])));
const heroPages = Object.fromEntries(Object.entries(pageChoices).map(([name,pm])=>[name==='home'?'/':`/${name}`,pm.hero.media]));
await check('primary-nav pages open with a silent autoplaying 16:9 hero video, poster, pause/play control, no Watch the film prompt', async () => {
  for (const [path, id] of Object.entries(heroPages)) {
    const p = await newPage();
    await p.goto(base + path);
    const first = p.locator('main > section').first();
    assert(await first.getAttribute('data-hero-source') === id, `${path} hero source`);
    const v = first.locator('video[data-ambient]');
    assert(await v.count() === 1, `${path} ambient`);
    // Session 53: the still is a <picture> under the film (phones get a 640x720 centre crop), not a poster attribute.
    const heroPoster = path === '/' ? `/images/hero/${id}-poster.webp` : `/v/${id}.webp`;
    assert(!(await v.getAttribute('poster')) && await v.getAttribute('data-still') === heroPoster, `${path} film carries no poster`);
    const phonePath=`/images/hero/${id}-phone.webp`;
    const phoneStill=existsSync(`${repo}static${phonePath}`) ? phonePath : currentMedia.get(id)?.poster;
    assert(await first.locator(`.hero-still img[src="${heroPoster}"]`).count() === 1 && await first.locator(`.hero-still source[srcset="${phoneStill}"]`).count() === 1, `${path} hero still picture`);
    assert(await v.evaluate((el) => el.muted && el.hasAttribute('muted')), `${path} muted`);
    assert(await first.locator('[data-motion-toggle]').count() === 1, `${path} pause control`);
    assert(await p.getByText('Watch the film').count() === 0, `${path} has no Watch the film prompt`);
    assert(await first.locator('[data-hero-film], [data-hero-film-open]').count() === 0, `${path} has no separate film stage`);
    assert(await v.evaluate((el) => el.hasAttribute('playsinline') && el.hasAttribute('loop')), `${path} playsinline loop`);
    assert(await first.locator('.actions a, .actions button').count() >= 1, `${path} keeps its primary CTA`);
    await p.waitForFunction((sel) => { const el = document.querySelector(sel); return el && !el.paused; }, 'main > section:first-of-type video[data-ambient]', { timeout: 8000 });
    const toggle = first.locator('[data-motion-toggle]');
    assert((await toggle.textContent()).includes('Pause video'), `${path} control reads Pause video`);
    await toggle.click();
    assert(await v.evaluate((el) => el.paused), `${path} pauses`);
    assert((await toggle.textContent()).includes('Play video'), `${path} control reads Play video`);
    await toggle.click();
    await p.waitForFunction((sel) => !document.querySelector(sel).paused, 'main > section:first-of-type video[data-ambient]', { timeout: 8000 });
    assert(!/On screen/.test(await first.innerText()), `${path}: no "On screen" credit (James, Sep 29 2026)`);
    await p.context().close();
  }
  const rm = await newPage({ width: 1280, height: 900 }, { reducedMotion: 'reduce' });
  await rm.goto(base + '/commercial');
  await rm.waitForTimeout(300);
  assert(await rm.locator('main > section').first().locator('video[data-ambient]').evaluate((el) => el.paused), 'reduced motion: poster only');
  await rm.context().close();
  const bl = await newPage();
  await bl.addInitScript(() => { HTMLMediaElement.prototype.play = function () { return Promise.reject(new DOMException('blocked', 'NotAllowedError')); }; });
  await bl.goto(base + '/real-estate');
  await bl.waitForTimeout(500);
  const blHero = bl.locator('main > section').first();
  assert(await blHero.locator('video[data-ambient]').evaluate((el) => el.paused), 'autoplay blocked: film paused');
  assert(await blHero.locator('.hero-still img').evaluate((im) => im.complete && im.naturalWidth > 0 && getComputedStyle(im).visibility !== 'hidden' && im.getBoundingClientRect().height > 300), 'autoplay blocked: still frame shows under the film');
  assert(await blHero.locator('video[data-ambient]').evaluate((el) => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)'), 'autoplay blocked: film is transparent over the still');
  assert((await blHero.locator('[data-motion-toggle]').textContent()).includes('Play video'), 'autoplay blocked: control offers Play');
  assert(await blHero.locator('h1').isVisible(), 'autoplay blocked: headline readable');
  await bl.context().close();
  const ab = await newPage();
  await ab.addInitScript(() => { HTMLMediaElement.prototype.play = function () { return new Promise((_, rej) => setTimeout(() => rej(new DOMException('interrupted by pause', 'AbortError')), 600)); }; });
  await ab.goto(base + '/commercial');
  const abToggle = ab.locator('main > section').first().locator('[data-motion-toggle]');
  await abToggle.click();
  await ab.waitForTimeout(900);
  assert((await abToggle.textContent()).includes('Play video'), 'pause while loading: stays paused (AbortError is not treated as blocked)');
  await abToggle.click();
  assert((await abToggle.textContent()).includes('Pause video'), 'pause while loading: Play resumes');
  await ab.context().close();
  const ph = await newPage({ width: 390, height: 844 });
  for (const path of Object.keys(heroPages)) {
    await ph.goto(base + path);
    const ow = await ph.evaluate(() => document.documentElement.scrollWidth);
    assert(ow <= 390, `${path} phone overflow ${ow}`);
    const box = await ph.locator('main h1').boundingBox();
    assert(box && box.y + box.height <= 844 * 1.2, `${path} headline near the fold on phone`);
  }
  await ph.context().close();
});

await check('home quick tiles use the two owner-selected stills (not video posters), responsive and cropped', async () => {
  const p = await newPage();
  await p.goto(base + '/');
  const srcs = await p.locator('.quick__media img').evaluateAll((els) => els.map((e) => e.getAttribute('src')));
  const choices=[pageChoices.home.listingsTile,pageChoices.home.brandTile].map(it=>it.src || currentMedia.get(it.media)?.src);
  assert(srcs.length === 2 && srcs.every((src,i)=>src===choices[i] || src===choices[i]?.replace(/\.webp$/,'-sm.webp') || src===currentMedia.get([pageChoices.home.listingsTile,pageChoices.home.brandTile][i].media)?.thumb),srcs.join());
  assert(await p.locator('.quick__media video').count() === 0, 'tiles are stills');
  assert(await p.locator('.paths video[data-ambient]').count() === 4, 'four video starting-point tiles remain');
  const tiles = await p.locator('.quick__tile').evaluateAll((els) => els.map((e) => [e.querySelector('.eyebrow').textContent.trim(), [...e.querySelectorAll('.actions a')].map((a) => a.getAttribute('href'))]));
  assert(tiles[0][0] === 'For your listings' && tiles[0][1][0].startsWith('https://photografikstudios.hd.pics'), JSON.stringify(tiles));
  assert(tiles[1][0] === 'For your brand' && tiles[1][1].includes('/contact'), JSON.stringify(tiles));
  const sets = await p.locator('.quick__media img').evaluateAll((els) => els.map((e) => e.getAttribute('srcset')));
  assert(sets.every((x) => /-sm\.webp \d+w/.test(x) && /, .*\.webp \d+w/.test(x)), 'responsive sources: ' + sets.join());
  await p.context().close();
});

await check('commercial (James Sep 26): value prop after hero, one case study, compact grid of one card per project, dedicated single-client project pages', async () => {
  const work = await loadWorkRecords();
  const com = work.media.filter((m) => m.category === 'commercial' && m.rights === 'approved' && m.published !== false);
  const clients = [...new Set(com.map((m) => m.project))];
  const p = await newPage();
  await p.goto(base + '/commercial');
  // Order: hero, value proposition, case study, then the project grid.
  const order = await p.evaluate(() => [...document.querySelectorAll('main > section')].map((s) => s.id || s.getAttribute('aria-labelledby') || s.className));
  assert(order[1] === 'com-value-h' && order[2] === 'case-study' && order[3] === 'portfolio', order.join());
  // Case study: goal, approach, delivered; unverified wording is a marked review placeholder, not a claim.
  const facts = await p.locator('#case-study .case__facts').textContent();
  for (const k of ['Goal', 'Our approach', 'Delivered']) assert(facts.includes(k), k);
  // James, Sep 28 2026 gave the RevivaLuxe goal and approach, so the case study is no longer a review placeholder.
  assert(await p.locator('#case-study .needs-approval, #case-study .review-placeholder').count() === 0, 'owner-approved case study wording');
  // Grid: exactly one representative card per client, 4 columns at 1440, each linking to its own project page.
  const cards = await p.locator('.pgrid__item').evaluateAll((els) => els.map((e) => ({ slug: e.dataset.project, media: e.querySelectorAll('.vplayer, .still').length, href: e.querySelector('.pgrid__title a').getAttribute('href') })));
  assert(cards.length === clients.length && new Set(cards.map((c) => c.slug)).size === clients.length, JSON.stringify(cards));
  assert(cards.every((c) => c.media === 1 && c.href === `/commercial/${c.slug}`), 'one media item + own page per card');
  const cols = await p.evaluate(() => getComputedStyle(document.querySelector('.pgrid')).gridTemplateColumns.split(' ').length);
  assert(cols === 4, 'desktop columns ' + cols);
  assert(!(await p.textContent('#portfolio')).includes('Project story'), 'no mixed blocks');
  // Contact path stays clear.
  assert(await p.locator('main a[href="/contact?type=commercial"]').count() >= 2, 'contact path');
  // Project pages: only that client's media, client, delivered, goal.
  for (const c of cards) {
    await p.goto(base + c.href);
    const ids = await p.locator('main [data-id], main img').evaluateAll((els) => els.map((e) => e.dataset?.id || e.getAttribute('src')));
    const mine = com.filter((m) => m.project === c.slug && m.gallery !== false);
    const others = com.filter((m) => m.project !== c.slug);
    for (const m of mine) assert(ids.some((x) => x && (x === m.id || x.includes(m.id) || (m.src && x.includes(m.src)))), `${c.slug} missing ${m.id}`);
    for (const m of others) assert(!ids.some((x) => x && (x === m.id || (m.src && x.includes(m.src)))), `${c.slug} shows other client ${m.id}`);
    const f = await p.locator('.project__facts').textContent();
    for (const k of ['Client', 'Delivered', 'Goal']) assert(f.includes(k), `${c.slug} ${k}`);
    assert(await p.locator('.project a[href="/contact?type=commercial"]').count() >= 1, `${c.slug} contact`);
  }
  await p.context().close();
  const ph = await newPage({ width: 375, height: 812 });
  await ph.goto(base + '/commercial');
  assert(await ph.evaluate(() => getComputedStyle(document.querySelector('.pgrid')).gridTemplateColumns.split(' ').length) === 2, 'phone 2 columns');
  assert(await ph.evaluate(() => document.documentElement.scrollWidth) <= 375, 'phone overflow');
  await ph.goto(base + '/commercial/revivaluxe');
  assert(await ph.evaluate(() => document.documentElement.scrollWidth) <= 375, 'project phone overflow');
  await ph.context().close();
});

await check('creator studios: story, formats with scope, conversations, process, proof, labeled inquiry', async () => {
  const p = await newPage();
  await p.goto(base + '/creator-studios');
  const text = await p.textContent('main');
  for (const s of ['behind the business', 'Short-form clips', 'Long-form episodes', 'Multi-camera', 'reason to connect', 'cannot promise leads', 'Your live cut within 24 hours', 'Before you book']) assert(text.includes(s), s);
  // James, Sep 29 2026: no "Part of a session" / "With Recording + Editing" tags; the line under the formats explains editing.
  assert(await p.locator('.scope-tag').count() === 0 && /Editing is available by quote/.test(text), 'formats untagged, editing explained once');
  // Pricing follows licreatorstudios.com/pricing; James confirmed the $249 single session on Sep 27 2026 (it had been
  // held after Codex S15-16 because he earlier said $250). The page never claims Square checkout shows these figures.
  assert(await p.locator('.plan .needs-approval').count() === 0, 'session prices approved');
  const prices = (await p.locator('.plan__price').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
  // James, Sep 28 2026: "Starting at" before every price; general studio content starts at $499 for a 2-hour minimum; James, Oct 12 2026: $500.
  assert(prices.length === 2 && /^Starting at \$249$/.test(prices[0]) && /^Starting at \$500 for a 2-hour minimum$/.test(prices[1]), 'session prices shown: ' + prices.join('|'));
  // James, Sep 30 (Wednesday pass, item 5): live-cut file within 24 hours; most edited episodes and clips in approximately 7–10 days.
  assert(!/next day|immediately|72 hours|5[–-]7|5 to 7|within 7 days/i.test(text) && (text.match(/within 24 hours/g) || []).length >= 2 && (text.match(/approximately 7–10 days/g) || []).length >= 2, 'single delivery promise');
  assert(await p.locator('#faq .needs-approval').count() === 0, 'delivery and cancellation confirmed by James');
  const plans = (await p.locator('.plan').allTextContents()).join(' ');
  for (const t of ['Up to 90 minutes', 'Engineer included', 'Camera operator']) assert(plans.includes(t), 'plan detail: ' + t);
  // James, Sep 30 (Wednesday pass, item 4): the third option is a scoped Monthly Content inquiry with no price or fixed deliverables.
  const mc = p.locator('[data-session="monthly-content"]');
  assert(await mc.locator('a[href^="/contact?type=creator-studios"]').count() === 1 && /Ask About Monthly Content/i.test(await mc.locator('a').innerText()), 'Monthly Content goes to an inquiry');
  const mcText = await mc.innerText();
  assert(/Monthly Content/i.test(mcText) && /repeatable recording or content schedule/.test(mcText) && !/\$|per month|sessions per month|clips|thumbnails/i.test(mcText) && await mc.locator('.plan__price, .plan__list').count() === 0, 'no price or fixed deliverables: ' + mcText);
  const faqs = await p.locator('#faq details.faq__item').count();
  assert(faqs === 8 && /48 hours or more before your session for a full refund. Between 48 and 24 hours before, you get 50% back. With less than 24 hours’ notice, the session is not refundable./.test(text), 'FAQ with cancellation policy: ' + faqs);
  // Square is the booking destination; the page must not claim Square shows these prices or carries a selection over.
  const square = 'https://book.squareup.com/appointments/5wbvt8o7eansfd/location/LPK0R2B9CGFQE/services';
  const book = p.locator('main a:has-text("Book a Studio Session"), main a:has-text("Book this session")');
  assert(await book.count() >= 4, 'booking CTAs');
  for (const h of await book.evaluateAll((els) => els.map((e) => [e.getAttribute('href'), e.getAttribute('target'), e.getAttribute('rel')]))) assert(h[0] === square && h[1] === '_blank' && /noopener/.test(h[2]), 'square link ' + h.join());
  // James, Sep 28 2026: the business name is LI Creator Studios; booking is "through LI Creator Studios", not "through Square".
  assert(text.includes('booked through LI Creator Studios') && !/Long Island Creator Studios|through Square|on Square/.test(text), 'LI Creator Studios booking wording');
  assert(!/Square (shows|lists|displays)[^.]*\$|selection (carries|transfers)/i.test(text), 'no Square price or transfer claim');
  // The eight photos James approved on Sep 25 now render; all eight ids, nothing else from that folder.
  const ids = ['cs-ph-cc-onsite', 'cs-ph-cc-ep20', 'cs-ph-hedgestone-switch', 'cs-ph-island-federal', 'cs-ph-determined-society', 'cs-ph-solo-couch', 'cs-ph-solo-bts', 'cs-ph-dan-dan-conversation'];
  // James, Sep 26 (density): photos sit beside their sections; the rest live on the All sessions page.
  const html = (await p.content()) + await (await fetch(base + '/creator-studios/sessions')).text();
  for (const id of ids) assert(html.includes(`/v/${id}`), id + ' rendered');
  // James, Sep 28 2026: Recent Sessions is removed; the opening section plays three vertical examples in place
  // (muted, looping, named for assistive tech, no captions or transcript links beneath); All sessions stays reachable.
  assert(await p.locator('#portfolio').count() === 0 && !/Recent sessions/i.test(text), 'Recent Sessions removed');
  const loops = await p.locator('.cs-loops video').evaluateAll((vs) => vs.map((v) => [v.muted || v.hasAttribute('muted'), v.loop, v.getAttribute('aria-label'), v.querySelector('source').getAttribute('src'), !!v.closest('figure')?.querySelector('figcaption')]));
  assert(loops.length === 3 && loops.every((l) => l[0] && l[1] && l[2] && /-loop\.mp4$/.test(l[3]) && !l[4]), 'three muted vertical loops: ' + JSON.stringify(loops));
  const chosenLoops = JSON.parse(await readFile(new URL('../content/page-media/creator-studios.json', import.meta.url))).openingExamples;
  assert(loops.map((l) => l[3]).join() === chosenLoops.map((x) => '/v/' + x.media + '-loop.mp4').join(), 'owner-selected loop sources');
  // James, Sep 29 2026: the story section ends with two buttons, Book a Session and See Pricing (to the sessions/pricing section).
  const storyCtas = await p.locator('section:has(#cs-story-h) .actions a').evaluateAll((as) => as.map((a) => [a.textContent.trim(), a.getAttribute('href')]));
  assert(storyCtas.length === 2 && /Book a Session/.test(storyCtas[0][0]) && storyCtas[1][0] === 'See Pricing' && storyCtas[1][1] === '#sessions' && (await p.locator('#sessions .plan__price').count()) > 0, 'story CTAs ' + JSON.stringify(storyCtas));
  assert(await p.locator('.cs-formats li').count() === 6 && await p.locator('.cs-formats li > figure.cs-format__img:first-child img').count() === 6, 'an image above each format');
  const reel = await p.locator('section:has(#cs-space-h) video').evaluate((v) => [v.muted || v.hasAttribute('muted'), v.controls, v.querySelector('source').getAttribute('src'), v.dataset.poster]);
  assert(reel[0] && reel[1] && reel[2] === '/v/cs-demo-reel-silent-loop.mp4' && reel[3] === '/v/cs-demo-reel-silent.webp', 'space demo reel: ' + reel.join());
  for (const sec of ['#cs-story-h', '#cs-sessions-h', '#cs-space-h', '#cs-conv-h']) assert(await p.locator(`section:has(${sec}) img, section:has(${sec}) video`).count() >= 1, sec + ' has adjacent media');
  const order = await p.evaluate(() => [...document.querySelectorAll('main > section')].map((x) => x.id || x.getAttribute('aria-labelledby')));
  assert(order.indexOf('sessions') > 0 && order.indexOf('sessions') <= 2, 'sessions near the top: ' + order.join());
  assert(!html.includes('rights, consent and publication approval pending'), 'stale pending note');
  // Phone data: build-encoded stills ship a 900px card image first, with the 2000px original only in srcset.
  const card = await p.locator('img[src*="cs-ph-hedgestone-switch"]').first().evaluate((i) => [i.getAttribute('src'), i.getAttribute('srcset')]);
  assert(card[0].endsWith('-sm.webp') && /-sm\.webp 900w/.test(card[1]) && /cs-ph-hedgestone-switch\.webp 2000w/.test(card[1]), 'card srcset ' + card.join(' '));
  // Clips with speech and no captions are flagged in review (production build refuses them).
  assert(await p.locator('main video:not([muted])').count() === 0, 'no clip on the page can play sound (examples are muted loops)');
  const noah = await p.locator('.card--image:has(img[src*="ph-noah-knows"]) .card__sub').allTextContents();
  assert(!noah.some((t) => /Bohemia/.test(t)), 'Noah Knows kitchen shoot not labelled Bohemia');
  const cta = p.locator('main a:has-text("Ask us first")').first();
  await cta.focus();
  await p.keyboard.press('Enter');
  await p.waitForURL(/\/contact\?type=creator-studios/);
  assert(await p.locator('#i-type').inputValue() === 'creator-studios', 'preselected type');
  await p.context().close();
  const ph = await newPage({ width: 390, height: 844 });
  await ph.goto(base + '/creator-studios');
  assert(await ph.evaluate(() => document.documentElement.scrollWidth) <= 390, 'phone overflow');
  await ph.context().close();
});

await check('Field Notes opens with a rights-approved house photograph and the Photografik Studios byline', async () => {
  const p = await newPage();
  await p.goto(base + '/field-notes');
  const first = p.locator('main > section').first();
  assert(await first.locator('video').count() === 0, 'photo opener, not a reel');
  const src = await first.locator('.page-hero__media img').getAttribute('src');
  assert(/ph-oceanfront-twilight-pool/.test(src), 'house photo: ' + src);
  assert((await first.locator('.page-hero__media img').getAttribute('alt')).length > 5, 'alt text');
  const href = await p.locator('.fn-card__title a').first().getAttribute('href');
  await p.goto(base + href);
  assert((await p.locator('.fn-byline').textContent()).includes('By Photografik Studios'), 'byline');
  await p.context().close();
  const ph = await newPage({ width: 375, height: 812 });
  await ph.goto(base + '/field-notes');
  assert(await ph.evaluate(() => document.documentElement.scrollWidth) <= 375, 'phone overflow');
  await ph.context().close();
});

await check('Listing Engine is listing sale-cycle content with the HDPH agent-on-camera video; demo reel is music-only', async () => {
  const p = await newPage();
  await p.goto(base + '/agent-content');
  const col = await p.locator('.compare__col:has(h3:text-is("Listing Engine"))').textContent();
  for (const s of ['Just Listed', 'Under Contract', 'Just Sold', 'agent-on-camera', 'three to four']) assert(col.includes(s), 'listing engine: ' + s);
  assert(!/Coming Soon/.test(col), 'no unverified Coming Soon');
  await p.goto(base + '/creator-studios');
  assert(await p.locator('.card:has([data-id="cs-demo-reel"]) .needs-approval').count() === 0, 'music-only reel not flagged for captions');
  await p.context().close();
});

await check('speech clips carry caption tracks that load and parse, no Creator transcripts, and a machine-draft review tag; unlicensed RevivaLuxe films withheld', async () => {
  const p = await newPage();
  // James, Sep 28 2026: Creator Studios shows muted loops (no sound, so no track); the playable clips with CC live on
  // All sessions. Agent Content examples play inline with CC but no caption text or transcript link beneath.
  // James, Oct 13 2026: the JM2 clip is replaced by the episode 23 short (captions burned into the picture, no track)
  // and is gone from every page; its record and files are kept for recovery.
  { const ses = await (await fetch(base + '/creator-studios/sessions')).text();
    assert(/data-id="cs-podcast-ep23-short"/.test(ses), 'replacement on Sessions');
    for (const path of ['/', '/creator-studios', '/creator-studios/sessions', '/architecture-design']) assert(!/cs-jm2-architecture/.test(await (await fetch(base + path)).text()), 'JM2 clip gone from ' + path);
    await p.goto(base + '/creator-studios/sessions');
    assert(await p.locator('.card:has([data-id="cs-podcast-ep23-short"]) video track').count() === 0, 'burned-in captions: no separate track');
    assert(await p.locator('.card:has([data-id="cs-noah-knows-short"]) video').count() === 1, 'owner retained Noah');
    assert(await p.locator('.card:has([data-id="cs-noah-knows-short"]) video track').count() === 0, 'owner-approved embedded Noah captions do not duplicate a draft track'); }
  for (const [path, id] of [['/creator-studios/sessions', 'cs-tick'], ['/agent-content', 'agent-on-camera']]) {
    await p.goto(base + path);
    const card = p.locator(`.card:has([data-id="${id}"]), .ac-example:has([data-id="${id}"])`).first();
    const src = await card.locator('video track[kind="captions"]').getAttribute('src');
    assert(src === `/captions/${id}.vtt`, `${id} track ${src}`);
    const isDefault = await card.locator('video track[kind="captions"]').evaluate((t) => t.hasAttribute('default'));
    assert(isDefault === ['agent-on-camera', 'revivaluxe-film'].includes(id), `${id} track default=${isDefault} (open-captioned clips keep CC off by default)`);
    const r = await p.request.get(base + src);
    const body = await r.text();
    assert(r.ok() && body.startsWith('WEBVTT') && (body.match(/-->/g) || []).length >= (id === 'revivaluxe-film' ? 1 : 2), `${id} vtt`);
    const cues = await card.locator('video').evaluate(async (v) => {
      const t = v.textTracks[0]; t.mode = 'hidden';
      for (let i = 0; i < 40 && !(t.cues && t.cues.length); i++) await new Promise((res) => setTimeout(res, 100));
      return t.cues ? t.cues.length : 0;
    });
    assert(cues >= (id === 'revivaluxe-film' ? 1 : 2), `${id} parsed cues ${cues}`);
    // James, Sep 26 2026: Creator videos need no separate transcripts (they carry burned-in captions plus a CC track).
    assert(await card.locator('a[href="/captions/' + id + '.txt"]').count() === 0, `${id} no visible transcript link`);
    // James, Sep 28 2026: no captions beneath gallery media (caption proofing stays on the owner list).
    assert(await card.locator('.card__meta, figcaption').count() === 0, `${id} no caption beneath`);
  }
  // James, Sep 26 2026: the RevivaLuxe soundtrack is not licensed, so both RevivaLuxe films are withheld everywhere.
  for (const path of ['/', '/commercial', '/commercial/revivaluxe']) {
    const html = await (await fetch(base + path)).text();
    assert(!/revivaluxe-film|biz-revivaluxe-tour|commercial-revivaluxe/.test(html), 'RevivaLuxe film referenced on ' + path);
  }
  for (const f of ['/v/biz-revivaluxe-tour.mp4', '/media/photografik-2027/commercial-revivaluxe.mp4']) assert((await fetch(base + f)).status === 404, f + ' still served');
  await p.context().close();
});

// James, Oct 13 2026 (OWNER_REEL_CAPTIONS): reel captions are approved and must be readable with the sound off. The
// waterfront Agent on camera reel shows its WebVTT words by default while muted; burned-in reels carry no second track.
// Oct 19: this stand-in needs ffmpeg with libvpx. Without it the check used to fall back silently to the 4-second shared
// fixture, which ends before the first spoken words, so it failed as an empty caption cue (Codex, Session 73). A missing
// or failed prerequisite now fails the check by name, with the fix, and the caption requirement itself is unchanged.
const REEL_FIXTURE_SECONDS = 12; const FIRST_WORDS_AT = 6.9;
let longFixture = null; let longFixtureProblem = null;
try {
  const { execFileSync } = await import('node:child_process'); const f = '/tmp/pgk-reel-12s.webm';
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25', '-t', String(REEL_FIXTURE_SECONDS), '-c:v', 'libvpx', '-b:v', '300k', f], { stdio: ['ignore', 'ignore', 'pipe'] });
  longFixture = await readFile(f);
  if (longFixture.length < 10000) { longFixtureProblem = `ffmpeg wrote only ${longFixture.length} bytes to ${f}`; longFixture = null; }
} catch (e) {
  longFixtureProblem = e.code === 'ENOENT' ? 'ffmpeg is not on PATH' : `ffmpeg could not make the WebM stand-in (${String(e.stderr || e.message).trim().split('\n')[0]})`;
}
const reelFixtureHelp = () => `PREREQUISITE MISSING, not a caption result: ${longFixtureProblem}. The reel caption check needs a ${REEL_FIXTURE_SECONDS}-second WebM stand-in made by ffmpeg with libvpx (spoken captions start at ${FIRST_WORDS_AT} s; the shared fixture is shorter). Install ffmpeg (macOS: brew install ffmpeg) or add it to PATH (check with: ffmpeg -hide_banner -encoders | grep libvpx), then rerun npm run test:e2e.`;
if (longFixtureProblem) console.log(`\nWARNING  ${reelFixtureHelp()}\n`);
await check('reels: words show while muted (WebVTT default on Agent on camera; burned-in on the replacement, no doubled track); excerpts advance', async () => {
  for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const p = await newPage(vp);
    // This Chromium cannot decode the real H.264 reel, and the shared fixture ends before the first spoken words (6.9 s),
    // so the reel is stood in for by a 12-second WebM; the captions file, track and player are the site's own.
    if (!longFixture) { await p.context().close(); throw new Error(reelFixtureHelp()); }
    await p.route(/agent-property-tour\.mp4/, (r) => r.fulfill({ status: 200, contentType: 'video/webm', body: longFixture }));
    await p.goto(base + '/agent-content');
    const card = p.locator('.ac-example:has([data-id="agent-on-camera"])');
    await card.scrollIntoViewIfNeeded();
    await card.locator('.vplayer__start').click();
    const st = await card.locator('video').evaluate(async (v) => {
      // Oct 18: an intermittent full-suite failure (cue empty at 1440) gave no clue why; record what the player did.
      const log = []; const at = () => Math.round(v.currentTime * 100) / 100;
      for (const ev of ['pause', 'waiting', 'stalled', 'error', 'ended', 'emptied']) v.addEventListener(ev, () => log.push(`${ev}@${at()}`));
      document.addEventListener('visibilitychange', () => log.push(`hidden=${document.hidden}@${at()}`));
      v.muted = true; await v.play().catch((e) => log.push(`play-rejected:${e.name}`));
      await new Promise((r) => setTimeout(r, 500)); const t0 = v.currentTime;
      // A stand-in that ends before the first words cannot test captions; say so instead of reporting an empty cue.
      if (Number.isFinite(v.duration) && v.duration < 7.5) return { fixtureTooShort: v.duration };
      // The first spoken words start at 6.9 s; the test server has no range requests, so let it play there.
      for (let i = 0; i < 200 && !(v.textTracks[0] && v.textTracks[0].activeCues && v.textTracks[0].activeCues.length && v.currentTime > 7.3); i++) await new Promise((r) => setTimeout(r, 100));
      if (!(t0 > 0)) return { muted: v.muted, mode: 'not playing', cue: '', time: t0 };
      const t = v.textTracks[0];
      const cues = t && t.cues ? t.cues.length : null;
      return { muted: v.muted, mode: t && t.mode, cue: t && t.activeCues && t.activeCues[0] ? t.activeCues[0].text : '', played: t0, controls: v.controls, end: at(), paused: v.paused, ready: v.readyState, net: v.networkState, cues, log };
    });
    assert(!st.fixtureTooShort, `${vp.width}: PREREQUISITE, not a caption result: the reel stand-in is ${st.fixtureTooShort} s long but the first spoken words start at ${FIRST_WORDS_AT} s. Check that the ffmpeg stand-in route matched the reel's file name.`);
    assert(st.muted && st.played > 0 && st.mode === 'showing' && /part of the story/.test(st.cue) && st.controls, `${vp.width}: muted words ${JSON.stringify(st)}`);
    await p.goto(base + '/creator-studios/sessions');
    const rep = p.locator('.card:has([data-id="cs-podcast-ep23-short"])');
    assert(await rep.locator('video track').count() === 0, 'burned-in reel has no second caption track');
    await rep.scrollIntoViewIfNeeded(); await rep.locator('.vplayer__start').click();
    const t2 = await rep.locator('video').evaluate(async (v) => { v.muted = true; await v.play().catch(() => {}); await new Promise((r) => setTimeout(r, 1500)); return v.currentTime; });
    assert(t2 > 0.5, `${vp.width}: replacement plays muted (${t2})`);
    await p.goto(base + '/creator-studios');
    const chosen = JSON.parse(await readFile(new URL('../content/page-media/creator-studios.json', import.meta.url))).openingExamples[0].media;
    const loop = p.locator('.cs-loops video source[src="/v/' + chosen + '-loop.mp4"]').locator('..');
    await loop.scrollIntoViewIfNeeded();
    const t3 = await loop.evaluate(async (v) => { await v.play().catch(() => {}); await new Promise((r) => setTimeout(r, 1500)); return { t: v.currentTime, muted: v.muted }; });
    assert(t3.muted && t3.t > 0.5, `${vp.width}: opening excerpt advances muted ${JSON.stringify(t3)}`);
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${vp.width}: no sideways scroll`);
    await p.context().close();
  }
});

// James, Sep 26 2026: About page shows client reviews. Codex S15-16: short curated selection, no empty video slot,
// James confirmed Sep 27 that the Google 'Hampton Innovation' review is Aubri Peele, Brown Harris Stevens (in reserve).
await check('About reviews: Jack Richardson video testimonial with credit, curated verbatim quotes, Google link, no overflow at 375 px', async () => {
  const tm = JSON.parse(await readFile(new URL('../content/testimonials.json', import.meta.url), 'utf8'));
  const featured = tm.reviews.filter((r) => r.approval === 'approved' && Number.isInteger(r.featured)).sort((a, b) => a.featured - b.featured);
  assert(featured.length >= 3 && featured.length <= 4, 'curated count ' + featured.length);
  for (const vp of [{ width: 1440, height: 1000 }, { width: 375, height: 800 }]) {
    const p = await newPage(vp);
    await p.goto(base + '/about');
    const quotes = await p.locator('#reviews .review blockquote p').allTextContents();
    assert(JSON.stringify(quotes) === JSON.stringify(featured.map((r) => r.quote)), 'quotes differ from the curated JSON order/wording');
    const names = await p.locator('#reviews .review__name').allTextContents();
    // James, Sep 28 2026: Jack Richardson's video testimonial (licensed music, burned-in captions) leads the reviews.
    assert(await p.locator('#reviews .review-placeholder, #reviews .needs-approval').count() === 0, 'review tag in reviews');
    const vid = p.locator('#reviews .reviews__video [data-video]');
    assert(await vid.count() === 1 && await vid.getAttribute('data-id') === 'testimonial-jack-richardson' && (await p.locator('#reviews .reviews__credit').innerText()).trim() === 'Jack Richardson', 'video testimonial with credit');
    const rating = p.locator('#reviews .reviews__rating');
    assert(/5\.0/.test(await rating.textContent()) && /google\.com/.test(await rating.getAttribute('href')) && await rating.getAttribute('rel') === 'noopener', 'rating link');
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 0, 'horizontal overflow ' + overflow);
    await p.evaluate(() => { document.querySelectorAll('.reveal').forEach((el) => el.classList.add('is-in')); document.querySelector('.site-header, header')?.style.setProperty('position', 'static'); });
    await p.waitForTimeout(1300);
    await p.locator('#reviews').screenshot({ path: shots + `about-reviews-${vp.width}.png`, animations: 'disabled' });
    await p.context().close();
  }
  const html = await (await fetch(base + '/about')).text();
  assert(!/AggregateRating/.test(html), 'no self-serving review schema');
  const tracks = mp4Tracks(await (await fetch(base + '/v/testimonial-jack-richardson.mp4')).arrayBuffer());
  assert(tracks && tracks.includes('vide') && tracks.includes('soun'), 'testimonial keeps its voice track: ' + tracks);
  for (const path of ['/', '/real-estate', '/commercial']) assert(!(await (await fetch(base + path)).text()).includes('testimonial-jack-richardson'), 'testimonial kept out of galleries on ' + path);
});

// Codex S15-16 / James Sep 28 2026: RevivaLuxe copy describes only what a visitor can see. The film appears only as the
// approved silent export (audio stream physically removed): muted, looping, inline, labelled and pausable, beside a still.
await check('RevivaLuxe: silent film loop only, copy matches visible media', async () => {
  const buf = await (await fetch(base + '/v/revivaluxe-silent-loop.mp4')).arrayBuffer();
  const tracks = mp4Tracks(buf);
  assert(tracks && tracks.includes('vide') && !tracks.includes('soun'), 'silent export track handlers: ' + tracks);
  for (const path of ['/commercial', '/commercial/revivaluxe']) {
    const served = (await (await fetch(base + path)).text()).match(/<video[^>]*silent-loop__video[^>]*>/g) || [];
    assert(served.length === 1 && /preload="none"/.test(served[0]) && /data-poster=/.test(served[0]), path + ' served loop starts lazy: ' + served);
    for (const vp of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
      const p = await newPage(vp);
      await p.goto(base + path);
      const vids = p.locator('main video');
      assert(await vids.count() >= 1, 'silent loop on ' + path);
      const rl = p.locator('.media-pair .silent-loop video');
      assert(await rl.count() === 1, 'one RevivaLuxe loop beside a still on ' + path);
      const a = await rl.evaluate((v) => ({ src: v.querySelector('source').getAttribute('src'), muted: v.muted, loop: v.loop, inline: v.playsInline, controls: v.controls, preload: v.getAttribute('preload'), poster: v.getAttribute('poster') || v.dataset.poster, label: v.getAttribute('aria-label') || '' }));
      assert(a.src === '/v/revivaluxe-silent-loop.mp4' && a.muted && a.loop && a.inline && !a.controls && a.poster === '/v/revivaluxe-silent.webp' && /no sound/.test(a.label), path + ' loop attrs ' + JSON.stringify(a));
      const toggle = p.locator('.media-pair .silent-loop [data-motion-toggle]');
      await toggle.scrollIntoViewIfNeeded(); await toggle.click();
      assert(await toggle.getAttribute('aria-pressed') === 'true' && await rl.evaluate((v) => v.paused), path + ' pause control');
      await toggle.click();
      if (path === '/commercial') assert(await p.locator('.page-hero video source[src="/v/biz-rachel-lynch-pools-loop.mp4"]').count() === 1, 'Rachel Lynch stays the Commercial hero');
      await p.context().close();
    }
  }
  const p = await newPage();
  await p.goto(base + '/commercial/revivaluxe');
  const text = await p.textContent('main');
  assert(!/brand film/i.test(text.replace(/RevivaLuxe brand film, no sound[^]*?interior/g, '')), 'film wording beyond the visible loop');
  // James, Sep 28 2026: the facts name the film. Since James's Oct 4 commit 90a2da6 (services selectable), Delivered lists his
  // standard services and the specifics sit under Special work, so check both in his own words rather than the old list.
  const facts = Object.fromEntries(await p.locator('.project__facts > div').evaluateAll((ds) => ds.map((d) => [d.querySelector('dt').textContent.trim(), d.querySelector('dd').textContent.trim()])));
  assert(/Video & Film/.test(facts.Delivered || '') && /\ba service film\b/.test(facts['Special work'] || ''), 'Delivered and Special work name the film: ' + JSON.stringify(facts));
  await p.context().close();
  const rm = await newPage(undefined, { reducedMotion: 'reduce' });
  await rm.goto(base + '/commercial'); await rm.locator('#case-study').scrollIntoViewIfNeeded(); await rm.waitForTimeout(800);
  assert(await rm.locator('.silent-loop video').evaluate((v) => v.paused), 'reduced motion keeps the loop still');
  await rm.context().close();
});

// James, Sep 28 2026: galleries across the site show the media only: no captions, no piece counts, plain Load more.
// Claude review, Oct 19: images carry their real width and height since 245377c. Any image whose own rule set only a
// width then took the attribute height (Real Estate 415x1334, Creator Studios 350x3000, every project hero). No image
// box may keep its height attribute while it is drawn narrower than its width attribute.
await check('images keep their shape: no box takes the height attribute at a smaller width (1440 and 390)', async () => {
  const paths = ['/', '/real-estate', '/commercial', '/creator-studios', '/agent-content', '/architecture-design', '/commercial/torella-pools', '/architecture-design/peterson-ramlowtan', '/real-estate/lauryn-koke-daniel-gale-sothebys', '/field-notes'];
  const bad = [];
  for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const p = await newPage(vp);
    for (const path of paths) {
      await p.goto(base + path, { waitUntil: 'load' });
      bad.push(...(await p.evaluate(() => [...document.images].filter((i) => i.offsetParent && i.getAttribute('height')).map((i) => {
        const b = i.getBoundingClientRect(); const w = Number(i.getAttribute('width')); const h = Number(i.getAttribute('height'));
        return b.width > 40 && b.width < w - 1 && Math.abs(b.height - h) < 1 ? `${i.className || i.parentElement.className} ${Math.round(b.width)}x${Math.round(b.height)}` : null;
      }).filter(Boolean))).map((x) => `${vp.width} ${path}: ${x}`));
    }
    await p.context().close();
  }
  assert(bad.length === 0, `${bad.length} stretched: ${bad.slice(0, 6).join(' | ')}`);
});

await check('galleries: media only, no captions, no piece counts, plain Load more', async () => {
  for (const path of ['/', '/real-estate', '/architecture-design', '/agent-content', '/creator-studios/sessions', '/commercial/revivaluxe', '/architecture-design/kerry-delrose']) {
    const p = await newPage();
    await p.goto(base + path);
    const n = await p.locator('.sw-card__title, .gcard__meta, .card__meta, .regallery__grid figcaption, .justified figcaption').count();
    assert(n === 0, `${n} gallery captions on ${path}`);
    for (const t of await p.locator('#sw-more, #rg-more, #ag-more').allTextContents()) assert(!/\d/.test(t), `${path} more button: ${t}`);
    const text = await p.locator('main').innerText();
    assert(!/\d+\s+pieces|Every piece|\(\d+\)/i.test(text), 'piece count or note on ' + path);
    await p.context().close();
  }
  const p = await newPage();
  await p.goto(base + '/');
  await p.selectOption('#sw-kind', 'image');
  await p.locator('#sw-grid .sw-card:not([hidden])').first().click();
  await p.waitForSelector('dialog[open]');
  assert(!(await p.locator('#lb-title').isVisible()) || (await p.locator('#lb-title').boundingBox()).width <= 1, 'viewer title hidden');
  assert(await p.locator('#lb-caption').evaluate((e) => getComputedStyle(e).color === 'rgba(0, 0, 0, 0)'), 'viewer caption not shown');
  await p.context().close();
});

// Oct 12 2026, iPhone 15 Pro Safari (iPhone Mirroring): lightbox arrows pinned 14px from the bottom sat under Safari's floating
// toolbar. On phones they stay vertically centred, clear of the bottom 110px, and still step between items.
await check('phone lightbox: previous/next arrows clear of the browser toolbar zone and working', async () => {
  const p = await newPage({ width: 390, height: 844 });
  await p.goto(base + '/');
  await p.selectOption('#sw-kind', 'image');
  await p.locator('#sw-grid .sw-card:not([hidden])').first().click();
  await p.waitForSelector('dialog[open]');
  const boxes = await p.locator('dialog[open] .lightbox__nav:not([hidden])').evaluateAll((es) => es.map((e) => e.getBoundingClientRect().bottom));
  assert(boxes.length === 2 && boxes.every((b) => b <= 844 - 110), 'arrow bottoms ' + boxes.map(Math.round).join(','));
  const before = await p.locator('dialog[open] img').getAttribute('src');
  await p.locator('dialog[open] .lightbox__nav--next').click();
  await p.waitForTimeout(300);
  assert((await p.locator('dialog[open] img').getAttribute('src')) !== before, 'next arrow steps to another photo');
  await p.context().close();
});

// James, Sep 28 2026 (chat): Commercial property media price sheet, and RevivaLuxe goal and approach in his words.
await check('Commercial: property media prices, add-ons and portfolio rates; RevivaLuxe case study wording', async () => {
  for (const vp of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
    const p = await newPage(vp);
    await p.goto(base + '/commercial');
    const tiers = await p.locator('.cpm__tier').evaluateAll((es) => es.map((e) => [e.querySelector('.cpm__name').textContent.trim(), e.querySelector('.cpm__price').textContent.trim()]));
    assert(JSON.stringify(tiers) === JSON.stringify([['Storefront or single tenant', '$550'], ['Small commercial', '$750'], ['Mid-size commercial', '$950'], ['Large or multi-building', '$1,250+']]), 'tiers ' + JSON.stringify(tiers));
    const add = await p.locator('.cpm__addons li').evaluateAll((es) => es.map((e) => e.querySelector('.cpm__addprice').textContent.trim()));
    assert(JSON.stringify(add) === JSON.stringify(['+$300', '+$500', '$850+', '$150+ per image']), 'add-ons ' + add);
    // James, Sep 30 (Wednesday pass, item 6): no public portfolio or volume discounts; multi-property work goes to a brief.
    assert(await p.locator('.cpm__portfolio').count() === 0 && !/preferred rate|portfolio pricing|portfolio agreement|properties a year|discount/i.test(await p.locator('main').innerText()), 'no portfolio discounts');
    const multi = await p.locator('.cpm__multi').innerText();
    assert(/Multi-property work/i.test(multi) && multi.includes('Have multiple locations or properties? Send us the scope and expected schedule.') && await p.locator('.cpm__multi a[href="/contact?type=commercial"]').count() === 1, 'multi-property inquiry');
    assert(await p.locator('.cpm .needs-approval, .cpm .price-pending').count() === 0, 'approved commercial prices shown without review tags');
    const cpmText = await p.locator('.cpm').innerText();
    for (const line of ['Professional media built to help owners, operators and brokers market spaces, showcase improvements, support leasing efforts and present commercial assets at their best.', 'FAA Part 107 certified pilot; subject to airspace and site restrictions.', 'Helps prospects visualize vacant or unfinished commercial spaces.', 'complex multi-property assignments can be tailored to the asset and its marketing objective.', 'Pricing effective 2026. Travel, extensive staging, specialty retouching, permits and third-party licensing may be additional.']) assert(cpmText.includes(line), 'price sheet line missing: ' + line);
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow at ' + vp.width);
    const cs = await p.locator('#case-study').innerText();
    assert(/new storefront/.test(cs) && /Team headshots/.test(cs) && !/to be written|Needs approval/i.test(cs), 'RevivaLuxe case study wording');
    await p.context().close();
  }
});

// James, Sep 28 2026: Monthly Content Packages sheet (page 1 agents, page 2 businesses) and the Home closing image.
await check('monthly plans match the sheet; Home closing image keeps the house in frame', async () => {
  for (const [path, want] of [['/agent-content', [['Video Starter', '$999', '$899'], ['Video Accelerator', '$1,799', '$1,699'], ['Video Pro', '$2,099', '$1,999']]], ['/commercial', [['Video Starter', '$1,499', '$1,399'], ['Video Accelerator', '$2,699', '$2,499'], ['Video Pro + Management', '$2,999', '$2,699']]]]) {
    const p = await newPage();
    await p.goto(base + path);
    const got = await p.locator('.plans .plan').evaluateAll((es) => es.map((e) => [e.querySelector('.h3').textContent.trim(), e.querySelector('.plan__price strong').textContent.trim(), (e.querySelector('.plan__alt').textContent.match(/\$[\d,]+/) || [])[0]]));
    assert(JSON.stringify(got) === JSON.stringify(want), path + ' plans ' + JSON.stringify(got));
    assert((await p.locator('.plans .plan--best .plan__badge').innerText()).trim().toLowerCase() === 'best value' && await p.locator('.plans .plan--best').count() === 1, path + ' best value on the top plan');
    const t = await p.locator('main').innerText();
    assert(/social media management starting at \$1,000\/month/i.test(t) && /guaranteed on site shoot duration/.test(t) && await p.locator('.plans .needs-approval, .plans .price-pending').count() === 0, path + ' add-on, footnote, no review tags');
    await p.context().close();
  }
  const p = await newPage({ width: 1440, height: 900 });
  await p.goto(base + '/');
  assert(await p.locator('section.closing').last().locator('.closing__media').evaluate((e) => getComputedStyle(e.querySelector('img')).objectPosition) === '52% 30%', 'closing image position');
  await p.context().close();
});

// James, Sep 29 2026: photo rows get an example image, one static price note per table, fixed prices show just the
// price, content add-ons live under Video; the Real Estate stills from all seven properties are used across the site.
await check('pricing rows: photos, one static note, plain fixed prices, content add-ons under Video; new stills in use', async () => {
  for (const vp of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
    const p = await newPage(vp);
    await p.goto(base + '/real-estate/pricing');
    await p.click('#tab-photo');
    // The row thumbnails are lazy: give them up to 5 s to arrive after the tab opens (the check itself is unchanged).
    await p.waitForFunction(() => [...document.querySelectorAll('#panel-photo .prow__thumb img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 5000 }).catch(() => {});
    const rows = await p.locator('#panel-photo .prow').evaluateAll((es) => es.map((e) => ({ id: e.dataset.record, img: e.querySelector('.prow__thumb img')?.naturalWidth > 0, hint: !!e.querySelector('.pcard__hint') })));
    assert(rows.length === 5 && rows.every((r) => r.img && !r.hint), 'photo rows ' + JSON.stringify(rows));
    assert(await p.locator('#panel-photo .prows-note').count() === 1, 'one note under the photo table');
    await p.locator('#sqft').scrollIntoViewIfNeeded(); await p.fill('#sqft', '2800'); await p.locator('#sqft').press('Tab'); await p.waitForTimeout(800);
    const first = await p.locator('#panel-photo .prow').first().innerText();
    assert(await p.locator('#panel-photo .pcard__hint').count() === 0 && /Price for/i.test(first), 'price updates without a per-row disclaimer: ' + first);
    await p.click('#tab-video');
    const fixed = await p.locator('#panel-video .prow--fixed').evaluateAll((es) => es.map((e) => e.querySelector('.prow__price').innerText.trim()));
    assert(fixed.length >= 4 && fixed.filter((t) => !/on its own/.test(t)).every((t) => /^\$[\d,]+$/.test(t)), 'fixed video prices are just the price: ' + JSON.stringify(fixed));
    assert(await p.locator('#panel-video [data-fixed="listing-engine"]').count() === 1 && await p.locator('#panel-addons [data-fixed="listing-engine"]').count() === 0, 'content add-ons under Video');
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no overflow ' + vp.width);
    await p.context().close();
  }
  const p = await newPage();
  await p.goto(base + '/real-estate');
  assert(await p.locator('#floor-plan .feature__img img[src*="re-floorplan"]').count() === 1 && await p.locator('#floor-plan svg').count() === 0, 'real floor plan image');
  assert(await p.locator('#rg-grid .gcard img[src*="/v/re-"]').count() >= 20, 'new stills in the Real Estate gallery');
  await p.goto(base + '/architecture-design');
  const detailChoices = JSON.parse(await readFile(new URL('../content/page-media/architecture-design.json', import.meta.url))).designDetail;
  const detailSources = await p.locator('.arch-detail__fig img').evaluateAll((xs) => xs.map((x) => x.getAttribute('src')));
  assert(detailSources.length === 4 && detailChoices.every((x) => detailSources.some((src) => src.includes(x.media))) && await p.locator('.arch-detail a').count() === 0, 'owner-selected design detail band');
  await p.goto(base + '/agent-content');
  const t = await p.locator('.ac-why, .ac-day').allInnerTexts();
  assert(/person behind the marketing/i.test(t[0]) && /already at the listing/i.test(t[1]) && /finished once that update actually happens/.test(t[1]) && await p.locator('.ac-why video, .ac-why [data-video]').count() >= 1, 'Agent why/film pair and qualified shoot-day workflow');
  assert(!/decides whether you get the meeting|your name is the one they remember|probably won't|no waiting|everything that home can give you/i.test(await p.locator('main').innerText()), 'unsupported certainties removed');
  for (const path of ['/', '/real-estate', '/real-estate/pricing', '/architecture-design', '/agent-content']) {
    const html = await (await fetch(base + path)).text();
    // Review includes hidden imports in gallery data; their original IDs remain editor references.
    // The separate production-build test checks public copy AND every served asset URL.
    const copy = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ');
    assert(!/Halsey|Montauk Hwy|Brick Kiln|Old Orchard|Georgian|Walker Ave|Crane Rd|SERHANT|PS_\d{5}|DJI_/i.test(copy), 'address, brokerage or filename in visible copy on ' + path);
  }
  await p.context().close();
});

// Codex, Sep 29 2026: the mobile menu panel must be fully reachable; Home trimmed while keeping every path.
await check('mobile menu reachable at 320-1024; Home trimmed with every path kept; Video note names fixed vs size-based', async () => {
  for (const w of [320, 375, 390, 430, 768, 1024]) {
    const p = await newPage({ width: w, height: 700 }, { hasTouch: true });
    await p.goto(base + '/');
    await p.click('.menu-toggle');
    const r = await p.evaluate(() => { const n = document.getElementById('site-nav'); const q = n.getBoundingClientRect(); return { h: n.clientHeight, top: q.top, bottom: q.bottom, links: n.querySelectorAll('a').length, focusIn: n.contains(document.activeElement), inert: document.getElementById('main').inert }; });
    assert(r.h >= 700 - r.top - 2 && r.bottom <= 701 && r.links >= 8 && r.focusIn && r.inert, `menu panel at ${w}: ` + JSON.stringify(r));
    await p.evaluate(() => { const n = document.getElementById('site-nav'); n.scrollTop = n.scrollHeight; });
    const last = await p.evaluate(() => { const a = [...document.querySelectorAll('#site-nav a')].pop(); const q = a.getBoundingClientRect(); return q.top >= 0 && q.bottom <= innerHeight + 1; });
    assert(last, 'last menu link reachable at ' + w);
    await p.keyboard.press('Escape');
    assert(await p.evaluate(() => !document.getElementById('site-nav').classList.contains('is-open') && !document.getElementById('main').inert && document.activeElement.classList.contains('menu-toggle')), 'Escape closes and returns focus at ' + w);
    await p.context().close();
  }
  const p = await newPage({ width: 390, height: 844 });
  await p.goto(base + '/');
  const h = await p.evaluate(() => document.documentElement.scrollHeight);
  assert(h < 10500, 'Home at 390 px is trimmed: ' + h);
  const order = await p.evaluate(() => [...document.querySelectorAll('main > section')].map((x) => x.id || x.className.split(' ').slice(-1)[0]));
  assert(order.indexOf('home-proof') === 3 && order.indexOf('selected-work') === 2 && await p.locator('.path').count() === 4 && await p.locator('#sw-grid .sw-card:not([hidden])').count() === 4, 'Home order and two-row phone preview: ' + order.join(','));
  for (const href of ['/real-estate', '/architecture-design', '/commercial', '/creator-studios', '/agent-content', '/agency-partnerships', '/real-estate/pricing', '/contact']) assert(await p.locator(`main a[href="${href}"], main a[href^="${href}?"]`).count() >= 1, 'Home keeps a path to ' + href);
  assert(await p.locator('.home-proof blockquote').count() === 1 && await p.locator('.home-pkgs__item').count() === 4, 'proof quote and four package lines');
  await p.goto(base + '/real-estate/pricing'); await p.click('#tab-video');
  assert(/Amounts shown on their own are fixed/.test(await p.locator('#panel-video .prows-note').innerText()), 'Video note distinguishes fixed prices');
  await p.context().close();
});

// Owner corrections, Sep 27 2026: Architecture & design sells the story first, with supporting media beside the text,
// and a segmented gallery (Home Selected Work style) from the same work.json collection.
await check('Architecture & design: story first, text and media paired, early proof, no repeats, clear paths', async () => {
  for (const vp of [{ width: 1280, height: 720 }, { width: 375, height: 812 }]) {
    const p = await newPage(vp);
    await p.goto(base + '/architecture-design');
    const top = (sel) => p.locator(sel).evaluate((el) => el.getBoundingClientRect().top + scrollY);
    const hero = await p.locator('.page-hero').evaluate((el) => el.getBoundingClientRect().bottom + scrollY);
    const order = [await top('#approach'), await top('#which-story'), await top('#portfolio'), await top('#why'), await top('#how-it-works')];
    assert(order.every((v, i) => i === 0 || v > order[i - 1]), 'section order ' + order.join(','));
    const clients = await top('.client-logos');
    assert(Math.abs(clients - hero) < 2 && order[0] > clients, 'client board between hero and audience section');
    const text = await p.textContent('main');
    for (const s of ['Architects', 'Custom builders', 'Interior designers', 'Specialty trades', 'Which story should we tell?', 'Project photography', 'Project film', 'Brand story and interviews', 'not automatic', 'Start with project proof', 'Future clients see your thinking, your craft', 'Where the scope includes them', 'Deliverables and licensing in writing', 'quoted to its scope']) assert(text.includes(s), 'missing: ' + s);
    assert(!/guarantee|increase(d)? (sales|leads)|featured in|award-winning|hero of this story|We are the guide/i.test(text), 'unsupported claim or StoryBrand jargon');
    // First real work (a captioned photo) appears with the opening text; the gallery follows the story guide.
    const firstFig = await top('#approach .pair-fig');
    assert(firstFig < hero + (vp.width < 500 ? 812 * 1.5 : 720) + await p.locator('.client-logos').evaluate(el => el.getBoundingClientRect().height), 'first supporting photo too far down: ' + firstFig);
    assert(order[2] < (vp.width < 500 ? 812 * 5.5 : 720 * 4.5) + await p.locator('.client-logos').evaluate(el => el.getBoundingClientRect().height), 'gallery too far down: ' + order[2]);
    // Pairings: on desktop the text and its photo share the row. James, Sep 29 2026: no caption beneath these photos.
    for (const sec of ['#approach', '#why']) {
      const t = await p.locator(`${sec} .pair__text`).boundingBox(); const f = await p.locator(`${sec} .pair-fig`).boundingBox();
      if (vp.width > 1000) assert(f.x > t.x + t.width - 2 && f.y < t.y + t.height, `${sec}: media not beside its text`);
      assert((await p.locator(`${sec} .pair-fig figcaption`).count()) === 0, `${sec}: no caption`);
      assert(((await p.locator(`${sec} .pair-fig img`).first().getAttribute('alt')) || '').length > 5, `${sec}: alt text kept`);
    }
    // James, Sep 28 2026: a photo above Brand Story & Interviews too (the JM2 Architecture podcast frame).
    assert(await p.locator('#which-story .story-guide__fig img').count() === 2 && await p.locator('#which-story video[muted][loop][playsinline]').count() === 1 && await p.locator('#which-story a.story-guide__film').count() === 0, 'story guide photo and film examples');
    assert(await p.locator('#how-it-works .steps li > figure.block-fig:first-child img').count() === 3, 'a still above each How it works step');
    assert(await p.locator('section.closing--bleed:has-text("Finished something worth showing?") .closing__media img').count() === 1, 'full-bleed footer image');
    assert(!/\bpieces\b/.test(await p.locator('#portfolio').innerText()) && !/\bproject\b/i.test((await p.locator('#ag-grid .gcard__sub').allInnerTexts()).join(' ')), 'no piece counts; tile subtitles omit the word project');
    // Supporting page images stay distinct. The full filter pool may also include those files, hidden below the six.
    const ids = await p.locator('main [data-media]:not(.gcard)').evaluateAll((els) => els.map((e) => e.dataset.media));
    assert(new Set(ids).size === ids.length, 'a supporting page image repeats: ' + ids.join(','));
    // Every visible image decodes.
    await p.evaluate(async () => { document.querySelectorAll('main img').forEach((i) => { i.loading = 'eager'; }); await Promise.all([...document.querySelectorAll('main img')].map((i) => i.decode().catch(() => {}))); });
    const broken = await p.evaluate(() => [...document.querySelectorAll('main img')].filter((i) => i.closest('[hidden]') === null && !(i.naturalWidth > 0)).map((i) => i.src));
    assert(broken.length === 0, 'broken images ' + broken.join(','));
    assert(await p.locator('#how-it-works a.btn').getAttribute('href') === '/contact?type=architecture-design', 'service path CTA');
    assert(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, 'overflow');
    await p.context().close();
  }
});

await check('Architecture & design gallery: full collection filtered before top six, compact rows, playback and project links', async () => {
  const { matches } = await import('../src/lib/gallery-core.js');
  const work = await loadWorkRecords();
  const p = await newPage({ width: 1440, height: 1000 });
  await p.goto(base + '/architecture-design');
  const pool = JSON.parse(await p.locator('#portfolio [data-gallery-items]').textContent());
  const eligible = work.media.filter(m => m.category === 'architecture-design' && m.rights === 'approved' && m.published !== false && m.gallery !== false && (m.type !== 'video' || m.poster));
  assert(eligible.every(m => pool.some(x => x.id === m.id)), 'all eligible architecture media in filter pool');
  assert(new Set(pool.map(m => m.id)).size === pool.length, 'no duplicated media records');
  const firstSix = pool.slice(0,6).map(m => m.id);
  const checkView = async (page, seg, type, phone = false) => {
    await page.selectOption('#ag-segment', seg); await page.selectOption('#ag-type', type);
    const matching = pool.filter(it => matches(it,{seg,type}));
    const shown = await page.locator('#ag-grid .gcard:not([hidden])').evaluateAll(es => es.map(e => e.dataset.media));
    assert(JSON.stringify(shown) === JSON.stringify(matching.slice(0,6).map(m => m.id)), `${seg}/${type}: first six matching media`);
    assert(await page.textContent('#ag-count') === (matching.length === 1 ? '1 result' : `${matching.length} results`), 'accurate accessible result count');
    assert(await page.locator('#ag-more').count() === 0, 'no View/Load more gate');
    assert(await page.isVisible('#ag-empty') === !matching.length, 'honest empty state');
    const boxes = await page.locator('#ag-grid .gcard:not([hidden])').evaluateAll(es => es.map(e => {const b=e.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width};}));
    const grid = await page.locator('#ag-grid').boundingBox();
    // Every row reaches both grid edges; fewer than six real matches never create placeholder holes.
    for (const y of new Set(boxes.map(b => Math.round(b.y)))) {
      const row=boxes.filter(b=>Math.abs(b.y-y)<1);
      assert(Math.abs(row[0].x-grid.x)<2 && Math.abs(row.at(-1).x+row.at(-1).w-grid.x-grid.width)<2,'full row width');
      assert(row.length <= (phone ? 2 : 3),'responsive columns');
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no overflow');
    return shown;
  };
  const segs = await p.locator('#ag-segment option').evaluateAll(os=>os.map(o=>o.value));
  const types = await p.locator('#ag-type option').evaluateAll(os=>os.map(o=>o.value));
  for(const seg of segs) for(const type of types) await checkView(p,seg,type);
  const builders = await checkView(p,'builder','photo');
  assert(builders.length === 6 && builders.some(id=>!firstSix.includes(id)),'builder photos refill from below the opening six');
  assert(new URL(p.url()).searchParams.get('segment')==='builder','filter URL retained');
  await p.locator('#ag-grid .gcard:not([hidden]) button').first().click();
  assert(await p.locator('dialog[open]').count()===1,'photo viewer');
  await p.keyboard.press('Escape');
  await checkView(p,'builder','video');
  await p.locator('#ag-grid .gcard:not([hidden]) button').first().click();
  assert(await p.locator('#ag-grid video[controls]').count()===1 && await p.locator('dialog[open]').count()===0,'inline film retained');
  await checkView(p,'','photo');
  assert(await p.locator('#ag-grid video').evaluateAll(vs=>vs.every(v=>v.paused)),'hidden films pause');
  await p.click('#portfolio .filters__clear');
  assert(await p.inputValue('#ag-segment')==='' && await p.inputValue('#ag-type')==='','reset');
  const projectSlugs=[...new Set(await p.locator('#ag-grid [data-project]').evaluateAll(es=>es.map(e=>e.dataset.project)))];
  for(const slug of projectSlugs) {
    assert(await p.locator(`.gallery-projects a[href="/architecture-design/${slug}"]`).count()===1,slug+' project link');
    assert((await fetch(base+'/architecture-design/'+slug)).status===200,slug+' destination');
  }
  assert(await p.locator('#ag-grid .gcard__meta, #ag-grid figcaption, #ag-grid a').count()===0,'media-only tiles');
  for(const id of ['ag-segment','ag-type']) assert(await p.locator(`label[for="${id}"]`).count()===1,id+' accessible label');
  assert(p.errors.length===0,p.errors.join(','));
  await p.locator('#portfolio').screenshot({path:shots+'arch-gallery-six-1440.png'});
  await p.context().close();
  const ph=await newPage({width:390,height:844});
  await ph.goto(base+'/architecture-design?segment=builder&type=photo');
  assert(await ph.inputValue('#ag-segment')==='builder' && await ph.inputValue('#ag-type')==='photo','deep link filters');
  for(const seg of segs) for(const type of types) await checkView(ph,seg,type,true);
  await checkView(ph,'builder','photo',true);
  await ph.locator('#portfolio').screenshot({path:shots+'arch-gallery-photo-390.png'});
  assert(ph.errors.length===0,ph.errors.join(','));
  await ph.context().close();
});

await check('Architecture phone inline playback: usable full-width players, compact previews and retained filters', async () => {
  for (const width of [390, 320]) {
    const p = await newPage({ width, height: 844 });
    await p.goto(base + '/architecture-design?type=video');
    const shown = () => p.locator('#ag-grid .gcard:not([hidden])');
    const visibleIds = await shown().evaluateAll(es => es.map(e => e.dataset.media));
    assert(visibleIds.length === 6, 'top six matching films before playback');
    const grid = await p.locator('#ag-grid').boundingBox();
    const previews = await shown().evaluateAll(es => es.map(e => e.getBoundingClientRect().width));
    assert(previews.every(w => w < grid.width * .6), 'unopened previews stay compact');
    const fullRows = async () => {
      const boxes = await shown().evaluateAll(es => es.map(e => { const b=e.getBoundingClientRect(); return {x:b.x,y:b.y,w:b.width}; }));
      for (const y of new Set(boxes.map(b => Math.round(b.y)))) {
        const row = boxes.filter(b => Math.abs(b.y-y)<1);
        assert(Math.abs(row[0].x-grid.x)<2 && Math.abs(row.at(-1).x+row.at(-1).w-grid.x-grid.width)<2, 'remaining previews fill their rows');
      }
    };
    for (const orientation of ['horizontal', 'vertical']) {
      const card=p.locator(`#ag-grid .gcard--${orientation}:not([hidden])`).first();
      await card.locator('button.gcard__open').click();
      const v=card.locator('video');
      await v.evaluate(async e => { e.muted=true; await e.play(); });
      await p.waitForFunction(e => !e.paused && e.currentTime>.2, await v.elementHandle());
      const d=await v.evaluate(v => { const r=v.getBoundingClientRect(); return {w:r.width,h:r.height,controls:v.controls,inline:v.playsInline,others:[...document.querySelectorAll('#ag-grid video')].filter(e=>e!==v&&!e.paused).length}; });
      assert(Math.abs(d.w-grid.width)<2 && d.controls && d.inline, `${width}: opened ${orientation} player spans phone row with controls`);
      assert(orientation==='vertical' ? Math.abs(d.w/d.h-9/16)<.015 : d.w/d.h>1.4, 'portrait/landscape proportions retained');
      assert(d.others===0, 'only selected film plays');
      assert(await p.locator('dialog[open]').count()===0, 'playback remains inline');
      await v.evaluate(e => e.pause());
      assert(Math.abs((await v.boundingBox()).width-grid.width)<2, 'Pause keeps controls in their usable full-width frame');
      await fullRows();
      assert(JSON.stringify(await shown().evaluateAll(es=>es.map(e=>e.dataset.media)))===JSON.stringify(visibleIds), 'opening a player does not change matching order or six-card limit');
      assert(await p.inputValue('#ag-type')==='video', 'media filter retained');
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), 'no phone overflow');
      await v.screenshot({path:shots+`arch-player-${orientation}-${width}.png`});
    }
    await p.selectOption('#ag-type','photo');
    assert(await shown().count()===6 && await p.locator('#ag-grid video').evaluateAll(vs=>vs.every(v=>v.paused)), 'photo filter refills six stills and pauses hidden films');
    await p.click('#portfolio .filters__clear');
    assert(await p.inputValue('#ag-type')==='' && await p.inputValue('#ag-segment')==='' && await shown().count()===6, 'reset clears filters and retains six matches');
    await p.setViewportSize({width:800,height:900});
    await p.selectOption('#ag-type','video');
    await p.waitForTimeout(100);
    const tablet=await p.locator('#ag-grid .gcard:has(video):not([hidden])').first().boundingBox();
    const tabletGrid=await p.locator('#ag-grid').boundingBox();
    assert(tablet.width<tabletGrid.width*.6, 'tablet retains compact two-column layout');
    assert(p.errors.length===0,p.errors.join(','));
    await p.context().close();
  }
});

// First-visit editing and slow-media cancellation are distinct from happy-path playback.
await check('Visitor guidance defers while calculator or gallery inputs are being edited', async () => {
  const p = await newPage({width:390,height:844});
  await p.clock.install();
  await p.goto(base+'/real-estate');
  await p.locator('#cmp-sqft').fill('2800');
  await p.locator('#cmp-sqft').scrollIntoViewIfNeeded();
  await p.clock.fastForward(13000);
  await p.waitForTimeout(100);
  assert(await p.locator('.guidance-card').isVisible()===false, 'no automatic sales card over an active calculator input');
  await p.screenshot({path:shots+'guidance-editing-390.png'});
  assert(await p.locator('#cmp-sqft').inputValue()==='2800', 'calculation retained');
  await p.locator('#cmp-sqft').blur();
  await p.clock.fastForward(200);
  await p.waitForTimeout(100);
  assert(await p.locator('.guidance-card').isVisible(), 'eligible suggestion can appear after editing finishes');
  await p.locator('.guidance-card .guidance-close').click();
  await p.goto(base+'/architecture-design');
  await p.locator('#ag-type').selectOption('video');
  await p.locator('#ag-type').focus();
  await p.locator('#ag-type').scrollIntoViewIfNeeded();
  await p.clock.fastForward(13000);
  await p.waitForTimeout(100);
  assert(await p.locator('.guidance-card').isVisible()===false, 'dismissal and active filter remain respected');
  assert(await p.inputValue('#ag-type')==='video', 'filter retained');
  assert(p.errors.length===0,p.errors.join(','));
  await p.context().close();
});

await check('Gallery slow loads: cancelled film stays paused and the newest selection keeps its audio', async () => {
  for (const scenario of ['scroll', 'switch', 'filter']) {
    const p = await newPage({width:1440,height:1000});
    await p.route(/\/v\/[^/]+\.mp4/, async route => {
      await new Promise(resolve=>setTimeout(resolve,900));
      await route.fulfill({status:200,contentType:'video/webm',body:fixture});
    });
    await p.goto(base+'/real-estate?type=video#portfolio');
    const cards=p.locator('#rg-grid .gcard:not([hidden])');
    await cards.nth(0).locator('button.gcard__open').click();
    if(scenario==='switch')await cards.nth(1).locator('button.gcard__open').click();
    else if(scenario==='scroll')await p.evaluate(()=>scrollTo(0,0));
    else await p.selectOption('#rg-type','photo');
    await p.waitForTimeout(1500);
    const players=await p.locator('#rg-grid video').evaluateAll(vs=>vs.map(v=>({paused:v.paused,muted:v.muted,time:v.currentTime})));
    assert(players[0].paused && players[0].time===0, scenario+': cancelled first film never restarted');
    if(scenario==='switch')assert(players.length===2&&!players[1].paused&&!players[1].muted&&players[1].time>0, 'newest clicked film plays without an unwanted mute');
    assert(p.errors.length===0,p.errors.join(','));
    await p.context().close();
  }
  const p=await newPage({width:1440,height:1000});
  await p.addInitScript(()=>{
    const nativePlay=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(...args){
      if(this.matches('#rg-grid video')&&!this.dataset.policyTried){this.dataset.policyTried='1';return Promise.reject(new DOMException('Test policy refusal','NotAllowedError'));}
      return nativePlay.apply(this,args);
    };
  });
  await p.goto(base+'/real-estate?type=video#portfolio');
  await p.locator('#rg-grid .gcard:not([hidden]) button.gcard__open').first().click();
  await p.waitForFunction(()=>{const v=document.querySelector('#rg-grid video');return v&&!v.paused&&v.muted&&v.currentTime>.1;});
  assert(p.errors.length===0,p.errors.join(','));
  await p.context().close();
});

await check('Home gallery continuation keeps Architecture media choice and the lightbox keeps page position', async () => {
  for(const width of [390,1440]) {
    const p=await newPage({width,height:900});
    for(const kind of ['image','video']) {
      await p.goto(base+'/');
      await p.selectOption('#sw-kind',kind);
      await p.selectOption('#sw-cat','architecture-design');
      const type=kind==='video'?'video':'photo';
      assert(await p.locator('#sw-more').getAttribute('href')===`/architecture-design?type=${type}#portfolio`, 'View more preserves the selected media type');
      await p.locator('#sw-more').click();
      await p.waitForLoadState('load');
      assert(await p.inputValue('#ag-type')===type, 'destination filter is selected');
      assert(await p.locator('#ag-grid .gcard:not([hidden])').evaluateAll((es,expected)=>es.every(e=>e.dataset.kind===expected),kind), 'destination shows the chosen kind');
    }
    await p.goto(base+'/');
    const opener=p.locator('.sw-card:not([hidden])').first();
    await opener.click();
    const before=await p.evaluate(()=>scrollY);
    await p.mouse.move(12,450);
    await p.mouse.wheel(0,750);
    await p.waitForTimeout(150);
    assert(await p.evaluate(()=>scrollY)===before, 'wheel cannot scroll the page behind the viewer');
    await p.keyboard.press('ArrowRight');
    assert(await p.locator('dialog[open]').count()===1, 'gallery navigation still works');
    await p.keyboard.press('Escape');
    assert(await p.evaluate(()=>scrollY)===before, 'closing the viewer preserves gallery position');
    assert(await opener.evaluate(e=>e===document.activeElement), 'focus returns to opener');
    await p.mouse.wheel(0,200);
    await p.waitForTimeout(150);
    assert(await p.evaluate(()=>scrollY)>before, 'page scrolling is restored after closing');
    assert(p.errors.length===0,p.errors.join(','));
    await p.context().close();
  }
});

await check('First-visit service helper never covers the phone booking action', async () => {
  for (const [width,height] of [[390,844],[375,812],[320,700]]) {
    const p=await newPage({width,height});
    await p.goto(base+'/');
    const book=p.locator('.hero a.btn').first();
    await book.scrollIntoViewIfNeeded();
    await p.waitForTimeout(100);
    const hit=await book.evaluate(e=>{const r=e.getBoundingClientRect();const h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return h===e||e.contains(h);});
    assert(hit, width+': booking CTA is the actual hit target');
    await p.screenshot({path:shots+`booking-unobstructed-${width}.png`});
    await p.evaluate(()=>{const hero=document.querySelector('.hero');scrollTo(0,scrollY+hero.getBoundingClientRect().bottom+40);});
    await p.waitForTimeout(100);
    assert(await p.locator('.guidance-launch').isVisible(), 'manual helper returns after the CTA collision clears');
    await p.locator('.guidance-launch').click();
    assert(await p.locator('.service-dialog[open]').count()===1,'service chooser remains available');
    await p.keyboard.press('Escape');
    assert(p.errors.length===0,p.errors.join(','));
    await p.context().close();
  }
});

await check('Service chooser keeps a reachable close control after scrolling to phone and zoomed results', async () => {
  for(const [width,height]of[[320,700],[390,844],[720,450]]) {
    const p=await newPage({width,height});
    await p.goto(base+'/architecture-design');
    await p.evaluate(()=>{const hero=document.querySelector('.page-hero');scrollTo(0,scrollY+hero.getBoundingClientRect().bottom+32);});
    await p.waitForTimeout(100);
    await p.locator('.guidance-launch').click();
    await p.locator('[data-intent="commercial"]').click();
    const close=p.locator('.service-dialog > .guidance-close');
    const data=await close.evaluate(e=>{const r=e.getBoundingClientRect(),d=e.closest('dialog').getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{inside:r.top>=d.top&&r.bottom<=d.bottom,hit:hit===e||e.contains(hit),w:r.width,h:r.height,scrolled:e.parentElement.querySelector('.service-dialog__body').scrollTop>0};});
    assert(data.inside&&data.hit&&data.w>=44&&data.h>=44,'close remains a visible44px hit target');
    assert(data.scrolled,'choice result is reached inside the scrollable dialog');
    await p.screenshot({path:shots+`chooser-close-${width}.png`});
    await close.click();
    assert(await p.locator('.service-dialog[open]').count()===0,'touch/click closes without scrolling back to the top');
    assert(p.errors.length===0,p.errors.join(','));
    await p.context().close();
  }
});

await check('Home defers distant sections and restores them for scrolling and keyboard access', async () => {
  for (const width of [390, 1440]) {
    const p = await newPage({ width, height: 844 }, { reducedMotion: 'reduce' });
    try {
      await p.goto(base + '/');
      const section = p.locator('.home-pkgs');
      const heading = section.locator('h2');
      assert(await heading.evaluate((el) => !el.checkVisibility({ contentVisibilityAuto: true })), `${width}px: distant package content is not rendered at first`);
      await heading.scrollIntoViewIfNeeded();
      await p.waitForFunction(() => document.querySelector('.home-pkgs h2').checkVisibility({ contentVisibilityAuto: true }));
      assert(await heading.isVisible(), `${width}px: heading renders when approached`);
      const link = section.locator('a[href="/real-estate/pricing"]');
      await link.focus();
      assert(await link.evaluate((el) => el === document.activeElement), `${width}px: pricing link receives keyboard focus`);
      // A keyboard focus jump must also reveal content that has not been scrolled into view yet.
      await p.goto(base + '/');
      await p.locator('.home-pkgs a[href="/real-estate/pricing"]').focus();
      await p.waitForFunction(() => {
        const el = document.activeElement, r = el.getBoundingClientRect();
        return el.matches('.home-pkgs a') && el.checkVisibility({ contentVisibilityAuto: true }) && r.top < innerHeight && r.bottom > 0;
      });
      assert(p.errors.length === 0, p.errors.join(','));
    } finally { await p.context().close(); }
  }
});

// Phones keep the film available without creating a player or requesting it until the visitor chooses Play.
await check('phone heroes: still first, keyboard Play loads the approved film, Pause works and no player duplicates', async () => {
  for (const route of ['/', '/real-estate', '/agent-content']) {
    const p = await newPage({ width: 390, height: 844 });
    const films = []; p.on('request', (r) => { if (/\/v\/.*-loop\.mp4/.test(r.url())) films.push(new URL(r.url()).pathname); });
    try {
      await p.goto(base + route, { waitUntil: 'load' });
      await p.waitForTimeout(700);
      const media = p.locator('[data-ambient-template]').first();
      const approved = await media.evaluate((s) => JSON.parse(s.textContent).match(/src="([^"]+)"/)[1]);
      assert(await p.locator('.hero__video').count() === 0 && !films.includes(approved), route + ': phone creates no hero video or request before Play');
      assert(await p.locator('.hero-still img').evaluate((im) => im.complete && im.naturalWidth > 0), route + ': real still is visible');
      const button = p.locator('.hero [data-motion-toggle], .page-hero [data-motion-toggle]').first();
      assert(await button.getAttribute('aria-pressed') === 'true' && await button.textContent().then((t) => /Play video/.test(t)), route + ': accessible Play state');
      assert(await button.locator('.motion-toggle__label').evaluate((e) => e.getBoundingClientRect().width > 20), 'phone Play label is visible');
      assert(await p.locator('.hero-still img').evaluate((e) => getComputedStyle(e).animationName === 'none'), 'phone hero appears without the long entrance fade');
      await button.focus(); await p.keyboard.press('Enter');
      await p.waitForFunction(() => { const v = document.querySelector('.hero__video'); return v && !v.paused && v.currentTime > .1; });
      assert(films.includes(approved), route + ': the selected approved film loads after Play');
      assert(await p.locator('.hero__video').evaluate((v) => v.muted && v.loop && v.playsInline), 'muted inline loop preserved');
      await button.click();
      assert(await p.locator('.hero__video').evaluate((v) => v.paused), 'Pause stops the film');
      await button.click();
      await p.waitForFunction(() => !document.querySelector('.hero__video').paused);
      assert(await p.locator('.hero__video').count() === 1, 'repeated Play reuses the player');
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no phone overflow');
      assert(p.errors.length === 0, p.errors.join(','));
    } finally { await p.context().close(); }
  }
});

await check('hero motion: desktop autoplay and reduced motion stay intact; phones work without observers', async () => {
  for (const [width, reduced, noObservers] of [[1440, false, false], [1440, true, false], [390, false, true], [700, false, false]]) {
    const p = await newPage({ width, height: 900 }, { reducedMotion: reduced ? 'reduce' : 'no-preference' });
    if (noObservers) await p.addInitScript(() => { delete window.IntersectionObserver; delete window.PerformanceObserver; });
    try {
      await p.goto(base + '/');
      const button = p.locator('.hero [data-motion-toggle]');
      if (width > 700 && !reduced) await p.waitForFunction(() => !document.querySelector('.hero__video').paused);
      else {
        await p.waitForTimeout(300);
        assert(await button.getAttribute('aria-pressed') === 'true', 'motion initially off for phone/reduced motion');
        if (width <= 700) assert(await p.locator('.hero__video').count() === 0, 'no phone native player before intent');
        else assert(await p.locator('.hero__video').evaluate((v) => v.paused), 'reduced motion does not autoplay');
        await button.click();
        await p.waitForFunction(() => !document.querySelector('.hero__video').paused);
      }
      await button.click();
      assert(await p.locator('.hero__video').evaluate((v) => v.paused), 'Pause works');
      await p.reload();
      await p.waitForTimeout(300);
      assert(await button.getAttribute('aria-pressed') === 'true', 'remembered Pause remains off after reload');
      assert(p.errors.length === 0, p.errors.join(','));
    } finally { await p.context().close(); }
  }
});

// James, Sep 28 2026 page review.
await check('James Sep 28: pricing four across, Most Popular, package loops; RE image-led, no tile captions; no counts; Agent split; phone hero waits for Play', async () => {
  const p = await newPage({ width: 1280, height: 900 });
  await p.goto(base + '/real-estate/pricing');
  const cards = await p.locator('#panel-packages .pcard').evaluateAll((els) => els.map((e) => ({ id: e.dataset.record, top: Math.round(e.getBoundingClientRect().top), badge: e.querySelector('.pcard__badge')?.textContent, featured: e.classList.contains('pcard--featured'), loop: e.querySelector('.pcard__loop video source')?.getAttribute('src'), label: e.querySelector('.pcard__loop video')?.getAttribute('aria-label'), muted: e.querySelector('.pcard__loop video')?.hasAttribute('muted'), seq: e.querySelectorAll('.pcard__seq img').length })));
  assert(cards.length === 4 && new Set(cards.map((c) => c.top)).size === 1, 'four cards on one desktop row: ' + JSON.stringify(cards.map((c) => c.top)));
  const social = cards.find((c) => c.id === 'social-media');
  // James, Sep 28 2026 (chat): Most Popular moves to Luxury Media, replacing its Recommended tag.
  const lux = cards.find((c) => c.id === 'luxury-media');
  assert(lux.badge === 'Most Popular' && lux.featured && cards.filter((c) => c.featured).length === 1 && !social.badge && !/Recommended/.test(await p.locator('#panel-packages').innerText()), 'Luxury Media is Most Popular and the only featured card');
  assert(cards.find((c) => c.id === 'luxury-media').loop === '/v/re-hampton-luxury-home-loop.mp4' && cards.find((c) => c.id === 'signature').loop === '/v/re-hamptons-upbeat-loop.mp4' && social.loop === '/v/re-east-end-listing-reel-loop.mp4', 'package loops');
  assert(cards.filter((c) => c.loop).every((c) => c.muted && /example/.test(c.label)) && cards.find((c) => c.id === 'listing-starter').seq >= 3, 'loops muted and named; Listing Starter shows its stills');
  assert(await p.locator('.pcards__motion [data-motion-toggle]').count() === 1, 'pause control for the examples');
  // Prices still come from the pricing data and the square-footage tiers (spot check at 2,800 sq ft).
  await p.fill('#sqft', '2800'); await p.waitForTimeout(400);
  const prices = (await p.locator('#panel-packages .pcard__amount').allTextContents()).sort();
  assert(JSON.stringify(prices) === JSON.stringify(['$1,220', '$2,140', '$3,155', '$795']), 'dynamic prices unchanged: ' + prices);
  await p.goto(base + '/real-estate');
  assert(await p.locator('.re-coverage__film video[aria-label]').count() === 1 && await p.locator('.features--media .feature .feature__img').count() === 6, 'film beside the coverage heading and an image per service block');
  assert(await p.locator('#rg-grid .gcard__meta, #rg-grid .gcard__title').count() === 0, 'no captions beneath Real Estate tiles');
  const named = await p.locator('#rg-grid .gcard').evaluateAll((els) => els.filter((e) => e.querySelector('[aria-label]')?.getAttribute('aria-label') || e.querySelector('img')?.getAttribute('alt')).length);
  assert(named === await p.locator('#rg-grid .gcard').count(), 'every tile keeps an accessible name (button label or image alt)');
  for (const path of ['/', '/real-estate', '/architecture-design', '/commercial', '/creator-studios', '/agent-content']) {
    await p.goto(base + path);
    const visibleText = await p.locator('main').innerText();
    assert(!/\b\d+ (pieces|piece|results|films|photos)\b|\(\d+\)|(Load|View) more \(\d+\)/.test(visibleText), `${path} shows a numeric count`);
  }
  await p.goto(base + '/agent-content');
  assert(await p.locator('.page-hero video source[src="/v/agent-on-camera-hero-loop.mp4"]').count() === 1, 'Agent hero film');
  assert(!/the project/i.test(await p.locator('main').innerText()), 'no "the project" link');
  const split = await p.evaluate(() => { const e = document.querySelector('.ac-split__examples').getBoundingClientRect(), q = document.querySelector('.ac-split__qa').getBoundingClientRect(); return [e.left < q.left, Math.abs(e.top - q.top) < 80, [...document.querySelectorAll('main > section')].findIndex((x) => x.classList.contains('ac-split'))]; });
  // James, Sep 29 2026: the "why it matters" sell sections come straight after the hero, then examples and Fair questions.
  const order = await p.evaluate(() => [...document.querySelectorAll('main > section')].map((x) => x.className));
  assert(split[0] && split[1] && /ac-why/.test(order[1]) && /ac-day/.test(order[2]) && split[2] === 4, 'sell sections after the hero, then examples left and Fair questions right: ' + split + ' ' + order.slice(0, 5).join(' | '));
  assert(await p.locator('.ac-example .vplayer').count() >= 2 && await p.locator('.ac-why .vplayer').count() === 1 && await p.locator('.ac-split a[href$=".txt"], .ac-split .card__meta').count() === 0, 'inline examples without captions or transcript links beneath');
  assert(/recognize and trust/.test(await p.textContent('main')), 'monthly plans lead-in');
  await p.context().close();
  // Phones paint the optimized still; only an explicit Play starts the film.
  const ph = await newPage({ width: 390, height: 844 });
  await ph.goto(base + '/', { waitUntil: 'load' });
  assert(await ph.locator('.hero__video').count() === 0, 'no native phone hero before Play');
  assert(await ph.locator('.hero-still img').evaluate((im) => im.currentSrc.endsWith('/images/hero/waterfront-residence-cinematic-film-phone.webp')), 'phone hero uses its optimized still');
  await ph.locator('.hero [data-motion-toggle]').click();
  await ph.waitForFunction(() => !document.querySelector('.hero__video').paused);
  await ph.context().close();
});

// Session 28: fonts are self-hosted. The faces load from /assets/fonts, nothing goes to Google Fonts, and the
// metric-matched fallback keeps the Home hero text block where it is when the web font swaps in.
await check('fonts: self-hosted faces load, no third-party font requests, fallback keeps Home hero lines', async () => {
  for (const vp of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
    const p = await newPage(vp);
    const ext = [];
    p.on('request', (r) => { if (/fonts\.(googleapis|gstatic)\.com/.test(r.url())) ext.push(r.url()); });
    const fontResp = [];
    p.on('response', (r) => { if (r.url().includes('/assets/fonts/')) fontResp.push(r.status()); });
    await p.goto(base + '/');
    await p.evaluate(() => document.fonts.ready);
    const st = await p.evaluate(() => ({
      serif: document.fonts.check('400 40px "Instrument Serif"'),
      sans: document.fonts.check('400 16px "DM Sans"'),
      mono: document.fonts.check('400 12px "Space Mono"'),
      loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')),
    }));
    assert(ext.length === 0, `third-party font requests: ${ext.join(', ')}`);
    assert(fontResp.length >= 2 && fontResp.every((s) => s === 200), `font responses ${fontResp}`);
    assert(st.loaded.includes('Instrument Serif') && st.loaded.includes('DM Sans'), `loaded faces: ${st.loaded}`);
    // Same hero with only the fallback faces: the line count of the headline and the text block height stay close.
    const measure = async (stack) => p.evaluate((stack) => {
      document.documentElement.style.setProperty('--serif', stack[0]);
      document.documentElement.style.setProperty('--sans', stack[1]);
      const h1 = document.querySelector('.hero h1'); const inner = document.querySelector('.hero__inner');
      const lh = parseFloat(getComputedStyle(h1).lineHeight);
      return { lines: Math.round(h1.getBoundingClientRect().height / lh), block: inner.getBoundingClientRect().height, top: inner.getBoundingClientRect().top };
    }, stack);
    const web = await measure(['"Instrument Serif"', '"DM Sans"']);
    const fb = await measure(['"Instrument Serif Fallback", serif', '"DM Sans Fallback", sans-serif']);
    assert(web.lines === fb.lines, `${vp.width}px headline lines web ${web.lines} vs fallback ${fb.lines}`);
    assert(Math.abs(web.top - fb.top) <= 24, `${vp.width}px hero block moves ${Math.round(web.top - fb.top)}px on swap`);
    await p.context().close();
  }
});

// James, Sep 27 2026: no street addresses anywhere on the site, only client names.
await check('no street addresses in any page, caption, alt text, URL or media file name', async () => {
  const { readdir } = await import('node:fs/promises');
  const dist = new URL('../dist/', import.meta.url).pathname;
  const walk = async (d) => (await Promise.all((await readdir(d, { withFileTypes: true })).map((e) => (e.isDirectory() ? walk(d + e.name + '/') : [d + e.name])))).flat();
  const files = await walk(dist);
  const addr = /\b\d{1,5}[- ][A-Z][a-z]+(?: [A-Z][a-z]+)* (?:Lane|Ln|Road|Rd|Street|St|Place|Pl|Avenue|Ave|Drive|Dr|Court|Ct|Way|Path|Highway|Hwy|Boulevard|Blvd)\b|Hedges Lane|Two Holes|Hawthorne|Exchange Place|Penniman|Dune Road|Woodland|Dartmouth|Vee Jay/;
  const hits = [];
  for (const f of files) {
    const rel = f.slice(dist.length);
    if (/hedges|woodland|two-holes|hawthorne|exchange|penniman|dune-|dartmouth/i.test(rel.replace(/hedgestone/g, ''))) hits.push('file ' + rel);
    // Oct 17: list every distinct address per file (not only the first), so one title cannot hide the others.
    if (/\.(html|xml|json|txt|vtt)$/.test(f)) for (const m of new Set([...(await readFile(f, 'utf8')).matchAll(new RegExp(addr.source, 'g'))].map((x) => x[0]))) hits.push(`${rel}: ${m}`);
  }
  const distinct = [...new Set(hits.map((h) => h.replace(/^.*: /, '')))];
  assert(hits.length === 0, `${distinct.length} distinct: ${distinct.join(', ')} | ${hits.slice(0, 8).join(' | ')}`);
});

// Codex, Sep 29 2026 (Session 39): Home mobile LCP, legacy /work query, Real Estate order, one package note.
await check('LCP: small header logo, hero poster preloaded at high priority; RE portfolio before packages, no three steps; one package note', async () => {
  for (const path of ['/', '/real-estate', '/architecture-design']) {
    const h = await (await fetch(base + path)).text();
    // Session 53: phones preload the 640x720 centre crop, everything else the full frame; never both.
    const m = h.match(/<picture class="hero-still"><source media="([^"]+)" srcset="([^"]+)"[^>]*><img src="([^"]+)"[^>]*fetchpriority="high"/);
    assert(m && h.includes(`<link rel="preload" as="image" href="${m[2]}" media="${m[1]}" fetchpriority="high">`) && h.includes(`<link rel="preload" as="image" href="${m[3]}" media="not all and ${m[1]}" fetchpriority="high">`), `${path} hero still preloads`);
    assert(!/src="\/images\/photografik-2027\/brand\/photografik-logo\.webp"/.test(h) && !/rel="icon" href="[^"]*photografik-logo\.webp"/.test(h), `${path} still loads the 366 KB logo`);
  }
  const p = await newPage({ width: 390, height: 844 });
  const logos = []; p.on('request', (r) => { if (/photografik-logo/.test(r.url())) logos.push(r.url().split('/').pop()); });
  await p.goto(base + '/', { waitUntil: 'load' });
  assert(logos.length && logos.every((l) => /logo-(96|192)\.webp/.test(l)), `logo requests ${logos}`);
  // Session 53: a portrait phone fetches only the hero's phone still before load; a desktop only the full frame.
  for (const [vp, want, not] of [[{ width: 390, height: 844 }, '/images/hero/waterfront-residence-cinematic-film-phone.webp', '/images/hero/waterfront-residence-cinematic-film-poster.webp'], [{ width: 1280, height: 900 }, '/images/hero/waterfront-residence-cinematic-film-poster.webp', '/images/hero/waterfront-residence-cinematic-film-phone.webp']]) {
    const q = await newPage(vp); const got = []; let loaded = false;
    // Count requests until the load event itself (not until goto returns, which can let post-load requests in).
    q.on('request', (r) => { if (!loaded) got.push(new URL(r.url()).pathname); });
    q.on('load', () => { loaded = true; });
    await q.goto(base + '/', { waitUntil: 'load' }); loaded = true;
    assert(got.includes(want) && !got.includes(not), `${vp.width}px hero still requests before load: ${got.filter((u) => /hero|beachfront/.test(u))}`);
    await q.context().close();
  }
  await p.goto(base + '/real-estate');
  const order = await p.evaluate(() => [...document.querySelectorAll('main > section')].map((s) => s.id || s.querySelector('h2')?.textContent.trim().slice(0, 30)));
  const iPort = order.indexOf('portfolio'), iPkg = order.indexOf('compare');
  assert(iPort > 0 && iPkg > iPort, `RE order ${order}`);
  const main = await p.locator('main').innerText();
  assert(!/Three steps from first call/.test(main), 'three steps removed');
  assert(/tell us about a larger project so we can scope it properly/.test(main), 'planning line kept in Good to know');
  await p.goto(base + '/real-estate/pricing');
  assert((await p.locator('#panel-packages .pcard__hint').count()) === 0, 'no per-card package hints');
  const note = p.locator('[data-hint-for="packages"]');
  assert((await note.count()) === 1 && /Enter square footage/.test(await note.innerText()), 'shared note default');
  await p.fill('#sqft', '2800'); await p.waitForTimeout(400);
  assert(/size tiers and confirmed at checkout/.test(await note.innerText()), 'shared note after size');
  const prices = await p.locator('#panel-packages .pcard__amount').evaluateAll((es) => es.map((e) => e.textContent.trim()).sort());
  assert(JSON.stringify(prices) === JSON.stringify(['$1,220', '$2,140', '$3,155', '$795']), `prices ${prices}`);
  await p.fill('#sqft', '40000'); await p.waitForTimeout(400);
  assert(/scope larger homes individually/.test(await note.innerText()), 'shared note custom');
  await p.context().close();
});

// James's copy-only pass, Sep 29 2026: no template marketing phrases; intent-specific CTAs; no response-time promise.
await check('copy pass: no generic marketing phrases, intent CTAs, contact makes no timing promise', async () => {
  const banned = /boost your|affordable and effective|elevate your|stand out|inspiring videos|stunning|captivating|scroll-stopping|next level|game-changing|one-stop|Ready when you are|Learn more|Send inquiry|Discuss a Partnership|one business day|>\s*Start a Project\s*(→\s*)?</i;
  const hits = [];
  for (const path of ['/', '/real-estate', '/real-estate/pricing', '/agent-content', '/architecture-design', '/commercial', '/agency-partnerships', '/creator-studios', '/about', '/contact', '/field-notes']) {
    const h = await (await fetch(base + path)).text(); const m = h.replace(/<script[\s\S]*?<\/script>/g, '').match(banned); if (m) hits.push(`${path}: ${m[0]}`);
  }
  assert(hits.length === 0, hits.join(' | '));
  const home = await (await fetch(base + '/')).text();
  for (const t of ['Different briefs.', 'Explore Real Estate', 'Explore Creator Studios', 'Price a Listing', 'Send a Project Brief', 'Choose a package, then adjust the coverage']) assert(home.includes(t), 'Home: ' + t);
  const ag = await (await fetch(base + '/agency-partnerships')).text();
  assert(/Your creative direction/.test(ag) && /LI Creator Studios/.test(ag) && (ag.match(/Talk through a client project/g) || []).length >= 2 && /Client-facing[\s\S]*Behind the scenes[\s\S]*Collaborative[\s\S]*White-label/.test(ag), 'Agency studio positioning, CTAs and four models');
  assert((ag.match(/class="block-fig partner-hero__/g) || []).length === 3 && (ag.match(/data-page-media="agency-partnerships.model/g) || []).length === 4, 'studio photos in hero and all four working models');
  assert(/partner-hero__main[\s\S]*?loading="eager"[^>]*fetchpriority="high"/.test(ag), 'main studio photo loads with high priority');
  const ct = await (await fetch(base + '/contact')).text();
  assert(/Send Project Brief/.test(ct) && /What do you need, and where will it be used\?/.test(ct) && /has not been sent yet/.test(ct), 'Contact submit, intake question, unsent state');
  const js = await (await fetch(base + '/assets/contact.js')).text(); assert(/'Send Project Brief'/.test(js) && !/Send inquiry/.test(js), 'contact.js resets to Send Project Brief');
  assert(/<title>Send a Project Brief \| Photografik Studios<\/title>/.test(ct) && /aria-label="Book a shoot or send a project brief"/.test(home) && !/start a project/i.test(home + ct), 'Contact title and Home booking label match Send a Project Brief');
  const ac = await (await fetch(base + '/agent-content')).text();
  assert(/A lighter monthly cadence for agents/.test(ac) && /A larger monthly production session/.test(ac), 'Agent plan taglines');
});

// James, Oct 19 2026: two rows, five columns on wide desktops, four on smaller desktops, two on phones.
await check('home Selected Work: two rows, responsive columns, touch and keyboard reach every card', async () => {
  for (const [w, h, cols, rows, maxGrid] of [[1440, 1000, 5, 2, 430], [1280, 900, 5, 2, 390], [1024, 900, 4, 2, 380], [768, 1024, 4, 2, 300], [430, 932, 2, 2, 320], [390, 844, 2, 2, 290], [375, 812, 2, 2, 280], [320, 640, 2, 2, 240]]) {
    const p = await newPage({ width: w, height: h }, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await p.goto(base + '/');
    const g = await p.evaluate(() => { const cards = [...document.querySelectorAll('#sw-grid .sw-card')].filter((c) => !c.hidden); const r = cards.map((c) => c.getBoundingClientRect()); return { n: cards.length, cols: new Set(r.map((x) => Math.round(x.left))).size, rows: new Set(r.map((x) => Math.round(x.top))).size, grid: document.getElementById('sw-grid').getBoundingClientRect().height, minSide: Math.min(...r.map((x) => Math.min(x.width, x.height))), over: document.documentElement.scrollWidth > innerWidth + 1 }; });
    assert(g.cols === cols && g.rows === rows && g.n === cols * rows, `${w}: ${g.cols} cols ${g.rows} rows ${g.n} cards`);
    assert(g.grid <= maxGrid && g.minSide >= 44 && !g.over, `${w}: grid ${Math.round(g.grid)}px, smallest side ${Math.round(g.minSide)}px`);
    if (w < 700) {
      const last = p.locator('#sw-grid .sw-card:not([hidden])').last(); await last.scrollIntoViewIfNeeded(); await last.tap();
      await p.locator('#lightbox[open]').waitFor({ timeout: 5000 });
      await p.keyboard.press('Escape');
    } else {
      await p.locator('#sw-grid .sw-card:not([hidden])').last().focus();
      assert(await p.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'), 'visible focus on the last card');
    }
    assert(await p.locator('#sw-more').isVisible() && await p.locator('#sw-kind').isVisible() && await p.locator('#sw-cat').isVisible(), 'filters and View more stay');
    await p.context().close();
  }
});

// James, Sep 30 2026 (Wednesday pass, items 18–23 + legal hierarchy): /terms and /licensing structure; text only from the supplied document.
await check('legal pages: Photografik policies first, Creator supplement last, effective date, cross-links, footer acceptance, phone layout', async () => {
  const legal = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../content/legal.json', import.meta.url), 'utf8'));
  for (const [path, title, other] of [['/licensing', 'Licensing & Usage Rights Policy', '/terms'], ['/terms', 'Terms & Conditions', '/licensing']]) {
    for (const vp of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
      const p = await newPage(vp);
      const r = await p.goto(base + path);
      assert(r.status() === 200, path + ' loads');
      assert((await p.textContent('h1')).trim() === title, path + ' h1');
      assert((await p.locator('.legal__date').innerText()).includes('Effective Date: September 30, 2026'), path + ' effective date');
      assert(await p.locator(`.legal__cross a[href="${other}"]`).count() === 1, path + ' cross-link');
      const groups = await p.locator('.legal__toc-h').allTextContents();
      assert(JSON.stringify(groups) === JSON.stringify(['Photografik Studios / General Policies', 'Creator Studios / Podcast & Studio Policies']), path + ' toc order ' + groups);
      const bodyOrder = await p.evaluate(() => { const b = document.querySelector('.legal__body'); const sup = b.querySelector('.legal__supplement'); return !sup.nextElementSibling; });
      assert(bodyOrder, path + ' Creator supplement is last');
      const nums = await p.locator('.legal__n').allTextContents();
      assert(nums.every((n, i) => n === `${i + 1}.`), path + ' continuous numbering ' + nums.join(''));
      if (!legal.ready) {
        assert(await p.locator('.legal__body p:not(.legal__pending):not(.eyebrow)').count() === 0, path + ' no legal text before the source document');
        assert(await p.locator('meta[name=robots][content*=noindex]').count() === 1, path + ' review noindex');
      } else if (vp.width === 1280) {
        // Every paragraph, list item, table cell and heading of the supplied document appears on the page, word for word.
        const page = Object.values(legal.pages).find((x) => x.route === path);
        const plain = (t) => t.replace(/\*\*/g, '').replace(/\\(.)/g, '$1');
        const want = [...(page.intro || []).map((b) => plain(b.text))];
        for (const g of page.groups) for (const s of g.sections) { want.push(s.title); for (const b of s.blocks) { if (b.text) want.push(plain(b.text)); if (b.items) want.push(...b.items.map(plain)); if (b.head) want.push(...b.head, ...b.rows.flat()); } }
        const text = (await p.locator('.legal__body').textContent()).replace(/\s+/g, ' ');
        const missing = want.filter((w) => !text.includes(w.replace(/\s+/g, ' ')));
        assert(missing.length === 0 && await p.locator('.legal__pending').count() === 0, path + ' verbatim text missing: ' + missing.slice(0, 2).join(' | '));
      }
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path + ' no overflow at ' + vp.width);
      await p.context().close();
    }
  }
  const p = await newPage();
  for (const path of ['/', '/creator-studios', '/field-notes', '/contact']) {
    await p.goto(base + path);
    const f = p.locator('.site-footer__legal');
    assert((await f.textContent()).startsWith('By booking services, approving an estimate, paying an invoice or deposit, or accessing delivered media, you agree to Photografik Studios'), path + ' acceptance text');
    // Session 46 axe finding: links inside the acceptance sentence must not rely on colour alone (WCAG 1.4.1).
    assert(await f.locator('a').evaluateAll((es) => es.every((e) => getComputedStyle(e).textDecorationLine.includes('underline'))), path + ' footer legal links underlined');
    assert(await f.locator('a[href="/terms"]').textContent() === 'Terms & Conditions' && await f.locator('a[href="/licensing"]').textContent() === 'Licensing & Usage Rights Policy', path + ' footer links');
  }
  await p.context().close();
});

await check('Dashboard content model: all 13 original project URLs load with their hero, title and photos; page text renders from content/pages.json', async () => {
  const work = await loadWorkRecords();
  assert(work.projects.filter((pr) => pr.path).length === 13, '13 original projects');
  for (const pr of work.projects) {
    // Projects added in the dashboard have no fixed path; they live at /<service>/<url name>.
    const route = pr.path || `/${pr.category}/${pr.slug}`;
    const r = await fetch(base + route);
    const html = await r.text();
    assert(r.status === 200 && html.includes(`<h1 class="display">${pr.title.replace(/&/g, '&amp;').replace(/'/g, '&#39;')}</h1>`), `${route} loads with its title`);
    if (pr.path || pr.published !== false) assert(!/Draft, not published/.test(html), `${route} has no draft note`);
  }
  const pt = JSON.parse(await readFile(new URL('../content/pages.json', import.meta.url), 'utf8')).pages;
  for (const [route, t] of Object.entries(pt)) {
    const html = await (await fetch(base + route)).text();
    assert(html.includes(t.titleEm) && html.includes(t.lede.slice(0, 60)), `${route} hero text`);
  }
});

await check('Site dashboard: /admin is noindex, pinned and Git-backed; page-first sections; drafts are off by default', async () => {
  const html = await (await fetch(base + '/admin')).text();
  assert(/noindex/.test(html) && /unpkg\.com\/decap-cms@\d+\.\d+\.\d+\/dist\/decap-cms\.js" integrity="sha384-[A-Za-z0-9+/=]+"/.test(html), 'pinned Decap with SRI');
  const cfg = await (await fetch(base + '/admin/config.js')).text();
  const conf = JSON.parse(cfg.match(/PHOTOGRAFIK_CMS_CONFIG = (\{.*\});/)[1]);
  const col = (n) => conf.collections.find((c) => c.name === n);
  assert(conf.backend.name === 'github' && conf.backend.auth_endpoint === 'api/cms-auth' && col('field-notes').folder === 'content/field-notes', 'git backend');
  assert(conf.collections.map((c) => c.name).join() === 'pages,projects,photos,films,field-notes', 'sections');
  for (const n of ['field-notes', 'projects', 'photos']) assert(col(n).fields.find((x) => x.name === 'published').default === false, `${n}: drafts by default`);
  const robots = await (await fetch(base + '/robots.txt')).text();
  assert(/Disallow: \//.test(robots), 'robots');
});

// Codex, Session 56 review: the dashboard reads what the build did; the Test project is marked review-only.
await check('Dashboard status: /admin/status.json lists held projects and review-only tests; Test page says review-only', async () => {
  const r = await fetch(base + '/admin/status.json');
  const st = await r.json();
  assert(r.status === 200 && Array.isArray(st.held) && st.mode === 'review', 'status file');
  assert(st.held.length === 0, 'nothing held: ' + JSON.stringify(st.held));
  assert(st.reviewOnly.length === 1 && /^[0-9a-f]{16}$/.test(st.reviewOnly[0].id) && !/"title"|"slug"|Test/.test(JSON.stringify(st)), 'Test is review-only, by opaque id only');
  // Codex, Session 57 source review: the review-only Test never shows as ordinary work in Home or service galleries.
  for (const path of ['/', '/architecture-design', '/real-estate', '/commercial', '/agent-content', '/creator-studios']) {
    const h = await (await fetch(base + path)).text();
    assert(!/test-cec9ddbd88|test-fc560c9d51|\/architecture-design\/test"|"project":"test"|data-project="test"/.test(h), 'Test absent from ' + path);
  }
  const gp = await newPage({ width: 1280, height: 900 });
  await gp.goto(base + '/architecture-design');
  const projIds = await gp.locator('[data-project]').evaluateAll((es) => [...new Set(es.map((e) => e.dataset.project))]);
  assert(!projIds.includes('test') && projIds.length > 0, 'Architecture gallery cards: ' + projIds.join(','));
  await gp.goto(base + '/');
  assert(await gp.locator('img[src*="test-cec9"], img[src*="test-fc56"], a[href="/architecture-design/test"]').count() === 0, 'Home shows no Test card');
  await gp.context().close();
  const html = await (await fetch(base + '/architecture-design/test')).text();
  assert(/Review-only test project\./.test(html) && !/Not published yet/.test(html), 'Test page note');
  assert(!/PS_\d{5}/i.test(html), 'no camera file names on the Test page');
  const sm = await (await fetch(base + '/sitemap.xml')).text();
  assert(!sm.includes('/architecture-design/test<'), 'review-only project not in the sitemap');
  const cms = await (await fetch(base + '/admin/cms.js')).text();
  assert(/registerWidget\('pgk-publish'/.test(cms) && /status\.json/.test(cms) && /isValid/.test(cms), 'dashboard reads the status and checks before saving');
  // James, Oct 2: every photo needs a preview in the back end. Each Photos record has a thumbnail the site serves.
  const cfg = await (await fetch(base + '/admin/config.js')).text();
  const th = JSON.parse(cfg.match(/PHOTOGRAFIK_THUMBS = (\{.*?\});\n/)[1]);
  const work = await loadWorkRecords();
  const photoIds = work.media.filter((m) => !m.fromProject && m.type === 'image').map((m) => m.id);
  assert(photoIds.length > 100 && photoIds.every((id) => th.photos[id]), 'a thumbnail for every Photos record');
  assert(work.projects.every((pr) => th.projects[pr.slug]), 'a thumbnail for every project');
  const urls = [...new Set([...Object.values(th.photos), ...Object.values(th.projects), ...Object.values(th.films), ...th.pick.map((x) => x.thumb)])];
  const bad = [];
  for (const u of urls) { const res = await fetch(base + u); if (res.status !== 200 || !/^image\//.test(res.headers.get('content-type') || '')) bad.push(`${res.status} ${u}`); }
  assert(bad.length === 0, 'thumbnails served: ' + bad.slice(0, 5).join(', '));
  assert(!th.pick.some((x) => /\/test-/.test(x.src)), 'review-only Test photos are not offered in the picker');
  assert(/addEventListener\('hashchange'/.test(cms) && /location\.reload\(\)/.test(cms), 'a jump between two open entries reloads instead of saving into the wrong file');
});

// Targeted October 17 polish: visitor behavior, not implementation-only checks.
await check('polish: starting size stays beside every price through entry and clear', async () => {
  const p = await newPage();
  await p.goto(base + '/real-estate/pricing');
  for (const e of await p.locator('[data-price-for]').all()) assert(/up to [\d,]+ sq ft/.test(await e.textContent()), 'starting tier qualification');
  await p.fill('#sqft', '2800');
  assert((await p.locator('[data-price-for="luxury-media"]').textContent()).includes('$2,140'), 'approved amount');
  assert(await p.locator('[data-price-for="luxury-media"] .price-size').count() === 0, 'no stale starting tier beside selected price');
  await p.click('.sizer__clear');
  assert(/up to 2,500 sq ft/.test(await p.locator('[data-price-for="luxury-media"]').textContent()), 'clear restores qualification');
  await p.goto(base + '/real-estate');
  assert(await p.locator('.ladder--4').count() === 0 && await p.locator('[data-compare]').count() === 1, 'one useful comparison, no repeated package explanation');
  await p.context().close();
});
await check('polish: Architecture thumbnails reserve dimensions and fall back without losing actions; video retry works', async () => {
  const p = await newPage({width:390,height:844});
  await p.route('**/images/posters-sm/arch-yankee-barn-film.webp', r=>r.fulfill({status:404,body:''}));
  await p.goto(base + '/architecture-design#portfolio');
  const thumbs = p.locator('#ag-grid img');
  assert(await thumbs.evaluateAll(es=>es.every(e=>+e.getAttribute('width')>0 && +e.getAttribute('height')>0 && e.loading==='lazy')), 'dimensions and native lazy loading');
  const card = p.locator('#ag-grid [data-media="arch-yankee-barn-film"]');
  await card.scrollIntoViewIfNeeded();
  await p.waitForFunction(()=>document.querySelector('#ag-grid [data-media="arch-yankee-barn-film"] img')?.dataset.fallbackTried==='1');
  assert((await card.locator('img').getAttribute('src')).endsWith('/v/arch-yankee-barn-film.webp'), 'full poster fallback');
  await p.route('**/v/arch-yankee-barn-film.mp4', r=>r.fulfill({status:503,body:''}));
  await card.locator('button').click();
  await card.locator('.video-recovery button').waitFor();
  await p.unroute('**/v/arch-yankee-barn-film.mp4');
  await card.locator('.video-recovery button').click();
  await p.waitForFunction(()=>document.querySelector('#ag-grid [data-media="arch-yankee-barn-film"] video')?.readyState>=2);
  assert(await card.locator('.video-recovery').count()===0, 'retry recovered');
  await p.context().close();
});

await check('service shortcuts: quiet accessible links reach work, comparison and process without overflow', async()=>{
 for(const width of [1440,390,320])for(const route of ['/real-estate','/architecture-design']){const p=await newPage({width,height:900},{reducedMotion:'reduce'});await p.goto(base+route);const links=p.locator('.page-jumps a');assert(await links.count()===3,'three useful shortcuts');for(let i=0;i<3;i++){const a=links.nth(i),href=await a.getAttribute('href'),b=await a.boundingBox();assert(b.height>=44,'comfortable touch target');await a.click();assert(new URL(p.url()).hash===href,'correct section');const top=await p.locator(href).evaluate(e=>e.getBoundingClientRect().top);assert(top>=60&&top<320,'section clear of navigation: '+top);}assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no overflow');await p.context().close();}
});

// Screenshots for the handoff
for (const [name, path, vp] of [['desktop-pricing', '/real-estate/pricing?sqft=3200', { width: 1440, height: 1100 }], ['mobile-pricing', '/real-estate/pricing?sqft=5501', { width: 390, height: 1400 }], ['desktop-work', '/real-estate#portfolio', { width: 1440, height: 1100 }], ['mobile-work', '/commercial#portfolio', { width: 390, height: 1400 }]]) {
  const p = await newPage(vp);
  await p.goto(base + path);
  await p.screenshot({ path: shots + name + '.png' });
  await p.context().close();
}

await browser.close();
server.close();
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.err}`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
