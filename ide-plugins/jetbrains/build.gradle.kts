import org.jetbrains.intellij.platform.gradle.TestFrameworkType

plugins {
    id("java")
    id("org.jetbrains.kotlin.jvm") version "2.0.21"
    id("org.jetbrains.intellij.platform") version "2.2.1"
}

group = providers.gradleProperty("pluginGroup").get()
version = providers.gradleProperty("pluginVersion").get()

repositories {
    mavenCentral()
    intellijPlatform {
        defaultRepositories()
    }
}

dependencies {
    intellijPlatform {
        create(
            providers.gradleProperty("platformType").get(),
            providers.gradleProperty("platformVersion").get()
        )
        instrumentationTools()
        testFramework(TestFrameworkType.Platform)
    }
    testImplementation("org.junit.jupiter:junit-jupiter:5.11.3")
}

kotlin {
    jvmToolchain(17)
}

intellijPlatform {
    pluginConfiguration {
        id = "com.nousquest.ide.plugin"
        name = "Nous·Quest 念起"
        version = providers.gradleProperty("pluginVersion")
        description = """
            在 Android Studio 与 JetBrains 全系 IDE 中嵌入完整的 Nous·Quest（念起）AI Agent 工作台，
            支持零配置自动连接本机念起桌面端、编辑器右键发送选中代码/解释代码/修复报错/Git 变更评审，
            以及点击念起回复中的文件路径直接跳回编辑器指定行。
        """.trimIndent()
        vendor {
            name = "Nous·Quest"
        }
        ideaVersion {
            sinceBuild = providers.gradleProperty("pluginSinceBuild")
            untilBuild = provider { null }
        }
    }
    buildSearchableOptions = false
}

tasks {
    test {
        useJUnitPlatform()
    }
}
