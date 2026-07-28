' Nima silent launcher.
'
' The desktop shortcut points here. WScript.Shell.Run with window style 0 starts
' PowerShell completely hidden - no console window, no taskbar entry, not even a
' flash on startup. Everything after this point is windowless until the Chrome
' app window appears.

Option Explicit

Dim shell, fso, here, ps, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

here = fso.GetParentFolderName(WScript.ScriptFullName)
ps = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & here & "\launch-app.ps1"""

' 0 = hidden window, False = do not wait for it to finish
shell.CurrentDirectory = here
shell.Run ps, 0, False
