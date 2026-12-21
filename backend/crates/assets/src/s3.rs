//! Objects in an S3 bucket.

use std::ops::Range;
use std::time::Duration;

use async_trait::async_trait;
use object_store::aws::{AmazonS3, AmazonS3Builder};
use object_store::path::Path;
use object_store::{ObjectStoreExt, PutPayload, RetryConfig};

use crate::{AssetStore, StoreError};

/// Which bucket, and where.
#[derive(Clone, Default)]
pub struct S3Config {
    /// The bucket.
    pub bucket: String,
    /// Its region.
    pub region: String,
    /// Another S3 server's URL; `http` is allowed.
    pub endpoint: Option<String>,
    /// An access key id and secret, in place of those of the environment or the instance's role.
    pub keys: Option<(String, String)>,
}

/// A store in an S3 bucket. Its `Debug` form holds no credential.
pub struct S3Store {
    bucket: AmazonS3,
    name: String,
}

impl std::fmt::Debug for S3Store {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "S3Store({})", self.name)
    }
}

fn error(what: &str, e: &object_store::Error) -> StoreError {
    StoreError(format!("{what}: {e}"))
}

impl S3Store {
    /// A store of the bucket `config` names. No request is made.
    ///
    /// # Errors
    /// The configuration is not usable.
    pub fn new(config: S3Config) -> Result<Self, StoreError> {
        // The HTTP client takes the process's TLS provider. An earlier installation is as good.
        let _ = rustls::crypto::ring::default_provider().install_default();
        let mut builder = AmazonS3Builder::from_env()
            .with_bucket_name(&config.bucket)
            .with_region(&config.region)
            .with_retry(RetryConfig {
                max_retries: 2,
                retry_timeout: Duration::from_secs(30),
                ..RetryConfig::default()
            });
        if let Some(endpoint) = &config.endpoint {
            builder = builder.with_endpoint(endpoint).with_allow_http(true);
        }
        if let Some((id, secret)) = config.keys {
            builder = builder
                .with_access_key_id(id)
                .with_secret_access_key(secret);
        }
        let bucket = builder
            .build()
            .map_err(|e| error("cannot use the bucket", &e))?;
        Ok(Self {
            bucket,
            name: config.bucket,
        })
    }
}

#[async_trait]
impl AssetStore for S3Store {
    async fn put(&self, key: &str, bytes: Vec<u8>) -> Result<(), StoreError> {
        crate::check_key(key)?;
        self.bucket
            .put(&Path::from(key), PutPayload::from(bytes))
            .await
            .map(drop)
            .map_err(|e| error("cannot write an object", &e))
    }

    async fn read(&self, key: &str, range: Range<u64>) -> Result<Vec<u8>, StoreError> {
        crate::check_key(key)?;
        let len = range.end.saturating_sub(range.start);
        if len == 0 {
            return Ok(Vec::new());
        }
        let bytes = self
            .bucket
            .get_range(&Path::from(key), range)
            .await
            .map_err(|e| error("cannot read an object", &e))?;
        if bytes.len() as u64 == len {
            Ok(bytes.to_vec())
        } else {
            Err(StoreError("the object is shorter than asked".into()))
        }
    }

    async fn delete(&self, key: &str) -> Result<(), StoreError> {
        crate::check_key(key)?;
        match ObjectStoreExt::delete(&self.bucket, &Path::from(key)).await {
            Ok(()) | Err(object_store::Error::NotFound { .. }) => Ok(()),
            Err(e) => Err(error("cannot delete an object", &e)),
        }
    }
}
