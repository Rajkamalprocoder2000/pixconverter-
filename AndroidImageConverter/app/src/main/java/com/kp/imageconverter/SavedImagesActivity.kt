package com.kp.imageconverter

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.appbar.MaterialToolbar
import java.util.Locale

class SavedImagesActivity : AppCompatActivity() {
    private lateinit var recycler: RecyclerView
    private lateinit var emptyState: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_saved_images)

        val toolbar: MaterialToolbar = findViewById(R.id.toolbar)
        toolbar.setNavigationIcon(R.drawable.ic_arrow_back)
        toolbar.setNavigationOnClickListener { onBackPressedDispatcher.onBackPressed() }

        recycler = findViewById(R.id.savedRecycler)
        emptyState = findViewById(R.id.emptyState)

        val items = loadSavedImages()
        if (items.isEmpty()) {
            emptyState.visibility = View.VISIBLE
            recycler.visibility = View.GONE
            return
        }

        recycler.layoutManager = LinearLayoutManager(this)
        recycler.adapter = SavedImageAdapter(items, ::shareImage, ::openImage)
    }

    private fun loadSavedImages(): List<SavedImageItem> {
        val items = mutableListOf<SavedImageItem>()
        val uri = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val projection = arrayOf(
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.DISPLAY_NAME,
            MediaStore.Images.Media.SIZE,
            MediaStore.Images.Media.RELATIVE_PATH
        )
        val selection: String
        val args: Array<String>
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            selection = "${MediaStore.Images.Media.RELATIVE_PATH} LIKE ?"
            args = arrayOf("%Pictures/ImageConverter%")
        } else {
            selection = "${MediaStore.Images.Media.DISPLAY_NAME} LIKE ?"
            args = arrayOf("IMG_CONVERTED_%")
        }

        contentResolver.query(
            uri,
            projection,
            selection,
            args,
            "${MediaStore.Images.Media.DATE_ADDED} DESC"
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
            val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
            val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE)
            while (cursor.moveToNext()) {
                val id = cursor.getLong(idCol)
                val name = cursor.getString(nameCol) ?: "image.jpg"
                val size = cursor.getLong(sizeCol)
                val contentUri = Uri.withAppendedPath(uri, id.toString())
                items += SavedImageItem(contentUri, name, size)
            }
        }
        return items
    }

    private fun shareImage(item: SavedImageItem) {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "image/*"
            putExtra(Intent.EXTRA_STREAM, item.uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivity(Intent.createChooser(send, getString(R.string.share_via)))
    }

    private fun openImage(item: SavedImageItem) {
        val open = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(item.uri, "image/*")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivity(open)
    }
}

data class SavedImageItem(
    val uri: Uri,
    val fileName: String,
    val bytes: Long
)

class SavedImageAdapter(
    private val items: List<SavedImageItem>,
    private val onShare: (SavedImageItem) -> Unit,
    private val onOpen: (SavedImageItem) -> Unit
) : RecyclerView.Adapter<SavedImageAdapter.SavedImageViewHolder>() {

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): SavedImageViewHolder {
        val itemView = LayoutInflater.from(parent.context)
            .inflate(R.layout.item_saved_image, parent, false)
        return SavedImageViewHolder(itemView)
    }

    override fun onBindViewHolder(holder: SavedImageViewHolder, position: Int) {
        val item = items[position]
        holder.fileName.text = item.fileName
        holder.fileSize.text = humanSize(item.bytes)
        holder.thumb.setImageURI(item.uri)
        holder.itemView.setOnClickListener { onOpen(item) }
        holder.shareButton.setOnClickListener { onShare(item) }
    }

    override fun getItemCount(): Int = items.size

    private fun humanSize(bytes: Long): String {
        val kb = bytes / 1024f
        return if (kb < 1024f) {
            String.format(Locale.US, "%.1f kB", kb)
        } else {
            String.format(Locale.US, "%.2f MB", kb / 1024f)
        }
    }

    class SavedImageViewHolder(view: View) : RecyclerView.ViewHolder(view) {
        val thumb: ImageView = view.findViewById(R.id.thumbImage)
        val fileName: TextView = view.findViewById(R.id.fileNameText)
        val fileSize: TextView = view.findViewById(R.id.fileSizeText)
        val shareButton: ImageButton = view.findViewById(R.id.shareButton)
    }
}
