@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem =========================================================
rem  push.bat - commit everything and push to GitHub (dev + main)
rem  Vercel redeploys automatically after main is pushed.
rem  Safety: stops if .env / users.json / userdata.json would be committed.
rem =========================================================

for /f %%b in ('git rev-parse --abbrev-ref HEAD') do set BRANCH=%%b
if "%BRANCH%"=="dev" goto :branch_ok
echo Switching from %BRANCH% to dev...
git checkout dev
if errorlevel 1 goto :fail
:branch_ok

git add -A

git diff --cached --name-only | findstr /r /i "^\.env$ users\.json userdata\.json" >nul
if errorlevel 1 goto :no_secrets
echo.
echo [STOP] .env / users.json / userdata.json is about to be committed. Nothing was pushed.
git reset -q
goto :end
:no_secrets

git diff --cached --quiet
if not errorlevel 1 goto :push
echo Files to commit:
git diff --cached --name-status
echo.
set MSG=
set /p MSG=Commit message (Enter = "update"):
if "%MSG%"=="" set MSG=update
git commit -q -m "%MSG%"
if errorlevel 1 goto :fail

:push
echo.
echo Pushing to GitHub...
git push origin dev
if errorlevel 1 goto :fail
git push origin dev:main
if errorlevel 1 goto :fail
echo.
echo Done. Vercel will deploy in 1-2 minutes: https://mealplanner-th.vercel.app
goto :end

:fail
echo.
echo [ERROR] See the message above. Take a screenshot and send it to Claude.

:end
echo.
pause
