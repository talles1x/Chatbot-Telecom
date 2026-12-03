@echo off
rem Tira o bot da inicializacao do Windows.
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Chatbot Telecom.lnk" 2>nul
echo O bot nao vai mais ligar sozinho com o Windows.
pause
