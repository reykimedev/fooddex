package dev.reykime.fooddex.downloads

import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/** What the app asked to download, kept so the receiver can check and announce it with the app closed. */
data class Job(
  val id: Long,
  val fileName: String,
  val size: Long,
  val sha256: String?,
  val channelId: String,
  val channelName: String,
  val readyTitle: String,
  val readyBody: String,
  val failedTitle: String,
  val failedBodies: Map<String, String>,
  /** null while running; then "ok", "network", "size" or "hash". */
  val result: String? = null,
) {
  fun toJson(): String = JSONObject()
    .put("id", id).put("fileName", fileName).put("size", size).put("sha256", sha256 ?: "")
    .put("channelId", channelId).put("channelName", channelName)
    .put("readyTitle", readyTitle).put("readyBody", readyBody).put("failedTitle", failedTitle)
    .put("failedBodies", JSONObject(failedBodies)).put("result", result ?: "")
    .toString()

  companion object {
    fun fromJson(s: String): Job {
      val o = JSONObject(s)
      val bodies = o.getJSONObject("failedBodies")
      return Job(
        id = o.getLong("id"), fileName = o.getString("fileName"), size = o.getLong("size"),
        sha256 = o.getString("sha256").ifEmpty { null },
        channelId = o.getString("channelId"), channelName = o.getString("channelName"),
        readyTitle = o.getString("readyTitle"), readyBody = o.getString("readyBody"), failedTitle = o.getString("failedTitle"),
        failedBodies = bodies.keys().asSequence().associateWith { bodies.getString(it) },
        result = o.getString("result").ifEmpty { null },
      )
    }
  }
}

/**
 * Update downloads through Android's DownloadManager: Android does the download itself, with its own
 * progress notification, so it keeps going when the app is in the background or closed. Only one at a
 * time. When it ends, the file is checked against the size and SHA-256 GitHub published; a file that
 * fails is deleted, so it can never be installed.
 */
object Downloads {
  private const val PREFS = "fooddex-downloads"
  private const val KEY = "job"
  private const val NOTIFICATION_ID = 7301
  private const val APK = "application/vnd.android.package-archive"

  private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  private fun manager(c: Context) = c.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
  private fun folder(c: Context) = File(c.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "updates")
  fun fileOf(c: Context, job: Job) = File(folder(c), job.fileName)

  @Synchronized fun job(c: Context): Job? = prefs(c).getString(KEY, null)?.let { runCatching { Job.fromJson(it) }.getOrNull() }
  @Synchronized private fun save(c: Context, job: Job?) {
    prefs(c).edit().apply { if (job == null) remove(KEY) else putString(KEY, job.toJson()) }.apply()
  }

  /** Starts a download (stopping and deleting any earlier one) and returns its id. */
  fun start(c: Context, url: String, title: String, template: Job): Long {
    cancel(c)
    folder(c).listFiles()?.forEach { it.delete() }
    val request = DownloadManager.Request(Uri.parse(url))
      .setTitle(title)
      .setMimeType(APK)
      .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
      .setDestinationInExternalFilesDir(c, Environment.DIRECTORY_DOWNLOADS, "updates/${template.fileName}")
    val id = manager(c).enqueue(request)
    save(c, template.copy(id = id, result = null))
    return id
  }

  /** Stops the download and forgets it. */
  fun cancel(c: Context) {
    val job = job(c) ?: return
    runCatching { manager(c).remove(job.id) }
    runCatching { fileOf(c, job).delete() }
    save(c, null)
    notifications(c).cancel(NOTIFICATION_ID)
  }

  data class Progress(val state: String, val written: Long, val total: Long)

  /** What DownloadManager says: "running", "paused", "pending", "done", "failed" or "missing". */
  fun progress(c: Context, id: Long): Progress {
    manager(c).query(DownloadManager.Query().setFilterById(id)).use { cur ->
      if (cur == null || !cur.moveToFirst()) return Progress("missing", 0, 0)
      val status = cur.getInt(cur.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
      val written = cur.getLong(cur.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
      val total = cur.getLong(cur.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
      val state = when (status) {
        DownloadManager.STATUS_RUNNING -> "running"
        DownloadManager.STATUS_PAUSED -> "paused"
        DownloadManager.STATUS_PENDING -> "pending"
        DownloadManager.STATUS_SUCCESSFUL -> "done"
        else -> "failed"
      }
      return Progress(state, written, total)
    }
  }

  /**
   * Once the download has ended: check it, keep the result and tell the user. Safe to call more than
   * once (the receiver and the app may both get here); only the first call checks and notifies.
   */
  @Synchronized fun finish(c: Context, id: Long): Job? {
    val job = job(c) ?: return null
    if (job.id != id || job.result != null) return job
    val result = when (progress(c, id).state) {
      "done" -> check(fileOf(c, job), job)
      "failed", "missing" -> "network"
      else -> return job // still going
    }
    if (result != "ok") runCatching { fileOf(c, job).delete() }
    val done = job.copy(result = result)
    save(c, done)
    runCatching { tell(c, done) }
    return done
  }

  private fun check(f: File, job: Job): String {
    if (!f.exists()) return "network"
    if (job.size > 0 && f.length() != job.size) return "size"
    val want = job.sha256 ?: return "ok"
    val digest = MessageDigest.getInstance("SHA-256")
    f.inputStream().use { input ->
      val buf = ByteArray(1 shl 16)
      while (true) {
        val n = input.read(buf)
        if (n < 0) break
        digest.update(buf, 0, n)
      }
    }
    val hex = digest.digest().joinToString("") { "%02x".format(it) }
    return if (hex == want.lowercase()) "ok" else "hash"
  }

  /** Android's installer for the checked file; null when there is none ready. */
  fun installIntent(c: Context): Intent? {
    val job = job(c) ?: return null
    val f = fileOf(c, job)
    if (job.result != "ok" || !f.exists()) return null
    val uri = FileProvider.getUriForFile(c, "${c.packageName}.fooddexdownloads", f)
    return Intent(Intent.ACTION_VIEW)
      .setDataAndType(uri, APK)
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
  }

  private fun notifications(c: Context) = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  /** "Ready to install" (a tap opens the installer) or "not installed" (a tap opens the app). */
  private fun tell(c: Context, job: Job) {
    val nm = notifications(c)
    if (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled()) return
    if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(job.channelId) == null) {
      nm.createNotificationChannel(NotificationChannel(job.channelId, job.channelName, NotificationManager.IMPORTANCE_DEFAULT))
    }
    val ok = job.result == "ok"
    val tap = (if (ok) installIntent(c) else null) ?: c.packageManager.getLaunchIntentForPackage(c.packageName) ?: return
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0)
    val icon = c.resources.getIdentifier("notification_icon", "drawable", c.packageName).takeIf { it != 0 } ?: c.applicationInfo.icon
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) android.app.Notification.Builder(c, job.channelId) else android.app.Notification.Builder(c)
    val body = if (ok) job.readyBody else job.failedBodies[job.result] ?: job.failedBodies["network"].orEmpty()
    builder
      .setSmallIcon(icon)
      .setContentTitle(if (ok) job.readyTitle else job.failedTitle)
      .setContentText(body)
      .setStyle(android.app.Notification.BigTextStyle().bigText(body))
      .setContentIntent(PendingIntent.getActivity(c, NOTIFICATION_ID, tap, flags))
      .setAutoCancel(true)
    nm.notify(NOTIFICATION_ID, builder.build())
  }
}
