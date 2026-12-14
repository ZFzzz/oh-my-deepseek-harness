package com.nousquest.ide

import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.ProxySelector
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import java.time.Duration
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

data class DiscoveryInfo(
    val port: Int,
    val token: String,
    val appVersion: String? = null,
)

sealed class BridgeState {
    data class Connected(
        val port: Int,
        val token: String,
        val appVersion: String? = null,
        val bridgeId: String? = null,
    ) : BridgeState()

    data class Manual(val url: String) : BridgeState()
    data class Starting(val port: Int, val token: String) : BridgeState()
    data object Offline : BridgeState()
}

data class OpenFileAction(
    val path: String,
    val line: Int? = null,
    val column: Int? = null,
    val workspacePath: String? = null,
)

/**
 * Pure JDK 17 loopback client for the Nous·Quest Desktop IDE Bridge (`nousquest-ide/desktop.json`).
 * Explicitly disables JVM/system HTTP proxies so corporate proxies never intercept `127.0.0.1`.
 */
object IdeBridgeClient {
    private val hexTokenRegex = Regex("^[a-f0-9]{64}$")

    private val httpClient: HttpClient = HttpClient.newBuilder()
        .proxy(ProxySelector.of(null))
        .connectTimeout(Duration.ofSeconds(3))
        .followRedirects(HttpClient.Redirect.NEVER)
        .build()

    fun resolveDiscoveryPath(
        osName: String = System.getProperty("os.name", ""),
        env: Map<String, String> = System.getenv(),
        userHome: String = System.getProperty("user.home", ""),
    ): Path {
        val overrideDir = env["NQ_IDE_DISCOVERY_DIR"]?.trim()
        if (!overrideDir.isNullOrEmpty()) {
            return Path.of(overrideDir, "desktop.json")
        }
        val lower = osName.lowercase()
        return when {
            lower.contains("mac") || lower.contains("darwin") ->
                Path.of(userHome, "Library", "Application Support", "nousquest-ide", "desktop.json")
            lower.contains("win") -> {
                val appData = env["APPDATA"]?.takeIf { it.isNotBlank() }
                    ?: Path.of(userHome, "AppData", "Roaming").toString()
                Path.of(appData, "nousquest-ide", "desktop.json")
            }
            else -> {
                val xdg = env["XDG_CONFIG_HOME"]?.takeIf { it.isNotBlank() }
                    ?: Path.of(userHome, ".config").toString()
                Path.of(xdg, "nousquest-ide", "desktop.json")
            }
        }
    }

    fun readDiscoveryInfo(discoveryPath: Path = resolveDiscoveryPath()): DiscoveryInfo? {
        return try {
            if (!Files.isRegularFile(discoveryPath)) return null
            val raw = Files.readString(discoveryPath, StandardCharsets.UTF_8)
            if (raw.length > 4096) return null
            val port = extractIntField(raw, "port") ?: return null
            val token = extractStringField(raw, "token") ?: return null
            if (port !in 1..65535 || !hexTokenRegex.matches(token)) return null
            val appVersion = extractStringField(raw, "appVersion")
            DiscoveryInfo(port = port, token = token, appVersion = appVersion)
        } catch (_: Exception) {
            null
        }
    }

