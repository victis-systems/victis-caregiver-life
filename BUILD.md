# Building Caregiver Life for Android

The Android app lives in `android-app/`. It wraps the web app (`index.html` and `js/` in the repo root) with [Capacitor](https://capacitorjs.com) 8. Each build copies the web app into the Android project; nothing is prebuilt or minified.

| | |
| --- | --- |
| App ID (package name) | `systems.victis.caregiverlife` |
| Target and compile SDK | Android 16 (API 36) |
| Minimum Android version | 7.0 (API 24) |
| Permissions | `INTERNET` (Report a bug only, when the person taps Send), `CAMERA` (only while scanning hand-off codes) |

## What you need

- Node.js 22 or newer
- JDK 21
- Android Studio, or the Android SDK command-line tools with API 36 installed

## Build a debug APK

```
cd android-app
npm ci
npm run sync
cd android
./gradlew assembleDebug
```

On Windows, type `gradlew.bat` instead of `./gradlew`.

The APK is at `android-app/android/app/build/outputs/apk/debug/app-debug.apk`. Run `npm run sync` again whenever `index.html`, `js/` or `lib/` changes.

## On a computer

Open `index.html` in any browser. Everything works offline. To move a log between a phone and the computer, use Hand off: save a file on one and open it under Receive on the other, or receive from pictures of the codes.

## Checks on every pull request

- **Tests**: `npm run vendor:check` (the QR libraries match their pinned versions), `npm test` (the core in Node, including the shift write-up and a check that nothing but the Report a bug kit calls the network) and `npm run test:browser` (Playwright at phone width; every request to the internet is blocked and fails the test, and Report a bug's test fakes the intake with `page.route`).
- **Android debug build**: builds a debug APK and an unsigned release bundle, checks the permissions against `android-app/allowed-permissions.txt` (the camera, and internet only for Report a bug), then opens the APK on a silent emulator (`-noaudio`) to check the page loads and Back sends the app to the background. The APK, a screenshot and the log are attached to the run.
- **F-Droid check**: `.github/fdroid/fdroid-check.py`, the Victis F-Droid standard (`.github/fdroid/F-DROID.md`).

## Icons

`node scripts/make-icons.mjs` draws `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, the launcher PNGs and the F-Droid icon and feature graphic, with no image libraries. The adaptive launcher icon's vectors are in `android-app/android/app/src/main/res/drawable/`.

## F-Droid listing

F-Droid reads the listing from `fastlane/metadata/android/en-US/`. Each release needs a `changelogs/<versionCode>.txt` and a git tag such as `v1.0.0`, because F-Droid builds from the tag. The only network use is Report a bug. The internet permission is optional and is only ever used to send a bug report you write. Nothing else in the app goes online, and your data stays on your phone. The bug intake isn't open source, so the listing keeps a short NON-FREE NETWORK SERVICES section for it, and the recipe keeps `AntiFeatures: NonFreeNet`.

## Signed release

Signing is yours to do. Never commit the keystore or its passwords: `*.jks`, `*.keystore` and `keystore.properties` are ignored by git. Put `storeFile`, `storePassword`, `keyAlias` and `keyPassword` in `android-app/android/keystore.properties` on your own machine, then run `./gradlew assembleRelease` (or `bundleRelease`).
