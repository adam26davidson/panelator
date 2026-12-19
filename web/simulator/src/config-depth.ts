// The bound on a config's nesting (the document's "Config"), and the scan of a scene's text for it. This file is part of
// the core and imports nothing of Node.

/** The most objects and arrays on a path from a config's root object, the root included. */
export const MAX_CONFIG_DEPTH = 64;

export const TOO_DEEP = `config depth is over ${MAX_CONFIG_DEPTH}`;

interface Open {
  array: boolean;
  /** An array's current element. */
  index: number;
  /** An object's current member name. */
  key: string;
}

const decode = (token: string): string => {
  try {
    return JSON.parse(token) as string;
  } catch {
    return token; // Not a string: JSON.parse of the whole text reports it.
  }
};

/**
 * The index of the first placement whose config, as written, is deeper than the bound, or undefined. It reads every
 * member written, also one a repeated name overwrites, which `JSON.parse` would drop. It does not check the syntax.
 */
export function deepPlacement(text: string): number | undefined {
  const open: Open[] = [];
  let last = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const top = open[open.length - 1];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      // Only the names down to a placement's `config` are read.
      if (open.length <= 3) last = text.slice(i, j + 1);
      i = j;
    } else if (c === ":") {
      if (top && !top.array && open.length <= 3) top.key = decode(last);
    } else if (c === ",") {
      if (top?.array) top.index++;
    } else if (c === "{" || c === "[") {
      open.push({ array: c === "[", index: 0, key: "" });
      // The scene, its list and a placement are around the config.
      if (open.length - 3 > MAX_CONFIG_DEPTH) {
        const [scene, list, placement] = open as [Open, Open, Open];
        if (!scene.array && scene.key === "placements" && list.array && !placement.array && placement.key === "config")
          return list.index;
      }
    } else if (c === "}" || c === "]") {
      open.pop();
    }
  }
  return undefined;
}
