# PixConvert Studio

PixConvert Studio is an image and PDF utility project with:

- A Flask web app for image conversion, PDF merge/extract, PDF-to-image, image-to-PDF, PDF preview, and DOCX preview.
- An Android WebView app that packages a mobile-first PixConvert interface with native picker/download support.

## Run the Flask App

```powershell
pip install -r requirements.txt
python app.py
```

Open `http://127.0.0.1:5000`.

## Android App

Open `AndroidImageConverter` in Android Studio, sync Gradle, then run on a device or emulator.

The main Android UI is in:

```text
AndroidImageConverter/app/src/main/assets/PixConvert.html
```

## Notes

Local logs, Android build output, keystore files, and IDE files are intentionally ignored.
