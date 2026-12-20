# Installe Nightloop sur ce PC : Python, FFmpeg, les modules, et les raccourcis.
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)   # dossier d'Aura (parent de outils)
Set-Location $dir

function Write-Step($t) { Write-Host "`n>> $t" -ForegroundColor Cyan }

function Install-Python {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        winget install --id Python.Python.3.12 -e --scope user --silent --accept-package-agreements --accept-source-agreements | Out-Host
        if (Find-Python) { return }
    }
    # pas de winget (ou échec) : installateur officiel de python.org
    Write-Host "Téléchargement depuis python.org..."
    $exe = Join-Path $env:TEMP 'python-aura.exe'
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest "https://www.python.org/ftp/python/3.12.10/python-3.12.10-$arch.exe" -OutFile $exe -UseBasicParsing
    $sig = Get-AuthenticodeSignature $exe
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike '*Python Software Foundation*') { throw "Le fichier téléchargé n'est pas l'installateur officiel de Python." }
    Start-Process $exe -ArgumentList '/quiet InstallAllUsers=0 PrependPath=1 Include_launcher=0 Include_test=0' -Wait
}

function Find-Python {
    # sans Python, Windows a un faux « python » qui répond par une erreur : elle ne doit pas arrêter l'installation
    $ErrorActionPreference = 'SilentlyContinue'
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
    Write-Host "Installation de Nightloop" -ForegroundColor Magenta

    Write-Step "Python"
    $py = Find-Python
    if (-not $py) {
        Write-Host "Nightloop a besoin de Python (gratuit), et il n'est pas installé sur ce PC."
        $r = Read-Host "L'installer maintenant ? (O/N)"
        if ($r -notmatch '^\s*([oOyY]|$)') { throw "Installation annulée : Nightloop ne peut pas lire la musique sans Python." }
        Write-Host "Installation de Python (1 à 2 minutes)..."
        Install-Python
        $py = Find-Python
        if (-not $py) { throw "Python n'a pas pu être installé. Installe-le depuis python.org puis relance." }
    }
    Write-Host "OK : $py"

    Write-Step "FFmpeg (pour télécharger en MP3)"
    if (Get-Command ffmpeg -ErrorAction SilentlyContinue) { Write-Host "OK : déjà présent" }
    elseif (Get-Command winget -ErrorAction SilentlyContinue) {
        winget install --id yt-dlp.FFmpeg -e --silent --accept-package-agreements --accept-source-agreements
        Write-Host "OK"
    }
    else { Write-Host "Non installé (winget absent). Nightloop marche sans, mais ne pourra pas enregistrer en MP3." -ForegroundColor Yellow }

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
        @{ Path = "$desktop\Nightloop.lnk"; Script = 'Aura.vbs'; Desc = 'Nightloop - musique' },
        @{ Path = "$startMenu\Nightloop.lnk"; Script = 'Aura.vbs'; Desc = 'Nightloop - musique' },
        @{ Path = "$startMenu\Quitter Nightloop.lnk"; Script = 'Quitter Aura.vbs'; Desc = 'Arrêter Nightloop' }
    )
    Remove-Item "$desktop\Aura.lnk", "$startMenu\Aura.lnk", "$startMenu\Quitter Aura.lnk" -ErrorAction SilentlyContinue     # raccourcis à l'ancien nom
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

    Write-Step "Nightloop.exe (la fenêtre de l'appli)"
    & (Join-Path $dir 'outils\creer-exe.ps1')

    Write-Host "`nNightloop est installé !" -ForegroundColor Green
    Write-Host "Lance-le avec l'icône Nightloop du Bureau, ou tape « Nightloop » dans la recherche Windows."
    Write-Host "Au premier lancement, Windows peut demander d'autoriser Nightloop (ou Python) sur le réseau :"
    Write-Host "coche « Réseaux privés » et clique Autoriser (sinon l'iPhone ne pourra pas se connecter)."
    $r = Read-Host "`nLancer Nightloop maintenant ? (O/N)"
    if ($r -match '^[oOyY]') { Start-Process "$startMenu\Nightloop.lnk" }
}
catch {
    Write-Host "`nErreur : $($_.Exception.Message)" -ForegroundColor Red
    Read-Host "Appuie sur Entrée pour fermer"
    exit 1
}
