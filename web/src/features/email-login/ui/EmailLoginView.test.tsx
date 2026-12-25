import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WithProviders } from "@/shared/lib";
import { Button } from "@/shared/ui";
import { EmailLoginView } from "./EmailLoginView";

const show = async (pending: boolean) => {
  render(
    <WithProviders>
      <EmailLoginView step="form" address="" pending={pending} />
      <Button variant="primary">Reference</Button>
    </WithProviders>,
  );
  await screen.findByRole("button", { name: "Reference" });
  return screen.getByRole("button", { name: "Reference" });
};

describe("EmailLoginView submit control (spec 450 AC-3)", () => {
  it("is the shared primary Button, class for class, in a full-width div", async () => {
    const reference = await show(false);
    const submit = screen.getByRole("button", { name: "Email me a sign-in link" });
    expect(submit.getAttribute("class")).toBe(reference.getAttribute("class"));
    expect(submit.getAttribute("type")).toBe("submit");
    expect(submit.parentElement?.tagName).toBe("DIV");
    expect(submit.parentElement?.classList.contains("w-full")).toBe(true);
  });

  it("pending: Sending… is disabled and keeps the shared class", async () => {
    const reference = await show(true);
    const submit = screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(submit.getAttribute("class")).toBe(reference.getAttribute("class"));
  });
});
