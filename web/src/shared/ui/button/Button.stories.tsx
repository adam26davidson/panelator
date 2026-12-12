import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./Button";

const meta = { title: "shared/Button", component: Button, args: { children: "Reload the page" } } satisfies Meta<
  typeof Button
>;
export default meta;

export const Primary: StoryObj<typeof meta> = { args: { variant: "primary" } };
export const Secondary: StoryObj<typeof meta> = { args: { variant: "secondary" } };
export const Danger: StoryObj<typeof meta> = { args: { variant: "danger", children: "Delete clock-1" } };
export const Disabled: StoryObj<typeof meta> = { args: { variant: "primary", disabled: true } };
