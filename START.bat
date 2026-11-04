@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Swiatla kosciol

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Brakuje Node.js. Zainstaluj wersje LTS ze strony https://nodejs.org
  echo  a potem uruchom ten plik jeszcze raz.
  echo.
  pause
  exit /b
)

echo  Sprawdzam potrzebne pliki...
call npm install --no-audit --no-fund --loglevel=error

start "" http://localhost:3300
echo  (To okno mozesz zminimalizowac. Lepiej: uruchom raz INSTALUJ.bat - wtedy program dziala w tle.)
node launcher.js
pause
