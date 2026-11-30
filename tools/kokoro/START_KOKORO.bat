@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; if (!(Test-Path '.\.venv\Scripts\python.exe')) { throw 'Missing Kokoro virtualenv' }; $p='.\kokoro.token.xml'; if (!(Test-Path $p)) { Read-Host 'Paste machine token from LinguaFlash Admin' -AsSecureString | Export-Clixml $p }; $c=New-Object System.Net.NetworkCredential('',(Import-Clixml $p)); $env:LF_KOKORO_TOKEN=$c.Password; $env:PYTHONUTF8='1'; $env:HF_HUB_OFFLINE='1'; & '.\.venv\Scripts\python.exe' -u '.\kokoro_worker.py'; exit $LASTEXITCODE"
pause
