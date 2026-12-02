@echo off
setlocal

cd /d "%~dp0.."

set "TARGET_EXE=dist\EMS_Fuso\EMS_Fuso.exe"
if not exist "%TARGET_EXE%" (
    echo ERROR: %TARGET_EXE% not found. Run build_exe.bat first.
    exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$st = Get-Command signtool.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1; " ^
  "if (-not $st) { $st = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Recurse -Filter 'signtool.exe' -ErrorAction SilentlyContinue | Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -ExpandProperty FullName -Last 1 }; " ^
  "if (-not $st) { Write-Error 'signtool.exe not found. Install Windows SDK Signing Tools.'; exit 1 }; " ^
  "$pfx = '%~1'; " ^
  "if ($pfx -and (Test-Path $pfx)) { " ^
  "  & $st sign /fd SHA256 /f $pfx /tr http://timestamp.digicert.com /td SHA256 '%TARGET_EXE%'; " ^
  "} else { " ^
  "  $cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object { $_.Subject -eq 'CN=FUSO EMS Internal' } | Select-Object -First 1; " ^
  "  if (-not $cert) { $cert = New-SelfSignedCertificate -Subject 'CN=FUSO EMS Internal' -Type CodeSigningCert -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddYears(5) }; " ^
  "  Export-Certificate -Cert $cert -FilePath 'dist\EMS_Fuso\FUSO_EMS_Cert.cer' -Force | Out-Null; " ^
  "  & $st sign /fd SHA256 /sha1 $cert.Thumbprint '%TARGET_EXE%'; " ^
  "} " ^
  "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }"

if %ERRORLEVEL% neq 0 (
    echo Signing failed.
    exit /b 1
)

echo Successfully signed %TARGET_EXE%.
endlocal
