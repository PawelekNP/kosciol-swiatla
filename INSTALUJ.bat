@echo off
chcp 65001 >nul
title Swiatla kosciol - instalacja
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Brakuje Node.js. Zainstaluj wersje LTS ze strony https://nodejs.org
  echo  a potem uruchom ten plik jeszcze raz.
  pause
  exit /b
)

set "APPDIR=%LOCALAPPDATA%\SwiatlaKosciol\app"
echo.
echo  Instaluje program swiatel do: %APPDIR%
echo.

echo  [1/5] Zatrzymuje stara wersje (jesli dziala)...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'server\.js|launcher\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>nul
timeout /t 2 /nobreak >nul

echo  [2/5] Kopiuje pliki...
robocopy "%~dp0." "%APPDIR%" /E /NFL /NDL /NJH /NJS /XD node_modules .git >nul

echo  [3/5] Instaluje potrzebne moduly (chwile to potrwa)...
pushd "%APPDIR%"
call npm install --no-audit --no-fund --loglevel=error
popd

echo  [4/5] Autostart z Windowsem i ikonka na pulpicie...
powershell -NoProfile -Command ^
  "$sh = New-Object -ComObject WScript.Shell;" ^
  "$s = $sh.CreateShortcut([Environment]::GetFolderPath('Startup') + '\Swiatla kosciol.lnk');" ^
  "$s.TargetPath = 'wscript.exe'; $s.Arguments = '\"%APPDIR%\start-ukryty.vbs\"'; $s.WorkingDirectory = '%APPDIR%'; $s.IconLocation = '%APPDIR%\public\favicon.ico'; $s.Save();" ^
  "$d = $sh.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\Swiatla kosciol.lnk');" ^
  "$d.TargetPath = 'wscript.exe'; $d.Arguments = '\"%APPDIR%\start-ukryty.vbs\" panel'; $d.WorkingDirectory = '%APPDIR%';" ^
  "$d.IconLocation = '%APPDIR%\public\favicon.ico'; $d.Save()"

echo  [5/5] Uruchamiam...
wscript "%APPDIR%\start-ukryty.vbs" panel

echo.
echo  Gotowe!
echo   - Program dziala w tle i sam wlaczy sie po starcie Windowsa.
echo   - Ikonka "Swiatla kosciol" na pulpicie otwiera panel.
echo   - Aktualizacje beda instalowac sie same.
echo.
pause
