"""Online relay: pairs a RECEIVING page with a TRANSMITTING phone through a short-lived room code."""
import secrets
import time
from dataclasses import dataclass, field

ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # no 0/O/1/I: easy to read and type
CODE_LEN = 8                                      # 32^8 ~ 1e12 combinations
UNCLAIMED_TTL = 600        # a code nobody used dies after 10 min
ORPHAN_TTL = 120           # receiver vanished: keep the room briefly so a page reload can reclaim it
IDLE_TTL = 1800
MAX_ROOMS = 300


def new_code() -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(CODE_LEN))


def normalize(code) -> str:
    return "".join(ch for ch in str(code).upper() if ch.isalnum())[:CODE_LEN]


def display(code: str) -> str:
    return code[:4] + "-" + code[4:]


@dataclass(eq=False)
class Room:
    code: str
    secret: str
    name: str
    created: float = field(default_factory=time.time)
    last: float = field(default_factory=time.time)
    receiver: object = None
    tx: object = None
    tx_name: str = ""
    resume: str = ""
    state: str = "waiting"      # waiting -> pending (phone asked) -> active (receiver approved)


class RelayHub:
    def __init__(self):
        self.rooms: dict[str, Room] = {}

    def create(self, name: str) -> Room:
        self.purge()
        if len(self.rooms) >= MAX_ROOMS:
            raise RuntimeError("The service is busy. Try again in a minute.")
        code = new_code()
        while code in self.rooms:
            code = new_code()
        room = Room(code=code, secret=secrets.token_urlsafe(24), name=name)
        self.rooms[code] = room
        return room

    def get(self, code) -> Room | None:
        self.purge()
        return self.rooms.get(normalize(code))

    def remove(self, room: Room) -> None:
        self.rooms.pop(room.code, None)

    def purge(self, now: float | None = None) -> None:
        now = now or time.time()
        for r in list(self.rooms.values()):
            if (r.state == "waiting" and r.tx is None and now - r.created > UNCLAIMED_TTL) \
               or (r.receiver is None and now - r.last > ORPHAN_TTL) or now - r.last > IDLE_TTL:
                self.rooms.pop(r.code, None)

    def expires_in(self, room: Room) -> int:
        return max(0, int(room.created + UNCLAIMED_TTL - time.time())) if room.state == "waiting" else 0
