package com.ooro.driver

import com.ooro.driver.network.HttpDriverApi
import com.ooro.driver.network.ShiftOption
import com.ooro.driver.network.autoShiftChoice
import com.ooro.driver.domain.NormalizedRideEvent
import com.ooro.driver.domain.RideEventType
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

/** Drives the real HTTP client against a stub that answers like the API. */
class HttpDriverApiShiftTest {
    private val requests = mutableListOf<Pair<String, String>>()
    private val requestHeaders = mutableListOf<Pair<String, String>>()
    private val replies = mutableMapOf<String, String>()
    private val server = ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"))

    init {
        thread(isDaemon = true) {
            while (!server.isClosed) runCatching { server.accept().use(::answer) }
        }
    }

    private fun answer(socket: Socket) {
        val input = socket.getInputStream().buffered()
        fun line() = buildString { while (true) { val c = input.read(); if (c < 0 || c == '\n'.code) break; if (c != '\r'.code) append(c.toChar()) } }
        val (method, path) = line().split(" ")
        var length = 0
        while (true) {
            val header = line()
            if (header.isEmpty()) break
            if (header.startsWith("Content-Length:", true)) length = header.substringAfter(':').trim().toInt()
            if (header.startsWith("X-Ooro-Event-Ownership:", true)) requestHeaders += "X-Ooro-Event-Ownership" to header.substringAfter(':').trim()
        }
        val body = ByteArray(length).also { var read = 0; while (read < length) read += input.read(it, read, length - read) }
        val key = "$method $path"
        requests += key to String(body)
        val reply = (replies[key] ?: "{}").toByteArray()
        val status = if (key in replies) "200 OK" else "404 Not Found"
        socket.getOutputStream().run { write("HTTP/1.1 $status\r\nContent-Type: application/json\r\nContent-Length: ${reply.size}\r\nConnection: close\r\n\r\n".toByteArray()); write(reply); flush() }
    }
    private val api = HttpDriverApi("http://127.0.0.1:${server.localPort}") { "token" }

    @After fun stop() = server.close()

    @Test fun onlyApprovedVehiclesCanBePaired() = runBlocking {
        replies["GET /api/vehicles"] = """{"data":[{"id":"v1","registrationNumber":"KA01A1","status":"ACTIVE"},{"id":"v2","registrationNumber":"KA01A2","status":"PENDING"},{"id":"v3","registrationNumber":"KA01A3","status":"VERIFIED"}]}"""
        assertEquals(listOf("v1", "v3"), api.pairableVehicles().map { it.id })
    }

    @Test fun pairingSendsTheChosenVehicle() = runBlocking {
        replies["POST /api/displays/pair"] = """{"data":{"displayId":"d1","vehicleId":"v1","state":"READY"}}"""
        api.pairDisplay(" abcd 2345 ", "driver", "v1")
        val body = JSONObject(requests.single().second)
        assertEquals("v1", body.getString("vehicleId"))
        assertEquals("abcd2345", body.getString("pairingCode"))
    }

    @Test fun rideEventUploadDeclaresCapturedOwnershipCapability() = runBlocking {
        replies["POST /api/mobility/events"] = """{"data":[]}"""
        api.sendRideEvents(listOf(NormalizedRideEvent(provider = "UBER", eventType = RideEventType.RIDE_ACCEPTED, confidence = 0.9)))
        assertEquals("snapshot-v1", requestHeaders.last { it.first == "X-Ooro-Event-Ownership" }.second)
    }

    @Test fun startingAShiftNamesTheShiftItReplaces() = runBlocking {
        replies["GET /api/v1/driver/access"] = """{"data":[{"id":"a1","vehicleId":"v1","registration":"KA01A1","activeShiftId":"other","mine":false},{"id":"a2","vehicleId":"v2","registration":"KA01A2","activeShiftId":null,"mine":false}]}"""
        replies["POST /api/v1/driver/switch"] = """{"data":{"id":"s1"}}"""
        val (taken, free) = api.shiftOptions()
        api.startShift(taken)
        api.startShift(free)
        val bodies = requests.filter { it.first == "POST /api/v1/driver/switch" }.map { JSONObject(it.second) }
        assertEquals("other", bodies[0].getString("expectedShiftId"))
        assertTrue(bodies[1].has("expectedShiftId") && bodies[1].isNull("expectedShiftId"))
        assertEquals(false, bodies[0].getBoolean("offDuty"))
    }

