@echo off
cd /d "%~dp0"
if not exist node_modules\wrangler\bin\wrangler.js call npm ci
if errorlevel 1 goto done
node local.cjs
:done
pause
