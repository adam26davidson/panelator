//! Uploads, applied frames and the list of files to delete (spec 349 AC-7, AC-8, AC-10, AC-15).
//! The store records keys; the server deletes files.

use panelator_wire::{Panel, ScreenConfig};
use sqlx::types::Json;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::{BoardKey, Result, Store, StoreError, revision, to_i32};

/// A board holds at most this many uploads (AC-8).
pub const MAX_UPLOADS: i64 = 32;
/// A board's uploads' files together are at most this many bytes (AC-8).
pub const MAX_UPLOAD_BYTES: i64 = 67_108_864;

/// An upload.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AssetRow {
    /// Its id.
    pub id: Uuid,
    /// The board's id.
    pub board_id: Uuid,
    /// The name the owner gave it.
    pub name: String,
    /// `png`, `jpeg` or `gif`.
    pub format: String,
    /// The picture's width.
    pub width: u32,
    /// The picture's height.
    pub height: u32,
    /// The number of frames.
    pub frames: u32,
    /// The delays: empty for one frame.
    pub delays_ms: Vec<u32>,
    /// The file's size.
    pub file_bytes: i64,
    /// The file's storage key.
    pub key: String,
    /// When it was uploaded.
    pub created_at: OffsetDateTime,
}

/// An upload to record.
#[derive(Clone, Debug)]
pub struct NewAsset {
    /// Its id.
    pub id: Uuid,
    /// The name the owner gave it.
    pub name: String,
    /// `png`, `jpeg` or `gif`.
    pub format: String,
    /// The picture's width.
    pub width: u32,
    /// The picture's height.
    pub height: u32,
    /// The number of frames.
    pub frames: u32,
    /// The delays.
    pub delays_ms: Vec<u32>,
    /// The file's size.
    pub file_bytes: i64,
    /// The key, reserved with [`Store::reserve_key`] before the file was written.
    pub key: String,
}

/// The frames of a board's applied screen.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FramesRow {
    /// Their name.
    pub name: String,
    /// The upload they come from.
    pub asset_id: Uuid,
    /// A frame's width.
    pub width: u32,
    /// A frame's height.
    pub height: u32,
    /// The number of frames.
    pub frames: u32,
    /// Their size in bytes.
    pub bytes: u32,
    /// The SHA-256 of their bytes.
    pub sha256: [u8; 32],
    /// The storage key.
    pub key: String,
}

/// What an apply writes for one frames name: `key` is `None` for frames already applied, which are
/// kept as they are.
#[derive(Clone, Debug)]
pub struct FramesWrite {
    /// The row, with the key of the new file or, for kept frames, the existing key.
    pub row: FramesRow,
    /// Whether the file was made for this apply (its key is taken off the list).
    pub new: bool,
}

/// The config pushed to a board with the frames it names, in the screen's order.
#[derive(Clone, Debug, PartialEq)]
pub struct ResolvedApplied {
    /// The config with each image reference replaced by its frames.
    pub config: ScreenConfig,
    /// The frames it names, each once, in the order the screen names them.
    pub frames: Vec<FramesRow>,
}

/// A board's uploads with whether each is applied, and what the applied frames use.
#[derive(Clone, Debug)]
pub struct AssetListRow {
    /// The uploads by name, then creation, each with whether the applied screen names it.
    pub assets: Vec<(AssetRow, bool)>,
    /// The applied frames' bytes together.
    pub used_bytes: i64,
}

fn u32_of(v: i32) -> u32 {
    u32::try_from(v).unwrap_or(0)
}

struct RawAsset {
    id: Uuid,
    board_id: Uuid,
    name: String,
    format: String,
    width: i32,
    height: i32,
    frames: i32,
    delays_ms: Vec<i32>,
    file_bytes: i64,
    key: String,
    created_at: OffsetDateTime,
}

