"""Launcher used by run scripts and by PyInstaller."""
import sys
from host.main import main

if __name__ == "__main__":
    sys.exit(main())
