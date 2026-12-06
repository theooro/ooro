@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.ooro.screenplayer.player

import android.content.Context
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.core.net.toUri
import java.io.File
import android.util.Log
import com.ooro.screenplayer.RuntimeDiagnostics

/** Media3 boundary. Playback remains local: callers pass a verified cached file URI. */
class Media3CreativePlayer(context: Context, private val creativeId: String, private val manifestVersion: Long, private val itemId: String, private val onStarted: () -> Unit = {}, private val onCompleted: (Long) -> Unit = {}, private val onFailed: (Throwable) -> Unit = {}, private val onStall: () -> Unit = {}, private val onPosition: (Long) -> Unit = {}, private val onVideoSize: (androidx.media3.common.VideoSize) -> Unit = {}, private val onFramePending: () -> Unit = {}, private val onFrameSlow: (Long) -> Unit = {}, private val onFirstFrame: (Long) -> Unit = {}, private val onFrameFailed: (Long) -> Unit = {}, repeatOne: Boolean = false) : AutoCloseable {
    val player: ExoPlayer = ExoPlayer.Builder(context).build().apply { volume = 0f; repeatMode = if (repeatOne) ExoPlayer.REPEAT_MODE_ONE else ExoPlayer.REPEAT_MODE_OFF }
    private val watchdog = android.os.Handler(android.os.Looper.getMainLooper()); private var lastPosition = -1L; private var stallCount = 0; private var closed = false
    private val firstFrame = FirstFrameVisibility()
    private val firstFrameDeadline = Runnable {
        firstFrame.markSlow(android.os.SystemClock.elapsedRealtime())?.let { elapsed ->
            RuntimeDiagnostics.increment(RuntimeDiagnostics.Counter.FIRST_FRAME_SLOW)
            Log.w("OoroScreen", "first frame slow elapsedMs=$elapsed thresholdMs=$KEEP_VIDEO_PLACEHOLDER_THRESHOLD_MS activityResumeDeltaMs=${com.ooro.screenplayer.RuntimeDiagnostics.activityResumeDeltaMs()} manifestVersion=$manifestVersion creativeId=$creativeId itemId=$itemId")
            onFrameSlow(elapsed)
        }
    }
    init {
        RuntimeDiagnostics.playerCreated()
        player.addListener(object : androidx.media3.common.Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (isPlaying) scheduleWatchdog()
                else watchdog.removeCallbacks(watchdogTick)
            }
            override fun onPlaybackStateChanged(state: Int) {
                if (state == androidx.media3.common.Player.STATE_ENDED) {
                    if (firstFrame.state == FirstFrameState.RENDERED) onCompleted(player.duration.coerceAtLeast(player.currentPosition))
                    else {
                        markFailed()
                        onFailed(IllegalStateException("FIRST_FRAME_NOT_RENDERED"))
                    }
                }
            }
            override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                watchdog.removeCallbacks(watchdogTick)
                if (markFailed() == null) onFrameFailed(0L)
                onFailed(error)
            }
            override fun onVideoSizeChanged(videoSize: androidx.media3.common.VideoSize) {
                Log.i("OoroScreen", "video size width=${videoSize.width} height=${videoSize.height} rotation=${videoSize.unappliedRotationDegrees} pixelRatio=${videoSize.pixelWidthHeightRatio}")
                onVideoSize(videoSize)
            }
        })
        player.addAnalyticsListener(object : AnalyticsListener {
            override fun onRenderedFirstFrame(eventTime: AnalyticsListener.EventTime, output: Any, renderTimeMs: Long) {
                val elapsed = firstFrame.rendered(android.os.SystemClock.elapsedRealtime()) ?: return
                watchdog.removeCallbacks(firstFrameDeadline)
                RuntimeDiagnostics.increment(RuntimeDiagnostics.Counter.FIRST_FRAME_RENDERED)
                val activityDelta = com.ooro.screenplayer.RuntimeDiagnostics.activityResumeDeltaMs()
                val firstAfterResume = com.ooro.screenplayer.RuntimeDiagnostics.markFirstVisibleFrameForActivity()
                Log.i("OoroScreen", "first frame rendered elapsedMs=$elapsed renderTimeMs=$renderTimeMs activityResumeDeltaMs=$activityDelta startupFirstFrame=$firstAfterResume manifestVersion=$manifestVersion creativeId=$creativeId itemId=$itemId")
                if (firstAfterResume && (activityDelta ?: 0L) > 5_000L) Log.w("OoroScreen", "first visible frame startup slow source=VIDEO thresholdMs=5000 activityResumeDeltaMs=$activityDelta manifestVersion=$manifestVersion creativeId=$creativeId itemId=$itemId")
                onStarted()
                onFirstFrame(elapsed)
            }
            override fun onVideoDecoderInitialized(eventTime: AnalyticsListener.EventTime, decoderName: String, initializedTimestampMs: Long, initializationDurationMs: Long) {
                RuntimeDiagnostics.decoderInitialized()
                Log.i("OoroScreen", "video decoder initialized name=$decoderName initMs=$initializationDurationMs")
            }

            override fun onVideoDecoderReleased(eventTime: AnalyticsListener.EventTime, decoderName: String) {
                RuntimeDiagnostics.decoderReleased()
            }
        })
    }
    fun play(localPath: String) {
        if (closed) return
        watchdog.removeCallbacks(watchdogTick)
        beginFirstFrameWindow()
        lastPosition = -1L
        stallCount = 0
        Log.i("OoroScreen", "media playback prepare requested file=${File(localPath).name} activityResumeDeltaMs=${com.ooro.screenplayer.RuntimeDiagnostics.activityResumeDeltaMs()}")
        player.setMediaItem(MediaItem.fromUri(File(localPath).toUri()))
        player.prepare()
        Log.i("OoroScreen", "media playback prepare returned activityResumeDeltaMs=${com.ooro.screenplayer.RuntimeDiagnostics.activityResumeDeltaMs()}")
        player.play()
    }
    private fun beginFirstFrameWindow() {
        watchdog.removeCallbacks(firstFrameDeadline)
        val now = android.os.SystemClock.elapsedRealtime()
        firstFrame.begin(now)
        onFramePending()
        watchdog.postDelayed(firstFrameDeadline, KEEP_VIDEO_PLACEHOLDER_THRESHOLD_MS)
    }
    fun videoSurfaceCreated() {
        if (closed) return
        Log.i("OoroScreen", "video output surface created manifestVersion=$manifestVersion creativeId=$creativeId itemId=$itemId")
        beginFirstFrameWindow()
    }
    fun videoSurfaceDestroyed() {
        if (closed) return
        Log.i("OoroScreen", "video output surface destroyed manifestVersion=$manifestVersion creativeId=$creativeId itemId=$itemId")
        watchdog.removeCallbacks(firstFrameDeadline)
        firstFrame.begin(android.os.SystemClock.elapsedRealtime())
        onFramePending()
    }
    private fun scheduleWatchdog() {
        watchdog.removeCallbacks(watchdogTick)
        if (!closed && player.isPlaying) watchdog.postDelayed(watchdogTick, 10_000)
    }
    private val watchdogTick = object : Runnable {
        override fun run() {
            if (closed || !player.isPlaying) return
            val position = player.currentPosition
            RuntimeDiagnostics.increment(RuntimeDiagnostics.Counter.POSITION_SAMPLE)
            onPosition(position)
            if (position == lastPosition) {
                stallCount++
                if (stallCount >= 2) { stallCount = 0; recover(); onStall() }
            } else { lastPosition = position; stallCount = 0 }
            scheduleWatchdog()
        }
    }
    fun recover() { beginFirstFrameWindow(); player.seekTo(0); player.prepare(); player.play() }
    private fun markFailed(): Long? {
        val elapsed = firstFrame.failed(android.os.SystemClock.elapsedRealtime())
        if (elapsed != null) {
            watchdog.removeCallbacks(firstFrameDeadline)
            Log.e("OoroScreen", "first frame failed elapsedMs=$elapsed manifestVersion=$manifestVersion creativeId=$creativeId itemId=$itemId")
            onFrameFailed(elapsed)
        }
        return elapsed
    }
    override fun close() { if (closed) return; closed = true; watchdog.removeCallbacks(watchdogTick); watchdog.removeCallbacks(firstFrameDeadline); player.release(); RuntimeDiagnostics.playerReleased(); Log.i("OoroScreen", "media playback released manifestVersion=$manifestVersion creativeId=$creativeId itemId=$itemId") }
}
