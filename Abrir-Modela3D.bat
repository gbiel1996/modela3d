@echo off
rem Abre o Modela3D no navegador usando um servidor local (nao precisa instalar nada).
rem Feche a janela preta para parar.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0servidor-local.ps1"
