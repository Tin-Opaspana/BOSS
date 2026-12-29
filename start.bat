@echo off
chcp 65001 >nul
title I'm the Boss - server
cd /d "%~dp0"

if "%PORT%"=="" set PORT=3000

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Install it from https://nodejs.org first.
  pause
  exit /b 1
)

if not exist node_modules\cloudflared (
  echo Installing packages ^(first run, includes Cloudflare tunnel^)...
  call npm install
  if errorlevel 1 (
    echo npm install failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

echo.
echo The game opens in your browser. The invite link for friends
echo ^(https://....trycloudflare.com^) appears below and in the room lobby.
echo Keep this window open while playing.
echo.
start "" http://localhost:%PORT%
node server.js
pause