impl From<RawAsset> for AssetRow {
    fn from(r: RawAsset) -> Self {
        Self {
            id: r.id,
            board_id: r.board_id,
            name: r.name,
            format: r.format,
            width: u32_of(r.width),
            height: u32_of(r.height),
            frames: u32_of(r.frames),
            delays_ms: r.delays_ms.into_iter().map(u32_of).collect(),
            file_bytes: r.file_bytes,
            key: r.key,
            created_at: r.created_at,
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn frames_row(
    name: String,
    asset_id: Uuid,
    width: i32,
    height: i32,
    frames: i32,
    bytes: i32,
    sha256: Vec<u8>,
    key: String,
) -> FramesRow {
    FramesRow {
        name,
        asset_id,
        width: u32_of(width),
        height: u32_of(height),
        frames: u32_of(frames),
        bytes: u32_of(bytes),
        sha256: sha256.try_into().unwrap_or([0; 32]),
        key,
    }
}

/// The keys this transaction has made due.
pub(crate) async fn own_keys(tx: &mut sqlx::PgConnection) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar!(
        r#"SELECT key AS "key!" FROM asset_trash WHERE txid = txid_current() ORDER BY key"#
    )
    .fetch_all(tx)
    .await?)
}

impl Store {
    /// Lists `key` to be deleted an hour from now, before its file is written.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn reserve_key(&self, key: &str) -> Result<()> {
        sqlx::query!(
            "INSERT INTO asset_trash (key, due_at) VALUES ($1, now() + interval '1 hour')
             ON CONFLICT (key) DO NOTHING",
            key
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Makes the listed `keys` due at once; returns those that were still listed.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn make_due(&self, keys: &[String]) -> Result<Vec<String>> {
        Ok(sqlx::query_scalar!(
            "UPDATE asset_trash SET due_at = now(), txid = NULL WHERE key = ANY($1) RETURNING key",
            keys
        )
        .fetch_all(&self.pool)
        .await?)
    }

    /// Up to `limit` listed keys that are due, in key order, after `after`.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn due_keys(&self, after: Option<&str>, limit: i64) -> Result<Vec<String>> {
        Ok(sqlx::query_scalar!(
            r#"SELECT key AS "key!" FROM asset_trash
               WHERE due_at <= now() AND ($1::text IS NULL OR key > $1)
               ORDER BY key LIMIT $2"#,
            after,
            limit
        )
        .fetch_all(&self.pool)
        .await?)
    }

