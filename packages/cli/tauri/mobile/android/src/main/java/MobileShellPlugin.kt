package dev.viestack.mobile

import android.app.Activity
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

/** The shell's settings in tauri.conf.json (plugins.tvs-mobile), written by tvs. */
@InvokeArg
class ShellConfig {
    var themeColor: String? = null
    var orientation: String? = null
}

/** What the page script sends: its theme-color meta and its background, as #rrggbb. */
@InvokeArg
class ThemeArgs {
    var meta: String? = null
    var background: String? = null
}

/**
 * The Android side of the tvs mobile shell: the page inside the system bars and the keyboard, the
 * bars in the app's theme color with readable icons, the orientation, and the Back button sent to
 * the page as an Escape key before anything else happens.
 */
@TauriPlugin
class MobileShellPlugin(private val activity: Activity) : Plugin(activity) {
    private var webView: WebView? = null
    private var config = ShellConfig()
    private var color: Int = Color.WHITE

    private val back = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            sendBack()
        }
    }

    override fun load(webView: WebView) {
        this.webView = webView
        config = try {
            getConfig(ShellConfig::class.java)
        } catch (e: Exception) {
            ShellConfig()
        }
        activity.requestedOrientation = when (config.orientation) {
            "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
        val window = activity.window
        WindowCompat.setDecorFitsSystemWindows(window, false)
        // The page keeps out of the bars, the cutout and the keyboard; the padding shows the theme color.
        val content = activity.findViewById<View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(content)
        config.themeColor?.let { parse(it) }?.let { color = it }
        applyColor()
        // Added last, so it runs before the webview's own Back handling.
        (activity as AppCompatActivity).onBackPressedDispatcher.addCallback(activity, back)
    }

    @Command
    fun theme(invoke: Invoke) {
        val args = invoke.parseArgs(ThemeArgs::class.java)
        val next = parse(args.meta) ?: parse(config.themeColor) ?: parse(args.background)
        if (next != null && next != color) {
            color = next
            activity.runOnUiThread { applyColor() }
        }
        invoke.resolve()
    }

    private fun parse(hex: String?): Int? =
        if (hex != null && Regex("^#[0-9a-fA-F]{6}$").matches(hex)) Color.parseColor(hex) else null

    private fun applyColor() {
        activity.findViewById<View>(android.R.id.content)?.setBackgroundColor(color)
        activity.window.decorView.setBackgroundColor(color)
        val light = ColorUtils.calculateLuminance(color) > 0.5
        val controller = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
        controller.isAppearanceLightStatusBars = light
        controller.isAppearanceLightNavigationBars = light
    }

    // The Back press waiting for the page's answer (its number), and the time limit's runnable.
    private var pending = 0
    private var timeout: Runnable? = null

    /**
     * Sends Back to the page as a real Escape key. The page script answers through the back
     * command ("handled" when a listener called preventDefault()); no answer in time counts as not.
     */
    private fun sendBack() {
        val view = webView ?: return fallback()
        val id = ++pending
        Log.d("tvs-mobile", "Back $id sent to the page")
        view.evaluateJavascript("window.__tvsBackPending=$id;") {
            view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ESCAPE))
            view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ESCAPE))
            val limit = Runnable { answer(id, false) }
            timeout = limit
            view.postDelayed(limit, 500)
        }
    }

    /** What the page script sends after a Back press: its number and whether the page took it. */
    @InvokeArg
    class BackArgs {
        var id: Int = 0
        var handled: Boolean = false
    }

    @Command
    fun back(invoke: Invoke) {
        val args = invoke.parseArgs(BackArgs::class.java)
        activity.runOnUiThread { answer(args.id, args.handled) }
        invoke.resolve()
    }

    private fun answer(id: Int, handled: Boolean) {
        if (id != pending || id == 0) return
        pending = 0
        timeout?.let { webView?.removeCallbacks(it) }
        timeout = null
        Log.d("tvs-mobile", "Back $id " + if (handled) "handled by the page" else "not handled")
        if (!handled) fallback()
    }

    private fun fallback() {
        val view = webView
        if (view != null && view.canGoBack()) {
            view.goBack()
            return
        }
        // The system's own Back: the app closes (or the next handler, such as the webview's, runs).
        back.isEnabled = false
        (activity as AppCompatActivity).onBackPressedDispatcher.onBackPressed()
        back.isEnabled = true
    }
}
