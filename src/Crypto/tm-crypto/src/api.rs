//! JSON command surface shared by the Windows (P/Invoke) and Android (JNA)
//! bindings. Binary values are base64.

use crate::cert::{self, DeviceCert, Revocations};
use crate::error::{lib, Error, Result};
use crate::message::{self, Processed};
use crate::state::{self, GroupState, Identity};
use crate::{mls, seal};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};

pub struct B(pub Vec<u8>);

impl<'de> Deserialize<'de> for B {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        STANDARD.decode(s).map(B).map_err(serde::de::Error::custom)
    }
}

fn b64(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

#[derive(Deserialize)]
#[serde(tag = "op")]
enum Request {
    #[serde(rename = "authority.generate")]
    AuthorityGenerate,
    #[serde(rename = "authority.public")]
    AuthorityPublic { secret: B },
    #[serde(rename = "authority.sign_cert")]
    SignCert { secret: B, cert: DeviceCert },
    #[serde(rename = "authority.sign_revocations")]
    SignRevocations { secret: B, seq: u64, revoked: Vec<String> },
    #[serde(rename = "cert.verify")]
    VerifyCert { authority: B, credential: B },
    #[serde(rename = "cert.code")]
    Code { mls_key: B, auth_key: B },
    #[serde(rename = "identity.create")]
    IdentityCreate { key: B },
    #[serde(rename = "identity.enroll")]
    Enroll { key: B, identity: B, credential: B, authority: B },
    #[serde(rename = "identity.info")]
    IdentityInfo { key: B, identity: B },
    #[serde(rename = "identity.revocations")]
    ApplyRevocations { key: B, identity: B, signed: B },
    #[serde(rename = "identity.key_packages")]
    KeyPackages { key: B, identity: B, count: usize },
    #[serde(rename = "group.create")]
    GroupCreate { key: B, identity: B, group_id: String },
    #[serde(rename = "group.commit")]
    GroupCommit { key: B, identity: B, group_id: String, group: B, add: Vec<B>, remove: Vec<String> },
    #[serde(rename = "group.renew_credential")]
    GroupRenewCredential { key: B, identity: B, group_id: String, group: B, credential: B },
    #[serde(rename = "group.merge")]
    GroupMerge { key: B, identity: B, group_id: String, group: B },
    #[serde(rename = "group.discard")]
    GroupDiscard { key: B, identity: B, group_id: String, group: B },
    #[serde(rename = "group.join")]
    GroupJoin { key: B, identity: B, group_id: String, welcome: B },
    #[serde(rename = "group.encrypt")]
    GroupEncrypt { key: B, identity: B, group_id: String, group: B, plaintext: B, aad: B },
    #[serde(rename = "group.process")]
    GroupProcess { key: B, identity: B, group_id: String, group: B, message: B, expected_aad: Option<B> },
    #[serde(rename = "group.members")]
    GroupMembers { key: B, identity: B, group_id: String, group: B },
    #[serde(rename = "local.seal")]
    Seal { key: B, aad: String, data: B },
    #[serde(rename = "local.open")]
    Open { key: B, aad: String, data: B },
    #[serde(rename = "attachment.seal")]
    AttachmentSeal { data: B, aad: B },
    #[serde(rename = "attachment.open")]
    AttachmentOpen { key: B, data: B, aad: B, #[serde(default)] allow_legacy: bool },
}

fn load(key: &B, identity: &B) -> Result<Identity> {
    state::load_identity(&key.0, &identity.0)
}

fn load_pair(key: &B, identity: &B, group_id: &str, group: &B) -> Result<(Identity, GroupState)> {
    Ok((load(key, identity)?, state::load_group(&key.0, group_id, &group.0)?))
}

fn group_blob(key: &B, group: &GroupState) -> Result<String> {
    Ok(b64(&state::save_group(&key.0, group)?))
}

fn dispatch(request: Request) -> Result<Value> {
    Ok(match request {
        Request::AuthorityGenerate => {
            let secret = zeroize::Zeroizing::new(seal::random::<32>()?);
            json!({ "secret": b64(&secret[..]), "public": b64(&cert::public_of(&secret[..])?) })
        }
        Request::AuthorityPublic { secret } => json!({ "public": b64(&cert::public_of(&secret.0)?) }),
        Request::SignCert { secret, cert } => {
            json!({ "credential": b64(&cert::sign_cert(&secret.0, &cert)?) })
        }
        Request::SignRevocations { secret, seq, revoked } => {
            let list = Revocations { seq, revoked };
            json!({ "signed": b64(&cert::sign_revocations(&secret.0, &list)?) })
        }
        Request::VerifyCert { authority, credential } => {
            json!({ "cert": cert::verify_cert(&authority.0, &credential.0)? })
        }
        Request::Code { mls_key, auth_key } => {
            json!({ "code": cert::verification_code(&mls_key.0, &auth_key.0) })
        }
        Request::IdentityCreate { key } => {
            let id = mls::create_identity()?;
            json!({ "identity": b64(&state::save_identity(&key.0, &id)?), "mls_key": b64(&id.mls_public) })
        }
        Request::Enroll { key, identity, credential, authority } => {
            let mut id = load(&key, &identity)?;
            if !id.authority.is_empty() && id.authority != authority.0 {
                return Err(Error::new("authority_changed", "pinned authority cannot be replaced"));
            }
            let cert = cert::verify_cert(&authority.0, &credential.0)?;
            if cert.mls_key != b64(&id.mls_public) {
                return Err(Error::new("untrusted_member", "certificate is for another key"));
            }
            crate::policy::admit(&id, "", &cert)?;
            if !id.credential.is_empty() {
                crate::policy::renew(&id, "", &id.cert()?, &cert)?;
            }
            id.authority = authority.0;
            id.credential = credential.0;
            json!({ "identity": b64(&state::save_identity(&key.0, &id)?), "cert": cert })
        }
        Request::IdentityInfo { key, identity } => {
            let id = load(&key, &identity)?;
            let cert = if id.credential.is_empty() { None } else { Some(id.cert()?) };
            json!({ "mls_key": b64(&id.mls_public), "authority": b64(&id.authority),
                    "cert": cert, "revocation_seq": id.revocations.seq })
        }
        Request::ApplyRevocations { key, identity, signed } => {
            let mut id = load(&key, &identity)?;
            let list = cert::verify_revocations(&id.authority, &signed.0)?;
            if list.seq < id.revocations.seq || (list.seq == id.revocations.seq && list != id.revocations) {
                return Err(Error::new("rollback", "older revocation list"));
            }
            if id.revocations.revoked.iter().any(|device| !list.revoked.contains(device)) {
                return Err(Error::new("rollback", "revocation list cannot un-revoke a device"));
            }
            id.revocations = list;
            json!({ "identity": b64(&state::save_identity(&key.0, &id)?), "seq": id.revocations.seq })
        }
        Request::KeyPackages { key, identity, count } => {
            let mut id = load(&key, &identity)?;
            let packages = mls::key_packages(&mut id, count)?;
            json!({ "identity": b64(&state::save_identity(&key.0, &id)?),
                    "key_packages": packages.iter().map(|p| b64(p)).collect::<Vec<_>>() })
        }
        Request::GroupCreate { key, identity, group_id } => {
            let id = load(&key, &identity)?;
            let group = mls::create_group(&id, &group_id)?;
            json!({ "group": group_blob(&key, &group)?, "epoch": 0 })
        }
        Request::GroupCommit { key, identity, group_id, group, add, remove } => {
            let (id, group) = load_pair(&key, &identity, &group_id, &group)?;
            let add: Vec<Vec<u8>> = add.into_iter().map(|b| b.0).collect();
            let out = mls::commit(&id, &group, &add, &remove)?;
            json!({ "group": group_blob(&key, &out.state)?, "base_epoch": out.base_epoch,
                    "commit": b64(&out.commit), "welcome": out.welcome.as_deref().map(b64) })
        }
        Request::GroupMerge { key, identity, group_id, group } => {
            let (id, group) = load_pair(&key, &identity, &group_id, &group)?;
            let (group, epoch) = mls::merge(&id, &group)?;
            json!({ "group": group_blob(&key, &group)?, "epoch": epoch })
        }
        Request::GroupRenewCredential { key, identity, group_id, group, credential } => {
            let (mut id, group) = load_pair(&key, &identity, &group_id, &group)?;
            let out = mls::renew_credential(&id, &group, &credential.0)?;
            crate::policy::renew(&id, &group_id, &id.cert()?, &cert::verify_cert(&id.authority, &credential.0)?)?;
            id.credential = credential.0;
            json!({ "identity": b64(&state::save_identity(&key.0, &id)?),
                "group": group_blob(&key, &out.state)?, "base_epoch": out.base_epoch,
                "commit": b64(&out.commit), "welcome": null })
        }
        Request::GroupDiscard { key, identity, group_id, group } => {
            let (id, group) = load_pair(&key, &identity, &group_id, &group)?;
            let group = mls::discard(&id, &group)?;
            json!({ "group": group_blob(&key, &group)? })
        }
        Request::GroupJoin { key, identity, group_id, welcome } => {
            let mut id = load(&key, &identity)?;
            let joined = mls::join(&mut id, &group_id, &welcome.0)?;
            json!({ "identity": b64(&state::save_identity(&key.0, &id)?),
                    "group": group_blob(&key, &joined.state)?,
                    "epoch": joined.epoch, "members": joined.members })
        }
        Request::GroupEncrypt { key, identity, group_id, group, plaintext, aad } => {
            let (id, group) = load_pair(&key, &identity, &group_id, &group)?;
            let out = message::encrypt(&id, &group, &plaintext.0, &aad.0)?;
            json!({ "group": group_blob(&key, &out.state)?, "epoch": out.epoch,
                    "message": b64(&out.message) })
        }
        Request::GroupProcess { key, identity, group_id, group, message, expected_aad } => {
            let (id, group) = load_pair(&key, &identity, &group_id, &group)?;
            let (group, epoch, processed) = message::process(&id, &group, &message.0)?;
            if let (Some(expected), Processed::Application { aad, .. }) = (&expected_aad, &processed) {
                if expected.0 != *aad {
                    return Err(Error::new("aad_mismatch", "message envelope does not match authenticated context"));
                }
            }
            let mut out = match processed {
                Processed::Application { plaintext, aad, sender } => json!({
                    "kind": "application", "plaintext": b64(&plaintext), "aad": b64(&aad), "sender": sender }),
                Processed::Commit { added, removed, self_removed, sender } => json!({
                    "kind": "commit", "added": added, "removed": removed,
                    "self_removed": self_removed, "sender": sender }),
                Processed::OwnCommit => json!({ "kind": "own_commit" }),
                Processed::OwnMessage => json!({ "kind": "own_message" }),
            };
            out["group"] = Value::String(group_blob(&key, &group)?);
            out["epoch"] = json!(epoch);
            out
        }
        Request::GroupMembers { key, identity, group_id, group } => {
            let (id, group) = load_pair(&key, &identity, &group_id, &group)?;
            let l = mls::load(&id, &group)?;
            json!({ "members": l.members(&id)?, "epoch": l.epoch(),
                    "pending_commit": l.group.pending_commit().is_some() })
        }
        Request::Seal { key, aad, data } => {
            json!({ "data": b64(&seal::seal(&key.0, aad.as_bytes(), &data.0)?) })
        }
        Request::Open { key, aad, data } => {
            json!({ "data": b64(&seal::open(&key.0, aad.as_bytes(), &data.0)?) })
        }
        Request::AttachmentSeal { data, aad } => {
            let (key, sealed) = seal::attachment_seal_v2(&data.0, &aad.0)?;
            json!({ "key": b64(&key), "data": b64(&sealed), "version": 2 })
        }
        Request::AttachmentOpen { key, data, aad, allow_legacy } => {
            let plain = seal::attachment_open_versioned(&key.0, &data.0, &aad.0, allow_legacy)?;
            json!({ "data": b64(&plain) })
        }
    })
}

pub fn call(request: &[u8]) -> Vec<u8> {
    let result = std::panic::catch_unwind(|| {
        let parsed: Request = serde_json::from_slice(request).map_err(lib("bad_request"))?;
        dispatch(parsed)
    })
    .unwrap_or_else(|_| Err(Error::new("internal", "crypto core panicked")));
    let value = match result {
        Ok(mut v) => {
            v["ok"] = Value::Bool(true);
            v
        }
        Err(e) => json!({ "ok": false, "error": e.code, "detail": e.detail }),
    };
    serde_json::to_vec(&value).unwrap_or_default()
}
