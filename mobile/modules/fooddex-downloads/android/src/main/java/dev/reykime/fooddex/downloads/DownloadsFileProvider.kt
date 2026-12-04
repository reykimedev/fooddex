package dev.reykime.fooddex.downloads

import androidx.core.content.FileProvider

/** Its own class, so it can't clash with another library's FileProvider entry in the manifest. */
class DownloadsFileProvider : FileProvider()
