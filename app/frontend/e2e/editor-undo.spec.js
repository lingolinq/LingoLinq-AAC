// Board editor Undo and Redo change what Save stores (docs/task-management/2026-12-06_editor-undo-save.md).
// Before the fix, Modern brought an undone label edit straight back (its shift observer relabels the
// buttons from board.buttons, which undo did not put back), and an undone CLEARED label made Save drop
// the button. In Basic, find_button (utils/edit_manager.js) writes board.buttons' label onto the button
// it returns, with the same result. LOCAL dev stack only; users are synthetic.
// Seed first:  DB_USER=... bin/rails runner app/frontend/e2e/support/users-save-waits.rb
// Run:         cd app/frontend && npx playwright test --project=editor-undo

const { test, expect } = require('@playwright/test');
const { assertLocalStack, signIn } = require('./support/local-session');

test.beforeAll(assertLocalStack);

const VIEWS = [
  {
    name: 'Modern',
    user: 'e2e_save_waits_modern',
    async openEdit(page) {
      await page.goto(`/${this.user}/board-detail/save-waits/edit`);
      await expect(page.locator('.md-board-edit-session')).toBeVisible({ timeout: 60_000 });
      await expect(page.locator(this.button(4))).toBeVisible({ timeout: 90_000 });
    },
    button: (id) => `.md-board-detail-symbol-card[data-id="${id}"]`,
    label: (id) => `.md-board-detail-symbol-card[data-id="${id}"] input.md-board-detail-symbol-card__label-input`,
    async undo(page) {
      const toggle = page.locator('[data-bd-action="toggle_right_panel"]');
      if ((await toggle.getAttribute('aria-expanded')) !== 'true') { await toggle.click(); }
      await page.locator('[data-bd-action="undo_edit"]:visible').first().click();
    },
    async redo(page) {
      await page.locator('[data-bd-action="redo_edit"]:visible').first().click();
    },
    async save(page) {
      await page.locator('.md-board-edit-session button', { hasText: /^\s*Save\s*$/ }).first().click();
      const confirm = page.locator('.modal', { hasText: /save your changes/i });
      await expect(confirm).toBeVisible({ timeout: 10_000 });
      await confirm.getByRole('button', { name: 'Save', exact: true }).click();
    },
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
    label: (id) => `.button[data-id="${id}"] input.button-label`,
    async undo(page) {
      await page.locator('button:visible', { hasText: /^\s*More\s*$/ }).first().click();
      await page.locator('a[role="menuitem"]:visible', { hasText: /^\s*Undo\s*$/ }).first().click();
    },
    async redo(page) {
      await page.locator('button:visible', { hasText: /^\s*More\s*$/ }).first().click();
      await page.locator('a[role="menuitem"]:visible', { hasText: /^\s*Redo\s*$/ }).first().click();
    },
    async save(page) {
      await page.locator('button.btn-primary', { hasText: /^\s*Save\s*$/ }).first().click();
    },
  },
];

async function savedLabel(page, view) {
  return page.evaluate(async (key) => {
    const res = await window.persistence.ajax(`/api/v1/boards/${key}`, { type: 'GET' });
    const btn = (res.board.buttons || []).find((b) => String(b.id) === '4');
    return btn ? (btn.label || '') : 'button missing';
  }, `${view.user}/save-waits`);
}

async function editLabel(page, view, typed) {
  // In Modern, an edit made right after edit mode opens left the undo history empty (cause not traced;
  // docs/task-management/2026-12-06_editor-undo-save.md). Let the page settle first, as a person would.
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  const field = page.locator(view.label(4));
  await field.click();
  await field.fill(typed);
  await field.press('Enter');
  await expect.poll(() => page.evaluate(() => window.editManager.get('history').length)).toBe(1);
}

