' Uruchamia program swiatel w tle (bez czarnego okna).
' Z argumentem "panel" otwiera tez panel w oknie aplikacji.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
sh.Run "cmd /c node """ & dir & "\launcher.js""", 0, False
If WScript.Arguments.Count > 0 Then
  WScript.Sleep 3000
  sh.Run "cmd /c start """" msedge --app=http://localhost:3300 --start-fullscreen", 0, False
End If
