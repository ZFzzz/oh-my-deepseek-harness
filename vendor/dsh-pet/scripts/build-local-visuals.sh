#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/../../.."
pet=vendor/dsh-pet
pnpm exec esbuild "$pet/src/shared/index.ts" --bundle --target=chrome110 --format=iife --global-name=PetShared --outfile="$pet/runtime/electron-helper/shared-core.js"
pnpm exec esbuild "$pet/src/shared/pet-visual-effects.ts" --bundle --target=chrome110 --format=iife --global-name=PetVisualEffects --outfile="$pet/runtime/electron-helper/pet-visual-effects.js"
pnpm exec esbuild "$pet/src/shared/pair-scenes.ts" --bundle --platform=node --format=cjs --target=node24 --outfile="$pet/runtime/electron-helper/pair-scene-core.cjs"
pnpm exec esbuild "$pet/src/designer/studio.ts" --bundle --target=chrome110 --format=iife --outfile="$pet/lib/designer.js"
pnpm exec esbuild "$pet/src/client/index.ts" --bundle --target=chrome110 --format=iife --outfile="$pet/lib/client.js"
pnpm exec esbuild "$pet/src/host/index.ts" --bundle --platform=node --packages=external --format=esm --target=node24 --outfile="$pet/lib/index.js"
pnpm exec esbuild "$pet/src/standalone/cli.ts" --bundle --platform=node --packages=external --format=esm --target=node24 \
  --alias:@deepseek-ai/dsh-credentials="./$pet/src/standalone/shims/dsh-credentials.ts" \
  --alias:@deepseek-ai/dsh-home-paths="./$pet/src/standalone/shims/dsh-home-paths.ts" \
  --alias:@deepseek-ai/dsh-llm="./$pet/src/standalone/shims/dsh-llm.ts" \
  --outfile="$pet/lib/standalone.js"
