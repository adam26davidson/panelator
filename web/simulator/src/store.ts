import { SimulatorError } from "./errors.ts";
import { encodeUtf8 } from "./utf8.ts";

// The caps of docs/widget-abi.md "The key-value store".
export const MAX_KEY = 32;
export const MAX_VALUE = 1024;
export const MAX_ENTRIES = 64;
export const MAX_BYTES = 4096;

export const validKey = (key: Uint8Array): boolean =>
  key.length >= 1 && key.length <= MAX_KEY && key.every((b) => b >= 0x21 && b <= 0x7e);

/** One placement's store. The engine changes it in place; the page that embeds the engine keeps it. */
export class Store {
  readonly #map = new Map<string, Uint8Array>();
  #bytes = 0;

  /** @internal The value of a key, `undefined` when it has no entry. */
  get(key: string): Uint8Array | undefined {
    return this.#map.get(key);
  }

  /** @internal The return of `kv_set` for a valid key and a value of at most the cap: 0, or -4; changes nothing on -4. */
  set(key: string, value: Uint8Array): 0 | -4 {
    const old = this.#map.get(key);
    const entries = this.#map.size + (old ? 0 : 1);
    const bytes = this.#bytes - (old ? key.length + old.length : 0) + key.length + value.length;
    if (entries > MAX_ENTRIES || bytes > MAX_BYTES) return -4;
    this.#map.set(key, value.slice());
    this.#bytes = bytes;
    return 0;
  }

  /** @internal */
  delete(key: string): boolean {
    const old = this.#map.get(key);
    if (!old) return false;
    this.#map.delete(key);
    this.#bytes -= key.length + old.length;
    return true;
  }

  /** A copy of the keys and values. */
  entries(): Map<string, Uint8Array> {
    return new Map([...this.#map].map(([k, v]) => [k, v.slice()]));
  }
}

/** A store holding `entries` (a value is a string, taken as UTF-8, or bytes); an entry that breaks a cap fails with rule `store`. */
export function createStore(entries: Record<string, string | Uint8Array> = {}): Store {
  const store = new Store();
  for (const [key, value] of Object.entries(entries)) {
    const k = encodeUtf8(key);
    const v = typeof value === "string" ? encodeUtf8(value) : value;
    const fail = (why: string): never => {
      throw new SimulatorError(`store: entry ${JSON.stringify(key)} ${why}`, { rule: "store" });
    };
    if (!validKey(k) || k.length !== key.length) fail("has a key of 1 to 32 bytes from 0x21 to 0x7E required");
    if (v.length > MAX_VALUE) fail(`has a value of ${v.length} bytes, over ${MAX_VALUE}`);
    if (store.set(key, v) !== 0) fail(`breaks the cap of ${MAX_ENTRIES} entries or ${MAX_BYTES} bytes`);
  }
  return store;
}
