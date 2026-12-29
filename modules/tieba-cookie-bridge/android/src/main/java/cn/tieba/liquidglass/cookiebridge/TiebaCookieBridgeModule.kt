package cn.tieba.liquidglass.cookiebridge

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.TransactionTooLargeException
import android.provider.MediaStore
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.CookieManager
import androidx.core.content.FileProvider
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.coroutines.resume

class TiebaCookieBridgeModule : Module() {
  companion object {
    private const val SECURE_KEY_ALIAS = "tieba_secure_vault_v1"
    private const val SECURE_PREFS_NAME = "tieba_secure_prefs_v1"
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private const val AES_GCM_TRANSFORMATION = "AES/GCM/NoPadding"
    private const val GCM_IV_LENGTH_BYTES = 12
    private const val GCM_TAG_LENGTH_BITS = 128

    private const val MAX_IMAGE_BYTES = 20L * 1024L * 1024L
    private const val MAX_APK_BYTES = 200L * 1024L * 1024L
    private const val MIN_APK_BYTES = 100L * 1024L
    private const val MAX_CLIPBOARD_LENGTH = 2048
    private const val MAX_SHARE_LENGTH = 4096
    private const val APK_UPDATES_DIR = "apk-updates"
    private const val IMG_TMP_DIR = "img-tmp"
  }

  private data class TempImageFile(
    val file: File,
    val ext: String,
    val mimeType: String
  )

  private val secureStorageLock = Any()
  private val downloadInProgress = AtomicBoolean(false)
  private val downloadCancelled = AtomicBoolean(false)
  private val activeDownloadConn = AtomicReference<HttpURLConnection?>(null)
  private val incomingShareObserved = AtomicBoolean(false)
  @Volatile private var pendingIncomingShare: String? = null

  // ---------------------------------------------------------------------------
  // AndroidKeyStore AES-256-GCM Encrypted Storage Helpers
  // ---------------------------------------------------------------------------

  private fun getOrCreateVaultKey(): SecretKey {
    val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existing = ks.getEntry(SECURE_KEY_ALIAS, null) as? KeyStore.SecretKeyEntry
    if (existing != null) {
      return existing.secretKey
    }
    val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    val spec = KeyGenParameterSpec.Builder(
      SECURE_KEY_ALIAS,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .setRandomizedEncryptionRequired(true)
      .build()
    keyGen.init(spec)
    return keyGen.generateKey()
  }

  private fun encryptSecureValue(plaintext: String): String {
    val key = getOrCreateVaultKey()
    val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, key)
    val iv = cipher.iv
    if (iv == null || iv.size != GCM_IV_LENGTH_BYTES) {
      throw IllegalStateException("Unexpected GCM IV length")
    }
    val ciphertext = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
    val ivB64 = Base64.encodeToString(iv, Base64.NO_WRAP)
    val ctB64 = Base64.encodeToString(ciphertext, Base64.NO_WRAP)
    return "v1:$ivB64:$ctB64"
  }

