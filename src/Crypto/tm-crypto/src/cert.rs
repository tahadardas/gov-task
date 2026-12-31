//! Organisation trust root. Only the primary manager's device holds the
//! authority private key; the server never sees it. A device is accepted into
//! an encrypted group only with a certificate signed by this key, so the server
//! cannot add a device of its own.

use crate::error::{lib, Error, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use serde::{Deserialize, Serialize};

const CERT_CTX: &[u8] = b"tm-device-cert-v1\0";
const REVOKE_CTX: &[u8] = b"tm-revocation-v1\0";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceCert {
    pub device_id: String,
    pub user_id: String,
    pub username: String,
    /// "manager" devices may change group membership.
    pub admin: bool,
    /// Personal devices are never admitted to RESTRICTED groups.
    pub managed: bool,
    /// Ed25519 MLS signature public key, base64.
    pub mls_key: String,
    /// P-256 SubjectPublicKeyInfo of the hardware-backed login key, base64.
    pub auth_key: String,
    pub issued_at: i64,
    pub expires_at: i64,
}

#[derive(Serialize, Deserialize)]
struct Signed {
    /// Base64 of the signed JSON bytes; signed exactly as transmitted.
    p: String,
    s: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Revocations {
    pub seq: u64,
    pub revoked: Vec<String>,
}

fn signing_key(secret: &[u8]) -> Result<SigningKey> {
    let bytes: [u8; 32] = secret
        .try_into()
        .map_err(|_| Error::new("bad_key", "authority secret must be 32 bytes"))?;
    Ok(SigningKey::from_bytes(&bytes))
}

pub fn public_of(secret: &[u8]) -> Result<[u8; 32]> {
    Ok(signing_key(secret)?.verifying_key().to_bytes())
}

fn sign<T: Serialize>(secret: &[u8], ctx: &[u8], value: &T) -> Result<Vec<u8>> {
    let payload = serde_json::to_vec(value).map_err(lib("encode"))?;
    let mut msg = ctx.to_vec();
    msg.extend_from_slice(&payload);
    let sig = signing_key(secret)?.sign(&msg);
    serde_json::to_vec(&Signed { p: B64.encode(&payload), s: B64.encode(sig.to_bytes()) })
        .map_err(lib("encode"))
}

fn verify<T: for<'a> Deserialize<'a>>(authority: &[u8], ctx: &[u8], signed: &[u8]) -> Result<T> {
    let bad = |d: &str| Error::new("untrusted_signature", d);
    let signed: Signed = serde_json::from_slice(signed).map_err(|_| bad("malformed"))?;
    let payload = B64.decode(&signed.p).map_err(|_| bad("malformed payload"))?;
    let sig = B64.decode(&signed.s).map_err(|_| bad("malformed signature"))?;
    let sig = Signature::from_slice(&sig).map_err(|_| bad("malformed signature"))?;
    let key: [u8; 32] = authority.try_into().map_err(|_| bad("bad authority key"))?;
    let key = VerifyingKey::from_bytes(&key).map_err(|_| bad("bad authority key"))?;
    let mut msg = ctx.to_vec();
    msg.extend_from_slice(&payload);
    key.verify_strict(&msg, &sig).map_err(|_| bad("signature mismatch"))?;
    serde_json::from_slice(&payload).map_err(|_| bad("malformed body"))
}

pub fn sign_cert(secret: &[u8], cert: &DeviceCert) -> Result<Vec<u8>> {
    sign(secret, CERT_CTX, cert)
}

pub fn verify_cert(authority: &[u8], signed: &[u8]) -> Result<DeviceCert> {
    verify(authority, CERT_CTX, signed)
}

pub fn sign_revocations(secret: &[u8], list: &Revocations) -> Result<Vec<u8>> {
    sign(secret, REVOKE_CTX, list)
}

pub fn verify_revocations(authority: &[u8], signed: &[u8]) -> Result<Revocations> {
    verify(authority, REVOKE_CTX, signed)
}

/// Short code both screens show during enrolment so the manager can confirm the
/// pending request really carries this phone's keys.
pub fn verification_code(mls_key: &[u8], auth_key: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(b"tm-enrol-v1\0");
    h.update((mls_key.len() as u32).to_be_bytes());
    h.update(mls_key);
    h.update(auth_key);
    let d = h.finalize();
    let n = u64::from_be_bytes(d[..8].try_into().expect("8 bytes")) % 1_000_000_000_000;
    let s = format!("{n:012}");
    format!("{} {} {}", &s[0..4], &s[4..8], &s[8..12])
}
