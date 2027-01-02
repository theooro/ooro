package com.ooro.screenplayer.data

import android.util.Log
import java.io.File
import java.io.RandomAccessFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Space set aside so that a play already on screen can be recorded when the disk is full. Giving it up makes room
 * for the records in hand; no new play may start until it has been set aside again.
 */
internal class ProofReserve(private val file: File, private val bytes: Int = BYTES) {
    /** True once the space is really held, written out rather than only promised by the file system. */
    suspend fun hold(): Boolean = withContext(Dispatchers.IO) {
        if (file.length() == bytes.toLong()) return@withContext true
        runCatching {
            RandomAccessFile(file, "rw").use { out ->
                out.setLength(0)
                val block = ByteArray(64 * 1024)
                var left = bytes
                while (left > 0) { val size = minOf(left, block.size); out.write(block, 0, size); left -= size }
                out.fd.sync()
            }
            file.length() == bytes.toLong()
        }.getOrElse { error ->
            Log.e("OoroPlayback", "proof reserve not held reason=${error.javaClass.simpleName}")
            file.delete()
            false
        }
    }

    /** True if this freed space. */
    suspend fun release(): Boolean = withContext(Dispatchers.IO) { file.length() > 0 && file.delete() }

    companion object { const val BYTES = 4 * 1024 * 1024 }
}
