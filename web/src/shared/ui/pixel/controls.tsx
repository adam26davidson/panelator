import { type ComponentPropsWithRef, type ReactNode, useId } from "react";
import "./theme.css";
import "./controls.css";

type ButtonProps = ComponentPropsWithRef<"button"> & {
  variant?: "primary" | "secondary" | "danger";
  busy?: boolean;
};

export function PixelButton({
  variant = "primary",
  busy,
  disabled,
  type = "button",
  className = "",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy}
      className={`px-button px-button-${variant} ${className}`}
    >
      {children}
    </button>
  );
}

type FieldProps = {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  id?: string;
  "aria-describedby"?: string;
};

function LabeledField({
  label,
  hint,
  error,
  id,
  "aria-describedby": describedBy,
  children,
}: FieldProps & {
  children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode;
}) {
  const generated = useId();
  const fieldId = id ?? generated;
  const descriptions = [describedBy, hint && `${fieldId}-hint`, error && `${fieldId}-error`].filter(Boolean);
  return (
    <div className="px-field">
      <label htmlFor={fieldId}>{label}</label>
      <div className="px-field-frame">
        {children({
          id: fieldId,
          "aria-describedby": descriptions.join(" ") || undefined,
          "aria-invalid": error ? true : undefined,
        })}
      </div>
      {hint && (
        <p className="px-field-hint" id={`${fieldId}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="px-field-error" id={`${fieldId}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

export function PixelField({
  label,
  hint,
  error,
  id,
  "aria-describedby": description,
  className = "",
  ...props
}: FieldProps & ComponentPropsWithRef<"input">) {
  return (
    <LabeledField label={label} hint={hint} error={error} id={id} aria-describedby={description}>
      {(field) => <input {...field} {...props} className={`px-field-input ${className}`} />}
    </LabeledField>
  );
}

export function PixelSelect({
  label,
  hint,
  error,
  id,
  "aria-describedby": description,
  className = "",
  ...props
}: FieldProps & ComponentPropsWithRef<"select">) {
  return (
    <LabeledField label={label} hint={hint} error={error} id={id} aria-describedby={description}>
      {(field) => <select {...field} {...props} className={`px-field-input ${className}`} />}
    </LabeledField>
  );
}

type SegmentProps<T extends string> = {
  label: string;
  name?: string;
  options: readonly { value: T; label: string; icon?: ReactNode; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
};

export function PixelSegments<T extends string>({ label, name, options, value, onChange }: SegmentProps<T>) {
  const group = useId();
  return (
    <div className="px-segments" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <label key={option.value} className="px-segment">
          <input
            type="radio"
            name={name ?? group}
            value={option.value}
            checked={value === option.value}
            disabled={option.disabled}
            onChange={() => onChange(option.value)}
          />
          {option.icon && <span aria-hidden="true">{option.icon}</span>}
          {option.label}
        </label>
      ))}
    </div>
  );
}

export function PixelSwitch({
  label,
  ...props
}: { label: ReactNode } & Omit<ComponentPropsWithRef<"input">, "type" | "role">) {
  return (
    <label className="px-switch">
      {/* biome-ignore lint/a11y/useAriaPropsForRole: native checkbox exposes checked state for controlled and uncontrolled switches */}
      <input {...props} type="checkbox" role="switch" />
      <span className="px-switch-track" aria-hidden="true">
        <span className="px-switch-thumb" />
      </span>
      {label}
    </label>
  );
}

type CardProps =
  | ({ as?: "section" } & ComponentPropsWithRef<"section">)
  | ({ as: "div" } & ComponentPropsWithRef<"div">);

export function PixelCard(props: CardProps) {
  const classes = `px-card ${props.className ?? ""}`;
  if (props.as === "div") {
    const { as: Tag, ...rest } = props;
    return <Tag {...rest} className={classes} />;
  }
  const { as: Tag = "section", ...rest } = props;
  return <Tag {...rest} className={classes} />;
}
