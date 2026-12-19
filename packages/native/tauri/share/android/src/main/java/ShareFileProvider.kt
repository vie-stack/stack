package dev.viestack.plugins.share

import androidx.core.content.FileProvider

/** The share plugin's own provider class, so it can sit beside an app's own FileProvider. */
class ShareFileProvider : FileProvider()
