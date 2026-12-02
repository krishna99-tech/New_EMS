@echo off
setlocal

cd /d "%~dp0.."

echo ============================================================
echo   Building EMS_Fuso Standalone Windows Package (.exe)
echo ============================================================

python -m PyInstaller --version >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo [1/4] Installing PyInstaller...
    python -m pip install pyinstaller
    if %ERRORLEVEL% neq 0 (
        echo ERROR: Failed to install PyInstaller.
        exit /b 1
    )
) else (
    echo [1/4] PyInstaller is already installed.
)

echo [2/4] Building EMS_Fuso.exe (--onedir)...
python -m PyInstaller ^
    --noconfirm ^
    --clean ^
    --log-level WARN ^
    --onedir ^
    --name EMS_Fuso ^
    --specpath packaging ^
    --icon "%cd%\packaging\app_icon.ico" ^
    --version-file "%cd%\packaging\version_info.txt" ^
    --paths "%cd%\backend" ^
    --add-data "%cd%\frontend;frontend" ^
    --exclude-module tkinter ^
    --exclude-module matplotlib ^
    --exclude-module pytest ^
    --exclude-module IPython ^
    --exclude-module pygame ^
    --exclude-module PIL ^
    --exclude-module gevent ^
    --exclude-module lxml ^
    --hidden-import core.config ^
    --hidden-import core.database ^
    --hidden-import core.helpers ^
    --hidden-import core.udp_server ^
    --hidden-import api.auth ^
    --hidden-import api.admin ^
    --hidden-import api.telemetry ^
    --hidden-import api.analytics ^
    --hidden-import api.export ^
    --hidden-import api.reports ^
    --hidden-import api.metrics ^
    --hidden-import api.ws ^
    --hidden-import services.analytics_service ^
    --hidden-import services.device_service ^
    --hidden-import services.facility_service ^
    --hidden-import services.group_service ^
    --hidden-import services.meter_service ^
    --hidden-import uvicorn.logging ^
    --hidden-import uvicorn.loops.auto ^
    --hidden-import uvicorn.protocols.http.auto ^
    --hidden-import uvicorn.protocols.websockets.auto ^
    --hidden-import uvicorn.lifespan.on ^
    --hidden-import bcrypt ^
    --hidden-import fpdf ^
    --hidden-import openpyxl ^
    --hidden-import jinja2 ^
    --hidden-import itsdangerous ^
    --hidden-import multipart ^
    --hidden-import starlette.middleware.sessions ^
    backend\main.py

if %ERRORLEVEL% neq 0 (
    echo ERROR: PyInstaller build failed.
    exit /b 1
)

echo [3/4] Preparing external data, logs, scripts, and .env...
set "OUT_DIR=dist\EMS_Fuso"

if not exist "%OUT_DIR%\data" mkdir "%OUT_DIR%\data"
if not exist "%OUT_DIR%\backup" mkdir "%OUT_DIR%\backup"
if not exist "%OUT_DIR%\logs" mkdir "%OUT_DIR%\logs"

copy /Y "start.bat" "%OUT_DIR%\start.bat" >nul
copy /Y "stop.bat" "%OUT_DIR%\stop.bat" >nul
copy /Y "packaging\setup_firewall.bat" "%OUT_DIR%\setup_firewall.bat" >nul

if exist "backend\.env" (
    copy /Y "backend\.env" "%OUT_DIR%\.env" >nul
) else if exist "backend\.env.example" (
    copy /Y "backend\.env.example" "%OUT_DIR%\.env" >nul
)

echo [4/4] Build complete!
echo.
echo Deployment folder ready at: %cd%\%OUT_DIR%
echo Bundled inside build: backend + frontend (templates and static)
echo Kept outside EMS_Fuso.exe:
echo   - .env
echo   - data\ems.db (created on first run, or copy existing ems.db here)
echo   - backup\
echo   - logs\
echo   - start.bat / stop.bat
echo.
echo Copy the entire "%OUT_DIR%" folder to your production Windows PC and run start.bat (or EMS_Fuso.exe).

endlocal
