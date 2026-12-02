@echo off
title Aura
cd /d "%~dp0"
echo.
echo   Demarrage d'Aura...
echo   (laisse cette fenetre ouverte, ferme-la pour arreter Aura)
echo.
python -m pip install -q -U yt-dlp flask qrcode pillow ytmusicapi >nul 2>&1
python server.py
pause
