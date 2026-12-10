@echo off
setlocal

set "ROOT=%~dp0"

if not exist "%ROOT%server\venv\Scripts\python.exe" (
    echo Proctoring server virtual environment was not found:
    echo %ROOT%server\venv
    echo Create it with:  C:\Python314\python.exe -m venv server\venv
    echo and install:     server\venv\Scripts\python.exe -m pip install -r server\requirements.txt
    pause
    exit /b 1
)

start "AMS Proctoring" powershell.exe -NoExit -ExecutionPolicy Bypass -Command "Set-Location -LiteralPath '%ROOT%server'; & '.\venv\Scripts\python.exe' '.\manage.py' migrate --no-input; & '.\venv\Scripts\python.exe' '.\manage.py' runserver 8100"

echo Started the proctoring server.
echo.
echo   Controller dashboard : http://localhost:8100/controller/
echo   Demo exam            : http://localhost:8100/demo/
echo.
endlocal
