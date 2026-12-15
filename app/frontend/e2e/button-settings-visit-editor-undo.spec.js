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

// On the button-settings-visit-android-emulator project the page is Chrome on the Android emulator (the first one
// `adb devices` lists; E2E_ADB is the path to adb), reached through `adb reverse` as in support/sync.js. Its browser
// keeps data between tests, so each test starts signed out.
const EMULATOR_PROJECT = 'button-settings-visit-android-emulator';
const test = base.test.extend({
  page: async ({ page, baseURL }, use, testInfo) => {
    if (testInfo.project.name !== EMULATOR_PROJECT) { await use(page); return; }
    const devices = await base._android.devices();
    if (!devices.length) { throw new Error('no Android device: start the emulator first (adb devices lists none)'); }
    const device = devices[0];
    const port = new URL(baseURL).port;
    execFileSync(process.env.E2E_ADB || 'adb', ['-s', device.serial(), 'reverse', `tcp:${port}`, `tcp:${port}`]);
    const emulated = await device.launchBrowser({ baseURL });
    const onDevice = emulated.pages()[0] || await emulated.newPage();
    await onDevice.goto('/login');
    await onDevice.evaluate(async () => {
      localStorage.clear(); sessionStorage.clear();
      if (indexedDB.databases) { await Promise.all((await indexedDB.databases()).map((db) => new Promise((done) => { const r = indexedDB.deleteDatabase(db.name); r.onsuccess = r.onerror = r.onblocked = done; }))); }
    });
    await use(onDevice);
    await emulated.close();
    await device.close();
  },
});

test.beforeAll(assertLocalStack);

const modernEdit = (user) => async (page) => {
  await page.goto(`/${user}/board-detail/save-waits/edit`);
  await expect(page.locator('.md-board-edit-session')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.md-board-detail-symbol-card[data-id="4"]')).toBeVisible({ timeout: 90_000 });
};
const VIEWS = [
  {
    name: 'Modern',
    user: 'e2e_save_waits_modern',
    openEdit: modernEdit('e2e_save_waits_modern'),
    button: (id) => `.md-board-detail-symbol-card[data-id="${id}"]`,
    at: { x: 12, y: 12 },
  },
  {
    name: 'Basic',
    user: 'e2e_save_waits_basic',
    async openEdit(page) {
      await page.goto(`/${this.user}/board/save-waits`);
      const editBoard = page.locator('a:visible', { hasText: 'Edit Board' });
      await expect.poll(async () => (await editBoard.count()) || (await page.evaluate(() => !!window.LingoLinq.appState.get('speak_mode'))),
        { timeout: 60_000 }).toBeTruthy();
      if (!(await editBoard.count())) {
        await page.locator('#identity_button').click();
        await page.locator('.dropdown-menu a', { hasText: 'Exit Speak Mode' }).click();
      }
      await editBoard.first().click();
      await expect(page.locator('button.btn-primary', { hasText: /^\s*Save\s*$/ })).toBeVisible({ timeout: 60_000 });
      await expect(page.locator(this.button(4))).toBeVisible({ timeout: 90_000 });
    },
    button: (id) => `.button[data-id="${id}"]`,
    at: { x: 40, y: 200 },
  },
];
// The board of e2e_save_waits_language is translated into Spanish by the seed.
const LANGUAGE = { name: 'Modern, translated board', user: 'e2e_save_waits_language', openEdit: modernEdit('e2e_save_waits_language'),
  button: VIEWS[0].button, at: VIEWS[0].at };

const steps = (page) => page.evaluate(() => ({ history: window.editManager.get('history').length,
  future: window.editManager.get('future').length, noUndo: !!window.editManager.controller.get('noUndo') })); // what leaving edit mode reads

async function settingsTab(page, name) {
  await page.locator('[role="dialog"] a:visible', { hasText: new RegExp(`^\\s*${name}\\s*$`) }).first().click();
}
async function visit(page, view, id, change) {
  await page.locator(view.button(id)).click({ position: view.at });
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