for (const view of VIEWS) {
  for (const typed of ['dogx', '']) {
    test(`${view.name}: Undo of a label changed to "${typed}" is what Save stores`, async ({ page }) => {
      await signIn(page, view.user, 'users-save-waits.rb');
      await view.openEdit(page);
      await editLabel(page, view, typed);
      await view.undo(page);
      await expect(page.locator(view.label(4))).toHaveValue('dog');
      await view.save(page);
      await expect.poll(() => savedLabel(page, view), { timeout: 20_000 }).toBe('dog');
    });
  }

  // Looking a button up writes its label again from board.buttons (edit_manager.js find_button), and going
  // into and out of its label field looks it up, so the undone edit must not come back then either.
  test(`${view.name}: the label stays undone after going back into its field`, async ({ page }) => {
    await signIn(page, view.user, 'users-save-waits.rb');
    await view.openEdit(page);
    await editLabel(page, view, 'dogx');
    await view.undo(page);
    await expect(page.locator(view.label(4))).toHaveValue('dog');
    await page.locator(view.label(4)).click();
    await page.locator(view.label(1)).click();
    await page.waitForTimeout(500);
    await expect(page.locator(view.label(4))).toHaveValue('dog');
    await view.save(page);
    await expect.poll(() => savedLabel(page, view), { timeout: 20_000 }).toBe('dog');
  });

  test(`${view.name}: Redo after Undo is what Save stores`, async ({ page }) => {
    await signIn(page, view.user, 'users-save-waits.rb');
    await view.openEdit(page);
    await editLabel(page, view, 'dogx');
    await view.undo(page);
    await expect(page.locator(view.label(4))).toHaveValue('dog');
    await view.redo(page);
    await expect(page.locator(view.label(4))).toHaveValue('dogx');
    await view.save(page);
    await expect.poll(() => savedLabel(page, view), { timeout: 20_000 }).toBe('dogx');
  });
}

// Button Settings writes to the button on the board as it goes, so Undo used to keep the change (color, Hide) or
// leave its first keystroke (docs/task-management/2026-12-11_button-settings-undo.md). One Undo now takes back
// everything done in one visit to the dialog.
async function settingsTab(page, name) {
  await page.locator('[role="dialog"] a:visible', { hasText: new RegExp(`^\\s*${name}\\s*$`) }).first().click();
}
const SETTINGS_EDITS = {
  async label(page) {
    await settingsTab(page, 'General');
    await page.locator('#label:visible').click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('wolf', { delay: 50 });
  },
  async 'speak text'(page) {
    await settingsTab(page, 'Sound');
    await page.locator('#vocalization:visible').click();
    await page.keyboard.type('woof', { delay: 50 });
  },
  async color(page, view) {
    if (view.name === 'Modern') {
      await settingsTab(page, 'Color');
      await page.locator('.md-bs-color__swatch:visible').nth(3).click();
    } else {
      await settingsTab(page, 'General');
      await page.locator('#fill:visible').fill('rgb(255, 0, 0)');
    }
  },
  async hide(page) {
    await page.locator('#button_settings button:visible', { hasText: 'Hide this Button' }).click();
  },
};

// Button 4 in the editor, or as saved: only what the edits above change.
const asEdited = (page) => page.evaluate(() => {
  const btn = [].concat(...window.editManager.controller.get('ordered_buttons')).find((b) => String(b.id) === '4');
  const get = (key) => (btn.get ? btn.get(key) : btn[key]);
  return { label: get('label'), speak: get('vocalization') || null, color: get('background_color') || null, hidden: !!get('hidden') };
});
const asSaved = (page, view) => page.evaluate(async (key) => {
  const res = await window.persistence.ajax(`/api/v1/boards/${key}`, { type: 'GET' });
  const btn = (res.board.buttons || []).find((b) => String(b.id) === '4') || {};
  return { label: btn.label, speak: btn.vocalization || null, color: btn.background_color || null, hidden: !!btn.hidden };
}, `${view.user}/save-waits`);

for (const view of VIEWS) {
  for (const name of Object.keys(SETTINGS_EDITS)) {
    test(`${view.name}: one Undo takes back a ${name} changed in Button Settings`, async ({ page }) => {
      await signIn(page, view.user, 'users-save-waits.rb');
      await view.openEdit(page);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1500);
      const before = await asEdited(page);
      expect(before).toEqual(await asSaved(page, view));
      // anywhere on the tile but its label field
      await page.locator(view.button(4)).click({ position: view.name === 'Modern' ? { x: 12, y: 12 } : { x: 40, y: 200 } });
      await expect(page.locator('#image_upload')).toBeAttached({ timeout: 20_000 });
      await page.waitForTimeout(500);
      await SETTINGS_EDITS[name](page, view);
      const close = page.locator('.modal.in button.la-modal-close, .modal.in button[aria-label="Close"]').first();
      if (await close.count()) { await close.click(); }
      await expect(page.locator('#image_upload')).toHaveCount(0, { timeout: 20_000 });
      expect(await asEdited(page)).not.toEqual(before);
      await view.undo(page);
      await expect.poll(() => asEdited(page)).toEqual(before);
      expect(await page.evaluate(() => window.editManager.get('history').length)).toBe(0);
      await view.save(page);
      await page.waitForTimeout(3000);
      expect(await asSaved(page, view)).toEqual(before);
    });
  }
}

