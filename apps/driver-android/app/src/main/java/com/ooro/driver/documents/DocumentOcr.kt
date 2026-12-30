package com.ooro.driver.documents

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.ByteArrayOutputStream
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

/** Suggested names only: no identity-number extraction, persistence or identity verification. */
data class DocumentOcrSuggestion(val name: String)

fun interface DocumentOcrProvider {
    suspend fun suggest(image: Bitmap): DocumentOcrSuggestion?
}

object DocumentOcrNames {
    fun suggestedName(text: String): DocumentOcrSuggestion? {
        if (text.length > 16_384) return null
        val lines = text.lineSequence().map(String::trim).filter(String::isNotBlank).toList()
        val label = Regex("^(?:full\\s+name|name)\\s*[:：]?\\s*(.*)$", RegexOption.IGNORE_CASE)
        for ((index, line) in lines.withIndex()) {
            val match = label.matchEntire(line) ?: continue
            val candidate = match.groupValues[1].ifBlank { lines.getOrNull(index + 1).orEmpty() }.trim()
            if (candidate.length in 3..80 && candidate.all { it.isLetter() || it == ' ' || it == '-' || it == '\'' }
                && candidate.any(Char::isLetter)) return DocumentOcrSuggestion(candidate)
        }
        return null
    }
}

/** Bundled Latin model; never uses the Play-services model-download variant or a cloud recognizer. */
class BundledDocumentOcr : DocumentOcrProvider {
    override suspend fun suggest(image: Bitmap): DocumentOcrSuggestion? = suspendCoroutine { continuation ->
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        try {
            recognizer.process(InputImage.fromBitmap(image, 0))
                .addOnSuccessListener { text -> continuation.resume(DocumentOcrNames.suggestedName(text.text)) }
                .addOnFailureListener { continuation.resume(null) }
                .addOnCompleteListener { recognizer.close() }
        } catch (_: Exception) { recognizer.close(); continuation.resume(null) }
    }
}

/** Bound encoded bytes before decoding, and sample the image before allocating full pixels. */
object DocumentOcrImage {
    fun read(resolver: ContentResolver, uri: Uri, rotation: Int, cropSquare: Boolean): Bitmap {
        val angle = ((rotation % 360) + 360) % 360
        check(angle in listOf(0, 90, 180, 270)) { "Unsupported rotation" }
        val bytes = resolver.openInputStream(uri)?.use { stream ->
            ByteArrayOutputStream().use { out ->
                val chunk = ByteArray(8192)
                while (true) {
                    val count = stream.read(chunk)
                    if (count < 0) break
                    check(out.size() + count <= 10 * 1024 * 1024) { "Selected image is too large" }
                    out.write(chunk, 0, count)
                }
                out.toByteArray()
            }
        } ?: error("Selected image is unavailable")
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        check(bounds.outWidth > 0 && bounds.outHeight > 0) { "Image format is unsupported" }
        var sample = 1
        while (bounds.outWidth / sample > 2048 || bounds.outHeight / sample > 2048) sample *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        val source = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: error("Image could not be decoded")
        val rotated = if (angle == 0) source else Bitmap.createBitmap(source, 0, 0, source.width, source.height, Matrix().apply { postRotate(angle.toFloat()) }, true).also { source.recycle() }
        if (!cropSquare) return rotated
        val side = minOf(rotated.width, rotated.height)
        return Bitmap.createBitmap(rotated, (rotated.width - side) / 2, (rotated.height - side) / 2, side, side).also { if (it !== rotated) rotated.recycle() }
    }
}
