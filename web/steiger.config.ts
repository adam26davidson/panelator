import fsd from "@feature-sliced/steiger-plugin";
import { defineConfig } from "steiger";

// The recommended rule set, with nothing switched off. A rule may be switched off here only when the skeleton's size
// alone trips it (for example a slice with a single consumer), with the reason beside it (spec 112 AC-3).
export default defineConfig([
  ...fsd.configs.recommended,
  {
    // Spec 230's slices each have one consumer slice today by design (section 4): the config form is the editor widget's
    // generated form, the editor widget is the editor page's body, and save-apply and the widget catalogue are used by
    // the editor alone until `web-screens-and-rules-editor` and `web-live-editing` reuse them. Each is its own slice so
    // its layer is the design's (flow.md "Component mapping").
    files: [
      "./src/features/config-form/**",
      "./src/features/save-apply/**",
      "./src/widgets/screen-editor/**",
      "./src/entities/widget/**",
      "./src/entities/screen/**",
    ],
    rules: { "fsd/insignificant-slice": "off" },
  },
  {
    // Spec 241's features each have one consumer, the page that shows them (flow.md "Component mapping"): the forms
    // and dialogs are features by the design's layering, and later children (`web-board-timezone`, the account's
    // integrations) reuse their slices' neighbours.
    files: [
      "./src/features/board-timezone/**",
      "./src/features/claim-board/**",
      "./src/features/delete-account/**",
      "./src/features/email-login/**",
      "./src/features/factory-reset/**",
      "./src/features/sign-out/**",
    ],
    rules: { "fsd/insignificant-slice": "off" },
  },
  {
    // Spec 379's upload feature has one consumer slice, the asset-library widget, which both the images page and the
    // editor's chooser use (spec 379 section 4).
    files: ["./src/features/asset-upload/**"],
    rules: { "fsd/insignificant-slice": "off" },
  },
]);