// Undo's copies of the buttons left out what Button Settings and the level preview keep on them until Save.
async function pick(page, id, option) {
  await page.locator(`button#${id}:visible`).click();
  await page.locator('.bound-select--open [role="option"]', { hasText: option }).first().click();
}
const savedButtons = (page, view) => page.evaluate(async (key) => {
  const res = await window.persistence.ajax(`/api/v1/boards/${key}`, { type: 'GET' });
  return (res.board.buttons || []).map((b) => ({ id: b.id, hidden: !!b.hidden, levels: b.level_modifications || null }));
}, `${view.user}/save-waits`);

for (const view of VIEWS.filter((v) => v.name === 'Modern')) {
  for (const undo of [true, false]) {
    test(`${view.name}: painting a level${undo ? ', then Undo,' : ''} hides nothing else`, async ({ page }) => {
      await signIn(page, view.user, 'users-save-waits.rb');
      await view.openEdit(page);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1500);
      const panel = page.locator('[data-bd-action="toggle_right_panel"]');
      if ((await panel.getAttribute('aria-expanded')) !== 'true') { await panel.click(); }
      await page.locator('.md-board-edit-right-panel__section-toggle:has([data-section="button-levels"])').click();
      await page.locator('button:visible', { hasText: 'Add Levels to Buttons' }).click();
      await page.waitForTimeout(500);
      await page.locator(view.button(2)).click({ position: { x: 60, y: 200 } });
      await expect.poll(() => page.evaluate(() => window.editManager.get('history').length)).toBe(1);
      if (undo) { await view.undo(page); }
      await view.save(page);
      await page.waitForTimeout(3000);
      const saved = await savedButtons(page, view);
      expect(saved.filter((b) => b.hidden)).toEqual([]);
      expect(saved.map((b) => !!b.levels)).toEqual([false, !undo, false, false]);
    });
  }
}

for (const view of VIEWS) {
  test(`${view.name}: Undo keeps another button's unsaved level`, async ({ page }) => {
    await signIn(page, view.user, 'users-save-waits.rb');
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await page.locator(view.button(3)).click({ position: view.name === 'Modern' ? { x: 12, y: 12 } : { x: 40, y: 200 } });
    await expect(page.locator('#image_upload')).toBeAttached({ timeout: 20_000 });
    await settingsTab(page, 'Extras');
    await pick(page, 'levels', /Basic Level/);
    await pick(page, 'hidden_level', /^\s*3 /);
    await page.locator('.modal.in button.la-modal-close, .modal.in button[aria-label="Close"]').first().click();
    await expect(page.locator('#image_upload')).toHaveCount(0, { timeout: 20_000 });
    const field = page.locator(view.label(1));
    await field.click();
    await field.fill('kiwi');
    await field.press('Enter');
    await expect.poll(() => page.evaluate(() => window.editManager.get('history').length)).toBe(2);
    await view.undo(page);
    await expect(page.locator(view.label(1))).toHaveValue('apple');
    await view.save(page);
    await page.waitForTimeout(3000);
    expect((await savedButtons(page, view)).find((b) => b.id === 3).levels).toEqual({ pre: { hidden: true }, 3: { hidden: false } });
  });
}

