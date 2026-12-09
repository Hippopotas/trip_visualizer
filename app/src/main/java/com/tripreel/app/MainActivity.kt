package com.tripreel.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.FrameLayout
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.window.OnBackInvokedDispatcher
import androidx.webkit.WebViewAssetLoader
import java.io.OutputStream
import java.util.UUID

class MainActivity : Activity() {

    private lateinit var web: WebView
    private var pageGone = false
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private companion object { var lastPageRestart = 0L; const val PICK_FILE = 7 }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // debug builds only: lets Chrome's remote DevTools inspect the page
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
        web = WebView(this)
        web.setBackgroundColor(0xFF0B1220.toInt())
        // Keep content clear of the status bar, camera cutout, navigation bar and keyboard
        // (Android 15+ always draws apps edge to edge). The WebView sits in a padded frame:
        // WebView itself doesn't honour padding, so padding it directly left the top of the page
        // (the settings button) under the status bar.
        val root = FrameLayout(this)
        root.setBackgroundColor(0xFF0B1220.toInt())
        root.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        setContentView(root)
        root.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val types = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()
                val bars = insets.getInsets(types)
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsets.CONSUMED
            } else {
                @Suppress("DEPRECATION")
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
                @Suppress("DEPRECATION")
                insets.consumeSystemWindowInsets()
            }
        }
        root.requestApplyInsets()

        // Serve the bundled app from a secure https origin so fetch(), canvas
        // export and localStorage behave like a normal website.
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
        }
        web.webChromeClient = object : WebChromeClient() {
            // <input type="file"> (opening a saved trip list) asks the system file picker
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*" // a .json from Downloads, Drive or a chat app; the page checks what's inside
                }
                return try {
                    @Suppress("DEPRECATION") startActivityForResult(pick, PICK_FILE); true
                } catch (e: Exception) {
                    fileCallback = null; false
                }
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            // If the page's process dies (out of memory, a WebView bug), start the screen afresh
            // instead of letting Android close the whole app. Trips are kept in the page's storage.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                pageGone = true
                (view.parent as? ViewGroup)?.removeView(view)
                view.destroy()
                // a page that keeps dying straight away isn't helped by restarting it again
                val now = android.os.SystemClock.elapsedRealtime()
                if (now - lastPageRestart < 15_000) finish() else { lastPageRestart = now; recreate() }
                return true
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.host == "appassets.androidplatform.net") return false
                startActivity(Intent(Intent.ACTION_VIEW, url)) // external links open in the browser
                return true
            }
        }
        web.addJavascriptInterface(Bridge(), "TripReelNative")

        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else web.loadUrl(debugUrl() ?: "https://appassets.androidplatform.net/assets/www/index.html")

        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { handleBack() }
        }
    }

    /** debug builds only: `adb shell am start ... --es page test.html` opens another bundled page */
    private fun debugUrl(): String? {
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) return null
        val page = intent.getStringExtra("page") ?: return null
        return "https://appassets.androidplatform.net/assets/www/$page"
    }

    @Deprecated("Activity result API needs androidx.activity; a plain Activity is enough here")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == PICK_FILE) {
            fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            fileCallback = null
        } else @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
    }

    private fun handleBack() {
        web.evaluateJavascript("window.TripReelBack && window.TripReelBack()") { handled ->
            if (handled != "true") finish()
        }
    }

    @Deprecated("Used below Android 13")
    override fun onBackPressed() = handleBack()

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!pageGone) web.saveState(outState)
    }

    /** Called from JavaScript to save rendered videos into the shared Movies folder. */
    inner class Bridge {
        private val open = HashMap<String, Pair<Uri, OutputStream>>()

        @JavascriptInterface
        fun beginFile(name: String, mime: String): String {
            return try {
                val values = ContentValues().apply {
                    put(MediaStore.Video.Media.DISPLAY_NAME, name)
                    put(MediaStore.Video.Media.MIME_TYPE, mime)
                    put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Trip Reel")
                    put(MediaStore.Video.Media.IS_PENDING, 1)
                }
                val uri = contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: return ""
                val out = contentResolver.openOutputStream(uri) ?: return ""
                val id = UUID.randomUUID().toString()
                synchronized(open) { open[id] = uri to out }
                id
            } catch (e: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun appendChunk(id: String, base64: String): Boolean {
            val entry = synchronized(open) { open[id] } ?: return false
            return try {
                entry.second.write(Base64.decode(base64, Base64.DEFAULT)); true
            } catch (e: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun finishFile(id: String): String {
            val entry = synchronized(open) { open.remove(id) } ?: return ""
            return try {
                entry.second.close()
                val values = ContentValues().apply { put(MediaStore.Video.Media.IS_PENDING, 0) }
                contentResolver.update(entry.first, values, null, null)
                entry.first.toString()
            } catch (e: Exception) {
                ""
            }
        }

        /** Saves a small text file (an exported trip list) to Downloads/Trip Reel; returns where it went, or "". */
        @JavascriptInterface
        fun saveText(name: String, mime: String, text: String): String {
            return try {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Trip Reel")
                }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return ""
                contentResolver.openOutputStream(uri)?.use { it.write(text.toByteArray(Charsets.UTF_8)) } ?: return ""
                // the system renames a file whose name is taken ("Europe (1).json"); report the real name
                val saved = contentResolver.query(uri, arrayOf(MediaStore.Downloads.DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                } ?: name
                "Downloads/Trip Reel/$saved"
            } catch (e: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun shareFile(uri: String, mime: String) {
            runOnUiThread {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = mime
                    putExtra(Intent.EXTRA_STREAM, Uri.parse(uri))
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivity(Intent.createChooser(send, "Share your reel"))
            }
        }

        @JavascriptInterface
        fun keepAwake(on: Boolean) {
            runOnUiThread {
                if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }
}
