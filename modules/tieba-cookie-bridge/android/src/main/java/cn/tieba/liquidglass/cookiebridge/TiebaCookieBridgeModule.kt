package cn.tieba.liquidglass.cookiebridge

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.webkit.CookieManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class TiebaCookieBridgeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TiebaCookieBridge")

    AsyncFunction("getCookieAsync") { url: String ->
      val cm = CookieManager.getInstance()
      cm.flush()
      cm.getCookie(url) ?: ""
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setCookieAsync") { url: String, cookie: String ->
      val cm = CookieManager.getInstance()
      cm.setAcceptCookie(true)
      cm.setCookie(url, cookie)
      cm.flush()
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("clearAllCookiesAsync") {
      val cm = CookieManager.getInstance()
      cm.removeAllCookies(null)
      cm.flush()
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("copyToClipboardAsync") { text: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      val clipboard = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        ?: return@AsyncFunction false
      val clip = ClipData.newPlainText("tieba", text)
      clipboard.setPrimaryClip(clip)
      true
    }.runOnQueue(Queues.MAIN)
  }
}
