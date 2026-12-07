@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ==========================================
echo   UNO LAN 一键启动
echo ==========================================

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [首次运行] 安装依赖（express、ws）...
  call npm install --registry=https://registry.npmmirror.com
)

echo 正在启动 UNO LAN 服务...
echo.
node server.js
pause
