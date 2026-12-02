@echo off
title Installer Aura sur Android
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0outils\installer-android.ps1" %*
