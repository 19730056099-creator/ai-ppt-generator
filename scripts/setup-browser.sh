#!/usr/bin/env bash
# 安装浏览器级测试所需的 Playwright + Chromium
#   Playwright 以 devDependency 装入项目 node_modules；
#   浏览器二进制缓存于 .test-browser/browsers（已被 .gitignore 忽略，可随时删除）。
set -euo pipefail
cd "$(dirname "$0")/.."

export npm_config_cache="${npm_config_cache:-$PWD/.npm-cache}"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.test-browser/browsers"

npm i -D playwright --no-audit --no-fund
npx playwright install chromium

echo "✅ 完成。运行：npm run test:browser"
