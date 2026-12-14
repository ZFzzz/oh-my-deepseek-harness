---
description: "NQ managed bundle for the vendored dsh-startup-screen boot sequence (off by default)."
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-startup-screen

English | [中文](README.zh.md)

## Summary

This bundle mounts the vendored `dsh-startup-screen` plugin into the NQ Web composition. The wrapper only carries the loader row; the plugin owns its runtime behavior.

## Table of Contents

- [Use this package](#use-this-package)
- [Dev Note](#dev-note)

-----

## Use this package

The `web` and `nq-web` profile templates mount this bundle. Do not add the upstream package to the bundle list separately.

The interactive startup accepts clicks as soon as each confirmation is shown. Skip or press Escape to reveal the app without waiting for the rest of the animation.

## Dev Note

`upstream/provenance.json` records the source and license. Upstream documentation is omitted from the vendored payload.
