@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || goto :missing
node -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)" || goto :missing
if not exist node_modules\.package-lock.json call npm ci
if errorlevel 1 goto :fail
call npm test
if errorlevel 1 goto :fail
echo Aprire http://127.0.0.1:3000 quando compare la riga TokenSquare.
call npm start
if errorlevel 1 goto :fail
exit /b 0
:missing
echo Occorre Node.js 22 o successivo con npm.
:fail
echo Controllare i messaggi precedenti.
pause
exit /b 1
