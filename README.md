# Alpha Pop! 🎈

A fast, juicy alphabet-popping game for kids.

## Play in the browser

```bash
npm install
npm run dev
```

## Build an Android APK

See **[BUILD_APK.md](BUILD_APK.md)** for the full step-by-step.

The one-liner summary (once the Android SDK is installed):

```bash
npm run build && npx cap sync android && (cd android && ./gradlew assembleDebug)
# → android/app/build/outputs/apk/debug/app-debug.apk
```
