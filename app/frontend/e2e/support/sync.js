// Fixtures and helpers for the sync specs (e2e/sync.spec.js).
//
// One spec runs on every platform project in playwright.config.js (sync-*):
// - PCs: Chrome, Firefox and Safari's engine (WebKit) on a desktop screen;
// - phones and tablets: Android Chrome (Pixel 7 profile), iPhone 15 and iPad (WebKit with their screens and touch);
// - a real Android emulator (sync-android-emulator): Chrome on an emulator or device that `adb devices` lists,
//   driven through Playwright's Android API, reaching the server through `adb reverse`.
// Not iOS itself: WebKit on Linux has no Home Screen mode and is not Safari on an iPhone. A real device, or
// the iOS Simulator on a Mac, is still the check for iOS.
//
// Every page reaches the server through the sync link (support/sync-link.js), so a spec can slow it or take
// it down. Pictures are on the symbol CDN host the app fetches directly; the specs answer that host, and the
// server's picture proxy for it, themselves (routePictures), so nothing leaves this machine.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const base = require('@playwright/test');
const { startSyncLink } = require('./sync-link');
const { assertLocalStack } = require('./local-session');

const { expect } = base;
const LINK_PORT = parseInt(process.env.E2E_SYNC_LINK_PORT || '5078', 10);
const PICTURE_HOST = 'https://d18vdu4p71yql0.cloudfront.net/e2e-sync/';
const PICTURE_FILE = path.join(__dirname, '../../../../public/images/Bubble-come-here.png');
// Measurement runs (e2e/sync-measure.spec.js): a picture the size of production's average (33 MB over 2,085 pictures in
// Quick Core 60, about 16 KB; section 1 of the sync proposal), and a short sound.
const MEASURE_PICTURE_FILE = path.join(__dirname, '../../../../public/images/eval-lib-help-b.png');
const MEASURE_SOUND_FILE = path.join(__dirname, '../../../../public/sounds/beep.mp3');
const EMULATOR_PROJECT = 'sync-android-emulator';
// The sync suite's and the measurement run's emulator projects (playwright.config.js) both drive the real emulator.
const isEmulatorProject = (name) => name === EMULATOR_PROJECT || name === 'measure-android-emulator';

// A sampled request's headers without credentials: the picture proxy is asked through the app's own request, which
// carries its sign-in token (utils/extras.js), and a samples file is written to disk.
function sampleHeaders(headers) {
  const kept = {};
  Object.keys(headers || {}).forEach((name) => {
    if (!/authorization|cookie|token|session|secret|key/i.test(name)) { kept[name] = headers[name]; }
  });
  return kept;
}

function serverURL() {
  return process.env.E2E_BASE_URL || 'http://localhost:5077';
}

function adb() {
  return process.env.E2E_ADB || 'adb';
}

