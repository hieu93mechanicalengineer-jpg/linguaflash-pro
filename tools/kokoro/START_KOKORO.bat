@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "LF_KOKORO_PYTHON="
if exist "%~dp0.venv\Scripts\python.exe" set "LF_KOKORO_PYTHON=%~dp0.venv\Scripts\python.exe"
if not defined LF_KOKORO_PYTHON if defined VIRTUAL_ENV if exist "%VIRTUAL_ENV%\Scripts\python.exe" set "LF_KOKORO_PYTHON=%VIRTUAL_ENV%\Scripts\python.exe"
if not defined LF_KOKORO_PYTHON if exist "%USERPROFILE%\Kokoro_LinguaFlash\.venv\Scripts\python.exe" set "LF_KOKORO_PYTHON=%USERPROFILE%\Kokoro_LinguaFlash\.venv\Scripts\python.exe"
if not defined LF_KOKORO_PYTHON (
 echo Python .venv not found. Activate the Kokoro environment and run this file again.
 pause
 exit /b 1
)
if /i "%~1"=="--pair" set "LF_KOKORO_REPAIR=1"
echo Python: "%LF_KOKORO_PYTHON%"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $p=Join-Path (Get-Location) 'kokoro.token.xml'; if ($env:LF_KOKORO_REPAIR -eq '1' -or !(Test-Path -LiteralPath $p)) { $s=Read-Host 'Paste Machine Token and press Enter' -AsSecureString; $c=[System.Net.NetworkCredential]::new('worker',$s); if ($c.Password -cnotmatch '^[0-9a-f]{64}$') { throw 'Invalid Machine Token: expected 64 lowercase hex characters.' }; $s | Export-Clixml -LiteralPath $p }; $env:LF_KOKORO_TOKEN=([System.Net.NetworkCredential]::new('worker',(Import-Clixml -LiteralPath $p))).Password; $env:PYTHONUTF8='1'; $env:HF_HUB_OFFLINE='1'; & $env:LF_KOKORO_PYTHON -u '.\kokoro_worker.py'; exit $LASTEXITCODE"
set "rc=%errorlevel%"
if not "%rc%"=="0" pause
exit /b %rc%
