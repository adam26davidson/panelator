# 214. The sensitive-path list covers the firmware's networking and relay code and the HIL harness

Status: written 2026-12-10 from the delivery-system design for issue #478;
specs derived from that design need no maintainer approval (design section 11).
It marks as amended [spec 109](../109-firmware-and-widget-profiles/spec.md)
AC-3 (the last sentence of the firmware review criterion 7; AC-6 here). Spec
109 is built; the mark is plain, and this spec's build carries it out.
Class: tooling. Domain: backend *(agent's call, as in specs 157, 174, 189 and
196: the work is one file under `agents/`, one criterion's sentence, a
scheduler test and a README paragraph, all read by the plan stage's `backend`
domain)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 (enforcement is by the security review of a diff on
`agents/sensitive-paths.txt`; "Everything else, including the scheduler,
`agents/`, the process spec, and this document, may be changed by the system
through a reviewed PR") and section 10 ("Small work skips layers": a tooling
spec hangs directly off a top design); process-spec section 5 ("Sensitive
paths: auth, the WASM sandbox host, provisioning, the relay, and the
automation itself");
[006-no-human-stops](../006-no-human-stops/spec.md) AC-9 (a sensitive diff
gets the security review) and AC-10 (what the list must keep);
[111-backend-workspace-and-relay-stub](../111-backend-workspace-and-relay-stub/spec.md)
AC-2 (backend code on a sensitive path sits in a directory of that name);
[182-firmware-relay-client](../182-firmware-relay-client/spec.md) AC-1 and
AC-17 (the network configuration is written at flash time by the HIL harness,
never built into the image; the files this spec lists);
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md) (the
HIL workflow runs the harness on the rig);
[109-firmware-and-widget-profiles](../109-firmware-and-widget-profiles/spec.md)
AC-3 (the firmware review criteria).

## 1. Goal

process-spec section 5 names the relay among the sensitive paths.
`agents/sensitive-paths.txt` carries that out for the backend
(`backend/**/relay/**`) and, for the firmware, lists only
`firmware/**/provisioning/**` and `firmware/**/wasm/**`. The issue was filed
before the two children it names had specs. Both have landed since, and `main`
now stands like this:

- **The backend stub is covered.** Spec 111 AC-2 put it in
  `backend/crates/relay/`, which `backend/**/relay/**` matches, and
  `backend/README.md` states the rule for later crates. Nothing here changes
  it.
- **The firmware's relay client is not covered.** It is
  `firmware/main/net.c`, `firmware/main/net.h`, `firmware/main/relay.c` and
  `firmware/main/relay.h` (WiFi, the TLS WebSocket and the check of the
  server's certificate) and, in the portable component,
  `firmware/components/panelator_core/pc_net.c`, `pc_net_lines.c`,
  `pc_cbor.c` and their headers under `include/` (the check of the network
  configuration, the URL parser, the backoff, and the check of every byte
  received from the network). No glob matches any of them.
- **There are no build-time credentials; the harness holds them.** Spec 182
  AC-1 keeps the WiFi name, passphrase, backend URL and CA out of the image:
  they are written to the board's NVS at flash time by the HIL harness
  (`tools/hil/`), which reads the rig's network file, starts the stub with
  its TLS key, and writes the logs that a HIL run uploads. The passphrase
  passes through `board.ts`, `cli.ts`, `docker.ts`, `flasher.ts`,
  `net-config.ts`, `relay-stub.ts`, `run.ts` and `suite/network.ts`, and the
  harness is run on the rig's host by `.github/workflows/hil.yml` for every
  pull request that touches `firmware/**` or `tools/hil/**`. No glob matches
  `tools/hil/`.

Spec 182's own PR got the security review only because it changed
`.github/workflows/hil.yml`. A later PR that changes how the board checks a
certificate, or what the harness writes to a log, and leaves the workflow
alone gets none, and security criterion 1 (no secret written to the
repository or a log) and criterion 3 (new listeners, outbound calls and shell
execution are in the spec) are judged by nobody.

After this spec the list matches those files, a test fails when a firmware
source that uses the network or TLS stack is added on a path the list does not
match, and the two places that tell authors where sensitive firmware code is
(the firmware review criterion 7 and `firmware/README.md`) agree with the
list.

**The list only grows.** Every line the list holds on `main` stays, in its
order (AC-2). What enforces the charter rule and the protected decisions (the
four documents, specs 001 and 006, the test wiring, `tools/scheduler/`,
`agents/` and `.github/` on the list; `isSensitive`, `pickProfile`,
`securityPass`, the scope gate; the security criteria and instructions) is
untouched, so this spec plans no change to how either is enforced (spec 006
AC-10, spec review criterion 7). Adding a glob for product code is the
ordinary reviewed change design section 5 allows under `agents/`; security
criteria 5 and 9 make a removal or a weakening a finding, and this spec has
neither. *(agent's call: the issue's first direction, add globs. Its second,
placing the code under directories the list already matches, is no longer
open: the code has landed, and neither `provisioning` nor `wasm` is where a
relay client belongs.)*

## 2. Out of scope

- Removing, rewording or reordering any line of `agents/sensitive-paths.txt`
  that is on `main` today, comments included.
- `tools/scheduler/src/`: `isSensitive`, `readSensitiveGlobs`, the glob
  matcher, the scope gate and the chain are unchanged. The list is data they
  already read.
- The security review criteria and instructions (`agents/profiles/security/`),
  the spec review criteria, the stage prompts, `docs/charter.md`, the top
  designs' text, `docs/process-spec.md`, and the test wiring (`AGENTS.md`, the
  root `package.json`, `pnpm-workspace.yaml`, `vitest.config.*`).
