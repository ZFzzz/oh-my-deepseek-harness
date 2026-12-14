---
description: "NQ managed bundle for the vendored dsh-boot-animation intro clips (off by default)."
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-boot-animation

English | [中文](README.zh.md)

## Summary

This bundle mounts the vendored `dsh-boot-animation` plugin into the NQ Web composition. The wrapper only carries the loader row; the plugin owns its runtime behavior.

## Table of Contents

- [Use this package](#use-this-package)
- [Dev Note](#dev-note)

-----

## Use this package

The `web` and `nq-web` profile templates mount this bundle. Do not add the upstream package to the bundle list separately.

## Dev Note

`upstream/provenance.json` records the source and license. Upstream documentation is omitted from the vendored payload.
