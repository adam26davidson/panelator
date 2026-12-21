-- Image assets (spec 349 AC-7). A migration that has merged to main is never edited: a change is a
-- new file.

-- An upload: the file as sent, kept in the asset storage under `key`.
CREATE TABLE assets (
    id         UUID PRIMARY KEY,
    board_id   UUID NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    name       TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
    format     TEXT NOT NULL CHECK (format IN ('png', 'jpeg', 'gif')),
    width      INTEGER NOT NULL CHECK (width BETWEEN 1 AND 8192),
    height     INTEGER NOT NULL CHECK (height BETWEEN 1 AND 8192),
    frames     INTEGER NOT NULL CHECK (frames BETWEEN 1 AND 512),
    delays_ms  INTEGER[] NOT NULL DEFAULT '{}',
    file_bytes BIGINT NOT NULL CHECK (file_bytes > 0),
    key        TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX assets_board_idx ON assets (board_id, name, created_at);

-- The frames of a board's applied screen: one row for each distinct name, in the order the screen
-- names them (`position`).
CREATE TABLE applied_frames (
    board_id UUID NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    name     TEXT NOT NULL CHECK (octet_length(name) BETWEEN 1 AND 64),
    position INTEGER NOT NULL,
    asset_id UUID NOT NULL,
    width    INTEGER NOT NULL CHECK (width BETWEEN 1 AND 4096),
    height   INTEGER NOT NULL CHECK (height BETWEEN 1 AND 4096),
    frames   INTEGER NOT NULL CHECK (frames BETWEEN 1 AND 512),
    bytes    INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 3000000),
    sha256   BYTEA NOT NULL CHECK (octet_length(sha256) = 32),
    key      TEXT NOT NULL UNIQUE,
    PRIMARY KEY (board_id, name)
);
CREATE INDEX applied_frames_asset_idx ON applied_frames (board_id, asset_id);

-- The applied config with each image reference replaced by its frames: what the board is pushed.
-- `applied_config` stays as written.
ALTER TABLE boards ADD COLUMN applied_resolved JSONB;

-- The files to delete, each with the time it may be deleted. A key is listed before its file is
-- written (an hour ahead) and taken off in the transaction that records it. `txid` is the
-- transaction that last made the key due, so that a request can find its own keys.
CREATE TABLE asset_trash (
    key    TEXT PRIMARY KEY,
    due_at TIMESTAMPTZ NOT NULL,
    txid   BIGINT
);
CREATE INDEX asset_trash_due_idx ON asset_trash (due_at);

-- Whatever deletes an upload's or frames' row, a cascade included, lists its key, due at once.
CREATE FUNCTION asset_key_to_trash() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO asset_trash (key, due_at, txid) VALUES (OLD.key, now(), txid_current())
    ON CONFLICT (key) DO UPDATE SET due_at = now(), txid = txid_current();
    RETURN OLD;
END
$$;
CREATE TRIGGER assets_to_trash AFTER DELETE ON assets
    FOR EACH ROW EXECUTE FUNCTION asset_key_to_trash();
CREATE TRIGGER applied_frames_to_trash AFTER DELETE ON applied_frames
    FOR EACH ROW EXECUTE FUNCTION asset_key_to_trash();
