package com.easylog.app

import android.view.View
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowActivity

// The theme, the pictures and the layouts of the app only exist in a real Android build. Without them, it can open here.

@Implements(AppCompatActivity::class)
class NoLayout : ShadowActivity() {
    companion object {
        lateinit var webView: WebView
    }

    @Implementation
    fun setContentView(view: View) {
        webView = view as WebView
    }
}

@Implements(className = "androidx.appcompat.app.AppCompatDelegateImpl")
class NoTheme {
    @Implementation
    fun installViewFactory() {}

    @Implementation
    fun ensureWindow() {}

    @Implementation
    fun ensureSubDecor() {}
}

@Implements(className = "androidx.appcompat.widget.AppCompatDrawableManager")
class NoPictures {
    companion object {
        @JvmStatic
        @Implementation
        fun preload() {}
    }
}
