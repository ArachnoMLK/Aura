# Installe Aura sur ce PC : Python, FFmpeg, les modules, et les raccourcis.
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)   # dossier d'Aura (parent de outils)
Set-Location $dir

function Write-Step($t) { Write-Host "`n>> $t" -ForegroundColor Cyan }

function Find-Python {
    $cands = @()
    try { $cands += (& py -3 -c "import sys; print(sys.executable)" 2>$null) } catch { }
    $cands += Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | ForEach-Object FullName
    $cands += Get-ChildItem "$env:ProgramFiles\Python3*\python.exe" -ErrorAction SilentlyContinue | ForEach-Object FullName
    try { $cands += (Get-Command python -ErrorAction Stop).Source } catch { }
    foreach ($c in $cands) {
        if ($c -and (Test-Path $c)) {
            # le faux « python » de Windows (sans Python installé) ne répond pas « True »
            $v = & $c -c "import sys; print(sys.version_info >= (3, 9), sys.executable)" 2>$null
            if ("$v" -like 'True *') { return ("$v".Substring(5)).Trim() }
        }
    }
    return $null
}

try {
    Write-Host "Installation d'Aura" -ForegroundColor Magenta

    Write-Step "Python"
    $py = Find-Python
    if (-not $py) {
        Write-Host "Python absent : installation (1 à 2 minutes)..."
        winget install --id Python.Python.3.12 -e --scope user --silent --accept-package-agreements --accept-source-agreements
        $py = Find-Python
        if (-not $py) { throw "Python n'a pas pu être installé. Installe-le depuis python.org puis relance." }
    }
    Write-Host "OK : $py"

    Write-Step "FFmpeg (pour télécharger en MP3)"
    if (Get-Command ffmpeg -ErrorAction SilentlyContinue) { Write-Host "OK : déjà présent" }
    else {
        winget install --id yt-dlp.FFmpeg -e --silent --accept-package-agreements --accept-source-agreements
        Write-Host "OK"
    }

    Write-Step "Modules Python"
    & $py -m pip install --upgrade --quiet pip
    & $py -m pip install --upgrade --quiet flask yt-dlp ytmusicapi qrcode
    if ($LASTEXITCODE -ne 0) { throw "L'installation des modules a échoué (connexion internet ?)." }
    Write-Host "OK"

    # Aura.vbs lit ce fichier pour savoir quel Python lancer
    Set-Content -Path (Join-Path $dir 'python.txt') -Value $py -Encoding ASCII
    New-Item -ItemType Directory -Force (Join-Path $dir 'data') | Out-Null

    Write-Step "Raccourcis (Bureau + menu Démarrer)"
    $ws = New-Object -ComObject WScript.Shell
    $wscript = "$env:WINDIR\System32\wscript.exe"
    $startMenu = [Environment]::GetFolderPath('Programs')
    $desktop = [Environment]::GetFolderPath('Desktop')
    $links = @(
        @{ Path = "$desktop\Aura.lnk"; Script = 'Aura.vbs'; Desc = 'Aura - musique' },
        @{ Path = "$startMenu\Aura.lnk"; Script = 'Aura.vbs'; Desc = 'Aura - musique' },
        @{ Path = "$startMenu\Quitter Aura.lnk"; Script = 'Quitter Aura.vbs'; Desc = 'Arrêter Aura' }
    )
    foreach ($l in $links) {
        $s = $ws.CreateShortcut($l.Path)
        $s.TargetPath = $wscript
        $s.Arguments = '"' + (Join-Path $dir $l.Script) + '"'
        $s.WorkingDirectory = $dir
        $s.IconLocation = (Join-Path $dir 'aura.ico')
        $s.Description = $l.Desc
        $s.Save()
    }
    Write-Host "OK"

    Write-Host "`nAura est installé !" -ForegroundColor Green
    Write-Host "Lance-le avec l'icône Aura du Bureau, ou tape « Aura » dans la recherche Windows."
    Write-Host "Au premier lancement, Windows peut demander d'autoriser Python sur le réseau :"
    Write-Host "coche « Réseaux privés » et clique Autoriser (sinon l'iPhone ne pourra pas se connecter)."
    $r = Read-Host "`nLancer Aura maintenant ? (O/N)"
    if ($r -match '^[oOyY]') { Start-Process $wscript -ArgumentList ('"' + (Join-Path $dir 'Aura.vbs') + '"') }
}
catch {
    Write-Host "`nErreur : $($_.Exception.Message)" -ForegroundColor Red
    Read-Host "Appuie sur Entrée pour fermer"
    exit 1
}
