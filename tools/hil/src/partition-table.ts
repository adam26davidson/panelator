// ESP-IDF's binary partition table: 32-byte entries of magic AA 50, type, subtype, offset, size, label and flags, then
// an MD5 entry (EB EB) and erased flash (spec 182 AC-17). Pure.
export interface Partition {
  type: number;
  subtype: number;
  offset: number;
  size: number;
  label: string;
}

const ENTRY = 32;

export function parsePartitionTable(bytes: Uint8Array): Partition[] {
  const table = Buffer.from(bytes);
  const partitions: Partition[] = [];
  for (let at = 0; at + ENTRY <= table.length; at += ENTRY) {
    const magic = table.readUInt16LE(at);
    if (magic === 0xebeb || magic === 0xffff) return partitions;
    if (magic !== 0x50aa) throw new Error(`the partition table has no entry at byte ${at}`);
    const label = table.subarray(at + 12, at + 28);
    const end = label.indexOf(0);
    partitions.push({
      type: table[at + 2]!,
      subtype: table[at + 3]!,
      offset: table.readUInt32LE(at + 4),
      size: table.readUInt32LE(at + 8),
      label: label.subarray(0, end < 0 ? label.length : end).toString("utf8"),
    });
  }
  return partitions;
}

/** The default `nvs` partition: data (1), nvs (2). */
export function nvsPartition(bytes: Uint8Array): Partition {
  const nvs = parsePartitionTable(bytes).find((p) => p.type === 1 && p.subtype === 2 && p.label === "nvs");
  if (!nvs) throw new Error("the partition table has no nvs partition");
  return nvs;
}

/** The `storage` partition (data, littlefs: subtype 0x83) of spec 224 AC-1, or null for a table that has none. */
export function storagePartition(bytes: Uint8Array): Partition | null {
  return parsePartitionTable(bytes).find((p) => p.type === 1 && p.subtype === 0x83 && p.label === "storage") ?? null;
}