    /// Takes `keys` off the list once their files are deleted.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn remove_keys(&self, keys: &[String]) -> Result<()> {
        sqlx::query!("DELETE FROM asset_trash WHERE key = ANY($1)", keys)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Records an upload of `board`, taking its key off the list, in one transaction that decides
    /// the library limits with the board's row locked.
    ///
    /// # Errors
    /// [`StoreError::NotFound`], [`StoreError::LibraryFull`], or the database's failure.
    pub async fn record_upload(&self, board: Uuid, new: &NewAsset) -> Result<AssetRow> {
        let mut tx = self.pool.begin().await?;
        sqlx::query_scalar!("SELECT id FROM boards WHERE id = $1 FOR UPDATE", board)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StoreError::NotFound)?;
        let used = sqlx::query!(
            r#"SELECT count(*) AS "count!", COALESCE(sum(file_bytes), 0)::bigint AS "bytes!"
               FROM assets WHERE board_id = $1"#,
            board
        )
        .fetch_one(&mut *tx)
        .await?;
        if used.count >= MAX_UPLOADS || used.bytes + new.file_bytes > MAX_UPLOAD_BYTES {
            return Err(StoreError::LibraryFull);
        }
        let delays: Vec<i32> = new.delays_ms.iter().map(|d| to_i32(*d)).collect();
        let r = sqlx::query_as!(
            RawAsset,
            r#"INSERT INTO assets (id, board_id, name, format, width, height, frames, delays_ms,
                                   file_bytes, key)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
               RETURNING id, board_id, name, format, width, height, frames, delays_ms, file_bytes,
                         key, created_at"#,
            new.id,
            board,
            new.name,
            new.format,
            to_i32(new.width),
            to_i32(new.height),
            to_i32(new.frames),
            &delays,
            new.file_bytes,
            new.key,
        )
        .fetch_one(&mut *tx)
        .await?;
        sqlx::query!("DELETE FROM asset_trash WHERE key = $1", new.key)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        self.commit_error()?;
        Ok(r.into())
    }

    /// A board's uploads by name, then creation, and its budget's use.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] for an unknown board, or the database's failure.
    pub async fn asset_list(&self, board: Uuid) -> Result<AssetListRow> {
        sqlx::query_scalar!("SELECT id FROM boards WHERE id = $1", board)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(StoreError::NotFound)?;
        let rows = sqlx::query!(
            r#"SELECT a.id, a.board_id, a.name, a.format, a.width, a.height, a.frames,
                      a.delays_ms, a.file_bytes, a.key, a.created_at,
                      EXISTS (SELECT 1 FROM applied_frames f
                              WHERE f.board_id = a.board_id AND f.asset_id = a.id) AS "applied!"
               FROM assets a WHERE a.board_id = $1 ORDER BY a.name, a.created_at, a.id"#,
            board
        )
        .fetch_all(&self.pool)
        .await?;
        let used_bytes = sqlx::query_scalar!(
            r#"SELECT COALESCE(sum(bytes), 0)::bigint AS "bytes!" FROM applied_frames
               WHERE board_id = $1"#,
            board
        )
        .fetch_one(&self.pool)
        .await?;
        Ok(AssetListRow {
            assets: rows
                .into_iter()
                .map(|r| {
                    (
                        AssetRow::from(RawAsset {
                            id: r.id,
                            board_id: r.board_id,
                            name: r.name,
                            format: r.format,
                            width: r.width,
                            height: r.height,
                            frames: r.frames,
                            delays_ms: r.delays_ms,
                            file_bytes: r.file_bytes,
                            key: r.key,
                            created_at: r.created_at,
                        }),
                        r.applied,
                    )
                })
                .collect(),
            used_bytes,
        })
    }

    /// One upload of a board.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] (also for another board's upload), or the database's failure.
    pub async fn asset(&self, board: Uuid, id: Uuid) -> Result<AssetRow> {
        let r = sqlx::query_as!(
            RawAsset,
            "SELECT id, board_id, name, format, width, height, frames, delays_ms, file_bytes, key,
                    created_at
             FROM assets WHERE id = $1 AND board_id = $2",
            id,
            board
        )
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::NotFound)?;
        Ok(r.into())
    }

    /// Deletes an upload unless the applied screen names it; returns the keys made due.
    ///
    /// # Errors
    /// [`StoreError::NotFound`], [`StoreError::InUse`], or the database's failure.
    pub async fn delete_asset(&self, board: Uuid, id: Uuid) -> Result<Vec<String>> {
        let mut tx = self.pool.begin().await?;
        sqlx::query_scalar!("SELECT id FROM boards WHERE id = $1 FOR UPDATE", board)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StoreError::NotFound)?;
        let in_use = sqlx::query_scalar!(
            r#"SELECT EXISTS (SELECT 1 FROM applied_frames WHERE board_id = $1 AND asset_id = $2) AS "e!""#,
            board,
            id
        )
        .fetch_one(&mut *tx)
        .await?;
        if in_use {
            return Err(StoreError::InUse);
        }
        let done = sqlx::query!(
            "DELETE FROM assets WHERE id = $1 AND board_id = $2",
            id,
            board
        )
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(StoreError::NotFound);
        }
        let keys = own_keys(&mut tx).await?;
        tx.commit().await?;
        Ok(keys)
    }

    /// The frames of a board's applied screen, in the screen's order.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn applied_frames(&self, board: Uuid) -> Result<Vec<FramesRow>> {
        let mut conn = self.pool.acquire().await?;
        Self::applied_frames_on(&mut conn, board).await
    }

    /// [`Self::applied_frames`] on a connection the caller holds, so that it can read in the
    /// transaction that read the resolved config.
    pub(crate) async fn applied_frames_on(
        conn: &mut sqlx::PgConnection,
        board: Uuid,
    ) -> Result<Vec<FramesRow>> {
        let rows = sqlx::query!(
            "SELECT name, asset_id, width, height, frames, bytes, sha256, key
             FROM applied_frames WHERE board_id = $1 ORDER BY position",
            board
        )
        .fetch_all(&mut *conn)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                frames_row(
                    r.name, r.asset_id, r.width, r.height, r.frames, r.bytes, r.sha256, r.key,
                )
            })
            .collect())
    }

    /// One applied frames of the board with `key`, by name.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn applied_frames_of_key(
        &self,
        key: &BoardKey,
        name: &str,
    ) -> Result<Option<FramesRow>> {
        let r = sqlx::query!(
            "SELECT f.name, f.asset_id, f.width, f.height, f.frames, f.bytes, f.sha256, f.key
             FROM applied_frames f JOIN boards b ON b.id = f.board_id
             WHERE b.public_key = $1 AND f.name = $2",
            key.as_slice(),
            name
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(r.map(|r| {
            frames_row(
                r.name, r.asset_id, r.width, r.height, r.frames, r.bytes, r.sha256, r.key,
            )
        }))
    }

    /// Applies a screen, with the resolved config and exactly the frames it names, in one
    /// transaction that takes the board's row before the screen's (AC-15). Returns the time of the
    /// apply and the keys the transaction made due.
    ///
    /// # Errors
    /// [`StoreError::NotFound`], [`StoreError::Stale`], [`StoreError::PanelChanged`],
    /// [`StoreError::AssetGone`] when an upload named is gone, [`StoreError::FramesChanged`] when
    /// frames meant to be kept are no longer applied, or the database's failure.
    #[allow(clippy::too_many_lines)] // one transaction, read in order
    pub async fn apply_resolved(
        &self,
        board: Uuid,
        screen: Uuid,
        expected: u32,
        panel: &Panel,
        resolved: &ScreenConfig,
        frames: &[FramesWrite],
    ) -> Result<(OffsetDateTime, Vec<String>)> {
        let mut tx = self.pool.begin().await?;
        sqlx::query_scalar!("SELECT id FROM boards WHERE id = $1 FOR UPDATE", board)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StoreError::NotFound)?;
        let current = sqlx::query_scalar!(
            "SELECT revision FROM screens WHERE id = $1 AND board_id = $2 FOR UPDATE",
            screen,
            board
        )
        .fetch_optional(&mut *tx)
        .await?
        .map(revision)
        .ok_or(StoreError::NotFound)?;
        if current != expected {
            return Err(StoreError::Stale(current));
        }
        for f in frames {
            let have = sqlx::query_scalar!(
                r#"SELECT EXISTS (SELECT 1 FROM assets WHERE id = $1 AND board_id = $2) AS "e!""#,
                f.row.asset_id,
                board
            )
            .fetch_one(&mut *tx)
            .await?;
            if !have {
                return Err(StoreError::AssetGone(f.row.asset_id));
            }
        }
        let applied = sqlx::query_scalar!(
            r#"UPDATE boards AS b
               SET applied_config = s.config, applied_resolved = $6, applied_at = now(),
                   applied_screen_id = s.id
               FROM screens AS s
               WHERE b.id = $1 AND s.id = $2 AND s.board_id = b.id AND s.revision = $3
                 AND b.width = $4 AND b.height = $5
               RETURNING b.applied_at AS "applied_at!""#,
            board,
            screen,
            to_i32(expected),
            i32::from(panel.width),
            i32::from(panel.height),
            Json(resolved) as _,
        )
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(StoreError::PanelChanged)?;
        let names: Vec<String> = frames.iter().map(|f| f.row.name.clone()).collect();
        sqlx::query!(
            "DELETE FROM applied_frames WHERE board_id = $1 AND name <> ALL($2::text[])",
            board,
            &names
        )
        .execute(&mut *tx)
        .await?;
        for (position, f) in frames.iter().enumerate() {
            let position = to_i32(u32::try_from(position).unwrap_or(0));
            if f.new {
                // A new file replaces rows of the same name: the old file's key is listed.
                sqlx::query!(
                    "DELETE FROM applied_frames WHERE board_id = $1 AND name = $2",
                    board,
                    f.row.name
                )
                .execute(&mut *tx)
                .await?;
                sqlx::query!(
                    "INSERT INTO applied_frames
                       (board_id, name, position, asset_id, width, height, frames, bytes, sha256, key)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
                    board,
                    f.row.name,
                    position,
                    f.row.asset_id,
                    to_i32(f.row.width),
                    to_i32(f.row.height),
                    to_i32(f.row.frames),
                    to_i32(f.row.bytes),
                    f.row.sha256.as_slice(),
                    f.row.key,
                )
                .execute(&mut *tx)
                .await?;
                sqlx::query!("DELETE FROM asset_trash WHERE key = $1", f.row.key)
                    .execute(&mut *tx)
                    .await?;
            } else {
                let moved = sqlx::query!(
                    "UPDATE applied_frames SET position = $3 WHERE board_id = $1 AND name = $2 AND key = $4",
                    board,
                    f.row.name,
                    position,
                    f.row.key
                )
                .execute(&mut *tx)
                .await?;
                if moved.rows_affected() == 0 {
                    return Err(StoreError::FramesChanged);
                }
            }
        }
        let keys = own_keys(&mut tx).await?;
        tx.commit().await?;
        self.commit_error()?;
        Ok((applied, keys))
    }
}
