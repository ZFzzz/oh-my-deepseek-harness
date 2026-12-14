---
kind: upgrade-guide
description: The macOS desktop bundle uses Nous·Quest.app as its Finder filename.
---
# Replace the macOS desktop app

English | [中文](guide.zh.md)

## Change

The macOS desktop bundle is named `Nous·Quest.app`. Finder can retain a separately installed `nousquest.app` after you drag in the new bundle. The app identifier and Harness home path remain the same.

## Migration

1. Quit both desktop copies with Command-Q. In Applications, move `nousquest.app` to the Trash if it is present.
2. Open the DMG for your Mac’s processor and drag `Nous·Quest.app` to Applications. Replace the older copy with the same name if Finder asks.
3. Open the copy in Applications and check **About Nous·Quest** against the installer version. Replace any old Dock shortcut with this application.
4. If you use the Chrome extension, choose **Connect Chrome** in the application menu and follow the instructions for loading the bundled extension.
