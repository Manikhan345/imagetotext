# Image to Text

Free image to text (OCR) site. Static HTML built from `src/` by `build.mjs`. The reading happens in the visitor's browser with Tesseract.js.

## Folders

- `config.json` Site settings (name, URL, owner, email, menus). The admin panel edits this file.
- `src/layout.html` Shared header, footer and head tags for every page.
- `src/pages/*.html` One file per page. The block at the top holds the page's path, title, description, date and schema.
- `src/admin.html` The admin panel (becomes /admin).
- `public/` Files copied as they are: CSS, JS, images, favicon and the language files in `public/lang/`.
- `api/config.js` Admin API. Saves config.json to GitHub.
- `build.mjs` Builds the site into `dist/`. Vercel runs it on every deploy.

## Deploy on Vercel

1. Upload this folder to a new GitHub repo (for example `Manikhan345/image-to-text`).
2. In Vercel, click Add New Project and import the repo. Leave Framework as "Other". The settings come from `vercel.json`.
3. In Project Settings, Environment Variables, add:
   - `ADMIN_PASSWORD` a strong password for /admin
   - `GITHUB_TOKEN` a fine-grained GitHub token with Contents: Read and write, on this repo only
   - `GITHUB_REPO` for example `Manikhan345/image-to-text`
   - `GITHUB_BRANCH` only if your branch is not `main`
4. Deploy. Then open `/admin`, log in, and set the Site URL to your real address (your vercel.app address now, your own domain later).

## Change the site name or domain

Open `/admin`, change Site name or Site URL, and click Save and publish. Every page updates in about a minute.
