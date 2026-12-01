# Quita Moonly Stream de este Windows: tarea programada, ayudante y archivos.
# Tus ajustes siguen respaldados en tu cuenta de Google.
$HostName = 'com.tvalejo.moonly_stream'
Unregister-ScheduledTask -TaskName 'Moonly Stream - actualizar' -Confirm:$false -ErrorAction SilentlyContinue
foreach ($b in @('Google\Chrome', 'Chromium', 'BraveSoftware\Brave-Browser', 'Microsoft\Edge', 'Vivaldi')) {
  Remove-Item -Path "HKCU:\Software\$b\NativeMessagingHosts\$HostName" -Force -ErrorAction SilentlyContinue
}
Remove-Item -Path (Join-Path $env:LOCALAPPDATA 'Moonly Stream') -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'Moonly Stream quitado. Quita también la extensión en chrome://extensions.'
