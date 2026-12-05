@echo off
rem Libera o painel do bot SO para a rede interna do escritorio (firewall do Windows).
rem Porta 3443 (HTTPS): aberta so para a sub-rede local, em redes privadas/dominio.
rem Rede publica (Wi-Fi de fora) e internet: bloqueadas. A porta 3210 (painel sem HTTPS) fica so neste PC.
net session >nul 2>&1
if errorlevel 1 (
  echo Pedindo permissao de administrador...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
set PORTA=3443
for /f "tokens=2 delims==" %%a in ('findstr /b /c:"PAINEL_REDE_PORTA=" "%~dp0.env" 2^>nul') do set PORTA=%%a
set EXTRAS=
for /f "tokens=2 delims==" %%a in ('findstr /b /c:"PAINEL_IPS_EXTRAS=" "%~dp0.env" 2^>nul') do set EXTRAS=%%a
set REMOTOS=localsubnet
if not "%EXTRAS%"=="" set REMOTOS=localsubnet,%EXTRAS%
rem IPs remotos liberados no painel (Configuracoes > Acesso remoto)
set LIBERADOS=
if exist "%~dp0dados\ips-liberados.txt" set /p LIBERADOS=<"%~dp0dados\ips-liberados.txt"
if not "%LIBERADOS%"=="" set REMOTOS=%REMOTOS%,%LIBERADOS%
netsh advfirewall firewall delete rule name="Chatbot Painel (rede interna)" >nul 2>&1
netsh advfirewall firewall delete rule name="Chatbot Painel (bloqueio fora da rede)" >nul 2>&1
netsh advfirewall firewall delete rule name="Chatbot Painel (somente este PC)" >nul 2>&1
netsh advfirewall firewall add rule name="Chatbot Painel (rede interna)" dir=in action=allow protocol=TCP localport=%PORTA% remoteip=%REMOTOS% profile=private,domain >nul
netsh advfirewall firewall add rule name="Chatbot Painel (bloqueio fora da rede)" dir=in action=block protocol=TCP localport=%PORTA% profile=public >nul
netsh advfirewall firewall add rule name="Chatbot Painel (somente este PC)" dir=in action=block protocol=TCP localport=3210 >nul
echo.
echo Pronto! Firewall configurado:
echo  - Porta %PORTA% (HTTPS) liberada so para a rede interna do escritorio
if not "%EXTRAS%"=="" echo  - Tambem liberado: %EXTRAS%
if not "%LIBERADOS%"=="" echo  - IPs remotos liberados no painel: %LIBERADOS%
echo  - Bloqueada em redes publicas e para a internet
echo  - Porta 3210 so funciona neste computador
echo.
echo Confira se a rede do escritorio esta como "Privada" no Windows (Configuracoes ^> Rede e Internet).
pause
