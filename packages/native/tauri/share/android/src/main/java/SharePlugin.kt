package dev.viestack.plugins.share

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class SharedFile {
    lateinit var path: String
    var type: String? = null
}

@InvokeArg
class ShareArgs {
    var title: String? = null
    var text: String? = null
    var url: String? = null
    var files: Array<SharedFile> = arrayOf()
}

/** Android's share chooser, with the app's files handed out through its FileProvider. */
@TauriPlugin
class SharePlugin(private val activity: Activity) : Plugin(activity) {

    @Command
    fun share(invoke: Invoke) {
        val args = invoke.parseArgs(ShareArgs::class.java)
        val authority = "${activity.packageName}.tvs.share"
        val uris = ArrayList<Uri>()
        val types = ArrayList<String>()
        try {
            for (f in args.files) {
                val file = File(f.path)
                uris.add(FileProvider.getUriForFile(activity, authority, file))
                types.add(f.type ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "application/octet-stream")
            }
        } catch (e: Exception) {
            return invoke.reject("the file cannot be shared: ${e.message}", "BAD_INPUT", e)
        }
        val text = listOfNotNull(args.text, args.url).joinToString("\n").ifEmpty { null }
        val intent = Intent(if (uris.size > 1) Intent.ACTION_SEND_MULTIPLE else Intent.ACTION_SEND)
        intent.type = when {
            types.isEmpty() -> "text/plain"
            types.distinct().size == 1 -> types[0]
            types.all { it.startsWith("image/") } -> "image/*"
            types.all { it.startsWith("video/") } -> "video/*"
            else -> "*/*"
        }
        text?.let { intent.putExtra(Intent.EXTRA_TEXT, it) }
        args.title?.let { intent.putExtra(Intent.EXTRA_SUBJECT, it) }
        if (uris.size == 1) intent.putExtra(Intent.EXTRA_STREAM, uris[0])
        if (uris.size > 1) intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
        if (uris.isNotEmpty()) {
            val clip = ClipData.newRawUri(null, uris[0])
            for (i in 1 until uris.size) clip.addItem(ClipData.Item(uris[i]))
            intent.clipData = clip
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivityForResult(invoke, Intent.createChooser(intent, args.title), "shareResult")
    }

    @ActivityCallback
    private fun shareResult(invoke: Invoke, result: ActivityResult) {
        // The chooser does not say what the user did.
        invoke.resolve(JSObject())
    }
}
