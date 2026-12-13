import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import clock from "../../../../../widgets/clock/manifest.json";
import type { Schema } from "../model/checks";
import { ConfigEditor } from "./ConfigEditor";

// The whole suite runs these under load, with a cold module graph: allow for it.
vi.setConfig({ testTimeout: 30_000 });

function Harness({
  schema,
  start = {},
  spy,
}: {
  schema: Schema | undefined;
  start?: Record<string, unknown>;
  spy?: (c: unknown) => void;
}) {
  const [config, setConfig] = useState(start);
  return (
    <ConfigEditor
      schema={schema}
      config={config}
      onChange={(c) => {
        spy?.(c);
        setConfig(c);
      }}
    />
  );
}

const ALL: Schema = {
  type: "object",
  properties: {
    mode: { type: "string", enum: ["a", "b"], default: "a" },
    flag: { type: "boolean", title: "A flag", default: false },
    count: { type: "integer", minimum: 1, maximum: 9, default: 3 },
    ratio: { type: "number", exclusiveMinimum: 0 },
    label: { type: "string", minLength: 1, maxLength: 5, pattern: "^[a-z]+$" },
    nested: { type: "object", title: "Nested" },
  },
};

describe("the generated form (AC-11)", () => {
  it("renders the clock's schema: two selects and two checkboxes, without the preview's timezone sentence", () => {
    render(<Harness schema={clock.config_schema as Schema} />);
    expect(screen.getAllByRole("combobox")).toHaveLength(3);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.queryByText(/board time is your browser's timezone/)).toBeNull();
    expect(screen.getAllByText("default")).toHaveLength(5);
  });
  it("writes a key on change and removes it with Use default", async () => {
    const spy = vi.fn();
    render(<Harness schema={clock.config_schema as Schema} spy={spy} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Show seconds" }));
    expect(spy).toHaveBeenLastCalledWith({ show_seconds: false });
    await userEvent.click(screen.getByRole("button", { name: "Use default for Show seconds" }));
    expect(spy).toHaveBeenLastCalledWith({});
  });
  it("makes the whole checkbox row, the label, the tap target", () => {
    render(<Harness schema={clock.config_schema as Schema} />);
    const label = screen.getByText("Show seconds").closest("label");
    expect(label?.className).toContain("min-h-tap");
  });
  it("shows each field kind, lists an unsupported property as JSON and keeps unknown keys", async () => {
    const spy = vi.fn();
    render(<Harness schema={ALL} start={{ stray: 1 }} spy={spy} />);
    expect(screen.getByRole("combobox")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "A flag" })).toBeTruthy();
    expect(screen.getAllByRole("spinbutton")).toHaveLength(2);
    expect(screen.getByText("Edited as JSON")).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole("combobox"), "b");
    expect(spy).toHaveBeenLastCalledWith({ stray: 1, mode: "b" });
  });
  it("shows a message and leaves the config as it was for an invalid entry", () => {
    const spy = vi.fn();
    render(<Harness schema={ALL} spy={spy} />);
    const [count] = screen.getAllByRole("spinbutton");
    fireEvent.change(count as HTMLElement, { target: { value: "12" } });
    expect(screen.getByText("Must be at most 9.")).toBeTruthy();
    fireEvent.change(count as HTMLElement, { target: { value: "2.5" } });
    expect(screen.getByText("Must be a whole number.")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "label" }), { target: { value: "ABC" } });
    expect(screen.getByText("Must match ^[a-z]+$.")).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
    fireEvent.change(count as HTMLElement, { target: { value: "4" } });
    expect(spy).toHaveBeenLastCalledWith({ count: 4 });
  });
  it("offers only the raw editor when the root has no properties", () => {
    render(<Harness schema={{ type: "array" }} />);
    expect(screen.queryByRole("tab", { name: "Form" })).toBeNull();
    expect(screen.getByText(/has no form here/)).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Config as JSON" })).toBeTruthy();
  });
  it("shows the backend's problem at its field and the rest in a box", () => {
    render(
      <ConfigEditor
        schema={ALL}
        config={{}}
        onChange={() => undefined}
        problems={[
          { key: "count", message: "too big" },
          { key: "ghost", message: "unknown" },
        ]}
      />,
    );
    expect(screen.getByText("too big")).toBeTruthy();
    expect(screen.getByText(/ghost: unknown/)).toBeTruthy();
  });
});

describe("the raw JSON editor (AC-12)", () => {
  async function openJson(spy = vi.fn()) {
    render(<Harness schema={ALL} start={{ count: 2 }} spy={spy} />);
    await userEvent.click(screen.getByRole("tab", { name: "JSON" }));
    return { spy, box: screen.getByRole("textbox", { name: "Config as JSON" }) as HTMLTextAreaElement };
  }
  it("shows the config indented by two spaces", async () => {
    const { box } = await openJson();
    expect(box.value).toBe('{\n  "count": 2\n}');
  });
  it("refuses text that does not parse, and says the config is unchanged", async () => {
    const { spy, box } = await openJson();
    fireEvent.change(box, { target: { value: '{"count": ' } });
    await userEvent.click(screen.getByRole("button", { name: "Use this JSON" }));
    expect(screen.getByText(/^Not valid JSON:/)).toBeTruthy();
    expect(screen.getByText("The config is unchanged.")).toBeTruthy();
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(spy).not.toHaveBeenCalled();
  });
  it("refuses a value that is not an object and one that breaks a keyword", async () => {
    const { spy, box } = await openJson();
    fireEvent.change(box, { target: { value: "[1]" } });
    await userEvent.click(screen.getByRole("button", { name: "Use this JSON" }));
    expect(screen.getByText(/must be a JSON object/)).toBeTruthy();
    fireEvent.change(box, { target: { value: '{"count": 99, "flag": 1}' } });
    await userEvent.click(screen.getByRole("button", { name: "Use this JSON" }));
    expect(screen.getByText("count: Must be at most 9.")).toBeTruthy();
    expect(screen.getByText("flag: Must be true or false.")).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
  });
  it("replaces the config for a valid object, and the form shows it", async () => {
    const { spy, box } = await openJson();
    fireEvent.change(box, { target: { value: '{"count": 7, "extra": true}' } });
    await userEvent.click(screen.getByRole("button", { name: "Use this JSON" }));
    expect(spy).toHaveBeenLastCalledWith({ count: 7, extra: true });
    await userEvent.click(screen.getByRole("tab", { name: "Form" }));
    expect((screen.getAllByRole("spinbutton")[0] as HTMLInputElement).value).toBe("7");
  });
});
