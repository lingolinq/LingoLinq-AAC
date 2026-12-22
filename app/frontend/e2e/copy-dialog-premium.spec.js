// Make a Copy and Set Home Board with premium symbols (PR #1552), end to end. LOCAL dev stack only:
// these click real buttons. No check here makes a copy.
//
// Users and board: synthetic, from e2e/support/users-copy-premium.rb (run it once before the first run):
//   DB_USER=... bin/rails runner app/frontend/e2e/support/users-copy-premium.rb
// Run:
//   cd app/frontend && npx playwright test --project=copy-dialog-premium

const { test, expect } = require('@playwright/test');
const { assertLocalStack, signIn } = require('./support/local-session');

test.beforeAll(assertLocalStack);

const SOURCE = 'e2e_copy_premium_library/premium-copy-source';
const SEED = 'users-copy-premium.rb';
const PREMIUM = ['LessonPix symbol library', 'SymbolStix Symbols', 'PCS Symbols by Tobii Dynavox'];

const currentBoardKey = () => {
  const state = window.LingoLinq && window.LingoLinq.appState;
  return (state && state.get('currentBoardState.key')) || '';
};

async function openBoard(page, key) {
  await page.goto(`/${key}`);
  await page.waitForFunction(`(${currentBoardKey})() === ${JSON.stringify(key)}`, null, { timeout: 30_000 });
  // Not networkidle: a supervisor's background syncs can keep the network busy for minutes.
  await expect(page.locator('.ll-board-more-btn')).toBeVisible();
}

// Basic: the board bar's More menu. A dialog focuses its first control 100 ms after it opens (modal-dialog.js
// didRender). A test that starts its keyboard steps sooner has that focus land in the middle of them: Enter then
// pressed the close button, or a Tab test passed with focus put back in the dialog by the timer, not the fix. So
// this waits for that focus first, as a person always does.
async function openFromMoreMenu(page, item) {
  await page.locator('.ll-board-more-btn').click();
  await page.locator('.la-board-mobile-menu__item').filter({ hasText: item }).click();
  await expect.poll(() => page.evaluate(() => {
    const dialog = document.querySelector('.modal[role="dialog"]');
    const first = dialog && Array.prototype.slice.call(
      dialog.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
    ).find((el) => el.getClientRects().length > 0);
    return !!first && document.activeElement === first;
  }), { message: 'the dialog focused its first control' }).toBe(true);
}

const dialogTitled = (page, title) => page.locator('.modal').filter({ has: page.locator('.md-modal-title', { hasText: title }) });
const copyDialog = (page) => dialogTitled(page, 'Make a Copy of this Board');

// The names in a dialog's Preferred Symbols list, read by opening it (it is left open), and the choice it shows.
async function symbolChoices(page, dialog) {
  const trigger = dialog.locator('#symbol_library');
  const shown = (await trigger.innerText()).trim();
  await trigger.click();
  const options = dialog.locator('.bound-select__list [role="option"]');
  await expect(options.first()).toBeVisible();
  return { shown, names: (await options.allInnerTexts()).map((s) => s.trim()) };
}

test.describe('Premium symbols when the dialog opens', () => {
  test('Make a Copy lists the premium libraries for a user who has them, on Default symbols', async ({ page }) => {
    await signIn(page, 'e2e_copy_premium', SEED);
    await openBoard(page, SOURCE);
    await openFromMoreMenu(page, 'Make a Copy');
    const dialog = copyDialog(page);
    await expect(dialog.locator('.md-modal-board-name')).toHaveText('Copy of Premium Copy Source');

    const { shown, names } = await symbolChoices(page, dialog);
    expect(names).toEqual(expect.arrayContaining(PREMIUM));
    expect(shown).toBe('Default symbols');
  });

  test('Make a Copy leaves the premium libraries out for a user without them', async ({ page }) => {
    await signIn(page, 'e2e_copy_no_premium', SEED);
    await openBoard(page, SOURCE);
    await openFromMoreMenu(page, 'Make a Copy');
    const dialog = copyDialog(page);
    await expect(dialog.locator('.md-modal-board-name')).toBeVisible();

    const { names } = await symbolChoices(page, dialog);
    expect(names).toContain('Default symbols');
    for (const lib of PREMIUM) { expect(names).not.toContain(lib); }
  });

  test('Set Home Board lists the premium libraries for a user who has them, on Default symbols', async ({ page }) => {
    await signIn(page, 'e2e_copy_premium', SEED);
    await openBoard(page, SOURCE);
    await openFromMoreMenu(page, 'Set as Home');
    const dialog = dialogTitled(page, 'Set Home Board');
    await expect(dialog).toBeVisible();

    const { shown, names } = await symbolChoices(page, dialog);
    expect(names).toEqual(expect.arrayContaining(PREMIUM));
    expect(shown).toBe('Default symbols');
  });
});

