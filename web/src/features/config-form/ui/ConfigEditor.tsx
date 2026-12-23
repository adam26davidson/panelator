import { useState } from "react";
import { GroupHeading } from "@/shared/ui";
import { rootProperties, type Schema } from "../model/checks";
import { ConfigForm, type PickerContext } from "./ConfigForm";
import { JsonEditor } from "./JsonEditor";

type Config = Record<string, unknown>;
export interface ConfigProblem {
  /** The config key the problem names, or null for the config as a whole. */
  key: string | null;
  message: string;
}

/**
 * The inspector's config section: the `Form` and `JSON` tabs. A widget not in the catalogue (`schema` undefined) or a
 * schema whose root is not an object with properties has only `JSON`.
 */
export function ConfigEditor({
  schema,
  config,
  problems = [],
  onChange,
  pickers,
}: {
  /** The widget's abi, and the image field's board and placement; without it the pickers are edited as JSON. */
  pickers?: PickerContext;
  schema: Schema | undefined;
  config: Config;
  problems?: ConfigProblem[];
  onChange: (config: Config) => void;
}) {
  const properties = rootProperties(schema);
  const [tab, setTab] = useState<"form" | "json">("form");
  const active = properties ? tab : "json";
  const byKey: Record<string, string> = {};
  const loose: ConfigProblem[] = [];
  for (const p of problems) {
    if (p.key !== null && properties?.some(([k]) => k === p.key)) byKey[p.key] = p.message;
    else loose.push(p);
  }
  const tabClass = (on: boolean) =>
    `min-h-tap flex-1 cursor-pointer border-b-(length:--line-focus) font-semibold ${on ? "border-accent text-text" : "border-border text-muted"}`;
  return (
    <section className="flex flex-col gap-3" aria-label="Config">
      <GroupHeading>Config</GroupHeading>
      {loose.length > 0 && (
        <div role="alert" className="rounded-sm border-(length:--line) border-danger p-3 text-sm">
          <p className="font-semibold text-danger">Not saved: the backend refused this config</p>
          {loose.map((p) => (
            <p key={`${p.key}-${p.message}`}>
              {p.key ? `${p.key}: ` : ""}
              {p.message}. It has no field here; edit it in JSON.
            </p>
          ))}
        </div>
      )}
      {properties ? (
        <div role="tablist" aria-label="Config editor" className="flex">
          <button
            type="button"
            role="tab"
            aria-selected={active === "form"}
            className={tabClass(active === "form")}
            onClick={() => setTab("form")}
          >
            Form
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={active === "json"}
            className={tabClass(active === "json")}
            onClick={() => setTab("json")}
          >
            JSON
          </button>
        </div>
      ) : (
        <p className="text-sm text-muted">This widget's config has no form here; edit it as JSON.</p>
      )}
      {active === "form" && properties ? (
        <ConfigForm
          properties={properties}
          config={config}
          problems={byKey}
          onChange={onChange}
          onOpenJson={() => setTab("json")}
          pickers={pickers}
        />
      ) : (
        <JsonEditor schema={schema} config={config} onApply={onChange} />
      )}
    </section>
  );
}
