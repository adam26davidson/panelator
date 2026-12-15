# 246. End-to-end on the rig: provision, claim, push a screen, see the frame (split)

Issue #446 asked for one test on the rig from a factory reset to the frame.
Spec 246 was written, revised and built twice (pull requests #1161 and
#1181, closed unmerged). Each build stopped where the laptop joins the
board's setup access point, which does not answer, and the spec gave its
build neither the means to say why nor the right to correct it. The work is
therefore three parts in order, so this directory holds no `spec.md`; its
number is not reused.

- Design: [docs/designs/hil-provision-claim-push.md](../../docs/designs/hil-provision-claim-push.md).
  Its section 2 is what the runs on the rig showed, with the maintainer's
  two answers on the rig; section 4 names the three parts.
- Children, in this order: `hil-portal-screen`, `portal-accepts-a-client`,
  `hil-claim-push-frame`.
- The spec's last text is `git show efd4c043:specs/246-hil-provision-claim-push/spec.md`;
  the children take over its criteria and the diff of pull request #1181.
- The two marks on [spec 235](../235-firmware-provisioning/spec.md) AC-6 and
  AC-14 still name spec 246 AC-3 (the frame dump). The spec PR of
  `hil-portal-screen`, which carries the frame dump, rewrites them to name
  its own criterion.

The scheduler files one issue per planned child when the design merges
(spec 031) and closes issue #446; the work continues in those issues.
