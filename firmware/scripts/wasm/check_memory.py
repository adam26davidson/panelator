#!/usr/bin/env python3
"""Checks the memory limits a module's .wasm declares (spec 130 AC-6, spec 128 AC-2).

check_memory.py <module.wasm>...

A module must declare one memory with a maximum of at most 4 pages (docs/widget-abi.md, "Module form and limits").
The limits are read from the memory section's bytes, not through a WebAssembly loader, which may default or rewrite
them. Exits 1, naming the file, the token `memory` and the declared limits, on the first module that breaks the rule.
Python's standard library only.
"""
import sys

MAX_PAGES = 4


class Malformed(Exception):
    pass


def read_u32(data, at):
    """An unsigned LEB128 of at most 32 bits: (value, next offset)."""
    value = 0
    for i in range(5):
        if at >= len(data):
            raise Malformed("ends inside a number")
        byte = data[at]
        at += 1
        value |= (byte & 0x7F) << (7 * i)
        if byte & 0x80 == 0:
            if value > 0xFFFFFFFF:
                raise Malformed("a number over 32 bits")
            return value, at
    raise Malformed("a number over 5 bytes")


def declared_limits(data):
    """(initial, maximum or None) of the module's own first memory, or None when it defines no memory."""
    if data[:8] != b"\0asm\x01\0\0\0":
        raise Malformed("not a WebAssembly 1 binary")
    at = 8
    while at < len(data):
        section = data[at]
        size, at = read_u32(data, at + 1)
        if size > len(data) - at:
            raise Malformed("a section runs past the end")
        if section == 5:
            end = at + size
            count, at = read_u32(data[:end], at)
            if count == 0:
                return None
            flags, at = read_u32(data[:end], at)
            if flags not in (0, 1):
                raise Malformed(f"memory flags {flags:#x} (shared or 64-bit memories are excluded)")
            initial, at = read_u32(data[:end], at)
            if flags == 0:
                return initial, None
            maximum, at = read_u32(data[:end], at)
            return initial, maximum
        at += size
    return None


def refusal(data):
    """Why the module breaks the rule, or None."""
    try:
        limits = declared_limits(data)
    except Malformed as error:
        return f"cannot read the memory section: {error}"
    if limits is None:
        return "declares no memory"
    initial, maximum = limits
    if maximum is None:
        return f"declares initial {initial}, no maximum (a maximum of at most {MAX_PAGES} pages is required)"
    if maximum > MAX_PAGES or initial > MAX_PAGES:
        return f"declares initial {initial}, maximum {maximum} (at most {MAX_PAGES} pages are allowed)"
    return None


def main(argv):
    if len(argv) < 2:
        print("usage: check_memory.py <module.wasm>...", file=sys.stderr)
        return 2
    for path in argv[1:]:
        with open(path, "rb") as file:
            why = refusal(file.read())
        if why is not None:
            print(f"check_memory: {path}: memory: {why}", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
