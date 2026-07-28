@echo off
rem Hands straight off to the silent VBS launcher and exits, so this console
rem window closes immediately instead of sitting there.
cd /d "%~dp0"
start "" wscript.exe "%~dp0launch-nima.vbs"
exit
