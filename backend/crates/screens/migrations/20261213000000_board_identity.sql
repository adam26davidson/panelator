-- Board identity and claiming (spec 232 AC-3). A migration that has merged to main is never
-- edited: a change is a new file.
--
-- No board of milestone 2 has a key or an owner, so none could connect or be claimed again: their
-- rows (and, by the cascade, their screens) go.
DELETE FROM boards;

ALTER TABLE boards
    ADD COLUMN public_key BYTEA NOT NULL CHECK (octet_length(public_key) = 65),
    ADD COLUMN account_id UUID REFERENCES accounts (id) ON DELETE CASCADE,
    ADD COLUMN claimed_at TIMESTAMPTZ,
    ADD CONSTRAINT boards_public_key_key UNIQUE (public_key),
    ALTER COLUMN name DROP NOT NULL,
    DROP CONSTRAINT boards_name_key,
    DROP CONSTRAINT boards_name_check,
    ADD CONSTRAINT boards_claim_check CHECK (
        (account_id IS NULL) = (name IS NULL) AND (account_id IS NULL) = (claimed_at IS NULL)
    ),
    ADD CONSTRAINT boards_name_rule CHECK (
        name IS NULL
        OR (octet_length(name) BETWEEN 1 AND 32 AND name ~ '^[ -~]+$' AND name !~ '^ ' AND name !~ ' $')
    ),
    ADD CONSTRAINT boards_account_name_key UNIQUE (account_id, name);

CREATE INDEX boards_account_idx ON boards (account_id);

-- A released key, kept until its board has been sent `factory_reset`. It holds no account id.
CREATE TABLE released_keys (
    public_key    BYTEA PRIMARY KEY CHECK (octet_length(public_key) = 65),
    released_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    reset_sent_at TIMESTAMPTZ
);
