@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   沙画关卡编辑器 - 本地工程化版
echo ============================================
echo [1/3] 检查并安装依赖（已安装时会自动跳过）...
call npm install --no-audit --no-fund --prefer-offline
if errorlevel 1 (
  if exist node_modules (
    echo 依赖检查未完成（可能处于离线状态），将尝试直接启动。
  ) else (
    echo 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)
if not exist dist (
  echo [2/3] 正在构建前端...
  call npm run build
  if errorlevel 1 (
    echo 前端构建失败。
    pause
    exit /b 1
  )
)
echo [3/3] 启动本地服务，将自动打开浏览器...
set OPEN_BROWSER=1
call npm run server
pause
