Option Explicit

Dim shell, appPath
Set shell = CreateObject("WScript.Shell")

appPath = "C:\Users\Owner\Desktop\ElectronApp\MusicPlayer\dist\win-unpacked\MusicPlayer.exe"
shell.Run """" & appPath & """", 1, False
