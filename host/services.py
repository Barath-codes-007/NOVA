"""Starts/stops the optional transports (Bluetooth, Internet) to match the owner's settings."""
import asyncio
import sys

from host.bluetooth.bridge import BleBridge


class Services:
    def __init__(self, state, peripheral_factory=None):
        self.state = state
        self.peripheral_factory = peripheral_factory
        self.ble: BleBridge | None = None
        self.ble_note = ""
        self.relay = None
        self._relay_task = None
        self._lock = None

    def ble_supported(self) -> tuple[bool, str]:
        if self.peripheral_factory:
            return True, "custom peripheral"
        if sys.platform != "win32":
            return False, "Bluetooth control needs the Windows host"
        from host.bluetooth.winrt_peripheral import available
        return available()

    async def apply(self):
        """Make reality match settings. Safe to call repeatedly."""
        self._lock = self._lock or asyncio.Lock()
        async with self._lock:
            await self._apply_ble()
            await self._apply_internet()

    async def _apply_ble(self):
        s = self.state.settings
        if s.bluetooth_enabled and self.ble is None:
            ok, why = self.ble_supported()
            if not ok:
                self.ble_note = why
                return
            try:
                if self.peripheral_factory:
                    per = self.peripheral_factory()
                else:
                    from host.bluetooth.winrt_peripheral import WinRtPeripheral
                    per = WinRtPeripheral(require_encryption=s.ble_require_os_pairing)
                bridge = BleBridge(self.state, per)
                await bridge.start()
                self.ble, self.ble_note = bridge, "advertising"
            except Exception as e:  # noqa: BLE001
                self.ble_note = f"could not start: {e}"
        elif not s.bluetooth_enabled and self.ble is not None:
            await self.ble.stop()
            self.ble, self.ble_note = None, "off"

    async def _apply_internet(self):
        s = self.state.settings
        want = s.internet_enabled and s.internet_url
        if want and self.relay is not None and self.relay.url != s.internet_url:
            await self._stop_relay()
        if want and self.relay is None:
            from host.relay.host_bridge import HostRelayBridge
            self.relay = HostRelayBridge(self.state, s.internet_url)
            self._relay_task = asyncio.create_task(self.relay.run())
        elif not want and self.relay is not None:
            await self._stop_relay()

    async def _stop_relay(self):
        if self._relay_task:
            self._relay_task.cancel()
            try:
                await self._relay_task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
        self.relay = self._relay_task = None

    async def stop(self):
        if self.ble:
            await self.ble.stop()
            self.ble = None
        await self._stop_relay()

    def ble_offer(self):
        if self.ble is None:
            return None
        return {"ticket": self.ble.issue_ticket(), "name": self.state.settings.host_name}

    def status(self) -> dict:
        ok, why = self.ble_supported()
        r = self.relay
        return {
            "bluetooth": {"supported": ok, "enabled": self.state.settings.bluetooth_enabled, "running": self.ble is not None,
                          "note": self.ble_note or why, "connected": self.ble.status()["connected"] if self.ble else []},
            "internet": {"enabled": self.state.settings.internet_enabled, "url": self.state.settings.internet_url,
                         "running": r is not None, "code": r.code if r else None, "status": r.status if r else "off"},
        }
