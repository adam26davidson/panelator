import { useEffect, useId, useState } from "react";
import { Button } from "@/shared/ui";
import { checkConfig, type Schema } from "../model/checks";

type Config = Record<string, unknown>;

/** The raw JSON editor (spec 230 AC-12): applying replaces the config only when the text is a JSON object that passes the form's keywords. */
export function JsonEditor({
  schema,
  config,
  onApply,
}: {
  schema: Schema | undefined;
  config: Config;
  onApply: (config: Config) => void;
}) {
  const id = useId();
  const formatted = JSON.stringify(config, null, 2);
  const [text, setText] = useState(formatted);
  const [errors, setErrors] = useState<string[]>([]);
  // The form and this editor always show the same config.
  useEffect(() => {
    setText(formatted);
    setErrors([]);
  }, [formatted]);
  const apply = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      setErrors([`Not valid JSON: ${error instanceof Error ? error.message : String(error)}`]);
      return;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      setErrors(["Not valid JSON: the config must be a JSON object."]);
      return;
    }
    const failed = checkConfig(schema, parsed as Config);
    if (failed.length > 0) {
      setErrors(failed.map((f) => `${f.key}: ${f.message}`));
      return;
    }
    setErrors([]);
    onApply(parsed as Config);
  };
  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={id} className="font-semibold">
        Config as JSON
      </label>
      <textarea
        id={id}
        rows={Math.min(16, Math.max(6, text.split("\n").length))}
        value={text}
        spellCheck={false}
        aria-invalid={errors.length > 0 || undefined}
        aria-describedby={`${id}-errors`}
        onChange={(e) => setText(e.target.value)}
        className={`w-full rounded-sm border-(length:--line) bg-bg p-3 font-mono text-sm text-text ${errors.length > 0 ? "border-danger" : "border-border-strong"}`}
      />
      <div className="flex gap-3">
        <Button variant="secondary" onClick={apply}>
          Use this JSON
        </Button>
        <Button
          variant="secondary"
          disabled={text === formatted}
          onClick={() => {
            setText(formatted);
            setErrors([]);
          }}
        >
          Revert
        </Button>
      </div>
      <div id={`${id}-errors`} role="status" className="flex flex-col gap-1 text-sm text-danger">
        {errors.map((e) => (
          <p key={e}>{e}</p>
        ))}
        {errors.length > 0 && <p>The config is unchanged.</p>}
      </div>
      <p className="text-sm text-muted">
        Keys the form cannot show are edited here. The backend checks the whole config when you save.
      </p>
    </div>
  );
}
