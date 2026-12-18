# 0023. The pull request of spec 294 carries the correction of the portal's HTTP open hook

Status: accepted
Date: 2026-12-18
Decided by: the fix stage of issue #1221 (delivery-system design section 3:
a decision with one clearly right answer, recorded with its reasoning).
Concerns [specs/294-portal-accepts-a-client/spec.md](../../specs/294-portal-accepts-a-client/spec.md)
AC-3 and AC-9, and [specs/235-firmware-provisioning/spec.md](../../specs/235-firmware-provisioning/spec.md) AC-7.

## Context

Spec 294 AC-3 corrects the internal RAM the firmware leaves free with the
portal up, and its last paragraph says that any other defect the work meets
is a finding and is not corrected there. Its AC-3 (b) asks that the HTTP
server answers the rig's client as spec 235 AC-7 says, and its AC-9 asks
that the pull request's `hil` run passes with `portal-join` passing.

With the memory setting of AC-3 (`SPIRAM_MALLOC_ALWAYSINTERNAL=0`) the
access point takes the join and gives the client an address, with 8704
bytes of internal RAM free in one block and no refused allocation. The page
still does not answer: three `hil` runs in a row logged
`httpd: httpd_accept_conn: session creation failed` for each request. The
cause is not memory. `on_open` in `firmware/main/provisioning/portal.c`
read the accepted socket's local address as a `struct sockaddr_in`. With
IPv6 in lwIP (ESP-IDF's default, which the image keeps) the HTTP server
listens on a dual-stack `PF_INET6` socket, `getsockname` gives the
IPv4-mapped form of the address, and the four bytes read as the IPv4
address are the flow label, zero. The comparison with 192.168.4.1 never
held, so the hook refused every connection. No client reached the HTTP
server on the rig before spec 294, so nothing showed it.

Two fix runs recorded this as a finding and returned the head unchanged,
as AC-3's last paragraph asks. No issue corrects the hook on `main`, the
required `hil` check of the pull request cannot pass until one does, and
each further fix run meets the same failure.

## Decision

The pull request of issue #1221 corrects `on_open`: it reads the local
address into a `struct sockaddr_storage` and serves the connection when the
address is 192.168.4.1 in either form (`AF_INET`, or `AF_INET6` with the
IPv4-mapped prefix). Nothing else of the portal changes. This is the one
exception to AC-3's last paragraph; every other defect the work meets stays
a finding.

## Reasons

- Spec 294's own criteria cannot hold together without it: AC-3 (b) and
  AC-9 ask for an answered page in this pull request, and the hook refuses
  every connection whatever the memory.
- The rule it sets aside exists to keep the work from growing into
  unrelated corrections. This one is a few lines in a file spec 294 section 4
  already names (`firmware/main/provisioning/`), on a sensitive path, so
  the security review reads it. It makes the build do what spec 235 AC-7
  already asks (the correction track's kind 4) and changes no sentence of
  spec 235 and nothing a person setting up a board sees.
- The hook keeps its purpose: a connection whose local address is not the
  access point's is still refused, in both address forms.
- The alternative, a separate correction issue for spec 235 with this pull
  request waiting on it, gives the same lines on `main` after more runs of
  the rig and of the pipeline, and until then the rescue of this issue
  fails for a cause already known.

## Consequences

`portal-join` judges the correction on the rig: its two requests pass only
when the hook accepts the client. A later change that turns IPv6 off in
lwIP still works, since the hook reads the plain IPv4 form too. Spec 294's
text is unchanged; a reader of AC-3's last paragraph is pointed here by the
dev-log and the pull request's description.
