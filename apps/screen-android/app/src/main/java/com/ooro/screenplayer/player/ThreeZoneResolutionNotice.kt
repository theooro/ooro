package com.ooro.screenplayer.player

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun ThreeZoneResolutionNotice(widthPx: Int, heightPx: Int, minWidthPx: Int, minHeightPx: Int) {
    Box(
        Modifier.fillMaxSize().background(Color(0xFF101613)).testTag("three-zone-unsupported"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "Three-zone QR layout unavailable at ${widthPx}×${heightPx}. This layout requires at least ${minWidthPx}×${minHeightPx}; select map-enabled four-zone or another supported layout.",
            color = Color.White,
            fontSize = 20.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(32.dp),
        )
    }
}