  private fun decryptSecureValue(encoded: String): String? {
    return try {
      val parts = encoded.split(":")
      if (parts.size != 3 || parts[0] != "v1") return null
      val iv = Base64.decode(parts[1], Base64.NO_WRAP)
      val ciphertext = Base64.decode(parts[2], Base64.NO_WRAP)
      if (iv.size != GCM_IV_LENGTH_BYTES || ciphertext.size < 16) return null
      val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
      val entry = ks.getEntry(SECURE_KEY_ALIAS, null) as? KeyStore.SecretKeyEntry ?: return null
      val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, entry.secretKey, GCMParameterSpec(GCM_TAG_LENGTH_BITS, iv))
      val plain = cipher.doFinal(ciphertext)
      String(plain, Charsets.UTF_8)
    } catch (_: Throwable) {
      null
    }
  }

  // ---------------------------------------------------------------------------
  // URL / Domain / SSRF / Path Security Helpers
  // ---------------------------------------------------------------------------

  private fun isDescendantOf(child: File, parent: File): Boolean {
    val parentCanonical = parent.canonicalPath.trimEnd(File.separatorChar) + File.separatorChar
    val childCanonical = child.canonicalPath
    return childCanonical.startsWith(parentCanonical)
  }

  private fun isAllowedBaiduCookieUrl(rawUrl: String): Boolean {
    return try {
      val trimmed = rawUrl.trim()
      if (trimmed.isEmpty() || trimmed.any { it.isISOControl() || it.isWhitespace() }) return false
      val url = URL(trimmed)
      if (!url.protocol.equals("https", ignoreCase = true)) return false
      if (url.userInfo != null) return false
      val host = url.host.lowercase()
      host == "baidu.com" || (host.endsWith(".baidu.com") && host.length > ".baidu.com".length && !host.startsWith("."))
    } catch (_: Throwable) {
      false
    }
  }

  private fun isBaiduImageHost(host: String): Boolean {
    val h = host.lowercase()
    return h == "baidu.com" || h.endsWith(".baidu.com") ||
      h == "bdstatic.com" || h.endsWith(".bdstatic.com") ||
      h == "bdimg.com" || h.endsWith(".bdimg.com") ||
      h == "bcebos.com" || h.endsWith(".bcebos.com")
  }

  private fun isAllowedBaiduShortLink(rawUrl: String): Boolean {
    return try {
      val trimmed = rawUrl.trim()
      if (trimmed.isEmpty() || trimmed.any { it.isISOControl() || it.isWhitespace() }) return false
      val url = URL(trimmed)
      val proto = url.protocol.lowercase()
      if (proto != "https" && proto != "http") return false
      if (url.userInfo != null) return false
      val host = url.host.lowercase()
      when {
        host == "mr.baidu.com" -> true
        host == "mbd.baidu.com" -> true
        host == "dwz.cn" -> true
        host == "jump2.bdimg.com" -> true
        (host == "tieba.baidu.com" || host == "c.tieba.baidu.com") &&
          url.path.startsWith("/mo/q/", ignoreCase = true) -> true
        else -> false
      }
    } catch (_: Throwable) {
      false
    }
  }

  private fun isForbiddenIpv4Bytes(b0: Int, b1: Int, b2: Int, b3: Int): Boolean {
    if (b0 == 0) return true // 0.0.0.0/8
    if (b0 == 10) return true // 10.0.0.0/8 private
    if (b0 == 100 && (b1 and 0xC0) == 64) return true // 100.64.0.0/10 CGNAT (RFC 6598)
    if (b0 == 127) return true // 127.0.0.0/8 loopback
    if (b0 == 169 && b1 == 254) return true // 169.254.0.0/16 link-local & cloud metadata
    if (b0 == 172 && b1 in 16..31) return true // 172.16.0.0/12 private
    if (b0 == 192 && b1 == 0 && b2 == 0) return true // 192.0.0.0/24 IETF
    if (b0 == 192 && b1 == 0 && b2 == 2) return true // 192.0.2.0/24 TEST-NET-1
    if (b0 == 192 && b1 == 168) return true // 192.168.0.0/16 private
    // Note: 198.18.0.0/15 is intentionally allowed for Clash/Mihomo/FlClash Fake-IP TUN proxies
    if (b0 == 198 && b1 == 51 && b2 == 100) return true // 198.51.100.0/24 TEST-NET-2
    if (b0 == 203 && b1 == 0 && b2 == 113) return true // 203.0.113.0/24 TEST-NET-3
    if (b0 >= 224) return true // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
    if (b0 == 255 && b1 == 255 && b2 == 255 && b3 == 255) return true
    return false
  }

  private fun isForbiddenIpAddress(addr: InetAddress): Boolean {
    if (addr.isAnyLocalAddress ||
      addr.isLoopbackAddress ||
      addr.isLinkLocalAddress ||
      addr.isSiteLocalAddress ||
      addr.isMulticastAddress
    ) {
      return true
    }

    val raw = addr.address ?: return true
    if (raw.size == 4) {
      return isForbiddenIpv4Bytes(
        raw[0].toInt() and 0xFF,
        raw[1].toInt() and 0xFF,
        raw[2].toInt() and 0xFF,
        raw[3].toInt() and 0xFF
      )
    }

    if (raw.size == 16) {
      val b0 = raw[0].toInt() and 0xFF
      val b1 = raw[1].toInt() and 0xFF
      val b2 = raw[2].toInt() and 0xFF
      val b3 = raw[3].toInt() and 0xFF

      // Unspecified (::) or Loopback (::1)
      val first15Zero = (0 until 15).all { raw[it].toInt() == 0 }
      val lastByte = raw[15].toInt() and 0xFF
      if (first15Zero && (lastByte == 0 || lastByte == 1)) return true

      // Unique Local Address: block real RFC 4193 ULA fd00::/8 and non-Fake-IP fc00::/8;
      // allow fc00::/18 used by Clash/Mihomo/FlClash IPv6 Fake-IP TUN proxies.
      if (b0 == 0xFD) return true
      if (b0 == 0xFC) {
        val isFakeIpv6 = b1 == 0x00 && (b2 and 0xC0) == 0x00
        if (!isFakeIpv6) return true
      }
      // Link-local fe80::/10
      if (b0 == 0xFE && (b1 and 0xC0) == 0x80) return true
      // Deprecated site-local fec0::/10
      if (b0 == 0xFE && (b1 and 0xC0) == 0xC0) return true
      // Multicast ff00::/8
      if (b0 == 0xFF) return true
      // Documentation 2001:db8::/32
      if (b0 == 0x20 && b1 == 0x01 && b2 == 0x0D && b3 == 0xB8) return true
      // Teredo 2001:0000::/32
      if (b0 == 0x20 && b1 == 0x01 && b2 == 0x00 && b3 == 0x00) return true

      // IPv4-mapped ::ffff:0:0/96
      val isIpv4Mapped = (0 until 10).all { raw[it].toInt() == 0 } &&
        (raw[10].toInt() and 0xFF) == 0xFF &&
        (raw[11].toInt() and 0xFF) == 0xFF
      if (isIpv4Mapped) {
        return isForbiddenIpv4Bytes(
          raw[12].toInt() and 0xFF,
          raw[13].toInt() and 0xFF,
          raw[14].toInt() and 0xFF,
          raw[15].toInt() and 0xFF
        )
      }

      // IPv4-compatible ::/96
      val isIpv4Compat = (0 until 12).all { raw[it].toInt() == 0 }
      if (isIpv4Compat) {
        return isForbiddenIpv4Bytes(
          raw[12].toInt() and 0xFF,
          raw[13].toInt() and 0xFF,
          raw[14].toInt() and 0xFF,
          raw[15].toInt() and 0xFF
        )
      }

      // NAT64 well-known prefix 64:ff9b::/96
      val isNat64 = b0 == 0x00 && b1 == 0x64 && b2 == 0xFF && b3 == 0x9B &&
        (4 until 12).all { raw[it].toInt() == 0 }
      if (isNat64) {
        return isForbiddenIpv4Bytes(
          raw[12].toInt() and 0xFF,
          raw[13].toInt() and 0xFF,
          raw[14].toInt() and 0xFF,
          raw[15].toInt() and 0xFF
        )
      }

      // 6to4 2002::/16 (embeds IPv4 in bytes 2..5)
      if (b0 == 0x20 && b1 == 0x02) {
        return isForbiddenIpv4Bytes(
          raw[2].toInt() and 0xFF,
          raw[3].toInt() and 0xFF,
          raw[4].toInt() and 0xFF,
          raw[5].toInt() and 0xFF
        )
      }

      return false
    }

    return true
  }

  private fun validatePublicHttpUrl(rawUrl: String, requireHttps: Boolean): URL {
    val trimmed = rawUrl.trim()
    if (trimmed.isEmpty() || trimmed.any { it.isISOControl() }) {
      throw IllegalArgumentException("URL 非法")
    }
    val url = URL(trimmed)
    val proto = url.protocol.lowercase()
    if (requireHttps) {
      if (proto != "https") {
        throw SecurityException("仅允许 HTTPS 安全协议")
      }
    } else if (proto != "https" && proto != "http") {
      throw SecurityException("仅允许 HTTP/HTTPS 协议")
    }
    if (url.userInfo != null) {
      throw SecurityException("禁止在 URL 中携带认证信息")
    }
    val host = url.host.trim().lowercase()
    if (host.isEmpty() ||
      host == "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.any { it.isWhitespace() }
    ) {
      throw SecurityException("禁止访问本地或内网地址")
    }

    val addresses = InetAddress.getAllByName(host)
    if (addresses.isEmpty()) {
      throw IllegalStateException("无法解析目标主机地址")
    }
    for (addr in addresses) {
      if (isForbiddenIpAddress(addr)) {
        throw SecurityException("禁止访问内网、回环或保留地址")
      }
    }
    return url
  }

  // ---------------------------------------------------------------------------
  // Safe Intent Extraction
  // ---------------------------------------------------------------------------

  private fun extractShareTextFromIntent(intent: Intent?): String? {
    return try {
      if (intent == null) return null
      if (intent.getBooleanExtra("__tieba_share_consumed__", false)) return null
      val extracted = when (intent.action) {
        Intent.ACTION_SEND -> {
          val extraText = try {
            intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()
          } catch (_: Throwable) {
            null
          }
          val clipText = try {
            intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()?.trim()
          } catch (_: Throwable) {
            null
          }
          val chosen = if (!extraText.isNullOrBlank()) extraText else clipText
          if (!chosen.isNullOrBlank()) {
            try {
              intent.putExtra("__tieba_share_consumed__", true)
            } catch (_: Throwable) {
            }
            chosen
          } else {
            null
          }
        }
        Intent.ACTION_VIEW -> {
          val dataStr = try {
            intent.dataString?.trim()
          } catch (_: Throwable) {
            null
          }
          if (!dataStr.isNullOrBlank() && !dataStr.startsWith("tiebaliquidapp://", ignoreCase = true)) {
            try {
              intent.putExtra("__tieba_share_consumed__", true)
            } catch (_: Throwable) {
            }
            dataStr
          } else {
            null
          }
        }
        else -> null
      }
      if (extracted != null && extracted.length > MAX_SHARE_LENGTH) {
        extracted.substring(0, MAX_SHARE_LENGTH)
      } else {
        extracted
      }
    } catch (_: Throwable) {
      null
    }
  }

  // ---------------------------------------------------------------------------
  // Streaming Image Reader & Strict Magic-Number Validation
  // ---------------------------------------------------------------------------

  private fun sniffImageType(header: ByteArray, len: Int): Pair<String, String> {
    if (len >= 3 &&
      header[0] == 0xFF.toByte() &&
      header[1] == 0xD8.toByte() &&
      header[2] == 0xFF.toByte()
    ) {
      return "jpg" to "image/jpeg"
    }
    if (len >= 8 &&
      header[0] == 0x89.toByte() &&
      header[1] == 0x50.toByte() &&
      header[2] == 0x4E.toByte() &&
      header[3] == 0x47.toByte() &&
      header[4] == 0x0D.toByte() &&
      header[5] == 0x0A.toByte() &&
      header[6] == 0x1A.toByte() &&
      header[7] == 0x0A.toByte()
    ) {
      return "png" to "image/png"
    }
    if (len >= 6) {
      val hdr = String(header, 0, 6, Charsets.US_ASCII)
      if (hdr == "GIF87a" || hdr == "GIF89a") {
        return "gif" to "image/gif"
      }
    }
    if (len >= 12 &&
      String(header, 0, 4, Charsets.US_ASCII) == "RIFF" &&
      String(header, 8, 4, Charsets.US_ASCII) == "WEBP"
    ) {
      return "webp" to "image/webp"
    }
    throw IllegalArgumentException("不支持的图片格式（仅支持 JPEG / PNG / GIF / WebP）")
  }

  private fun copyStreamToTempImage(ctx: Context, input: InputStream): TempImageFile {
    val tmpDir = File(ctx.cacheDir, IMG_TMP_DIR).apply { if (!exists()) mkdirs() }
    val tempFile = File(tmpDir, "img_${System.currentTimeMillis()}_${UUID.randomUUID().toString().take(8)}.tmp")
    val header = ByteArray(16)
    var headerLen = 0
    var total = 0L

    try {
      BufferedInputStream(input, 16384).use { buffered ->
        FileOutputStream(tempFile).use { output ->
          val buf = ByteArray(16384)
          while (true) {
            val n = buffered.read(buf)
            if (n == -1) break
            if (headerLen < header.size) {
              val copyLen = minOf(n, header.size - headerLen)
              System.arraycopy(buf, 0, header, headerLen, copyLen)
              headerLen += copyLen
            }
            total += n
            if (total > MAX_IMAGE_BYTES) {
              throw IllegalStateException("图片体积超过 20MB 限制")
            }
            output.write(buf, 0, n)
          }
          output.flush()
        }
      }
      if (total < 12L) {
        throw IllegalStateException("图片数据无效")
      }
      val (ext, mimeType) = sniffImageType(header, headerLen)
      return TempImageFile(tempFile, ext, mimeType)
    } catch (e: Throwable) {
      runCatching { tempFile.delete() }
      throw e
    }
  }

  private fun readImageToTempFile(ctx: Context, source: String): TempImageFile {
    val trimmed = source.trim()
    if (trimmed.isEmpty()) {
      throw IllegalArgumentException("图片路径为空")
    }

    if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
      var currentUrl = trimmed
      var redirects = 0
      var activeConn: HttpURLConnection? = null
      try {
        while (redirects < 8) {
          val parsedUrl = validatePublicHttpUrl(currentUrl, requireHttps = false)
          val candidate = (parsedUrl.openConnection() as? HttpURLConnection)
            ?: throw IllegalStateException("不支持的协议类型")
          try {
            candidate.instanceFollowRedirects = false
            candidate.connectTimeout = 15000
            candidate.readTimeout = 25000
            candidate.requestMethod = "GET"
            candidate.setRequestProperty(
              "User-Agent",
              "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
            )
            if (isBaiduImageHost(parsedUrl.host)) {
              candidate.setRequestProperty("Referer", "https://tieba.baidu.com/")
            }
            candidate.setRequestProperty("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")

            val status = candidate.responseCode
            if (status in listOf(301, 302, 303, 307, 308)) {
              val location = candidate.getHeaderField("Location")?.trim()
              candidate.disconnect()
              if (location.isNullOrBlank()) {
                throw IllegalStateException("图片重定向缺少 Location ($status)")
              }
              val nextUrl = URL(parsedUrl, location).toString()
              if (!nextUrl.startsWith("http://", ignoreCase = true) &&
                !nextUrl.startsWith("https://", ignoreCase = true)
              ) {
                throw SecurityException("图片重定向至非 HTTP 协议")
              }
              currentUrl = nextUrl
              redirects += 1
              continue
            }
            if (status !in 200..299) {
              candidate.disconnect()
              throw IllegalStateException("图片下载失败 (HTTP $status)")
            }
            val contentLength = candidate.contentLengthLong
            if (contentLength > MAX_IMAGE_BYTES) {
              candidate.disconnect()
              throw IllegalStateException("图片体积超过 20MB 限制")
            }
            activeConn = candidate
            break
          } catch (e: Throwable) {
            if (activeConn !== candidate) {
              runCatching { candidate.disconnect() }
            }
            throw e
          }
        }
        val conn = activeConn ?: throw IllegalStateException("图片重定向次数过多")
        return conn.inputStream.use { input ->
          copyStreamToTempImage(ctx, input)
        }
      } finally {
        runCatching { activeConn?.disconnect() }
      }
    }

    if (trimmed.startsWith("content://", ignoreCase = true)) {
      val uri = Uri.parse(trimmed)
      val ownUpdateAuthority = "${ctx.packageName}.tiebaupdate.fileprovider"
      if (uri.authority.equals(ownUpdateAuthority, ignoreCase = true)) {
        throw SecurityException("禁止通过图片接口访问更新包")
      }
      return ctx.contentResolver.openInputStream(uri)?.use { input ->
        copyStreamToTempImage(ctx, input)
      } ?: throw IllegalStateException("无法读取图片文件")
    }

    // Local file path: strictly restrict to canonical paths inside app's own cacheDir or filesDir
    val rawPath = if (trimmed.startsWith("file://", ignoreCase = true)) {
      Uri.parse(trimmed).path ?: throw IllegalArgumentException("本地文件路径无效")
    } else {
      trimmed
    }
    val canonicalFile = File(rawPath).canonicalFile
    val cacheRoot = ctx.cacheDir.canonicalFile
    val filesRoot = ctx.filesDir.canonicalFile
    val apkUpdatesRoot = File(cacheRoot, APK_UPDATES_DIR).canonicalFile

    val inAllowedDir = (isDescendantOf(canonicalFile, cacheRoot) && !isDescendantOf(canonicalFile, apkUpdatesRoot)) ||
      isDescendantOf(canonicalFile, filesRoot)
    if (!inAllowedDir) {
      throw SecurityException("禁止读取应用目录以外的本地文件")
    }
    if (!canonicalFile.exists() || !canonicalFile.isFile) {
      throw IllegalStateException("本地图片文件不存在")
    }
    if (canonicalFile.length() > MAX_IMAGE_BYTES) {
      throw IllegalStateException("图片体积超过 20MB 限制")
    }
    return FileInputStream(canonicalFile).use { input ->
      copyStreamToTempImage(ctx, input)
    }
  }

  // ---------------------------------------------------------------------------
  // APK Archive Verification & Path Helpers
  // ---------------------------------------------------------------------------

  private fun resolveCachedApkFile(ctx: Context, filePath: String): File {
    val trimmed = filePath.trim()
    if (trimmed.isEmpty()) {
      throw IllegalArgumentException("安装包路径为空")
    }
    val cacheDir = File(ctx.cacheDir, APK_UPDATES_DIR).canonicalFile
    val canonical = File(trimmed).canonicalFile
    if (!isDescendantOf(canonical, cacheDir)) {
      throw SecurityException("禁止访问更新缓存目录以外的安装包")
    }
    return canonical
  }

  private fun extractCertSha256List(pkgInfo: PackageInfo?): List<String> {
    if (pkgInfo == null) return emptyList()
    val sigBytesList = mutableListOf<ByteArray>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val signingInfo = pkgInfo.signingInfo
      if (signingInfo != null) {
        val sigs = if (signingInfo.hasMultipleSigners()) {
          signingInfo.apkContentsSigners
        } else {
          signingInfo.signingCertificateHistory?.takeIf { it.isNotEmpty() }
            ?: signingInfo.apkContentsSigners
        }
        sigs?.forEach { sigBytesList.add(it.toByteArray()) }
      }
    }
    if (sigBytesList.isEmpty()) {
      @Suppress("DEPRECATION")
      pkgInfo.signatures?.forEach { sigBytesList.add(it.toByteArray()) }
    }
    val md = MessageDigest.getInstance("SHA-256")
    return sigBytesList
      .map { bytes ->
        md.reset()
        md.digest(bytes).joinToString("") { "%02X".format(it) }
      }
      .distinct()
      .sorted()
  }

  @Suppress("DEPRECATION")
  private fun getInstalledPackageInfoWithSigs(ctx: Context): Pair<PackageInfo?, List<String>> {
    val pm = ctx.packageManager
    val primaryInfo = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val combinedFlags = PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
        pm.getPackageInfo(
          ctx.packageName,
          PackageManager.PackageInfoFlags.of(combinedFlags.toLong())
        )
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val combinedFlags = PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
        pm.getPackageInfo(ctx.packageName, combinedFlags)
      } else {
        pm.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNATURES)
      }
    } catch (_: Throwable) {
      null
    }
    var sigs = extractCertSha256List(primaryInfo)
    if (sigs.isEmpty() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val fallbackInfo = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          pm.getPackageInfo(
            ctx.packageName,
            PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNATURES.toLong())
          )
        } else {
          pm.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNATURES)
        }
      } catch (_: Throwable) {
        null
      }
      sigs = extractCertSha256List(fallbackInfo)
      if (primaryInfo == null && fallbackInfo != null) {
        return fallbackInfo to sigs
      }
    }
    return primaryInfo to sigs
  }

  @Suppress("DEPRECATION")
  private fun getArchivePackageInfoWithSigs(ctx: Context, apkFile: File): Pair<PackageInfo?, List<String>> {
    val pm = ctx.packageManager
    val primaryInfo = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val combinedFlags = PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
        pm.getPackageArchiveInfo(
          apkFile.absolutePath,
          PackageManager.PackageInfoFlags.of(combinedFlags.toLong())
        )
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        // Combine GET_SIGNING_CERTIFICATES with GET_SIGNATURES to avoid AOSP b/243324820
        // where signingInfo is null on Android 9-13 for APK archives.
        val combinedFlags = PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
        pm.getPackageArchiveInfo(apkFile.absolutePath, combinedFlags)
      } else {
        pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.GET_SIGNATURES)
      }
    } catch (_: Throwable) {
      null
    }
    var sigs = extractCertSha256List(primaryInfo)
    if (sigs.isEmpty() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val fallbackInfo = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          pm.getPackageArchiveInfo(
            apkFile.absolutePath,
            PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNATURES.toLong())
          )
        } else {
          pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.GET_SIGNATURES)
        }
      } catch (_: Throwable) {
        null
      }
      sigs = extractCertSha256List(fallbackInfo)
      if (primaryInfo == null && fallbackInfo != null) {
        return fallbackInfo to sigs
      }
    }
    return primaryInfo to sigs
  }

  private fun sanitizeSimpleName(raw: String, fallback: String, allowDot: Boolean): String {
    val trimmed = raw.trim()
    if (trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains("..") || trimmed.contains('\u0000')) {
      throw IllegalArgumentException("名称包含非法路径字符")
    }
    if (trimmed == "." || trimmed == "..") {
      throw IllegalArgumentException("名称非法")
    }
    val pattern = if (allowDot) Regex("[^a-zA-Z0-9._-]") else Regex("[^a-zA-Z0-9_-]")
    val cleaned = trimmed.replace(pattern, "_").trimStart('.')
    return if (cleaned.isBlank() || cleaned == "." || cleaned == "..") fallback else cleaned.take(96)
  }

  // ---------------------------------------------------------------------------
  // Module Definition
  // ---------------------------------------------------------------------------

  override fun definition() = ModuleDefinition {
    Name("TiebaCookieBridge")

    Events("onDownloadProgress", "onIncomingShare")

    OnStartObserving("onIncomingShare") {
      incomingShareObserved.set(true)
    }

    OnStopObserving("onIncomingShare") {
      incomingShareObserved.set(false)
    }

    OnNewIntent { intent ->
      val extracted = extractShareTextFromIntent(intent)
      if (!extracted.isNullOrBlank()) {
        if (incomingShareObserved.get()) {
          val delivered = try {
            sendEvent("onIncomingShare", mapOf("payload" to extracted))
            true
          } catch (_: Throwable) {
            false
          }
          pendingIncomingShare = if (delivered) null else extracted
        } else {
          pendingIncomingShare = extracted
        }
      }
    }

    // --- Hardware-backed AndroidKeyStore AES-256-GCM Secure Storage ---

    AsyncFunction("getSecureItemAsync") Coroutine { key: String ->
      withContext(Dispatchers.IO) {
        val ctx = appContext.reactContext ?: return@withContext null
        val cleanKey = key.trim()
        if (cleanKey.isEmpty() || cleanKey.length > 256) return@withContext null
        synchronized(secureStorageLock) {
          val prefs = ctx.getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE)
          val encoded = prefs.getString(cleanKey, null) ?: return@withContext null
          decryptSecureValue(encoded)
        }
      }
    }

    AsyncFunction("setSecureItemAsync") Coroutine { key: String, value: String ->
      withContext(Dispatchers.IO) {
        val ctx = appContext.reactContext ?: return@withContext false
        val cleanKey = key.trim()
        if (cleanKey.isEmpty() || cleanKey.length > 256) return@withContext false
        synchronized(secureStorageLock) {
          try {
            val encrypted = encryptSecureValue(value)
            val prefs = ctx.getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(cleanKey, encrypted).commit()
          } catch (_: Throwable) {
            false
          }
        }
      }
    }

    AsyncFunction("deleteSecureItemAsync") Coroutine { key: String ->
      withContext(Dispatchers.IO) {
        val ctx = appContext.reactContext ?: return@withContext false
        val cleanKey = key.trim()
        if (cleanKey.isEmpty() || cleanKey.length > 256) return@withContext false
        synchronized(secureStorageLock) {
          try {
            val prefs = ctx.getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().remove(cleanKey).commit()
          } catch (_: Throwable) {
            false
          }
        }
      }
    }

    // --- CookieManager (race-free, HTTPS *.baidu.com allowlisted, no main-thread flush ANR) ---

    AsyncFunction("getCookieAsync") { url: String ->
      val cleanUrl = url.trim()
      if (!isAllowedBaiduCookieUrl(cleanUrl)) {
        throw IllegalArgumentException("仅允许读取 https://*.baidu.com 的 Cookie")
      }
      val cm = CookieManager.getInstance()
      cm.getCookie(cleanUrl) ?: ""
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setCookieAsync") Coroutine { url: String, cookie: String ->
      val cleanUrl = url.trim()
      if (!isAllowedBaiduCookieUrl(cleanUrl)) {
        throw IllegalArgumentException("仅允许为 https://*.baidu.com 写入 Cookie")
      }
      if (cookie.isBlank() || cookie.contains('\r') || cookie.contains('\n') || cookie.contains('\u0000')) {
        throw IllegalArgumentException("Cookie 内容包含非法字符")
      }
      val written = withContext(Dispatchers.Main) {
        suspendCancellableCoroutine<Boolean> { cont ->
          val cm = CookieManager.getInstance()
          cm.setAcceptCookie(true)
          cm.setCookie(cleanUrl, cookie) { ok ->
            if (cont.isActive) cont.resume(ok)
          }
        }
      }
      withContext(Dispatchers.IO) {
        runCatching { CookieManager.getInstance().flush() }
      }
      written
    }

    AsyncFunction("clearAllCookiesAsync") Coroutine { ->
      withContext(Dispatchers.Main) {
        suspendCancellableCoroutine<Boolean> { cont ->
          val cm = CookieManager.getInstance()
          cm.removeAllCookies { ok ->
            if (cont.isActive) cont.resume(ok)
          }
        }
      }
      withContext(Dispatchers.IO) {
        runCatching { CookieManager.getInstance().flush() }
      }
      true
    }

    // --- Clipboard (privacy-safe & TransactionTooLarge-safe) ---

    AsyncFunction("copyToClipboardAsync") { text: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      val clipboard = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        ?: return@AsyncFunction false
      try {
        val clip = ClipData.newPlainText("tieba", text)
        clipboard.setPrimaryClip(clip)
        true
      } catch (_: TransactionTooLargeException) {
        false
      } catch (_: Throwable) {
        false
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("getClipboardTextAsync") {
      val ctx = appContext.reactContext ?: return@AsyncFunction ""
      try {
        val clipboard = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
          ?: return@AsyncFunction ""
        if (!clipboard.hasPrimaryClip()) return@AsyncFunction ""
        val desc = clipboard.primaryClipDescription ?: return@AsyncFunction ""

        // Skip sensitive clipboard content (passwords, OTPs, etc.) on API 33+ and compatible ROMs
        val extras = desc.extras
        if (extras != null) {
          val isSensitive = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            extras.getBoolean(ClipDescription.EXTRA_IS_SENSITIVE, false)
          } else {
            extras.getBoolean("android.content.extra.IS_SENSITIVE", false)
          }
          if (isSensitive) return@AsyncFunction ""
        }

        // Only read plain text clips; never trigger ContentProvider coercion on main thread
        if (!desc.hasMimeType(ClipDescription.MIMETYPE_TEXT_PLAIN)) {
          return@AsyncFunction ""
        }

        val clip = clipboard.primaryClip ?: return@AsyncFunction ""
        if (clip.itemCount <= 0) return@AsyncFunction ""
        val raw = clip.getItemAt(0)?.text?.toString()?.trim() ?: ""
        if (raw.length > MAX_CLIPBOARD_LENGTH) raw.substring(0, MAX_CLIPBOARD_LENGTH) else raw
      } catch (_: Throwable) {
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

    AsyncFunction("clearPendingIncomingShareAsync") {
      pendingIncomingShare = null
      true
    }.runOnQueue(Queues.MAIN)

    // --- Short-Link Redirect Resolver (Dispatchers.IO, strict allowlist + SSRF protection) ---

    AsyncFunction("resolveRedirectUrlAsync") Coroutine { shortUrl: String ->
      withContext(Dispatchers.IO) {
        val initialTrimmed = shortUrl.trim()
        if (!isAllowedBaiduShortLink(initialTrimmed)) {
          return@withContext initialTrimmed
        }

        var current = if (initialTrimmed.startsWith("http://", ignoreCase = true)) {
          "https://${initialTrimmed.substring("http://".length)}"
        } else {
          initialTrimmed
        }

        val tiebaSchemeRegex = Regex("^(?:com\\.baidu\\.tieba|tieba|tbpb|tbfrs)://", RegexOption.IGNORE_CASE)
        val tidRegex = Regex("""/p/\d{6,15}|[?&](?:tid|kz)=\d{6,15}""", RegexOption.IGNORE_CASE)

        var hops = 0
        var activeConn: HttpURLConnection? = null
        try {
          while (hops < 6) {
            val parsedUrl = try {
              validatePublicHttpUrl(current, requireHttps = true)
            } catch (_: Throwable) {
              break
            }

            val conn = (parsedUrl.openConnection() as? HttpURLConnection) ?: break
            activeConn = conn
            try {
              conn.instanceFollowRedirects = false
              conn.connectTimeout = 5000
              conn.readTimeout = 5000
              conn.requestMethod = "GET"
              conn.setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
              )

              val code = conn.responseCode
              if (code in listOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")?.trim()
                conn.disconnect()
                activeConn = null
                if (loc.isNullOrBlank()) break

                // Preserve native Tieba wakeup schemes directly without HTTP fetch
                if (tiebaSchemeRegex.containsMatchIn(loc)) {
                  current = loc
                  break
                }

                // Always resolve via URL(URL(current), loc) so relative paths with '://' in query work
                val resolvedNext = try {
                  URL(parsedUrl, loc).toString()
                } catch (_: Throwable) {
                  break
                }

                val isHttpNext = resolvedNext.startsWith("http://", ignoreCase = true) ||
                  resolvedNext.startsWith("https://", ignoreCase = true)
                if (!isHttpNext) {
                  break
                }

                val upgradedNext = if (resolvedNext.startsWith("http://", ignoreCase = true)) {
                  "https://${resolvedNext.substring("http://".length)}"
                } else {
                  resolvedNext
                }

                // Validate next hop host/IP BEFORE accepting or following it
                try {
                  validatePublicHttpUrl(upgradedNext, requireHttps = true)
                } catch (_: Throwable) {
                  break
                }

                current = upgradedNext
                if (tidRegex.containsMatchIn(current)) {
                  break
                }
                hops += 1
                continue
              }
              break
            } catch (_: Throwable) {
              break
            } finally {
              runCatching { conn.disconnect() }
              activeConn = null
            }
          }
        } finally {
          runCatching { activeConn?.disconnect() }
        }

        current
      }
    }

    // --- APK Self-Updater (Dispatchers.IO coroutine, single-flight, cancelable, HTTPS + SSRF + verification) ---

    AsyncFunction("cancelApkDownloadAsync") Coroutine { ->
      downloadCancelled.set(true)
      val conn = activeDownloadConn.getAndSet(null)
      if (conn != null) {
        withContext(Dispatchers.IO) {
          runCatching { conn.disconnect() }
        }
      }
      true
    }

    AsyncFunction("downloadApkAsync") Coroutine { url: String, fileName: String ->
      withContext(Dispatchers.IO) {
        val ctx = appContext.reactContext
          ?: throw IllegalStateException("React context unavailable")

        if (!downloadInProgress.compareAndSet(false, true)) {
          throw IllegalStateException("DOWNLOAD_IN_PROGRESS")
        }

        downloadCancelled.set(false)

        var partFile: File? = null
        var outFile: File? = null
        var activeConn: HttpURLConnection? = null
        try {
          val cleanedName = sanitizeSimpleName(fileName, "tieba-update.apk", allowDot = true)
          val safeName = if (cleanedName.endsWith(".apk", ignoreCase = true)) cleanedName else "$cleanedName.apk"

          val cacheDir = File(ctx.cacheDir, APK_UPDATES_DIR).canonicalFile
          if (!cacheDir.exists()) {
            cacheDir.mkdirs()
          }
          cacheDir.listFiles()?.forEach { f ->
            if (f.isFile && (f.name.endsWith(".apk") || f.name.endsWith(".part"))) {
              runCatching { f.delete() }
            }
          }

          val resolvedPart = File(cacheDir, "$safeName.part").canonicalFile
          val resolvedOut = File(cacheDir, safeName).canonicalFile
          if (!isDescendantOf(resolvedPart, cacheDir) || !isDescendantOf(resolvedOut, cacheDir)) {
            throw SecurityException("安装包缓存路径非法")
          }
          partFile = resolvedPart
          outFile = resolvedOut

          var currentUrl = url.trim()
          var redirects = 0
          while (redirects < 8) {
            if (downloadCancelled.get()) {
              throw IllegalStateException("DOWNLOAD_CANCELLED")
            }
            val parsedUrl = validatePublicHttpUrl(currentUrl, requireHttps = true)
            if (downloadCancelled.get()) {
              throw IllegalStateException("DOWNLOAD_CANCELLED")
            }
            val candidate = (parsedUrl.openConnection() as? HttpURLConnection)
              ?: throw IllegalStateException("仅支持 HTTPS 下载安装包")
            activeDownloadConn.set(candidate)
            if (downloadCancelled.get()) {
              activeDownloadConn.compareAndSet(candidate, null)
              runCatching { candidate.disconnect() }
              throw IllegalStateException("DOWNLOAD_CANCELLED")
            }
            try {
              candidate.instanceFollowRedirects = false
              candidate.connectTimeout = 15000
              candidate.readTimeout = 30000
              candidate.requestMethod = "GET"
              candidate.setRequestProperty("User-Agent", "Tieba-Liquid-Updater/1.3.0")
              candidate.setRequestProperty("Accept", "*/*")

              if (downloadCancelled.get()) {
                throw IllegalStateException("DOWNLOAD_CANCELLED")
              }
              val status = candidate.responseCode
              if (status in listOf(301, 302, 303, 307, 308)) {
                val location = candidate.getHeaderField("Location")?.trim()
                activeDownloadConn.compareAndSet(candidate, null)
                candidate.disconnect()
                if (location.isNullOrBlank()) {
                  throw IllegalStateException("Redirect without Location header ($status)")
                }
                val nextUrl = URL(parsedUrl, location).toString()
                if (!nextUrl.startsWith("https://", ignoreCase = true)) {
                  throw SecurityException("重定向目标必须使用 HTTPS 协议")
                }
                currentUrl = nextUrl
                redirects += 1
                continue
              }
              if (status !in 200..299) {
                activeDownloadConn.compareAndSet(candidate, null)
                candidate.disconnect()
                throw IllegalStateException("HTTP $status")
              }
              activeConn = candidate
              break
            } catch (e: Throwable) {
              if (activeConn !== candidate) {
                activeDownloadConn.compareAndSet(candidate, null)
                runCatching { candidate.disconnect() }
              }
              throw e
            }
          }

          val conn = activeConn ?: throw IllegalStateException("重定向次数过多")
          if (downloadCancelled.get()) {
            throw IllegalStateException("DOWNLOAD_CANCELLED")
          }
          val total = conn.contentLengthLong
          if (total > MAX_APK_BYTES) {
            throw IllegalStateException("安装包体积超过 200MB 安全上限")
          }

          val digest = MessageDigest.getInstance("SHA-256")
          var received = 0L
          var lastEmitMs = 0L

          BufferedInputStream(conn.inputStream, 32768).use { input ->
            FileOutputStream(resolvedPart).use { output ->
              val buf = ByteArray(32768)
              while (true) {
                if (downloadCancelled.get()) {
                  throw IllegalStateException("DOWNLOAD_CANCELLED")
                }
                val n = input.read(buf)
                if (n == -1) break
                received += n
                if (received > MAX_APK_BYTES) {
                  throw IllegalStateException("安装包体积超过 200MB 安全上限")
                }
                output.write(buf, 0, n)
                digest.update(buf, 0, n)

                val now = System.currentTimeMillis()
                if (now - lastEmitMs >= 120L) {
                  lastEmitMs = now
                  val pct = if (total > 0L) ((received * 100.0) / total).coerceIn(0.0, 100.0) else -1.0
                  runCatching {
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
              }
              output.flush()
            }
          }

          if (downloadCancelled.get()) {
            throw IllegalStateException("DOWNLOAD_CANCELLED")
          }

          if (total > 0L && received != total) {
            throw IllegalStateException("安装包下载不完整（已接收 ${received} B / 预期 ${total} B）")
          }

          if (received < MIN_APK_BYTES) {
            throw IllegalStateException("下载文件过小，可能镜像返回了错误页面 (${received} B)")
          }

          if (resolvedOut.exists()) resolvedOut.delete()
          if (!resolvedPart.renameTo(resolvedOut)) {
            resolvedPart.copyTo(resolvedOut, overwrite = true)
            resolvedPart.delete()
          }

          runCatching {
            sendEvent(
              "onDownloadProgress",
              mapOf(
                "received" to received.toDouble(),
                "total" to (if (total > 0L) total else received).toDouble(),
                "percent" to 100.0
              )
            )
          }

          val shaHex = digest.digest().joinToString("") { "%02X".format(it) }
          mapOf(
            "filePath" to resolvedOut.absolutePath,
            "size" to received.toDouble(),
            "sha256" to shaHex
          )
        } catch (e: Throwable) {
          runCatching { if (partFile?.exists() == true) partFile.delete() }
          if (downloadCancelled.get()) {
            runCatching { if (outFile?.exists() == true) outFile.delete() }
            throw IllegalStateException("DOWNLOAD_CANCELLED")
          }
          throw e
        } finally {
          val stray = activeDownloadConn.getAndSet(null)
          runCatching { stray?.disconnect() }
          runCatching { activeConn?.disconnect() }
          downloadInProgress.set(false)
        }
      }
    }

    AsyncFunction("deleteCachedApkAsync") Coroutine { filePath: String ->
      withContext(Dispatchers.IO) {
        val ctx = appContext.reactContext ?: return@withContext false
        try {
          val canonical = resolveCachedApkFile(ctx, filePath)
          if (canonical.exists() && canonical.isFile) {
            canonical.delete()
          } else {
            true
          }
        } catch (_: Throwable) {
          false
        }
      }
    }

    AsyncFunction("verifyApkArchiveAsync") Coroutine { filePath: String ->
      withContext(Dispatchers.IO) {
        val ctx = appContext.reactContext
          ?: throw IllegalStateException("React context unavailable")
        val canonical = resolveCachedApkFile(ctx, filePath)
        if (!canonical.exists() || !canonical.isFile) {
          return@withContext mapOf(
            "valid" to false,
            "packageName" to "",
            "expectedPackageName" to ctx.packageName,
            "packageMatches" to false,
            "versionName" to "",
            "versionCode" to 0.0,
            "signatureMatches" to false,
            "installedSignatures" to emptyList<String>(),
            "archiveSignatures" to emptyList<String>(),
            "reason" to "安装包文件不存在"
          )
        }

        val (_, installedSigs) = getInstalledPackageInfoWithSigs(ctx)
        val (archiveInfo, archiveSigs) = getArchivePackageInfoWithSigs(ctx, canonical)

        if (archiveInfo == null) {
          return@withContext mapOf(
            "valid" to false,
            "packageName" to "",
            "expectedPackageName" to ctx.packageName,
            "packageMatches" to false,
            "versionName" to "",
            "versionCode" to 0.0,
            "signatureMatches" to false,
            "installedSignatures" to installedSigs,
            "archiveSignatures" to archiveSigs,
            "reason" to "安装包解析失败，文件可能已损坏"
          )
        }

        val archivePkg = archiveInfo.packageName ?: ""
        val packageMatches = archivePkg == ctx.packageName
        val versionName = archiveInfo.versionName ?: ""
        val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          archiveInfo.longVersionCode
        } else {
          @Suppress("DEPRECATION")
          archiveInfo.versionCode.toLong()
        }
        val signatureMatches = installedSigs.isNotEmpty() &&
          archiveSigs.isNotEmpty() &&
          (installedSigs.toSet() == archiveSigs.toSet() || installedSigs.any { it in archiveSigs })
        val valid = packageMatches && signatureMatches

        val reason = when {
          !packageMatches ->
            "安装包应用标识不匹配（预期 ${ctx.packageName}，实际 ${archivePkg.ifBlank { "未知" }}）"
          archiveSigs.isEmpty() ->
            "无法读取安装包签名证书"
          !signatureMatches ->
            "新版本签名证书与当前已安装版本不一致（例如从测试签名升级为正式 Release 签名），系统禁止直接覆盖安装"
          else -> null
        }

        mapOf(
          "valid" to valid,
          "packageName" to archivePkg,
          "expectedPackageName" to ctx.packageName,
          "packageMatches" to packageMatches,
          "versionName" to versionName,
          "versionCode" to versionCode.toDouble(),
          "signatureMatches" to signatureMatches,
          "installedSignatures" to installedSigs,
          "archiveSignatures" to archiveSigs,
          "reason" to reason
        )
      }
    }

    AsyncFunction("exportApkToPublicDownloadsAsync") Coroutine { filePath: String, fileName: String ->
      withContext(Dispatchers.IO) {
        val ctx = appContext.reactContext
          ?: throw IllegalStateException("React context unavailable")
        val sourceFile = resolveCachedApkFile(ctx, filePath)
        if (!sourceFile.exists() || !sourceFile.isFile) {
          throw IllegalStateException("缓存安装包不存在，请重新下载")
        }

        val fallbackName = sourceFile.name.ifBlank { "tieba-liquid-update.apk" }
        val baseName = if (fileName.isBlank()) fallbackName else sanitizeSimpleName(fileName, fallbackName, allowDot = true)
        val displayName = if (baseName.endsWith(".apk", ignoreCase = true)) baseName else "$baseName.apk"
        val apkMime = "application/vnd.android.package-archive"

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val resolver = ctx.contentResolver
          val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, displayName)
            put(MediaStore.Downloads.MIME_TYPE, apkMime)
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.Downloads.IS_PENDING, 1)
          }
          val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException("无法创建下载目录文件")
          try {
            resolver.openOutputStream(uri)?.use { out ->
              FileInputStream(sourceFile).use { input ->
                val buf = ByteArray(32768)
                while (true) {
                  val n = input.read(buf)
                  if (n == -1) break
                  out.write(buf, 0, n)
                }
                out.flush()
              }
            } ?: throw IllegalStateException("无法写入公共下载目录")

            val doneValues = ContentValues().apply {
              put(MediaStore.Downloads.IS_PENDING, 0)
            }
            resolver.update(uri, doneValues, null, null)
            mapOf("displayName" to displayName, "uri" to uri.toString())
          } catch (e: Throwable) {
            runCatching { resolver.delete(uri, null, null) }
            throw e
          }
        } else {
          @Suppress("DEPRECATION")
          val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
          if (!downloadsDir.exists()) downloadsDir.mkdirs()
          val outFile = File(downloadsDir, displayName)
          FileInputStream(sourceFile).use { input ->
            FileOutputStream(outFile).use { out ->
              val buf = ByteArray(32768)
              while (true) {
                val n = input.read(buf)
                if (n == -1) break
                out.write(buf, 0, n)
              }
              out.flush()
            }
          }
          MediaScannerConnection.scanFile(ctx, arrayOf(outFile.absolutePath), arrayOf(apkMime), null)
          mapOf("displayName" to displayName, "uri" to Uri.fromFile(outFile).toString())
        }
      }
    }

    AsyncFunction("canRequestPackageInstallsAsync") {
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        try {
          ctx.packageManager.canRequestPackageInstalls()
        } catch (_: Throwable) {
          false
        }
      } else {
        true
      }
    }

    AsyncFunction("openUnknownSourcesSettingsAsync") {
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      val activity = appContext.currentActivity
      val pkgUri = Uri.parse("package:${ctx.packageName}")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val manageIntent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, pkgUri).apply {
          if (activity == null) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        try {
          if (activity != null) activity.startActivity(manageIntent) else ctx.startActivity(manageIntent)
          return@AsyncFunction true
        } catch (_: ActivityNotFoundException) {
          // Fall back to app details settings page on OEM ROMs lacking unknown-sources activity
        } catch (_: Throwable) {
          return@AsyncFunction false
        }
      }

      val detailsIntent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri).apply {
        if (activity == null) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        if (activity != null) activity.startActivity(detailsIntent) else ctx.startActivity(detailsIntent)
        true
      } catch (_: Throwable) {
        false
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("installApkAsync") Coroutine { filePath: String ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        false
      } else {
        val canonicalFile = withContext(Dispatchers.IO) {
          val file = try {
            resolveCachedApkFile(ctx, filePath)
          } catch (_: Throwable) {
            return@withContext null
          }
          if (!file.exists() || !file.isFile) return@withContext null
          val (archiveInfo, _) = getArchivePackageInfoWithSigs(ctx, file)
          if (archiveInfo == null || archiveInfo.packageName != ctx.packageName) {
            return@withContext null
          }
          file
        }
        if (canonicalFile == null) {
          false
        } else {
          withContext(Dispatchers.Main) {
            try {
              val uri = FileProvider.getUriForFile(
                ctx,
                "${ctx.packageName}.tiebaupdate.fileprovider",
                canonicalFile
              )
              val activity = appContext.currentActivity
              val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (activity == null) {
                  addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
              }
              if (activity != null) {
                activity.startActivity(intent)
              } else {
                ctx.startActivity(intent)
              }
              true
            } catch (_: Throwable) {
              false
            }
          }
        }
      }
    }

    // --- Streaming Image Gallery Save & Local Sticker Download ---

    AsyncFunction("saveImageToGalleryAsync") Coroutine { source: String ->
      withContext(Dispatchers.IO) {
        val ctx = appContext.reactContext
          ?: throw IllegalStateException("React context unavailable")
        val temp = readImageToTempFile(ctx, source)
        try {
          val uniqueSuffix = UUID.randomUUID().toString().replace("-", "").take(8)
          val displayName = "Tieba_${System.currentTimeMillis()}_${uniqueSuffix}.${temp.ext}"

          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = ctx.contentResolver
            val values = ContentValues().apply {
              put(MediaStore.Images.Media.DISPLAY_NAME, displayName)
              put(MediaStore.Images.Media.MIME_TYPE, temp.mimeType)
              put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/TiebaLiquid")
              put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
              ?: throw IllegalStateException("无法创建相册条目")
            try {
              resolver.openOutputStream(uri)?.use { out ->
                FileInputStream(temp.file).use { input ->
                  val buf = ByteArray(32768)
                  while (true) {
                    val n = input.read(buf)
                    if (n == -1) break
                    out.write(buf, 0, n)
                  }
                  out.flush()
                }
              } ?: throw IllegalStateException("无法写入相册")
              val doneValues = ContentValues().apply {
                put(MediaStore.Images.Media.IS_PENDING, 0)
              }
              resolver.update(uri, doneValues, null, null)
              displayName
            } catch (e: Throwable) {
              runCatching { resolver.delete(uri, null, null) }
              throw e
            }
          } else {
            @Suppress("DEPRECATION")
            val picturesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
            val outDir = File(picturesDir, "TiebaLiquid")
            if (!outDir.exists()) outDir.mkdirs()
            val outFile = File(outDir, displayName)
            FileInputStream(temp.file).use { input ->
              FileOutputStream(outFile).use { out ->
                val buf = ByteArray(32768)
                while (true) {
                  val n = input.read(buf)
                  if (n == -1) break
                  out.write(buf, 0, n)
                }
                out.flush()
              }
            }
            MediaScannerConnection.scanFile(ctx, arrayOf(outFile.absolutePath), arrayOf(temp.mimeType), null)
            displayName
          }
        } finally {
          runCatching { temp.file.delete() }
        }
      }
    }

    AsyncFunction("downloadImageToLocalAsync") Coroutine { source: String, destDirName: String, fileBaseName: String ->
      withContext(Dispatchers.IO) {
        val ctx = appContext.reactContext
          ?: throw IllegalStateException("React context unavailable")

        val safeDir = sanitizeSimpleName(destDirName, "tieba_stickers", allowDot = false)
        val safeBase = sanitizeSimpleName(
          fileBaseName,
          "sticker_${System.currentTimeMillis()}",
          allowDot = false
        )

        val filesRoot = ctx.filesDir.canonicalFile
        val outDir = File(filesRoot, safeDir).canonicalFile
        if (!isDescendantOf(outDir, filesRoot)) {
          throw SecurityException("目标目录超出应用私有目录范围")
        }
        if (!outDir.exists()) outDir.mkdirs()

        val temp = readImageToTempFile(ctx, source)
        try {
          val outFile = File(outDir, "$safeBase.${temp.ext}").canonicalFile
          if (!isDescendantOf(outFile, outDir)) {
            throw SecurityException("目标文件路径非法")
          }
          FileInputStream(temp.file).use { input ->
            FileOutputStream(outFile).use { out ->
              val buf = ByteArray(32768)
              while (true) {
                val n = input.read(buf)
                if (n == -1) break
                out.write(buf, 0, n)
              }
              out.flush()
            }
          }

          val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
          BitmapFactory.decodeFile(outFile.absolutePath, bounds)
          val width = if (bounds.outWidth > 0) bounds.outWidth else 500
          val height = if (bounds.outHeight > 0) bounds.outHeight else 500
          mapOf(
            "localUri" to Uri.fromFile(outFile).toString(),
            "width" to width,
            "height" to height,
            "mimeType" to temp.mimeType
          )
        } finally {
          runCatching { temp.file.delete() }
        }
      }
    }
  }
}
