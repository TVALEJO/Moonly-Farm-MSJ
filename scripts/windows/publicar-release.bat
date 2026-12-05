@echo off
setlocal EnableExtensions EnableDelayedExpansion
title Moonly Stream - publicar version
rem Publica la version que esta en main: crea la Release en GitHub (el workflow
rem adjunta los zips), deja en el Escritorio los archivos para Firefox y abre la
rem pagina de Mozilla para subirlos. Usa TU sesion de GitHub (gh); no guarda claves.
set "REPO=TVALEJO/Moonly-Stream"

echo.
echo [1/5] Herramienta de GitHub (gh)
where gh >nul 2>nul
if errorlevel 1 (
  echo   Instalando GitHub CLI...
  winget install --id GitHub.cli -e --silent --accept-source-agreements --accept-package-agreements
  set "PATH=%PATH%;%ProgramFiles%\GitHub CLI"
)
where gh >nul 2>nul
if errorlevel 1 (
  echo   No se pudo instalar. Instala GitHub CLI desde https://cli.github.com y vuelve a abrir este archivo.
  pause & exit /b 1
)

echo [2/5] Tu sesion de GitHub
gh auth status -h github.com >nul 2>nul
if errorlevel 1 (
  echo   Se abrira el navegador: copia el codigo que sale aqui y autoriza.
  gh auth login -h github.com -p https -w
)
gh auth status -h github.com >nul 2>nul
if errorlevel 1 (
  echo   No iniciaste sesion en GitHub.
  pause & exit /b 1
)

echo [3/5] Publicar la Release
for /f "usebackq delims=" %%V in (`gh api "repos/%REPO%/contents/package.json?ref=main" -H "Accept: application/vnd.github.raw" --jq .version`) do set "VERSION=%%V"
if not defined VERSION (
  echo   No pude leer la version de main.
  pause & exit /b 1
)
set "TAG=v%VERSION%"
echo   Version: %TAG%
gh release view %TAG% -R %REPO% >nul 2>nul
if not errorlevel 1 (
  echo   La Release %TAG% ya estaba publicada.
) else (
  set "NOTES=%TEMP%\moonly-notas-%TAG%.md"
  gh api "repos/%REPO%/contents/docs/releases/%TAG%.md?ref=main" -H "Accept: application/vnd.github.raw" > "!NOTES!" 2>nul
  if errorlevel 1 (
    gh release create %TAG% -R %REPO% --target main --title "Moonly Stream %TAG%" --generate-notes
  ) else (
    gh release create %TAG% -R %REPO% --target main --title "Moonly Stream %TAG%" --notes-file "!NOTES!"
  )
  if errorlevel 1 (
    echo   No se pudo crear la Release.
    pause & exit /b 1
  )
  echo   Publicada: https://github.com/%REPO%/releases/tag/%TAG%
)

echo [4/5] Archivos para Firefox en tu Escritorio
for /f "usebackq delims=" %%D in (`powershell -NoProfile -Command "[Environment]::GetFolderPath('Desktop')"`) do set "DESK=%%D\Moonly Stream Firefox %TAG%"
if not exist "%DESK%" mkdir "%DESK%"
echo   GitHub esta preparando los archivos (unos 5 minutos)...
set /a TRIES=0
:wait
gh release download %TAG% -R %REPO% -p "*-firefox.zip" -p "*-codigo-fuente.zip" -D "%DESK%" --clobber >nul 2>nul
if exist "%DESK%\moonly-stream-%VERSION%-firefox.zip" if exist "%DESK%\moonly-stream-%VERSION%-codigo-fuente.zip" goto ready
set /a TRIES+=1
if %TRIES% geq 45 (
  echo   Tardo demasiado. Vuelve a abrir este archivo en unos minutos.
  pause & exit /b 1
)
timeout /t 20 /nobreak >nul
goto wait
:ready
echo   Listos en: %DESK%
start "" "%DESK%"
start "" "https://addons.mozilla.org/developers/addon/submit/distribution"
echo   En Mozilla: sube moonly-stream-%VERSION%-firefox.zip y, cuando pida el
echo   codigo fuente, moonly-stream-%VERSION%-codigo-fuente.zip.

echo [5/5] Actualizacion automatica de Chrome en esta PC
choice /c SN /n /m "  Instalar o reparar la actualizacion automatica? [S/N] "
if errorlevel 2 goto end
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/%REPO%/main/scripts/windows/instalar.ps1 | iex"

:end
echo.
echo Listo.
pause
