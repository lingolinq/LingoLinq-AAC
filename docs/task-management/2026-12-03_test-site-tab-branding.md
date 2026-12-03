# Distinguish Dev and Staging browser tabs

## Scope

Use different Chrome tab titles and favicons on the Dev and Staging public hosts. Keep the production tab, in-app mark, manifest and Home Screen icons unchanged. Do not change the promotion workflow.

## Diagnosis

- `app/views/layouts/application.html.erb` declares the same tab favicon and unqualified title for every host.
- `app/frontend/app/controllers/application.js` sets `document.title` again during navigation, so a server-only title edit is insufficient.
- `.github/workflows/deploy-cloudrun.yml` documents that all three run with `RAILS_ENV=production`; Dev and Staging share the runtime default host secret. Match the actual request hostname instead.
