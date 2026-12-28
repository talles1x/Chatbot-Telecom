# Vigia do bot: se nenhuma janela do bot estiver rodando, liga de novo pelo iniciar.bat.
# Roda a cada 5 minutos pela tarefa agendada "Chatbot Telecom - vigia" (instalar-vigia.bat).
$pasta = Split-Path -Parent $MyInvocation.MyCommand.Path
$rodando = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*src\index.js*' }
$loop = Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*iniciar.bat*' }
if (-not $rodando -and -not $loop) {
  $log = Join-Path $pasta 'logs\vigia.txt'
  New-Item -ItemType Directory -Force -Path (Join-Path $pasta 'logs') | Out-Null
  Add-Content -Path $log -Value ("{0} bot estava desligado: liguei de novo" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
  Start-Process -FilePath (Join-Path $pasta 'iniciar.bat') -WorkingDirectory $pasta -WindowStyle Minimized
}
