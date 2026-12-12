-- Accounts, their logins and sessions (spec 231 AC-2). A migration that has merged to main is
-- never edited: a change is a new file. No table holds a provider's token, a password or a token
-- in clear: tokens are kept as their SHA-256 digests.
--
-- Every later column named `account_id` (or ending in `_account_id`) must reference accounts with
-- ON DELETE CASCADE (spec 231 AC-14; a test in crates/screens/tests/accounts.rs checks it).

CREATE TABLE accounts (
    id            UUID PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE CHECK (octet_length(email) <= 254 AND email = lower(email)),
    created_at    TIMESTAMPTZ NOT NULL,
    last_login_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE login_identities (
    account_id UUID NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    provider   TEXT NOT NULL CHECK (provider IN ('google', 'github')),
    subject    TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 255),
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (provider, subject)
);

CREATE INDEX login_identities_account_idx ON login_identities (account_id);

CREATE TABLE sessions (
    id           UUID PRIMARY KEY,
    account_id   UUID NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    token_hash   BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    created_at   TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL,
    expires_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX sessions_account_idx ON sessions (account_id);

CREATE TABLE login_links (
    id         UUID PRIMARY KEY,
    email      TEXT NOT NULL,
    token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ
);

CREATE INDEX login_links_email_idx ON login_links (email, created_at);

CREATE TABLE oauth_attempts (
    id            UUID PRIMARY KEY,
    provider      TEXT NOT NULL CHECK (provider IN ('google', 'github')),
    state_hash    BYTEA NOT NULL UNIQUE CHECK (octet_length(state_hash) = 32),
    pkce_verifier TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL,
    expires_at    TIMESTAMPTZ NOT NULL
);
