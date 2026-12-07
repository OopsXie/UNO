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
  echo [首次运行] 安装根目录依赖...
  call npm install --registry=https://registry.npmmirror.com
)

if not exist "server\node_modules" (
  echo [首次运行] 安装服务端依赖...
  pushd server
  call npm install --registry=https://registry.npmmirror.com
  popd
)

if not exist "client\node_modules" (
  echo [首次运行] 安装前端依赖...
  pushd client
  call npm install --registry=https://registry.npmmirror.com
  popd
)

echo 正在启动服务，请查看控制台输出的访问地址...
call npm run dev
pause
