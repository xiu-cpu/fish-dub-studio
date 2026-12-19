@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 FishDub Studio 本地网页版 (http://127.0.0.1:3845)...
start "" "http://127.0.0.1:3845"
node scripts\local-server.mjs
pause
