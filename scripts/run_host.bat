@echo off
cd /d "%~dp0.."
if not exist .venv\Scripts\activate.bat (echo Run scripts\setup_windows.bat first. & pause & exit /b 1)
call .venv\Scripts\activate.bat
python run_nova.py %*
