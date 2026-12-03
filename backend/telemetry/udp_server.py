"""Background UDP listener and worker thread for incoming energy meter telemetry."""

import asyncio
import json
import queue
import socket
import threading
from django.conf import settings

from .services import process_reading
from .ws import manager

udp_queue = queue.Queue()
_started = False
_start_lock = threading.Lock()


def udp_worker(loop=None):
    print("UDP Background Worker started.")
    while True:
        try:
            item = udp_queue.get()
            if item is None:
                break
            payload, ip_addr = item
            is_offline = bool(payload.get("is_offline", False) or payload.get("offline", False))
            tag = "[SD Backlog Sync]" if is_offline else "[Live Telemetry]"
            device_id = payload.get("device", "Unknown")
            ts = payload.get("timestamp", "No-Time")
            meters_cnt = len(payload.get("meters", []))
            print(f"[UDP Server] {tag} Device: {device_id} | TS: {ts} | Meters: {meters_cnt} | From: {ip_addr}")

            process_reading(payload, ip_addr)

            if loop and loop.is_running():
                asyncio.run_coroutine_threadsafe(
                    manager.broadcast('{"event": "heartbeat_updated"}'),
                    loop,
                )
            udp_queue.task_done()
        except Exception as e:
            print("Error in UDP Worker:", e)


def udp_server(loop=None):
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        sock.bind((settings.UDP_IP, settings.UDP_PORT))
    except OSError as e:
        print(f"UDP bind failed on {settings.UDP_IP}:{settings.UDP_PORT}: {e}")
        return

    print(f"UDP Server Listening on {settings.UDP_PORT}")
    worker = threading.Thread(target=udp_worker, args=(loop,), daemon=True, name="udp_worker")
    worker.start()

    while True:
        try:
            data, addr = sock.recvfrom(8192)
            ip_addr = addr[0]
            payload = json.loads(data.decode())
            if payload.get("type") == "discover":
                sock.sendto(b'{"type":"ems_server"}', addr)
                continue
            udp_queue.put((payload, ip_addr))
        except Exception as e:
            print("Error receiving UDP packet:", e)


def start_udp_listener(loop=None):
    global _started
    with _start_lock:
        if _started:
            return
        _started = True
        t = threading.Thread(target=udp_server, args=(loop,), daemon=True, name="udp_server")
        t.start()
