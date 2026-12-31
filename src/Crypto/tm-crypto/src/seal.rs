//! AES-256-GCM envelopes for local state and the chunked (STREAM) format for
//! attachments. Standard constructions from RustCrypto; nothing custom.

use crate::error::{Error, Result};
use aead_stream::{DecryptorBE32, EncryptorBE32};
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::Aes256Gcm;
use zeroize::Zeroizing;

const STATE_MAGIC: &[u8; 4] = b"TMS1";
const FILE_MAGIC: &[u8; 4] = b"TMA1";
const CHUNK: usize = 64 * 1024;
const TAG: usize = 16;
pub const MAX_ATTACHMENT: usize = 64 * 1024 * 1024;

pub fn random<const N: usize>() -> Result<[u8; N]> {
    let mut out = [0u8; N];
    getrandom::fill(&mut out).map_err(|e| Error::new("rng", e.to_string()))?;
    Ok(out)
}

fn cipher(key: &[u8]) -> Result<Aes256Gcm> {
    Aes256Gcm::new_from_slice(key).map_err(|_| Error::new("bad_key", "key must be 32 bytes"))
}

/// magic || nonce(12) || ciphertext+tag
pub fn seal(key: &[u8], aad: &[u8], plaintext: &[u8]) -> Result<Vec<u8>> {
    let nonce: [u8; 12] = random()?;
    let ct = cipher(key)?
        .encrypt((&nonce).into(), Payload { msg: plaintext, aad })
        .map_err(|_| Error::new("seal", "encryption failed"))?;
    let mut out = Vec::with_capacity(4 + 12 + ct.len());
    out.extend_from_slice(STATE_MAGIC);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ct);
    Ok(out)
}

pub fn open(key: &[u8], aad: &[u8], sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if sealed.len() < 4 + 12 + TAG || &sealed[..4] != STATE_MAGIC {
        return Err(Error::new("corrupt", "not a sealed blob"));
    }
    let nonce: [u8; 12] = sealed[4..16].try_into().expect("length checked");
    cipher(key)?
        .decrypt((&nonce).into(), Payload { msg: &sealed[16..], aad })
        .map(Zeroizing::new)
        .map_err(|_| Error::new("auth_failed", "wrong key or data was modified"))
}

/// Encrypts one attachment under a fresh random key.
/// Layout: magic || nonce_prefix(7) || chunks (64 KiB + 16 byte tag each).
/// Returns (key, sealed).
pub fn attachment_seal(plaintext: &[u8]) -> Result<([u8; 32], Vec<u8>)> {
    if plaintext.len() > MAX_ATTACHMENT {
        return Err(Error::new("too_large", "attachment exceeds limit"));
    }
    let key: [u8; 32] = random()?;
    let prefix: [u8; 7] = random()?;
    let mut enc = EncryptorBE32::from_aead(cipher(&key)?, (&prefix).into());
    let chunks = plaintext.len().div_ceil(CHUNK).max(1);
    let mut out = Vec::with_capacity(11 + plaintext.len() + chunks * TAG);
    out.extend_from_slice(FILE_MAGIC);
    out.extend_from_slice(&prefix);
    for i in 0..chunks - 1 {
        let ct = enc
            .encrypt_next(Payload { msg: &plaintext[i * CHUNK..(i + 1) * CHUNK], aad: FILE_MAGIC })
            .map_err(|_| Error::new("seal", "chunk encryption failed"))?;
        out.extend_from_slice(&ct);
    }
    let last = enc
        .encrypt_last(Payload { msg: &plaintext[(chunks - 1) * CHUNK..], aad: FILE_MAGIC })
        .map_err(|_| Error::new("seal", "chunk encryption failed"))?;
    out.extend_from_slice(&last);
    Ok((key, out))
}

/// Rejects truncation, reordering, modification and a wrong key.
pub fn attachment_open(key: &[u8], sealed: &[u8]) -> Result<Vec<u8>> {
    if sealed.len() < 11 + TAG || &sealed[..4] != FILE_MAGIC {
        return Err(Error::new("corrupt", "not an attachment"));
    }
    if sealed.len() > MAX_ATTACHMENT + MAX_ATTACHMENT / CHUNK * TAG + 64 {
        return Err(Error::new("too_large", "attachment exceeds limit"));
    }
    let prefix: [u8; 7] = sealed[4..11].try_into().expect("length checked");
    let mut dec = DecryptorBE32::from_aead(cipher(key)?, (&prefix).into());
    let body = &sealed[11..];
    let chunks = body.len().div_ceil(CHUNK + TAG).max(1);
    let fail = || Error::new("auth_failed", "attachment was modified or key is wrong");
    let mut out = Vec::with_capacity(body.len());
    for i in 0..chunks - 1 {
        let start = i * (CHUNK + TAG);
        let pt = dec
            .decrypt_next(Payload { msg: &body[start..start + CHUNK + TAG], aad: FILE_MAGIC })
            .map_err(|_| fail())?;
        out.extend_from_slice(&pt);
    }
    let last = dec
        .decrypt_last(Payload { msg: &body[(chunks - 1) * (CHUNK + TAG)..], aad: FILE_MAGIC })
        .map_err(|_| fail())?;
    out.extend_from_slice(&last);
    Ok(out)
}
