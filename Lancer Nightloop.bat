@echo off
title Nightloop
cd /d "%~dp0"
echo.
echo   Demarrage de Nightloop...
echo   (laisse cette fenetre ouverte, ferme-la pour arreter Nightloop)
echo.
python -m pip install -q -U yt-dlp flask qrcode pillow ytmusicapi >nul 2>&1
python server.py
pause
