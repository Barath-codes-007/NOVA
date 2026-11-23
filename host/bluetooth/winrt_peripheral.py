"""Windows BLE GATT peripheral through WinRT (pip package `winsdk`, Windows 10+ with a BLE adapter that supports
the peripheral role).

!!! This file has NOT been run on real hardware. It follows the documented WinRT GATT-server API; the bridge logic
that sits on top of it (framing, pairing, dispatch) is covered by tests using FakePeripheral.
"""
import asyncio
import uuid

from host.bluetooth.peripheral import BlePeripheral
from shared.protocol.ble import RX_UUID, SERVICE_UUID, TX_UUID


def available() -> tuple[bool, str]:
    import sys
    if sys.platform != "win32":
        return False, "Bluetooth control needs the Windows host"
    try:
        import winsdk.windows.devices.bluetooth.genericattributeprofile  # noqa: F401
    except ImportError:
        return False, "Install the Windows Bluetooth package:  pip install winsdk"
    return True, "ready"


class WinRtPeripheral(BlePeripheral):
    name = "winrt"

    def __init__(self, require_encryption: bool = False):
        self.require_encryption = require_encryption
        self.provider = None
        self.tx = None
        self._loop = None
        self._known: set[str] = set()
        self._on_write = self._on_state = None

    async def start(self, on_write, on_state):
        from winsdk.windows.devices.bluetooth import BluetoothError
        from winsdk.windows.devices.bluetooth.genericattributeprofile import (
            GattCharacteristicProperties, GattLocalCharacteristicParameters, GattProtectionLevel,
            GattServiceProvider, GattServiceProviderAdvertisingParameters)
        self._loop, self._on_write, self._on_state = asyncio.get_running_loop(), on_write, on_state
        res = await GattServiceProvider.create_async(uuid.UUID(SERVICE_UUID))
        if res.error != BluetoothError.SUCCESS:
            raise RuntimeError(f"Could not create the Bluetooth service ({res.error}). Is Bluetooth on and BLE peripheral mode supported?")
        self.provider = res.service_provider
        level = GattProtectionLevel.ENCRYPTION_REQUIRED if self.require_encryption else GattProtectionLevel.PLAIN

        rx_params = GattLocalCharacteristicParameters()
        rx_params.characteristic_properties = GattCharacteristicProperties.WRITE | GattCharacteristicProperties.WRITE_WITHOUT_RESPONSE
        rx_params.write_protection_level = level
        rx = await self.provider.service.create_characteristic_async(uuid.UUID(RX_UUID), rx_params)
        rx.characteristic.add_write_requested(self._write_requested)

        tx_params = GattLocalCharacteristicParameters()
        tx_params.characteristic_properties = GattCharacteristicProperties.NOTIFY
        tx_params.read_protection_level = level
        tx = await self.provider.service.create_characteristic_async(uuid.UUID(TX_UUID), tx_params)
        self.tx = tx.characteristic
        self.tx.add_subscribed_clients_changed(self._subscribers_changed)

        adv = GattServiceProviderAdvertisingParameters()
        adv.is_connectable = True
        adv.is_discoverable = True
        self.provider.start_advertising(adv)
        self.state = "advertising"

    async def stop(self):
        if self.provider:
            try:
                self.provider.stop_advertising()
            except Exception:  # noqa: BLE001
                pass
        self.provider, self.tx, self.state = None, None, "stopped"

    # ---- WinRT callbacks arrive on WinRT threads: hop onto our asyncio loop --------------------------------
    def _write_requested(self, sender, args):
        deferral = args.get_deferral()
        asyncio.run_coroutine_threadsafe(self._handle_write(args, deferral), self._loop)

    async def _handle_write(self, args, deferral):
        from winsdk.windows.devices.bluetooth.genericattributeprofile import GattWriteOption
        from winsdk.windows.storage.streams import DataReader
        try:
            request = await args.get_request_async()
            buf = request.value
            data = bytearray(buf.length)
            DataReader.from_buffer(buf).read_bytes(data)
            if request.option == GattWriteOption.WRITE_WITH_RESPONSE:
                request.respond()
            await self._on_write(str(args.session.device_id.id), bytes(data))
        finally:
            deferral.complete()

    def _subscribers_changed(self, sender, _args):
        now = {str(c.session.device_id.id) for c in sender.subscribed_clients}
        for cid in now - self._known:
            asyncio.run_coroutine_threadsafe(self._on_state(cid, True), self._loop)
        for cid in self._known - now:
            asyncio.run_coroutine_threadsafe(self._on_state(cid, False), self._loop)
        self._known = now

    async def notify(self, client_id, data):
        from winsdk.windows.storage.streams import DataWriter
        if not self.tx:
            return
        w = DataWriter()
        w.write_bytes(data)
        await self.tx.notify_value_async(w.detach_buffer())
