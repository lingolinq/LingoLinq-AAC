// Board copying, end to end: the #1094 copy fixes and #1283's copy language. LOCAL dev stack
// only: these click real buttons and make real copies.
//
// Users and boards: synthetic, from e2e/support/users-copy.rb (re-run it before each run; it
// removes the copies the last run made):
//   DB_USER=... bin/rails runner app/frontend/e2e/support/users-copy.rb
// The stack needs a Resque worker: copying a board set is a background job.
// Run:
//   cd app/frontend && npx playwright test --project=board-copy

const { test, expect } = require('@playwright/test');
const { assertLocalStack, signIn } = require('./support/local-session');

test.beforeAll(assertLocalStack);

const SOURCE = 'e2e_copy_library/copy-source';
const SPANISH = 'e2e_copy_library/fuente-copia';
const COPY_TIMEOUT = 120_000;

// Every error and success flash the app shows. Recorded when shown, since a success flash fades
// after 1.5s, which can be before the copy's board has loaded.
async function recordFlashes(page) {
  await page.evaluate(() => {
    window.__errors = [];
    window.__successes = [];
    const m = window.modal;
    for (const [type, list] of [['error', window.__errors], ['success', window.__successes]]) {
      const original = m[type].bind(m);
      m[type] = function(text) { list.push(String(text)); return original.apply(m, arguments); };
    }
  });
}

function ownBoardKeys(page) {
  return page.evaluate(async () => {
    const r = await window.persistence.ajax('/api/v1/boards?user_id=self&per_page=50', { type: 'GET' });
    return (r.board || []).map((b) => b.key).sort();
  });
}

function serverBoard(page, key) {
  return page.evaluate(async (k) => (await window.persistence.ajax(`/api/v1/boards/${k}`, { type: 'GET' })).board, key);
}

const currentBoardKey = () => {
  const state = window.LingoLinq && window.LingoLinq.appState;
  return (state && state.get('currentBoardState.key')) || '';
};

async function openBoard(page, key) {
  await page.goto(`/${key}`);
  await page.waitForFunction(`(${currentBoardKey})() === ${JSON.stringify(key)}`, null, { timeout: 30_000 });
  await page.waitForLoadState('networkidle');
}

function waitForBoard(page, pattern) {
  return page.waitForFunction(`${pattern}.test((${currentBoardKey})())`, null, { timeout: COPY_TIMEOUT });
}

// Basic: the board bar's More menu. Modern: the board actions menu, under Share & Print.
const openCopyDialog = {
  basic: async (page) => {
    await page.locator('.ll-board-more-btn').click();
    await page.locator('.la-board-mobile-menu__item').filter({ hasText: 'Make a Copy' }).click();
  },
  modern: async (page) => {
    await page.locator('[data-bd-action="toggle_options_menu"]').first().click();
    await page.locator('[data-bd-action="toggle_share_print_submenu"]').click();
    await page.locator('[data-bd-action="make_a_copy"]').click();
  },
};

const copyDialog = (page) => page.locator('.modal').filter({ has: page.locator('.md-modal-title', { hasText: 'Make a Copy of this Board' }) });

test.describe('Basic', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, 'e2e_copy_basic', 'users-copy.rb');
  });

  test('Make a Copy on a board opened directly copies that board and its set, and says so', async ({ page }) => {
    await openBoard(page, SOURCE);
    await recordFlashes(page);
    const before = await ownBoardKeys(page);
    await openCopyDialog.basic(page);

    // The set's linked board "Things at Home" is not its top page (#1094, fa506d8fa).
    const dialog = copyDialog(page);
    await expect(dialog.locator('.md-modal-board-name')).toHaveText('Copy of Copy Source');
    await dialog.getByRole('button', { name: 'Copy the Full Board Set' }).click();

    // The copy opens when the job is done, with the notice (7ac3b1876) and no error flash. This
    // does not cover 809b4af59: its error needs a copied board the store has not loaded, and here
    // the linked board is already loaded.
    await waitForBoard(page, /^e2e_copy_basic\/copy-source(_\d+)?$/);
    expect(await page.evaluate(() => window.__successes)).toContain('Copy created!');
    expect(await page.evaluate(() => window.__errors)).toEqual([]);

    const made = (await ownBoardKeys(page)).filter((k) => !before.includes(k));
    expect(made).toHaveLength(2);
    expect(made).toEqual(expect.arrayContaining([
      expect.stringMatching(/^e2e_copy_basic\/copy-source(_\d+)?$/),
      expect.stringMatching(/^e2e_copy_basic\/copy-source-things-at-home(_\d+)?$/),
    ]));
  });
});

for (const view of ['basic', 'modern']) {
  test.describe(`${view}: a dismissed Make a Copy`, () => {
    test.beforeEach(async ({ page }) => {
      await signIn(page, `e2e_copy_${view}`, 'users-copy.rb');
      await openBoard(page, SOURCE);
    });

    // #1094 (205582d6a, 782c61808): a dismissal used to copy the board or reopen the dialog.
    const dismissals = {
      'Escape after clicking inside the dialog': async (page, dialog) => {
        await dialog.locator('.md-modal-board-name').click();
        await page.keyboard.press('Escape');
      },
      'a click on the backdrop': async (page, dialog) => {
        await dialog.click({ position: { x: 5, y: 5 } });
      },
    };

    for (const [how, dismiss] of Object.entries(dismissals)) {
      test(`${how} copies nothing and does not reopen`, async ({ page }) => {
        const before = await ownBoardKeys(page);
        await openCopyDialog[view](page);
        const dialog = copyDialog(page);
        await expect(dialog).toBeVisible();

        await dismiss(page, dialog);
        await expect(dialog).toBeHidden();
        await page.waitForLoadState('networkidle');
        await expect(dialog).toBeHidden();
        await expect(page.locator('.modal h3', { hasText: 'Copy Board' })).toHaveCount(0);
        expect(await page.evaluate(currentBoardKey)).toBe(SOURCE);
        expect(await ownBoardKeys(page)).toEqual(before);
      });
    }
  });
}

test.describe('Modern', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, 'e2e_copy_modern', 'users-copy.rb');
  });

  test('a copy of a Spanish board with no translations stays Spanish', async ({ page }) => {
    await openBoard(page, SPANISH);
    await recordFlashes(page);
    await openCopyDialog.modern(page);
    await copyDialog(page).getByRole('button', { name: 'Copy Just This Board' }).click();

    // #1283: this copy used to come out English.
    await waitForBoard(page, /^e2e_copy_modern\/fuente-copia(_\d+)?$/);
    const key = await page.evaluate(currentBoardKey);
    const copy = await serverBoard(page, key);
    expect(copy.locale).toBe('es');
    expect(copy.parent_board_id).toBe((await serverBoard(page, SPANISH)).id);
    expect(await page.evaluate(() => window.__errors)).toEqual([]);
  });
});
