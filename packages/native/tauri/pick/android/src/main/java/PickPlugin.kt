package dev.viestack.plugins.pick

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

/** What Rust sends: the folder for the copies, and the picker's options. */
@InvokeArg
class PickArgs {
    lateinit var dir: String
    var multiple: Boolean = false
    var types: Array<String> = arrayOf()
    var kind: String = "any"
}

/**
 * Android's document picker (any file) and photo picker (images and videos; no permission, with a
 * fallback on devices without it). The picked files are copied into the folder Rust gave.
 */
@TauriPlugin
class PickPlugin(private val activity: Activity) : Plugin(activity) {
    private var dir: File? = null

    @Command
    fun pickFiles(invoke: Invoke) {
        val args = invoke.parseArgs(PickArgs::class.java)
        dir = File(args.dir)
        val mimes = args.types.mapNotNull { t ->
            if (t.startsWith(".")) MimeTypeMap.getSingleton().getMimeTypeFromExtension(t.substring(1).lowercase()) else t
        }.distinct()
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
        intent.addCategory(Intent.CATEGORY_OPENABLE)
        intent.type = if (mimes.size == 1) mimes[0] else "*/*"
        if (mimes.size > 1) intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, args.multiple)
        startActivityForResult(invoke, intent, "pickResult")
    }

    @Command
    fun pickMedia(invoke: Invoke) {
        val args = invoke.parseArgs(PickArgs::class.java)
        dir = File(args.dir)
        val type = when (args.kind) {
            "image" -> ActivityResultContracts.PickVisualMedia.ImageOnly
            "video" -> ActivityResultContracts.PickVisualMedia.VideoOnly
            else -> ActivityResultContracts.PickVisualMedia.ImageAndVideo
        }
        val request = PickVisualMediaRequest.Builder().setMediaType(type).build()
        val intent = if (args.multiple) {
            ActivityResultContracts.PickMultipleVisualMedia().createIntent(activity, request)
        } else {
            ActivityResultContracts.PickVisualMedia().createIntent(activity, request)
        }
        startActivityForResult(invoke, intent, "pickResult")
    }

    @ActivityCallback
    private fun pickResult(invoke: Invoke, result: ActivityResult) {
        val files = JSArray()
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
            invoke.resolve(JSObject().put("files", files))
            return
        }
        val uris = ArrayList<Uri>()
        data.clipData?.let { clip -> for (i in 0 until clip.itemCount) uris.add(clip.getItemAt(i).uri) }
        if (uris.isEmpty()) data.data?.let { uris.add(it) }
        val target = dir ?: return invoke.reject("the picker lost its folder", "FAILED")
        // Copying can take a while (videos): off the main thread.
        Thread {
            try {
                uris.forEachIndexed { i, uri -> files.put(copy(uri, File(target, i.toString()))) }
                invoke.resolve(JSObject().put("files", files))
            } catch (e: Exception) {
                invoke.reject("the picked file cannot be read: ${e.message}", "FAILED", e)
            }
        }.start()
    }

    private fun copy(uri: Uri, folder: File): JSObject {
        val resolver = activity.contentResolver
        var name: String? = null
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) name = c.getString(0)
        }
        val type = resolver.getType(uri) ?: "application/octet-stream"
        var fileName = (name ?: "file").replace(Regex("[/\\\\:*?\"<>|]"), "_").trimStart('.').ifEmpty { "file" }
        if (!fileName.contains('.')) {
            MimeTypeMap.getSingleton().getExtensionFromMimeType(type)?.let { fileName += ".$it" }
        }
        folder.mkdirs()
        val dest = File(folder, fileName)
        val input = resolver.openInputStream(uri) ?: throw IllegalStateException("$uri has no data")
        input.use { i -> dest.outputStream().use { o -> i.copyTo(o) } }
        return JSObject()
            .put("path", dest.absolutePath)
            .put("name", fileName)
            .put("type", type)
            .put("size", dest.length())
    }
}
