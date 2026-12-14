package com.nousquest.ide

import com.intellij.codeInsight.daemon.impl.DaemonCodeAnalyzerImpl
import com.intellij.lang.annotation.HighlightSeverity
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.TextRange
import com.intellij.openapi.wm.ToolWindowManager
import java.nio.file.Path

object PromptFormatters {
    fun relativePath(filePath: String, workspacePath: String?): String {
        if (workspacePath.isNullOrBlank()) return filePath
        return try {
            val rel = Path.of(workspacePath).relativize(Path.of(filePath)).toString()
            if (rel.startsWith("..")) filePath else rel.replace('\\', '/')
        } catch (_: Exception) {
            filePath
        }
    }

    fun codeContext(
        filePath: String,
        workspacePath: String?,
        language: String,
        code: String,
        startLine: Int,
        endLine: Int,
        instruction: String? = null,
    ): String {
        val displayPath = relativePath(filePath, workspacePath)
        val range = if (startLine == endLine) "L$startLine" else "L$startLine-L$endLine"
        val cleanLang = language.replace(Regex("[^a-zA-Z0-9_+-]"), "")
        return buildString {
            if (!instruction.isNullOrBlank()) append(instruction).append("\n\n")
            if (!workspacePath.isNullOrBlank()) append("工作区: `").append(workspacePath).append("`\n")
            append("文件: `").append(displayPath).append(":").append(range).append("`\n")
            append("```").append(cleanLang).append("\n")
            append(code).append("\n```")
        }
    }

    fun diagnostics(
        filePath: String,
        workspacePath: String?,
        language: String,
        items: List<Triple<Int, String, String>>,
        excerpt: String?,
    ): String {
        val displayPath = relativePath(filePath, workspacePath)
        val cleanLang = language.replace(Regex("[^a-zA-Z0-9_+-]"), "")
        return buildString {
            append("请帮我分析并修复以下 Android Studio / IDE 检查报错：\n\n")
            if (!workspacePath.isNullOrBlank()) append("工作区: `").append(workspacePath).append("`\n")
            append("文件: `").append(displayPath).append("`\n\n报错列表：\n")
            items.forEachIndexed { idx, (line, severity, msg) ->
                append("${idx + 1}. 第 $line 行 ($severity): $msg\n")
            }
            if (!excerpt.isNullOrBlank()) {
                append("\n相关代码：\n```").append(cleanLang).append("\n").append(excerpt).append("\n```")
            }
        }
    }

    fun gitReview(workspacePath: String): String =
        "请对当前项目 `$workspacePath` 的未提交 Git 变更进行全面代码评审，指出潜在 Bug、生命周期/并发风险、边界条件及优化建议。"
}

private fun extractEditorPrompt(project: Project, editor: Editor, instruction: String?): String? {
    val doc = editor.document
    val vFile = com.intellij.openapi.fileEditor.FileDocumentManager.getInstance().getFile(doc)
    val filePath = vFile?.path ?: return null
    val ext = vFile.extension.orEmpty()
    val selection = editor.selectionModel
    val code: String
    val startLine: Int
    val endLine: Int
    if (selection.hasSelection()) {
        code = selection.selectedText.orEmpty()
        startLine = doc.getLineNumber(selection.selectionStart) + 1
        endLine = doc.getLineNumber(selection.selectionEnd) + 1
    } else {
        val maxLine = (doc.lineCount - 1).coerceIn(0, 399)
        val endOffset = if (doc.lineCount > 0) doc.getLineEndOffset(maxLine) else 0
        code = doc.getText(TextRange(0, endOffset))
        startLine = 1
        endLine = maxLine + 1
    }
    return PromptFormatters.codeContext(
        filePath = filePath,
        workspacePath = project.basePath,
        language = ext,
        code = code,
        startLine = startLine,
        endLine = endLine,
        instruction = instruction,
    )
}

class SendSelectionAction : AnAction(), DumbAware {
    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null && e.getData(CommonDataKeys.EDITOR) != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editor = e.getData(CommonDataKeys.EDITOR) ?: return
        val prompt = extractEditorPrompt(project, editor, null) ?: return
        NousQuestProjectService.getInstance(project).sendPromptToWorkbench(prompt, autoSend = false)
    }
}

class ExplainSelectionAction : AnAction(), DumbAware {
    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val editor = e.getData(CommonDataKeys.EDITOR)
        e.presentation.isEnabledAndVisible = e.project != null && editor != null && editor.selectionModel.hasSelection()
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editor = e.getData(CommonDataKeys.EDITOR) ?: return
        val prompt = extractEditorPrompt(
            project,
            editor,
            "请解释以下代码的核心逻辑、生命周期/边界条件以及潜在风险："
        ) ?: return
        val autoSend = NousQuestSettings.getInstance().state.autoSendQuickActions
        NousQuestProjectService.getInstance(project).sendPromptToWorkbench(prompt, autoSend = autoSend)
    }
}

class FixCurrentFileErrorsAction : AnAction(), DumbAware {
    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null && e.getData(CommonDataKeys.EDITOR) != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editor = e.getData(CommonDataKeys.EDITOR) ?: return
        val doc = editor.document
        val vFile = e.getData(CommonDataKeys.VIRTUAL_FILE) ?: return
        val highlights = DaemonCodeAnalyzerImpl.getHighlights(doc, HighlightSeverity.WARNING, project)
            .filter { !it.description.isNullOrBlank() }
            .take(30)
        if (highlights.isEmpty()) {
            NousQuestProjectService.getInstance(project).notify(
                "当前文件未发现错误或警告。",
                com.intellij.notification.NotificationType.INFORMATION
            )
            return
        }
        val items = highlights.map { info ->
            val line = doc.getLineNumber(info.startOffset.coerceIn(0, doc.textLength)) + 1
            val sev = if (info.severity >= HighlightSeverity.ERROR) "Error" else "Warning"
            Triple(line, sev, info.description.orEmpty())
        }
        val minLine = (items.minOf { it.first } - 6).coerceAtLeast(0)
        val maxLine = (items.maxOf { it.first } + 9).coerceAtMost((doc.lineCount - 1).coerceAtLeast(0))
        val excerpt = if (maxLine - minLine <= 200 && doc.lineCount > 0) {
            doc.getText(TextRange(doc.getLineStartOffset(minLine), doc.getLineEndOffset(maxLine)))
        } else {
            null
        }
        val prompt = PromptFormatters.diagnostics(
            filePath = vFile.path,
            workspacePath = project.basePath,
            language = vFile.extension.orEmpty(),
            items = items,
            excerpt = excerpt,
        )
        val autoSend = NousQuestSettings.getInstance().state.autoSendQuickActions
        NousQuestProjectService.getInstance(project).sendPromptToWorkbench(prompt, autoSend = autoSend)
    }
}

class ReviewGitChangesAction : AnAction(), DumbAware {
    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project?.basePath != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val basePath = project.basePath ?: return
        val autoSend = NousQuestSettings.getInstance().state.autoSendQuickActions
        NousQuestProjectService.getInstance(project).sendPromptToWorkbench(
            PromptFormatters.gitReview(basePath),
            autoSend = autoSend,
        )
    }
}

class OpenWorkbenchAction : AnAction(), DumbAware {
    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        ToolWindowManager.getInstance(project).getToolWindow("Nous·Quest")?.activate(null)
    }
}