- Moving or renaming any firmware or harness file, and any change under
  `firmware/` other than the README paragraph of AC-7, under `tools/hil/` or
  under `backend/`. *(agent's call: file-name globs cover the flat files where
  they are. Moving them into `net/` and `relay/` directories would change the
  build, the host project, the static tests and the text of specs 182 and 191
  for no gain in cover; the directory globs of AC-1 are there for code written
  later.)*
- `firmware/sdkconfig.defaults*` and `firmware/main/Kconfig.projbuild` as
  sensitive paths. Spec 182 AC-1's static test
  (`tools/hil/test/firmware-net.test.ts`, itself sensitive after AC-1) fails
  when either holds a WiFi name, a password, a URL or a certificate, and
  listing them would send every PR that tunes a build setting to the security
  review. *(agent's call)*
- A secret scan in CI and a secrets criterion in the backend profile, which
  the issue mentions as absent. The issue asks for the security review to see
  these PRs; that review's criterion 1 is the check.
- A test that backend code on a sensitive subject sits in a directory the
  list matches. Spec 111 AC-2 and `backend/README.md` state that rule, and the
  one crate follows it.
- Earlier specs' section 4. Specs 106, 123, 128, 182 and 191 are built; a
  later correction of one that changes a file newly sensitive here goes by the
  correction track's rule as it stands (the corrected spec's section 4 must
  name the path, or the issue takes the spec-first track).

## 3. Acceptance criteria

Terms. *The list* is `agents/sensitive-paths.txt`; *its globs* are what
`readSensitiveGlobs` (`tools/scheduler/src/profiles/resolve.ts`) returns for
the repository's `agents/` directory; a path *is sensitive* when `isSensitive`
(`tools/scheduler/src/gates/sensitive.ts`) returns it for those globs. *The
network stack's headers* are the headers whose name, as written in an
`#include`, starts with one of `esp_wifi`, `esp_netif`, `esp_tls`,
`esp_transport`, `esp_websocket_client`, `esp_http_client`, `esp_http_server`,
`esp_https_server`, `esp_https_ota`, `esp_crt_bundle`, `lwip/`, `mbedtls/`,
`psa/`, `sys/socket.h` or `netdb.h`.

