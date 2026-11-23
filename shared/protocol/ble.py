"""Bluetooth LE constants shared by the host (peripheral) and documentation. 0x6e6f7661 is "nova" in ASCII."""
SERVICE_UUID = "6e6f7661-0000-4000-8000-00805f9b34fb"
RX_UUID = "6e6f7661-0001-4000-8000-00805f9b34fb"   # phone -> host (write / write-without-response)
TX_UUID = "6e6f7661-0002-4000-8000-00805f9b34fb"   # host -> phone (notify)
