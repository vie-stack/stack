package dev.viestack.plugins.open

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class OpenArgs {
    lateinit var url: String
}

/** Gives an http(s) address to the browser (or the app the user chose for it) with ACTION_VIEW. */
@TauriPlugin
class OpenPlugin(private val activity: Activity) : Plugin(activity) {

    @Command
    fun openUrl(invoke: Invoke) {
        val args = invoke.parseArgs(OpenArgs::class.java)
        val uri = Uri.parse(args.url)
        if (uri.scheme?.lowercase() !in setOf("http", "https") || uri.host.isNullOrEmpty()) {
            return invoke.reject("open takes an http or https address", "BAD_INPUT")
        }
        val intent = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
        try {
            activity.startActivity(intent)
            invoke.resolve(JSObject())
        } catch (e: ActivityNotFoundException) {
            invoke.reject("no app on this device opens web addresses", "UNSUPPORTED", e)
        } catch (e: Exception) {
            invoke.reject("the address could not be opened: ${e.message}", "FAILED", e)
        }
    }
}
