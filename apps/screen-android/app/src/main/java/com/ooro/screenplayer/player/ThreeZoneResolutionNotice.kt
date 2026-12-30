package com.ooro.screenplayer.player

import android.util.Log
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag

@Composable
fun ThreeZoneResolutionNotice(widthPx: Int, heightPx: Int, minWidthPx: Int, minHeightPx: Int) {
    LaunchedEffect(widthPx, heightPx) {
        Log.w("OoroScreen", "three-zone layout needs ${minWidthPx}x$minHeightPx, screen is ${widthPx}x$heightPx; showing neutral content")
    }
    Box(Modifier.fillMaxSize().testTag("three-zone-unsupported")) { NeutralOoro(Modifier.fillMaxSize()) }
}
