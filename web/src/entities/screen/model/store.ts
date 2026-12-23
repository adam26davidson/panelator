import { create } from "zustand";
import type { Placement, Problem, Screen, ScreenConfig, SizeConstraints, WidgetManifest } from "@/shared/api";
import {
  addPlacement,
  movePlacement,
  type Reorder,
  removePlacement,
  reorderPlacement,
  resizePlacement,
  setPlacementConfig,
} from "./operations";

/** The screen being edited: a name, a config and the revision it was read at (null for a screen not yet created). */
interface Draft {
  screenId: string | null;
  name: string;
  config: ScreenConfig;
  revision: number | null;
}

interface DraftState {
  draft: Draft | null;
  selected: string | null;
  /** Counts edits of the draft; a message of a save or apply is stale once it changes. */
  edits: number;
  /** Counts the times a draft was opened or cleared; the draft's stores live for one opening (spec 378 AC-18). */
  openings: number;
  problems: Problem[];
  open(draft: Draft): void;
  clear(): void;
  openSaved(screen: Screen): void;
  select(id: string | null): void;
  add(manifest: WidgetManifest): Placement | null;
  move(id: string, x: number, y: number): void;
  resize(id: string, width: number, height: number, size: SizeConstraints | undefined): void;
  reorder(id: string, how: Reorder): void;
  remove(id: string): void;
  setConfig(id: string, config: Placement["config"]): void;
  rename(name: string): void;
  saved(screen: Screen): void;
  setProblems(problems: Problem[]): void;
}

/** A draft that edits the given config: an edit of it keeps the revision and clears the problems of the last save. */
function edit(state: DraftState, change: (config: ScreenConfig) => ScreenConfig): Partial<DraftState> {
  if (!state.draft) return {};
  const config = change(state.draft.config);
  if (config === state.draft.config) return {};
  return { draft: { ...state.draft, config }, edits: state.edits + 1, problems: [] };
}

export const useDraftStore = create<DraftState>((set, get) => ({
  draft: null,
  selected: null,
  edits: 0,
  openings: 0,
  problems: [],
  clear: () => set((s) => ({ draft: null, selected: null, edits: 0, problems: [], openings: s.openings + 1 })),
  open: (draft) => set((s) => ({ draft, selected: null, edits: 0, problems: [], openings: s.openings + 1 })),
  openSaved: (screen) =>
    set((s) => ({
      draft: { screenId: screen.id, name: screen.name, config: screen.config, revision: screen.revision },
      selected: null,
      edits: 0,
      problems: [],
      openings: s.openings + 1,
    })),
  select: (id) => set({ selected: id }),
  add: (manifest) => {
    const state = get();
    if (!state.draft) return null;
    const added = addPlacement(state.draft.config, manifest);
    if (!added) return null;
    set({
      draft: { ...state.draft, config: added.config },
      selected: added.placement.id,
      edits: state.edits + 1,
      problems: [],
    });
    return added.placement;
  },
  move: (id, x, y) => set((s) => edit(s, (c) => movePlacement(c, id, x, y))),
  resize: (id, w, h, size) => set((s) => edit(s, (c) => resizePlacement(c, id, w, h, size))),
  reorder: (id, how) => set((s) => edit(s, (c) => reorderPlacement(c, id, how))),
  remove: (id) =>
    set((s) => ({ ...edit(s, (c) => removePlacement(c, id)), selected: s.selected === id ? null : s.selected })),
  setConfig: (id, config) => set((s) => edit(s, (c) => setPlacementConfig(c, id, config))),
  rename: (name) => set((s) => (s.draft ? { draft: { ...s.draft, name }, edits: s.edits + 1 } : {})),
  // A save answered with a Screen: the draft takes its id and revision and keeps its own content.
  saved: (screen) =>
    set((s) =>
      s.draft ? { draft: { ...s.draft, screenId: screen.id, revision: screen.revision }, problems: [] } : {},
    ),
  setProblems: (problems) => set({ problems }),
}));
