import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Field } from "../field";
import { ConfirmDialog } from "./ConfirmDialog";

function Harness({ onConfirm }: { onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Factory reset…
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Factory reset kitchen?"
        label="Type kitchen to confirm"
        expected="kitchen"
        matches={(t) => t === "kitchen"}
        confirmLabel="Factory reset"
        busyLabel="Resetting…"
        onConfirm={onConfirm}
      >
        <p>It wipes itself.</p>
      </ConfirmDialog>
    </>
  );
}

describe("ConfirmDialog", () => {
  it("keeps the confirming button disabled until the exact text, then sends one call", async () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Factory reset…" }));
    const field = await screen.findByLabelText("Type kitchen to confirm");
    expect(document.activeElement).toBe(field);
    const confirm = screen.getByRole("button", { name: "Factory reset" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await user.type(field, "Kitchen");
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Type kitchen exactly to turn on the button.")).toBeTruthy();
    await user.clear(field);
    await user.type(field, "kitchen");
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("Matches. The button below is ready.")).toBeTruthy();
    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("closes on Cancel, Escape and a click on the backdrop, sends nothing, and returns focus to the opener", async () => {
    const onConfirm = vi.fn();
    const { container } = render(<Harness onConfirm={onConfirm} />);
    const user = userEvent.setup();
    const opener = screen.getByRole("button", { name: "Factory reset…" });
    for (const close of ["cancel", "escape", "backdrop"]) {
      await user.click(opener);
      const dialog = container.querySelector("dialog") as HTMLDialogElement;
      await screen.findByLabelText("Type kitchen to confirm");
      expect(dialog.hasAttribute("open")).toBe(true);
      if (close === "cancel") await user.click(screen.getByRole("button", { name: "Cancel" }));
      else if (close === "escape") await user.keyboard("{Escape}");
      else await user.click(dialog);
      expect(dialog.hasAttribute("open")).toBe(false);
      expect(document.activeElement).toBe(opener);
    }
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("shows a failure inside the dialog and a busy label on the button", async () => {
    render(
      <ConfirmDialog
        open
        onClose={() => undefined}
        title="t"
        label="l"
        expected="x"
        matches={() => true}
        confirmLabel="Go"
        busyLabel="Going…"
        busy
        error={<p>unreachable: 502</p>}
        onConfirm={() => undefined}
      >
        <p>what</p>
      </ConfirmDialog>,
    );
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("unreachable: 502")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Going…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Field", () => {
  it("joins its hint and error to the input and marks it invalid", () => {
    render(<Field id="e" label="Email address" hint="No password." error="Enter an address." />);
    const input = screen.getByLabelText("Email address");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("e-hint e-error");
  });
  it("is valid without an error", () => {
    render(<Field id="e" label="Email address" />);
    expect(screen.getByLabelText("Email address").getAttribute("aria-invalid")).toBeNull();
  });
});

describe("ConfirmDialog without a field", () => {
  it("is ready at once and focuses Cancel on opening", async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        onClose={() => undefined}
        title="Delete family-photo?"
        confirmLabel="Delete image"
        busyLabel="Deleting…"
        onConfirm={onConfirm}
      >
        <p>It goes.</p>
      </ConfirmDialog>,
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
    const confirm = screen.getByRole("button", { name: "Delete image" });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    await userEvent.setup().click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
