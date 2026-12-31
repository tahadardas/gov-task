//! MLS (RFC 9420) group operations through OpenMLS. Each function takes the
//! current state and returns the new state; the caller persists it atomically
//! before transmitting anything.

use crate::error::{lib, Error, Result};
use crate::policy::{self, MemberInfo};
use crate::state::{self, GroupState, Identity};
use openmls::prelude::{tls_codec::*, *};
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto;
use openmls_traits::OpenMlsProvider;

pub const SUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;
const LIFETIME_SECS: u64 = 60 * 60 * 24 * 365;

fn join_config() -> MlsGroupJoinConfig {
    MlsGroupJoinConfig::builder()
        .wire_format_policy(PURE_CIPHERTEXT_WIRE_FORMAT_POLICY)
        .use_ratchet_tree_extension(true)
        .padding_size(128)
        .build()
}

pub fn signer(provider: &OpenMlsRustCrypto, id: &Identity) -> Result<SignatureKeyPair> {
    SignatureKeyPair::read(provider.storage(), &id.mls_public, SUITE.signature_algorithm())
        .ok_or_else(|| Error::new("corrupt", "signature key missing"))
}

fn credential(id: &Identity) -> Result<CredentialWithKey> {
    policy::admit(id, "", &id.cert()?)?;
    Ok(CredentialWithKey {
        credential: BasicCredential::new(id.credential.clone()).into(),
        signature_key: id.mls_public.clone().into(),
    })
}

pub fn create_identity() -> Result<Identity> {
    let provider = OpenMlsRustCrypto::default();
    let keys = SignatureKeyPair::new(SUITE.signature_algorithm()).map_err(lib("keygen"))?;
    keys.store(provider.storage()).map_err(lib("storage"))?;
    Ok(Identity {
        mls_public: keys.public().to_vec(),
        storage: state::entries(&provider)?.into_iter().collect(),
        ..Identity::default()
    })
}

/// Single-use packages others consume to add this device to a group.
pub fn key_packages(id: &mut Identity, count: usize) -> Result<Vec<Vec<u8>>> {
    let provider = state::provider_with(&id.storage)?;
    let signer = signer(&provider, id)?;
    let credential = credential(id)?;
    let mut out = Vec::new();
    for _ in 0..count.min(100) {
        let bundle = KeyPackage::builder()
            .key_package_lifetime(Lifetime::new(LIFETIME_SECS))
            .build(SUITE, &provider, &signer, credential.clone())
            .map_err(lib("key_package"))?;
        out.push(bundle.key_package().tls_serialize_detached().map_err(lib("encode"))?);
    }
    id.storage = state::entries(&provider)?.into_iter().collect();
    Ok(out)
}

pub fn create_group(id: &Identity, group_id: &str) -> Result<GroupState> {
    if !id.cert()?.admin {
        return Err(Error::new("not_authorized", "only a manager device creates groups"));
    }
    if policy::is_restricted(group_id) && !id.cert()?.managed {
        return Err(Error::new("unmanaged_device", "restricted group needs a managed device"));
    }
    let provider = state::provider_with(&id.storage)?;
    let signer = signer(&provider, id)?;
    let before = state::entries(&provider)?;
    MlsGroup::builder()
        .with_group_id(GroupId::from_slice(group_id.as_bytes()))
        .ciphersuite(SUITE)
        .with_wire_format_policy(PURE_CIPHERTEXT_WIRE_FORMAT_POLICY)
        .use_ratchet_tree_extension(true)
        .padding_size(128)
        .lifetime(Lifetime::new(LIFETIME_SECS))
        .build(&provider, &signer, credential(id)?)
        .map_err(lib("create_group"))?;
    let storage = state::entries(&provider)?
        .into_iter()
        .filter(|(k, _)| !before.contains_key(k))
        .collect();
    Ok(GroupState { group_id: group_id.to_string(), pending_commit: None, storage })
}

