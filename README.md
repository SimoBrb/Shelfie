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

## Google Books API key (strongly recommended)
Without a key Google Books throttles requests and many books are not found.
1. console.cloud.google.com → create a project → APIs & Services → Library → enable "Books API".
2. Credentials → Create credentials → API key. Restrict it: HTTP referrers `https://YOURUSER.github.io/*` and API restriction "Books API".
3. In the app: Settings → paste the key → Save key → "Retry books that weren't found".
The key is stored only in the phone's browser, never in the repository.

## Backup
Settings → "Export backup" → "Export backup" saves a JSON file; the same screen imports it back.
