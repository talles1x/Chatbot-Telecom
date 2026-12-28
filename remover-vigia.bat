@echo off
schtasks /delete /tn "Chatbot Telecom - vigia" /f
echo Vigia removido: o bot nao religa mais sozinho se a janela for fechada.
pause
