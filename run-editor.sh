#!/usr/bin/env sh
set -e
cd "$(dirname "$0")"
echo "[1/3] 检查并安装依赖（已安装时会自动跳过）..."
npm install --no-audit --no-fund --prefer-offline
if [ $? -ne 0 ]; then
  if [ -d node_modules ]; then
    echo "依赖检查未完成（可能处于离线状态），将尝试直接启动。"
  else
    echo "依赖安装失败，请检查网络后重试。"
    exit 1
  fi
fi
if [ ! -d dist ]; then
  echo "[2/3] 正在构建前端..."
  npm run build
fi
echo "[3/3] 启动本地服务: http://localhost:8786"
OPEN_BROWSER=1 npm run server
