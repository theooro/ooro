package com.ooro.screenplayer.player

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import com.ooro.screenplayer.R

/**
 * What passengers see when there is nothing to show: the startup branding and no technical text.
 * It is not advertising and records no proof of play. Reasons belong in the log and technician console.
 */
@Composable
internal fun NeutralOoro(modifier: Modifier = Modifier) {
    Box(modifier.background(Color(0xFF101820)).testTag("ooro-neutral"), contentAlignment = Alignment.Center) {
        Image(painterResource(R.drawable.ooro_logo), "OORO", Modifier.fillMaxSize(0.4f), contentScale = ContentScale.Fit)
    }
}
