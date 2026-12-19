// Android TV: a WebView for a store package that runs hot updates (@js-stack/hot-update).
//
// - The shell (index.html and its assets) ships in the APK under assets/www/ and is served by
//   WebViewAssetLoader on https://appassets.androidplatform.net: a secure context, so
//   crypto.subtle (SHA-256, ECDSA) is there, and IndexedDB keeps the downloaded versions.
//   file:///android_asset/ would work too, but without crypto.subtle (use jsCrypto) and with file
//   access turned on: prefer the asset loader.
// - Downloaded code is JavaScript run in the WebView only. Google Play allows that; it does not
//   allow downloading native code or updating the APK itself outside Play.
// - Pair it with res/xml/network_security_config.xml (HTTPS to the CDN only) and
//   <uses-permission android:name="android.permission.INTERNET"/> in AndroidManifest.xml.
package com.example.myapp

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader

class MainActivity : Activity() {
    private lateinit var webView: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        webView = WebView(this)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // localStorage; IndexedDB is on by default
            allowFileAccess = false // the shell comes from the asset loader, not file://
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = false
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assets.shouldInterceptRequest(request.url)
        }
        setContentView(webView)
        // The shell's CSP is a <meta> tag in assets/www/index.html (see webos/csp-meta.html; the same tag).
        webView.loadUrl("https://appassets.androidplatform.net/www/index.html")
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }
}
