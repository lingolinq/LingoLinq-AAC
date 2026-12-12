// A picture picked by web address whose upload from the device fails (mobile #3 F3): the app asks
// the server to fetch it (services/content-grabbers.js ask_server_to_fetch), and when that fails
// too the button says "Picture not saved" with Try again (components/auto-symbol-status).
// LOCAL dev stack only.
//
// Users: the synthetic save-waits users (e2e/support/users-save-waits.rb). Run the seed first:
//   DB_USER=... bin/rails runner app/frontend/e2e/support/users-save-waits.rb
// Run:
//   cd app/frontend && npx playwright test --project=web-picture-fetch
//
// The picture is dropped onto the button as a web address. The proxy that reads the picture for the
// device upload is answered here, and the browser's POST to the bucket is always failed: that failed
// upload is where this starts. The request asking the server to fetch the picture goes to the real
// local Rails (images_controller.rb update), except where a test fails it on purpose.

const { test, expect } = require('@playwright/test');
const { assertLocalStack, signIn } = require('./support/local-session');

test.beforeAll(assertLocalStack);

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// A web address the server does not store yet, new for every test. A PNG: an SVG never takes the
// device upload, the server always fetches it to sanitize it (uploadable.rb requires_server_sanitized_upload?).
function pictureAddress() {
  const base = process.env.E2E_BASE_URL || 'http://localhost:8184';
  return `${base}/images/LL_Logo_Bright.png?f3=${Date.now()}`;
}

// The device's upload always fails; fetchGate.fail makes the server-fetch request fail too.
async function controlNetwork(page) {
  const net = { bucketPosts: 0, serverFetches: 0, failServerFetch: false };
  await page.route(/amazonaws\.com/, (route) => {
    if (route.request().method() !== 'POST') { return route.continue(); }
    net.bucketPosts++;
    return route.abort('failed');
  });
  await page.route(/\/api\/v1\/search\/proxy/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ data: PNG_DATA_URL }),
  }));
  await page.route(/\/api\/v1\/images\/[^/?]+(\?|$)/, (route) => {
    if (route.request().method() !== 'PUT') { return route.continue(); }
    net.serverFetches++;
    return net.failServerFetch ? route.abort('failed') : route.continue();
  });
  return net;
}

const VIEWS = [
  {
    name: 'Modern',
    user: 'e2e_save_waits_modern',
    async openEdit(page) {
      await page.goto(`/${this.user}/board-detail/save-waits/edit`);
      await expect(page.locator('.md-board-edit-session'), 'the board did not open in edit mode').toBeVisible({ timeout: 60_000 });
      await expect(page.locator(this.button(1))).toBeVisible({ timeout: 90_000 });
    },
    button: (id) => `.md-board-detail-symbol-card[data-id="${id}"]`,
  },
  {
    name: 'Basic',
    user: 'e2e_save_waits_basic',
    async openEdit(page) {
      await page.goto(`/${this.user}/board/save-waits`);
      // The user's home board opens in speak mode on a fresh sign-in; leave it, then Edit Board.
      const editBoard = page.locator('a:visible', { hasText: 'Edit Board' });
      await expect.poll(async () => (await editBoard.count()) || (await page.evaluate(() => !!window.LingoLinq.appState.get('speak_mode'))),
        { timeout: 60_000 }).toBeTruthy();
      if (!(await editBoard.count())) {
        await page.locator('#identity_button').click();
        await page.locator('.dropdown-menu a', { hasText: 'Exit Speak Mode' }).click();
      }
      await editBoard.first().click();
      await expect(page.locator('button.btn-primary', { hasText: /^\s*Save\s*$/ })).toBeVisible({ timeout: 60_000 });
      await expect(page.locator(this.button(1))).toBeVisible({ timeout: 90_000 });
    },
    button: (id) => `.button[data-id="${id}"]`,
  },
];

// Drops the web address onto the button, as dragging a picture from another page does. Looked up
// and fired in one step: Basic redraws its buttons just after entering edit mode.
async function dropAddress(page, view, id, address) {
  await page.locator(view.button(id)).waitFor();
  const created = page.waitForResponse((res) => /\/api\/v1\/images(\?|$)/.test(res.url()) && res.request().method() === 'POST');
  await page.evaluate(([selector, url]) => {
    const el = document.querySelector(selector);
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/uri-list', url);
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  }, [view.button(id), address]);
  const json = await (await created).json();
  return json.image.id;
}

// The picture as the server has it.
function savedImage(page, imageId) {
  return page.evaluate(async (id) => {
    const res = await window.persistence.ajax(`/api/v1/images/${id}`, { type: 'GET' });
    return { url: res.image.url || null, pending: !!res.image.pending };
  }, imageId);
}

for (const view of VIEWS) {
  test.describe(`${view.name}: a picture by web address whose upload fails`, () => {
    test.describe.configure({ timeout: 180_000 });

    test.beforeEach(async ({ page }) => {
      await signIn(page, view.user, 'users-save-waits.rb');
    });

    test('the server fetches it, and the button keeps the picture', async ({ page }) => {
      const net = await controlNetwork(page);
      const address = pictureAddress();
      await view.openEdit(page);
      const imageId = await dropAddress(page, view, 1, address);
      await expect.poll(() => net.serverFetches, { timeout: 30_000 }).toBe(1);
      expect(net.bucketPosts, 'the device upload was tried first').toBeGreaterThan(0);
      await expect.poll(() => savedImage(page, imageId), { timeout: 30_000 }).toEqual({ url: address, pending: false });
      await expect(page.locator(`${view.button(1)} img.symbol`)).toHaveAttribute('src', address);
      await expect(page.locator(`${view.button(1)} .auto-symbol-status`)).toHaveCount(0);
    });

    test('when the server cannot be reached either, the button says so, and Try again saves it', async ({ page }) => {
      const net = await controlNetwork(page);
      net.failServerFetch = true;
      const address = pictureAddress();
      await view.openEdit(page);
      const imageId = await dropAddress(page, view, 1, address);
      const notice = page.locator(`${view.button(1)} .auto-symbol-status`);
      await expect(notice).toContainText('Picture not saved', { timeout: 30_000 });
      // Sent once more by the ajax layer itself after no answer (utils/extras.js), not again by the app.
      expect(net.serverFetches, 'one request and the ajax layer\'s resend').toBe(2);
      expect((await savedImage(page, imageId)).url, 'not saved on the server').toBeNull();

      net.failServerFetch = false;
      await notice.getByRole('button', { name: 'Try Again' }).click();
      await expect(notice).toHaveCount(0, { timeout: 30_000 });
      expect(net.serverFetches).toBe(3);
      expect(await savedImage(page, imageId)).toEqual({ url: address, pending: false });
      await expect(page.locator('.modal-dialog:visible'), 'Try again does not open button settings').toHaveCount(0);
    });
  });
}
