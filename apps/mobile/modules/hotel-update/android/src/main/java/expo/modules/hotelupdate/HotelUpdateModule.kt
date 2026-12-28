package expo.modules.hotelupdate

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.MessageDigest

private class UpdateException(message: String) : CodedException("ERR_HOTEL_UPDATE", message, null)

/** 校验下载好的安装包，并交给系统安装界面。是否安装由用户在系统提示里确认。 */
class HotelUpdateModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("HotelUpdate")

    AsyncFunction("installApk") { path: String, sha256: String? ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val file = if (path.startsWith("file:")) File(Uri.parse(path).path ?: path) else File(path)
      if (!file.isFile) throw UpdateException("安装包不存在")
      if (!sha256.isNullOrBlank() && sha256(file) != sha256.lowercase()) {
        file.delete()
        throw UpdateException("安装包校验失败")
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
        val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
        settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(settings)
        throw UpdateException("请允许安装应用后再更新")
      }
      val sharedDir = File(context.cacheDir, "updates")
      if (!sharedDir.exists() && !sharedDir.mkdirs()) throw UpdateException("无法保存安装包")
      val shared = File(sharedDir, "HotelAISystem-mobile.apk")
      if (file.canonicalPath != shared.canonicalPath) file.copyTo(shared, overwrite = true)
      val uri: Uri = FileProvider.getUriForFile(context, context.packageName + ".hotelupdate", shared)
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
    }
  }

  private fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }
}
