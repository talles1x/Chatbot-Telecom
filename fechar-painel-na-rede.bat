@echo off
rem Desfaz o liberar-painel-na-rede.bat (fecha o painel para a rede).
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
netsh advfirewall firewall delete rule name="Chatbot Painel (rede interna)" >nul 2>&1
netsh advfirewall firewall delete rule name="Chatbot Painel (bloqueio fora da rede)" >nul 2>&1
echo Painel fechado para a rede. Para desligar de vez, use PAINEL_REDE=false no .env.
pause
