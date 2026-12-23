import type { Meta, StoryObj } from "@storybook/react-vite";
import { NotFoundState } from "./NotFoundState";

const meta = { title: "shared/NotFoundState", component: NotFoundState } satisfies Meta<typeof NotFoundState>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
