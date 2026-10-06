@echo off
setlocal DisableDelayedExpansion
set "signTool=%TRACEAGENT_DESKTOP_WINDOWS_SIGNTOOL%"
set "certificateFile=%TRACEAGENT_DESKTOP_WINDOWS_CER_FILE%"
set "tokenPin=%TRACEAGENT_DESKTOP_WINDOWS_TOKEN_PIN%"
set "keyContainer=%TRACEAGENT_DESKTOP_WINDOWS_KEY_CONTAINER%"
set "targetFile=%TRACEAGENT_DESKTOP_WINDOWS_SIGN_TARGET%"
set "appendSignature="
if "%TRACEAGENT_DESKTOP_WINDOWS_SIGN_APPEND%"=="1" set "appendSignature=/as"
set "TRACEAGENT_DESKTOP_WINDOWS_SIGNTOOL="
set "TRACEAGENT_DESKTOP_WINDOWS_CER_FILE="
set "TRACEAGENT_DESKTOP_WINDOWS_TOKEN_PIN="
set "TRACEAGENT_DESKTOP_WINDOWS_KEY_CONTAINER="
set "TRACEAGENT_DESKTOP_WINDOWS_SIGN_TARGET="
set "TRACEAGENT_DESKTOP_WINDOWS_SIGN_APPEND="
set "signTool=" & set "certificateFile=" & set "tokenPin=" & set "keyContainer=" & set "targetFile=" & set "appendSignature=" & "%signTool%" sign /v /fd sha256 /f "%certificateFile%" /kc "[{{%tokenPin%}}]=%keyContainer%" /csp "eToken Base Cryptographic Provider" %appendSignature% /tr http://timestamp.digicert.com /td sha256 "%targetFile%"
exit /b %errorlevel%
