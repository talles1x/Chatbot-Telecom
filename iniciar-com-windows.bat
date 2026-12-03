@echo off
cd /d "%~dp0"
rem Liga o bot sozinho quando o Windows iniciar (atalho na pasta Inicializar do usuario).
rem Para desfazer, rode remover-inicio-automatico.bat
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\Chatbot Telecom.lnk'); $s.TargetPath='%~dp0iniciar.bat'; $s.WorkingDirectory='%~dp0'; $s.WindowStyle=7; $s.Description='Liga o bot de WhatsApp'; $s.Save()"
if errorlevel 1 (
  echo Nao consegui criar o atalho.
) else (
  echo Pronto! O bot vai ligar sozinho sempre que o Windows iniciar.
  echo Se ele cair ou travar, ele religa sozinho.
)
pause
