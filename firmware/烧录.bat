@echo off
setlocal
set "BM_TOOLS=%~dp0..\..\app\DevTools_Hi3861V100_v1.0"
"%BM_TOOLS%\thirdparty\python38\python.exe" "%~dp0burn.py" --launch
if errorlevel 1 pause
endlocal
