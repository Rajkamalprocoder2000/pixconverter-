# Android Image Converter

Native Android app (Kotlin) to convert images into different formats.

## Features
- Pick multiple images from gallery/files (`image/*`)
- Batch convert all selected images in one tap
- Save output into `Pictures/ImageConverter`
- Optional ZIP package saved in `Downloads/ImageConverter`
- Output formats:
  - JPG
  - PNG
  - WEBP
  - WEBP Lossy (Android 11+)
  - WEBP Lossless (Android 11+)
- Quality control (1 to 100)

## Input support
Input decoding uses Android system decoders, so most common formats work (JPEG, PNG, WEBP, HEIF/HEIC, BMP, GIF first frame, etc. based on device support).

## Open in Android Studio
1. Open folder: `AndroidImageConverter`
2. Let Gradle sync
3. Run on Android phone/emulator (API 24+)

## Build APK
1. `Build` -> `Build Bundle(s) / APK(s)` -> `Build APK(s)`
2. Install generated APK on Android device

## Signed Release (APK/AAB)
1. Create your release keystore (example):
   `keytool -genkeypair -v -keystore release-keystore.jks -alias imageconverter -keyalg RSA -keysize 2048 -validity 10000`
2. Copy `keystore.properties.example` to `keystore.properties`
3. Fill values in `keystore.properties`:
   - `storeFile` = path of your `.jks` file (relative to project root or absolute path)
   - `storePassword`, `keyAlias`, `keyPassword`
4. Build signed release artifacts:
   - Signed APK: `.\gradlew.bat assembleRelease`
   - Signed AAB: `.\gradlew.bat bundleRelease`
5. Output locations:
   - APK: `app/build/outputs/apk/release/`
   - AAB: `app/build/outputs/bundle/release/`
