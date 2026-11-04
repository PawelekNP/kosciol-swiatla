@echo off
chcp 65001 >nul
title Swiatla kosciol - odinstalowanie
echo  Zatrzymuje program i usuwam autostart...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'server\.js|launcher\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>nul
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Swiatla kosciol.lnk" 2>nul
powershell -NoProfile -Command "Remove-Item ([Environment]::GetFolderPath('Desktop') + '\Swiatla kosciol.lnk') -ErrorAction SilentlyContinue"
echo  Gotowe. Ustawienia zostaja w %APPDATA%\SwiatlaKosciol (na wypadek ponownej instalacji).
echo  Program mozesz usunac z: %LOCALAPPDATA%\SwiatlaKosciol\app
pause
