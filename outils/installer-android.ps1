# Installe Aura sur un téléphone Android branché en USB à ce PC.
# - trouve (ou télécharge) adb, l'outil officiel de Google pour parler au téléphone
# - prend l'APK d'Aura (android\Aura.apk, sinon la dernière version publiée sur GitHub)
# - attend le téléphone, installe l'appli et la lance
param(
    [string]$Apk = "",     # chemin d'un APK précis (facultatif)
    [string]$Adb = ""      # chemin d'adb.exe (facultatif)
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$repo = 'ArachnoMLK/Aura'
$pkg = 'com.aura.app'

function Write-Step($t) { Write-Host "`n>> $t" -ForegroundColor Cyan }
function Stop-WithError($t) { Write-Host "`n$t" -ForegroundColor Red; Read-Host "Appuie sur Entrée pour fermer"; exit 1 }

function Find-Adb {
    if ($Adb -and (Test-Path $Adb)) { return (Resolve-Path $Adb).Path }
    $local = Join-Path $root 'outils\platform-tools\adb.exe'
    if (Test-Path $local) { return $local }
    try { return (Get-Command adb -ErrorAction Stop).Source } catch { }
    foreach ($p in @("$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe", "$env:ProgramFiles\Android\platform-tools\adb.exe")) {
        if (Test-Path $p) { return $p }
    }
    Write-Host "adb n'est pas sur ce PC : téléchargement des platform-tools officiels de Google (environ 7 Mo)..."
    $zip = Join-Path $env:TEMP 'aura-platform-tools.zip'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip' -OutFile $zip -UseBasicParsing
    Expand-Archive $zip -DestinationPath (Join-Path $root 'outils') -Force
    Remove-Item $zip -Force
    if (-not (Test-Path $local)) { throw "adb introuvable après le téléchargement." }
    return $local
}

function Find-Apk {
    if ($Apk) { if (Test-Path $Apk) { return (Resolve-Path $Apk).Path } else { throw "APK introuvable : $Apk" } }
    $local = Join-Path $root 'android\Aura.apk'
    if (Test-Path $local) { return $local }
    Write-Host "Téléchargement de la dernière version de Nightloop depuis GitHub..."
    $dest = Join-Path $env:TEMP 'Aura.apk'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest "https://github.com/$repo/releases/latest/download/Aura.apk" -OutFile $dest -UseBasicParsing
    return $dest
}

# lance adb et renvoie sa sortie (texte), sans que ses messages d'info ne cassent le script
function Invoke-Adb {
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $out = & $script:adb @args 2>&1 | ForEach-Object { "$_" }
    $ErrorActionPreference = $old
    return ($out -join "`n")
}

try {
    Write-Host "Installation de Nightloop sur un téléphone Android" -ForegroundColor Magenta

    Write-Step "Outils"
    $script:adb = Find-Adb
    $apkPath = Find-Apk
    Write-Host "adb : $script:adb"
    Write-Host "APK : $apkPath ($([int]((Get-Item $apkPath).Length / 1KB)) Ko)"

    Write-Step "Téléphone"
    Write-Host @"
Sur le téléphone (une seule fois) :
  1. Paramètres > À propos du téléphone > Informations sur le logiciel :
     touche 7 fois « Numéro de version » (les options de développement s'activent).
  2. Paramètres > Options de développement : active « Débogage USB ».
  3. Branche le téléphone à ce PC avec un câble USB.
  4. Sur le téléphone, accepte « Autoriser le débogage USB ? » (coche « Toujours autoriser »).
"@
    Invoke-Adb start-server | Out-Null
    $serial = $null; $said = ''
    $deadline = (Get-Date).AddMinutes(5)
    while (-not $serial) {
        if ((Get-Date) -gt $deadline) { throw "Aucun téléphone détecté au bout de 5 minutes." }
        $lines = (Invoke-Adb devices) -split "`n" | Where-Object { $_ -match "^\S+\s+(device|unauthorized|offline)\s*$" }
        $ok = $lines | Where-Object { $_ -match "\sdevice\s*$" } | Select-Object -First 1
        if ($ok) { $serial = ($ok -split "\s+")[0]; break }
        $msg = if ($lines | Where-Object { $_ -match "unauthorized" }) { "Téléphone vu : accepte « Autoriser le débogage USB » sur son écran..." }
               elseif ($lines) { "Téléphone en cours de connexion..." }
               else { "En attente du téléphone (câble branché, débogage USB activé)..." }
        if ($msg -ne $said) { Write-Host $msg -ForegroundColor Yellow; $said = $msg }
        Start-Sleep -Seconds 2
    }
    $model = (Invoke-Adb -s $serial shell getprop ro.product.model).Trim()
    $sdk = [int]((Invoke-Adb -s $serial shell getprop ro.build.version.sdk).Trim())
    $release = (Invoke-Adb -s $serial shell getprop ro.build.version.release).Trim()
    Write-Host "Trouvé : $model (Android $release)" -ForegroundColor Green
    if ($sdk -lt 34) { throw "Nightloop demande Android 14 ou plus récent (ce téléphone a Android $release)." }

    Write-Step "Installation"
    $before = Invoke-Adb -s $serial shell dumpsys package $pkg
    $had = $before -match 'versionName=([\d.]+)'
    if ($had) { Write-Host "Version déjà installée : $($Matches[1]) (tes données sont gardées)" }
    Write-Host "Envoi de l'appli... (si le téléphone affiche un avertissement Play Protect, choisis « Installer quand même »)"
    $res = Invoke-Adb -s $serial install -r -g $apkPath
    if ($res -match 'INSTALL_FAILED_UPDATE_INCOMPATIBLE|signatures do not match') {
        Write-Host "`nUne autre copie de Nightloop (signée différemment) est déjà sur ce téléphone." -ForegroundColor Yellow
        Write-Host "Pour installer celle-ci, il faut d'abord la désinstaller : ses données (bibliothèque du téléphone, réglages) seront effacées."
        if ((Read-Host "Désinstaller l'ancienne et installer celle-ci ? (O/N)") -notmatch '^[oOyY]') { throw "Installation annulée." }
        Invoke-Adb -s $serial uninstall $pkg | Out-Null
        $res = Invoke-Adb -s $serial install -g $apkPath
    }
    if ($res -notmatch 'Success') { throw "L'installation a échoué :`n$res" }
    $ver = if ((Invoke-Adb -s $serial shell dumpsys package $pkg) -match 'versionName=([\d.]+)') { $Matches[1] } else { '?' }
    Write-Host "Nightloop $ver installé." -ForegroundColor Green

    Write-Step "Lancement"
    Invoke-Adb -s $serial shell am start -n "$pkg/.MainActivity" | Out-Null
    Write-Host "`nC'est prêt ! Nightloop s'ouvre sur le téléphone." -ForegroundColor Green
    Write-Host "Pour relier le téléphone à Nightloop sur ce PC : dans l'appli, Réglages > « Relier à mon PC » (même Wi-Fi)."
    Write-Host "Pour mettre à jour plus tard : relance simplement ce script."
    if (-not $env:AURA_NO_PAUSE) { Read-Host "`nAppuie sur Entrée pour fermer" }
}
catch { Stop-WithError "Erreur : $($_.Exception.Message)" }
