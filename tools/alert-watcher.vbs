' Runs the alert watcher with no window at all, so the scheduled task never
' flashes a console. Same trick as the app launcher.
Option Explicit

Dim shell, fso, here, cmd, nodeExe
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

here = fso.GetParentFolderName(WScript.ScriptFullName)

' Prefer the Node on PATH; fall back to the usual install location.
nodeExe = "node.exe"
If fso.FileExists("C:\Program Files\nodejs\node.exe") Then
  nodeExe = """C:\Program Files\nodejs\node.exe"""
End If

cmd = nodeExe & " """ & here & "\alert-watcher.mjs"""

shell.CurrentDirectory = fso.GetParentFolderName(here)
shell.Run cmd, 0, False
