@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
title Portal - offline kit
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
if errorlevel 1 (
  echo.
  echo Could not start the local server. Make sure Windows PowerShell is available.
  pause
)
