//! Application messages and processing of everything received from the server.

use crate::error::{lib, Error, Result};
use crate::mls;
use crate::policy::{self, MemberInfo};
use crate::state::{GroupState, Identity};
use openmls::prelude::{tls_codec::*, *};

pub struct Encrypted {
    pub state: GroupState,
    pub epoch: u64,
    pub message: Vec<u8>,
}

/// `aad` binds the ciphertext to its envelope (message id and kind) so the
/// server cannot relabel it.
pub fn encrypt(id: &Identity, state: &GroupState, plaintext: &[u8], aad: &[u8]) -> Result<Encrypted> {
    policy::admit(id, &state.group_id, &id.cert()?)?;
    let mut l = mls::load(id, state)?;
    let leaf = l.group.own_leaf_node().ok_or_else(|| Error::new("not_a_member", "own leaf missing"))?;
    policy::admit(id, &state.group_id, &policy::member_cert(id, leaf.credential(), leaf.signature_key().as_slice())?)?;
    if l.group.pending_commit().is_some() {
        return Err(Error::new("commit_pending", "resolve the pending commit first"));
    }
    // Stop publishing while a revoked device is still a member.
    for m in l.members(id)? {
        if id.revocations.revoked.contains(&m.device_id) {
            return Err(Error::new("revoked_member_present", m.device_id));
        }
    }
    l.group.set_aad(aad.to_vec());
    let message = l
        .group
        .create_message(&l.provider, &l.signer, plaintext)
        .map_err(lib("encrypt"))?;
    let mut next = l.save(&state.group_id)?;
    next.pending_commit = state.pending_commit;
    Ok(Encrypted {
        state: next,
        epoch: l.epoch(),
        message: message.tls_serialize_detached().map_err(lib("encode"))?,
    })
}

pub enum Processed {
    Application { plaintext: Vec<u8>, aad: Vec<u8>, sender: MemberInfo },
    Commit { added: Vec<MemberInfo>, removed: Vec<MemberInfo>, self_removed: bool, sender: MemberInfo },
    /// Our own pending commit came back: it is now merged.
    OwnCommit,
    /// Our own application message; MLS cannot decrypt it, the sender keeps a
    /// local copy.
    OwnMessage,
}

pub fn process(id: &Identity, state: &GroupState, bytes: &[u8]) -> Result<(GroupState, u64, Processed)> {
    let mut l = mls::load(id, state)?;
    if state.pending_commit == Some(mls::digest(bytes)) && l.group.pending_commit().is_some() {
        policy::admit(id, &state.group_id, &id.cert()?)?;
        l.group.merge_pending_commit(&l.provider).map_err(lib("merge"))?;
        return Ok((l.save(&state.group_id)?, l.epoch(), Processed::OwnCommit));
    }
    let message = MlsMessageIn::tls_deserialize_exact(bytes).map_err(lib("bad_message"))?;
    let protocol: ProtocolMessage = match message.extract() {
        MlsMessageBodyIn::PrivateMessage(m) => m.into(),
        _ => return Err(Error::new("bad_message", "only encrypted group messages are accepted")),
    };
    if protocol.group_id().as_slice() != state.group_id.as_bytes() {
        return Err(Error::new("wrong_group", "message belongs to another group"));
    }
    let processed = l
        .group
        .process_message(&l.provider, protocol)
        .map_err(lib("decrypt_failed"))?;

    let sender_index = match processed.sender() {
        Sender::Member(i) => Some(*i),
        _ => None,
    };
    let aad = processed.aad().to_vec();
    let credential = processed.credential().clone();
    let sender_cert = || -> Result<crate::cert::DeviceCert> {
        let index = sender_index.ok_or_else(|| Error::new("untrusted_member", "sender is not a member"))?;
        let m = l
            .group
            .member_at(index)
            .ok_or_else(|| Error::new("untrusted_member", "unknown sender"))?;
        if m.credential != credential {
            return Err(Error::new("untrusted_member", "sender credential mismatch"));
        }
        let cert = policy::member_cert(id, &m.credential, &m.signature_key)?;
        if id.revocations.revoked.contains(&cert.device_id) {
            return Err(Error::new("revoked_device", cert.device_id));
        }
        Ok(cert)
    };

    let mut pending = state.pending_commit;
    let out = match processed.content() {
        ProcessedMessageContent::OwnPrivateMessage { .. } => Processed::OwnMessage,
        ProcessedMessageContent::OwnPendingCommit => {
            policy::admit(id, &state.group_id, &id.cert()?)?;
            l.group.merge_pending_commit(&l.provider).map_err(lib("merge"))?;
            Processed::OwnCommit
        }
        ProcessedMessageContent::ApplicationMessage(_) => {
            let cert = sender_cert()?;
            policy::admit(id, &state.group_id, &cert)?;
            let sender = MemberInfo::from(&cert);
            let ProcessedMessageContent::ApplicationMessage(app) = processed.into_content() else {
                return Err(Error::new("internal", "content changed"));
            };
            Processed::Application { plaintext: app.into_bytes(), aad, sender }
        }
        ProcessedMessageContent::StagedCommitMessage(_) => {
            let cert = sender_cert()?;
            let ProcessedMessageContent::StagedCommitMessage(staged) = processed.into_content() else {
                return Err(Error::new("internal", "content changed"));
            };
            let (added, removed) = check_commit(id, &state.group_id, &l, &staged, &cert)?;
            let sender = MemberInfo::from(&cert);
            let self_removed = staged.self_removed();
            // Another member's commit won this epoch: ours can never apply.
            if l.group.pending_commit().is_some() {
                l.group.clear_pending_commit(l.provider.storage()).map_err(lib("storage"))?;
            }
            pending = None;
            l.group
                .merge_staged_commit(&l.provider, *staged)
                .map_err(lib("merge"))?;
            Processed::Commit { added, removed, self_removed, sender }
        }
        _ => return Err(Error::new("unsupported_message", "proposals are not accepted")),
    };
    let mut next = l.save(&state.group_id)?;
    next.pending_commit = if matches!(out, Processed::OwnCommit) { None } else { pending };
    Ok((next, l.epoch(), out))
}

