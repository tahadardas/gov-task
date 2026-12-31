//! Client-held MLS state, serialised and sealed with a key the platform keeps in
//! Android Keystore / Windows DPAPI. Identity (signing key, unused key
//! packages) and each group are separate blobs so a device with thousands of
//! groups only loads the one it touches.

use crate::cert::{self, DeviceCert, Revocations};
use crate::error::{lib, Error, Result};
use crate::seal;
use openmls_rust_crypto::OpenMlsRustCrypto;
use openmls_traits::OpenMlsProvider;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub type Entries = BTreeMap<Vec<u8>, Vec<u8>>;

#[derive(Default, Serialize, Deserialize)]
pub struct Identity {
    pub mls_public: Vec<u8>,
    /// Signed certificate, set after the manager approves the device.
    pub credential: Vec<u8>,
    pub authority: Vec<u8>,
    pub revocations: Revocations,
    /// MLS storage: signature key pair and unused key packages.
    pub storage: Vec<(Vec<u8>, Vec<u8>)>,
}

impl Identity {
    pub fn cert(&self) -> Result<DeviceCert> {
        if self.credential.is_empty() {
            return Err(Error::new("not_enrolled", "device is not approved yet"));
        }
        cert::verify_cert(&self.authority, &self.credential)
    }
}

#[derive(Serialize, Deserialize)]
pub struct GroupState {
    pub group_id: String,
    /// SHA-256 of our staged commit, to recognise it when the server echoes it.
    #[serde(default)]
    pub pending_commit: Option<[u8; 32]>,
    pub storage: Vec<(Vec<u8>, Vec<u8>)>,
}

pub fn provider_with(entries: &[(Vec<u8>, Vec<u8>)]) -> Result<OpenMlsRustCrypto> {
    let provider = OpenMlsRustCrypto::default();
    {
        let mut map = provider
            .storage()
            .values
            .write()
            .map_err(|_| Error::new("internal", "storage lock"))?;
        for (k, v) in entries {
            map.insert(k.clone(), v.clone());
        }
    }
    Ok(provider)
}

pub fn entries(provider: &OpenMlsRustCrypto) -> Result<Entries> {
    Ok(provider
        .storage()
        .values
        .read()
        .map_err(|_| Error::new("internal", "storage lock"))?
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect())
}

fn seal_value<T: Serialize>(key: &[u8], aad: &str, value: &T) -> Result<Vec<u8>> {
    let plain = zeroize::Zeroizing::new(serde_json::to_vec(value).map_err(lib("encode"))?);
    seal::seal(key, aad.as_bytes(), &plain)
}

fn open_value<T: for<'a> Deserialize<'a>>(key: &[u8], aad: &str, blob: &[u8]) -> Result<T> {
    let plain = seal::open(key, aad.as_bytes(), blob)?;
    serde_json::from_slice(&plain).map_err(lib("corrupt"))
}

pub fn save_identity(key: &[u8], id: &Identity) -> Result<Vec<u8>> {
    seal_value(key, "tm-identity", id)
}

pub fn load_identity(key: &[u8], blob: &[u8]) -> Result<Identity> {
    open_value(key, "tm-identity", blob)
}

/// The group id is bound into the AAD so one group's state cannot be swapped in
/// for another's.
pub fn save_group(key: &[u8], group: &GroupState) -> Result<Vec<u8>> {
    seal_value(key, &format!("tm-group:{}", group.group_id), group)
}

pub fn load_group(key: &[u8], group_id: &str, blob: &[u8]) -> Result<GroupState> {
    let state: GroupState = open_value(key, &format!("tm-group:{group_id}"), blob)?;
    if state.group_id != group_id {
        return Err(Error::new("corrupt", "group state mismatch"));
    }
    Ok(state)
}
