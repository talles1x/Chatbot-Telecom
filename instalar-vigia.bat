@echo off
cd /d "%~dp0"
rem Confere a cada 5 minutos se o bot esta ligado e, se a janela foi fechada, liga de novo.
schtasks /create /tn "Chatbot Telecom - vigia" /sc minute /mo 5 /tr "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"%~dp0vigia.ps1\"" /f
if errorlevel 1 (echo Nao consegui criar a tarefa.) else (echo Pronto! Se o bot for fechado, ele volta sozinho em ate 5 minutos.& echo Para desligar o bot de proposito, rode remover-vigia.bat antes.)
pause
