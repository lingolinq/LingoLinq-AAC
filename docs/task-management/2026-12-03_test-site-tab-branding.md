# Distinguish Dev and Staging browser tabs

## Scope

Use different Chrome tab titles and favicons on the Dev and Staging public hosts. Keep the production tab, in-app mark, manifest and Home Screen icons unchanged. Do not change the promotion workflow.

## Diagnosis

- `app/views/layouts/application.html.erb` declares the same tab favicon and unqualified title for every host.
- `app/frontend/app/controllers/application.js` sets `document.title` again during navigation, so a server-only title edit is insufficient.
- `.github/workflows/deploy-cloudrun.yml` documents that all three run with `RAILS_ENV=production`; Dev and Staging share the runtime default host secret. Match the actual request hostname instead.

## Implementation and validation

- The Rails layout uses the exact request host to select the preview-only favicon and append a tab label. The same label is exposed to Ember via the HTML root so client navigation can preserve it without a second host table.
- The SVGs use the first two paths from `public/images/LL_Logo_Line_Bright.svg` and add legible D/S badges. The existing production PNG, Home Screen icon links, and manifest are unchanged.
- Focused check: the pre-change markup failed the new host contract; the updated markup passed. A Node harness executed the exact updated Ember title method with a DOM stub: Dev, Staging, production, lookalike hostname, unrelated hostname and localhost passed for both a board title and reset. Both SVGs parsed. Not a Rails render or live Chrome check.
- After the usual rollout, open all three sites in Chrome, check the letter and title on first load, open a test board, and confirm the nonproduction title stays labeled. No deploy or live browser test performed.
