@echo off
rem Starts the CLEAN Iwaa site (database iwaa_real) and a temporary public https link for the phone.
rem Double-click this file. Two windows open: leave both open. The link appears in the second one.
cd /d "%~dp0"

rem 1) MySQL (XAMPP) must be running
netstat -ano | findstr ":3306 " | findstr LISTENING >nul
if errorlevel 1 (
  echo Starting MySQL...
  start "MySQL" /min "C:\xampp\mysql\bin\mysqld.exe" --defaults-file="C:\xampp\mysql\bin\my.ini" --standalone
  timeout /t 8 /nobreak >nul
)

rem 2) The site on port 4200 (skipped if it is already running)
netstat -ano | findstr ":4200 " | findstr LISTENING >nul
if errorlevel 1 (
  start "Iwaa site" cmd /k "set PORT=4200&& set LIVE_DEMO=false&& set TELEGRAM_BOT_TOKEN=&& set GEMINI_API_KEY=&& set DATABASE_URL=mysql://root:@localhost:3306/iwaa_real&& set WEB_ORIGIN=http://localhost:4200&& npm run start -w @iwaa/api"
  timeout /t 12 /nobreak >nul
)

rem 3) Wait until the site answers, then open the public link (saved also in field-link.txt)
del field-link.txt >nul 2>&1
:wait
powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing http://localhost:4200/api/v1/health -TimeoutSec 3).StatusCode } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
  timeout /t 3 /nobreak >nul
  goto wait
)
start "Iwaa link" cmd /k "set PORT=4200&& npm run share"
echo.
echo Done. Wait about 40 seconds, then copy the https link from the "Iwaa link" window.
echo Keep both windows open while you work. Close them to stop.
pause
