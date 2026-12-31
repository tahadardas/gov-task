//! AES-256-GCM envelopes for local state and the chunked (STREAM) format for
//! attachments. Standard constructions from RustCrypto; nothing custom.

use crate::error::{Error, Result};
use aead_stream::{DecryptorBE32, EncryptorBE32};
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::Aes256Gcm;
use zeroize::Zeroizing;

const STATE_MAGIC: &[u8; 4] = b"TMS1";
const FILE_MAGIC: &[u8; 4] = b"TMA1";
const FILE_MAGIC_V2: &[u8; 4] = b"TMA2";
const CHUNK: usize = 64 * 1024;
const TAG: usize = 16;
pub const MAX_ATTACHMENT: usize = 25 * 1024 * 1024;
// The transport limit covers the entire encrypted envelope, not plaintext.
// At 25 MiB there are at most 400 STREAM chunks, including the final chunk.
const MAX_CHUNKS: usize = MAX_ATTACHMENT.div_ceil(CHUNK);
const MAX_PLAINTEXT_V2: usize = MAX_ATTACHMENT - 19 - MAX_CHUNKS * TAG;
const MAX_PLAINTEXT_LEGACY: usize = MAX_ATTACHMENT - 11 - MAX_CHUNKS * TAG;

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
    if plaintext.len() > MAX_PLAINTEXT_LEGACY {
        return Err(Error::new("too_large", "encrypted attachment envelope exceeds 25 MiB"));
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
    if sealed.len() > MAX_ATTACHMENT {
        return Err(Error::new("too_large", "attachment exceeds limit"));
    }
    let prefix: [u8; 7] = sealed[4..11].try_into().expect("length checked");
    let mut dec = DecryptorBE32::from_aead(cipher(key)?, (&prefix).into());
    let body = &sealed[11..];
    let chunks = body.len().div_ceil(CHUNK + TAG).max(1);
    if body.len() < chunks * TAG || body.len() - chunks * TAG > MAX_PLAINTEXT_LEGACY {
        return Err(Error::new("too_large", "invalid attachment length"));
    }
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

fn attachment_aad(header: &[u8], context: &[u8]) -> Result<Vec<u8>> {
    if context.is_empty() || context.len() > 4096 {
        return Err(Error::new("bad_aad", "attachment context must contain 1..4096 bytes"));
    }
    let mut aad = header.to_vec();
    aad.extend_from_slice(&(context.len() as u32).to_be_bytes());
    aad.extend_from_slice(context);
    Ok(aad)
}

/// TMA2: magic(4) || nonce prefix(7) || plaintext length u64 BE(8) || STREAM body.
/// Every chunk authenticates the complete header and the caller's context.
pub fn attachment_seal_v2(plaintext: &[u8], context: &[u8]) -> Result<([u8; 32], Vec<u8>)> {
    if plaintext.len() > MAX_PLAINTEXT_V2 {
        return Err(Error::new("too_large", "encrypted attachment envelope exceeds 25 MiB"));
    }
    let key = random::<32>()?;
    let prefix = random::<7>()?;
    let mut out = FILE_MAGIC_V2.to_vec();
    out.extend_from_slice(&prefix);
    out.extend_from_slice(&(plaintext.len() as u64).to_be_bytes());
    let aad = attachment_aad(&out, context)?;
    let mut enc = EncryptorBE32::from_aead(cipher(&key)?, (&prefix).into());
    let chunks = plaintext.len().div_ceil(CHUNK).max(1);
    for i in 0..chunks - 1 {
        let ct = enc.encrypt_next(Payload { msg: &plaintext[i * CHUNK..(i + 1) * CHUNK], aad: &aad })
            .map_err(|_| Error::new("seal", "chunk encryption failed"))?;
        out.extend_from_slice(&ct);
    }
    let last = enc.encrypt_last(Payload { msg: &plaintext[(chunks - 1) * CHUNK..], aad: &aad })
        .map_err(|_| Error::new("seal", "chunk encryption failed"))?;
    out.extend_from_slice(&last);
    Ok((key, out))
}

/// Never silently downgrade: TMA1 requires explicit opt-in and empty context,
/// because legacy files cannot authenticate an external envelope.
pub fn attachment_open_versioned(key: &[u8], sealed: &[u8], context: &[u8], allow_legacy: bool) -> Result<Vec<u8>> {
    if sealed.len() > MAX_ATTACHMENT {
        return Err(Error::new("too_large", "encrypted attachment envelope exceeds 25 MiB"));
    }
    if sealed.starts_with(FILE_MAGIC) {
        if !allow_legacy || !context.is_empty() {
            return Err(Error::new("legacy_attachment", "TMA1 has no external AAD binding"));
        }
        return attachment_open(key, sealed);
    }
    if sealed.len() < 19 + TAG || !sealed.starts_with(FILE_MAGIC_V2) {
        return Err(Error::new("corrupt", "unsupported attachment envelope"));
    }
    let declared = u64::from_be_bytes(sealed[11..19].try_into().expect("length checked"));
    if declared > MAX_PLAINTEXT_V2 as u64 {
        return Err(Error::new("too_large", "encrypted attachment envelope exceeds 25 MiB"));
    }
    let size = declared as usize;
    let chunks = size.div_ceil(CHUNK).max(1);
    if sealed.len() != 19 + size + chunks * TAG {
        return Err(Error::new("corrupt", "attachment length does not match header"));
    }
    let aad = attachment_aad(&sealed[..19], context)?;
    let prefix: [u8; 7] = sealed[4..11].try_into().expect("length checked");
    let mut dec = DecryptorBE32::from_aead(cipher(key)?, (&prefix).into());
    let body = &sealed[19..];
    let mut out = Zeroizing::new(Vec::with_capacity(size));
    for i in 0..chunks - 1 {
        let start = i * (CHUNK + TAG);
        let pt = Zeroizing::new(dec.decrypt_next(Payload { msg: &body[start..start + CHUNK + TAG], aad: &aad })
            .map_err(|_| Error::new("auth_failed", "attachment authentication failed"))?);
        out.extend_from_slice(&pt);
    }
    let last = Zeroizing::new(dec.decrypt_last(Payload { msg: &body[(chunks - 1) * (CHUNK + TAG)..], aad: &aad })
        .map_err(|_| Error::new("auth_failed", "attachment authentication failed"))?);
    out.extend_from_slice(&last);
    Ok(std::mem::take(&mut *out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v2_boundaries_and_strict_limit() {
        assert_eq!(MAX_PLAINTEXT_V2, 26_207_981);
        for size in [0, 1, CHUNK, CHUNK + 1, MAX_PLAINTEXT_V2] {
            let plain = vec![42; size];
            let (key, sealed) = attachment_seal_v2(&plain, b"context").unwrap();
            assert_eq!(sealed.len(), 19 + size + size.div_ceil(CHUNK).max(1) * TAG);
            assert!(sealed.len() <= MAX_ATTACHMENT);
            if size == MAX_PLAINTEXT_V2 {
                assert_eq!(sealed.len(), MAX_ATTACHMENT);
                let mut oversize_envelope = sealed.clone();
                oversize_envelope.push(0);
                assert_eq!(attachment_open_versioned(&key, &oversize_envelope, b"context", false).unwrap_err().code, "too_large");
            }
            assert_eq!(attachment_open_versioned(&key, &sealed, b"context", false).unwrap(), plain);
        }
        let oversize = vec![0; MAX_PLAINTEXT_V2 + 1];
        assert_eq!(attachment_seal_v2(&oversize, b"context").unwrap_err().code, "too_large");
        let oversize_legacy = vec![0; MAX_PLAINTEXT_LEGACY + 1];
        assert_eq!(attachment_seal(&oversize_legacy).unwrap_err().code, "too_large");
    }

    #[test]
    fn legacy_envelope_uses_the_same_transport_limit() {
        assert_eq!(MAX_PLAINTEXT_LEGACY, 26_207_989);
        let plain = vec![42; MAX_PLAINTEXT_LEGACY];
        let (key, mut sealed) = attachment_seal(&plain).unwrap();
        assert_eq!(sealed.len(), MAX_ATTACHMENT);
        assert_eq!(attachment_open(&key, &sealed).unwrap(), plain);
        sealed.push(0);
        assert_eq!(attachment_open(&key, &sealed).unwrap_err().code, "too_large");
    }

    #[test]
    fn v2_tampering_truncation_reordering_wrong_key_and_unknown_version() {
        let (key, sealed) = attachment_seal_v2(&vec![7; CHUNK * 2 + 1], b"context").unwrap();
        assert!(attachment_open_versioned(&[0; 32], &sealed, b"context", false).is_err());
        assert!(attachment_open_versioned(&key, &sealed[..sealed.len() - 1], b"context", false).is_err());
        for index in [0, 4, 11, 18, 19, sealed.len() - 1] {
            let mut bad = sealed.clone();
            bad[index] ^= 1;
            assert!(attachment_open_versioned(&key, &bad, b"context", false).is_err());
        }
        let mut bad = sealed.clone();
        let stride = CHUNK + TAG;
        bad[19..19 + stride].copy_from_slice(&sealed[19 + stride..19 + 2 * stride]);
        bad[19 + stride..19 + 2 * stride].copy_from_slice(&sealed[19..19 + stride]);
        assert!(attachment_open_versioned(&key, &bad, b"context", false).is_err());
        let mut oversized_header = sealed.clone();
        oversized_header[11..19].copy_from_slice(&((MAX_ATTACHMENT + 1) as u64).to_be_bytes());
        assert_eq!(attachment_open_versioned(&key, &oversized_header, b"context", false).unwrap_err().code, "too_large");
    }

    #[test]
    fn legacy_is_explicit_and_never_claims_context_binding() {
        let (key, sealed) = attachment_seal(b"legacy").unwrap();
        assert_eq!(attachment_open(&key, &sealed).unwrap(), b"legacy");
        assert_eq!(attachment_open_versioned(&key, &sealed, b"", false).unwrap_err().code, "legacy_attachment");
        assert_eq!(attachment_open_versioned(&key, &sealed, b"context", true).unwrap_err().code, "legacy_attachment");
        assert_eq!(attachment_open_versioned(&key, &sealed, b"", true).unwrap(), b"legacy");
    }
}
