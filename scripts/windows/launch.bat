@echo off
REM ScaleSync Windows launcher.
REM Starts the Vite dev server (if not already running) and opens the app
REM in a chromeless Chrome/Edge window.

setlocal enableextensions

set "URL=http://localhost:5173"

REM --- repo root = two levels up from this script (scripts\windows\) ---
set "HERE=%~dp0"
pushd "%HERE%..\.."
set "REPO=%CD%"

REM --- logging ---
set "LOG_DIR=%LOCALAPPDATA%\ScaleSync"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%" >nul 2>&1
set "LOG=%LOG_DIR%\dev-server.log"

call :isUp && goto openBrowser

REM --- something else answering on the port? opening it would show the wrong app ---
call :portBusy && goto portTaken

REM --- Node.js must be installed ---
where npm >nul 2>&1 || goto noNode

REM --- first run: install dependencies ---
if not exist "%REPO%\node_modules" (
  echo [%date% %time%] node_modules missing, running npm install >> "%LOG%"
  call npm install >> "%LOG%" 2>&1 || goto failed
)

REM --- start dev server in hidden window ---
echo [%date% %time%] starting dev server >> "%LOG%"
powershell -noprofile -windowstyle hidden -command ^
  "Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','npm run dev -- --port 5173 --strictPort >> ""%LOG%"" 2>&1' -WorkingDirectory '%REPO%' -WindowStyle Hidden"

REM --- wait up to ~60s ---
set /a COUNT=0
:wait
call :isUp && goto openBrowser
set /a COUNT+=1
if %COUNT% GEQ 60 goto failed
timeout /t 1 /nobreak >nul
goto wait

:openBrowser
REM --- prefer Edge, then Chrome, then default browser ---
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app="%URL%" --start-fullscreen
  goto done
)
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --app="%URL%" --start-fullscreen
  goto done
)
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app="%URL%" --start-fullscreen
  goto done
)
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" --app="%URL%" --start-fullscreen
  goto done
)
start "" "%URL%"
goto done

:portTaken
powershell -noprofile -command "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('Another program is using port 5173. Close it, then open ScaleSync again.','ScaleSync','OK','Error') | Out-Null"
popd
exit /b 1

:noNode
powershell -noprofile -command "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('Node.js was not found. Install Node 20 from nodejs.org, then try again.','ScaleSync','OK','Error') | Out-Null"
popd
exit /b 1

:failed
powershell -noprofile -command "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('ScaleSync could not start the dev server. Check %LOG%','ScaleSync','OK','Error') | Out-Null"
popd
exit /b 1

:done
popd
endlocal
exit /b 0

REM --- helper: is ScaleSync's own server answering? (health endpoint says "scalesync") ---
:isUp
powershell -noprofile -command "try { $r = Invoke-WebRequest -Uri '%URL%/__scalesync/health' -UseBasicParsing -TimeoutSec 1 -ErrorAction Stop; if ($r.Content -match 'scalesync') { exit 0 } else { exit 1 } } catch { exit 1 }"
exit /b %errorlevel%

REM --- helper: is anything at all answering on the port? ---
:portBusy
powershell -noprofile -command "try { Invoke-WebRequest -Uri '%URL%' -UseBasicParsing -TimeoutSec 1 -ErrorAction Stop | Out-Null; exit 0 } catch { if ($_.Exception.Response) { exit 0 } else { exit 1 } }"
exit /b %errorlevel%
