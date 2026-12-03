# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_submodules

hiddenimports = ['uvicorn.logging', 'uvicorn.loops.auto', 'uvicorn.protocols.http.auto', 'uvicorn.protocols.websockets.auto', 'uvicorn.lifespan.on', 'asgiref', 'bcrypt', 'fpdf', 'openpyxl']
hiddenimports += collect_submodules('ems_project')
hiddenimports += collect_submodules('accounts')
hiddenimports += collect_submodules('facilities')
hiddenimports += collect_submodules('telemetry')
hiddenimports += collect_submodules('analytics')
hiddenimports += collect_submodules('reports')
hiddenimports += collect_submodules('dashboard')
hiddenimports += collect_submodules('django.contrib.admin')
hiddenimports += collect_submodules('django.contrib.auth')
hiddenimports += collect_submodules('django.contrib.contenttypes')
hiddenimports += collect_submodules('django.contrib.sessions')
hiddenimports += collect_submodules('django.contrib.messages')
hiddenimports += collect_submodules('django.contrib.staticfiles')


a = Analysis(
    ['..\\backend\\run_frozen.py'],
    pathex=['C:\\Users\\vakav\\virtualpy\\fuso_multiple_energymeters\\EMS_Fuso\\backend'],
    binaries=[],
    datas=[('C:\\Users\\vakav\\virtualpy\\fuso_multiple_energymeters\\EMS_Fuso\\frontend', 'frontend')],
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['tkinter', 'matplotlib', 'pytest', 'IPython', 'pygame', 'gevent', 'lxml'],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='EMS_Fuso',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    version='C:\\Users\\vakav\\virtualpy\\fuso_multiple_energymeters\\EMS_Fuso\\packaging\\version_info.txt',
    icon=['C:\\Users\\vakav\\virtualpy\\fuso_multiple_energymeters\\EMS_Fuso\\packaging\\app_icon.ico'],
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='EMS_Fuso',
)