/// Loaded group plus the provider holding group entries and the signer.
pub struct Loaded {
    pub provider: OpenMlsRustCrypto,
    pub group: MlsGroup,
    pub signer: SignatureKeyPair,
    identity_keys: state::Entries,
}

pub fn load(id: &Identity, state: &GroupState) -> Result<Loaded> {
    let provider = state::provider_with(&id.storage)?;
    let signer = signer(&provider, id)?;
    let identity_keys = state::entries(&provider)?;
    {
        let mut map = provider
            .storage()
            .values
            .write()
            .map_err(|_| Error::new("internal", "storage lock"))?;
        for (k, v) in &state.storage {
            map.insert(k.clone(), v.clone());
        }
    }
    let group = MlsGroup::load(provider.storage(), &GroupId::from_slice(state.group_id.as_bytes()))
        .map_err(lib("storage"))?
        .ok_or_else(|| Error::new("corrupt", "group missing from state"))?;
    Ok(Loaded { provider, group, signer, identity_keys })
}

impl Loaded {
    pub fn save(&self, group_id: &str) -> Result<GroupState> {
        let storage = state::entries(&self.provider)?
            .into_iter()
            .filter(|(k, _)| !self.identity_keys.contains_key(k))
            .collect();
        Ok(GroupState { group_id: group_id.to_string(), pending_commit: None, storage })
    }

    pub fn epoch(&self) -> u64 {
        self.group.epoch().as_u64()
    }

    pub fn members(&self, id: &Identity) -> Result<Vec<MemberInfo>> {
        self.group
            .members()
            .map(|m| Ok((&policy::member_cert(id, &m.credential, &m.signature_key)?).into()))
            .collect()
    }
}

pub struct CommitOut {
    pub state: GroupState,
    pub base_epoch: u64,
    pub commit: Vec<u8>,
    pub welcome: Option<Vec<u8>>,
}

fn parse_key_package(provider: &OpenMlsRustCrypto, bytes: &[u8]) -> Result<KeyPackage> {
    KeyPackageIn::tls_deserialize_exact(bytes)
        .map_err(lib("bad_key_package"))?
        .validate(provider.crypto(), ProtocolVersion::Mls10)
        .map_err(lib("bad_key_package"))
}

/// Stages a commit (add and/or remove, plus a key update). The commit stays
/// pending until the server accepts it for `base_epoch`: then `merge`,
/// otherwise `discard`.
pub fn commit(id: &Identity, state: &GroupState, add: &[Vec<u8>], remove: &[String]) -> Result<CommitOut> {
    policy::admit(id, &state.group_id, &id.cert()?)?;
    let mut l = load(id, state)?;
    if l.group.pending_commit().is_some() {
        return Err(Error::new("commit_pending", "resolve the previous commit first"));
    }
    if (!add.is_empty() || !remove.is_empty()) && !id.cert()?.admin {
        return Err(Error::new("not_authorized", "only a manager device changes membership"));
    }
    let base_epoch = l.epoch();

    let mut removals = Vec::new();
    let mut remaining = Vec::new();
    for m in l.group.members() {
        let cert = policy::member_cert(id, &m.credential, &m.signature_key)?;
        if remove.contains(&cert.device_id) {
            removals.push(m.index);
        } else {
            // A revoked device must leave with the next membership change.
            if id.revocations.revoked.contains(&cert.device_id) && (!add.is_empty() || !remove.is_empty()) {
                return Err(Error::new("revoked_member_present", cert.device_id));
            }
            remaining.push(cert.device_id);
        }
    }
    if removals.len() != remove.len() {
        return Err(Error::new("not_a_member", "a device to remove is not in the group"));
    }

    let mut adds = Vec::new();
    for bytes in add {
        let kp = parse_key_package(&l.provider, bytes)?;
        let leaf = kp.leaf_node();
        let cert = policy::member_cert(id, leaf.credential(), leaf.signature_key().as_slice())?;
        policy::admit(id, &state.group_id, &cert)?;
        if remaining.contains(&cert.device_id) {
            return Err(Error::new("already_member", cert.device_id));
        }
        remaining.push(cert.device_id);
        adds.push(kp);
    }

    let bundle = l
        .group
        .commit_builder()
        .force_self_update(true)
        .propose_removals(removals)
        .propose_adds(adds)
        .load_psks(l.provider.storage())
        .map_err(lib("commit"))?
        .build(l.provider.rand(), l.provider.crypto(), &l.signer, |_| true)
        .map_err(lib("commit"))?
        .stage_commit(&l.provider)
        .map_err(lib("commit"))?;
    let (commit, welcome, _) = bundle.into_messages();
    let commit = commit.tls_serialize_detached().map_err(lib("encode"))?;
    let mut next = l.save(&state.group_id)?;
    next.pending_commit = Some(digest(&commit));
    Ok(CommitOut {
        state: next,
        base_epoch,
        commit,
        welcome: welcome
            .map(|w| w.tls_serialize_detached().map_err(lib("encode")))
            .transpose()?,
    })
}

