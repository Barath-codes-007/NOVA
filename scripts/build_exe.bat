@echo off
rem Builds dist\NOVA-Host\NOVA-Host.exe (no Python needed on the target PC).
cd /d "%~dp0.."
call .venv\Scripts\activate.bat || (echo Run scripts\setup_windows.bat first. & exit /b 1)
pip install -r requirements-dev.txt || exit /b 1
pyinstaller --noconfirm --clean --windowed --name NOVA-Host ^
  --paths . --add-data "mobile;mobile" ^
  --collect-submodules uvicorn --collect-submodules websockets --hidden-import tkinter ^
  run_nova.py || exit /b 1
echo.
echo Done: dist\NOVA-Host\NOVA-Host.exe
echo NOTE: build and test the .exe on a Windows PC before sharing it.
pause