// Answer the picture host from a local file. A picture honours the link: refused while it is down, delayed by
// its latency. counter.served counts pictures answered.
//
// The server's picture proxy is answered the same way for the picture host. When a direct download fails, the app
// asks the proxy instead (services/persistence.js store_url_now); the real proxy would fetch the real picture, but the
// local server would fetch this host for real, where the test pictures do not exist, and turn the 403 into a refusal
// the app reports at once. That happened on Android Chrome, which saves one picture at a time, so a picture whose
// direct download failed while the link was down reached the proxy after the link came back.
//
// In a measurement run (`measure`), each answer is the size of a real one and its bytes go over the link's shared
// bandwidth (sync-link.js transfer), so the link's rate and byte counts cover pictures and sounds as well as the API;
// a `.mp3` is answered with a sound.
async function routePictures(context, link, counter, measure) {
  const body = (url) => {
    if (!measure) { return { file: PICTURE_FILE, type: 'image/png' }; }
    return /\.mp3(\?|$)/.test(url) ? { file: MEASURE_SOUND_FILE, type: 'audio/mpeg' } : { file: MEASURE_PICTURE_FILE, type: 'image/png' };
  };
  const answer = async (route, file, fulfill) => {
    if (link.isDown()) { await route.abort('internetdisconnected'); return; }
    if (link.delay()) { await new Promise((r) => setTimeout(r, link.delay() * 2)); }
    if (measure && !(await link.transfer(fs.statSync(file).size))) { await route.abort('internetdisconnected'); return; }
    if (link.isDown()) { await route.abort('internetdisconnected'); return; }
    counter.served += 1;
    if (measure) {
      // Per address and method, so a measurement can say how many pictures were fetched more than once.
      const key = `${route.request().method()} ${route.request().url()}`;
      counter.byUrl = counter.byUrl || {};
      counter.byUrl[key] = (counter.byUrl[key] || 0) + 1;
      // E2E_MEASURE_SAMPLES: what sends a picture request that is not the app's direct download (off-screen pictures).
      const req = route.request();
      if (process.env.E2E_MEASURE_SAMPLES && !/[?&]cr=1/.test(req.url()) && !/-home-\d+\./.test(req.url()) && (counter.samples = counter.samples || []).length < 3) {
        let from = 'unknown';
        try { from = req.serviceWorker() ? 'service worker' : `frame ${req.frame().url()}`; } catch (e) { from = `no frame: ${e.message.split('\n')[0]}`; }
        counter.samples.push({ url: req.url().split('/').pop(), type: req.resourceType(), from, headers: sampleHeaders(req.headers()) });
      }
    }
    await fulfill();
  };
  await context.route(PICTURE_HOST + '**', (route) => {
    const b = body(route.request().url());
    return answer(route, b.file, () => route.fulfill({ path: b.file, contentType: b.type, headers: { 'access-control-allow-origin': '*' } }));
  });
  const proxied = (url) => url.pathname === '/api/v1/search/proxy' && (url.searchParams.get('url') || '').startsWith(PICTURE_HOST);
  await context.route(proxied, (route) => {
    const b = body(new URL(route.request().url()).searchParams.get('url'));
    return answer(route, b.file, () => route.fulfill({
      json: { content_type: b.type, data: `data:${b.type};base64,` + fs.readFileSync(b.file).toString('base64') },
    }));
  });
}

// What a fresh device holds: nothing. Used on the emulator, whose browser keeps its data between tests.
async function clearSite(page) {
  await page.evaluate(async () => {
    try { localStorage.clear(); sessionStorage.clear(); } catch (e) { /* none */ }
    if (navigator.serviceWorker) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if (window.caches) { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); }
    if (indexedDB.databases) {
      const dbs = await indexedDB.databases();
      await Promise.all(dbs.map((db) => new Promise((resolve) => {
        const req = indexedDB.deleteDatabase(db.name);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      })));
    }
  });
}

const test = base.test.extend({
  // A new link for each test, on the port every platform uses.
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument, even for a fixture with no dependencies
  syncLink: async ({}, use) => {
    assertLocalStack();
    const link = await startSyncLink({ target: serverURL(), port: LINK_PORT });
    await use(link);
    await link.close();
  },

  // eslint-disable-next-line no-empty-pattern -- as syncLink above
  pictures: async ({}, use) => { await use({ served: 0 }); },

  // A measurement run sets this (test.use({ measureLink: true })): pictures and sounds use the link's bandwidth.
  measureLink: [false, { option: true }],

  // The page a sync spec drives, with the picture host answered and the app reached through the link.
  syncPage: async ({ context, syncLink, pictures, measureLink }, use, testInfo) => {
    if (isEmulatorProject(testInfo.project.name)) {
      const devices = await base._android.devices();
      if (!devices.length) { throw new Error('no Android device: start the emulator first (adb devices lists none)'); }
      const device = devices[0];
      execFileSync(adb(), ['-s', device.serial(), 'reverse', `tcp:${LINK_PORT}`, `tcp:${LINK_PORT}`]);
      const emulated = await device.launchBrowser({ baseURL: syncLink.url });
      await routePictures(emulated, syncLink, pictures, measureLink);
      const page = emulated.pages()[0] || await emulated.newPage();
      await page.goto('/login');
      await clearSite(page);
      await use(page);
      await emulated.close();
      await device.close();
      return;
    }
    if (testInfo.project.name === 'sync-ipad') {
      // An iPad sends Safari's Mac identity; WebKit on Linux reports no touch points (support/offline-shell.js).
      await context.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5, configurable: true });
        Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel', configurable: true });
      });
    }
    await routePictures(context, syncLink, pictures, measureLink);
    await use(await context.newPage());
  },
});

