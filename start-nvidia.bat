@echo off
setlocal

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

set "BROWSER="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  set "BROWSER=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
) else if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  set "BROWSER=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
) else if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" (
  set "BROWSER=%LocalAppData%\Google\Chrome\Application\chrome.exe"
) else if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  set "BROWSER=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
) else if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
  set "BROWSER=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
)

if "%BROWSER%"=="" (
  echo FEHLER: Weder Chrome noch Edge gefunden.
  pause
  exit /b 1
)

set "PROFILE_DIR=%LocalAppData%\JigsawWeb\chrome-nvidia-profile"
set "DEV_URL=http://localhost:5173"
set "NEED_DEV_SERVER=0"

set "TARGET=%~1"
if "%TARGET%"=="" (
  if exist "%APP_DIR%\package.json" (
    set "TARGET=%DEV_URL%"
    set "NEED_DEV_SERVER=1"
  ) else if exist "%APP_DIR%\index.html" (
    set "TARGET=%APP_DIR%\index.html"
  ) else (
    set "TARGET=%DEV_URL%"
  )
)

if not "%NEED_DEV_SERVER%"=="1" goto :launch_browser

curl.exe -sf --connect-timeout 1 --max-time 2 -o nul "%DEV_URL%" >nul 2>&1
if not errorlevel 1 goto :launch_browser

where npm.cmd >nul 2>&1
if errorlevel 1 (
  if exist "%APP_DIR%\dist\index.html" (
    set "TARGET=%APP_DIR%\dist\index.html"
    goto :launch_browser
  )
  echo FEHLER: npm.cmd wurde nicht gefunden und %DEV_URL% ist nicht erreichbar.
  pause
  exit /b 1
)

echo Dev-Server laeuft noch nicht. Starte "npm run dev"...
start "JigsawWeb Dev Server" /D "%APP_DIR%" cmd /k "npm.cmd run dev"
echo Warte auf %DEV_URL%...
set "WAIT_TRIES=0"

:wait_for_server
curl.exe -sf --connect-timeout 1 --max-time 1 -o nul "%DEV_URL%" >nul 2>&1
if not errorlevel 1 goto :launch_browser
set /a WAIT_TRIES+=1
if %WAIT_TRIES% GEQ 20 (
  echo WARNUNG: %DEV_URL% antwortet nach 20 Sekunden noch nicht. Oeffne Browser trotzdem...
  goto :launch_browser
)
ping -n 2 127.0.0.1 >nul
goto :wait_for_server

:launch_browser
start "" "%BROWSER%" ^
  --user-data-dir="%PROFILE_DIR%" ^
  --force_high_performance_gpu ^
  --no-first-run ^
  --no-default-browser-check ^
  "%TARGET%"

exit /b 0
