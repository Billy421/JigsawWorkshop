@echo off
setlocal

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

set "TARGET=%~1"
if "%TARGET%"=="" (
  set "TARGET=http://localhost:5173"
  if not exist "%~dp0package.json" (
    if exist "%~dp0index.html" (
      set "TARGET=%~dp0index.html"
    )
  )
)

start "" "%BROWSER%" ^
  --user-data-dir="%PROFILE_DIR%" ^
  --force_high_performance_gpu ^
  --no-first-run ^
  --no-default-browser-check ^
  "%TARGET%"

exit /b 0
