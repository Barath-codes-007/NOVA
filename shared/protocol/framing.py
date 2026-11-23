"""Chunk framing for Bluetooth LE. One GATT packet carries ~20-500 bytes, so JSON is split into frames.

Packet = 1 header byte + payload.  Header: 0 = whole message, 1 = first chunk, 2 = middle chunk, 3 = last chunk.
BLE delivers packets in order, so no sequence numbers are needed. Mirrored in mobile/connection/framing.js
(both are tested against the same vectors).
"""
SINGLE, FIRST, MIDDLE, LAST = 0, 1, 2, 3
DEFAULT_CHUNK = 100          # payload bytes per packet; fits even a conservative 104-byte ATT payload
MAX_MESSAGE = 8192


class FramingError(Exception):
    pass


def encode(data: bytes, chunk: int = DEFAULT_CHUNK) -> list[bytes]:
    if len(data) > MAX_MESSAGE:
        raise FramingError("message too large")
    if len(data) <= chunk:
        return [bytes([SINGLE]) + data]
    parts = [data[i:i + chunk] for i in range(0, len(data), chunk)]
    out = []
    for i, p in enumerate(parts):
        flag = FIRST if i == 0 else LAST if i == len(parts) - 1 else MIDDLE
        out.append(bytes([flag]) + p)
    return out


class Reassembler:
    def __init__(self):
        self.buf = None

    def feed(self, packet: bytes):
        """Returns a complete message (bytes) or None. Raises FramingError (and resets) on garbage."""
        if not packet:
            return None
        flag, body = packet[0], packet[1:]
        if flag == SINGLE:
            self.buf = None
            return body
        if flag == FIRST:
            self.buf = bytearray(body)
            return None
        if flag in (MIDDLE, LAST):
            if self.buf is None:
                raise FramingError("unexpected continuation")
            self.buf += body
            if len(self.buf) > MAX_MESSAGE:
                self.buf = None
                raise FramingError("message too large")
            if flag == LAST:
                out, self.buf = bytes(self.buf), None
                return out
            return None
        self.buf = None
        raise FramingError("bad frame header")
