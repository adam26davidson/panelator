//! The S3 store.

use std::time::Duration;

use async_trait::async_trait;
use bytes::Bytes;
use object_store::aws::{AmazonS3, AmazonS3Builder};
use object_store::path::Path;
use object_store::{ObjectStoreExt, PutPayload, RetryConfig};

use crate::{AssetStore, StoreError, is_key};

/// How long one S3 call may take, retries included.
const CALL: Duration = Duration::from_secs(20);

/// Where the bucket is.
#[derive(Clone)]
pub struct S3Config {
    /// The bucket's name.
    pub bucket: String,
    /// Its region.
    pub region: String,
    /// Another S3 server, for example `MinIO`; optional.
    pub endpoint: Option<String>,
    /// Credentials given outright (tests); otherwise AWS's standard environment variables or the
    /// instance's role are used.
    pub credentials: Option<(String, String)>,
}

// Not derived: the credentials must never reach a log.
impl std::fmt::Debug for S3Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("S3Config")
            .field("bucket", &self.bucket)
            .field("region", &self.region)
            .finish_non_exhaustive()
    }
}

/// Files in a bucket, one object per key.
pub struct S3Store {
    client: AmazonS3,
}

impl S3Store {
    /// A store for `config`.
    ///
    /// # Errors
    /// The configuration is refused.
    pub fn new(config: &S3Config) -> Result<Self, StoreError> {
        let mut builder = AmazonS3Builder::from_env()
            .with_bucket_name(&config.bucket)
            .with_region(&config.region)
            .with_retry(RetryConfig {
                max_retries: 2,
                retry_timeout: Duration::from_secs(15),
                ..RetryConfig::default()
            });
        if let Some(endpoint) = &config.endpoint {
            builder = builder.with_endpoint(endpoint);
            if endpoint.starts_with("http://") {
                builder = builder.with_allow_http(true);
            }
        }
        if let Some((id, secret)) = &config.credentials {
            builder = builder
                .with_access_key_id(id)
                .with_secret_access_key(secret);
        }
        let client = builder
            .build()
            .map_err(|_| StoreError::Failed("the S3 configuration is refused".into()))?;
        Ok(Self { client })
    }
}

fn path(key: &str) -> Result<Path, StoreError> {
    if is_key(key) {
        Ok(Path::from(key))
    } else {
        Err(StoreError::BadKey)
    }
}

async fn bounded<T>(
    call: impl Future<Output = Result<T, object_store::Error>>,
) -> Result<T, StoreError> {
    match tokio::time::timeout(CALL, call).await {
        Err(_) => Err(StoreError::Failed("the S3 call timed out".into())),
        Ok(Err(object_store::Error::NotFound { .. })) => Err(StoreError::NotFound),
        // The message of the error is left out: it may name the request's URL.
        Ok(Err(_)) => Err(StoreError::Failed("the S3 call failed".into())),
        Ok(Ok(v)) => Ok(v),
    }
}

#[async_trait]
impl AssetStore for S3Store {
    async fn put(&self, key: &str, bytes: Bytes) -> Result<(), StoreError> {
        let path = path(key)?;
        bounded(self.client.put(&path, PutPayload::from_bytes(bytes))).await?;
        Ok(())
    }

    async fn read_range(&self, key: &str, start: u64, len: u64) -> Result<Bytes, StoreError> {
        let path = path(key)?;
        bounded(
            self.client
                .get_range(&path, start..start.saturating_add(len)),
        )
        .await
    }

    async fn delete(&self, key: &str) -> Result<(), StoreError> {
        let path = path(key)?;
        match bounded(self.client.delete(&path)).await {
            Ok(()) | Err(StoreError::NotFound) => Ok(()),
            Err(e) => Err(e),
        }
    }
}
