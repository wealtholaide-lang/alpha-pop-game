# Build Alpha Pop! as an APK

The Android project is already fully wired into this repo under `android/`.
You just need to build it with the Android SDK installed.

## One-time prerequisites

| Tool | Install | Notes |
|------|---------|-------|
| **JDK 17** | `brew install openjdk@17` / [Adoptium](https://adoptium.net) | `JAVA_HOME` must point to it |
| **Android Studio** | [developer.android.com](https://developer.android.com/studio) | Installs SDK, emulator, Gradle |
| **Android SDK 34** | SDK Manager → Android 14.0 (API 34) | `minSdk=23`, `targetSdk=34` |

## Build steps

```bash
# 1  Build the web bundle (already done once, re-run when you change code)
npm run build

# 2  Copy the web assets into the native project
npx cap sync android

# 3  Build a debug APK (runs in ~30 s, output at android/app/build/outputs/apk/debug/)
cd android && ./gradlew assembleDebug

# ── OR for a release APK (needs keystore — see below) ──
cd android && ./gradlew assembleRelease
```

The **debug APK** is immediately installable on any Android device via
`adb install android/app/build/outputs/apk/debug/app-debug.apk`.

## Signing a release APK (for Play Store)

1. Generate a keystore once:
   ```bash
   keytool -genkeypair -v -storetype PKCS12 \
     -keystore android/release-key.jks -alias alphapop \
     -keyalg RSA -keysize 2048 -validity 10000 \
     -storepass YOUR_PASSWORD
   ```

2. Add a `signingConfigs` block inside `android/app/build.gradle`:
   ```groovy
   android {
       signingConfigs {
           release {
               storeFile file('../release-key.jks')
               storePassword 'YOUR_PASSWORD'
               keyAlias 'alphapop'
               keyPassword 'YOUR_PASSWORD'
           }
       }
       buildTypes {
           release {
               signingConfig signingConfigs.release
               minifyEnabled true
               proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
           }
       }
   }
   ```

3. Then:
   ```bash
   cd android && ./gradlew assembleRelease
   ```
   Output: `android/app/build/outputs/apk/release/app-release.apk`

## Quick shortcut (if you have Android Studio open)

File → Open → select the `android/` folder → green Run ▶ button.

## Changing the app icon

Replace `android/app/src/main/res/drawable/ic_launcher_foreground.png`
with a 512 × 512 PNG (transparent background, same pink-bubble style),
then re-run `npx cap sync android`.