- AC-1. **The list gains seven globs.** Given the list, when it is read, then
  it holds these lines, each exactly once:
  - directly after `firmware/**/wasm/**`, in this order, a comment line saying
    that the firmware's networking and relay code follows (process-spec
    section 5: the relay), directories for code written later and file names
    for the flat files of spec 182, then
    `firmware/**/net/**`, `firmware/**/relay/**`, `firmware/**/net.*`,
    `firmware/**/relay.*`, `firmware/**/pc_net*` and `firmware/**/pc_cbor*`;
  - directly after `tools/scheduler/`, a comment line saying that the HIL
    harness runs on the rig's host and handles the rig's WiFi passphrase and
    the stub's TLS key (spec 182 AC-17), then `tools/hil/`.
- AC-2. **Nothing leaves the list.** Given the list, then every line it holds
  on `main` at 59af033, comments included, is still there, unchanged and in
  the same order; the only difference is the nine added lines of AC-1. A test
  asserts that the list's globs with the seven of AC-1 removed are, in order:
  `backend/**/auth/**`, `backend/**/sandbox/**`, `backend/**/provisioning/**`,
  `backend/**/relay/**`, `firmware/**/provisioning/**`, `firmware/**/wasm/**`,
  `tools/scheduler/`, `agents/`, `.github/`, `docs/charter.md`,
  `docs/product-spec.md`, `docs/delivery-system-design.md`,
  `docs/design-tree.md`, `specs/001-scheduler-core/spec.md`,
  `specs/006-no-human-stops/spec.md`, `AGENTS.md`, `package.json`,
  `pnpm-workspace.yaml` and `**/vitest.config.*`.
- AC-3. **The files of today are sensitive, and their neighbours are not.**
  Given the repository, when the test runs, then each of these paths exists
  and is sensitive:
  `firmware/main/net.c`, `firmware/main/net.h`, `firmware/main/relay.c`,
  `firmware/main/relay.h`, `firmware/components/panelator_core/pc_net.c`,
  `firmware/components/panelator_core/pc_net_lines.c`,
  `firmware/components/panelator_core/pc_cbor.c`,
  `firmware/components/panelator_core/include/pc_net.h`,
  `firmware/components/panelator_core/include/pc_net_lines.h`,
  `firmware/components/panelator_core/include/pc_cbor.h`,
  `tools/hil/src/net-config.ts`, `tools/hil/src/relay-stub.ts`,
  `tools/hil/src/run.ts`, `tools/hil/src/suite/network.ts`,
  `tools/hil/test/firmware-net.test.ts`, `backend/crates/relay/src/tls.rs` and
  `backend/crates/relay/src/certs.rs`;
  each of these paths exists and is not sensitive:
  `firmware/main/main.c`, `firmware/main/render.c`, `firmware/main/tasks.h`,
  `firmware/sdkconfig.defaults` and `firmware/scripts/build.sh`;
  and, of paths that need not exist, `firmware/main/net/wifi.c` and
  `firmware/components/relay/client.c` are sensitive while
  `firmware/main/subnet.c` and `firmware/main/network_stats.c` are not. The
  test checks existence itself, so a file moved or renamed fails it until the
  list and the test follow.
- AC-4. **A firmware source that uses the network stack is on the list.**
  Given every file under `firmware/` whose name ends in `.c`, `.h`, `.cc`,
  `.cpp` or `.hpp`, outside `firmware/build/` and
  `firmware/managed_components/` (what a local build leaves), when the test
  reads it, then every file with a line matching `#include` of one of the
  network stack's headers (in `"..."` or `<...>`, with any spacing after `#`
  and after `include`) is sensitive. The test also asserts that the set of
  such files contains `firmware/main/net.c` and `firmware/main/relay.c`, so it
  cannot pass by finding nothing. Its failure message names each file that is
  not sensitive and says: firmware code that uses the network or TLS stack
  sits under a directory named `net`, `relay` or `provisioning`
  (`firmware/README.md`), and the list changes only through a spec.
- AC-5. **The tests are where the list's other tests are.** Given
  `tools/scheduler/test/profiles.test.ts`, then the tests of AC-2, AC-3 and
  AC-4 are in one new `describe` block named
  `the sensitive-path list covers the firmware's networking and the HIL harness (spec 214)`,
  they read the repository's own `agents/` directory and `firmware/` tree, and
  no existing test of that file is removed or changed. Given the suite before
  the list is edited, then the AC-3 test fails on `firmware/main/net.c`.
