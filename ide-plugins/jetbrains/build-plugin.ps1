$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (-not (Get-Command java -ErrorAction SilentlyContinue)) {
    Write-Error "未检测到 JDK 17+。请安装 JDK 17+，或将 JAVA_HOME 指向 Android Studio 安装目录下的 jbr。"
    exit 1
}

if (Test-Path ".\gradlew.bat") {
    .\gradlew.bat test buildPlugin --no-daemon
} elseif (Get-Command gradle -ErrorAction SilentlyContinue) {
    gradle test buildPlugin --no-daemon
} else {
    Write-Error "未找到 gradle。请在 Android Studio 中直接打开 ide-plugins\jetbrains 目录，执行 Gradle 任务 buildPlugin 生成 .zip 安装包。"
    exit 1
}

Write-Host "打包完成，离线插件位于：$(Join-Path $PSScriptRoot 'build\distributions')"
Get-ChildItem -Path "build\distributions\*.zip"
