#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v java >/dev/null 2>&1 || ! java -version >/dev/null 2>&1; then
  echo "错误：未检测到可用的 JDK 17+。请先安装 JDK 17+，或设置 JAVA_HOME 指向 Android Studio 内置 JBR（例如 /Applications/Android Studio.app/Contents/jbr/Contents/Home）。" >&2
  exit 1
fi

if [ -x "./gradlew" ]; then
  ./gradlew test buildPlugin --no-daemon
elif command -v gradle >/dev/null 2>&1; then
  gradle test buildPlugin --no-daemon
else
  echo "错误：未找到 gradle 或 ./gradlew。请在已安装 Gradle 或 Android Studio 的环境中运行，或在 Android Studio 中直接打开本目录执行 Gradle 任务 buildPlugin。" >&2
  exit 1
fi

echo "打包完成，插件安装包位于：$(pwd)/build/distributions/"
ls -lh build/distributions/*.zip
