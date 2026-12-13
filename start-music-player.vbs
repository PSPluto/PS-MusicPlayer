Option Explicit

Dim shell, appDirectory, command
Set shell = CreateObject("WScript.Shell")

appDirectory = "C:\Users\Owner\Desktop\ElectronApp\MusicPlayer"
shell.CurrentDirectory = appDirectory
command = """node.exe"" """ & appDirectory & "\launch.js"""
shell.Run command, 0, False
