import { createStore, type Store } from "@panelator/simulator";
import type { Placement } from "@/shared/api";

/**
 * The draft's stores (spec 378 AC-18): one engine `Store` per placement `id` of the open draft, kept in the browser and
 * never persisted or sent. A placement keeps its `Store` while its `id` names the same widget; one that is removed, or
 * whose `id` names another widget, loses it, and a placement of that `id` later starts empty.
 */
export class DraftStores {
  readonly #kept = new Map<string, { widget: string; store: Store }>();
  #opening: number | undefined;

  /**
   * Reconciles with the draft's placements of opening `opening` and returns each `id`'s `Store`. A different opening
   * (another draft, or the draft cleared) drops every store first.
   */
  reconcile(opening: number, placements: readonly Pick<Placement, "id" | "widget">[]): Map<string, Store> {
    if (this.#opening !== opening) this.dropAll();
    this.#opening = opening;
    const out = new Map<string, Store>();
    const ids = new Set(placements.map((p) => p.id));
    for (const id of [...this.#kept.keys()]) if (!ids.has(id)) this.#kept.delete(id);
    for (const p of placements) {
      const widget = `${p.widget.namespace}/${p.widget.name}@${p.widget.version}`;
      let entry = this.#kept.get(p.id);
      if (!entry || entry.widget !== widget) {
        entry = { widget, store: createStore() };
        this.#kept.set(p.id, entry);
      }
      out.set(p.id, entry.store);
    }
    return out;
  }

  /** Drops every store. */
  dropAll(): void {
    this.#kept.clear();
  }
}
