import { Link, type LinkProps } from "@tanstack/react-router";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

type ButtonVariant = "primary" | "secondary" | "danger";

const LOOKS: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-accent text-on-accent hover:bg-accent-hover",
  secondary: "border-border-strong bg-transparent text-text hover:bg-raised",
  danger: "border-danger bg-transparent text-danger hover:bg-raised",
};

const DISABLED = "disabled:cursor-not-allowed disabled:border-border disabled:bg-transparent disabled:text-muted";

function look(variant: ButtonVariant): string {
  return `inline-flex min-h-tap cursor-pointer items-center justify-center rounded-sm border-(length:--line) px-6 font-semibold leading-tight no-underline ${LOOKS[variant]} ${DISABLED}`;
}

/** A `button` in the primary or secondary look, 44px tall. */
export function Button({
  variant,
  children,
  ref,
  ...rest
}: { variant: ButtonVariant; children: ReactNode; ref?: Ref<HTMLButtonElement> } & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "className"
>) {
  return (
    <button ref={ref} type="button" className={look(variant)} {...rest}>
      {children}
    </button>
  );
}

/** A router link in the same two looks. */
export function ButtonLink(props: {
  variant: ButtonVariant;
  to: LinkProps["to"];
  params?: Record<string, string>;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <Link
      to={props.to}
      {...({ params: props.params } as object)}
      onClick={props.onClick}
      className={look(props.variant)}
    >
      {props.children}
    </Link>
  );
}
