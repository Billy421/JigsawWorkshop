@echo off
setlocal

cd /d "%~dp0"

set "TARGET=%~1"
if "%TARGET%"=="" (
  if exist "D:\" (
    set "TARGET=D:\JigsawWeb"
  ) else if exist "G:\Meine Ablage\" (
    set "TARGET=G:\Meine Ablage\JigsawWeb"
  ) else (
    echo FEHLER: Weder "D:\" noch "G:\Meine Ablage" gefunden.
    exit /b 1
  )
)

echo [1/2] Baue JigsawWeb...
call npm.cmd run build
if errorlevel 1 (
  echo.
  echo FEHLER: Build fehlgeschlagen. Deploy abgebrochen.
  exit /b 1
)

echo.
echo [2/2] Kopiere Dateien nach "%TARGET%"...
if not exist "%TARGET%" (
  mkdir "%TARGET%"
  if errorlevel 1 (
    echo FEHLER: Zielverzeichnis "%TARGET%" konnte nicht erstellt werden.
    exit /b 1
  )
)

for %%F in (index.html sample.jpg sample-data.js) do (
  copy /Y "dist\%%F" "%TARGET%\%%F" >nul
  if errorlevel 1 (
    echo FEHLER: Konnte "dist\%%F" nicht nach "%TARGET%" kopieren.
    exit /b 1
  )
)

copy /Y "start-nvidia.bat" "%TARGET%\start-nvidia.bat" >nul
if errorlevel 1 (
  echo FEHLER: Konnte "start-nvidia.bat" nicht nach "%TARGET%" kopieren.
  exit /b 1
)

echo.
echo Deploy erfolgreich abgeschlossen: "%TARGET%"
dir /b "%TARGET%\index.html" "%TARGET%\sample.jpg" "%TARGET%\sample-data.js" "%TARGET%\start-nvidia.bat"
exit /b 0
