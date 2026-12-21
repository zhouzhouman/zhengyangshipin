@echo off
chcp 65001 >nul
cd /d "%~dp0"
node server\init.cjs
if errorlevel 1 goto finish
node server\devtools.cjs
if errorlevel 1 goto finish
node server\index.cjs
:finish
pause
