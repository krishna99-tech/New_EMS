# -*- mode: python ; coding: utf-8 -*-


a = Analysis(
    ['..\\backend\\main.py'],
    pathex=['C:\\Users\\vakav\\virtualpy\\fuso_multiple_energymeters\\EMS_Fuso\\backend'],
    binaries=[],
    datas=[('C:\\Users\\vakav\\virtualpy\\fuso_multiple_energymeters\\EMS_Fuso\\frontend', 'frontend')],
    hiddenimports=['core.config', 'core.database', 'core.helpers', 'core.udp_server', 'api.auth', 'api.admin', 'api.telemetry', 'api.analytics', 'api.export', 'api.reports', 'api.metrics', 'api.ws', 'services.analytics_service', 'services.device_service', 'services.facility_service', 'services.group_service', 'services.meter_service', 'uvicorn.logging', 'uvicorn.loops.auto', 'uvicorn.protocols.http.auto', 'uvicorn.protocols.websockets.auto', 'uvicorn.lifespan.on', 'bcrypt', 'fpdf', 'openpyxl', 'jinja2', 'itsdangerous', 'multipart', 'starlette.middleware.sessions'],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['tkinter', 'matplotlib', 'pytest', 'IPython', 'pygame', 'PIL', 'gevent', 'lxml'],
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
