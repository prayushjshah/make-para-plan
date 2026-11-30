@echo off
rem Copies this skill to %USERPROFILE%\.claude\skills\make-para-plan so Claude Code finds /make-para-plan.
cd /d "%~dp0"
robocopy . "%USERPROFILE%\.claude\skills\make-para-plan" /E /XD .git .github tests\_run __pycache__ node_modules /XF *.pyc *.tmp START.bat install.bat package.json /NFL /NDL /NJH /NJS
if %ERRORLEVEL% GEQ 8 (echo Copy failed & pause & exit /b 1)
echo Installed to %USERPROFILE%\.claude\skills\make-para-plan - restart Claude Code, then type /make-para-plan
pause
