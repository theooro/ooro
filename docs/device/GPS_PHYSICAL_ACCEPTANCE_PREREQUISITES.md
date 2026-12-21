# Physical GPS acceptance prerequisites

Physical GPS acceptance has not been established by API, unit, emulator, or browser tests. Do not use the MBOX board for this acceptance run until an operator separately authorizes and prepares it.

Before a supervised physical test, confirm all of the following:

1. The intended Screen Player build is installed and paired to a disposable, authorized test backend.
2. The device has a physical location receiver or supported location provider; the hardware capability and provider are confirmed, not inferred from Android APIs alone.
3. The required provider is enabled in device settings and can return a fresh fix.
4. Screen Player has the required location permission granted while in use; the test is conducted with an authorized operator and the applicable consent/active-duty policy.
5. A valid fix is available with in-range coordinates, an acceptable accuracy value, and a current timestamp.
6. The test backend accepts the authenticated report and returns it only to the authorized test map; verify stale/future/invalid rejection and recovery using synthetic API tests separately.

Record the build, device identity, provider state, permission state, fix timestamp and accuracy, backend environment, and sanitized request/result evidence. Do not record credentials or tokens. Do not treat a map tile render or a simulated location as GPS acceptance.
