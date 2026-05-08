package com.kp.imageconverter

import android.app.Activity
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.encryption.AccessPermission
import com.tom_roush.pdfbox.pdmodel.encryption.StandardProtectionPolicy
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Locale

class MainActivity : AppCompatActivity() {
    companion object {
        private const val ASSET_URL = "file:///android_asset/PixConvert.html"
        private const val STATE_PENDING_CAMERA_URI = "pending_camera_uri"
        private const val STATE_PENDING_CAMERA_PATH = "pending_camera_path"
        private const val PREFS_NAME = "pixconvert_prefs"
        private const val PREF_PENDING_CAMERA_URI = "pref_pending_camera_uri"
        private const val PREF_PENDING_CAMERA_PATH = "pref_pending_camera_path"
        private const val PREF_PENDING_NATIVE_PAYLOAD = "pref_pending_native_payload"
        private const val PREF_PICKER_TARGET = "pref_picker_target"
        private const val PREF_CONVERT_QUEUE_PATHS = "pref_convert_queue_paths"
        private const val PREF_PDF_IMAGE_QUEUE_PATHS = "pref_pdf_image_queue_paths"
    }

    private lateinit var webView: WebView
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var pendingCameraPath: String? = null
    private var pendingNativeUris: List<Uri> = emptyList()
    private var pageReady = false

    private val cameraCapture =
        registerForActivityResult(ActivityResultContracts.TakePicture()) { success ->
            val uri = pendingCameraUri
            val path = pendingCameraPath
            pendingCameraUri = null
            pendingCameraPath = null
            clearPersistedPendingCameraState()
            if (success) {
                if (!path.isNullOrBlank() && File(path).exists()) {
                    dispatchCapturedFileToWeb(File(path))
                } else if (uri != null) {
                    dispatchSelectedFilesToWeb(listOf(uri))
                }
            }
        }