    fun probeDesktopBridge(discoveryPath: Path = resolveDiscoveryPath()): BridgeState {
        val info = readDiscoveryInfo(discoveryPath) ?: return BridgeState.Offline
        return try {
            val req = HttpRequest.newBuilder()
                .uri(URI.create("http://127.0.0.1:${info.port}/ide-api/status"))
                .timeout(Duration.ofSeconds(3))
                .header("Authorization", "Bearer ${info.token}")
                .GET()
                .build()
            val res = httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8))
            if (res.statusCode() != 200) return BridgeState.Offline
            val body = res.body()
            if (!body.contains("\"ok\":true")) return BridgeState.Offline
            val ready = extractBooleanField(body, "ready") == true
            val version = extractStringField(body, "appVersion") ?: info.appVersion
            val bridgeId = extractStringField(body, "bridgeId")
            if (ready) {
                BridgeState.Connected(info.port, info.token, version, bridgeId)
            } else {
                BridgeState.Starting(info.port, info.token)
            }
        } catch (_: Exception) {
            BridgeState.Offline
        }
    }

    fun buildWorkbenchUrl(port: Int, token: String, workspacePath: String?): String {
        val sb = StringBuilder("http://127.0.0.1:$port/?ideToken=")
            .append(URLEncoder.encode(token, StandardCharsets.UTF_8))
            .append("&client=android-studio")
        if (!workspacePath.isNullOrBlank()) {
            sb.append("&workspace=").append(URLEncoder.encode(workspacePath, StandardCharsets.UTF_8))
        }
        return sb.toString()
    }

    fun normalizeManualUrl(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        return try {
            val uri = URI.create(trimmed)
            if (uri.scheme == "http" || uri.scheme == "https") uri.toString() else null
        } catch (_: Exception) {
            null
        }
    }

    fun pushInsertPrompt(
        port: Int,
        token: String,
        text: String,
        autoSend: Boolean,
        workspacePath: String?,
    ): Boolean {
        val id = UUID.randomUUID().toString()
        val json = buildString {
            append("{\"id\":\"").append(escapeJson(id)).append("\"")
            append(",\"type\":\"insert-prompt\"")
            append(",\"source\":\"android-studio\"")
            append(",\"text\":\"").append(escapeJson(text)).append("\"")
            append(",\"autoSend\":").append(autoSend)
            if (!workspacePath.isNullOrBlank()) {
                append(",\"workspacePath\":\"").append(escapeJson(workspacePath)).append("\"")
            }
            append("}")
        }
        return postPush(port, token, json)
    }

    fun pushSyncContext(
        port: Int,
        token: String,
        workspacePath: String?,
        activeFile: String?,
        language: String?,
    ): Boolean {
        val id = UUID.randomUUID().toString()
        val json = buildString {
            append("{\"id\":\"").append(escapeJson(id)).append("\"")
            append(",\"type\":\"sync-context\"")
            append(",\"source\":\"android-studio\"")
            if (!workspacePath.isNullOrBlank()) {
                append(",\"workspacePath\":\"").append(escapeJson(workspacePath)).append("\"")
            }
            if (!activeFile.isNullOrBlank()) {
                append(",\"activeFile\":\"").append(escapeJson(activeFile)).append("\"")
            }
            if (!language.isNullOrBlank()) {
                append(",\"language\":\"").append(escapeJson(language)).append("\"")
            }
            append("}")
        }
        return postPush(port, token, json)
    }

    private fun postPush(port: Int, token: String, payload: String): Boolean {
        return try {
            val req = HttpRequest.newBuilder()
                .uri(URI.create("http://127.0.0.1:$port/ide-api/push"))
                .timeout(Duration.ofSeconds(5))
                .header("Authorization", "Bearer $token")
                .header("Content-Type", "application/json; charset=utf-8")
                .POST(HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8))
                .build()
            val res = httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8))
            res.statusCode() == 200 && res.body().contains("\"ok\":true")
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Subscribe to `/ide-api/ide-events` SSE stream on a lightweight daemon thread.
     * Returns a runnable that cancels and closes the stream.
     */
    fun subscribeIdeActions(
        port: Int,
        token: String,
        onOpenFile: (OpenFileAction) -> Unit,
        onDisconnect: () -> Unit,
    ): () -> Unit {
        val stopped = AtomicBoolean(false)
        val thread = Thread({
            try {
                val req = HttpRequest.newBuilder()
                    .uri(URI.create("http://127.0.0.1:$port/ide-api/ide-events"))
                    .header("Authorization", "Bearer $token")
                    .header("Accept", "text/event-stream")
                    .GET()
                    .build()
                val res = httpClient.send(req, HttpResponse.BodyHandlers.ofInputStream())
                if (res.statusCode() != 200) {
                    res.body().close()
                    if (!stopped.get()) onDisconnect()
                    return@Thread
                }
                BufferedReader(InputStreamReader(res.body(), StandardCharsets.UTF_8)).use { reader ->
                    while (!stopped.get()) {
                        val line = reader.readLine() ?: break
                        if (!line.startsWith("data:")) continue
                        val data = line.removePrefix("data:").trim()
                        if (data.isEmpty()) continue
                        if (extractStringField(data, "type") == "open-file") {
                            val filePath = extractStringField(data, "path") ?: continue
                            onOpenFile(
                                OpenFileAction(
                                    path = filePath,
                                    line = extractIntField(data, "line"),
                                    column = extractIntField(data, "column"),
                                    workspacePath = extractStringField(data, "workspacePath"),
                                )
                            )
                        }
                    }
                }
            } catch (_: Exception) {
                // Disconnected or cancelled.
            } finally {
                if (!stopped.get()) onDisconnect()
            }
        }, "nousquest-ide-sse")
        thread.isDaemon = true
        thread.start()
        return {
            stopped.set(true)
            thread.interrupt()
        }
    }

    /**
     * Attempt to launch Nous·Quest Desktop executable on macOS or Windows.
     */
    fun launchDesktop(customPath: String?): Boolean {
        val trimmed = customPath?.trim().orEmpty()
        val os = System.getProperty("os.name", "").lowercase()
        val home = System.getProperty("user.home", "")
        return try {
            if (trimmed.isNotEmpty() && File(trimmed).exists()) {
                if (os.contains("mac") && trimmed.endsWith(".app")) {
                    ProcessBuilder("open", "-a", trimmed).start()
                } else {
                    ProcessBuilder(trimmed).start()
                }
                return true
            }
            if (os.contains("mac")) {
                val candidates = listOf(
                    "/Applications/Nous·Quest.app",
                    "/Applications/NousQuest.app",
                    "$home/Applications/Nous·Quest.app",
                    "$home/Applications/NousQuest.app",
                )
                val found = candidates.firstOrNull { File(it).exists() } ?: return false
                ProcessBuilder("open", "-a", found).start()
                return true
            }
            if (os.contains("win")) {
                val localAppData = System.getenv("LOCALAPPDATA").orEmpty()
                val programFiles = System.getenv("ProgramFiles") ?: "C:\\Program Files"
                val candidates = listOf(
                    "$localAppData\\Programs\\NousQuest\\NousQuest.exe",
                    "$localAppData\\Programs\\nousquest\\NousQuest.exe",
                    "$programFiles\\NousQuest\\NousQuest.exe",
                )
                val found = candidates.firstOrNull { it.isNotBlank() && File(it).exists() } ?: return false
                ProcessBuilder(found).start()
                return true
            }
            false
        } catch (_: Exception) {
            false
        }
    }

    internal fun escapeJson(value: String): String {
        val sb = StringBuilder(value.length + 16)
        for (ch in value) {
            when (ch) {
                '\\' -> sb.append("\\\\")
                '"' -> sb.append("\\\"")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                else -> if (ch.code < 0x20) {
                    sb.append(String.format("\\u%04x", ch.code))
                } else {
                    sb.append(ch)
                }
            }
        }
        return sb.toString()
    }

    internal fun extractStringField(json: String, field: String): String? {
        val key = "\"$field\""
        val keyIdx = json.indexOf(key)
        if (keyIdx < 0) return null
        val colonIdx = json.indexOf(':', keyIdx + key.length)
        if (colonIdx < 0) return null
        var i = colonIdx + 1
        while (i < json.length && json[i].isWhitespace()) i++
        if (i >= json.length || json[i] != '"') return null
        i++
        val sb = StringBuilder()
        while (i < json.length) {
            val ch = json[i]
            if (ch == '"') return sb.toString()
            if (ch == '\\' && i + 1 < json.length) {
                i++
                when (val esc = json[i]) {
                    '"', '\\', '/' -> sb.append(esc)
                    'n' -> sb.append('\n')
                    'r' -> sb.append('\r')
                    't' -> sb.append('\t')
                    'b' -> sb.append('\b')
                    'f' -> sb.append('\u000C')
                    'u' -> if (i + 4 < json.length) {
                        val hex = json.substring(i + 1, i + 5)
                        sb.append(hex.toInt(16).toChar())
                        i += 4
                    }
                    else -> sb.append(esc)
                }
            } else {
                sb.append(ch)
            }
            i++
        }
        return null
    }

    internal fun extractIntField(json: String, field: String): Int? {
        val match = Regex("\"${Regex.escape(field)}\"\\s*:\\s*(-?\\d+)").find(json) ?: return null
        return match.groupValues[1].toIntOrNull()
    }

    internal fun extractBooleanField(json: String, field: String): Boolean? {
        val match = Regex("\"${Regex.escape(field)}\"\\s*:\\s*(true|false)").find(json) ?: return null
        return match.groupValues[1].toBooleanStrictOrNull()
    }
}
