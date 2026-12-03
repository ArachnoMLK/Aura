# Fabrique Aura.exe avec le compilateur fourni par Windows (rien à télécharger), puis l'utilise dans les raccourcis.
# Si Windows refuse de le lancer, les raccourcis gardent Aura.vbs : Aura marche quand même.
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$exe = Join-Path $dir 'Aura.exe'
$csc = @("$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe", "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1

$ok = $false
try {
    if (-not $csc) { throw 'compilateur de Windows introuvable' }
    $tmp = Join-Path $env:TEMP 'Aura-nouveau.exe'
    & $csc /nologo /target:winexe /codepage:65001 /optimize+ "/win32icon:$dir\aura.ico" "/out:$tmp" /r:System.Windows.Forms.dll /r:System.Drawing.dll "$dir\outils\Aura.cs" | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'compilation impossible' }
    Copy-Item $tmp $exe -Force
    $p = Start-Process $exe -ArgumentList '--check' -PassThru -Wait
    $ok = $p.ExitCode -eq 0
} catch { Write-Host "Aura.exe non créé : $($_.Exception.Message)" -ForegroundColor Yellow }

if ($ok) {
    $ws = New-Object -ComObject WScript.Shell
    foreach ($l in "$([Environment]::GetFolderPath('Desktop'))\Aura.lnk", "$([Environment]::GetFolderPath('Programs'))\Aura.lnk") {
        if (-not (Test-Path $l)) { continue }
        $s = $ws.CreateShortcut($l)
        $s.TargetPath = $exe; $s.Arguments = ''; $s.WorkingDirectory = $dir; $s.IconLocation = "$exe,0"
        $s.Save()
    }
    Write-Host 'OK : Aura.exe'
}
