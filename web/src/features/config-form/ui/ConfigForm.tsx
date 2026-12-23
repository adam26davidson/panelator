import { useId, useState } from "react";
import { Tag } from "@/shared/ui";
import { checkValue, type Kind, kindOf, type Schema } from "../model/checks";
import { ColorField } from "./ColorField";
import { FontField } from "./FontField";
import { type ImageContext, ImageField } from "./ImageField";

type Config = Record<string, unknown>;
const INPUT =
  "min-h-tap w-full rounded-sm border-(length:--line) border-border-strong bg-bg px-3 text-base text-text aria-invalid:border-danger";

function LinkButton({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="-my-2 min-h-tap cursor-pointer rounded-sm px-2 text-sm font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
    >
      {children}
    </button>
  );
}

function Control({
  kind,
  prop,
  value,
  id,
  describedBy,
  invalid,
  onWrite,
  onError,
}: {
  kind: Kind;
  prop: Schema;
  value: unknown;
  id: string;
  describedBy: string;
  invalid: boolean;
  onWrite: (v: unknown) => void;
  onError: (message: string | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const aria = { "aria-describedby": describedBy, "aria-invalid": invalid || undefined };
  if (kind === "boolean")
    return (
      <input
        id={id}
        type="checkbox"
        className="size-6 flex-none accent-accent"
        checked={value === true}
        onChange={(e) => onWrite(e.target.checked)}
        {...aria}
      />
    );
  if (kind === "enum")
    return (
      <select id={id} className={INPUT} value={String(value ?? "")} onChange={(e) => onWrite(e.target.value)} {...aria}>
        {(prop.enum as string[]).map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
    );
  const shown = text ?? (value === undefined ? "" : String(value));
  const commit = (raw: string) => {
    setText(raw);
    const next: unknown = kind === "string" ? raw : raw.trim() === "" ? Number.NaN : Number(raw);
    const message = checkValue(prop, next);
    onError(message);
    if (!message) onWrite(next);
  };
  return (
    <input
      id={id}
      className={INPUT}
      type={kind === "string" ? "text" : "number"}
      step={kind === "integer" ? 1 : "any"}
      value={shown}
      onChange={(e) => commit(e.target.value)}
      {...aria}
    />
  );
}

function Field({
  name,
  prop,
  kind,
  config,
  problem,
  onChange,
}: {
  name: string;
  prop: Schema;
  kind: Kind;
  config: Config;
  problem: string | undefined;
  onChange: (config: Config) => void;
}) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const written = name in config && config[name] !== undefined;
  const value = written ? config[name] : prop.default;
  const label = typeof prop.title === "string" ? prop.title : name;
  const help = typeof prop.description === "string" ? prop.description : "";
  const message = error ?? problem ?? null;
  const marks = written ? (
    <LinkButton
      label={`Use default for ${label}`}
      onClick={() => {
        const { [name]: _removed, ...rest } = config;
        setError(null);
        onChange(rest);
      }}
    >
      Use default
    </LinkButton>
  ) : (
    <Tag>default</Tag>
  );
  const control = (
    <Control
      kind={kind}
      prop={prop}
      value={value}
      id={id}
      describedBy={`${id}-help ${id}-error`}
      invalid={message !== null}
      onError={setError}
      onWrite={(v) => {
        setError(null);
        onChange({ ...config, [name]: v });
      }}
    />
  );
  return (
    <div className="flex flex-col gap-1 border-b-(length:--line) border-border py-3">
      {kind === "boolean" ? (
        <div className="flex min-h-tap items-center justify-between gap-3">
          <label
            htmlFor={id}
            className="flex min-h-tap flex-1 cursor-pointer items-center gap-3 self-stretch font-semibold"
          >
            {control}
            {label}
          </label>
          {marks}
        </div>
      ) : (
        <>
          <div className="flex min-h-tap items-center justify-between gap-3">
            <label htmlFor={id} className="font-semibold">
              {label}
            </label>
            {marks}
          </div>
          {control}
        </>
      )}
      <p id={`${id}-help`} className="text-sm text-muted">
        {help}
      </p>
      <p id={`${id}-error`} className="text-sm text-danger" hidden={message === null}>
        {message}
      </p>
    </div>
  );
}

/** What the pickers need from the editor (spec 379 AC-8): the widget's abi and, for an image, the placement. */
export interface PickerContext {
  abi: string;
  image?: ImageContext;
}

/**
 * The form generated from a manifest's config schema (spec 230 AC-11). It covers the properties of a root object whose
 * shapes it can edit; the others are listed as edited as JSON, and keys the schema does not name are kept untouched.
 * `problems` holds the backend's problems by config key.
 */
export function ConfigForm({
  properties,
  config,
  problems,
  onChange,
  onOpenJson,
  pickers,
}: {
  pickers?: PickerContext | undefined;
  properties: [string, Schema][];
  config: Config;
  problems: Record<string, string>;
  onChange: (config: Config) => void;
  onOpenJson: () => void;
}) {
  return (
    <div className="flex flex-col">
      {properties.map(([name, prop]) => {
        const kind = kindOf(prop);
        if (kind === "font" && pickers)
          return (
            <FontField
              key={name}
              name={name}
              prop={prop}
              config={config}
              abi={pickers.abi}
              problem={problems[name]}
              onChange={onChange}
            />
          );
        if (kind === "color")
          return (
            <ColorField
              key={name}
              name={name}
              prop={prop}
              config={config}
              problem={problems[name]}
              onChange={onChange}
            />
          );
        if (kind === "image-asset" && pickers?.image)
          return (
            <ImageField
              key={name}
              name={name}
              prop={prop}
              config={config}
              problem={problems[name]}
              ctx={pickers.image}
              onChange={onChange}
            />
          );
        if (kind === null || kind === "font" || kind === "image-asset")
          return (
            <div
              key={name}
              className="flex min-h-tap items-center justify-between gap-3 border-b-(length:--line) border-border py-3"
            >
              <div className="flex flex-col">
                <span className="font-semibold">{typeof prop.title === "string" ? prop.title : name}</span>
                <span className="text-sm text-muted">Edited as JSON</span>
              </div>
              <LinkButton onClick={onOpenJson}>Open JSON</LinkButton>
            </div>
          );
        return (
          <Field
            key={name}
            name={name}
            prop={prop}
            kind={kind}
            config={config}
            problem={problems[name]}
            onChange={onChange}
          />
        );
      })}
    </div>
  );
}