// Opening Button Settings leaves its level form on the button (components/button-settings.js didInsertElement), and
// Save rebuilt the button's levels from that form (utils/edit_manager.js process_for_saving), so a level painted or
// removed after the dialog closed was undone at Save (docs/task-management/2026-12-11_level-form-after-button-settings.md).
async function openAndCloseSettings(page, view, id) {
  await page.locator(view.button(id)).click({ position: view.name === 'Modern' ? { x: 12, y: 12 } : { x: 40, y: 200 } });
  await expect(page.locator('#image_upload')).toBeAttached({ timeout: 20_000 });
  await page.waitForTimeout(500);
  await page.locator('.modal.in button.la-modal-close, .modal.in button[aria-label="Close"]').first().click();
  await expect(page.locator('#image_upload')).toHaveCount(0, { timeout: 20_000 });
}
async function levelsPanel(page) {
  const panel = page.locator('[data-bd-action="toggle_right_panel"]');
  if ((await panel.getAttribute('aria-expanded')) !== 'true') { await panel.click(); }
  const remove = page.locator('button:visible', { hasText: 'Remove level rules' });
  const add = page.locator('button:visible', { hasText: 'Add Levels to Buttons' });
  if (!(await add.count()) && !(await remove.count())) {
    await page.locator('.md-board-edit-right-panel__section-toggle:has([data-section="button-levels"])').click();
  }
}
// Modern: the right panel's "Add Levels to Buttons" (level 1). Basic: Paint > Level Modifications, "Un-Hide" at level 3.
async function paintLevel(page, view, id) {
  if (view.name === 'Modern') {
    await levelsPanel(page);
    await page.locator('button:visible', { hasText: 'Add Levels to Buttons' }).click();
    await page.waitForTimeout(500);
    await page.locator(view.button(id)).click({ position: { x: 60, y: 200 } });
    return { pre: { hidden: true }, 1: { hidden: false } };
  }
  await page.locator('button:visible', { hasText: /^\s*Paint\s*$/ }).first().click();
  // The item sits at the foot of a long menu that Playwright never reports as stable; the click is the item's own handler.
  await page.locator('a[role="menuitem"]', { hasText: 'Level Modifications' }).first().dispatchEvent('click');
  await pick(page, 'paint_type', 'Un-Hide the Button');
  await pick(page, 'paint_level', /^\s*3 /);
  await page.locator('.modal.in a.btn-primary', { hasText: 'Paint' }).click();
  await page.waitForTimeout(500);
  await page.locator(view.button(id)).click({ position: { x: 40, y: 200 } });
  return { pre: { hidden: true }, 3: { hidden: false } };
}

for (const view of VIEWS) {
  test(`${view.name}: a level painted after Button Settings is what Save stores`, async ({ page }) => {
    await signIn(page, view.user, 'users-save-waits.rb');
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await openAndCloseSettings(page, view, 2);
    const painted = await paintLevel(page, view, 2);
    await expect.poll(() => page.evaluate(() => window.editManager.get('history').length)).toBeGreaterThan(0);
    await view.save(page);
    await page.waitForTimeout(3000);
    expect((await savedButtons(page, view)).find((b) => b.id === 2).levels).toEqual(painted);
  });
}

for (const view of VIEWS.filter((v) => v.name === 'Modern')) {
  test(`${view.name}: levels removed after Button Settings stay removed at Save`, async ({ page }) => {
    await signIn(page, view.user, 'users-save-waits.rb');
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    const painted = await paintLevel(page, view, 2);
    await view.save(page);
    await page.waitForTimeout(3000);
    expect((await savedButtons(page, view)).find((b) => b.id === 2).levels).toEqual(painted);
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await openAndCloseSettings(page, view, 2);
    await levelsPanel(page);
    await page.locator('button:visible', { hasText: 'Remove level rules' }).click();
    await view.save(page);
    await page.waitForTimeout(3000);
    expect((await savedButtons(page, view)).find((b) => b.id === 2).levels).toEqual(null);
  });
}

for (const view of VIEWS.filter((v) => v.name === 'Modern')) {
  test(`${view.name}: "Remove level rules" also removes a level chosen in Button Settings`, async ({ page }) => {
    await signIn(page, view.user, 'users-save-waits.rb');
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    // The tool shows only while a button on the board has saved levels.
    await paintLevel(page, view, 3);
    await view.save(page);
    await page.waitForTimeout(3000);
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await page.locator(view.button(2)).click({ position: { x: 12, y: 12 } });
    await expect(page.locator('#image_upload')).toBeAttached({ timeout: 20_000 });
    await settingsTab(page, 'Extras');
    await pick(page, 'levels', /Basic Level/);
    await pick(page, 'hidden_level', /^\s*3 /);
    await page.locator('.modal.in button.la-modal-close, .modal.in button[aria-label="Close"]').first().click();
    await expect(page.locator('#image_upload')).toHaveCount(0, { timeout: 20_000 });
    await levelsPanel(page);
    await page.locator('button:visible', { hasText: 'Remove level rules' }).click();
    await view.save(page);
    await page.waitForTimeout(3000);
    expect((await savedButtons(page, view)).map((b) => b.levels)).toEqual([null, null, null, null]);
  });
}

