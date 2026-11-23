"""BLE peripheral abstraction: the bridge talks to this, never to Windows APIs directly."""
from abc import ABC, abstractmethod


class BlePeripheral(ABC):
    name = "abstract"
    state = "stopped"          # stopped | advertising

    @abstractmethod
    async def start(self, on_write, on_state) -> None:
        """on_write: async (client_id, bytes); on_state: async (client_id, connected: bool)."""

    @abstractmethod
    async def stop(self) -> None: ...

    @abstractmethod
    async def notify(self, client_id: str, data: bytes) -> None:
        """Send one notification packet to a connected phone."""


class FakePeripheral(BlePeripheral):
    """In-memory peripheral for tests and for running the bridge on machines without Bluetooth."""
    name = "fake"

    def __init__(self):
        self.sent: dict[str, list[bytes]] = {}
        self._on_write = self._on_state = None

    async def start(self, on_write, on_state):
        self._on_write, self._on_state, self.state = on_write, on_state, "advertising"

    async def stop(self):
        self.state = "stopped"

    async def notify(self, client_id, data):
        self.sent.setdefault(client_id, []).append(data)

    # --- helpers simulating a phone ---
    async def central_connect(self, client_id):
        await self._on_state(client_id, True)

    async def central_write(self, client_id, packet: bytes):
        await self._on_write(client_id, packet)

    async def central_disconnect(self, client_id):
        await self._on_state(client_id, False)