- AC-6. **The firmware review criterion names the list.** Given
  `agents/profiles/firmware/review-criteria.md`, when it is read, then the
  last sentence of criterion 7, "A change under `firmware/**/provisioning/**`
  or `firmware/**/wasm/**` is a sensitive path and also gets the security
  review.", reads instead: "A change on a sensitive path
  (`agents/sensitive-paths.txt`: under `firmware/`, the provisioning, WASM
  host, networking and relay code; and the HIL harness, `tools/hil/`) also
  gets the security review." (line breaks may differ). Nothing else in the
  file changes. This is the amendment marked on spec 109 AC-3, whose text the
  file otherwise still follows word for word.
- AC-7. **The firmware README says where such code goes.** Given
  `firmware/README.md`, when it is read, then it has a paragraph, under a
  heading `## Sensitive paths` placed directly after the section
  `## Networking (spec 182)` and before `## Host checks`, that says in
  substance: code on a sensitive path
  (`agents/sensitive-paths.txt`) gets the security review, and a spec that
  changes it names the path in its interfaces and files section; new firmware
  code that uses WiFi, sockets, TLS, HTTP or the crypto library sits under a
  directory named `net`, `relay` or `provisioning`, which the list matches;
  the flat files `main/net.*`, `main/relay.*` and the portable `pc_net*` and
  `pc_cbor*` are matched by name; the HIL harness, `tools/hil/`, is sensitive
  as a whole; and a test (`tools/scheduler/test/profiles.test.ts`) fails when
  a source that includes a network or TLS header is on no listed path. The
  paragraph names no WiFi network, host or other value of the rig.

## 4. Interfaces and files

- `agents/sensitive-paths.txt`: the nine added lines of AC-1.
- `tools/scheduler/test/profiles.test.ts`: the `describe` block of AC-5 with
  the tests of AC-2, AC-3 and AC-4.
- `agents/profiles/firmware/review-criteria.md`: the sentence of AC-6.
- `firmware/README.md`: the paragraph of AC-7. It is not a sensitive path,
  before or after AC-1.

The first three are sensitive paths (under `agents/` and `tools/scheduler/`),
so the implementation PR gets the security review (spec 006 AC-9). No source
file changes and there is no new interface, listener, outbound call or shell
execution. The implementation PR changes no file under `tools/hil/` and none
that the new globs match, so the paths that become sensitive in that PR need
no entry here.

What the security review is asked to see (security criteria 5 and 9): the
list loses no line and no glob is narrowed (AC-2); the security criteria and
instructions, `isSensitive`, `pickProfile`, `securityPass` and the scope gate
are untouched; the firmware criterion's new sentence drops no path the old
one named, since it names the list, which still holds both globs.

What changes for later work: a spec whose implementation changes a file under
`tools/hil/` or one of the firmware files of AC-3 (or adds one on a path of
AC-1) names it in its section 4, as spec review criterion 9 and the plan
stage already require of every sensitive path, and its PR gets the security
review after the firmware review. No open issue's spec does so today: of the
issues that carry a `Spec:` line (#437, #462, #464, #850), none changes a
file under `firmware/` or `tools/hil/`.

## 5. Verification

- `pnpm test` from the repository root passes, including the design-tree
  check for this spec's `Parent:` line and Children entry and the new
  `describe` block of AC-5.
- `git diff --name-only origin/main` on the implementation branch lists only
  the four files of section 4.
- `git diff origin/main -- agents/sensitive-paths.txt` shows nine added lines
  and no removed line (AC-1, AC-2).
- Check of AC-5, once, by the implementer, reported in the PR body: with the
  test written and the list not yet edited, the AC-3 test fails naming
  `firmware/main/net.c`; and with the line `firmware/**/relay.*` temporarily
  removed from the edited list, the AC-4 test fails naming
  `firmware/main/relay.c`. Both states are undone before commit.
- `grep -n "sensitive-paths.txt" agents/profiles/firmware/review-criteria.md
  firmware/README.md` finds a line in each (AC-6, AC-7).

## 6. Open decisions

None.
