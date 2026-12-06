package cn.tieba.liquidglass.cookiebridge

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.CookieManager
import androidx.core.content.FileProvider
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

class TiebaCookieBridgeModule : Module() {
  private val downloadCancelled = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("TiebaCookieBridge")

    Events("onDownloadProgress")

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

    AsyncFunction("cancelApkDownloadAsync") {
      downloadCancelled.set(true)
      true
    }

    AsyncFunction("downloadApkAsync") { url: String, fileName: String ->
      val ctx = appContext.reactContext
        ?: throw IllegalStateException("React context unavailable")
      downloadCancelled.set(false)

      val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        .ifBlank { "tieba-update.apk" }
      val cacheDir = File(ctx.cacheDir, "apk-updates")
      if (!cacheDir.exists()) {
        cacheDir.mkdirs()
      }
      cacheDir.listFiles()?.forEach { f ->
        if (f.isFile && (f.name.endsWith(".apk") || f.name.endsWith(".part"))) {
          f.delete()
        }
      }

      val partFile = File(cacheDir, "$safeName.part")
      val outFile = File(cacheDir, safeName)

      var currentUrl = url
      var conn: HttpURLConnection? = null
      var redirects = 0
      try {
        while (redirects < 8) {
          val candidate = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            connectTimeout = 15000
            readTimeout = 30000
            requestMethod = "GET"
            setRequestProperty("User-Agent", "Tieba-Liquid-Updater/1.0.4")
            setRequestProperty("Accept", "*/*")
          }
          val status = candidate.responseCode
          if (status in listOf(301, 302, 303, 307, 308)) {
            val location = candidate.getHeaderField("Location")
            candidate.disconnect()
            if (location.isNullOrBlank()) {
              throw IllegalStateException("Redirect without Location header ($status)")
            }
            currentUrl = URL(URL(currentUrl), location).toString()
            redirects += 1
            continue
          }
          if (status !in 200..299) {
            candidate.disconnect()
            throw IllegalStateException("HTTP $status")
          }
          conn = candidate
          break
        }

        val activeConn = conn ?: throw IllegalStateException("Too many redirects")
        val total = activeConn.contentLengthLong
        val digest = MessageDigest.getInstance("SHA-256")
        var received = 0L
        var lastEmitMs = 0L

        BufferedInputStream(activeConn.inputStream, 32768).use { input ->
          FileOutputStream(partFile).use { output ->
            val buf = ByteArray(32768)
            while (true) {
              if (downloadCancelled.get()) {
                throw IllegalStateException("DOWNLOAD_CANCELLED")
              }
              val n = input.read(buf)
              if (n == -1) break
              output.write(buf, 0, n)
              digest.update(buf, 0, n)
              received += n

              val now = System.currentTimeMillis()
              if (now - lastEmitMs >= 120L) {
                lastEmitMs = now
                val pct = if (total > 0L) ((received * 100.0) / total).coerceIn(0.0, 100.0) else -1.0
                sendEvent(
                  "onDownloadProgress",
                  mapOf(
                    "received" to received.toDouble(),
                    "total" to total.toDouble(),
                    "percent" to pct
                  )
                )
              }
            }
            output.flush()
          }
        }

        if (received < 1024 * 100L) {
          partFile.delete()
          throw IllegalStateException("下载文件过小，可能镜像返回了错误页面 (${received} B)")
        }

        if (outFile.exists()) outFile.delete()
        if (!partFile.renameTo(outFile)) {
          partFile.copyTo(outFile, overwrite = true)
          partFile.delete()
        }

        sendEvent(
          "onDownloadProgress",
          mapOf(
            "received" to received.toDouble(),
            "total" to (if (total > 0L) total else received).toDouble(),
            "percent" to 100.0
          )
        )

        val shaHex = digest.digest().joinToString("") { "%02X".format(it) }
        mapOf(
          "filePath" to outFile.absolutePath,
          "size" to received.toDouble(),
          "sha256" to shaHex
        )
      } catch (e: Exception) {
        if (partFile.exists()) partFile.delete()
        throw e
      } finally {
        conn?.disconnect()
      }
    }

    AsyncFunction("canRequestPackageInstallsAsync") {
      val ctx = appContext.reactContext ?: return@AsyncFunction true
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        ctx.packageManager.canRequestPackageInstalls()
      } else {
        true
      }
    }

    AsyncFunction("openUnknownSourcesSettingsAsync") {
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${ctx.packageName}")
        ).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        ctx.startActivity(intent)
        true
      } else {
        true
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("installApkAsync") { filePath: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      val file = File(filePath)
      if (!file.exists()) return@AsyncFunction false
      val uri = FileProvider.getUriForFile(
        ctx,
        "${ctx.packageName}.tiebaupdate.fileprovider",
        file
      )
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      ctx.startActivity(intent)
      true
    }.runOnQueue(Queues.MAIN)
  }
}
