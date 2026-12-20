@echo off
title Installer Nightloop sur Android
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0outils\installer-android.ps1" %*
