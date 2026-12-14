package com.nousquest.ide

import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorManagerEvent
import com.intellij.openapi.fileEditor.FileEditorManagerListener
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.util.concurrency.AppExecutorUtil
import java.awt.datatransfer.StringSelection
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

@Service(Service.Level.PROJECT)
class NousQuestProjectService(private val project: Project) : Disposable {
    @Volatile
    var currentState: BridgeState = BridgeState.Offline
        private set

    private val listeners = CopyOnWriteArrayList<(BridgeState) -> Unit>()
    private var sseCloser: (() -> Unit)? = null
    private var pollTask: ScheduledFuture<*>? = null
    private var lastSignature: String = ""

    init {
        project.messageBus.connect(this).subscribe(
            FileEditorManagerListener.FILE_EDITOR_MANAGER,
            object : FileEditorManagerListener {
                override fun selectionChanged(event: FileEditorManagerEvent) {
                    syncActiveEditorContext(event.newFile?.path)
                }
            }
        )
        pollTask = AppExecutorUtil.getAppScheduledExecutorService().scheduleWithFixedDelay(
            { refreshConnection(false) },
            0L,
            5L,
            TimeUnit.SECONDS
        )
    }

    fun addStateListener(listener: (BridgeState) -> Unit): () -> Unit {
        listeners.add(listener)
        listener(currentState)
        return { listeners.remove(listener) }
    }

    fun refreshConnection(forceNotify: Boolean) {
        val manual = IdeBridgeClient.normalizeManualUrl(NousQuestSettings.getInstance().state.serverUrl)
        val next = if (manual != null) {
            BridgeState.Manual(manual)
        } else {
            IdeBridgeClient.probeDesktopBridge()
        }
        val sig = stateSignature(next)
        currentState = next
        if (forceNotify || sig != lastSignature) {
            lastSignature = sig
            reconnectSse(next)
            for (listener in listeners) {
                listener(next)
            }
            if (next is BridgeState.Connected) {
                val activeFile = FileEditorManager.getInstance(project).selectedFiles.firstOrNull()?.path
                syncActiveEditorContext(activeFile)
            }
        }
    }

    private fun stateSignature(state: BridgeState): String = when (state) {
        is BridgeState.Connected -> "connected:${state.port}:${state.bridgeId ?: state.token}"
        is BridgeState.Manual -> "manual:${state.url}"
        is BridgeState.Starting -> "starting:${state.port}"
        BridgeState.Offline -> "offline"
    }

    private fun reconnectSse(state: BridgeState) {
        sseCloser?.invoke()
        sseCloser = null
        if (state is BridgeState.Connected) {
            sseCloser = IdeBridgeClient.subscribeIdeActions(
                port = state.port,
                token = state.token,
                onOpenFile = { action -> handleOpenFile(action) },
                onDisconnect = {
                    AppExecutorUtil.getAppScheduledExecutorService().schedule(
                        { refreshConnection(false) },
                        1500L,
                        TimeUnit.MILLISECONDS
                    )
                }
            )
        }
    }

    private fun syncActiveEditorContext(activeFile: String?) {
        val state = currentState
        if (state !is BridgeState.Connected) return
        val workspace = project.basePath
        AppExecutorUtil.getAppExecutorService().execute {
            IdeBridgeClient.pushSyncContext(
                port = state.port,
                token = state.token,
                workspacePath = workspace,
                activeFile = activeFile,
                language = activeFile?.substringAfterLast('.', ""),
            )
        }
    }

    fun sendPromptToWorkbench(prompt: String, autoSend: Boolean) {
        ApplicationManager.getApplication().invokeLater {
            ToolWindowManager.getInstance(project).getToolWindow("Nous·Quest")?.activate(null)
        }
        AppExecutorUtil.getAppExecutorService().execute {
            refreshConnection(false)
            when (val state = currentState) {
                is BridgeState.Connected -> {
                    val ok = IdeBridgeClient.pushInsertPrompt(
                        port = state.port,
                        token = state.token,
                        text = prompt,
                        autoSend = autoSend,
                        workspacePath = project.basePath,
                    )
                    if (!ok) {
                        copyFallback(prompt, "向念起推送上下文失败，已自动复制到剪贴板。")
                    }
                }
                is BridgeState.Manual -> {
                    copyFallback(prompt, "远程/自定义 Web 模式下已复制到剪贴板，请直接粘贴到念起输入框。")
                }
                else -> {
                    copyFallback(prompt, "未检测到运行中的念起桌面端，内容已复制到剪贴板。")
                }
            }
        }
    }

    private fun copyFallback(text: String, message: String) {
        ApplicationManager.getApplication().invokeLater {
            CopyPasteManager.getInstance().setContents(StringSelection(text))
            notify(message, NotificationType.INFORMATION)
        }
    }

    private fun handleOpenFile(action: OpenFileAction) {
        ApplicationManager.getApplication().invokeLater {
            val rawFile = File(action.path)
            val resolvedFile = if (rawFile.isAbsolute) {
                rawFile
            } else {
                val base = action.workspacePath ?: project.basePath
                if (base != null) File(base, action.path) else rawFile
            }
            val vFile = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(resolvedFile)
            if (vFile == null) {
                notify("念起请求打开的文件不存在：${resolvedFile.path}", NotificationType.WARNING)
                return@invokeLater
            }
            val line = ((action.line ?: 1) - 1).coerceAtLeast(0)
            val column = ((action.column ?: 1) - 1).coerceAtLeast(0)
            OpenFileDescriptor(project, vFile, line, column).navigate(true)
        }
    }

    fun notify(message: String, type: NotificationType) {
        try {
            NotificationGroupManager.getInstance()
                .getNotificationGroup("Nous·Quest")
                ?.createNotification("Nous·Quest 念起", message, type)
                ?.notify(project)
        } catch (_: Exception) {
            // Notification group optional on older platform builds.
        }
    }

    override fun dispose() {
        pollTask?.cancel(true)
        sseCloser?.invoke()
        sseCloser = null
        listeners.clear()
    }

    companion object {
        fun getInstance(project: Project): NousQuestProjectService =
            project.getService(NousQuestProjectService::class.java)
    }
}