test.describe('Keyboard focus in the dialog', () => {
  // Many dialogs end on a button that disables itself while it saves, and stay open if the save fails. Chromium and
  // Firefox then move focus to the page body, and WebKit leaves it on the disabled button; either way the next Tab
  // used to go past the dialog to the page behind it.
  test('Tab after the last button disables itself while focused stays in the dialog', async ({ page }) => {
    await signIn(page, 'e2e_copy_premium', SEED);
    await openBoard(page, SOURCE);
    await openFromMoreMenu(page, 'Make a Copy');
    const dialog = copyDialog(page);
    const last = dialog.locator('.md-modal-footer button').last();
    await expect(last).toBeEnabled();

    await last.focus();
    await last.evaluate((el) => { el.disabled = true; }); // what a save in progress does
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement)), 'focus left the dialog').toBe(true);
  });

  // A failed save turns the button back on, but the browser does not give it focus again.
  test('Tab after a failed save re-enables the last button stays in the dialog', async ({ page }) => {
    await signIn(page, 'e2e_copy_premium', SEED);
    await openBoard(page, SOURCE);
    await openFromMoreMenu(page, 'Make a Copy');
    const dialog = copyDialog(page);
    const last = dialog.locator('.md-modal-footer button').last();
    await expect(last).toBeEnabled();

    await last.focus();
    await last.evaluate((el) => { el.disabled = true; }); // the save starts
    await last.evaluate((el) => new Promise((resolve) => requestAnimationFrame(() => { el.disabled = false; resolve(); }))); // and fails
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement)), 'focus left the dialog').toBe(true);
  });
});

test.describe('A supervisor picks who the copy is for', () => {
  let communicatorId;

  test.beforeEach(async ({ page }) => {
    await signIn(page, 'e2e_copy_premium_sup', SEED);
    await openBoard(page, SOURCE);
    communicatorId = await page.evaluate(() => (window.LingoLinq.appState.get('currentUser.known_supervisees') || [])
      .find((s) => s.user_name === 'e2e_copy_premium_comm').id);
  });

  // Holds the dialog's lookup of the communicator (copy-board.js load_selected_user, store.findRecord) until
  // release() is called; fail: the first lookup fails. The app answers that lookup from its local copy in a few
  // milliseconds here, too fast to see; on an old device, or with nothing stored, it waits on the server. Holding
  // it at the store gives the waiting and failed states a person can meet there.
  async function holdLookup(page, options) {
    await page.evaluate(({ id, fail }) => {
      const store = window.LingoLinq.store;
      const original = store.findRecord;
      const lookup = { calls: 0 };
      lookup.released = new Promise((resolve) => { lookup.release = resolve; });
      window.__e2eLookup = lookup;
      store.findRecord = function(type, recordId) {
        if (type === 'user' && recordId === id) {
          lookup.calls += 1;
          if (fail && lookup.calls === 1) { return Promise.reject({ error: 'e2e lookup failure' }); }
          const args = arguments;
          return lookup.released.then(() => original.apply(store, args));
        }
        return original.apply(this, arguments);
      };
    }, { id: communicatorId, fail: !!(options && options.fail) });
    return {
      release: () => page.evaluate(() => window.__e2eLookup.release()),
      calls: () => page.evaluate(() => window.__e2eLookup.calls),
    };
  }

  const copyButtons = (dialog) => dialog.locator('.md-modal-footer button:not(.md-modal-btn--cancel)');
  const pickCommunicator = (dialog) => dialog.locator('.md-modal-field--user-select button', { hasText: 'e2e_copy_premium_comm' }).click();

  test('the copy buttons wait while the communicator is checked, Cancel does not, and Tab stays in the dialog', async ({ page }) => {
    await openFromMoreMenu(page, 'Make a Copy');
    const dialog = copyDialog(page);
    await expect(dialog.locator('.md-modal-board-name')).toBeVisible();
    const lookup = await holdLookup(page);

    await pickCommunicator(dialog);
    const status = dialog.locator('.copy-board-user-status[role="status"]');
    await expect(status).toHaveText('Checking user...');
    await expect.poll(lookup.calls).toBeGreaterThan(0);
    const buttons = copyButtons(dialog);
    expect(await buttons.count()).toBeGreaterThan(0);
    for (const button of await buttons.all()) { await expect(button).toBeDisabled(); }
    await expect(dialog.locator('.md-modal-footer .md-modal-btn--cancel')).toBeEnabled();

    // Tab from the dialog's last enabled control wraps to its first, past the disabled copy buttons.
    await dialog.locator('.md-modal-footer .md-modal-btn--cancel').focus();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `focus left the dialog after ${i + 1} Tabs`).toBe(true);
    }

    await lookup.release();
    await expect(status).toHaveText('');
    for (const button of await buttons.all()) { await expect(button).toBeEnabled(); }
    const { names } = await symbolChoices(page, dialog);
    expect(names).toEqual(expect.arrayContaining(PREMIUM));
  });

  test('a failed check offers Try Again, which keeps keyboard focus in the dialog and checks again', async ({ page }) => {
    await openFromMoreMenu(page, 'Make a Copy');
    const dialog = copyDialog(page);
    await expect(dialog.locator('.md-modal-board-name')).toBeVisible();
    const lookup = await holdLookup(page, { fail: true });
    await lookup.release();

    await pickCommunicator(dialog);
    const status = dialog.locator('.copy-board-user-status[role="status"]');
    await expect(status).toContainText('User lookup failed, please try again');

    const tryAgain = status.getByRole('button', { name: 'Try Again' });
    await tryAgain.focus();
    await page.keyboard.press('Enter');
    await expect(dialog.locator('.md-modal-footer .md-modal-btn--cancel')).toBeFocused();
    await expect(status).toHaveText('');
    expect(await lookup.calls()).toBe(2);
    for (const button of await copyButtons(dialog).all()) { await expect(button).toBeEnabled(); }
    const { names } = await symbolChoices(page, dialog);
    expect(names).toEqual(expect.arrayContaining(PREMIUM));
  });
});