// ---- In-page helpers. Plain scripts, so they run the same in every engine and on the emulator. ----

async function waitForApp(page) {
  await page.waitForFunction(() => !!(window.persistence && window.persistence.ajax && window.appState && window.lingoLinqExtras
    && window.lingoLinqExtras.storage && window.LingoLinq && window.LingoLinq.session && window.LingoLinq.session.get('isAuthenticated')), null, { timeout: 120_000 });
}

// Start a sync as the Sync Now button does (persistence.sync('self', true)), without waiting for it.
async function startSync(page) {
  await page.evaluate(() => {
    window.__syncE2E = null;
    window.persistence.sync('self', true).then(() => { window.__syncE2E = 'resolved'; }, () => { window.__syncE2E = 'rejected'; });
  });
}

// Wait until no sync runs (whoever started it), then report how the last one ended.
async function waitForSyncEnd(page, timeout) {
  await page.waitForFunction(() => window.persistence.get('syncing') === true || window.__syncE2E !== null, null, { timeout: 30_000 }).catch(() => {});
  await page.waitForFunction(() => !window.persistence.get('syncing') && window.persistence.get('sync_status') !== 'syncing', null, { timeout: timeout || 300_000, polling: 500 });
  return syncState(page);
}

async function syncState(page) {
  return page.evaluate(() => {
    const p = window.persistence;
    const log = p.get('sync_log') || [];
    const last = log[log.length - 1] || null;
    return {
      syncing: !!p.get('syncing'),
      status: p.get('sync_status') || null,
      error: p.get('sync_status_error') || null,
      summary: last ? last.summary : null,
      failed: last ? (last.statuses || []).filter((st) => st.error).map((st) => st.key + ': ' + st.error).slice(0, 5) : [],
      parked: p.get('sync_progress.parked') || 0,
      log: log.length,
      last: last && { canceled: !!last.canceled, errored: !!last.errored, issues: !!last.issues, rows: (last.statuses || []).length,
        errors: (last.statuses || []).filter((s) => s.error).length },
    };
  });
}

// Keys of the boards in the device database. find_all answers rows as {store, data: {id, raw}}.
async function deviceBoardKeys(page) {
  return page.evaluate(() => window.lingoLinqExtras.storage.find_all('board').then((rows) => rows.map((r) => { const d = r.data || r; return (d.raw || d).key; }).filter(Boolean)));
}

// Pictures from the e2e picture host kept on the device (the dataCache rows, keyed by URL).
async function devicePictureCount(page) {
  return page.evaluate(() => window.lingoLinqExtras.storage.find_all('dataCache')
    .then((rows) => rows.filter((r) => JSON.stringify(r).indexOf('/e2e-sync/') !== -1).length, () => 0));
}

// Remove this user's boards from the device database (except the home board, which the page shows) and
// reload, so the next sync downloads them instead of finding them in memory or on the device.
async function dropDeviceBoards(page, prefix, keep) {
  await page.evaluate(([pre, keepKey]) => window.lingoLinqExtras.storage.find_all('board').then((rows) => Promise.all(rows
    .map((r) => r.data || r)
    .filter((d) => { const k = (d.raw || d).key || ''; return k.indexOf(pre) === 0 && k !== keepKey; })
    .map((d) => window.lingoLinqExtras.storage.remove('board', d.id)))), [prefix, keep || '']);
  await page.reload();
  await waitForApp(page);
}

async function openSyncDetails(page) {
  // After a reload the modal service is set up by the application route a moment after the app answers.
  await page.waitForFunction(() => !!window.require('frontend/utils/modal').default.route, null, { timeout: 60_000 });
  await page.evaluate(() => { window.require('frontend/utils/modal').default.open('sync-details', {}); });
  await expect(page.locator('.la-sync-details-modal-wrap')).toBeVisible();
}

