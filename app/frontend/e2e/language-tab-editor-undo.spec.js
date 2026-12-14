// Words typed on Button Settings' Language tab are kept until Save (docs/task-management/2026-12-12_language-tab-words.md).
// LOCAL dev stack only; users are synthetic.
// Seed first:  DB_USER=... bin/rails runner app/frontend/e2e/support/users-save-waits.rb
// Run:         cd app/frontend && npx playwright test --project=editor-undo
// (The editor-undo project runs every file ending in editor-undo.spec.js.)

const { test, expect } = require('@playwright/test');
const { assertLocalStack, signIn } = require('./support/local-session');

test.beforeAll(assertLocalStack);

async function settingsTab(page, name) {
  await page.locator('[role="dialog"] a:visible', { hasText: new RegExp(`^\\s*${name}\\s*$`) }).first().click();
}
// Words typed on Button Settings' Language tab went only into the button's word list, which is rebuilt from
// translations_hash, so reopening the dialog or changing the label lost them
// The board of e2e_save_waits_language is translated into Spanish by the seed.
const LANGUAGE = {
  name: 'Modern',
  user: 'e2e_save_waits_language',
  async openEdit(page) {
    await page.goto(`/${this.user}/board-detail/save-waits/edit`);
    await expect(page.locator('.md-board-edit-session')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(this.button(4))).toBeVisible({ timeout: 90_000 });
  },
  button: (id) => `.md-board-detail-symbol-card[data-id="${id}"]`,
  async save(page) {
    await page.locator('.md-board-edit-session button', { hasText: /^\s*Save\s*$/ }).first().click();
    const confirm = page.locator('.modal', { hasText: /save your changes/i });
    await expect(confirm).toBeVisible({ timeout: 10_000 });
    await confirm.getByRole('button', { name: 'Save', exact: true }).click();
  },
};
async function languageField(page, code) {
  const groups = page.locator('#button_settings .form-group:visible');
  const texts = await groups.allInnerTexts();
  const at = texts.findIndex((text) => new RegExp(`Language\\s+${code}\\s*$`).test(text.trim()));
  return groups.nth(at + 1).locator('input');
}
async function openLanguageTab(page, view, id) {
  await page.locator(view.button(id)).click({ position: { x: 12, y: 12 } });
  await expect(page.locator('#image_upload')).toBeAttached({ timeout: 20_000 });
  await settingsTab(page, 'Language');
}
async function closeSettings(page) {
  await page.locator('.modal.in button.la-modal-close, .modal.in button[aria-label="Close"]').first().click();
  await expect(page.locator('#image_upload')).toHaveCount(0, { timeout: 20_000 });
}
const savedSpanish = (page, view, id) => page.evaluate(async ({ key, id }) => {
  const res = await window.persistence.ajax(`/api/v1/boards/${key}`, { type: 'GET' });
  return (((res.board.translations || {})[String(id)] || {}).es || {}).label;
}, { key: `${view.user}/save-waits`, id });

// Each case has its own button, since the seed runs once for the whole project.
for (const [after, id, saved] of [['a reopen', 4, 'perro'], ['an English change', 2, 'pelota']]) {
  test(`${LANGUAGE.name}: a Spanish word typed on the Language tab is kept after ${after}`, async ({ page }) => {
    const view = LANGUAGE;
    await signIn(page, view.user, 'users-save-waits.rb');
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await openLanguageTab(page, view, id);
    await expect(await languageField(page, 'es')).toHaveValue(saved);
    await (await languageField(page, 'es')).fill('lobo');
    if (after === 'a reopen') {
      await closeSettings(page);
      await openLanguageTab(page, view, id);
    } else {
      await (await languageField(page, 'en')).fill('hound');
    }
    await expect(await languageField(page, 'es')).toHaveValue('lobo');
    await closeSettings(page);
    await view.save(page);
    await expect.poll(() => savedSpanish(page, view, id), { timeout: 20_000 }).toBe('lobo');
  });
}
