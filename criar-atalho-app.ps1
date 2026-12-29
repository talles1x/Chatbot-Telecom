# Cria o atalho "Painel SuperNet" na área de trabalho: abre o painel como app (janela própria, sem a barra do navegador)
$pasta = Split-Path -Parent $MyInvocation.MyCommand.Path
$opcoes = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)
$nav = $opcoes | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $nav) { Write-Host 'Nao achei o Chrome nem o Edge.'; exit 1 }
$w = New-Object -ComObject WScript.Shell
$d = [Environment]::GetFolderPath('Desktop')
$s = $w.CreateShortcut((Join-Path $d 'Painel SuperNet.lnk'))
$s.TargetPath = $nav
$s.Arguments = '--app=http://localhost:3210'
$s.IconLocation = (Join-Path $pasta 'midia\app-icone.ico')
$s.Description = 'Painel de atendimento'
$s.Save()
Write-Host 'Atalho criado na area de trabalho: Painel SuperNet'