    @Test fun endingAShiftGoesOffDuty() = runBlocking {
        replies["POST /api/v1/driver/switch"] = """{"data":{"offDuty":true}}"""
        api.endShift(ShiftOption("a1", "KA01A1", "s1", mine = true))
        val body = JSONObject(requests.single().second)
        assertEquals("a1", body.getString("accessId"))
        assertEquals("s1", body.getString("expectedShiftId"))
        assertEquals(true, body.getBoolean("offDuty"))
    }

    @Test fun aShiftStartsByItselfOnlyWhenThereIsNoChoiceToMake() {
        val one = ShiftOption("a1", "KA01A1", null, mine = false)
        val two = ShiftOption("a2", "KA01A2", null, mine = false)
        assertEquals(one, autoShiftChoice(listOf(one)))
        assertNull(autoShiftChoice(listOf(one, two)))
        assertNull(autoShiftChoice(listOf(one.copy(mine = true))))
        assertNull(autoShiftChoice(emptyList()))
    }

    @Test fun consentWordingStateAndHistoryAreReadFromTheApi() = runBlocking {
        replies["GET /api/driver/consent?locale=kn"] = """{"data":{"locale":"kn","labels":{"heading":"h","draft":"d","agree":"a","withdraw":"w","granted":"g","missing":"m","withdrawn":"x","outdated":"o","unavailable":"u","continue":"c","history":"y"},
            "items":[{"purpose":"LOCATION","state":"MISSING","changedAt":null,"version":1,"draft":true,"collectable":true,"title":"t","body":"b","contentHash":"abc"},
                     {"purpose":"DATA_PROCESSING","state":"GRANTED","changedAt":"2026-12-27T04:05:06.000Z","version":1,"draft":true,"collectable":true,"title":"t2","body":"b2","contentHash":"def"}]}}"""
        replies["GET /api/driver/consent/history"] = """{"data":[{"purpose":"DATA_PROCESSING","version":1,"locale":"kn","contentHash":"def","action":"GRANTED","source":"DRIVER_APP","createdAt":"2026-12-27T04:05:06.000Z"}]}"""
        replies["POST /api/driver/consent"] = """{"data":{}}"""
        val view = api.consent("kn")
        assertEquals(listOf("MISSING", "GRANTED"), view.items.map { it.state })
        assertNull(view.items[0].changedAt)
        assertEquals("c", view.labels.continueLabel)
        assertEquals(1, view.history.size)
        api.grantConsent(view.items[0], "kn")
        val sent = JSONObject(requests.last { it.first == "POST /api/driver/consent" }.second)
        assertEquals("abc", sent.getString("contentHash"))
        assertEquals("LOCATION", sent.getString("purpose"))
    }

    @Test fun consentThatCannotYetBeGivenDoesNotStopDuty() = runBlocking {
        val item = { purpose: String, blocks: Boolean -> """{"purpose":"$purpose","state":"MISSING","changedAt":null,"version":1,"draft":true,"collectable":false,"blocksDuty":$blocks,"title":"t","body":"b","contentHash":"h"}""" }
        val labels = """"labels":{"heading":"h","draft":"d","agree":"a","withdraw":"w","granted":"g","missing":"m","withdrawn":"x","outdated":"o","unavailable":"u","continue":"c","history":"y"}"""
        replies["GET /api/driver/consent/history"] = """{"data":[]}"""
        replies["GET /api/driver/consent?locale=en"] = """{"data":{"locale":"en",$labels,"items":[${item("LOCATION", false)},${item("DATA_PROCESSING", false)}]}}"""
        assertTrue(api.consent("en").mayProceed)
        replies["GET /api/driver/consent?locale=en"] = """{"data":{"locale":"en",$labels,"items":[${item("LOCATION", true)},${item("DATA_PROCESSING", false)}]}}"""
        assertFalse(api.consent("en").mayProceed)
    }
}
