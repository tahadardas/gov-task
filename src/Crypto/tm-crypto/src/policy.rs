//! Client-side rules every member enforces on every membership change. The
//! server is not trusted to decide who may read a group.

use crate::cert::{self, DeviceCert};
use crate::error::{Error, Result};
use crate::state::Identity;
use openmls::prelude::*;
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct MemberInfo {
    pub device_id: String,
    pub user_id: String,
    pub username: String,
    pub admin: bool,
    pub managed: bool,
}

impl From<&DeviceCert> for MemberInfo {
    fn from(c: &DeviceCert) -> Self {
        Self {
            device_id: c.device_id.clone(),
            user_id: c.user_id.clone(),
            username: c.username.clone(),
            admin: c.admin,
            managed: c.managed,
        }
    }
}

/// Tolerated device clock skew for certificate issue times. Devices on an internal network
/// without NTP can drift by minutes; expiry is still enforced strictly against local time.
pub const MAX_CLOCK_SKEW_SECONDS: i64 = 600;

pub fn now() -> i64 {
    #[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
    use web_time::{SystemTime, UNIX_EPOCH};
    #[cfg(not(all(target_arch = "wasm32", target_os = "unknown")))]
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Certificate signed by the pinned authority, bound to this signature key.
/// Revocation and expiry are checked separately because historic members must
/// stay parseable so they can be removed.
pub fn member_cert(id: &Identity, credential: &Credential, signature_key: &[u8]) -> Result<DeviceCert> {
    let basic = BasicCredential::try_from(credential.clone())
        .map_err(|_| Error::new("untrusted_member", "unsupported credential type"))?;
    let cert = cert::verify_cert(&id.authority, basic.identity())?;
    let key = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &cert.mls_key)
        .map_err(|_| Error::new("untrusted_member", "bad key in certificate"))?;
    if key != signature_key {
        return Err(Error::new("untrusted_member", "certificate does not match signature key"));
    }
    Ok(cert)
}

pub fn is_restricted(group_id: &str) -> bool {
    group_id.ends_with(":RESTRICTED")
}

/// Checks a device that is being added to a group.
pub fn admit(id: &Identity, group_id: &str, cert: &DeviceCert) -> Result<()> {
    if id.revocations.revoked.iter().any(|d| d == &cert.device_id) {
        return Err(Error::new("revoked_device", cert.device_id.clone()));
    }
    if cert.expires_at <= now() {
        return Err(Error::new("expired_certificate", cert.device_id.clone()));
    }
    if cert.issued_at > now() + MAX_CLOCK_SKEW_SECONDS || cert.expires_at <= cert.issued_at {
        return Err(Error::new("invalid_certificate", "certificate validity interval is invalid"));
    }
    if is_restricted(group_id) && !cert.managed {
        return Err(Error::new("unmanaged_device", cert.device_id.clone()));
    }
    Ok(())
}

/// Only an authenticated, pure path self-update may recover an expired leaf.
/// Root signatures/key binding are verified by member_cert before this check.
pub fn renew(id: &Identity, group_id: &str, old: &DeviceCert, new: &DeviceCert) -> Result<()> {
    if old.device_id != new.device_id || old.user_id != new.user_id || old.mls_key != new.mls_key {
        return Err(Error::new("identity_changed", "renewal must retain device, user and MLS signing key"));
    }
    if id.revocations.revoked.contains(&old.device_id) {
        return Err(Error::new("revoked_device", old.device_id.clone()));
    }
    if old.issued_at > now() + MAX_CLOCK_SKEW_SECONDS || old.expires_at <= old.issued_at {
        return Err(Error::new("invalid_certificate", "old certificate validity interval is invalid"));
    }
    if is_restricted(group_id) && !old.managed {
        return Err(Error::new("unmanaged_device", old.device_id.clone()));
    }
    admit(id, group_id, new)
}
