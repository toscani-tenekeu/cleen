// Cleen for Android: the Kotlin side of the Rust commands. Rust scans and
// deletes files itself; this only does what needs Android: permissions,
// storage totals, the app list (caches, sizes, last use), Android's own
// clear-cache and uninstall screens, previews, opening files and updates.
package com.cleen.android

import android.Manifest
import android.app.Activity
import android.app.AppOpsManager
import android.app.usage.StorageStatsManager
import android.app.usage.UsageStatsManager
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.media.MediaScannerConnection
import android.media.ThumbnailUtils
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.StatFs
import android.os.storage.StorageManager
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.util.Size
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.concurrent.thread

@InvokeArg
class PkgArgs {
  var pkg: String = ""
}

@InvokeArg
class PathArgs {
  var path: String = ""
}

@InvokeArg
class PathsArgs {
  var paths: Array<String> = arrayOf()
}

@TauriPlugin(
  permissions = [
    // Android 10 only: later versions use "access to all files".
    Permission(strings = [Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE], alias = "storage"),
  ]
)
class CleenPlugin(private val activity: Activity) : Plugin(activity) {
  private val main = Handler(Looper.getMainLooper())
  private var uninstalling: String? = null
  @Volatile private var updateUrl: String? = null

  /** Runs `work` off the UI thread and answers with its result or its error. */
  private fun background(invoke: Invoke, work: () -> JSObject) {
    thread(name = "cleen-cmd") {
      try {
        invoke.resolve(work())
      } catch (e: Exception) {
        Log.w(TAG, "${invoke.command}: $e")
        invoke.reject(e.message ?: e.toString())
      }
    }
  }

  /** Opens an activity from the UI thread; answers with an error if none can. */
  private fun open(invoke: Invoke, intent: Intent, fail: String) {
    main.post {
      try {
        activity.startActivity(intent)
        invoke.resolve(JSObject())
      } catch (e: Exception) {
        invoke.reject(fail)
      }
    }
  }

  // ---------- the phone ----------

  @Command
  fun deviceInfo(invoke: Invoke) = background(invoke) {
    var total = 0L
    var free = 0L
    try {
      val ssm = activity.getSystemService(StorageStatsManager::class.java)
      total = ssm.getTotalBytes(StorageManager.UUID_DEFAULT)
      free = ssm.getFreeBytes(StorageManager.UUID_DEFAULT)
    } catch (e: Exception) {
      val fs = StatFs(Environment.getDataDirectory().path)
      total = fs.totalBytes
      free = fs.availableBytes
    }
    JSObject()
      .put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
      .put("sdk", Build.VERSION.SDK_INT)
      .put("total", total)
      .put("free", free)
      .put("root", Environment.getExternalStorageDirectory().absolutePath)
  }

  // ---------- permissions ----------

