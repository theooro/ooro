package com.ooro.driver.location

/** State fence for the optional native provider used only while the pilot's Fused path is unavailable. */
class LocationProviderLifecycle {
    private var activeGeneration: Long? = null
    private var pilotEnabled = false
    private var finePermission = false
    private var nativeFallbackActive = false

    @Synchronized fun begin(generation: Long, locationEngineEnabled: Boolean, hasFinePermission: Boolean) {
        activeGeneration = generation
        pilotEnabled = locationEngineEnabled
        finePermission = hasFinePermission
        nativeFallbackActive = false
    }

    @Synchronized fun fusedUnavailable(generation: Long): Boolean = enableFallback(generation)

    @Synchronized fun registrationFailed(generation: Long): Boolean = enableFallback(generation)

    @Synchronized fun fusedAvailable(generation: Long): Boolean {
        if (activeGeneration != generation) return false
        nativeFallbackActive = false
        return true
    }

    @Synchronized fun acceptsNativeCallback(generation: Long): Boolean =
        activeGeneration == generation && nativeFallbackActive && pilotEnabled && finePermission

    @Synchronized fun stop() {
        activeGeneration = null
        pilotEnabled = false
        finePermission = false
        nativeFallbackActive = false
    }

    private fun enableFallback(generation: Long): Boolean {
        if (activeGeneration != generation || !pilotEnabled || !finePermission) return false
        nativeFallbackActive = true
        return true
    }
}
