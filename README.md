# PixConvert Studio

PixConvert Studio ek image aur PDF converter project hai. Is repository me do parts hain:

- Flask web app: browser me image conversion, PDF tools, PDF viewer, aur DOCX preview.
- Android app: Kotlin + WebView app jo `PixConvert.html` ko load karta hai aur native file picker/download support deta hai.

## App Screenshots

| Convert | PDF Tools | Saved Files |
| --- | --- | --- |
| ![Convert screen](docs/images/screenshot-01.jpeg) | ![PDF tools screen](docs/images/screenshot-02.jpeg) | ![Saved files screen](docs/images/screenshot-03.jpeg) |

| Android Picker | PDF Viewer | Remove Pages |
| --- | --- | --- |
| ![Android picker](docs/images/screenshot-04.jpeg) | ![PDF viewer](docs/images/screenshot-05.jpeg) | ![Remove pages](docs/images/screenshot-06.jpeg) |

| Merge PDFs | Password Tools | Extra Preview |
| --- | --- | --- |
| ![Merge PDFs](docs/images/screenshot-07.jpeg) | ![Password tools](docs/images/screenshot-08.jpeg) | ![Extra preview](docs/images/screenshot-09.jpeg) |

## Main Features

- Image convert: JPEG, JPG, PNG, WEBP, AVIF, BMP, PDF output.
- Quality control: image quality slider.
- Resize: custom width/height with aspect-ratio lock.
- Batch files: multiple images can be selected and converted.
- Image to PDF: multiple images ko single PDF me convert karna.
- PDF to image: selected PDF pages ko image files me export karna.
- PDF viewer: app ke andar PDF preview.
- PDF remove pages: pages select karke edited PDF banana.
- PDF merge: multiple PDFs ko ek PDF me combine karna.
- Password tools: PDF password set/unlock flow.
- Saved files: converted files ko open, share, rename, delete karna.

## Project Structure

```text
Applications/
├── app.py
├── requirements.txt
├── README.md
├── .gitignore
├── templates/
│   └── index.html
├── static/
│   ├── app.js
│   ├── style.css
│   └── manifest.webmanifest
├── docs/
│   └── images/
│       ├── screenshot-01.jpeg
│       └── ...
└── AndroidImageConverter/
    ├── build.gradle.kts
    ├── settings.gradle.kts
    ├── gradlew / gradlew.bat
    ├── app/
    │   ├── build.gradle.kts
    │   └── src/main/
    │       ├── AndroidManifest.xml
    │       ├── assets/
    │       │   ├── PixConvert.html
    │       │   └── __pixconvert_check__.js
    │       ├── java/com/kp/imageconverter/
    │       │   ├── MainActivity.kt
    │       │   └── SavedImagesActivity.kt
    │       └── res/
    │           ├── layout/
    │           ├── drawable/
    │           ├── values/
    │           └── xml/
    └── README.md
```

## Important Files

- `app.py`: Flask backend. Image conversion, PDF merge/extract, PDF-to-image, image-to-PDF, DOCX preview routes yahin hain.
- `templates/index.html`: Flask web UI ka main HTML.
- `static/style.css`: Flask web UI styling.
- `static/app.js`: Flask web UI interactions, tab switching, download handling, document previews.
- `AndroidImageConverter/app/src/main/assets/PixConvert.html`: Android app ka main mobile UI. WebView isi file ko load karta hai.
- `AndroidImageConverter/app/src/main/java/com/kp/imageconverter/MainActivity.kt`: WebView setup, Android picker, camera/gallery/files, download bridge, saved files bridge.
- `AndroidImageConverter/app/src/main/java/com/kp/imageconverter/SavedImagesActivity.kt`: saved files list/open/share/rename/delete support.
- `docs/images/`: README screenshots.

## Run Flask Web App

Requirements install karo:

```powershell
pip install -r requirements.txt
```

Server start karo:

```powershell
python app.py
```

Browser me open karo:

```text
http://127.0.0.1:5000
```

## Flask Routes

- `GET /`: home page.
- `POST /convert`: uploaded image ko selected format me convert karta hai.
- `POST /pdf/image-to-pdf`: multiple images ko PDF me convert karta hai.
- `POST /pdf/to-images`: PDF pages ko PNG images ZIP me export karta hai.
- `POST /pdf/merge`: multiple PDFs merge karta hai.
- `POST /pdf/extract`: selected pages extract karta hai.
- `POST /viewer/docx`: DOCX ko HTML preview me render karta hai.

## Android App Run Karna

1. Android Studio open karo.
2. `AndroidImageConverter` folder open karo.
3. Gradle sync complete hone do.
4. Phone/emulator select karo.
5. Run button press karo.

APK command se build karna ho:

```powershell
cd AndroidImageConverter
.\gradlew.bat assembleDebug
```

Debug APK output:

```text
AndroidImageConverter/app/build/outputs/apk/debug/app-debug.apk
```

Release build:

```powershell
cd AndroidImageConverter
.\gradlew.bat assembleRelease
```

## Android WebView Flow

1. `MainActivity.kt` WebView create karta hai.
2. WebView `file:///android_asset/PixConvert.html` load karta hai.
3. `PixConvert.html` UI, tabs, conversion logic, PDF tools aur saved screen handle karta hai.
4. JavaScript Android bridge call karta hai:
   - `AndroidPicker`: camera/gallery/files open karne ke liye.
   - `AndroidDownloader`: save/open/share/rename/delete ke liye.
5. Android native code selected files ko WebView me wapas pass karta hai.

## Git Ignore Policy

Repository me source code aur useful assets rakhe gaye hain. Ye files intentionally ignore hain:

- Android build folders: `AndroidImageConverter/build/`, `AndroidImageConverter/app/build/`
- Gradle cache: `AndroidImageConverter/.gradle/`
- Keystore/private files: `*.jks`, `keystore.properties`
- Local config: `local.properties`, `.env`
- Logs: `*.log`
- IDE files: `.idea/`, `.vscode/`, `*.iml`
- Python cache: `__pycache__/`, `*.pyc`

## Common Issues

- Flask dependency error: `pip install -r requirements.txt` dobara run karo.
- Android Gradle sync error: Android Studio me Gradle JDK set karo aur sync retry karo.
- PDF viewer blank: internet connection check karo, kyunki PDF.js CDN se load hota hai.
- Saved files empty: pehle conversion output save/download karo, phir Saved tab refresh karo.

## Repository

GitHub:

```text
https://github.com/Rajkamalprocoder2000/pixconverter-
```
