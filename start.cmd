@echo off
rem Starts the dashboard on Windows. It needs Node.js 22 or newer.
cd /d "%~dp0"
where node >nul 2>nul || (
  echo Installing Node.js with winget...
  winget install --id OpenJS.NodeJS.LTS -e || (echo Install Node.js from https://nodejs.org and open this file again. & pause & exit /b 1)
  echo Node.js is installed. Close this window and open start.cmd again.
  pause & exit /b 0
)
node -e "process.exit(parseInt(process.versions.node) < 22 ? 1 : 0)" || (
  echo Your Node.js is too old. Install the current one from https://nodejs.org and open this file again.
  pause & exit /b 1
)
if not exist node_modules\.package-lock.json (
  echo Getting the libraries, one time
  call npm ci --omit=dev --no-fund --no-audit --loglevel=error || (pause & exit /b 1)
)
node src\server.js --open
pause
