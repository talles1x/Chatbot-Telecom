@echo off
chcp 65001 >nul
rem Diagnostico do painel na rede: mostra por que outros aparelhos nao conseguem abrir o painel
rem e oferece corrigir o tipo da rede (Publica -> Privada). Pede administrador.
net session >nul 2>&1
if not %errorlevel%==0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
cd /d "%~dp0"
set PORTA=3443
for /f "tokens=1,* delims==" %%a in ('findstr /b "PAINEL_REDE_PORTA=" .env 2^>nul') do set PORTA=%%b
echo.
echo ===== Diagnostico do painel na rede (porta %PORTA%) =====
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
 "$p=%PORTA%;" ^
 "Write-Host '1) O painel esta escutando a porta?' -ForegroundColor Cyan;" ^
 "if (Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) { Write-Host '   SIM' -ForegroundColor Green } else { Write-Host '   NAO - abra o bot (iniciar.bat) e confira PAINEL_REDE=true no .env' -ForegroundColor Red };" ^
 "Write-Host '';Write-Host '2) Tipo da rede deste PC (precisa ser Privada):' -ForegroundColor Cyan;" ^
 "$pub=@(); Get-NetConnectionProfile | ForEach-Object { $c=if($_.NetworkCategory -eq 'Public'){'Red'}else{'Green'}; Write-Host ('   ' + $_.InterfaceAlias + ' : ' + $_.NetworkCategory) -ForegroundColor $c; if($_.NetworkCategory -eq 'Public'){$pub+=$_} };" ^
 "Write-Host '';Write-Host '3) Regras do firewall do painel:' -ForegroundColor Cyan;" ^
 "$r=Get-NetFirewallRule -DisplayName 'Chatbot Painel*' -ErrorAction SilentlyContinue; if(-not $r){ Write-Host '   NENHUMA - rode liberar-painel-na-rede.bat' -ForegroundColor Red } else { $r | ForEach-Object { Write-Host ('   ' + $_.DisplayName + ' | ' + $_.Action + ' | ' + $_.Profile + ' | ativa: ' + $_.Enabled) } };" ^
 "Write-Host '';" ^
 "if ($pub.Count -gt 0) {" ^
 "  Write-Host 'PROBLEMA: a rede esta como PUBLICA. Nesse tipo de rede o Windows bloqueia o painel para os outros aparelhos.' -ForegroundColor Yellow;" ^
 "  $s = Read-Host 'Mudar para PRIVADA agora? (S/N)';" ^
 "  if ($s -match '^[sS]') { $pub | ForEach-Object { try { Set-NetConnectionProfile -InterfaceIndex $_.InterfaceIndex -NetworkCategory Private -ErrorAction Stop; Write-Host ('   ' + $_.InterfaceAlias + ' agora e Privada') -ForegroundColor Green } catch { Write-Host ('   nao deu para mudar ' + $_.InterfaceAlias) -ForegroundColor Red } } }" ^
 "} else { Write-Host 'Tipo de rede OK.' -ForegroundColor Green }"
echo.
echo Se ainda nao abrir em outro aparelho, mande um print desta janela.
pause
