package com.nousquest.ide

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.PersistentStateComponent
import com.intellij.openapi.components.State
import com.intellij.openapi.components.Storage
import com.intellij.openapi.options.Configurable
import com.intellij.ui.components.JBCheckBox
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.FormBuilder
import javax.swing.JComponent
import javax.swing.JPanel

@State(
    name = "NousQuestIdeSettings",
    storages = [Storage("nousquest-ide.xml")]
)
class NousQuestSettings : PersistentStateComponent<NousQuestSettings.State> {
    data class State(
        var serverUrl: String = "",
        var desktopExecutablePath: String = "",
        var autoSendQuickActions: Boolean = true,
    )

    private var myState = State()

    override fun getState(): State = myState

    override fun loadState(state: State) {
        myState = state
    }

    companion object {
        fun getInstance(): NousQuestSettings =
            ApplicationManager.getApplication().getService(NousQuestSettings::class.java)
    }
}

class NousQuestSettingsConfigurable : Configurable {
    private var panel: JPanel? = null
    private var serverUrlField: JBTextField? = null
    private var desktopPathField: JBTextField? = null
    private var autoSendCheckbox: JBCheckBox? = null

    override fun getDisplayName(): String = "Nous·Quest 念起"

    override fun createComponent(): JComponent {
        val urlField = JBTextField()
        val exeField = JBTextField()
        val autoSend = JBCheckBox("快捷操作（解释代码 / 修复报错 / 评审变更）自动发送")

        serverUrlField = urlField
        desktopPathField = exeField
        autoSendCheckbox = autoSend

        val form = FormBuilder.createFormBuilder()
            .addLabeledComponent(JBLabel("自定义 Web 地址（可选）："), urlField, 1, false)
            .addComponentToRightColumn(
                JBLabel("<html><font color='#888888'>留空时自动连接本机运行的念起桌面端；如需连独立部署可填 http://127.0.0.1:xxxx/?token=...</font></html>")
            )
            .addLabeledComponent(JBLabel("桌面端可执行路径（可选）："), exeField, 8, false)
            .addComponent(autoSend, 8)
            .addComponentFillVertically(JPanel(), 0)
            .panel

        reset()
        panel = form
        return form
    }

    override fun isModified(): Boolean {
        val state = NousQuestSettings.getInstance().state
        return (serverUrlField?.text?.trim() ?: "") != state.serverUrl ||
            (desktopPathField?.text?.trim() ?: "") != state.desktopExecutablePath ||
            (autoSendCheckbox?.isSelected ?: true) != state.autoSendQuickActions
    }

    override fun apply() {
        val state = NousQuestSettings.getInstance().state
        state.serverUrl = serverUrlField?.text?.trim() ?: ""
        state.desktopExecutablePath = desktopPathField?.text?.trim() ?: ""
        state.autoSendQuickActions = autoSendCheckbox?.isSelected ?: true
    }

    override fun reset() {
        val state = NousQuestSettings.getInstance().state
        serverUrlField?.text = state.serverUrl
        desktopPathField?.text = state.desktopExecutablePath
        autoSendCheckbox?.isSelected = state.autoSendQuickActions
    }

    override fun disposeUIResources() {
        panel = null
        serverUrlField = null
        desktopPathField = null
        autoSendCheckbox = null
    }
}
