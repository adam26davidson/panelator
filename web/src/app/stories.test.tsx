import { composeStories, setProjectAnnotations } from "@storybook/react-vite";
import { render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { describe, expect, it, vi } from "vitest";
import * as preview from "../../.storybook/preview";

// Every story of the package renders through Storybook's portable stories, so a story cannot rot between catalogue
// builds. A new story file is picked up by the glob.
setProjectAnnotations(preview.default);

const files = import.meta.glob<Record<string, unknown>>("../**/*.stories.tsx", { eager: true });

describe("the stories", () => {
  it("finds the stories of the pages and of every shared/ui component", () => {
    const names = Object.keys(files).map((f) => f.split("/").pop());
    expect(names).toEqual(
      expect.arrayContaining([
        "HomePage.stories.tsx",
        "NotFoundPage.stories.tsx",
        "ErrorPage.stories.tsx",
        "Frame.stories.tsx",
        "ReadingColumn.stories.tsx",
        "PageHeading.stories.tsx",
        "Button.stories.tsx",
        "ButtonLink.stories.tsx",
        "PanelView.stories.tsx",
        "SimulatorView.stories.tsx",
        "Boards.stories.tsx",
        "Editor.stories.tsx",
        "LedPanel.stories.tsx",
        "Marks.stories.tsx",
        "Message.stories.tsx",
        "Segmented.stories.tsx",
        "WideColumn.stories.tsx",
        "Field.stories.tsx",
        "FormColumn.stories.tsx",
        "SectionHeading.stories.tsx",
        "BackLink.stories.tsx",
        "FactList.stories.tsx",
        "FailedState.stories.tsx",
        "ConfirmDialog.stories.tsx",
        "SignedOutMessage.stories.tsx",
        "SettingsLink.stories.tsx",
        "AccountControl.stories.tsx",
        "Login.stories.tsx",
        "LoginEmail.stories.tsx",
        "Claim.stories.tsx",
        "BoardSettings.stories.tsx",
        "Account.stories.tsx",
        "TimezoneSection.stories.tsx",
        "BoardAssets.stories.tsx",
        "ImagesLink.stories.tsx",
        "NotFoundState.stories.tsx",
        "Track.stories.tsx",
        "EditorPickers.stories.tsx",
        "EditorLog.stories.tsx",
        "EditorErrors.stories.tsx",
      ]),
    );
  });

  it("shows the parse error in the editor's json story (its play runs)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const mod = files["../pages/editor/ui/Editor.stories.tsx"];
    // biome-ignore lint/suspicious/noExplicitAny: composeStories takes any CSF module
    const { Json } = composeStories(mod as any) as unknown as Record<
      string,
      ComponentType & { play?: (c: unknown) => Promise<void> }
    >;
    if (!Json) throw new Error("no Json story");
    const { container } = render(<Json />);
    await waitFor(() => expect(container.textContent).not.toBe(""));
    await Json.play?.({ canvasElement: container });
    expect(await screen.findByText(/Not valid JSON/)).toBeTruthy();
    expect(screen.getByText("The config is unchanged.")).toBeTruthy();
  });

  for (const [file, module] of Object.entries(files)) {
    // biome-ignore lint/suspicious/noExplicitAny: composeStories takes any CSF module
    const stories = composeStories(module as any) as Record<string, ComponentType>;
    for (const [name, Story] of Object.entries(stories)) {
      it(`renders ${file.split("/").pop()} ${name}`, async () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const { container } = render(<Story />);
        await waitFor(() => expect(container.textContent).not.toBe(""));
        expect(screen.queryByText(/Error:/)).toBeNull();
        expect(container.querySelector("[data-story-error]")).toBeNull();
      });
    }
  }
});
