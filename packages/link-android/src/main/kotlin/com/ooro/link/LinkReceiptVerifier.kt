package com.ooro.link

import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.AlgorithmParameters
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.KeyFactory
import java.security.PublicKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

/** A pinned backend key is obtained over authenticated HTTPS, never from the peer or the receipt. */
internal class LinkJwsVerifier(signingSpki: String, private val signingKid: String) {
    private val publicKey: PublicKey = KeyFactory.getInstance("EC").generatePublic(
        X509EncodedKeySpec(Base64.getDecoder().decode(signingSpki)),
    ).also {
        val params = AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }.getParameterSpec(ECParameterSpec::class.java)
        require(it is ECPublicKey && it.params.curve == params.curve && it.params.generator == params.generator && it.params.order == params.order && it.params.cofactor == params.cofactor)
    }

    fun verify(token: String, type: String): JSONObject? = runCatching {
        require(token.toByteArray(StandardCharsets.UTF_8).size <= 8192)
        val parts = token.split('.')
        require(parts.size == 3)
        val header = JSONObject(String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8))
        require(header.getString("alg") == "ES256")
        require(header.getString("typ") == type)
        require(header.getString("kid") == signingKid)
        require(!header.has("crit") && !header.has("b64"))
        val signature = Base64.getUrlDecoder().decode(parts[2])
        require(signature.size == 64)
        val verifier = Signature.getInstance("SHA256withECDSA")
        verifier.initVerify(publicKey)
        verifier.update("${parts[0]}.${parts[1]}".toByteArray(StandardCharsets.US_ASCII))
        require(verifier.verify(joseSignatureToDer(signature)))
        JSONObject(String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8))
    }.getOrNull()

    // JWS ES256 uses fixed-width R || S; JCA expects the standard ASN.1 DER encoding.
    private fun joseSignatureToDer(signature: ByteArray): ByteArray {
        fun integer(offset: Int): ByteArray {
            var start = offset
            while (start < offset + 31 && signature[start] == 0.toByte()) start++
            val value = signature.copyOfRange(start, offset + 32)
            val positive = if (value[0].toInt() and 0x80 != 0) byteArrayOf(0) + value else value
            return byteArrayOf(2, positive.size.toByte()) + positive
        }
        val body = integer(0) + integer(32)
        return byteArrayOf(0x30, body.size.toByte()) + body
    }
}

/** A backend receipt can release a queued origin record only after standard JCA verification. */
class LinkReceiptVerifier(signingSpki: String, signingKid: String) {
    private val verifier = LinkJwsVerifier(signingSpki, signingKid)
    internal fun verify(token: String): JSONObject? = verifier.verify(token, "ooro-link-receipt+jws")
}
