package com.ooro.link

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.nio.charset.StandardCharsets
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.UUID
import org.json.JSONObject

/** Per-install P-256 signing key. The private key remains in AndroidKeyStore. */
data class LinkSigningIdentity internal constructor(val keyId: String, val publicSpki: String, internal val privateKey: PrivateKey) {
    fun enrollmentProof(deviceBinding: String): String {
        require(deviceBinding.length in 8..160)
        return LinkCompactSigner.sign(JSONObject().put("v", 1).put("kid", keyId).put("deviceBinding", deviceBinding), privateKey, "ooro-link-key+jws", keyId)
    }

    fun peerChallengeProof(grantId: String, epoch: String, nonce: String, localKeyId: String,
                           peerKeyId: String, expiresAt: Long): String {
        UUID.fromString(grantId); UUID.fromString(epoch); UUID.fromString(nonce)
        require(localKeyId == keyId && peerKeyId != keyId && expiresAt > 0)
        return LinkCompactSigner.sign(JSONObject().put("v", 1).put("gid", grantId).put("epoch", epoch)
            .put("nonce", nonce).put("local", localKeyId).put("peer", peerKeyId).put("exp", expiresAt),
            privateKey, "ooro-link-peer+jws", keyId)
    }

    companion object {
        private const val PREFS = "ooro_link_signing_identity_v1"
        private const val ID = "key_id"
        private const val ALIAS_PREFIX = "ooro.link.es256."
        private val lock = Any()

        fun getOrCreate(context: Context): LinkSigningIdentity = synchronized(lock) {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val currentId = prefs.getString(ID, null)?.let { runCatching { UUID.fromString(it); it }.getOrNull() }
            val currentAlias = currentId?.let { ALIAS_PREFIX + it }
            if (currentId != null && currentAlias != null && keyStore.containsAlias(currentAlias)) {
                val privateKey = keyStore.getKey(currentAlias, null) as? PrivateKey
                    ?: throw IllegalStateException("Link signing key is unavailable")
                val publicKey = keyStore.getCertificate(currentAlias)?.publicKey
                    ?: throw IllegalStateException("Link signing certificate is unavailable")
                return@synchronized LinkSigningIdentity(currentId, Base64.getEncoder().encodeToString(publicKey.encoded), privateKey)
            }

            // Missing keystore material must rotate identity; reusing an enrolled id with a new key is forbidden.
            val keyId = UUID.randomUUID().toString()
            val alias = ALIAS_PREFIX + keyId
            val generated = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").apply {
                initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .build())
            }.generateKeyPair()
            check(prefs.edit().putString(ID, keyId).commit()) { "Link key identity could not be stored" }
            LinkSigningIdentity(keyId, Base64.getEncoder().encodeToString(generated.public.encoded), generated.private)
        }
    }
}

/** Compact ES256 JWS with JOSE's fixed-width R||S signature representation. */
object LinkCompactSigner {
    private val encoder = Base64.getUrlEncoder().withoutPadding()

    fun sign(payload: JSONObject, privateKey: PrivateKey, type: String, keyId: String): String {
        require(type in setOf("ooro-link-key+jws", "ooro-link-peer+jws", "ooro-link-msg+jws", "ooro-link-grant+jws"))
        require(keyId.length in 1..128)
        val protected = encoder.encodeToString(JSONObject().put("alg", "ES256").put("typ", type).put("kid", keyId)
            .toString().toByteArray(StandardCharsets.UTF_8))
        val body = encoder.encodeToString(payload.toString().toByteArray(StandardCharsets.UTF_8))
        val input = "$protected.$body"
        val signer = Signature.getInstance("SHA256withECDSA").apply { initSign(privateKey); update(input.toByteArray(StandardCharsets.US_ASCII)) }
        return "$input.${encoder.encodeToString(derToJose(signer.sign()))}"
    }

    private fun derToJose(signature: ByteArray): ByteArray {
        if (signature.size == 64) return signature
        var offset = 0
        require(signature.getOrNull(offset++) == 0x30.toByte())
        val sequenceLength = readLength(signature, offset).also { offset = it.second }.first
        require(sequenceLength == signature.size - offset)
        val r = readInteger(signature, offset).also { offset = it.second }.first
        val s = readInteger(signature, offset).also { offset = it.second }.first
        require(offset == signature.size)
        return fixed(r) + fixed(s)
    }

    private fun readInteger(input: ByteArray, start: Int): Pair<ByteArray, Int> {
        require(input.getOrNull(start) == 0x02.toByte())
        val (length, content) = readLength(input, start + 1)
        require(length in 1..33 && content + length <= input.size)
        val value = input.copyOfRange(content, content + length).dropWhile { it == 0.toByte() }.toByteArray()
        require(value.isNotEmpty() && value.size <= 32)
        return value to (content + length)
    }

    private fun readLength(input: ByteArray, start: Int): Pair<Int, Int> {
        val first = input.getOrNull(start)?.toInt()?.and(0xff) ?: throw IllegalArgumentException("Bad ECDSA signature")
        if (first < 0x80) return first to (start + 1)
        val count = first and 0x7f
        require(count in 1..2 && start + count < input.size)
        var length = 0
        repeat(count) { index -> length = (length shl 8) or (input[start + 1 + index].toInt() and 0xff) }
        return length to (start + 1 + count)
    }

    private fun fixed(value: ByteArray): ByteArray {
        require(value.size in 1..32)
        return ByteArray(32).also { value.copyInto(it, 32 - value.size) }
    }
}
