# @panelator/web

The product's web app: React, Vite, TypeScript (strict), Feature-Sliced Design, Tailwind, TanStack Router and Query.
Spec 112 built the shell; spec 230 added the boards page and the layout editor, which talk to the backend's API.

## Scripts

Run them with `pnpm -F @panelator/web <script>`. `pnpm test` at the repository root runs the checks marked ✓ through
`checks.test.ts`, one test per script, in this order.

| Script                                      | What it does                                                                                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dev`, `preview`                            | the Vite dev server; a server for the production build                                                                                                                   |
| `typecheck` ✓                               | `tsc --noEmit`, strict, over source, tests, stories, browser tests and config                                                                                            |
| `lint` ✓                                    | Biome: formatting and the recommended rules                                                                                                                              |
| `fsd` ✓                                     | steiger's recommended rules on `src/`: import direction, public APIs, layer and segment names                                                                            |
| `knip` ✓                                    | files, exports and dependencies nothing uses                                                                                                                             |
| `simulator typecheck` ✓, `simulator test` ✓ | the engine package `@panelator/simulator` (`web/simulator/`): `tsc --noEmit`, and the golden frames and unit tests of the host under Node                                |
| `test` ✓                                    | Vitest in jsdom with Testing Library: `src/**/*.test.{ts,tsx}`, the steiger fixtures and every story                                                                     |
| `build` ✓                                   | the production build into `dist/`                                                                                                                                        |
| `build-storybook` ✓                         | the Storybook catalogue into `storybook-static/`; `storybook` serves it                                                                                                  |
| `e2e` ✓                                     | Playwright against the production build, in the three viewports (mobile, tablet, desktop), on a free port; it also runs the four golden scenes of the engine in Chromium |

A failing check shows how its script ended and the end of standard output and of standard error, and a script that reaches its limit has every process it started stopped (`checks-run.ts`, spec 467).

A new kind of check is a new script with its own test in `checks.test.ts`.

`dev`, `build`, `build-storybook` and `e2e` first build the three spike modules (`sdk/rust/build-widgets.sh`, through
`simulator/build-modules.ts`), so `pnpm test` needs the toolchain of `rust-toolchain.toml` with its
`wasm32-unknown-unknown` target. Vite serves the modules, the suite's fonts and asset at `/sim/` exactly as they are
on disk; the scene is imported into the bundle from `sdk/conformance/scenes/spike.json`.

## Layers

`src/` holds FSD layers and nothing else; a layer imports only from layers below it, and a slice only through its
`index.ts`. Across layers and slices use the alias `@/` (for `src/`); inside a slice use relative imports.

- `app`: the entry, the providers, the router and the stylesheet. Routes are declared in code here.
- `pages`: one slice per screen (`home`, `simulator`, `not-found`, `error`). `/simulator` runs the runtime spike's three
  widgets live on the engine, one canvas pixel per LED.
- `widgets`, `features`, `entities`: created by the first child that has something for them.
- `shared`: `ui` (the frame, buttons and other pieces with no product knowledge), `lib`, `config`.

The simulator engine is its own package, `@panelator/simulator` in `web/simulator/` (see its README), never a feature
slice (product spec 7); the app imports it only by that name.

State: a Zustand store lives in the `model` segment of the slice that owns the state, and is added with the first state
that needs one.

## Rules

- Tokens come from the design (`specs/112-web-app-skeleton/design/tokens.html`), carried by `src/app/styles.css`. No
  component uses a literal colour, font size, spacing, radius or breakpoint; extend the set only through a design.
- The theme is cleared to the token steps, so a bare number outside them, and zero, produce no rule (`min-w-0`, `p-0`,
  `p-5`). Zero is written `[0px]` (`min-w-[0px]`). `src/app/styles.test.ts` fails on a class the theme cannot serve.
- No file in `web/` hard-codes a panel's width, height or chain length: geometry is configuration (v0 build design).

## Running with the backend (spec 230)

The app calls the API at the relative path `/api/v0/…`. `vite` (dev) and `vite preview` proxy `/api/` to the URL in the
environment variable `PANELATOR_API` (default `http://127.0.0.1:8080`, the backend's default listen address), with the
request's `Host` header unchanged, so the browser sees one origin and the backend needs no `--allowed-origin` for local use.