async function closeSyncDetails(page) {
  await page.evaluate(() => { window.require('frontend/utils/modal').default.close(); });
  await expect(page.locator('.la-sync-details-modal-wrap')).toBeHidden();
}

async function readSyncDetails(page) {
  return page.evaluate(() => {
    const text = (el) => ((el && el.innerText) || '').replace(/\s+/g, ' ').trim();
    return {
      lead: text(document.querySelector('.la-sync-details-lead')),
      lines: Array.from(document.querySelectorAll('.la-sync-details-summary-line')).map(text),
      pct: text(document.querySelector('.la-sync-details-summary-pct')),
      tabs: Array.from(document.querySelectorAll('.la-sync-tab')).map((t) => ({ text: text(t), selected: t.getAttribute('aria-selected') === 'true',
        top: Math.round(t.getBoundingClientRect().top) })),
      cards: Array.from(document.querySelectorAll('.la-sync-card')).map((c) => ({ text: text(c.querySelector('.la-sync-card-head')),
        attention: c.classList.contains('la-sync-card--attention') })),
      sideScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

async function drawer(page) {
  return page.evaluate(() => {
    const d = document.querySelector('.ll-copy-drawer');
    const text = (el) => ((el && el.innerText) || '').replace(/\s+/g, ' ').trim();
    return d ? { shown: true, title: text(d.querySelector('.ll-copy-drawer__title')), hints: Array.from(d.querySelectorAll('.ll-copy-drawer__hint')).map(text),
      buttons: Array.from(d.querySelectorAll('.ll-copy-drawer__btn')).map(text) } : { shown: false };
  });
}

async function signOut(page) {
  await page.evaluate(() => { window.LingoLinq.session.invalidate(true); });
  await page.waitForURL((url) => /^\/(login)?$/.test(url.pathname) || /login/.test(url.pathname), { timeout: 60_000 });
  await page.waitForFunction(() => !!(window.LingoLinq && window.LingoLinq.session && !window.LingoLinq.session.get('isAuthenticated')), null, { timeout: 60_000 });
}

// Board-page helpers for the Modern view (user.board-detail): open a board, tap a cell by its label, and read
// the sentence bar.
async function openBoard(page, key) {
  await page.evaluate((k) => { const parts = k.split('/'); window.appState.get('router').transitionTo('user.board-detail', parts[0], parts[1]); }, key);
  await page.waitForFunction((k) => location.pathname.endsWith('/' + k.split('/')[1]) && document.querySelectorAll('.md-board-detail-grid__cell').length > 1, key, { timeout: 120_000 });
}

// A board button by its accessible name (the label), as a person using a screen reader would find it. On a phone a
// board wider than 8 columns first shows "Larger screen recommended" (templates/user/board-detail.hbs,
// portrait_overlay_active); a person taps "Continue Anyway", and so does this. The overlay appears only after the
// buttons are measured, which waits for resizing to settle (controllers/user/board-detail.js portrait_overlay_eligible),
// so it can appear just after the board shows: a locator handler taps it whenever it appears, not only when a check
// happens to see it.
const largerScreenHandled = new WeakSet();
async function tapCell(page, label) {
  if (!largerScreenHandled.has(page)) {
    largerScreenHandled.add(page);
    const overlay = page.locator('.md-board-detail-portrait-overlay [data-bd-action="dismiss_portrait_overlay"]');
    await page.addLocatorHandler(overlay, async () => { await overlay.click(); });
  }
  await page.locator('.md-board-detail-grid').getByRole('button', { name: label, exact: true }).first().click();
}

async function sentence(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('.md-board-detail-sentence-bar__utterance'))
    .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim()).join(' ').trim());
}

module.exports = {
  sampleHeaders,
  test, expect, EMULATOR_PROJECT, isEmulatorProject,
  waitForApp, startSync, waitForSyncEnd, syncState, deviceBoardKeys, devicePictureCount, dropDeviceBoards,
  openSyncDetails, closeSyncDetails, readSyncDetails, drawer, signOut, openBoard, tapCell, sentence,
};
