package dev.reykime.fooddex.downloads

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The app's side of [Downloads]: start, follow, cancel and install an update download. */
class FooddexDownloadsModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("FooddexDownloads")

    AsyncFunction("start") { url: String, fileName: String, size: Double, sha256: String?, texts: Map<String, Any?> ->
      fun text(k: String) = texts[k] as? String ?: ""
      @Suppress("UNCHECKED_CAST")
      val failed = (texts["failedBodies"] as? Map<String, Any?>)?.mapValues { it.value as? String ?: "" } ?: emptyMap()
      val template = Job(
        id = -1, fileName = fileName, size = size.toLong(), sha256 = sha256?.ifEmpty { null },
        channelId = text("channelId"), channelName = text("channelName"),
        readyTitle = text("readyTitle"), readyBody = text("readyBody"), failedTitle = text("failedTitle"),
        failedBodies = failed,
      )
      Downloads.start(context, url, text("title"), template).toDouble()
    }

    /** The current download, or null: state, bytes, and once ended its result ("ok", "network", "size", "hash"). */
    AsyncFunction("status") {
      val c = context
      val job = Downloads.job(c) ?: return@AsyncFunction null
      val p = Downloads.progress(c, job.id)
      val ended = if (p.state == "done" || p.state == "failed" || p.state == "missing") Downloads.finish(c, job.id) else job
      mapOf(
        "id" to job.id.toDouble(),
        "fileName" to job.fileName,
        "state" to p.state,
        "written" to p.written.toDouble(),
        "total" to (if (p.total > 0) p.total else job.size).toDouble(),
        "result" to ended?.result,
      )
    }

    AsyncFunction("cancel") { Downloads.cancel(context) }

    /** Opens Android's installer for the checked file; false when there is none. */
    AsyncFunction("install") {
      val intent = Downloads.installIntent(context) ?: return@AsyncFunction false
      (appContext.currentActivity ?: context).startActivity(intent)
      true
    }
  }
}
