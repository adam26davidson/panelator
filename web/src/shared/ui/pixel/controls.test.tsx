import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { PixelButton, PixelCard, PixelField, PixelSegments, PixelSelect, PixelSwitch } from "./controls";

it("keeps a field's label, hint, caller description and validation linked when focused", async () => {
  const user = userEvent.setup();
  const field = createRef<HTMLInputElement>();
  render(
    <PixelCard aria-label="Settings">
      <p id="context">Visible to everyone.</p>
      <PixelField
        label="Name"
        ref={field}
        aria-describedby="context"
        hint="Pick a name."
        error="Name taken."
        defaultValue="Kitchen"
      />
      <PixelSelect label="Zone" error="Zone unavailable.">
        <option>UTC</option>
      </PixelSelect>
    </PixelCard>,
  );
  const input = screen.getByRole("textbox", {
    name: "Name",
    description: "Visible to everyone. Pick a name. Name taken.",
  });
  expect(field.current).toBe(input);
  await user.click(screen.getByText("Name"));
  expect(document.activeElement).toBe(input);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(field.current?.value).toBe("Kitchen");
  const zone = screen.getByRole("combobox", { name: "Zone", description: "Zone unavailable." });
  expect(zone.getAttribute("aria-invalid")).toBe("true");
  expect(zone.id).not.toEqual(input.id);
});

it("uses independent native radio groups with keyboard focus and disabled options", async () => {
  const user = userEvent.setup();
  function Choice({ label }: { label: string }) {
    const [value, setValue] = useState("a");
    return (
      <PixelSegments
        label={label}
        options={[
          { label: "A", value: "a" },
          { label: "B", value: "b", disabled: true },
          { label: "C", value: "c" },
        ]}
        value={value}
        onChange={setValue}
      />
    );
  }
  render(
    <>
      <Choice label="First" />
      <Choice label="Second" />
    </>,
  );
  const first = within(screen.getByRole("radiogroup", { name: "First" }));
  const second = within(screen.getByRole("radiogroup", { name: "Second" }));
  await user.tab();
  expect(document.activeElement).toBe(first.getByRole("radio", { name: "A" }));
  await user.click(first.getByRole("radio", { name: "B" }));
  expect(first.getByRole("radio", { name: "A", checked: true })).toBeTruthy();
  await user.click(first.getByRole("radio", { name: "C" }));
  expect(document.activeElement).toBe(first.getByRole("radio", { name: "C", checked: true }));
  expect(second.getByRole("radio", { name: "A", checked: true })).toBeTruthy();
});

it("supports label clicks and Space on switches without enabling disabled controls", async () => {
  const user = userEvent.setup();
  const toggle = createRef<HTMLInputElement>();
  render(
    <>
      <PixelSwitch ref={toggle} label="Grid" />
      <PixelSwitch label="Live" disabled />
    </>,
  );
  await user.click(screen.getByText("Grid"));
  expect(toggle.current?.checked).toBe(true);
  await user.keyboard(" ");
  expect(toggle.current?.checked).toBe(false);
  await user.click(screen.getByText("Live"));
  expect((screen.getByRole("switch", { name: "Live" }) as HTMLInputElement).checked).toBe(false);
});

it("keeps the card ref and blocks repeat commands while saving", async () => {
  const user = userEvent.setup();
  const submit = vi.fn();
  const card = createRef<HTMLDivElement>();
  render(
    <PixelCard as="div" ref={card}>
      <PixelButton busy onClick={submit}>
        Save
      </PixelButton>
    </PixelCard>,
  );
  const save = screen.getByRole("button", { name: "Save", busy: true });
  expect(card.current?.contains(save)).toBe(true);
  await user.click(save);
  expect(submit).not.toHaveBeenCalled();
});
