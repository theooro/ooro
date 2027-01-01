package com.ooro.screenplayer.manage

import android.content.Context
import android.util.Base64
import com.ooro.screenplayer.data.CredentialCipherPort
import com.ooro.screenplayer.data.DeviceStore
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec

class ManagementStore internal constructor(context: Context, private val cipher: CredentialCipherPort) {
    constructor(context: Context) : this(context, ManagementCipher())
    private val prefs = context.getSharedPreferences("deviceos_secure", Context.MODE_PRIVATE)
    fun credentials(): ManagementCredentials? = prefs.getString("credentials", null)?.let(::decode)
    fun save(value: ManagementCredentials) = check(write(value, cipher.encrypt(encode(value)), System.currentTimeMillis()))

    /** The same enrolment with its next token. False leaves the present one in place: it changed, or the new one cannot be read back. */
    fun renew(expected: ManagementCredentials, next: ManagementCredentials, now: Long = System.currentTimeMillis()): Boolean {
        if (next.token.isBlank() || next.managedDeviceId != expected.managedDeviceId || credentials() != expected) return false
        val encrypted = cipher.encrypt(encode(next))
        return decode(encrypted) == next && write(next, encrypted, now)
    }
    /** A clock that moved backwards makes it due, never later. An enrolment from before renewal has no date and is due. */
    fun renewalDue(now: Long = System.currentTimeMillis()): Boolean {
        fun within(key: String, span: Long) = prefs.getLong(key, 0L).let { it > 0 && now in it until it + span }
        return !within("credentials_saved_at", DeviceStore.TOKEN_RENEW_AFTER_MILLIS) && !within("renewal_tried_at", DeviceStore.TOKEN_RENEW_RETRY_MILLIS)
    }
    fun recordRenewalAttempt(now: Long = System.currentTimeMillis()) { prefs.edit().putLong("renewal_tried_at", now).apply() }
    fun clear() { prefs.edit().remove("credentials").remove("credentials_saved_at").remove("renewal_tried_at").apply() }

    private fun write(value: ManagementCredentials, encrypted: String, now: Long) =
        prefs.edit().putString("credentials", encrypted).putLong("credentials_saved_at", now).remove("renewal_tried_at").commit()
    private fun encode(value: ManagementCredentials) = JSONObject().put("managedDeviceId", value.managedDeviceId).put("displayId", value.displayId).put("credentialId", value.credentialId).put("token", value.token).toString()
    private fun decode(encrypted: String): ManagementCredentials? = runCatching { JSONObject(cipher.decrypt(encrypted)).let { json -> ManagementCredentials(json.getString("managedDeviceId"), json.getString("displayId"), json.getString("credentialId"), json.getString("token")) } }.getOrNull()
}

private class ManagementCipher : CredentialCipherPort {
    private val alias = "ooro-deviceos-credentials"
    private fun key() = (KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.getKey(alias, null) ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").apply { init(android.security.keystore.KeyGenParameterSpec.Builder(alias, android.security.keystore.KeyProperties.PURPOSE_ENCRYPT or android.security.keystore.KeyProperties.PURPOSE_DECRYPT).setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE).build()) }.generateKey())
    override fun encrypt(value: String): String { val cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE, key()); return Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray()), Base64.NO_WRAP) }
    override fun decrypt(value: String): String { val raw = Base64.decode(value, Base64.NO_WRAP); val cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw.copyOfRange(0, 12))); return String(cipher.doFinal(raw.copyOfRange(12, raw.size))) }
}
