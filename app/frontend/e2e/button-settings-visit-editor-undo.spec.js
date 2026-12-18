// A visit to Button Settings makes one undo step only when it changed something
// (docs/task-management/2026-12-13_button-settings-undo-visit.md). Before the fix, closing the dialog always
// copied speech, sound and colours to board.buttons through change_button, so a visit with no change made an
// undo step, emptied Redo, and leaving edit mode asked about unsaved changes. Nothing here saves the board.
// LOCAL dev stack only; users are synthetic.
// Seed first:  DB_USER=... bin/rails runner app/frontend/e2e/support/users-save-waits.rb
// Run:         cd app/frontend && npx playwright test --project=editor-undo
// (The editor-undo project runs every file ending in editor-undo.spec.js.)

const { execFileSync } = require('child_process');
const base = require('@playwright/test');
const { expect } = base;
const { assertLocalStack, signIn } = require('./support/local-session');

// On the button-settings-visit-android-emulator project the page is Chrome on the Android emulator, driven over its
// DevTools socket: Playwright's Android launchBrowser stalls on the ll_trace AVD (as the 2026-11-21 emulator runs
// found). E2E_ADB is the path to adb, E2E_ANDROID_SERIAL the emulator (default: the first adb lists); it must be
// running. That page has no baseURL, so a path is given the server's address. Its browser keeps data between tests,
// so each test starts from a cleared site.
const EMULATOR_PROJECT = 'button-settings-visit-android-emulator';
const test = base.test.extend({
  page: async ({ page, baseURL }, use, testInfo) => {
    if (testInfo.project.name !== EMULATOR_PROJECT) { await use(page); return; }
    const adb = (...args) => execFileSync(process.env.E2E_ADB || 'adb', args).toString();
    // E2E_ANDROID_SERIAL picks the emulator when more than one runs; otherwise the first one adb lists.
    const serial = process.env.E2E_ANDROID_SERIAL || (adb('devices').match(/^(\S+)\s+device$/m) || [])[1];
    if (!serial) { throw new Error('no Android device: start the emulator first (adb devices lists none)'); }
    const port = new URL(baseURL).port;
    adb('-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`);
    adb('-s', serial, 'forward', 'tcp:9333', 'localabstract:chrome_devtools_remote');
    // No copy of the app is open while the site's data is cleared (its tab is blanked, the rest closed): an open app writes its saved state
    // back (a leftover sign-in and current_mode 'speak', which routes/index.js:204 jumps to Speak Mode on).
    const stamp = `bsv${Date.now()}`;
    adb('-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `${baseURL}/login?${stamp}`, 'com.android.chrome');
    const browser = await base.chromium.connectOverCDP('http://localhost:9333');
    const tabs = browser.contexts()[0];
    await expect.poll(() => tabs.pages().some((tab) => tab.url().includes(stamp)), { timeout: 60_000 }).toBe(true);
    const onDevice = tabs.pages().find((tab) => tab.url().includes(stamp));
    await Promise.all(tabs.pages().filter((tab) => tab !== onDevice).map((tab) => tab.close()));
    await onDevice.bringToFront();
    // Android Chrome fires no load for about:blank, and once in a run a goto to it never committed; the tab leaves itself.
    await onDevice.evaluate(() => location.replace('about:blank')).catch(() => {}); // the navigation can cut the call off
    await expect.poll(() => onDevice.url(), { timeout: 30_000 }).toBe('about:blank');
    const devtools = await tabs.newCDPSession(onDevice);
    await devtools.send('Storage.clearDataForOrigin', { origin: new URL(baseURL).origin, storageTypes: 'all' });
    await devtools.detach();
    const goto = onDevice.goto.bind(onDevice);
    onDevice.goto = (url, options) => goto(url.startsWith('/') ? baseURL + url : url, options);
    // Pointer input over the DevTools socket lands off target on this Chrome (the 2026-11-21 runs clicked through the
    // DOM for the same reason), so a click here focuses the element and clicks it in the page, once it is enabled.
    const Locator = Object.getPrototypeOf(onDevice.locator('body'));
    const pointerClick = Locator.click;
    Locator.click = async function() {
      await expect(this).toBeEnabled({ timeout: 60_000 });
      await this.evaluate((el) => { el.scrollIntoView({ block: 'center' }); if (el.focus) { el.focus(); } el.click(); });
    };
    try { await use(onDevice); } finally { Locator.click = pointerClick; }
    await onDevice.close();
    await browser.close();
  },
});

test.beforeAll(assertLocalStack);

const modernEdit = (user) => async (page) => {
  await page.goto(`/${user}/board-detail/save-waits/edit`);
  // A direct load must open the editor with no "Premium Membership Required" notice: the edit route waits for the
  // signed-in user before its purchase check (routes/user/board-detail/edit.js afterModel). Before that fix, a slow
  // device (the Android emulator) ran the check with no user yet and showed the notice.
  const editor = page.locator('.md-board-edit-session');
  const notice = page.locator('.modal.in button:visible', { hasText: /^\s*Okay\s*$/ });
  await expect.poll(async () => ((await notice.count()) ? 'notice' : ((await editor.count()) ? 'editor' : 'loading')),
    { timeout: 60_000, message: 'the editor opens with no premium notice' }).toBe('editor');
  await expect(editor).toBeVisible({ timeout: 60_000 });
  // On a phone held upright, a "Larger screen recommended" overlay covers the board until it is dismissed.
  const continueAnyway = page.locator('.md-board-detail-portrait-overlay button:visible', { hasText: 'Continue Anyway' });
  if (await continueAnyway.count()) { await continueAnyway.click(); }
  await expect(page.locator('.md-board-detail-symbol-card[data-id="4"]')).toBeVisible({ timeout: 90_000 });
};
const VIEWS = [
  {
    name: 'Modern',
    user: 'e2e_save_waits_modern',
    openEdit: modernEdit('e2e_save_waits_modern'),
    button: (id) => `.md-board-detail-symbol-card[data-id="${id}"]`,
    // The middle of the card, where its picture is: the label is an inline field (board-detail-grid.hbs), and on a tall
    // card a corner tap lands on it. The picture itself takes no taps; the card does.
    tap: (page, id) => page.locator(`.md-board-detail-symbol-card[data-id="${id}"]`).click(),
  },
  {
    name: 'Basic',
    user: 'e2e_save_waits_basic',
    async openEdit(page) {
      await page.goto(`/${this.user}/board/save-waits`);
      const editBoard = page.locator('a:visible', { hasText: 'Edit Board' });
      // A phone hides the bar's Edit Board; its board menu (the hamburger, templates/application.hbs) has one.
      const hamburger = page.locator('.la-board-hamburger:visible');
      const speaking = () => page.evaluate(() => !!window.LingoLinq.appState.get('speak_mode'));
      await expect.poll(async () => (await editBoard.count()) || (await hamburger.count() && !(await speaking())) || (await speaking()),
        { timeout: 60_000 }).toBeTruthy();
      if (await speaking()) {
        await page.locator('#identity_button').click();
        await page.locator('.dropdown-menu a', { hasText: 'Exit Speak Mode' }).click();
      }
      await expect.poll(async () => (await editBoard.count()) + (await hamburger.count()), { timeout: 30_000 }).toBeGreaterThan(0);
      if (await editBoard.count()) {
        await editBoard.first().click();
      } else {
        await hamburger.click();
        await page.locator('.la-board-mobile-menu button:visible', { hasText: 'Edit Board' }).click();
      }
      // In edit mode with its editor (a phone keeps Save behind the toolbar's wrench, so it is not the sign).
      await page.waitForFunction(() => !!(window.LingoLinq.appState.get('edit_mode') && window.editManager && window.editManager.controller),
        null, { timeout: 60_000 });
      await expect(page.locator(this.button(4))).toBeVisible({ timeout: 90_000 });
    },
    button: (id) => `.button[data-id="${id}"]`,
    tap: (page, id) => page.locator(`.button[data-id="${id}"]`).click({ position: { x: 40, y: 200 } }),
  },
];
// The board of e2e_save_waits_language is translated into Spanish by the seed.
const LANGUAGE = { name: 'Modern, translated board', user: 'e2e_save_waits_language', openEdit: modernEdit('e2e_save_waits_language'),
  button: VIEWS[0].button, tap: VIEWS[0].tap };

const steps = (page) => page.evaluate(() => ({ history: window.editManager.get('history').length,
  future: window.editManager.get('future').length, noUndo: !!window.editManager.controller.get('noUndo') })); // what leaving edit mode reads

async function settingsTab(page, name) {
  await page.locator('[role="dialog"] a:visible', { hasText: new RegExp(`^\\s*${name}\\s*$`) }).first().click();
}
async function visit(page, view, id, change) {
  await view.tap(page, id);
  await expect(page.locator('#image_upload')).toBeAttached({ timeout: 20_000 });
  await page.waitForTimeout(800);
  if (change) { await change(page); await page.waitForTimeout(500); }
  await page.locator('.modal.in button.la-modal-close, .modal.in button[aria-label="Close"]').first().click();
  await expect(page.locator('#image_upload')).toHaveCount(0, { timeout: 20_000 });
  await page.waitForTimeout(800);
}
async function ready(page, view) {
  await signIn(page, view.user, 'users-save-waits.rb');
  await view.openEdit(page);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
}
async function typeLabel(page) {
  await settingsTab(page, 'General');
  await page.locator('#label:visible').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('wolf', { delay: 50 });
}

for (const view of VIEWS) {
  test(`${view.name}: opening and closing Button Settings with no change makes no undo step`, async ({ page }) => {
    await ready(page, view);
    expect(await steps(page)).toEqual({ history: 0, future: 0, noUndo: true });
    await visit(page, view, 4);
    expect(await steps(page)).toEqual({ history: 0, future: 0, noUndo: true });
  });

  test(`${view.name}: a visit with no change keeps Redo`, async ({ page }) => {
    await ready(page, view);
    await visit(page, view, 4, typeLabel);
    expect((await steps(page)).history).toBe(1);
    await page.evaluate(() => window.editManager.undo());
    expect(await steps(page)).toEqual({ history: 0, future: 1, noUndo: true });
    await visit(page, view, 4);
    expect(await steps(page)).toEqual({ history: 0, future: 1, noUndo: true });
  });
}

test(`${LANGUAGE.name}: a visit that changes only a Spanish word makes one undo step`, async ({ page }) => {
  await ready(page, LANGUAGE);
  await visit(page, LANGUAGE, 4);
  expect((await steps(page)).history).toBe(0);
  await visit(page, LANGUAGE, 4, async (p) => {
    await settingsTab(p, 'Language');
    const groups = p.locator('#button_settings .form-group:visible');
    const texts = await groups.allInnerTexts();
    const at = texts.findIndex((text) => /Language\s+es\s*$/.test(text.trim()));
    await groups.nth(at + 1).locator('input').fill('lobo');
  });
  expect(await steps(page)).toEqual({ history: 1, future: 0, noUndo: false });
});
