import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type Commands, type Dynamo, DynamoTable } from "../api/table.ts";

type Item = Record<string, { S?: string; N?: string; B?: Uint8Array }>;
const keyOf = (k: Item) => `${k.pk.S}|${k.sk.S}`;

class Cmd {
  input: Record<string, unknown>;
  constructor(input: Record<string, unknown>) {
    this.input = input;
  }
}
class Put extends Cmd {}
class Get extends Cmd {}
class Other extends Cmd {}
const commands: Commands = { Put, Get, Delete: Other, Query: Other, Update: Other };

function fake() {
  const items = new Map<string, Item>();
  const puts: Item[] = [];
  const db: Dynamo = {
    async send(command: unknown) {
      if (command instanceof Put) {
        const item = command.input.Item as Item;
        puts.push(item);
        items.set(keyOf(item), item);
        return {};
      }
      if (command instanceof Get) {
        const it = items.get(keyOf(command.input.Key as Item));
        return it ? { Item: it } : {};
      }
      throw new Error("unexpected command");
    },
  };
  return { items, puts, table: new DynamoTable(db, "t", commands) };
}

describe("DynamoTable state item", () => {
  it("stores gz and no body, and reads it back", async () => {
    const { table, puts } = fake();
    const snap = { a: 1, text: "héllo", list: [1, 2, 3] };
    await table.putState(snap, 42);
    expect(puts).toHaveLength(1);
    const item = puts[0];
    expect(item.pk).toEqual({ S: "state" });
    expect(item.sk).toEqual({ S: "0" });
    expect(item.body).toBeUndefined();
    expect(item.at).toEqual({ N: "42" });
    expect(JSON.parse(gunzipSync(item.gz.B as Uint8Array).toString("utf8"))).toEqual(snap);
    expect(await table.getState()).toEqual({ snapshot: snap, at: 42 });
  });

  it("reads an item of the earlier form, and null when there is none", async () => {
    const { table, items } = fake();
    expect(await table.getState()).toBeNull();
    items.set("state|0", {
      pk: { S: "state" },
      sk: { S: "0" },
      body: { S: JSON.stringify({ old: true }) },
      at: { N: "7" },
    });
    expect(await table.getState()).toEqual({ snapshot: { old: true }, at: 7 });
  });

  it("compresses repeated records well", async () => {
    const { table, puts } = fake();
    const rec = (i: number) => ({ id: i % 5, kind: "action", status: "ok", detail: "the same words again" });
    const snap = { records: Array.from({ length: 2000 }, (_, i) => rec(i)) };
    expect(JSON.stringify(snap).length).toBeGreaterThanOrEqual(100_000);
    await table.putState(snap, 1);
    expect((puts[0].gz.B as Uint8Array).length).toBeLessThan(20_000);
  });
});
