import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WithProviders } from "@/shared/lib";
import { Button } from "@/shared/ui";
import { ClaimFormView } from "./ClaimFormView";

const show = async (pending: boolean) => {
  render(
    <WithProviders>
      <ClaimFormView code="7KQ2-M9XD" name="kitchen" pending={pending} />
      <Button variant="primary">Reference</Button>
    </WithProviders>,
  );
  await screen.findByRole("button", { name: "Reference" });
  return screen.getByRole("button", { name: "Reference" });
};

describe("ClaimFormView submit control (spec 450 AC-3)", () => {
  it("is the shared primary Button, class for class, and submits", async () => {
    const reference = await show(false);
    const submit = screen.getByRole("button", { name: "Claim board" });
    expect(submit.getAttribute("class")).toBe(reference.getAttribute("class"));
    expect(submit.getAttribute("type")).toBe("submit");
  });

  it("pending: Claiming… is disabled and keeps the shared class", async () => {
    const reference = await show(true);
    const submit = screen.getByRole("button", { name: "Claiming…" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(submit.getAttribute("class")).toBe(reference.getAttribute("class"));
  });
});
