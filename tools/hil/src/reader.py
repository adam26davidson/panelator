# Reads the board's console from a serial port and prints one line per line read (spec 106 AC-15, AC-17).
# Runs inside the pinned ESP-IDF image, where pyserial is installed.
#   reader.py <port> reset|passive <max_seconds>
# passive: DTR and RTS are set false before the port opens and never touched: on the CH34x bridge of the test
# board, asserting them resets the board. reset: after opening, RTS (the board's EN) is pulsed so that the
# first boot is read from its start. After the pulse both lines stay released for 0.2 s, then the driver's modem
# bits are printed as the pulse line (spec 528 AC-4); only then do commands from stdin apply.
import fcntl
import struct
import sys
import termios
import threading
import time

import serial

port, mode, max_seconds = sys.argv[1], sys.argv[2], float(sys.argv[3])

ser = serial.Serial()
ser.port = port
ser.baudrate = 115200
ser.timeout = 0.2
ser.dtr = False
ser.rts = False
ser.open()
# The harness's attach line (spec 494 AC-1): the port is open and the board has not been reset yet.
print("--- hil: reader attached ---", flush=True)

if mode == "reset":
    ser.dtr = False
    ser.rts = True
    time.sleep(0.1)
    ser.rts = False
    # Both lines stay released while EN rises, so a command already waiting on stdin cannot pull GPIO 0 low then.
    time.sleep(0.2)
    try:
        bits = struct.unpack("I", fcntl.ioctl(ser.fileno(), termios.TIOCMGET, struct.pack("I", 0)))[0]
        dtr = "1" if bits & termios.TIOCM_DTR else "0"
        rts = "1" if bits & termios.TIOCM_RTS else "0"
    except Exception:
        dtr = rts = "?"
    print("--- hil: reset pulsed; the driver reports dtr=" + dtr + " rts=" + rts + " ---", flush=True)


def control():
    # spec 235 AC-19: "lines dtr=<0|1> rts=<0|1>" on stdin sets the two control lines, for the BOOT hold.
    for raw in sys.stdin:
        if raw.startswith("write "):
            # spec 246 AC-4 a: "write <text>" sends the text and a newline to the board.
            ser.write(raw[len("write "):].rstrip("\n").encode("utf-8") + b"\n")
            ser.flush()
            continue
        parts = raw.split()
        if parts[:1] != ["lines"]:
            continue
        values = dict(p.split("=", 1) for p in parts[1:] if "=" in p)
        ser.dtr = values.get("dtr") == "1"
        ser.rts = values.get("rts") == "1"


threading.Thread(target=control, daemon=True).start()

deadline = time.monotonic() + max_seconds
buf = b""
while time.monotonic() < deadline:
    chunk = ser.read(256)
    if not chunk:
        continue
    buf += chunk
    while b"\n" in buf:
        line, buf = buf.split(b"\n", 1)
        sys.stdout.write(line.decode("utf-8", "replace").rstrip("\r") + "\n")
        sys.stdout.flush()
