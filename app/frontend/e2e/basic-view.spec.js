// The Basic view as a whole (KAN-53): its home page, its left panel on every page that has one, its
// redirects, switching to Modern and back, and speaking from the home board. LOCAL dev stack only.
//
// User: synthetic, from e2e/support/users-basic-view.rb:
//   DB_USER=... bin/rails runner app/frontend/e2e/support/users-basic-view.rb
// Run (Ember on 8184 proxying Rails on 5000, or set E2E_BASE_URL):
//   cd app/frontend && npx playwright test --project=basic-view

const { test, expect } = require('@playwright/test');
const { assertLocalStack, signIn } = require('./support/local-session');

test.beforeAll(assertLocalStack);

const USER = 'e2e_basic_view';
const ORG = 'E2E Basic View Org';
const SLOW = { timeout: 30_000 };

// null until the app has booted
const route = (page) => page.evaluate(() => {
  const state = window.LingoLinq && window.LingoLinq.appState;
  return (state && state.get('current_route')) || null;
});
const onRoute = (page, name) => expect.poll(() => route(page), { message: `expected route ${name}`, ...SLOW }).toBe(name);
// The home page is `index` or `user.home`, depending on how it was reached.
const onHome = async (page) => {
  await expect.poll(async () => (await route(page)) || '', SLOW).toMatch(/^(index|user\.home)$/);
  await expect(page.locator('.ch-page')).toBeVisible(SLOW);
};
const rail = (page) => page.locator('aside.ch-rail:visible');

async function openBasic(page) {
  await signIn(page, USER, 'users-basic-view.rb');
  await expect(page.locator('body'), `${USER} should be saved in Basic: run users-basic-view.rb again`).toHaveClass(/ll-view-basic/, SLOW);
}

// The panel shows beside the page, one of it, and covers none of the page.
async function expectRailBeside(page, label) {
  await expect(rail(page), `${label}: one left panel`).toHaveCount(1, SLOW);
  const overlap = await page.evaluate(() => {
    const r = document.querySelector('aside.ch-rail').getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height, 400) / 2);
    return !(at && at.closest('aside.ch-rail'));
  });
  expect(overlap, `${label}: something covers the left panel`).toBe(false);
}

