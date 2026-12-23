#!/usr/bin/env python3
"""Fail the linked build unless its new font bitmaps are read in place from flash."""
import os
import pathlib
import re
import subprocess
import sys


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check():
    mode = os.environ.get("PANELATOR_WASM_MODE", "interp")
    require(mode in ("interp", "aot"), "PANELATOR_WASM_MODE: expected interp or aot")
    config = pathlib.Path("build/sdkconfig.aot" if mode == "aot" else "sdkconfig")
    settings = config.read_text()
    for key, wanted in (("SPIRAM_RODATA", "n"), ("SPIRAM_FETCH_INSTRUCTIONS", "y")):
        values = re.findall(rf"^CONFIG_{key}=([yn])$", settings, re.M)
        values += ["n"] * len(re.findall(rf"^# CONFIG_{key} is not set$", settings, re.M))
        require(values == [wanted], f"{config}: CONFIG_{key} must be {wanted} (effective configuration)")
    cache = pathlib.Path("build/CMakeCache.txt")
    tools = re.findall(r"^CMAKE_OBJDUMP:(?:FILEPATH|STRING)=(.+)$", cache.read_text(), re.M)
    require(len(tools) == 1 and tools[0].strip(), f"{cache}: missing or malformed CMAKE_OBJDUMP")
    elf = pathlib.Path("build/panelator.elf")
    require(elf.is_file(), f"{elf}: missing ELF")
    try:
        result = subprocess.run([tools[0], "-h", "-t", str(elf)], check=True, capture_output=True, text=True)
    except (OSError, subprocess.CalledProcessError) as error:
        raise ValueError(f"{cache}: CMAKE_OBJDUMP {tools[0]} -h -t {elf}: {error}") from error
    section = re.findall(r"^\s*\d+\s+\.flash\.rodata\s+([0-9a-fA-F]+)\s+([0-9a-fA-F]+)\s+[0-9a-fA-F]+\s+[0-9a-fA-F]+\s+2\*\*\d+\s*\n([^\n]+)", result.stdout, re.M)
    require(len(section) == 1, f"{elf}: missing or malformed .flash.rodata section")
    size_hex, start_hex, flag_text = section[0]
    size, start = int(size_hex, 16), int(start_hex, 16)
    flags = {flag.strip() for flag in flag_text.split(",")}
    require(size > 0 and {"ALLOC", "LOAD", "READONLY", "DATA"} <= flags,
            f"{elf}: .flash.rodata must be nonempty ALLOC, LOAD, READONLY, DATA")
    for symbol in ("k_bitmap_3", "k_bitmap_4"):
        # objdump's fixed-width flag columns contain whitespace: only the address, object type,
        # section, size and exact symbol name matter. A missing or duplicate match fails closed.
        rows = re.findall(rf"^([0-9a-fA-F]+)\s+[^\n]*?\bO\s+(\S+)\s+([0-9a-fA-F]+)\s+{symbol}$", result.stdout, re.M)
        require(len(rows) == 1, f"{elf}: missing or malformed symbol {symbol}")
        address_hex, name, length_hex = rows[0]
        address, length = int(address_hex, 16), int(length_hex, 16)
        require(name == ".flash.rodata" and length > 0 and start <= address and address + length <= start + size,
                f"{elf}: {symbol} must be nonempty and wholly within .flash.rodata")
    print(f"check_font_storage: {config}: constants in flash; {elf}: k_bitmap_3 and k_bitmap_4 in .flash.rodata")


def main():
    try:
        check()
    except (OSError, ValueError) as error:
        sys.exit(f"check_font_storage: {error}")


if __name__ == "__main__":
    main()
