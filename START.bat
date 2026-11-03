@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Swiatla kosciol - etap 1

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Brakuje Node.js. Zainstaluj wersje LTS ze strony https://nodejs.org
  echo  a potem uruchom ten plik jeszcze raz.
  echo.
  pause
  exit /b
)

if not exist node_modules (
  echo  Pierwsze uruchomienie - instaluje potrzebne pliki, chwile to potrwa...
  call npm install
)

start "" http://localhost:3300
node server.js
pause
