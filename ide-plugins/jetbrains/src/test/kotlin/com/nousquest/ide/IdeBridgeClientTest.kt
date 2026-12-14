package com.nousquest.ide

import com.sun.net.httpserver.HttpServer
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.net.InetSocketAddress
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class IdeBridgeClientTest {
    @Test
    fun `resolves discovery paths across macOS, Windows, and env override`() {
        assertTrue(
            IdeBridgeClient.resolveDiscoveryPath("Mac OS X", emptyMap(), "/Users/demo")
                .toString()
                .endsWith("Library/Application Support/nousquest-ide/desktop.json")
        )
        assertTrue(
            IdeBridgeClient.resolveDiscoveryPath("Linux", mapOf("NQ_IDE_DISCOVERY_DIR" to "/tmp/nq"), "/home/demo")
                .toString()
                .endsWith("/tmp/nq/desktop.json")
        )
    }

    @Test
    fun `probes status, pushes prompt, and receives open-file SSE actions`() {
        val token = "b".repeat(64)
        val pushedBody = AtomicReference<String>("")
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/ide-api/status") { ex ->
            val auth = ex.requestHeaders.getFirst("Authorization")
            if (auth != "Bearer $token") {
                ex.sendResponseHeaders(403, -1)
                ex.close()
                return@createContext
            }
            val bytes = """{"ok":true,"value":{"ready":true,"appVersion":"2.3.3","bridgeId":"jb-1"}}""".toByteArray()
            ex.responseHeaders.add("Content-Type", "application/json")
            ex.sendResponseHeaders(200, bytes.size.toLong())
            ex.responseBody.use { it.write(bytes) }
        }
        server.createContext("/ide-api/push") { ex ->
            pushedBody.set(ex.requestBody.readAllBytes().toString(StandardCharsets.UTF_8))
            val bytes = """{"ok":true,"value":{"id":"1","delivered":true,"queued":false}}""".toByteArray()
            ex.responseHeaders.add("Content-Type", "application/json")
            ex.sendResponseHeaders(200, bytes.size.toLong())
            ex.responseBody.use { it.write(bytes) }
        }
        server.createContext("/ide-api/ide-events") { ex ->
            ex.responseHeaders.add("Content-Type", "text/event-stream")
            ex.sendResponseHeaders(200, 0)
            val event = "data: {\"type\":\"open-file\",\"path\":\"/repo/MainActivity.kt\",\"line\":55}\n\n"
            ex.responseBody.write(event.toByteArray(StandardCharsets.UTF_8))
            ex.responseBody.flush()
            ex.close()
        }
        server.start()

        val tempDir = Files.createTempDirectory("nq-jb-test-")
        val discovery = tempDir.resolve("desktop.json")
        try {
            val port = server.address.port
            Files.writeString(
                discovery,
                """{"version":1,"port":$port,"token":"$token","appVersion":"2.3.3"}""",
                StandardCharsets.UTF_8
            )

            val state = IdeBridgeClient.probeDesktopBridge(discovery)
            assertTrue(state is BridgeState.Connected)
            val connected = state as BridgeState.Connected
            assertEquals("2.3.3", connected.appVersion)

            assertTrue(IdeBridgeClient.pushInsertPrompt(port, token, "检查 Kotlin 协程泄漏", true, "/repo"))
            assertTrue(pushedBody.get().contains("检查 Kotlin 协程泄漏"))

            val latch = CountDownLatch(1)
            val received = AtomicReference<OpenFileAction?>()
            val close = IdeBridgeClient.subscribeIdeActions(
                port = port,
                token = token,
                onOpenFile = { action ->
                    received.set(action)
                    latch.countDown()
                },
                onDisconnect = {}
            )
            assertTrue(latch.await(5, TimeUnit.SECONDS))
            close()
            assertEquals("/repo/MainActivity.kt", received.get()?.path)
            assertEquals(55, received.get()?.line)
        } finally {
            server.stop(0)
            Files.deleteIfExists(discovery)
            Files.deleteIfExists(tempDir)
        }
    }
}
