# Moonly Stream · instalador para Windows.
# - Guarda la extensión en %LOCALAPPDATA%\Moonly Stream (carpeta oculta del sistema).
# - Instala un ayudante: cuando Chrome se abre, la extensión pregunta a GitHub si hay
#   versión nueva y, si la hay, el ayudante la baja y la extensión se recarga sola.
# - Crea una tarea que revisa al iniciar sesión y cada hora, por si Chrome estaba cerrado.
# Uso (PowerShell): irm https://raw.githubusercontent.com/TVALEJO/Moonly-Stream/main/scripts/windows/instalar.ps1 | iex
$ErrorActionPreference = 'Stop'
# PowerShell 5.1 no siempre usa TLS 1.2 y GitHub lo exige.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$ExtId = 'eodjhmgifkbkmcfcmjamocfcljhkpelh'
$HostName = 'com.tvalejo.moonly_stream'
$Dest = Join-Path $env:LOCALAPPDATA 'Moonly Stream'
$Ext = Join-Path $Dest 'extension'
New-Item -ItemType Directory -Force -Path $Ext | Out-Null

# --- Actualizador ---
$updater = @'
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$Dest = Join-Path $env:LOCALAPPDATA 'Moonly Stream'
$Ext = Join-Path $Dest 'extension'
$Log = Join-Path $Dest 'actualizar.log'
$Lock = Join-Path $Dest '.actualizando'
function Log($m) { Add-Content -Path $Log -Value ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) }
if (Test-Path $Lock) {
  if ((Get-Item $Lock).LastWriteTime -gt (Get-Date).AddMinutes(-10)) { exit 0 }
  Remove-Item $Lock -Recurse -Force
}
New-Item -ItemType Directory -Path $Lock | Out-Null
try {
  try { $rel = Invoke-RestMethod -UseBasicParsing -Headers @{ Accept = 'application/vnd.github+json' } -Uri 'https://api.github.com/repos/TVALEJO/Moonly-Stream/releases/latest' }
  catch { Log 'sin conexión con GitHub'; exit 0 }
  $tag = ($rel.tag_name -replace '^v', '')
  $asset = $rel.assets | Where-Object { $_.name -like '*-chrome.zip' } | Select-Object -First 1
  if (-not $tag -or -not $asset) { Log 'la release no tiene zip de Chrome todavía'; exit 0 }
  $current = ''
  $man = Join-Path $Ext 'manifest.json'
  if (Test-Path $man) { $current = (Get-Content $man -Raw | ConvertFrom-Json).version }
  if ($current -eq $tag) { exit 0 }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("moonly-" + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $zip = Join-Path $tmp 'ext.zip'
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing
    Expand-Archive -Path $zip -DestinationPath (Join-Path $tmp 'x') -Force
    $src = (Get-ChildItem -Path (Join-Path $tmp 'x') -Filter manifest.json -Recurse -Depth 2 | Select-Object -First 1).DirectoryName
    if (-not $src) { Log 'zip sin manifest.json'; exit 1 }
    robocopy $src $Ext /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
    Log ("actualizado {0} -> {1}" -f ($(if ($current) { $current } else { 'nada' })), $tag)
  } finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
} finally { Remove-Item $Lock -Recurse -Force -ErrorAction SilentlyContinue }
'@
Set-Content -Path (Join-Path $Dest 'actualizar.ps1') -Value $updater -Encoding UTF8

# --- Ayudante (native messaging) ---
$hostPs = @'
$stdin = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()
$lenBytes = New-Object byte[] 4
if ($stdin.Read($lenBytes, 0, 4) -ne 4) { exit 0 }
$len = [BitConverter]::ToInt32($lenBytes, 0)
$buf = New-Object byte[] $len
$read = 0
while ($read -lt $len) { $n = $stdin.Read($buf, $read, $len - $read); if ($n -le 0) { break }; $read += $n }
$msg = [Text.Encoding]::UTF8.GetString($buf, 0, $read)
$Dest = Join-Path $env:LOCALAPPDATA 'Moonly Stream'
$ok = $false
if ($msg -match '"cmd"\s*:\s*"update"') {
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Dest 'actualizar.ps1') | Out-Null
  $ok = ($LASTEXITCODE -eq 0)
}
$ver = ''
$man = Join-Path $Dest 'extension\manifest.json'
if (Test-Path $man) { $ver = (Get-Content $man -Raw | ConvertFrom-Json).version }
$out = [Text.Encoding]::UTF8.GetBytes(('{{"ok":{0},"version":"{1}"}}' -f ($(if ($ok) { 'true' } else { 'false' })), $ver))
$stdout.Write([BitConverter]::GetBytes($out.Length), 0, 4)
$stdout.Write($out, 0, $out.Length)
$stdout.Flush()
'@
Set-Content -Path (Join-Path $Dest 'ayudante.ps1') -Value $hostPs -Encoding UTF8
Set-Content -Path (Join-Path $Dest 'ayudante.bat') -Encoding ASCII -Value "@echo off`r`npowershell -NoProfile -ExecutionPolicy Bypass -File `"%~dp0ayudante.ps1`""

$hostJsonPath = Join-Path $Dest "$HostName.json"
@{
  name = $HostName
  description = 'Moonly Stream: actualiza la extensión desde GitHub'
  path = (Join-Path $Dest 'ayudante.bat')
  type = 'stdio'
  allowed_origins = @("chrome-extension://$ExtId/")
} | ConvertTo-Json | ForEach-Object {
  # Sin BOM: Chrome puede no leer el registro del ayudante si empieza con BOM.
  [IO.File]::WriteAllText($hostJsonPath, $_, (New-Object Text.UTF8Encoding $false))
}
foreach ($b in @('Google\Chrome', 'Chromium', 'BraveSoftware\Brave-Browser', 'Microsoft\Edge', 'Vivaldi')) {
  $key = "HKCU:\Software\$b\NativeMessagingHosts\$HostName"
  New-Item -Path $key -Force | Out-Null
  Set-Item -Path $key -Value $hostJsonPath
}

# --- Tarea programada: al iniciar sesión y cada hora ---
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ("-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"{0}`"" -f (Join-Path $Dest 'actualizar.ps1'))
$atLogon = New-ScheduledTaskTrigger -AtLogOn
$hourly = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 1)
Register-ScheduledTask -TaskName 'Moonly Stream - actualizar' -Action $action -Trigger @($atLogon, $hourly) -Force | Out-Null

& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Dest 'actualizar.ps1')

Write-Host ''
Write-Host 'Listo. Moonly Stream quedó instalada y se actualiza sola.'
Write-Host 'Solo la primera vez: abre chrome://extensions, activa «Modo de desarrollador»,'
Write-Host 'pulsa «Cargar descomprimida» y elige esta carpeta:'
Write-Host "  $Ext"
Write-Host 'Tus ajustes se respaldan en tu cuenta de Google y vuelven solos.'
