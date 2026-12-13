@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Meal Planner Server

where node >nul 2>nul
if errorlevel 1 (
  echo [!] Node.js not found. Opening download page - install LTS, then run start.bat again.
  start https://nodejs.org/
  pause
  exit /b 1
)

echo Checking dependencies...
call npm install --no-audit --no-fund --loglevel=error
if errorlevel 1 ( echo [!] npm install failed & pause & exit /b 1 )

if not exist public\img\login.jpg (
  echo Downloading food photos...
  node tools\get-images.js
)

if not exist .env (
  copy .env.example .env >nul
  echo [!] Put your OPENROUTER_API_KEY in .env, save, close Notepad.
  notepad .env
)

start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
echo Server: http://localhost:3000   (close this window to stop)
call npm start
pause
