# 0031. A board is its P-256 key, proved by signing the relay's challenge, and is claimed by an eight-symbol code

Status: accepted
Date: 2026-12-12
Decided by: the spec stage of issue #443 (delivery-system design section 3:
a large decision with one clearly right answer, recorded with its
reasoning). Carried by
[specs/232-board-identity-and-claiming/spec.md](../../specs/232-board-identity-and-claiming/spec.md).

## Context

Product spec 4 fixes the shape of board identity: on first boot the board
generates a keypair in NVS and authenticates with it, no secret is in the
firmware, claiming binds the key to an account by a short code shown on the
panel, and re-claiming needs a factory reset that wipes the key. It leaves
open the key's algorithm, how the board proves it holds the key, and the
code's form. Each is costly to change once boards are in people's homes
(milestone 5 on): the key lives in every board's NVS and the proof is part
of the relay protocol every released firmware speaks.

What constrains the choice:

- The board is an ESP32-S3 on ESP-IDF, whose TLS is mbedTLS. mbedTLS signs
  ECDSA over P-256 and has no EdDSA; Ed25519 would need another library in
  the image (libsodium or a port).
- The backend already has `ring` in its tree through rustls, which verifies
  both P-256 ECDSA and Ed25519.
- A self-hoster may run the backend behind a TLS-terminating proxy (spec
  217 AC-6), and the hosted instance may put CloudFront in front of it
  (product spec 5.4).
- The milestone-2 board (spec 224) and the relay stub, which is the HIL
  rig's peer, open every connection with a `hello`, and the board skips a
  message type it does not know.

## Decision

1. **The key is ECDSA over P-256** (SEC1 uncompressed point, 65 bytes),
   signatures with SHA-256 as `r` then `s`, 32 bytes each; the verifier
   accepts `s` in either half, since mbedTLS does not normalise it.
2. **The proof is in the relay protocol.** After the board's hello the
   backend sends `challenge` with 32 fresh random bytes; the board answers
   `auth` with its public key and a signature over the ASCII text
   `panelator-relay-auth-v1`, a zero byte and the nonce. A connection that
   fails is closed before the store is touched.
3. **Binary values travel as base64url text** in the CBOR messages, as no
   relay message carries a byte string yet.
4. **The claim code is 8 symbols of Crockford's base32 alphabet** shown as
   `XXXX-XXXX`, random per connection, valid only while that connection is
   open and the board unclaimed, kept in memory only; a wrong code costs an
   account one of 10 tries an hour.
5. **Release keeps the key, not the board.** A factory reset from the web
   and delete-account delete the board's data and keep its public key, with
   no link to an account, so that the backend tells the board to wipe
   itself when it connects with that key, and never gives that key a code.

## Alternatives considered

- **Ed25519.** Smaller keys and simpler signatures, and `ring` verifies it,
  but the board would carry a second crypto library for one signature per
  connection, when the mbedTLS it already links does P-256.
- **A TLS client certificate** made from the board's key, the backend
  accepting any self-signed certificate and taking its key as the identity.
  No message would change, but a TLS-terminating proxy ends the TLS session
  and the backend never sees the certificate; forwarding it in a header
  would make the proxy part of the trust and differ per proxy.
- **The challenge before the hello**, saving a round trip. The stub and the
  board of spec 224 expect to speak first; changing the order would change
  both and the HIL suite before `firmware-provisioning` exists.
- **A signed timestamp in the hello**, with no round trip. The board learns
  the time from the relay (ADR 0028), so it has none to sign on its first
  connection.
- **A six-digit code.** Easier to type, but 20 bits leave a real chance
  that someone guessing at the limit claims one of many waiting boards; 40
  bits do not, and the Crockford alphabet keeps eight symbols easy to read
  off a panel.
- **Deleting the key at release.** The board, offline at its release, would
  come back unclaimed with its old key and be shown a code, so the owner's
  release would not wipe it, against product spec 4.

## Consequences

- `firmware-provisioning` keeps a P-256 private key in NVS, answers the
  challenge with mbedTLS, shows the code and the name, and wipes itself on
  `factory_reset`.
- The board's identity survives any proxy in front of the backend.
- The released keys are a small table with no personal data; rows whose
  reset was sent are deleted after 30 days.
- A new form of the proof changes the signed text's version and adds a
  message; the old form stays readable while released firmware uses it
  (design section 6, "From milestone 5 on, `main` is what runs").
