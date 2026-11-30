@echo off
rem Runs the tests (they build a demo app from a synthetic tower), then serves it.
cd /d "%~dp0"
python -P scripts\check_env.py || (pause & exit /b 1)
python -P tests\run_all.py || (pause & exit /b 1)
start "" http://localhost:8790/
python tests\_run\tower_m\app\tools\serve.py 8790
