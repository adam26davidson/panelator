#!/usr/bin/env python3
"""Every generator of a CMake file is carried by one target, or by one custom target (spec 287 AC-2).

A generator is an add_custom_command(OUTPUT ...) call. With the Makefile generator each target that lists a
generated file as a source runs the generating rule itself, so a parallel build can run it twice at once. The
rule: a generator is carried by at most one target, or by exactly one custom target and other targets that each
depend on it through add_dependencies.

Usage: python3 -B check_generator_targets.py <path to a CMakeLists.txt>
"""
import re
import sys

KEYWORDS = {
    "COMMAND", "DEPENDS", "BYPRODUCTS", "WORKING_DIRECTORY", "COMMENT", "VERBATIM", "MAIN_DEPENDENCY",
    "IMPLICIT_DEPENDS", "DEPFILE", "USES_TERMINAL", "COMMAND_EXPAND_LISTS", "APPEND", "JOB_POOL", "OUTPUT",
    "SOURCES", "ALL", "CODEGEN", "DEPENDS_EXPLICIT_ONLY",
}
SOURCE_SKIP = {"STATIC", "SHARED", "MODULE", "OBJECT", "INTERFACE", "EXCLUDE_FROM_ALL", "WIN32", "MACOSX_BUNDLE",
               "IMPORTED", "ALIAS", "PUBLIC", "PRIVATE"}
CALL = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)\s*\(")


def strip_comments(text):
    """Drop from an unquoted # to the end of the line."""
    out = []
    for line in text.splitlines():
        quoted = False
        for i, ch in enumerate(line):
            if ch == '"':
                quoted = not quoted
            elif ch == "#" and not quoted:
                line = line[:i]
                break
        out.append(line)
    return "\n".join(out)


def split_args(body):
    args, cur, quoted = [], "", False
    for ch in body:
        if ch == '"':
            quoted = not quoted
        elif ch.isspace() and not quoted:
            if cur:
                args.append(cur)
            cur = ""
        else:
            cur += ch
    if cur:
        args.append(cur)
    return args


def parse_calls(text):
    """Return (name lowercased, [args]) for every command call; parentheses nest and may span lines."""
    text = strip_comments(text)
    calls, pos = [], 0
    while True:
        m = CALL.search(text, pos)
        if not m:
            return calls
        depth, i, quoted = 1, m.end(), False
        while i < len(text) and depth:
            ch = text[i]
            if ch == '"':
                quoted = not quoted
            elif not quoted and ch == "(":
                depth += 1
            elif not quoted and ch == ")":
                depth -= 1
            i += 1
        calls.append((m.group(1).lower(), split_args(text[m.end():i - 1])))
        pos = i


def substitute(name, variables):
    """Expand defined references; leave unknown or cyclic references as text.

    Track the active variable path, not an expansion limit: acyclic chains
    resolve completely, while even cycles that grow their value terminate.
    An explicit stack also avoids Python's recursion limit for long chains.
    """
    reference = re.compile(r"\$\{([^{}]+)\}")
    pending = [(name, frozenset())]
    result = []
    while pending:
        text, active = pending.pop()
        match = reference.search(text)
        if not match:
            result.append(text)
            continue
        result.append(text[:match.start()])
        pending.append((text[match.end():], active))
        variable = match.group(1)
        if variable in variables and variable not in active:
            pending.append((variables[variable], active | {variable}))
        else:
            result.append(match.group(0))
    return "".join(result)


def after(args, keyword):
    """The arguments after keyword up to the next keyword."""
    if keyword not in args:
        return []
    out = []
    for a in args[args.index(keyword) + 1:]:
        if a in KEYWORDS:
            break
        out.append(a)
    return out


def analyse(text):
    """Return (generators, breaks): generators is a list of dicts with files, carriers and custom; breaks holds one line each."""
    calls = parse_calls(text)
    variables = {}
    for name, args in calls:
        if name == "set" and len(args) == 2:
            variables[args[0]] = args[1]
    sub = lambda s: substitute(s, variables)  # noqa: E731
    generators = []
    for name, args in calls:
        if name == "add_custom_command" and "OUTPUT" in args:
            generators.append({"files": [sub(f) for f in after(args, "OUTPUT")], "carriers": set(), "custom": set()})
    deps = {}
    for name, args in calls:
        if name == "add_dependencies" and args:
            deps.setdefault(args[0], set()).update(args[1:])
    for name, args in calls:
        if name in ("add_library", "add_executable") and args:
            target, named, custom = args[0], args[1:], False
        elif name == "target_sources" and args:
            target, named, custom = args[0], args[1:], False
        elif name == "add_custom_target" and args:
            target, named, custom = args[0], after(args, "DEPENDS"), True
        else:
            continue
        named = {sub(a) for a in named if a not in SOURCE_SKIP}
        for g in generators:
            if named & set(g["files"]):
                g["carriers"].add(target)
                if custom:
                    g["custom"].add(target)
    breaks = []
    for g in generators:
        carriers, custom = g["carriers"], g["custom"]
        ok = len(carriers) <= 1 or (len(custom) == 1 and all(
            c in custom or next(iter(custom)) in deps.get(c, ()) for c in carriers))
        if not ok:
            why = "no single custom target owns it" if len(custom) != 1 else "some carriers do not depend on " + next(iter(custom))
            breaks.append("generator of %s is carried by %s (%s)" % (
                ", ".join(g["files"]), ", ".join(sorted(carriers)), why))
    return generators, breaks


def main(argv):
    if len(argv) != 2:
        print("usage: check_generator_targets.py <CMakeLists.txt>", file=sys.stderr)
        return 2
    with open(argv[1], encoding="utf-8") as f:
        generators, breaks = analyse(f.read())
    for line in breaks:
        print(line)
    if breaks:
        return 1
    print("check_generator_targets: %d generators checked" % len(generators))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
