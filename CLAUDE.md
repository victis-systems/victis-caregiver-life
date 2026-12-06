# Caregiver Life

Caregiver Life is a free Victis Life app (package `systems.victis.caregiverlife`) for families sharing the care of someone. One log per person holds medicines (scheduled times or only when needed, with a minimum gap), doses given, missed or refused, notes, symptoms, mood, questions and appointments. The log moves between family phones with no server: QR codes shown on screen and scanned with the camera, a printed hand-off sheet with the codes on it, or a file, optionally locked with a word. The one paid part is the optional "Hand-off note" (brain feature `care.handoff`), paid with AI blocks, unless the person turns on Help teach the Victis AI.

## Rules

- **Android first, F-Droid first.** The same `index.html` also works in a browser on a computer.
- **No Google at all.** No Google libraries, services, fonts or sign-in. The only Google thing allowed is plain YouTube links (the Learn list), which Derek wants in every app.
- **No trackers.** No analytics, no crash reporters, no accounts, no cloud sync.
- **Apache-2.0, and no GPL, LGPL or AGPL code or libraries.** The only libraries are `lib/qrcode.js` (qrcode-generator, MIT) and `lib/jsQR.js` (jsqr, Apache-2.0), copied from pinned npm versions by `npm run vendor`; `npm run vendor:check` fails if they drift.
- **Care notes stay on the phones.** The only network calls are the AI block's (`/api/key`, `/api/wallet`, `/api/wallet/redeem`, `/api/ai/care.handoff`, `DELETE /api/key`, `DELETE /api/ai/teach` on `https://systems-api.victis.systems`), and only after a tap (or, for a delete of what was taught that couldn't reach the server, at the next AI call or app start). The AI sheet shows every word that goes. `H.text(h, { anonymous: true })` holds no names (the person's, the family's, the doctor's), no places, phone numbers, rides or About card; a test checks this.
- **AI blocks only, unless the person turns on Help teach the Victis AI.** Derek, 2026-12-06: "No free AI calls on any app unless they allow us to teach the brain with it" and "an opt-in is 3 cents. And it's a one-time opt-in." The switch is on the More tab, off by default, stored only on the phone (localStorage `victis.teachBrain` = "1"). Only when it's on does `care.handoff` send `teach: true` (js/core/brain.js); the text sent and the note are then kept on the brain up to 365 days under an anonymous hash of the AI key with only the day, and the first such note gets the one-time 3¢ free start (300,000 credits, never refilled). Turning it off calls `DELETE /api/ai/teach` (pending flag `victis.teachForgetPending` when offline, retried on the next AI call or app start). Never send `teach` for any other reason. Doctor Visit Life shares this core but its feature is noTeach on the brain and it has no switch.
- **Free stays free.** Logging, hand-offs, printing, the About card and backups never need AI blocks or the internet.
- **Not medical advice.** The app records what the family notes and never decides doses. The brain's `care.handoff` prompt (victis-systems repo, `cloudflare/worker/src/prompts.js`) never diagnoses, names causes, or suggests treatment or medicine changes.
- **Hand-off format** (`js/core/sync.js`): parts read `VCL1:<sid>:<i>:<n>:<how>:<base64url>`, 480 characters each, at most 60. Squeezed with deflate-raw; locked with AES-GCM and a PBKDF2 key from the lowercased word. Merges match by id, the newer `updatedAt` wins, deletes travel as tombstones for 60 days. Change the version tag if the format changes.
- **F-Droid.** `.github/fdroid/ai-blocks` declares the AI block. `full_description.txt` must keep its NON-FREE NETWORK SERVICES section. Never mention Derek's past employer anywhere user-facing.
- **Emulator only, silent.** Test in the emulator with `-noaudio`; never wait on a physical phone.
- **Secrets never go in the repo** (keystores, passwords, `local.properties`, AI keys). Backups leave the AI key out unless asked.
- **Test data is made up.** Never put a real person's health notes in tests or screenshots.
- **Private until after February.** Don't make the repo public before then.

## Layout

- `index.html`: the page and its styles. `js/app.js`: the screens (Today, Log, Hand off, More), the QR slideshow, the scanner and the sheets.
- `js/core/`: the Victis Care core, shared with Doctor Visit Life. `util.js`, `store.js` (localStorage, backup and restore), `log.js` (entries, medicines), `summary.js`, `ice.js` (the About card), `brain.js` (AI key, wallet, `ask`), and Caregiver's own `care.js` (people, medicine schedules, today's doses, double-dose checks, appointments), `sync.js` (hand-off packets, QR parts, lock word, merge), `handoff.js` (the attention list, the printed sheet, the plain text the AI gets) and `qr.js` (draw, read pictures, camera).
- `android-app/`: Capacitor 8 wrapper. `PrintPlugin` (Android's print screen), `SaveFilePlugin` (downloads go to Android's "Save to" screen). `CapacitorHttp` is on so the AI call works from the app. `web-extra/victis-android.js` calls `window.caregiverBack` for Back. Permissions: `INTERNET` and `CAMERA` (only while scanning).
- `scripts/make-icons.mjs`: draws every icon PNG (a white heart with two hand-off arrows) with no image libraries. The launcher vectors in `res/drawable/` use the same numbers.
- `tests/`: `npm test` runs the core tests in Node; `npm run test:browser` runs Playwright at phone width with every outside request blocked, including a hand-off between two browser pages by locked file and by pictures of the codes.