test.describe('Basic view', () => {
  test.describe.configure({ timeout: 180_000 });

  test('signing in lands on the Basic home page with the panel', async ({ page }) => {
    await openBasic(page);
    await page.goto('/');
    await onHome(page);
    const identity = rail(page).locator('.ch-rail__identity');
    await expect(identity.locator('.ch-rail__username')).toHaveText(USER);
    await expect(identity.locator('img.ch-rail__avatar')).toBeVisible();
  });

  test('every account row opens its page, keeps the panel and marks itself', async ({ page }) => {
    await openBasic(page);
    await page.goto(`/${USER}/account`);
    await onRoute(page, 'user.account');
    const rows = ['stats', 'goals', 'lessons', 'recordings', 'edit', 'preferences', 'subscription', 'supervision', 'logs'];
    for (const name of rows) {
      await page.locator(`aside.ch-rail--account a.ch-row[href^="/${USER}/${name}"]`).click();
      await onRoute(page, `user.${name}`);
      await expectRailBeside(page, name);
      const active = page.locator('aside.ch-rail--account a.ch-row.is-active');
      await expect(active, `${name}: one marked row`).toHaveCount(1, SLOW);
      await expect(active).toHaveAttribute('href', new RegExp(`^/${USER}/${name}`));
    }
    // Account section pages with no row of their own keep the panel.
    for (const name of ['badges', 'history', 'focus']) {
      await page.goto(`/${USER}/${name}`);
      await onRoute(page, `user.${name}`);
      await expectRailBeside(page, name);
    }
    await rail(page).locator('.ch-rail__identity').click();
    await onRoute(page, 'user.account');
  });

  test('the home page rows open Organizations and Basic Access', async ({ page }) => {
    await openBasic(page);
    await page.goto('/');
    await rail(page).locator('a.ch-row[href="/organizations"]').click();
    await onRoute(page, 'organizations');
    await expectRailBeside(page, 'organizations');
    await expect(rail(page).locator('a.ch-row.active')).toHaveAttribute('href', '/organizations');
    await page.locator('main a:visible, .md-workspace a:visible', { hasText: ORG }).first().click();
    await onRoute(page, 'organization.index');
    await expectRailBeside(page, 'an organization');
    await page.goto('/');
    await rail(page).locator('a.ch-row[href="/offline-boards"]').click();
    await onRoute(page, 'offline_boards');
    // Basic Access keeps the top menu instead of the panel (decided 2026-09-30).
    await expect(page.locator('.app-navbar:visible').first()).toBeVisible();
  });

  // KAN-47: the pages the app shell gives the panel (utils/basic_rail_pages.js).
  const RAIL_PAGES = [
    ['search', '/search/any/_'], ['goals.index', '/goals'], ['trends', '/trends'],
    ['profile', `/profile/${USER}/cole`], ['support', '/support'], ['beta-feedback', '/beta-feedback'],
    ['board-picker', '/search/home'],
  ];
  for (const [name, path] of RAIL_PAGES) {
    test(`${path} has the panel, and the panel leads home`, async ({ page }) => {
      await openBasic(page);
      await page.goto(path);
      await onRoute(page, name);
      await expectRailBeside(page, name);
      await rail(page).locator('a.ch-row', { hasText: 'Home Page' }).click();
      await onHome(page);
    });
  }

  // The panel and the two search columns share the window: a chosen board must still be openable.
  for (const width of [1210, 1180, 1024, 915]) {
    test(`at ${width}px wide a board picked on Search can be opened`, async ({ page }) => {
      await page.setViewportSize({ width, height: 820 });
      await openBasic(page);
      await page.goto('/search/any/_');
      await expectRailBeside(page, 'search');
      await page.locator('.ub-find-board__panel button.md-board-collection__item').first().click(SLOW);
      const open = page.locator('.ub-find-board__preview-open');
      await expect(open).toBeInViewport({ ratio: 1, ...SLOW });
      const clipped = await open.evaluate((el) => {
        const b = el.getBoundingClientRect(), p = el.closest('.ub-find-board__preview').getBoundingClientRect();
        return b.left < p.left || b.right > p.right;
      });
      expect(clipped, 'Open Board is cut off').toBe(false);
      expect((await page.locator('.ub-find-board__preview-name').boundingBox()).width, 'the board name can be read').toBeGreaterThan(100);
    });
  }

  // No one is stranded on a page without the panel: it has the top menu, or its own way out.
  test('pages without the panel still have the top menu', async ({ page }) => {
    await openBasic(page);
    for (const [name, path] of [['redeem', '/redeem'], ['inflections', '/inflections'], ['offline_boards', '/offline-boards'], ['eval.quick', `/eval/quick/${USER}_comm`]]) {
      await page.goto(path);
      await onRoute(page, name);
      await expect(page.locator('.app-navbar:visible').first(), `${path}: top menu`).toBeVisible(SLOW);
      await expect(rail(page), `${path}: no left panel`).toHaveCount(0);
    }
  });

  test('Create Board closes back to the home page', async ({ page }) => {
    await openBasic(page);
    await page.goto('/');
    await rail(page).locator('button.ch-row:visible, a.ch-row:visible', { hasText: 'Create a New Board' }).click();
    await onRoute(page, 'create-board-new');
    await page.locator('.nb-create-chooser__close').click(SLOW);
    await onHome(page);
  });

  test('collapsing the panel carries to other pages and survives a reload', async ({ page }) => {
    await openBasic(page);
    await page.goto('/');
    await expect(rail(page)).not.toHaveClass(/ch-rail--collapsed/, SLOW);
    await rail(page).locator('.ch-rail__toggle').click();
    await expect(rail(page)).toHaveClass(/ch-rail--collapsed/);
    await rail(page).locator('a.ch-row[href="/organizations"]').click();
    await onRoute(page, 'organizations');
    await expect(rail(page)).toHaveClass(/ch-rail--collapsed/);
    await page.goto('/search/any/_');
    await expect(rail(page)).toHaveClass(/ch-rail--collapsed/, SLOW);
    await page.reload();
    await expect(rail(page)).toHaveClass(/ch-rail--collapsed/, SLOW);
    await rail(page).locator('.ch-rail__toggle').click();
    await page.goto('/');
    await expect(rail(page)).not.toHaveClass(/ch-rail--collapsed/, SLOW);
  });

  for (const path of ['/', `/${USER}/account`, '/support']) {
    test(`at 800px wide the panel on ${path.replace(USER, 'the account')} is a menu`, async ({ page }) => {
      await page.setViewportSize({ width: 800, height: 900 });
      await openBasic(page);
      await page.goto(path);
      const trigger = rail(page).locator('.ch-rail__menu-trigger');
      await expect(trigger).toBeVisible(SLOW);
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      const row = rail(page).locator('a.ch-row').first();
      await expect(row).toBeHidden();
      await trigger.click();
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await expect(row).toBeVisible();
      const before = page.url();
      await row.click();
      await expect.poll(() => page.url(), SLOW).not.toBe(before);
    });
  }

  // One menu on a phone (2026-12-29): the sections lead the Home Page Menu, no second dropdown.
  test('at 390px wide the home page has one menu, and its sections switch the tab', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBasic(page);
    await page.goto('/');
    const trigger = rail(page).locator('.ch-rail__menu-trigger');
    await expect(trigger).toBeVisible(SLOW);
    await expect(page.locator('.ch-tabselect')).toHaveCount(0);
    await expect(page.locator('.ch-tabs')).toBeHidden();
    await trigger.click();
    const boards = rail(page).locator('.ch-rail__sections button.ch-row', { hasText: /^\s*Boards\s*$/ });
    // The open section is marked, whichever one the account lands on (this one lands on Communicators).
    const openTab = (await page.locator('.ch-tabs [role="tab"][aria-selected="true"]').textContent()).trim();
    await expect(rail(page).locator('.ch-rail__sections button.ch-row.is-active')).toHaveText(openTab);
    await boards.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    // Focus back on the trigger, not dropped to the page, once the chosen button is hidden.
    await expect(trigger).toBeFocused();
    await expect(page.locator('.ch-tabs [role="tab"][aria-selected="true"]')).toHaveText(/boards/i, SLOW);
  });

  test('at 800px wide the home page keeps its tab strip, and the menu has no section rows', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 900 });
    await openBasic(page);
    await page.goto('/');
    await expect(page.locator('.ch-tabs')).toBeVisible(SLOW);
    // Present but not shown: toBeHidden alone would also pass where the rows do not exist at all.
    await expect(rail(page).locator('.ch-rail__sections')).toHaveCount(1);
    await expect(rail(page).locator('.ch-rail__sections')).toBeHidden();
  });

  for (const [path, tab] of [['/caseload', /communicators/i], [`/${USER}/boards`, /boards/i], [`/${USER}/extras`, /actions/i]]) {
    test(`${path.replace(USER, 'their')} opens the home page's tab`, async ({ page }) => {
      await openBasic(page);
      await page.goto(path);
      await onHome(page);
      await expect(page.locator('.ch-tabs [role="tab"][aria-selected="true"]')).toHaveText(tab, SLOW);
    });
  }

  test('Modern and back keeps the page', async ({ page }) => {
    await openBasic(page);
    await page.goto(`/${USER}/preferences`);
    await onRoute(page, 'user.preferences');
    for (const [item, inBasic] of [['Modern View', false], ['Basic View', true]]) {
      await page.locator('.ll-viewswitch > button:visible').click();
      const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && /\/api\/v1\/users\//.test(r.url()), SLOW);
      await page.locator('.ll-viewswitch__item:visible', { hasText: item }).click();
      expect((await saved).ok(), `${item} was saved`).toBe(true);
      if (inBasic) { await expect(page.locator('body')).toHaveClass(/ll-view-basic/, SLOW); }
      else { await expect(page.locator('body')).not.toHaveClass(/ll-view-basic/, SLOW); }
      await onRoute(page, 'user.preferences');
    }
    await expectRailBeside(page, 'back in Basic');
    await page.reload();
    await expect(page.locator('body'), 'still Basic after a reload').toHaveClass(/ll-view-basic/, SLOW);
  });

  test('speaking from the home board, then back to the Basic home page', async ({ page }) => {
    await openBasic(page);
    await page.goto('/');
    await rail(page).locator('a.ch-row--board').click();
    const board = () => page.evaluate(() => window.LingoLinq.appState.get('currentBoardState.key'));
    await expect.poll(board, SLOW).toBe(`${USER}/view-home`);
    await page.locator('#speak_mode:visible').first().click();
    const asMe = page.locator('.dropdown-menu a:visible', { hasText: /speak as me/i });
    if (await asMe.count()) { await asMe.first().click(); }
    await expect.poll(() => page.evaluate(() => !!window.LingoLinq.appState.get('speak_mode')), SLOW).toBe(true);
    await expect(rail(page), 'no panel while speaking').toHaveCount(0);
    await page.locator('.button:visible', { hasText: 'hello' }).first().click();
    await expect(page.locator('#button_list')).toContainText(/hello/i, SLOW);
    await page.evaluate(() => window.LingoLinq.appState.toggle_speak_mode('off'));
    await page.goto('/');
    await onHome(page);
    await expectRailBeside(page, 'home after speaking');
  });
});
