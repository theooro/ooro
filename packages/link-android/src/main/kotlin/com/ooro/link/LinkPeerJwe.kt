package com.ooro.link

import org.json.JSONObject
import java.math.BigInteger
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.util.Base64 as JBase64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** Compact RFC 7516 ECDH-ES/A256GCM peer ciphertext. It is separately protected from the backend JWE. */
object LinkPeerJwe {
    private val urlEncoder = JBase64.getUrlEncoder().withoutPadding()
    private val urlDecoder = JBase64.getUrlDecoder()

    fun encrypt(plaintext: ByteArray, recipientSpki: String, recipientKeyId: String, type: String): String {
        require(plaintext.size in 1..16_384 && recipientKeyId.isNotBlank() &&
            type in setOf("ooro-link-peer+jwe", "ooro-link-sealed+jwe"))
        val recipient = parsePublicKey(recipientSpki)
        val ephemeral = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val agreement = KeyAgreement.getInstance("ECDH").apply { init(ephemeral.private); doPhase(recipient, true) }
        val cek = concatKdf(agreement.generateSecret(), "A256GCM")
        val public = ephemeral.public as ECPublicKey
        val header = JSONObject().put("alg", "ECDH-ES").put("enc", "A256GCM").put("typ", type).put("kid", recipientKeyId)
            .put("epk", JSONObject().put("kty", "EC").put("crv", "P-256").put("x", urlEncoder.encodeToString(fixed(public.w.affineX, 32))).put("y", urlEncoder.encodeToString(fixed(public.w.affineY, 32))))
        val protected = urlEncoder.encodeToString(header.toString().toByteArray(StandardCharsets.UTF_8))
        val iv = ByteArray(12).also(java.security.SecureRandom()::nextBytes)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, SecretKeySpec(cek, "AES"), GCMParameterSpec(128, iv)); updateAAD(protected.toByteArray(StandardCharsets.US_ASCII)) }
        val encrypted = cipher.doFinal(plaintext)
        val tagStart = encrypted.size - 16
        return listOf(protected, "", urlEncoder.encodeToString(iv), urlEncoder.encodeToString(encrypted.copyOfRange(0, tagStart)), urlEncoder.encodeToString(encrypted.copyOfRange(tagStart, encrypted.size))).joinToString(".")
    }

    fun decrypt(compact: String, recipientPrivateKey: PrivateKey, recipientKeyId: String, expectedType: String): ByteArray {
        require(compact.toByteArray(StandardCharsets.UTF_8).size <= LinkOutbox.MAX_EVENT_BYTES)
        val parts = compact.split('.')
        require(parts.size == 5 && parts[1].isEmpty())
        val protectedBytes = urlDecoder.decode(parts[0])
        val header = JSONObject(String(protectedBytes, StandardCharsets.UTF_8))
        require(header.keys().asSequence().toSet() == setOf("alg", "enc", "typ", "kid", "epk"))
        require(header.getString("alg") == "ECDH-ES" && header.getString("enc") == "A256GCM")
        require(header.getString("typ") == expectedType && header.getString("kid") == recipientKeyId)
        val ephemeral = publicKey(header.getJSONObject("epk"))
        val agreement = KeyAgreement.getInstance("ECDH").apply { init(recipientPrivateKey); doPhase(ephemeral, true) }
        val cek = concatKdf(agreement.generateSecret(), "A256GCM")
        val iv = urlDecoder.decode(parts[2]).also { require(it.size == 12) }
        val ciphertext = urlDecoder.decode(parts[3])
        val tag = urlDecoder.decode(parts[4]).also { require(it.size == 16) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, SecretKeySpec(cek, "AES"), GCMParameterSpec(128, iv))
            updateAAD(parts[0].toByteArray(StandardCharsets.US_ASCII))
        }
        return cipher.doFinal(ciphertext + tag)
    }

    private fun parsePublicKey(spki: String) = KeyFactory.getInstance("EC").generatePublic(
        java.security.spec.X509EncodedKeySpec(JBase64.getDecoder().decode(spki)),
    ).also { require(it is ECPublicKey) }

    private fun publicKey(jwk: JSONObject) = run {
        require(jwk.keys().asSequence().toSet() == setOf("kty", "crv", "x", "y"))
        require(jwk.getString("kty") == "EC" && jwk.getString("crv") == "P-256")
        val parameters = AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }.getParameterSpec(ECParameterSpec::class.java)
        KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(BigInteger(1, urlDecoder.decode(jwk.getString("x"))), BigInteger(1, urlDecoder.decode(jwk.getString("y")))), parameters))
    }

    private fun concatKdf(shared: ByteArray, algorithm: String): ByteArray {
        val name = algorithm.toByteArray(StandardCharsets.US_ASCII)
        val otherInfo = uint32(name.size) + name + uint32(0) + uint32(0) + uint32(256)
        val digest = java.security.MessageDigest.getInstance("SHA-256").digest(uint32(1) + shared + otherInfo)
        return digest.copyOf(32)
    }
    private fun uint32(value: Int) = ByteBuffer.allocate(4).putInt(value).array()
    private fun fixed(value: BigInteger, size: Int): ByteArray {
        val raw = value.toByteArray().let { if (it.size > size && it[0] == 0.toByte()) it.copyOfRange(1, it.size) else it }
        require(raw.size <= size)
        return ByteArray(size).also { raw.copyInto(it, size - raw.size) }
    }
}