fn check_commit(
    id: &Identity,
    group_id: &str,
    l: &mls::Loaded,
    staged: &StagedCommit,
    sender: &crate::cert::DeviceCert,
) -> Result<(Vec<MemberInfo>, Vec<MemberInfo>)> {
    // OpenMLS already verified the message with the OLD committed signing key.
    // Expiry exception is narrow: no proposals at all and a valid, bound new leaf.
    if staged.queued_proposals().next().is_none() {
        if let Some(leaf) = staged.update_path_leaf_node() {
            let new = policy::member_cert(id, leaf.credential(), leaf.signature_key().as_slice())?;
            policy::renew(id, group_id, sender, &new)?;
        } else {
            policy::admit(id, group_id, sender)?;
        }
    } else {
        policy::admit(id, group_id, sender)?;
    }
    let allowed = staged.queued_proposals().all(|p| {
        matches!(
            p.proposal().proposal_type(),
            ProposalType::Add | ProposalType::Remove | ProposalType::Update
        )
    });
    if !allowed {
        return Err(Error::new("rejected_commit", "unsupported proposal type"));
    }
    let mut added = Vec::new();
    for p in staged.add_proposals() {
        let leaf = p.add_proposal().key_package().leaf_node();
        let cert = policy::member_cert(id, leaf.credential(), leaf.signature_key().as_slice())?;
        policy::admit(id, group_id, &cert)?;
        added.push(MemberInfo::from(&cert));
    }
    let mut removed = Vec::new();
    for p in staged.remove_proposals() {
        let index = p.remove_proposal().removed();
        let m = l
            .group
            .member_at(index)
            .ok_or_else(|| Error::new("rejected_commit", "unknown member removed"))?;
        removed.push(MemberInfo::from(&policy::member_cert(id, &m.credential, &m.signature_key)?));
    }
    if (!added.is_empty() || !removed.is_empty()) && !sender.admin {
        return Err(Error::new("rejected_commit", "membership changed by a non-manager device"));
    }
    if let Some(leaf) = staged.update_path_leaf_node() {
        let cert = policy::member_cert(id, leaf.credential(), leaf.signature_key().as_slice())?;
        policy::admit(id, group_id, &cert)?;
        policy::renew(id, group_id, sender, &cert)?;
    }
    let mut remaining = Vec::new();
    for member in l.members(id)? {
        if removed.iter().any(|r| r.device_id == member.device_id) {
            continue;
        }
        if (!added.is_empty() || !removed.is_empty()) && id.revocations.revoked.contains(&member.device_id) {
            return Err(Error::new("revoked_member_present", member.device_id));
        }
        remaining.push(member.device_id);
    }
    for member in &added {
        if remaining.contains(&member.device_id) {
            return Err(Error::new("already_member", member.device_id.clone()));
        }
        remaining.push(member.device_id.clone());
    }
    Ok((added, removed))
}
