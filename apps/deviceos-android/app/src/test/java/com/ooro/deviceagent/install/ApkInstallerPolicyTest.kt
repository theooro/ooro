package com.ooro.deviceagent.install

import android.content.pm.PackageInstaller
import com.ooro.deviceagent.model.Release
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.fail
import org.junit.Assert.assertTrue
import org.junit.Test
import com.ooro.deviceagent.network.isSecureReleaseDownloadUrl
import com.ooro.deviceagent.sync.installationConfirmationState
import com.ooro.deviceagent.sync.isReleaseValidationFailure
import com.ooro.deviceagent.sync.reopensLocalFailureForRetry
import com.ooro.deviceagent.install.installerRequiresUserAction


class ApkInstallerPolicyTest {
    private val release = Release("release-1", "com.ooro.screenplayer", 12, "1.2.0", 26, 35, "a".repeat(64), "b".repeat(64), 1024)

    @Test
    fun pendingUserActionIsDurableAndNotReportedAsSuccess() {
        assertEquals("USER_APPROVAL_REQUIRED", installerCallbackState(PackageInstaller.STATUS_PENDING_USER_ACTION))
    }

    @Test
    fun packageInstallerSuccessIsSeparateFromHealth() {
        assertEquals("INSTALLER_SUCCEEDED", installerCallbackState(PackageInstaller.STATUS_SUCCESS))
        assertEquals("FAILED", installerCallbackState(PackageInstaller.STATUS_FAILURE))
    }

    @Test fun approvedReleaseMetadataMustMatchPackageVersionSdkHashAndSigner() {
        val release = Release("release-fixture", "com.ooro.screenplayer", 4, "fixture", 26, 35, "a".repeat(64), "b".repeat(64), 100)
        val metadata = ApkArchiveMetadata(release.packageName, 4, release.versionName, 26, 35, release.certificateSha256)
        validateReleaseMetadata(release, metadata, deviceSdk = 29, installedVersionCode = 3)
        validateReleaseArtifactIntegrity(release, 100, release.sha256)

        val rejected = listOf(
            { validateReleaseMetadata(release, metadata.copy(packageName = "unapproved.package"), 29) },
            { validateReleaseMetadata(release, metadata.copy(versionCode = 3), 29) },
            { validateReleaseMetadata(release, metadata.copy(versionName = "other"), 29) },
            { validateReleaseMetadata(release, metadata.copy(minSdk = 25), 29) },
            { validateReleaseMetadata(release, metadata.copy(targetSdk = 34), 29) },
            { validateReleaseMetadata(release, metadata.copy(certificateSha256 = "c".repeat(64)), 29) },
            { validateReleaseMetadata(release, metadata, 25) },
            { validateReleaseMetadata(release, metadata, 29, installedVersionCode = 5) },
            { validateReleaseArtifactIntegrity(release, 99, release.sha256) },
            { validateReleaseArtifactIntegrity(release, 100, "c".repeat(64)) },
        )
        rejected.forEach { reject ->
            try { reject(); throw AssertionError("Expected release validation rejection") } catch (_: IllegalStateException) { }
        }
        assertEquals(64, singleSignerCertificateSha256(listOf(byteArrayOf(1, 2, 3))).length)
        try { singleSignerCertificateSha256(listOf(byteArrayOf(1), byteArrayOf(2))); throw AssertionError("Expected multiple signer rejection") } catch (_: IllegalStateException) { }
    }

    @Test fun secureAssignedDownloadUrlsRejectHttpCredentialsAndMalformedUris() {
        assertTrue(isSecureReleaseDownloadUrl("https://cdn.example.invalid/release.apk?signature=fixture"))
        assertFalse(isSecureReleaseDownloadUrl("http://cdn.example.invalid/release.apk"))
        assertFalse(isSecureReleaseDownloadUrl("https://user:pass@cdn.example.invalid/release.apk"))
        assertFalse(isSecureReleaseDownloadUrl("not a url"))
    }

    @Test fun installationApprovalAndConfirmationStatesRemainDistinct() {
        assertFalse(installerRequiresUserAction(true))
        assertTrue(installerRequiresUserAction(false))
        assertTrue(silentInstallCapabilityEligible(isDeviceOwner = true, sdkInt = 29))
        assertFalse(silentInstallCapabilityEligible(isDeviceOwner = false, sdkInt = 29))
        assertFalse(silentInstallCapabilityEligible(isDeviceOwner = true, sdkInt = 25))
        assertEquals("INSTALLED_CONFIRMED", installationConfirmationState(true))
        assertEquals("FAILED", installationConfirmationState(false))
        assertTrue(isReleaseValidationFailure("APK_SHA256_MISMATCH"))
        assertTrue(isReleaseValidationFailure("RELEASE_URL_HTTPS_REQUIRED"))
        assertFalse(isReleaseValidationFailure("INSTALL_FAILED_USER_RESTRICTED"))
        assertTrue(reopensLocalFailureForRetry("VALIDATION_FAILED", "RETRY_WAIT"))
    }

    @Test fun approvedArtifactMetadataMustMatchPackageVersionHashSignerSdkAndSize() {
        validateReleaseArtifact(release, release.packageName, release.versionCode, release.sha256, release.certificateSha256, 29, release.sizeBytes)
        assertRejected("APK_SIZE_MISMATCH") { validateReleaseArtifact(release, release.packageName, 12, release.sha256, release.certificateSha256, 29, 1) }
        assertRejected("APK_SHA256_MISMATCH") { validateReleaseArtifact(release, release.packageName, 12, "c".repeat(64), release.certificateSha256, 29, release.sizeBytes) }
        assertRejected("APK_MIN_SDK_UNSUPPORTED") { validateReleaseArtifact(release, release.packageName, 12, release.sha256, release.certificateSha256, 25, release.sizeBytes) }
        assertRejected("APK_PACKAGE_MISMATCH") { validateReleaseArtifact(release, "com.attacker.app", 12, release.sha256, release.certificateSha256, 29, release.sizeBytes) }
        assertRejected("APK_VERSION_MISMATCH") { validateReleaseArtifact(release, release.packageName, 11, release.sha256, release.certificateSha256, 29, release.sizeBytes) }
        assertRejected("APK_SIGNATURE_MISSING") { validateReleaseArtifact(release, release.packageName, 12, release.sha256, null, 29, release.sizeBytes) }
        assertRejected("APK_CERTIFICATE_MISMATCH") { validateReleaseArtifact(release, release.packageName, 12, release.sha256, "c".repeat(64), 29, release.sizeBytes) }
    }

    private fun assertRejected(expected: String, block: () -> Unit) {
        try { block(); fail("Expected $expected") } catch (error: IllegalStateException) { assertEquals(expected, error.message) }
    }
}