// Save added a level chosen in Button Settings without removing the old one, and the app uses the lowest
// (docs/task-management/2026-12-11_level-form-after-button-settings.md, "Already on develop").
async function chooseLevel(page, view, id, level) {
  await page.locator(view.button(id)).click({ position: view.name === 'Modern' ? { x: 12, y: 12 } : { x: 40, y: 200 } });
  await expect(page.locator('#image_upload')).toBeAttached({ timeout: 20_000 });
  await settingsTab(page, 'Extras');
  if (!(await page.locator('button#hidden_level:visible').count())) { await pick(page, 'levels', /Basic Level/); }
  await pick(page, 'hidden_level', new RegExp(`^\\s*${level} `));
  await page.locator('.modal.in button.la-modal-close, .modal.in button[aria-label="Close"]').first().click();
  await expect(page.locator('#image_upload')).toHaveCount(0, { timeout: 20_000 });
}

for (const view of VIEWS) {
  test(`${view.name}: raising a level in Button Settings moves it`, async ({ page }) => {
    await signIn(page, view.user, 'users-save-waits.rb');
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await chooseLevel(page, view, 2, 3);
    await view.save(page);
    await page.waitForTimeout(3000);
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await chooseLevel(page, view, 2, 5);
    await view.save(page);
    await page.waitForTimeout(3000);
    expect((await savedButtons(page, view)).find((b) => b.id === 2).levels).toEqual({ pre: { hidden: true }, 5: { hidden: false } });
  });
}

for (const view of VIEWS.filter((v) => v.name === 'Basic')) {
  test(`${view.name}: a stashed button replaces the tile it is applied to`, async ({ page }) => {
    await signIn(page, view.user, 'users-save-waits.rb');
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await chooseLevel(page, view, 2, 3);
    await view.save(page);
    await page.waitForTimeout(3000);
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await page.locator(view.button(1)).click({ position: { x: 40, y: 200 } });
    await expect(page.locator('#image_upload')).toBeAttached({ timeout: 20_000 });
    await settingsTab(page, 'General');
    await page.locator('[role="dialog"] button:visible', { hasText: 'Copy to Stash' }).click();
    await page.locator('.modal.in button.la-modal-close, .modal.in button[aria-label="Close"]').first().click();
    await expect(page.locator('#image_upload')).toHaveCount(0, { timeout: 20_000 });
    // Edit mode's More menu > Button Stash (templates/application.hbs openButtonStash).
    await page.evaluate(() => window.LingoLinq.appState.controller.send('openButtonStash'));
    await page.locator('.stash_button_container').last().click();
    await page.locator(view.button(2)).click({ position: { x: 40, y: 200 } });
    await expect.poll(() => page.evaluate(() => window.editManager.controller.get('model.finding_target'))).toBeFalsy();
    await view.save(page);
    await page.waitForTimeout(3000);
    const saved = (await savedButtons(page, view)).find((b) => b.id === 2);
    expect(saved.levels).toEqual(null);
    expect(await savedLabelOf(page, view, 2)).toEqual('apple');
  });

  test(`${view.name}: Clear in Button Settings works on a button with a level`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await signIn(page, view.user, 'users-save-waits.rb');
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await chooseLevel(page, view, 2, 3);
    await view.save(page);
    await page.waitForTimeout(3000);
    await view.openEdit(page);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    await page.locator(view.button(2)).click({ position: { x: 40, y: 200 } });
    await expect(page.locator('#image_upload')).toBeAttached({ timeout: 20_000 });
    await settingsTab(page, 'General');
    await page.locator('[role="dialog"] button:visible', { hasText: /^\s*Clear\s*$/ }).click();
    await page.locator('button.ll-confirm-btn--danger').click();
    await expect(page.locator('#image_upload')).toHaveCount(0, { timeout: 20_000 });
    expect(errors).toEqual([]);
  });
}

const savedLabelOf = (page, view, id) => page.evaluate(async ({ key, id }) => {
  const res = await window.persistence.ajax(`/api/v1/boards/${key}`, { type: 'GET' });
  const btn = (res.board.buttons || []).find((b) => String(b.id) === String(id));
  return btn ? btn.label : 'button missing';
}, { key: `${view.user}/save-waits`, id });