  private fun hasFiles(): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Environment.isExternalStorageManager()
    } else {
      ContextCompat.checkSelfPermission(activity, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
    }

  private fun hasUsage(): Boolean {
    val ops = activity.getSystemService(AppOpsManager::class.java)
    val mode = ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), activity.packageName)
    return mode == AppOpsManager.MODE_ALLOWED
  }

  private fun permissionsJson() = JSObject()
    .put("files", hasFiles())
    .put("usage", hasUsage())
    .put("sdk", Build.VERSION.SDK_INT)

  @Command
  fun permissions(invoke: Invoke) {
    invoke.resolve(permissionsJson())
  }

  @Command
  fun askFiles(invoke: Invoke) {
    if (hasFiles()) {
      invoke.resolve(permissionsJson())
      return
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      requestPermissionForAlias("storage", invoke, "afterStorage")
      return
    }
    val pkg = Uri.parse("package:${activity.packageName}")
    val own = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, pkg)
    val intent = if (own.resolveActivity(activity.packageManager) != null) own else Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
    try {
      startActivityForResult(invoke, intent, "afterSettings")
    } catch (e: Exception) {
      invoke.reject("This phone has no page to allow access to all files.")
    }
  }

  @PermissionCallback
  fun afterStorage(invoke: Invoke) {
    invoke.resolve(permissionsJson())
  }

  @ActivityCallback
  fun afterSettings(invoke: Invoke, result: ActivityResult) {
    invoke.resolve(permissionsJson())
  }

  @Command
  fun askUsage(invoke: Invoke) {
    if (hasUsage()) {
      invoke.resolve(permissionsJson())
      return
    }
    try {
      startActivityForResult(invoke, Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS), "afterSettings")
    } catch (e: Exception) {
      invoke.reject("This phone has no page to allow usage access.")
    }
  }

  // ---------- apps ----------

  private fun installedNames(): List<String> {
    val pm = activity.packageManager
    val list = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.getInstalledPackages(PackageManager.PackageInfoFlags.of(0))
    } else {
      @Suppress("DEPRECATION")
      pm.getInstalledPackages(0)
    }
    return list.map { it.packageName }
  }

  private fun isInstalled(pkg: String): Boolean = try {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.packageManager.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0))
    } else {
      @Suppress("DEPRECATION")
      activity.packageManager.getPackageInfo(pkg, 0)
    }
    true
  } catch (e: PackageManager.NameNotFoundException) {
    false
  }

  /** Every installed package name: Rust uses it to tell leftovers of removed apps. */
  @Command
  fun packages(invoke: Invoke) = background(invoke) {
    val arr = JSArray()
    installedNames().forEach { arr.put(it) }
    JSObject().put("items", arr)
  }

  /** Apps people use (with a launcher icon, or installed by them), with sizes and last use. */
  @Command
  fun apps(invoke: Invoke) = background(invoke) {
    val pm = activity.packageManager
    val usage = hasUsage()
    val now = System.currentTimeMillis()
    val lastUsed = HashMap<String, Long>()
    if (usage) {
      val usm = activity.getSystemService(UsageStatsManager::class.java)
      // Android keeps about two years of yearly totals.
      usm.queryAndAggregateUsageStats(now - 2L * 365 * 86_400_000L, now).forEach { (pkg, s) ->
        lastUsed[pkg] = maxOf(s.lastTimeUsed, if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) s.lastTimeVisible else 0L)
      }
    }
    val ssm = activity.getSystemService(StorageStatsManager::class.java)
    val user = Process.myUserHandle()
    val items = JSArray()
    val apps = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.getInstalledApplications(PackageManager.ApplicationInfoFlags.of(0))
    } else {
      @Suppress("DEPRECATION")
      pm.getInstalledApplications(0)
    }
    for (ai in apps) {
      if (ai.packageName == activity.packageName) continue
      val system = (ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0
      if (system && pm.getLaunchIntentForPackage(ai.packageName) == null) continue
      var cache = -1L
      var size = -1L
      if (usage) {
        try {
          val st = ssm.queryStatsForPackage(ai.storageUuid, ai.packageName, user)
          cache = st.cacheBytes
          size = st.appBytes + st.dataBytes
        } catch (e: Exception) {
        }
      }
      val installed = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          pm.getPackageInfo(ai.packageName, PackageManager.PackageInfoFlags.of(0)).firstInstallTime
        } else {
          @Suppress("DEPRECATION")
          pm.getPackageInfo(ai.packageName, 0).firstInstallTime
        }
      } catch (e: Exception) {
        0L
      }
      items.put(
        JSObject()
          .put("pkg", ai.packageName)
          .put("name", pm.getApplicationLabel(ai).toString())
          .put("system", system)
          .put("cache", cache)
          .put("size", size)
          .put("lastUsed", lastUsed[ai.packageName] ?: 0L)
          .put("installed", installed)
      )
    }
    JSObject().put("usage", usage).put("items", items)
  }

  @Command
  fun appIcon(invoke: Invoke) {
    val args = invoke.parseArgs(PkgArgs::class.java)
    background(invoke) {
      val d = activity.packageManager.getApplicationIcon(args.pkg)
      val px = 96
      val bmp = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
      val c = Canvas(bmp)
      d.setBounds(0, 0, px, px)
      d.draw(c)
      JSObject().put("url", dataUrl(bmp, Bitmap.CompressFormat.PNG, "image/png"))
    }
  }

  /** Android's page for one app: its Clear cache button is there. */
  @Command
  fun openAppInfo(invoke: Invoke) {
    val args = invoke.parseArgs(PkgArgs::class.java)
    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${args.pkg}"))
    open(invoke, intent, "Couldn't open the app's page in Settings.")
  }

  /** Android's own uninstall prompt; answers `{ removed }` once it's closed. */
  @Command
  fun uninstall(invoke: Invoke) {
    val args = invoke.parseArgs(PkgArgs::class.java)
    uninstalling = args.pkg
    try {
      startActivityForResult(invoke, Intent(Intent.ACTION_DELETE, Uri.parse("package:${args.pkg}")), "afterUninstall")
    } catch (e: Exception) {
      invoke.reject("Couldn't open Android's uninstall prompt.")
    }
  }

  @ActivityCallback
  fun afterUninstall(invoke: Invoke, result: ActivityResult) {
    val pkg = uninstalling ?: ""
    uninstalling = null
    invoke.resolve(JSObject().put("removed", pkg.isNotEmpty() && !isInstalled(pkg)))
  }

  /** Android 11+: the system's own prompt that clears every app's cache. */
  @Command
  fun clearAllCaches(invoke: Invoke) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      invoke.reject("Android 10 clears caches app by app: tap an app to open its page.")
      return
    }
    if (!hasFiles()) {
      invoke.reject("Allow access to all files first.")
      return
    }
    try {
      startActivityForResult(invoke, Intent(StorageManager.ACTION_CLEAR_APP_CACHE), "afterClearCaches")
    } catch (e: Exception) {
      invoke.reject("This phone doesn't offer clearing every cache at once. Tap an app to clear its cache.")
    }
  }

  @ActivityCallback
  fun afterClearCaches(invoke: Invoke, result: ActivityResult) {
    invoke.resolve(JSObject().put("done", result.resultCode == Activity.RESULT_OK))
  }

  // ---------- files ----------

  /** Tells the media library that these files are gone (Android 10 doesn't notice by itself). */
  @Command
  fun forget(invoke: Invoke) {
    val args = invoke.parseArgs(PathsArgs::class.java)
    try {
      if (args.paths.isNotEmpty()) MediaScannerConnection.scanFile(activity, args.paths, null, null)
    } catch (e: Exception) {
      Log.w(TAG, "forget: $e")
    }
    invoke.resolve(JSObject())
  }

  private fun dataUrl(bmp: Bitmap, format: Bitmap.CompressFormat, mime: String): String {
    val out = ByteArrayOutputStream()
    bmp.compress(format, 72, out)
    return "data:$mime;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
  }

  private fun mimeOf(path: String): String {
    val ext = path.substringAfterLast('.', "").lowercase()
    return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"
  }

  /** A small picture of a photo or a video, to check it before deleting. */
  @Command
  fun preview(invoke: Invoke) {
    val args = invoke.parseArgs(PathArgs::class.java)
    background(invoke) {
      val mime = mimeOf(args.path)
      val file = File(args.path)
      val px = 160
      val bmp: Bitmap? = when {
        mime.startsWith("image/") -> {
          val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
          BitmapFactory.decodeFile(args.path, o)
          var sample = 1
          while (o.outWidth / (sample * 2) >= px && o.outHeight / (sample * 2) >= px) sample *= 2
          BitmapFactory.decodeFile(args.path, BitmapFactory.Options().apply { inSampleSize = sample })
        }
        mime.startsWith("video/") -> try {
          ThumbnailUtils.createVideoThumbnail(file, Size(px, px), null)
        } catch (e: Exception) {
          null
        }
        else -> null
      }
      JSObject().put("url", if (bmp == null) "" else dataUrl(bmp, Bitmap.CompressFormat.JPEG, "image/jpeg"))
    }
  }

  /** Opens a file in the app that shows it. */
  @Command
  fun openFile(invoke: Invoke) {
    val args = invoke.parseArgs(PathArgs::class.java)
    try {
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", File(args.path))
      val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mimeOf(args.path)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      open(invoke, intent, "No app on this phone can open this file.")
    } catch (e: Exception) {
      invoke.reject("Couldn't open the file: ${e.message}")
    }
  }

  // ---------- updates and about ----------

  /** Asks GitHub for Cleen's newest release: `{ tag, available }`. */
  @Command
  fun checkUpdate(invoke: Invoke) = background(invoke) {
    val conn = java.net.URL(LATEST_URL).openConnection() as java.net.HttpURLConnection
    try {
      conn.connectTimeout = 8000
      conn.readTimeout = 8000
      conn.setRequestProperty("Accept", "application/vnd.github+json")
      conn.setRequestProperty("User-Agent", "Cleen-Android")
      if (conn.responseCode != 200) throw IllegalStateException("GitHub answered ${conn.responseCode}.")
      val json = org.json.JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
      val page = json.optString("html_url")
      var apk = ""
      val assets = json.optJSONArray("assets")
      if (assets != null) {
        for (i in 0 until assets.length()) {
          val u = assets.getJSONObject(i).optString("browser_download_url")
          if (u.endsWith(".apk")) apk = u
        }
      }
      // Only Cleen's own releases on GitHub are ever opened.
      updateUrl = listOf(apk, page).firstOrNull { it.startsWith(RELEASES_PREFIX) }
      JSObject().put("tag", json.optString("tag_name")).put("available", updateUrl != null)
    } finally {
      conn.disconnect()
    }
  }

  @Command
  fun openUpdate(invoke: Invoke) {
    val url = updateUrl
    if (url == null) {
      invoke.reject("Check for updates first.")
      return
    }
    open(invoke, Intent(Intent.ACTION_VIEW, Uri.parse(url)), "No browser on this phone can open the download.")
  }

  @Command
  fun openSource(invoke: Invoke) {
    open(invoke, Intent(Intent.ACTION_VIEW, Uri.parse(SOURCE_URL)), "No browser on this phone can open the link.")
  }

  companion object {
    const val TAG = "Cleen"
  }
}

private const val SOURCE_URL = "https://github.com/toscani-tenekeu/cleen"
private const val LATEST_URL = "https://api.github.com/repos/toscani-tenekeu/cleen/releases/latest"
private const val RELEASES_PREFIX = "https://github.com/toscani-tenekeu/cleen/releases/"
