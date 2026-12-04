package dev.reykime.fooddex.downloads

import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Runs when DownloadManager ends a download, even with Fooddex closed: checks the APK and tells the
 * user it is ready to install (or why it failed). The check reads the whole file, so it runs off the
 * main thread, within the time Android gives a receiver.
 */
class DownloadDoneReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
    val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
    val app = context.applicationContext
    val pending = goAsync()
    Thread {
      try {
        Downloads.finish(app, id)
      } catch (_: Throwable) {
        // Nothing to tell: the app looks again when it opens.
      } finally {
        pending.finish()
      }
    }.start()
  }
}
