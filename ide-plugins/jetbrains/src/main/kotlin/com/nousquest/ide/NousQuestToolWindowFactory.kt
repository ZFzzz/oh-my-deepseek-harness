package com.nousquest.ide

import com.intellij.ide.BrowserUtil
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.options.ShowSettingsUtil
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.components.JBLabel
import com.intellij.ui.content.ContentFactory
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import com.intellij.util.concurrency.AppExecutorUtil
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.CardLayout
import java.awt.FlowLayout
import java.awt.Font
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import javax.swing.Box
import javax.swing.BoxLayout
import javax.swing.JButton
import javax.swing.JPanel

class NousQuestToolWindowFactory : ToolWindowFactory, DumbAware {
    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val panel = NousQuestWorkbenchPanel(project, toolWindow.disposable)
        val content = ContentFactory.getInstance().createContent(panel, "", false)
        toolWindow.contentManager.addContent(content)
    }
}

private class NousQuestWorkbenchPanel(
    private val project: Project,
    parentDisposable: Disposable,
) : JPanel(BorderLayout()), Disposable {

    private val service = NousQuestProjectService.getInstance(project)
    private val cardLayout = CardLayout()
    private val bodyPanel = JPanel(cardLayout)
    private val statusLabel = JBLabel("正在检测念起桌面端...")
    private val offlineTitle = JBLabel("未连接到 Nous·Quest 念起")
    private val offlineDesc = JBLabel(
        "<html><div style='width:240px;text-align:center;'>启动本机念起桌面端即可零配置自动加载完整工作台，或配置自定义 Web 地址。</div></html>"
    )
    private val openBrowserBtn = JButton("在外部浏览器中打开").apply { isVisible = false }

    private var cefBrowser: JBCefBrowser? = null
    private var loadedUrl: String? = null
    private val unsubscribeState: () -> Unit

    init {
        Disposer.register(parentDisposable, this)

        // Compact top toolbar
        val topBar = JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(4, 8)
            add(statusLabel.apply { font = font.deriveFont(Font.PLAIN, 12f) }, BorderLayout.WEST)
            val buttons = JPanel(FlowLayout(FlowLayout.RIGHT, 4, 0)).apply {
                isOpaque = false
                add(JButton("评审变更").apply {
                    toolTipText = "让念起评审当前项目未提交的 Git 变更"
                    addActionListener {
                        val base = project.basePath ?: return@addActionListener
                        val autoSend = NousQuestSettings.getInstance().state.autoSendQuickActions
                        service.sendPromptToWorkbench(PromptFormatters.gitReview(base), autoSend)
                    }
                })
                add(JButton("刷新").apply {
                    addActionListener {
                        AppExecutorUtil.getAppExecutorService().execute {
                            service.refreshConnection(true)
                        }
                    }
                })
                add(JButton("设置").apply {
                    addActionListener {
                        ShowSettingsUtil.getInstance().showSettingsDialog(project, NousQuestSettingsConfigurable::class.java)
                    }
                })
            }
            add(buttons, BorderLayout.EAST)
        }
        add(topBar, BorderLayout.NORTH)

        // Offline / fallback card
        val offlineCard = JPanel(GridBagLayout()).apply {
            val inner = JPanel().apply {
                layout = BoxLayout(this, BoxLayout.Y_AXIS)
                border = JBUI.Borders.empty(16)
                offlineTitle.alignmentX = CENTER_ALIGNMENT
                offlineTitle.font = offlineTitle.font.deriveFont(Font.BOLD, 14f)
                offlineDesc.alignmentX = CENTER_ALIGNMENT

                val launchBtn = JButton("启动念起桌面端").apply {
                    alignmentX = CENTER_ALIGNMENT
                    addActionListener {
                        AppExecutorUtil.getAppExecutorService().execute {
                            IdeBridgeClient.launchDesktop(NousQuestSettings.getInstance().state.desktopExecutablePath)
                        }
                    }
                }
                val retryBtn = JButton("重新检测连接").apply {
                    alignmentX = CENTER_ALIGNMENT
                    addActionListener {
                        AppExecutorUtil.getAppExecutorService().execute {
                            service.refreshConnection(true)
                        }
                    }
                }
                val settingsBtn = JButton("配置远程 / 自定义 Web 地址").apply {
                    alignmentX = CENTER_ALIGNMENT
                    addActionListener {
                        ShowSettingsUtil.getInstance().showSettingsDialog(project, NousQuestSettingsConfigurable::class.java)
                    }
                }
                openBrowserBtn.alignmentX = CENTER_ALIGNMENT
                openBrowserBtn.addActionListener {
                    loadedUrl?.let { BrowserUtil.browse(it) }
                }

                add(offlineTitle)
                add(Box.createVerticalStrut(8))
                add(offlineDesc)
                add(Box.createVerticalStrut(16))
                add(launchBtn)
                add(Box.createVerticalStrut(8))
                add(retryBtn)
                add(Box.createVerticalStrut(8))
                add(settingsBtn)
                add(Box.createVerticalStrut(8))
                add(openBrowserBtn)
            }
            add(inner, GridBagConstraints())
        }
        bodyPanel.add(offlineCard, CARD_OFFLINE)

        if (JBCefApp.isSupported()) {
            val browser = JBCefBrowser()
            Disposer.register(this, browser)
            cefBrowser = browser
            bodyPanel.add(browser.component, CARD_WEBVIEW)
        }

        add(bodyPanel, BorderLayout.CENTER)

        unsubscribeState = service.addStateListener { state ->
            ApplicationManager.getApplication().invokeLater {
                applyState(state)
            }
        }
    }

    private fun applyState(state: BridgeState) {
        when (state) {
            is BridgeState.Connected -> {
                val ver = state.appVersion?.let { " v$it" }.orEmpty()
                statusLabel.text = "● 已连接念起$ver"
                val url = IdeBridgeClient.buildWorkbenchUrl(state.port, state.token, project.basePath)
                showWorkbenchUrl(url)
            }
            is BridgeState.Manual -> {
                statusLabel.text = "● 已连接自定义 Web"
                showWorkbenchUrl(state.url)
            }
            is BridgeState.Starting -> {
                statusLabel.text = "◐ 念起内核启动中..."
                offlineTitle.text = "念起桌面端正在启动..."
                offlineDesc.text = "<html><div style='width:240px;text-align:center;'>已检测到念起桌面端，正在等待工作台就绪，完成后将自动加载。</div></html>"
                openBrowserBtn.isVisible = false
                cardLayout.show(bodyPanel, CARD_OFFLINE)
            }
            BridgeState.Offline -> {
                statusLabel.text = "○ 未连接念起桌面端"
                offlineTitle.text = "未连接到 Nous·Quest 念起"
                offlineDesc.text = "<html><div style='width:240px;text-align:center;'>启动本机念起桌面端即可零配置自动加载完整工作台，或配置自定义 Web 地址。</div></html>"
                openBrowserBtn.isVisible = false
                loadedUrl = null
                cardLayout.show(bodyPanel, CARD_OFFLINE)
            }
        }
    }

    private fun showWorkbenchUrl(url: String) {
        loadedUrl = url
        val browser = cefBrowser
        if (browser != null) {
            browser.loadURL(url)
            cardLayout.show(bodyPanel, CARD_WEBVIEW)
        } else {
            offlineTitle.text = "当前 IDE 运行环境未启用 JCEF"
            offlineDesc.text = "<html><div style='width:240px;text-align:center;'>已连接到念起工作台，点击下方按钮即可在系统浏览器中打开，编辑器右键快捷发送仍完全可用。</div></html>"
            openBrowserBtn.isVisible = true
            cardLayout.show(bodyPanel, CARD_OFFLINE)
        }
    }

    override fun dispose() {
        unsubscribeState()
    }

    companion object {
        private const val CARD_OFFLINE = "offline"
        private const val CARD_WEBVIEW = "webview"
    }
}