    private val galleryPicker =
        registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
            if (uris.isNotEmpty()) dispatchSelectedFilesToWeb(uris)
        }

    private val pdfPicker =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri != null) {
                persistReadPermission(uri)
                dispatchSelectedFilesToWeb(listOf(uri))
            }
        }

    private val pdfsPicker =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            if (uris.isNotEmpty()) {
                uris.forEach(::persistReadPermission)
                dispatchSelectedFilesToWeb(uris)
            }
        }

    private val filesPicker =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            if (uris.isNotEmpty()) {
                uris.forEach(::persistReadPermission)
                dispatchSelectedFilesToWeb(uris)
            }
        }

    private val filePicker =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = fileChooserCallback ?: return@registerForActivityResult
            val uris = collectChooserUris(result.resultCode, result.data)
            callback.onReceiveValue(uris)
            fileChooserCallback = null
            pendingCameraUri = null
            pendingCameraPath = null
            clearPersistedPendingCameraState()
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        PDFBoxResourceLoader.init(applicationContext)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        pendingCameraUri = savedInstanceState
            ?.getString(STATE_PENDING_CAMERA_URI)
            ?.let(Uri::parse)
            ?: getPersistedPendingCameraUri()
        pendingCameraPath = savedInstanceState
            ?.getString(STATE_PENDING_CAMERA_PATH)
            ?: getPersistedPendingCameraPath()
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            databaseEnabled = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            mediaPlaybackRequiresUserGesture = false
        }

        webView.addJavascriptInterface(AndroidDownloader(), "AndroidDownloader")
        webView.addJavascriptInterface(AndroidPicker(), "AndroidPicker")
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback
                return try {
                    filePicker.launch(buildChooserIntent(fileChooserParams))
                    true
                } catch (_: Exception) {
                    fileChooserCallback = null
                    pendingCameraUri = null
                    pendingCameraPath = null
                    clearPersistedPendingCameraState()
                    false
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                return false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pageReady = true
                flushPendingNativeUris()
            }
        }

        if (savedInstanceState == null) {
            webView.loadUrl(ASSET_URL)
        } else {
            webView.restoreState(savedInstanceState)
            if (webView.url.isNullOrBlank()) {
                webView.loadUrl(ASSET_URL)
            }
        }

        handleIncomingIntent(intent)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        webView.saveState(outState)
        pendingCameraUri?.toString()?.let { outState.putString(STATE_PENDING_CAMERA_URI, it) }
        pendingCameraPath?.let { outState.putString(STATE_PENDING_CAMERA_PATH, it) }
        super.onSaveInstanceState(outState)
    }

    override fun onResume() {
        super.onResume()
        if (this::webView.isInitialized && webView.url.isNullOrBlank()) {
            webView.loadUrl(ASSET_URL)
        }
        restoreCapturedImageIfNeeded()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun buildChooserIntent(params: WebChromeClient.FileChooserParams?): Intent {
        val acceptTypes = params?.acceptTypes.orEmpty().filter { it.isNotBlank() }
        val allowsMultiple = params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
        val wantsCapture = params?.isCaptureEnabled == true
        val acceptsImagesOnly = acceptTypes.isEmpty() || acceptTypes.all { it.startsWith("image/") }

        if (wantsCapture && acceptsImagesOnly) {
            val cameraFile = createCameraTempFile()
            val cameraUri = FileProvider.getUriForFile(
                this,
                "${packageName}.fileprovider",
                cameraFile
            )
            pendingCameraUri = cameraUri
            pendingCameraPath = cameraFile.absolutePath
            persistPendingCameraState(cameraUri, cameraFile.absolutePath)
            return Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, cameraUri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            }
        }

        pendingCameraUri = null
        pendingCameraPath = null
        return Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = resolveMimeType(acceptTypes)
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowsMultiple)
            if (acceptTypes.size > 1) {
                putExtra(Intent.EXTRA_MIME_TYPES, acceptTypes.distinct().toTypedArray())
            }
        }
    }

    private fun collectChooserUris(resultCode: Int, data: Intent?): Array<Uri>? {
        if (resultCode != Activity.RESULT_OK) return null

        val uris = mutableListOf<Uri>()
        data?.data?.let(uris::add)
        data?.clipData?.let { clip ->
            for (index in 0 until clip.itemCount) {
                clip.getItemAt(index).uri?.let(uris::add)
            }
        }
        if (uris.isEmpty()) {
            pendingCameraUri?.let(uris::add)
        }
        uris.forEach(::persistReadPermission)
        return uris.distinct().takeIf { it.isNotEmpty() }?.toTypedArray()
    }

    private fun persistReadPermission(uri: Uri) {
        try {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: Exception) {
        }
    }

    private fun resolveMimeType(acceptTypes: List<String>): String {
        if (acceptTypes.isEmpty()) return "*/*"
        if (acceptTypes.size == 1) return normalizeAcceptType(acceptTypes.first())
        val normalized = acceptTypes.map(::normalizeAcceptType)
        val topLevel = normalized.map { it.substringBefore('/') }.distinct()
        return if (topLevel.size == 1) "${topLevel.first()}/*" else "*/*"
    }

    private fun normalizeAcceptType(value: String): String {
        val trimmed = value.trim().lowercase(Locale.US)
        if (trimmed.startsWith(".")) {
            return MimeTypeMap.getSingleton()
                .getMimeTypeFromExtension(trimmed.removePrefix("."))
                ?: "*/*"
        }
        return trimmed.ifBlank { "*/*" }
    }

    private fun createCameraTempFile(): File {
        val dir = File(cacheDir, "captured").apply { mkdirs() }
        return File.createTempFile("pixconvert_", ".jpg", dir)
    }

    private fun handleIncomingIntent(incomingIntent: Intent?) {
        if (incomingIntent == null) return

        val pdfUris = when (incomingIntent.action) {
            Intent.ACTION_VIEW -> listOfNotNull(incomingIntent.data)
            Intent.ACTION_SEND -> listOfNotNull(getIntentStreamUri(incomingIntent))
            Intent.ACTION_SEND_MULTIPLE -> getIntentStreamUris(incomingIntent)
            else -> emptyList()
        }.filter(::isPdfUri)

        if (pdfUris.isEmpty()) return

        setCurrentPickerTarget("pdf-viewer")
        pdfUris.forEach(::persistReadPermission)
        dispatchSelectedFilesToWeb(pdfUris)
    }

    private fun isPdfUri(uri: Uri): Boolean {
        val mimeType = contentResolver.getType(uri)?.lowercase(Locale.US)
        if (mimeType == "application/pdf") return true

        val name = queryDisplayName(uri)?.lowercase(Locale.US)
        return name?.endsWith(".pdf") == true
    }

    @Suppress("DEPRECATION")
    private fun getIntentStreamUri(incomingIntent: Intent): Uri? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            incomingIntent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            incomingIntent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
    }

    @Suppress("DEPRECATION")
    private fun getIntentStreamUris(incomingIntent: Intent): List<Uri> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            incomingIntent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
        } else {
            incomingIntent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
        }
    }

    override fun onBackPressed() {
        if (this::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    inner class AndroidDownloader {
        @JavascriptInterface
        fun saveFile(dataUrl: String, filename: String, mimeType: String) {
            Thread {
                val saved = saveDataUrlToDownloads(dataUrl, filename, mimeType)
                runOnUiThread {
                    val message = if (saved != null) {
                        webView.evaluateJavascript("loadSavedFiles()", null)
                        "Saved to Downloads/ImageConverter"
                    } else {
                        "Save failed"
                    }
                    Toast.makeText(this@MainActivity, message, Toast.LENGTH_SHORT).show()
                }
            }.start()
        }

        @JavascriptInterface
        fun saveImageToGallery(dataUrl: String, filename: String, mimeType: String) {
            Thread {
                val saved = saveDataUrlToPictures(dataUrl, filename, mimeType)
                runOnUiThread {
                    val message = if (saved != null) {
                        webView.evaluateJavascript("loadSavedFiles()", null)
                        "Saved to Pictures/ImageConverter"
                    } else {
                        "Save failed"
                    }
                    Toast.makeText(this@MainActivity, message, Toast.LENGTH_SHORT).show()
                }
            }.start()
        }

        @JavascriptInterface
        fun listSavedFiles(): String = buildSavedFilesJson()

        @JavascriptInterface
        fun shareSavedFile(uriString: String, mimeType: String) {
            val uri = Uri.parse(uriString)
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType.ifBlank { "*/*" }
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(shareIntent, "Share via"))
        }

        @JavascriptInterface
        fun openSavedFile(uriString: String, mimeType: String) {
            val uri = Uri.parse(uriString)
            val openIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mimeType.ifBlank { "*/*" })
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(openIntent, "Open with"))
        }

        @JavascriptInterface
        fun deleteSavedFile(uriString: String): Boolean {
            return try {
                contentResolver.delete(Uri.parse(uriString), null, null) > 0
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun renameSavedFile(uriString: String, nextName: String): String {
            val uri = Uri.parse(uriString)
            val currentName = queryDisplayName(uri) ?: return ""
            val updatedName = buildRenamedDisplayName(currentName, nextName)
            if (updatedName == currentName) return currentName
            return try {
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, updatedName)
                }
                val changed = contentResolver.update(uri, values, null, null)
                if (changed > 0) updatedName else ""
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun protectPdfFile(dataUrl: String, filename: String, userPassword: String, ownerPassword: String) {
            Thread {
                val result = runCatching {
                    val trimmedUserPassword = userPassword.trim()
                    require(trimmedUserPassword.isNotEmpty()) { "Password required" }
                    protectPdfInDownloads(dataUrl, filename, trimmedUserPassword, ownerPassword.trim())
                }
                runOnUiThread {
                    val payload = JSONObject().apply {
                        put("action", "protect")
                        put("success", result.isSuccess)
                        put(
                            "message",
                            if (result.isSuccess) {
                                "Password set ho gaya. File Downloads/ImageConverter me save hui."
                            } else {
                                result.exceptionOrNull()?.message ?: "PDF password set nahi ho paaya."
                            }
                        )
                    }.toString()
                    if (result.isSuccess) {
                        webView.evaluateJavascript("loadSavedFiles()", null)
                    }
                    webView.evaluateJavascript(
                        "window.onNativePdfPasswordResult && window.onNativePdfPasswordResult($payload)",
                        null
                    )
                    Toast.makeText(this@MainActivity, JSONObject(payload).optString("message"), Toast.LENGTH_SHORT).show()
                }
            }.start()
        }

        @JavascriptInterface
        fun removePdfPassword(dataUrl: String, filename: String, currentPassword: String) {
            Thread {
                val result = runCatching {
                    val trimmedPassword = currentPassword.trim()
                    require(trimmedPassword.isNotEmpty()) { "Current password required" }
                    unlockPdfInDownloads(dataUrl, filename, trimmedPassword)
                }
                runOnUiThread {
                    val payload = JSONObject().apply {
                        put("action", "unlock")
                        put("success", result.isSuccess)
                        put(
                            "message",
                            if (result.isSuccess) {
                                "Password remove ho gaya. File Downloads/ImageConverter me save hui."
                            } else {
                                result.exceptionOrNull()?.message ?: "PDF unlock nahi ho paaya."
                            }
                        )
                    }.toString()
                    if (result.isSuccess) {
                        webView.evaluateJavascript("loadSavedFiles()", null)
                    }
                    webView.evaluateJavascript(
                        "window.onNativePdfPasswordResult && window.onNativePdfPasswordResult($payload)",
                        null
                    )
                    Toast.makeText(this@MainActivity, JSONObject(payload).optString("message"), Toast.LENGTH_SHORT).show()
                }
            }.start()
        }
    }

    inner class AndroidPicker {
        @JavascriptInterface
        fun pickCamera() {
            runOnUiThread {
                val cameraFile = createCameraTempFile()
                val cameraUri = FileProvider.getUriForFile(
                    this@MainActivity,
                    "${packageName}.fileprovider",
                    cameraFile
                )
                pendingCameraUri = cameraUri
                pendingCameraPath = cameraFile.absolutePath
                persistPendingCameraState(cameraUri, cameraFile.absolutePath)
                cameraCapture.launch(cameraUri)
            }
        }

        @JavascriptInterface
        fun notifyReady() {
            runOnUiThread {
                pageReady = true
                flushPendingNativeUris()
                restoreCapturedImageIfNeeded()
            }
        }

        @JavascriptInterface
        fun consumePendingFiles(): String {
            val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            val pendingPayload = prefs.getString(PREF_PENDING_NATIVE_PAYLOAD, "") ?: ""
            if (getCurrentPickerTarget() == "files") {
                val queuePayload = buildConvertQueuePayload()
                return mergePayloadArrays(queuePayload, pendingPayload)
            }
            if (getCurrentPickerTarget() == "pdf-img-files") {
                val queuePayload = buildPdfImageQueuePayload()
                return mergePayloadArrays(queuePayload, pendingPayload)
            }
            return pendingPayload
        }

        @JavascriptInterface
        fun clearSessionFiles() {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .remove(PREF_PENDING_NATIVE_PAYLOAD)
                .commit()
        }

        @JavascriptInterface
        fun setPickerTarget(target: String) {
            setCurrentPickerTarget(target)
        }

        @JavascriptInterface
        fun getPickerTarget(): String = getCurrentPickerTarget()

        @JavascriptInterface
        fun setSessionValue(key: String, value: String) {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putString("session_$key", value)
                .commit()
        }

        @JavascriptInterface
        fun getSessionValue(key: String): String {
            return getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .getString("session_$key", "") ?: ""
        }

        @JavascriptInterface
        fun removeSessionValue(key: String) {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .remove("session_$key")
                .commit()
        }

        @JavascriptInterface
        fun getPdfImageQueuePayload(): String {
            return buildPdfImageQueuePayload()
        }

        @JavascriptInterface
        fun getConvertQueuePayload(): String {
            return buildConvertQueuePayload()
        }

        @JavascriptInterface
        fun syncConvertQueueNames(namesJson: String) {
            syncManagedQueueNames(
                namesJson = namesJson,
                readPaths = ::readConvertQueuePaths,
                writePaths = ::writeConvertQueuePaths,
                clearQueue = ::clearConvertQueueFiles,
                deleteManagedFile = ::deleteConvertQueueFileIfManaged
            )
        }

        @JavascriptInterface
        fun syncPdfImageQueueNames(namesJson: String) {
            syncManagedQueueNames(
                namesJson = namesJson,
                readPaths = ::readPdfImageQueuePaths,
                writePaths = ::writePdfImageQueuePaths,
                clearQueue = ::clearPdfImageQueueFiles,
                deleteManagedFile = ::deletePdfImageQueueFileIfManaged
            )
        }

        @JavascriptInterface
        fun clearConvertQueue() {
            clearConvertQueueFiles()
        }

        @JavascriptInterface
        fun clearPdfImageQueue() {
            clearPdfImageQueueFiles()
        }

        @JavascriptInterface
        fun pickGallery() {
            runOnUiThread {
                galleryPicker.launch("image/*")
            }
        }

        @JavascriptInterface
        fun pickPdf() {
            runOnUiThread {
                pdfPicker.launch(arrayOf("application/pdf"))
            }
        }

        @JavascriptInterface
        fun pickPdfs() {
            runOnUiThread {
                pdfsPicker.launch(arrayOf("application/pdf"))
            }
        }

        @JavascriptInterface
        fun pickFiles() {
            runOnUiThread {
                filesPicker.launch(arrayOf("image/*", "application/pdf"))
            }
        }
    }

    private fun saveDataUrlToDownloads(dataUrl: String, filename: String, mimeType: String): Uri? {
        return saveDataUrl(
            dataUrl = dataUrl,
            filename = filename,
            mimeType = mimeType,
            collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            } else {
                MediaStore.Files.getContentUri("external")
            },
            relativePath = Environment.DIRECTORY_DOWNLOADS + "/ImageConverter",
            displayNameKey = MediaStore.MediaColumns.DISPLAY_NAME,
            mimeTypeKey = MediaStore.MediaColumns.MIME_TYPE,
            pendingKey = MediaStore.MediaColumns.IS_PENDING
        )
    }

    private fun saveBytesToDownloads(bytes: ByteArray, filename: String, mimeType: String): Uri? {
        return saveBytes(
            bytes = bytes,
            filename = filename,
            mimeType = mimeType,
            collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            } else {
                MediaStore.Files.getContentUri("external")
            },
            relativePath = Environment.DIRECTORY_DOWNLOADS + "/ImageConverter",
            displayNameKey = MediaStore.MediaColumns.DISPLAY_NAME,
            mimeTypeKey = MediaStore.MediaColumns.MIME_TYPE,
            pendingKey = MediaStore.MediaColumns.IS_PENDING
        )
    }

    private fun saveDataUrlToPictures(dataUrl: String, filename: String, mimeType: String): Uri? {
        return saveDataUrl(
            dataUrl = dataUrl,
            filename = filename,
            mimeType = mimeType,
            collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            } else {
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            },
            relativePath = Environment.DIRECTORY_PICTURES + "/ImageConverter",
            displayNameKey = MediaStore.Images.Media.DISPLAY_NAME,
            mimeTypeKey = MediaStore.Images.Media.MIME_TYPE,
            pendingKey = MediaStore.Images.Media.IS_PENDING
        )
    }

    private fun saveDataUrl(
        dataUrl: String,
        filename: String,
        mimeType: String,
        collection: Uri,
        relativePath: String,
        displayNameKey: String,
        mimeTypeKey: String,
        pendingKey: String
    ): Uri? {
        val parts = dataUrl.split(",", limit = 2)
        if (parts.size != 2) return null
        val bytes = android.util.Base64.decode(parts[1], android.util.Base64.DEFAULT)
        return saveBytes(
            bytes = bytes,
            filename = filename,
            mimeType = mimeType,
            collection = collection,
            relativePath = relativePath,
            displayNameKey = displayNameKey,
            mimeTypeKey = mimeTypeKey,
            pendingKey = pendingKey
        )
    }

    private fun saveBytes(
        bytes: ByteArray,
        filename: String,
        mimeType: String,
        collection: Uri,
        relativePath: String,
        displayNameKey: String,
        mimeTypeKey: String,
        pendingKey: String
    ): Uri? {
        val safeName = filename.ifBlank { "pixconvert-${System.currentTimeMillis()}" }
        val values = ContentValues().apply {
            put(displayNameKey, safeName)
            put(mimeTypeKey, mimeType.ifBlank { guessMimeType(safeName) })
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath)
                put(pendingKey, 1)
            }
        }
        val item = contentResolver.insert(collection, values) ?: return null
        return try {
            contentResolver.openOutputStream(item)?.use { it.write(bytes) }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val update = ContentValues().apply { put(pendingKey, 0) }
                contentResolver.update(item, update, null, null)
            }
            item
        } catch (_: Exception) {
            contentResolver.delete(item, null, null)
            null
        }
    }

    private fun protectPdfInDownloads(
        dataUrl: String,
        filename: String,
        userPassword: String,
        ownerPassword: String
    ): Uri? {
        val sourceBytes = decodeDataUrlBytes(dataUrl)
        val outputBytes = ByteArrayOutputStream()
        PDDocument.load(sourceBytes).use { document ->
            val policy = StandardProtectionPolicy(
                ownerPassword.ifBlank { userPassword },
                userPassword,
                AccessPermission()
            ).apply {
                encryptionKeyLength = 256
            }
            document.protect(policy)
            document.save(outputBytes)
        }
        return saveBytesToDownloads(
            bytes = outputBytes.toByteArray(),
            filename = buildPdfPasswordOutputName(filename, "_locked"),
            mimeType = "application/pdf"
        )
    }

    private fun unlockPdfInDownloads(
        dataUrl: String,
        filename: String,
        currentPassword: String
    ): Uri? {
        val sourceBytes = decodeDataUrlBytes(dataUrl)
        val outputBytes = ByteArrayOutputStream()
        PDDocument.load(sourceBytes, currentPassword).use { document ->
            document.isAllSecurityToBeRemoved = true
            document.save(outputBytes)
        }
        return saveBytesToDownloads(
            bytes = outputBytes.toByteArray(),
            filename = buildPdfPasswordOutputName(filename, "_unlocked"),
            mimeType = "application/pdf"
        )
    }

    private fun decodeDataUrlBytes(dataUrl: String): ByteArray {
        val parts = dataUrl.split(",", limit = 2)
        require(parts.size == 2) { "Invalid PDF data" }
        return android.util.Base64.decode(parts[1], android.util.Base64.DEFAULT)
    }

    private fun buildPdfPasswordOutputName(filename: String, suffix: String): String {
        val cleanName = filename.ifBlank { "pdf_${System.currentTimeMillis()}.pdf" }
        val baseName = cleanName.substringBeforeLast('.', cleanName)
        return "${baseName}${suffix}.pdf"
    }

    private fun dispatchSelectedFilesToWeb(uris: List<Uri>) {
        val payload = JSONArray()
        val currentTarget = getCurrentPickerTarget()
        uris.forEach { uri ->
            val descriptor = when (currentTarget) {
                "pdf-img-files" -> {
                persistPdfImageQueueUri(uri)?.let(::buildWebFileDescriptor)
                }
                "files" -> {
                    persistConvertQueueUri(uri)?.let(::buildWebFileDescriptor)
                }
                else -> {
                    buildWebFileDescriptor(uri)
                }
            }
            descriptor?.let {
                payload.put(descriptor)
            }
        }
        if (payload.length() == 0) return
        persistPendingNativePayload(payload.toString())
        if (!pageReady) {
            pendingNativeUris = pendingNativeUris + uris
            return
        }
        runOnUiThread {
            webView.evaluateJavascript("window.receivePendingNativeFiles && window.receivePendingNativeFiles()", null)
        }
    }

    private fun flushPendingNativeUris() {
        if (!pageReady || pendingNativeUris.isEmpty()) return
        val uris = pendingNativeUris
        pendingNativeUris = emptyList()
        dispatchSelectedFilesToWeb(uris)
    }

    private fun restoreCapturedImageIfNeeded() {
        val path = pendingCameraPath
        if (!path.isNullOrBlank()) {
            val file = File(path)
            if (file.exists() && file.length() > 0L) {
                pendingCameraUri = null
                pendingCameraPath = null
                clearPersistedPendingCameraState()
                dispatchCapturedFileToWeb(file)
                return
            }
        }
        val uri = pendingCameraUri ?: return
        val size = queryContentSize(uri)
        if (size > 0L) {
            pendingCameraUri = null
            pendingCameraPath = null
            clearPersistedPendingCameraState()
            dispatchSelectedFilesToWeb(listOf(uri))
        }
    }

    private fun dispatchCapturedFileToWeb(file: File) {
        val sourceFile = when (getCurrentPickerTarget()) {
            "pdf-img-files" -> persistPdfImageQueueFile(file) ?: file
            "files" -> persistConvertQueueFile(file) ?: file
            else -> file
        }
        buildWebFileDescriptor(sourceFile)?.let { descriptor ->
            val payload = JSONArray().put(descriptor).toString()
            persistPendingNativePayload(payload)
            if (pageReady) {
                runOnUiThread {
                    webView.evaluateJavascript("window.receivePendingNativeFiles && window.receivePendingNativeFiles()", null)
                }
            }
        }
    }

    private fun getPersistedPendingCameraUri(): Uri? {
        return getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getString(PREF_PENDING_CAMERA_URI, null)
            ?.let(Uri::parse)
    }

    private fun getPersistedPendingCameraPath(): String? {
        return getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getString(PREF_PENDING_CAMERA_PATH, null)
    }

    private fun persistPendingCameraState(uri: Uri, path: String) {
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putString(PREF_PENDING_CAMERA_URI, uri.toString())
            .putString(PREF_PENDING_CAMERA_PATH, path)
            .commit()
    }

    private fun clearPersistedPendingCameraState() {
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .remove(PREF_PENDING_CAMERA_URI)
            .remove(PREF_PENDING_CAMERA_PATH)
            .commit()
    }

    private fun persistPendingNativePayload(payload: String) {
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        val merged = mergePayloadArrays(
            prefs.getString(PREF_PENDING_NATIVE_PAYLOAD, "[]") ?: "[]",
            payload
        )
        prefs.edit()
            .putString(PREF_PENDING_NATIVE_PAYLOAD, merged)
            .commit()
    }

    private fun mergePayloadArrays(existingPayload: String, incomingPayload: String): String {
        val merged = JSONArray()
        val seen = linkedSetOf<String>()

        fun append(payload: String) {
            val source = try {
                JSONArray(payload)
            } catch (_: Exception) {
                JSONArray()
            }
            for (index in 0 until source.length()) {
                val item = source.optJSONObject(index) ?: continue
                val key = "${item.optString("name")}::${item.optString("dataUrl").take(96)}"
                if (seen.add(key)) {
                    merged.put(item)
                }
            }
        }

        append(existingPayload)
        append(incomingPayload)
        return merged.toString()
    }

    private fun setCurrentPickerTarget(target: String) {
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putString(PREF_PICKER_TARGET, target)
            .commit()
    }

    private fun getCurrentPickerTarget(): String {
        return getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getString(PREF_PICKER_TARGET, "files")
            ?: "files"
    }

    private fun convertQueueDir(): File {
        return File(cacheDir, "convert_queue").apply { mkdirs() }
    }

    private fun readConvertQueuePaths(): MutableList<String> {
        return readManagedQueuePaths(PREF_CONVERT_QUEUE_PATHS)
    }

    private fun writeConvertQueuePaths(paths: List<String>) {
        writeManagedQueuePaths(PREF_CONVERT_QUEUE_PATHS, paths)
    }

    private fun persistConvertQueueUri(uri: Uri): File? {
        val sourceName = queryDisplayName(uri) ?: "file-${System.currentTimeMillis()}"
        val destination = createManagedQueueFile(convertQueueDir(), sourceName, "file")
        try {
            contentResolver.openInputStream(uri)?.use { input ->
                destination.outputStream().use { output -> input.copyTo(output) }
            } ?: return null
            appendManagedQueuePath(::readConvertQueuePaths, ::writeConvertQueuePaths, destination.absolutePath)
            return destination
        } catch (_: Exception) {
            destination.delete()
            return null
        }
    }

    private fun persistConvertQueueFile(file: File): File? {
        if (!file.exists() || file.length() <= 0L) return null
        val destination = createManagedQueueFile(convertQueueDir(), file.name, "file")
        try {
            file.inputStream().use { input ->
                destination.outputStream().use { output -> input.copyTo(output) }
            }
            appendManagedQueuePath(::readConvertQueuePaths, ::writeConvertQueuePaths, destination.absolutePath)
            return destination
        } catch (_: Exception) {
            destination.delete()
            return null
        }
    }

    private fun buildConvertQueuePayload(): String {
        return buildManagedQueuePayload(
            readPaths = ::readConvertQueuePaths,
            writePaths = ::writeConvertQueuePaths,
            deleteManagedFile = ::deleteConvertQueueFileIfManaged
        )
    }

    private fun clearConvertQueueFiles() {
        readConvertQueuePaths().forEach { path ->
            deleteConvertQueueFileIfManaged(File(path))
        }
        writeConvertQueuePaths(emptyList())
    }

    private fun deleteConvertQueueFileIfManaged(file: File) {
        deleteManagedQueueFile(convertQueueDir(), file)
    }

    private fun pdfImageQueueDir(): File {
        return File(cacheDir, "pdf_img_queue").apply { mkdirs() }
    }

    private fun readPdfImageQueuePaths(): MutableList<String> {
        return readManagedQueuePaths(PREF_PDF_IMAGE_QUEUE_PATHS)
    }

    private fun writePdfImageQueuePaths(paths: List<String>) {
        writeManagedQueuePaths(PREF_PDF_IMAGE_QUEUE_PATHS, paths)
    }

    private fun readManagedQueuePaths(prefKey: String): MutableList<String> {
        val raw = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getString(prefKey, "[]")
            ?: "[]"
        val paths = mutableListOf<String>()
        val source = try {
            JSONArray(raw)
        } catch (_: Exception) {
            JSONArray()
        }
        for (index in 0 until source.length()) {
            val path = source.optString(index)
            if (path.isNotBlank()) {
                paths.add(path)
            }
        }
        return paths
    }

    private fun writeManagedQueuePaths(prefKey: String, paths: List<String>) {
        val serialized = JSONArray().apply {
            paths.forEach { put(it) }
        }.toString()
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putString(prefKey, serialized)
            .commit()
    }

    private fun persistPdfImageQueueUri(uri: Uri): File? {
        val sourceName = queryDisplayName(uri) ?: "image-${System.currentTimeMillis()}.jpg"
        val destination = createManagedQueueFile(pdfImageQueueDir(), sourceName, "image")
        try {
            contentResolver.openInputStream(uri)?.use { input ->
                destination.outputStream().use { output -> input.copyTo(output) }
            } ?: return null
            appendManagedQueuePath(::readPdfImageQueuePaths, ::writePdfImageQueuePaths, destination.absolutePath)
            return destination
        } catch (_: Exception) {
            destination.delete()
            return null
        }
    }

    private fun persistPdfImageQueueFile(file: File): File? {
        if (!file.exists() || file.length() <= 0L) return null
        val destination = createManagedQueueFile(pdfImageQueueDir(), file.name, "image")
        try {
            file.inputStream().use { input ->
                destination.outputStream().use { output -> input.copyTo(output) }
            }
            appendManagedQueuePath(::readPdfImageQueuePaths, ::writePdfImageQueuePaths, destination.absolutePath)
            return destination
        } catch (_: Exception) {
            destination.delete()
            return null
        }
    }

    private fun createManagedQueueFile(dir: File, originalName: String, fallbackBaseName: String): File {
        val baseName = originalName.substringBeforeLast('.', originalName)
            .replace(Regex("[^A-Za-z0-9._-]"), "_")
            .ifBlank { fallbackBaseName }
        val extension = originalName.substringAfterLast('.', "")
            .replace(Regex("[^A-Za-z0-9]"), "")
            .ifBlank { "bin" }
        var candidate = File(dir, "$baseName.$extension")
        var counter = 2
        while (candidate.exists()) {
            candidate = File(dir, "${baseName}_$counter.$extension")
            counter += 1
        }
        return candidate
    }

    private fun appendManagedQueuePath(
        readPaths: () -> MutableList<String>,
        writePaths: (List<String>) -> Unit,
        path: String
    ) {
        val paths = readPaths()
        if (!paths.contains(path)) {
            paths.add(path)
            writePaths(paths)
        }
    }

    private fun buildPdfImageQueuePayload(): String {
        return buildManagedQueuePayload(
            readPaths = ::readPdfImageQueuePaths,
            writePaths = ::writePdfImageQueuePaths,
            deleteManagedFile = ::deletePdfImageQueueFileIfManaged
        )
    }

    private fun buildManagedQueuePayload(
        readPaths: () -> MutableList<String>,
        writePaths: (List<String>) -> Unit,
        deleteManagedFile: (File) -> Unit
    ): String {
        val payload = JSONArray()
        val keptPaths = mutableListOf<String>()
        val currentPaths = readPaths()
        currentPaths.forEach { path ->
            val file = File(path)
            if (!file.exists() || file.length() <= 0L) {
                deleteManagedFile(file)
                return@forEach
            }
            val descriptor = buildWebFileDescriptor(file) ?: return@forEach
            payload.put(descriptor)
            keptPaths.add(file.absolutePath)
        }
        if (keptPaths.size != currentPaths.size) {
            writePaths(keptPaths)
        }
        return payload.toString()
    }

    private fun clearPdfImageQueueFiles() {
        readPdfImageQueuePaths().forEach { path ->
            deletePdfImageQueueFileIfManaged(File(path))
        }
        writePdfImageQueuePaths(emptyList())
    }

    private fun deletePdfImageQueueFileIfManaged(file: File) {
        deleteManagedQueueFile(pdfImageQueueDir(), file)
    }

    private fun deleteManagedQueueFile(rootDir: File, file: File) {
        val managedRoot = rootDir.absolutePath
        val targetPath = file.absolutePath
        if (targetPath.startsWith(managedRoot)) {
            runCatching { file.delete() }
        }
    }

    private fun syncManagedQueueNames(
        namesJson: String,
        readPaths: () -> MutableList<String>,
        writePaths: (List<String>) -> Unit,
        clearQueue: () -> Unit,
        deleteManagedFile: (File) -> Unit
    ) {
        val keepNames = linkedSetOf<String>()
        val names = try {
            JSONArray(namesJson)
        } catch (_: Exception) {
            JSONArray()
        }
        for (index in 0 until names.length()) {
            val name = names.optString(index)
            if (name.isNotBlank()) {
                keepNames.add(name)
            }
        }
        if (keepNames.isEmpty()) {
            clearQueue()
            return
        }
        val keptPaths = mutableListOf<String>()
        readPaths().forEach { path ->
            val file = File(path)
            if (file.exists() && keepNames.contains(file.name)) {
                keptPaths.add(file.absolutePath)
            } else {
                deleteManagedFile(file)
            }
        }
        writePaths(keptPaths)
    }

    private fun queryContentSize(uri: Uri): Long {
        contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val index = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE)
                if (index >= 0) return cursor.getLong(index)
            }
        }
        return try {
            contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: 0L
        } catch (_: Exception) {
            0L
        }
    }

    private fun buildWebFileDescriptor(uri: Uri): JSONObject? {
        return try {
            val name = queryDisplayName(uri) ?: "file-${System.currentTimeMillis()}"
            val mime = contentResolver.getType(uri) ?: guessMimeType(name)
            val payload = if (mime.startsWith("image/")) {
                buildImagePayload(uri, mime) ?: return null
            } else {
                val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return null
                EncodedPayload(
                    mimeType = mime,
                    dataUrl = "data:$mime;base64,${
                        android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
                    }"
                )
            }
            JSONObject().apply {
                put("name", name)
                put("mime", payload.mimeType)
                put("dataUrl", payload.dataUrl)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun buildWebFileDescriptor(file: File): JSONObject? {
        return try {
            if (!file.exists() || file.length() <= 0L) return null
            val name = file.name.ifBlank { "file-${System.currentTimeMillis()}" }
            val mime = guessMimeType(name)
            val payload = if (mime.startsWith("image/")) {
                buildImagePayload(file, mime) ?: return null
            } else {
                val encoded = android.util.Base64.encodeToString(file.readBytes(), android.util.Base64.NO_WRAP)
                EncodedPayload(
                    mimeType = mime,
                    dataUrl = "data:$mime;base64,$encoded"
                )
            }
            JSONObject().apply {
                put("name", name)
                put("mime", payload.mimeType)
                put("dataUrl", payload.dataUrl)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun buildImagePayload(uri: Uri, mimeType: String): EncodedPayload? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) } ?: return null
        val maxDimension = 2048
        var sampleSize = 1
        while (
            bounds.outWidth / sampleSize > maxDimension ||
            bounds.outHeight / sampleSize > maxDimension
        ) {
            sampleSize *= 2
        }

        val options = BitmapFactory.Options().apply { inSampleSize = sampleSize.coerceAtLeast(1) }
        val bitmap = contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, options)
        } ?: return null

        val scaled = scaleBitmapIfNeeded(bitmap, maxDimension)
        if (scaled !== bitmap) {
            bitmap.recycle()
        }

        val outputMime = if (mimeType.lowercase(Locale.US).contains("png")) {
            "image/png"
        } else {
            "image/jpeg"
        }
        val format = if (outputMime == "image/png") {
            Bitmap.CompressFormat.PNG
        } else {
            Bitmap.CompressFormat.JPEG
        }
        val quality = if (outputMime == "image/png") 100 else 90
        val output = ByteArrayOutputStream()
        scaled.compress(format, quality, output)
        if (scaled !== bitmap) {
            scaled.recycle()
        }
        val encoded = android.util.Base64.encodeToString(output.toByteArray(), android.util.Base64.NO_WRAP)
        return EncodedPayload(
            mimeType = outputMime,
            dataUrl = "data:$outputMime;base64,$encoded"
        )
    }

    private fun buildImagePayload(file: File, mimeType: String): EncodedPayload? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        val maxDimension = 2048
        var sampleSize = 1
        while (
            bounds.outWidth / sampleSize > maxDimension ||
            bounds.outHeight / sampleSize > maxDimension
        ) {
            sampleSize *= 2
        }

        val options = BitmapFactory.Options().apply { inSampleSize = sampleSize.coerceAtLeast(1) }
        val bitmap = BitmapFactory.decodeFile(file.absolutePath, options) ?: return null
        val scaled = scaleBitmapIfNeeded(bitmap, maxDimension)
        if (scaled !== bitmap) {
            bitmap.recycle()
        }

        val outputMime = if (mimeType.lowercase(Locale.US).contains("png")) {
            "image/png"
        } else {
            "image/jpeg"
        }
        val format = if (outputMime == "image/png") Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG
        val quality = if (outputMime == "image/png") 100 else 90
        val output = ByteArrayOutputStream()
        scaled.compress(format, quality, output)
        if (scaled !== bitmap) {
            scaled.recycle()
        }
        val encoded = android.util.Base64.encodeToString(output.toByteArray(), android.util.Base64.NO_WRAP)
        return EncodedPayload(
            mimeType = outputMime,
            dataUrl = "data:$outputMime;base64,$encoded"
        )
    }

    private fun scaleBitmapIfNeeded(bitmap: Bitmap, maxDimension: Int): Bitmap {
        val longest = maxOf(bitmap.width, bitmap.height)
        if (longest <= maxDimension) return bitmap
        val ratio = maxDimension.toFloat() / longest.toFloat()
        val targetWidth = (bitmap.width * ratio).toInt().coerceAtLeast(1)
        val targetHeight = (bitmap.height * ratio).toInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(bitmap, targetWidth, targetHeight, true)
    }

    private fun queryDisplayName(uri: Uri): String? {
        contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val index = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
                if (index >= 0) return cursor.getString(index)
            }
        }
        return null
    }

    private fun guessMimeType(filename: String): String {
        return when (filename.substringAfterLast('.', "").lowercase(Locale.US)) {
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "webp" -> "image/webp"
            "bmp" -> "image/bmp"
            "pdf" -> "application/pdf"
            "zip" -> "application/zip"
            else -> "application/octet-stream"
        }
    }

    private fun buildRenamedDisplayName(currentName: String, requestedName: String): String {
        val clean = requestedName.trim()
        if (clean.isBlank()) return currentName
        return if (clean.contains('.')) {
            clean
        } else {
            val extension = currentName.substringAfterLast('.', "")
            if (extension.isBlank()) clean else "$clean.$extension"
        }
    }

    private fun buildSavedFilesJson(): String {
        val items = JSONArray()
        (querySavedDownloads() + querySavedPictures())
            .sortedByDescending { it.dateAdded }
            .forEach { file ->
            items.put(
                JSONObject().apply {
                    put("uri", file.uri.toString())
                    put("name", file.name)
                    put("size", file.size)
                    put("mime", file.mimeType)
                    put("thumb", file.thumbnailDataUrl ?: JSONObject.NULL)
                }
            )
        }
        return items.toString()
    }

    private fun querySavedDownloads(): List<SavedFile> {
        val items = mutableListOf<SavedFile>()
        val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        } else {
            MediaStore.Files.getContentUri("external")
        }
        val projection = arrayOf(
            MediaStore.Downloads._ID,
            MediaStore.Downloads.DISPLAY_NAME,
            MediaStore.Downloads.SIZE,
            MediaStore.Downloads.MIME_TYPE,
            MediaStore.Downloads.RELATIVE_PATH,
            MediaStore.Downloads.DATE_ADDED
        )
        val selection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            "${MediaStore.Downloads.RELATIVE_PATH} LIKE ?"
        } else {
            "${MediaStore.Downloads.DISPLAY_NAME} LIKE ?"
        }
        val args = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            arrayOf("%Download/ImageConverter%")
        } else {
            arrayOf("PIXCONVERT_%")
        }
        contentResolver.query(
            collection,
            projection,
            selection,
            args,
            "${MediaStore.Downloads.DATE_ADDED} DESC"
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads._ID)
            val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DISPLAY_NAME)
            val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.SIZE)
            val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.MIME_TYPE)
            val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DATE_ADDED)
            while (cursor.moveToNext()) {
                val id = cursor.getLong(idCol)
                val name = cursor.getString(nameCol) ?: "file"
                val mime = cursor.getString(mimeCol) ?: guessMimeType(name)
                items += SavedFile(
                    uri = Uri.withAppendedPath(collection, id.toString()),
                    name = name,
                    size = cursor.getLong(sizeCol),
                    mimeType = mime,
                    thumbnailDataUrl = if (mime.startsWith("image/")) createThumbnailDataUrl(Uri.withAppendedPath(collection, id.toString())) else null,
                    dateAdded = cursor.getLong(dateCol)
                )
            }
        }
        return items
    }

    private fun querySavedPictures(): List<SavedFile> {
        val items = mutableListOf<SavedFile>()
        val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        } else {
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        }
        val projection = arrayOf(
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.DISPLAY_NAME,
            MediaStore.Images.Media.SIZE,
            MediaStore.Images.Media.MIME_TYPE,
            MediaStore.Images.Media.RELATIVE_PATH,
            MediaStore.Images.Media.DATE_ADDED
        )
        val selection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            "${MediaStore.Images.Media.RELATIVE_PATH} LIKE ?"
        } else {
            "${MediaStore.Images.Media.DISPLAY_NAME} LIKE ?"
        }
        val args = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            arrayOf("%Pictures/ImageConverter%")
        } else {
            arrayOf("scan_%")
        }
        contentResolver.query(
            collection,
            projection,
            selection,
            args,
            "${MediaStore.Images.Media.DATE_ADDED} DESC"
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
            val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
            val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE)
            val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.MIME_TYPE)
            val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_ADDED)
            while (cursor.moveToNext()) {
                val id = cursor.getLong(idCol)
                val uri = Uri.withAppendedPath(collection, id.toString())
                val name = cursor.getString(nameCol) ?: "scan"
                val mime = cursor.getString(mimeCol) ?: guessMimeType(name)
                items += SavedFile(
                    uri = uri,
                    name = name,
                    size = cursor.getLong(sizeCol),
                    mimeType = mime,
                    thumbnailDataUrl = createThumbnailDataUrl(uri),
                    dateAdded = cursor.getLong(dateCol)
                )
            }
        }
        return items
    }

    private fun createThumbnailDataUrl(uri: Uri): String? {
        return try {
            val bitmap: Bitmap? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                contentResolver.loadThumbnail(uri, android.util.Size(240, 240), null)
            } else {
                contentResolver.openInputStream(uri)?.use(BitmapFactory::decodeStream)
            }
            bitmap?.let {
                val output = ByteArrayOutputStream()
                it.compress(Bitmap.CompressFormat.JPEG, 82, output)
                val encoded = android.util.Base64.encodeToString(output.toByteArray(), android.util.Base64.NO_WRAP)
                "data:image/jpeg;base64,$encoded"
            }
        } catch (_: Exception) {
            null
        }
    }
}

data class SavedFile(
    val uri: Uri,
    val name: String,
    val size: Long,
    val mimeType: String,
    val thumbnailDataUrl: String?,
    val dateAdded: Long
)

data class EncodedPayload(
    val mimeType: String,
    val dataUrl: String
)
