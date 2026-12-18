package com.ooro.screenplayer.kiosk

internal fun lockTaskStartPermitted(sdkInt: Int, allowlisted: Boolean): Boolean = sdkInt >= 23 && allowlisted
