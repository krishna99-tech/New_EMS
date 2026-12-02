@echo off
setlocal EnableDelayedExpansion

cd /d "%~dp0"

net session >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo ERROR: Please right-click setup_firewall.bat and select "Run as administrator".
    exit /b 1
)

set "APP_PORT=10012"
set "UDP_PORT=10011"
set "ENV_FILE="

if exist ".env" set "ENV_FILE=.env"
if not defined ENV_FILE if exist "backend\.env" set "ENV_FILE=backend\.env"
if not defined ENV_FILE if exist "..\backend\.env" set "ENV_FILE=..\backend\.env"

if defined ENV_FILE (
    for /f "usebackq tokens=1,* delims==" %%A in ("%ENV_FILE%") do (
        set "K=%%~A"
        set "V=%%~B"
        if /i "!K!"=="APP_PORT" set "APP_PORT=!V!"
        if /i "!K!"=="UDP_PORT" set "UDP_PORT=!V!"
    )
)

echo Configuring Windows Firewall using:
echo   APP_PORT = %APP_PORT%/tcp
echo   UDP_PORT = %UDP_PORT%/udp

netsh advfirewall firewall delete rule name="EMS Fuso Web UI (TCP)" >nul 2>&1
netsh advfirewall firewall delete rule name="EMS Fuso Telemetry (UDP)" >nul 2>&1

if exist "%CD%\EMS_Fuso.exe" (
    netsh advfirewall firewall add rule name="EMS Fuso Web UI (TCP)" dir=in action=allow program="%CD%\EMS_Fuso.exe" protocol=TCP localport=%APP_PORT% remoteip=LocalSubnet profile=private,domain
    netsh advfirewall firewall add rule name="EMS Fuso Telemetry (UDP)" dir=in action=allow program="%CD%\EMS_Fuso.exe" protocol=UDP localport=%UDP_PORT% remoteip=LocalSubnet profile=private,domain
) else (
    netsh advfirewall firewall add rule name="EMS Fuso Web UI (TCP)" dir=in action=allow protocol=TCP localport=%APP_PORT% remoteip=LocalSubnet profile=private,domain
    netsh advfirewall firewall add rule name="EMS Fuso Telemetry (UDP)" dir=in action=allow protocol=UDP localport=%UDP_PORT% remoteip=LocalSubnet profile=private,domain
)

if exist "FUSO_EMS_Cert.cer" (
    echo Installing internal code-signing certificate into Trusted Root...
    certutil -addstore -f Root "FUSO_EMS_Cert.cer" >nul
)

echo Done! Firewall rules updated for ports %APP_PORT%/tcp and %UDP_PORT%/udp (LocalSubnet).
endlocal
