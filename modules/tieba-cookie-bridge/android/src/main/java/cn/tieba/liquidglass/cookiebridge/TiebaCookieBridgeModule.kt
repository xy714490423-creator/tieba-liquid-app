package cn.tieba.liquidglass.cookiebridge

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.webkit.CookieManager
import androidx.core.content.FileProvider
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

class TiebaCookieBridgeModule : Module() {
  private val downloadCancelled = AtomicBoolean(false)
  @Volatile private var pendingIncomingShare: String? = null

  private fun extractShareTextFromIntent(intent: Intent?): String? {
    if (intent == null) return null
    if (intent.getBooleanExtra("__tieba_share_consumed__", false)) return null
    return when (intent.action) {
      Intent.ACTION_SEND -> {
        val extraText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()
        val clipText = intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()?.trim()
        val chosen = if (!extraText.isNullOrBlank()) extraText else clipText
        if (!chosen.isNullOrBlank()) {
          intent.putExtra("__tieba_share_consumed__", true)
          chosen
        } else {
          null
        }
      }
      Intent.ACTION_VIEW -> {
        val dataStr = intent.dataString?.trim()
        if (!dataStr.isNullOrBlank() && !dataStr.startsWith("tiebaliquidapp://", ignoreCase = true)) {
          intent.putExtra("__tieba_share_consumed__", true)
          dataStr
        } else {
          null
        }
      }
      else -> null
    }
  }

  private fun readImageBytes(ctx: Context, source: String): ByteArray {
    val trimmed = source.trim()
    if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
      var currentUrl = trimmed
      var redirects = 0
      var conn: HttpURLConnection? = null
      try {
        while (redirects < 8) {
          val candidate = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            connectTimeout = 15000
            readTimeout = 25000
            requestMethod = "GET"
            setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36")
            setRequestProperty("Referer", "https://tieba.baidu.com/")
            setRequestProperty("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
          }
          val status = candidate.responseCode
          if (status in listOf(301, 302, 303, 307, 308)) {
            val location = candidate.getHeaderField("Location")
            candidate.disconnect()
            if (location.isNullOrBlank()) throw IllegalStateException("Redirect without Location ($status)")
            currentUrl = URL(URL(currentUrl), location).toString()
            redirects += 1
            continue
          }
          if (status !in 200..299) {
            candidate.disconnect()
            throw IllegalStateException("图片下载失败 (HTTP $status)")
          }
          conn = candidate
          break
        }
        val activeConn = conn ?: throw IllegalStateException("图片重定向次数过多")
        val baos = ByteArrayOutputStream()
        BufferedInputStream(activeConn.inputStream, 16384).use { input ->
          val buf = ByteArray(16384)
          var total = 0
          while (true) {
            val n = input.read(buf)
            if (n == -1) break
            total += n
            if (total > 25 * 1024 * 1024) {
              throw IllegalStateException("图片体积超过 25MB 限制")
            }
            baos.write(buf, 0, n)
          }
        }
        val bytes = baos.toByteArray()
        if (bytes.size < 32) throw IllegalStateException("图片数据无效")
        return bytes
      } finally {
        conn?.disconnect()
      }
    }

