@echo off
chcp 65001 >nul
title Рождественская Своя Игра
cd /d "%~dp0"

echo ========================================================
echo   Рождественская Своя Игра
echo ========================================================
echo.

if not exist "%~dp0server.exe" (
    echo Первый запуск на этом компьютере — сборка локального сервера...
    set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
    if not exist "%CSC%" (
        echo ОШИБКА: Не найден .NET Framework 4 для запуска сервера.
        pause
        exit /b 1
    )
    "%CSC%" /nologo /optimize+ /out:"%~dp0server.exe" /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Web.Extensions.dll /r:System.Xml.Linq.dll "%~dp0server.cs"
    if errorlevel 1 (
        echo ОШИБКА при сборке сервера!
        pause
        exit /b 1
    )
    echo Сервер успешно собран!
    echo.
)

echo Если Windows спросит разрешение брандмауэра, нажмите
echo "Разрешить доступ" — это нужно для управления с телефона!
echo.

start "" /min cmd /c "timeout /t 1 /nobreak >nul && start http://localhost:8080/"
"%~dp0server.exe" 8080
pause
