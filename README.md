# Library

Personal PWA to catalog your books: ISBN scanning, library view, reading status, ratings and reviews.
No backend: your data lives in the phone's browser (IndexedDB).

## Structure
index.html · style.css · app.js · sw.js · manifest.webmanifest · icons/ · .nojekyll

## Publishing on GitHub Pages
1. Create a repository (e.g. `library`) and upload the contents of this folder to its root.
2. Settings → Pages → Source: "Deploy from a branch" → branch `main`, folder `/ (root)` → Save.
3. After about a minute the app is live at `https://YOURUSER.github.io/library/`.

## Installing on Android
Open the URL in Chrome, then menu ⋮ → "Install app" (or "Add to Home screen"). Allow camera access on the first scan.

## Updates
After a push, open the app twice (the first launch downloads the new version, the second uses it). If you change the file list in `sw.js`, bump `V`.

## Backup
"Backup" button → "Export backup" saves a JSON file; the same menu imports it back.