pub fn digest(bytes: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).into()
}

pub fn merge(id: &Identity, state: &GroupState) -> Result<(GroupState, u64)> {
    let mut l = load(id, state)?;
    if l.group.pending_commit().is_none() {
        return Err(Error::new("no_pending_commit", "nothing to merge"));
    }
    l.group.merge_pending_commit(&l.provider).map_err(lib("merge"))?;
    Ok((l.save(&state.group_id)?, l.epoch()))
}

pub fn discard(id: &Identity, state: &GroupState) -> Result<GroupState> {
    let mut l = load(id, state)?;
    l.group.clear_pending_commit(l.provider.storage()).map_err(lib("storage"))?;
    l.save(&state.group_id)
}

pub struct Joined {
    pub state: GroupState,
    pub epoch: u64,
    pub members: Vec<MemberInfo>,
}

/// Joins from a Welcome after checking the sender is a manager, every member is
/// certified, and the group is the one that was expected.
pub fn join(id: &mut Identity, group_id: &str, welcome: &[u8]) -> Result<Joined> {
    let own = id.cert()?;
    policy::admit(id, group_id, &own)?;
    let provider = state::provider_with(&id.storage)?;
    let before = state::entries(&provider)?;
    let message = MlsMessageIn::tls_deserialize_exact(welcome).map_err(lib("bad_welcome"))?;
    let MlsMessageBodyIn::Welcome(welcome) = message.extract() else {
        return Err(Error::new("bad_welcome", "not a welcome message"));
    };
    let staged = StagedWelcome::new_from_welcome(&provider, &join_config(), welcome, None)
        .map_err(lib("welcome_rejected"))?;
    if staged.group_context().group_id().as_slice() != group_id.as_bytes() {
        return Err(Error::new("wrong_group", "welcome belongs to another group"));
    }
    let sender = staged.welcome_sender().map_err(lib("bad_welcome"))?;
    let sender = policy::member_cert(id, sender.credential(), sender.signature_key().as_slice())?;
    if !sender.admin {
        return Err(Error::new("not_authorized", "welcome was not sent by a manager device"));
    }
    if id.revocations.revoked.contains(&sender.device_id) {
        return Err(Error::new("revoked_device", sender.device_id));
    }
    let mut members = Vec::new();
    for m in staged.members() {
        let cert = policy::member_cert(id, &m.credential, &m.signature_key)?;
        policy::admit(id, group_id, &cert)?;
        members.push(MemberInfo::from(&cert));
    }
    let group = staged.into_group(&provider).map_err(lib("welcome_rejected"))?;
    let epoch = group.epoch().as_u64();

    let after = state::entries(&provider)?;
    // Consumed key packages disappear from identity storage; new entries are
    // the group's.
    id.storage.retain(|(k, _)| after.contains_key(k));
    let storage = after.into_iter().filter(|(k, _)| !before.contains_key(k)).collect();
    Ok(Joined { state: GroupState { group_id: group_id.to_string(), pending_commit: None, storage }, epoch, members })
}