```
panelator-backend … --manifests widgets          # terminal 1: the backend (spec 217), with Postgres
PANELATOR_API=http://127.0.0.1:8080 pnpm -F @panelator/web dev    # terminal 2: the dev server
```

A deployment that serves the app from another origin passes that origin to the backend's `--allowed-origin`.

Routes: `/boards` lists the boards of the signed-in account; `/boards/<id>?screen=<screen id>` is the layout editor for one
screen of a board (without `screen`: the applied screen, else the first by name). The editor ships the modules of the
built-in widgets it knows (`/sim/modules/clock.wasm`); a catalogue widget with no module of the same version has no preview.

## Signing in (spec 241)

Every page that reads the account's data (`/boards`, `/boards/claim`, `/boards/<id>`, `/boards/<id>/settings`,
`/account`) needs a session and sends a signed-out person to `/login`. The session cookie is `HttpOnly`, so the app
only asks `GET /api/v0/account` who is signed in.

- **Email link, against a local backend.** Start the backend in its local mail mode (spec 231 AC-6): it writes the
  sign-in link to its log instead of sending mail. Ask for a link on `/login`, copy the link from the backend's log
  (it ends `/login/email#token=…`) and open it in the same browser. The app takes the token out of the address, spends
  it with one call and lands on `/boards`.
- **Google or GitHub through the dev server.** The provider's callback and the cookies must reach the browser on one
  origin, through the dev server's proxy. Start the backend with `--public-url` and `--web-url` both set to the dev
  server's origin (for example `http://127.0.0.1:5173`), and register `<that origin>/api/v0/auth/<provider>/callback`
  with the provider (spec 231 AC-11 and section 5). A provider that is not configured is not offered on `/login`.
- **Claiming a board.** `/boards/claim` takes the code the board's panel shows once it is set up and online, and a name
  for the board.

## The pickers (spec 379)

The editor's generated form gives a property of a widget's config a picker when its schema has `x-picker` and the
type of this table. The raw JSON editor stays the fallback: any other `x-picker` (`transit-stop` and `calendar-source`
among them), a picker with another type, or a schema with a keyword the form cannot honour is edited as JSON.

| `x-picker`    | The property's `type` | The value the field writes                                                        |
| ------------- | --------------------- | --------------------------------------------------------------------------------- |
| `image-asset` | `object`              | `{ "asset": "<id>", "fit": "<fit>" }`, `fit` one of `contain`, `cover`, `stretch` |
| `font`        | `integer`             | a host font's id                                                                  |
| `color`       | `string`              | `#rrggbb`: `#` and six lower-case hexadecimal digits                              |

An image property is a property of the config's root only (the backend reads no other, spec 349 AC-14).

The host fonts (`docs/widget-abi.md` "Fonts and text"), offered as far as the widget's manifest `abi` has them and, of
those, the ids of the property's `enum` when it has one:

| Id  | Name        | Cell height | Since ABI |
| --- | ----------- | ----------- | --------- |
| 1   | Spleen 5×8  | 8           | 0.1       |
| 2   | Spleen 8×16 | 16          | 0.1       |
| 3   | Unifont     | 16          | 0.2       |
| 4   | Unscii-8    | 8           | 0.2       |

A widget reads an `ImageFrames` where its config names an image: the app (like the backend's apply) replaces the
`ImageAsset` value with `{ name, width, height, frames, delays_ms }`, the name being
`<asset>-<width>x<height>-<fit>` and the bytes the scene's asset of that name (`width * height * 3 * frames`). With no
value, an image not in the board's library, or frames over the cap, the key is left out of the widget's config.

The images of a board are managed at `/boards/<id>/assets` (linked from the boards page): upload with progress, the
budget as used and free, and delete.
