@echo off
chcp 65001 >nul
cd /d "%~dp0"
call npm.cmd run payment:verify
set "result=%ERRORLEVEL%"
pause
exit /b %result%
