import os
import sys
from pathlib import Path


def resource_dir() -> Path:
    """Folder containing 'mobile/' (works from source and inside a PyInstaller build)."""
    return Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))


def default_data_dir() -> Path:
    if os.environ.get("NOVA_DATA_DIR"):
        return Path(os.environ["NOVA_DATA_DIR"])
    base = os.environ.get("APPDATA") or str(Path.home() / ".config")
    return Path(base) / "NOVA"
