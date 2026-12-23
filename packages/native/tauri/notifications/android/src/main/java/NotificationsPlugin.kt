package dev.viestack.plugins.notifications

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.webkit.WebView
import androidx.core.app.NotificationManagerCompat
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class NoteArgs {
    var id: Int = 0
    lateinit var title: String
    var body: String = ""
    var data: String? = null
    var at: Long? = null
}

@InvokeArg
class CancelArgs {
    var ids: IntArray = intArrayOf()
}

/**
 * Local notifications: shown at once, or scheduled with the alarm manager (kept in the plugin's
 * store, so a restart schedules them again: [Reschedule]); a tap opens the app with the
 * notification's id and data, which the page takes with `takeOpened`.
 */
@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")])
class NotificationsPlugin(private val activity: Activity) : Plugin(activity) {
    private var webView: WebView? = null
    private var opened: JSObject? = null

    override fun load(webView: WebView) {
        this.webView = webView
        take(activity.intent)
    }

    override fun onNewIntent(intent: Intent) {
        if (take(intent)) webView?.post { webView?.evaluateJavascript("window.dispatchEvent(new Event('tvs-notification-opened'))", null) }
    }

    /** Keeps the notification an intent opened, if any. */
    private fun take(intent: Intent?): Boolean {
        if (intent == null || !intent.hasExtra(Notes.EXTRA_ID)) return false
        opened = JSObject().apply {
            put("id", intent.getIntExtra(Notes.EXTRA_ID, 0))
            put("data", intent.getStringExtra(Notes.EXTRA_DATA))
        }
        // Read once: a later resume with the same intent opens nothing again.
        intent.removeExtra(Notes.EXTRA_ID)
        intent.removeExtra(Notes.EXTRA_DATA)
        return true
    }

    /** "granted", "denied" or "prompt". Android 12 and older ask nothing: the notifications are on or off. */
    private fun state(): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || getPermissionState("notifications") == PermissionState.GRANTED) {
            return if (NotificationManagerCompat.from(activity).areNotificationsEnabled()) "granted" else "denied"
        }
        return when (getPermissionState("notifications")) {
            PermissionState.DENIED -> "denied"
            else -> "prompt"
        }
    }

    @Command
    fun permission(invoke: Invoke) {
        invoke.resolveObject(state())
    }

    @Command
    fun requestPermission(invoke: Invoke) {
        if (state() != "prompt") return invoke.resolveObject(state())
        requestPermissionForAlias("notifications", invoke, "permissionAnswered")
    }

    @PermissionCallback
    private fun permissionAnswered(invoke: Invoke) {
        invoke.resolveObject(state())
    }

    @Command
    fun show(invoke: Invoke) {
        val args = invoke.parseArgs(NoteArgs::class.java)
        if (state() != "granted") return invoke.reject("notifications are not allowed: ask with requestPermission first", "DENIED")
        Notes.post(activity, Note(args.id, args.title, args.body, args.data, System.currentTimeMillis()))
        invoke.resolve()
    }

    @Command
    fun schedule(invoke: Invoke) {
        val args = invoke.parseArgs(NoteArgs::class.java)
        val at = args.at ?: return invoke.reject("schedule needs at", "BAD_INPUT")
        if (state() != "granted") return invoke.reject("notifications are not allowed: ask with requestPermission first", "DENIED")
        if (at <= System.currentTimeMillis()) return invoke.reject("its time has passed", "BAD_INPUT")
        Notes.schedule(activity, Note(args.id, args.title, args.body, args.data, at))
        invoke.resolve()
    }

    @Command
    fun cancel(invoke: Invoke) {
        val args = invoke.parseArgs(CancelArgs::class.java)
        for (id in args.ids) Notes.cancel(activity, id)
        invoke.resolve()
    }

    @Command
    fun scheduled(invoke: Invoke) {
        val list = JSArray()
        for (n in Notes.stored(activity)) list.put(n.toJson())
        invoke.resolve(JSObject().put("notifications", list))
    }

    @Command
    fun takeOpened(invoke: Invoke) {
        val found = opened
        opened = null
        invoke.resolve(JSObject().put("opened", found ?: org.json.JSONObject.NULL))
    }
}