    if (trimmed.startsWith("content://", ignoreCase = true)) {
      val uri = Uri.parse(trimmed)
      return ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() }
        ?: throw IllegalStateException("无法读取图片文件")
    }

    val rawPath = if (trimmed.startsWith("file://", ignoreCase = true)) {
      Uri.parse(trimmed).path ?: trimmed.removePrefix("file://")
    } else {
      trimmed
    }
    val file = File(rawPath)
    if (!file.exists()) throw IllegalStateException("本地图片文件不存在")
    return FileInputStream(file).use { it.readBytes() }
  }

  private fun sniffImageType(bytes: ByteArray): Pair<String, String> {
    if (bytes.size >= 6) {
      val hdr = String(bytes, 0, 6, Charsets.US_ASCII)
      if (hdr == "GIF87a" || hdr == "GIF89a") return "gif" to "image/gif"
    }
    if (bytes.size >= 8 &&
      bytes[0] == 0x89.toByte() &&
      bytes[1] == 0x50.toByte() &&
      bytes[2] == 0x4E.toByte() &&
      bytes[3] == 0x47.toByte()
    ) {
      return "png" to "image/png"
    }
    if (bytes.size >= 12 &&
      String(bytes, 0, 4, Charsets.US_ASCII) == "RIFF" &&
      String(bytes, 8, 4, Charsets.US_ASCII) == "WEBP"
    ) {
      return "webp" to "image/webp"
    }
    return "jpg" to "image/jpeg"
  }

  override fun definition() = ModuleDefinition {
    Name("TiebaCookieBridge")

    Events("onDownloadProgress", "onIncomingShare")

    OnNewIntent { intent ->
      val extracted = extractShareTextFromIntent(intent)
      if (!extracted.isNullOrBlank()) {
        pendingIncomingShare = extracted
        try {
          sendEvent("onIncomingShare", mapOf("payload" to extracted))
        } catch (_: Exception) {
        }
      }
    }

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

    AsyncFunction("getClipboardTextAsync") {
      val ctx = appContext.reactContext ?: return@AsyncFunction ""
      try {
        val clipboard = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
          ?: return@AsyncFunction ""
        val clip = clipboard.primaryClip ?: return@AsyncFunction ""
        if (clip.itemCount <= 0) return@AsyncFunction ""
        val raw = clip.getItemAt(0)?.coerceToText(ctx)?.toString()?.trim() ?: ""
        if (raw.length > 2048) raw.substring(0, 2048) else raw
      } catch (_: Exception) {
        ""
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("consumeIncomingShareAsync") {
      val queued = pendingIncomingShare
      if (!queued.isNullOrBlank()) {
        pendingIncomingShare = null
        return@AsyncFunction queued
      }
      val fromActivity = extractShareTextFromIntent(appContext.currentActivity?.intent)
      fromActivity ?: ""
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("resolveRedirectUrlAsync") { shortUrl: String ->
      var current = shortUrl.trim()
      if (!current.startsWith("http://", ignoreCase = true) && !current.startsWith("https://", ignoreCase = true)) {
        return@AsyncFunction current
      }
      var hops = 0
      while (hops < 6) {
        var conn: HttpURLConnection? = null
        try {
          conn = (URL(current).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            connectTimeout = 5000
            readTimeout = 5000
            requestMethod = "GET"
            setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36")
          }
          val code = conn.responseCode
          if (code in listOf(301, 302, 303, 307, 308)) {
            val loc = conn.getHeaderField("Location")?.trim()
            if (loc.isNullOrBlank()) break
            val nextUrl = if (loc.contains("://")) loc else URL(URL(current), loc).toString()
            current = nextUrl
            if (!current.startsWith("http://", ignoreCase = true) && !current.startsWith("https://", ignoreCase = true)) {
              break
            }
            if (Regex("""/p/\d{6,15}|[?&](?:tid|kz)=\d{6,15}""", RegexOption.IGNORE_CASE).containsMatchIn(current)) {
              break
            }
            hops += 1
            continue
          }
          break
        } catch (_: Exception) {
          break
        } finally {
          conn?.disconnect()
        }
      }
      current
    }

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

    AsyncFunction("saveImageToGalleryAsync") { source: String ->
      val ctx = appContext.reactContext
        ?: throw IllegalStateException("React context unavailable")
      val bytes = readImageBytes(ctx, source)
      val (ext, mimeType) = sniffImageType(bytes)
      val displayName = "Tieba_${System.currentTimeMillis()}.$ext"

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val resolver = ctx.contentResolver
        val values = ContentValues().apply {
          put(MediaStore.Images.Media.DISPLAY_NAME, displayName)
          put(MediaStore.Images.Media.MIME_TYPE, mimeType)
          put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/TiebaLiquid")
          put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
          ?: throw IllegalStateException("无法创建相册条目")
        try {
          resolver.openOutputStream(uri)?.use { out ->
            out.write(bytes)
            out.flush()
          } ?: throw IllegalStateException("无法写入相册")
          val doneValues = ContentValues().apply {
            put(MediaStore.Images.Media.IS_PENDING, 0)
          }
          resolver.update(uri, doneValues, null, null)
          displayName
        } catch (e: Exception) {
          resolver.delete(uri, null, null)
          throw e
        }
      } else {
        @Suppress("DEPRECATION")
        val picturesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
        val outDir = File(picturesDir, "TiebaLiquid")
        if (!outDir.exists()) outDir.mkdirs()
        val outFile = File(outDir, displayName)
        FileOutputStream(outFile).use { out ->
          out.write(bytes)
          out.flush()
        }
        MediaScannerConnection.scanFile(ctx, arrayOf(outFile.absolutePath), arrayOf(mimeType), null)
        displayName
      }
    }

    AsyncFunction("downloadImageToLocalAsync") { source: String, destDirName: String, fileBaseName: String ->
      val ctx = appContext.reactContext
        ?: throw IllegalStateException("React context unavailable")
      val bytes = readImageBytes(ctx, source)
      val (ext, mimeType) = sniffImageType(bytes)
      val safeDir = destDirName.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "tieba_stickers" }
      val safeBase = fileBaseName.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "sticker_${System.currentTimeMillis()}" }
      val outDir = File(ctx.filesDir, safeDir)
      if (!outDir.exists()) outDir.mkdirs()
      val outFile = File(outDir, "$safeBase.$ext")
      FileOutputStream(outFile).use { out ->
        out.write(bytes)
        out.flush()
      }
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
      val width = if (bounds.outWidth > 0) bounds.outWidth else 500
      val height = if (bounds.outHeight > 0) bounds.outHeight else 500
      mapOf(
        "localUri" to "file://${outFile.absolutePath}",
        "width" to width,
        "height" to height,
        "mimeType" to mimeType
      )
    }
  }
}
