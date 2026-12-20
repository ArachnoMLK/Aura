# Met en place Nightloop.exe (la fenêtre et le serveur, écrits en Rust), puis l'utilise dans les raccourcis.
# S'il manque, il est pris dans la dernière version publiée sur GitHub. Si Windows refuse de le lancer, Nightloop marche
# quand même avec Python : on fabrique alors Aura.exe (icône près de l'horloge) avec le compilateur fourni par Windows.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$dir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$exe = Join-Path $dir 'Nightloop.exe'
$dll = Join-Path $dir 'WebView2Loader.dll'

$ok = $false
try {
    if (-not ((Test-Path $exe) -and (Test-Path $dll))) {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $tmp = Join-Path $env:TEMP ('nightloop-' + [guid]::NewGuid())
        New-Item -ItemType Directory $tmp | Out-Null
        Invoke-WebRequest 'https://github.com/ArachnoMLK/Aura/releases/latest/download/Nightloop-windows.zip' -OutFile "$tmp\p.zip" -UseBasicParsing
        Expand-Archive "$tmp\p.zip" "$tmp\p"
        Copy-Item "$tmp\p\WebView2Loader.dll" $dll -Force
        Copy-Item "$tmp\p\Nightloop.exe" $exe -Force
        Remove-Item $tmp -Recurse -Force
    }
    $p = Start-Process $exe -ArgumentList '--check' -PassThru -Wait
    $ok = $p.ExitCode -eq 0
} catch { Write-Host "Nightloop.exe : $($_.Exception.Message)" -ForegroundColor Yellow }

if (-not $ok) {
    $exe = Join-Path $dir 'Aura.exe'
    $csc = @("$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe", "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    try {
        if (-not $csc) { throw 'compilateur de Windows introuvable' }
        $tmp = Join-Path $env:TEMP 'Aura-nouveau.exe'
        & $csc /nologo /target:winexe /codepage:65001 /optimize+ "/win32icon:$dir\aura.ico" "/out:$tmp" /r:System.Windows.Forms.dll /r:System.Drawing.dll "$dir\outils\Aura.cs" | Out-Host
        if ($LASTEXITCODE -ne 0) { throw 'compilation impossible' }
        Copy-Item $tmp $exe -Force
        $p = Start-Process $exe -ArgumentList '--check' -PassThru -Wait
        $ok = $p.ExitCode -eq 0
    } catch { Write-Host "Aura.exe non créé : $($_.Exception.Message)" -ForegroundColor Yellow }
}

if ($ok) {
    $ws = New-Object -ComObject WScript.Shell
    # anciens raccourcis « Aura » : ils prennent le nouveau nom
    foreach ($d in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) {
        foreach ($n in @('Aura', 'Nightloop'), @('Quitter Aura', 'Quitter Nightloop')) {
            $old = "$d\$($n[0]).lnk"; $new = "$d\$($n[1]).lnk"
            if (-not (Test-Path $old)) { continue }
            if (Test-Path $new) { Remove-Item $old -ErrorAction SilentlyContinue } else { Move-Item $old $new -ErrorAction SilentlyContinue }
        }
    }
    foreach ($l in "$([Environment]::GetFolderPath('Desktop'))\Nightloop.lnk", "$([Environment]::GetFolderPath('Programs'))\Nightloop.lnk") {
        if (-not (Test-Path $l)) { continue }
        $s = $ws.CreateShortcut($l)
        $s.TargetPath = $exe; $s.Arguments = ''; $s.WorkingDirectory = $dir; $s.IconLocation = "$exe,0"
        $s.Save()
    }
    Write-Host "OK : $(Split-Path -Leaf $exe)"
}
