import { useId } from "react";
import { fontsForAbi } from "@/entities/widget";
import type { Schema } from "../model/checks";
import { Choice, FieldFrame } from "./Pickers";

/** The font field (spec 379 AC-10): one choice among the host fonts the widget's abi has, narrowed to the `enum`. */
export function FontField({
  name,
  prop,
  config,
  abi,
  problem,
  onChange,
}: {
  name: string;
  prop: Schema;
  config: Record<string, unknown>;
  abi: string;
  problem: string | undefined;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const group = useId();
  const written = name in config && config[name] !== undefined;
  const raw = written ? config[name] : prop.default;
  const value = typeof raw === "number" ? raw : undefined;
  const label = typeof prop.title === "string" ? prop.title : name;
  const allowed = Array.isArray(prop.enum) ? (prop.enum as unknown[]) : null;
  const offered = fontsForAbi(abi).filter((f) => allowed === null || allowed.includes(f.id));
  const known = value === undefined || offered.some((f) => f.id === value);
  const write = (id: number) => onChange({ ...config, [name]: id });
  return (
    <FieldFrame
      label={label}
      mark={
        written
          ? {
              remove: "Use default",
              name: `Use default for ${label}`,
              onRemove: () => {
                const { [name]: _removed, ...rest } = config;
                onChange(rest);
              },
            }
          : { tag: "default" }
      }
      help={typeof prop.description === "string" ? prop.description : ""}
      error={known ? problem : `Font ${value} is not available to this widget. Choose another.`}
    >
      <div role="radiogroup" aria-label={label} className="flex flex-col gap-2">
        {!known && value !== undefined && (
          <Choice
            group={group}
            name={`Font ${value}`}
            words="Kept until you choose another."
            checked
            tag="not available"
            onChoose={() => undefined}
          />
        )}
        {offered.map((f) => (
          <Choice
            key={f.id}
            group={group}
            name={f.name}
            words={`${f.cell} px tall`}
            checked={f.id === value}
            onChoose={() => write(f.id)}
          />
        ))}
      </div>
    </FieldFrame>
  );
}
