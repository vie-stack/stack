package dev.viestack.plugins.photos

import android.Manifest
import android.app.Activity
import android.content.ContentValues
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileInputStream

/** What the Rust side sends: a file of the app, its kind, the name to show and an album. */
@InvokeArg
class SaveArgs {
    lateinit var path: String
    var kind: String = "image"
    var name: String? = null
    var album: String? = null
}

/**
 * Saves images and videos to the media store: Pictures or Movies (an album is a folder there).
 * Android 10 and newer need no permission; 7 to 9 ask for the storage permission first.
 */
@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.WRITE_EXTERNAL_STORAGE], alias = "storage")])
class PhotosPlugin(private val activity: Activity) : Plugin(activity) {

    @Command
    fun save(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", invoke, "storageCallback")
            return
        }
        doSave(invoke)
    }

    @PermissionCallback
    private fun storageCallback(invoke: Invoke) {
        if (getPermissionState("storage") == PermissionState.GRANTED) doSave(invoke)
        else invoke.reject("the storage permission was refused: the app cannot save to the photo library", "DENIED")
    }

    private fun doSave(invoke: Invoke) {
        val args = invoke.parseArgs(SaveArgs::class.java)
        val file = File(args.path)
        if (!file.isFile) return invoke.reject("${args.path} does not exist", "BAD_INPUT")
        val video = args.kind == "video"
        val name = args.name ?: file.name
        val ext = name.substringAfterLast('.', "").lowercase()
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: if (video) "video/mp4" else "image/jpeg"
        val folder = if (video) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES
        try {
            val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                insert(file, name, mime, folder, args.album, video)
            } else {
                legacy(file, name, folder, args.album)
            }
            invoke.resolve(JSObject().put("uri", uri.toString()))
        } catch (e: Exception) {
            invoke.reject("saving to the photo library failed: ${e.message}", "FAILED", e)
        }
    }

    private fun insert(file: File, name: String, mime: String, folder: String, album: String?, video: Boolean): Uri {
        val resolver = activity.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, if (album != null) "$folder/$album" else folder)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val collection = if (video) {
            MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        } else {
            MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        }
        val uri = resolver.insert(collection, values) ?: throw IllegalStateException("the media store refused the file")
        try {
            resolver.openOutputStream(uri).use { out ->
                FileInputStream(file).use { it.copyTo(out ?: throw IllegalStateException("no output stream")) }
            }
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
        return uri
    }

    @Suppress("DEPRECATION")
    private fun legacy(file: File, name: String, folder: String, album: String?): Uri {
        var dir = Environment.getExternalStoragePublicDirectory(folder)
        if (album != null) dir = File(dir, album)
        dir.mkdirs()
        var dest = File(dir, name)
        var n = 1
        while (dest.exists()) {
            dest = File(dir, "${name.substringBeforeLast('.')} ($n).${name.substringAfterLast('.', "")}")
            n++
        }
        file.copyTo(dest)
        MediaScannerConnection.scanFile(activity, arrayOf(dest.absolutePath), null, null)
        return Uri.fromFile(dest)
    }
}
