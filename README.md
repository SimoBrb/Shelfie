# Biblioteca

PWA personale per catalogare i libri: scansione ISBN, libreria, stato di lettura, voti e recensioni.
Nessun backend: i dati stanno nel browser del telefono (IndexedDB).

## Struttura
index.html · style.css · app.js · sw.js · manifest.webmanifest · icons/ · .nojekyll

## Pubblicazione su GitHub Pages
1. Crea un repository (es. `biblioteca`) e carica tutto il contenuto di questa cartella nella radice.
2. Settings → Pages → Source: "Deploy from a branch" → branch `main`, cartella `/ (root)` → Save.
3. Dopo ~1 minuto l'app è su `https://TUOUSER.github.io/biblioteca/`.

## Installazione su Android
Apri l'indirizzo con Chrome, menu ⋮ → "Installa app" (o "Aggiungi a schermata Home"). Consenti la camera alla prima scansione.

## Aggiornamenti
Dopo un push, apri l'app due volte (la prima scarica la nuova versione, la seconda la usa). Se cambi la lista dei file in `sw.js`, incrementa `V`.

## Backup
Pulsante "Backup" → "Esporta backup" salva un file JSON; lo stesso menu lo reimporta.
