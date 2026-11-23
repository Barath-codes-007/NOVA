"""Transport descriptions shown to the phone. Control logic never depends on which one carries the messages."""


def transports(state=None) -> list[dict]:
    svc = state.services if state else None
    ble_ok, ble_why = svc.ble_supported() if svc else (False, "Bluetooth control needs the Windows host")
    online = bool(state and state.demo)
    return [
        {"id": "lan", "name": "Wi-Fi (same network)", "supported": not online, "note": "Direct WebSocket to the laptop"},
        {"id": "bluetooth", "name": "Bluetooth", "supported": ble_ok,
         "enabled": bool(state and state.settings.bluetooth_enabled),
         "note": ble_why if not ble_ok else "BLE link to NOVA Host (Chrome/Edge, secure page)"},
        {"id": "internet", "name": "Internet", "supported": True, "note": "Through your NOVA website (needs approval on the receiver)"},
    ]
