@echo off
rem One-command run (Windows): installs on first use, then serves the app.
cd /d "%~dp0"

where node >nul 2>nul || (echo Please install Node.js 20+ first: https://nodejs.org & pause & exit /b 1)

if not exist server\node_modules call npm run setup
if not exist client\dist call npm run setup
if not exist .env copy .env.example .env >nul

echo.
echo   My Budget - http://127.0.0.1:4000
echo   (config lives in .env - add your Telegram token there if you want the bot)
echo.
start "" http://127.0.0.1:4000
call npm start
