@echo off
rem One-time setup: creates a virtual environment and installs NOVA's dependencies.
cd /d "%~dp0.."
where python >nul 2>nul || (echo Python 3.11 or newer is required. Install it from python.org and tick "Add to PATH". & pause & exit /b 1)
python -m venv .venv || exit /b 1
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip
pip install -r requirements.txt || exit /b 1
echo.
echo Setup complete. Start NOVA with scripts\run_host.bat
pause
