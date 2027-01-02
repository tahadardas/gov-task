//! Genuine OpenMLS fixtures; no fake clock. Raw calls are only used to construct
//! historical expired leaves / adversarial commits which production policy rejects.
use crate::{api, cert::{self, DeviceCert}, message, mls, policy, seal, state::{self, GroupState, Identity}};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use openmls::prelude::{tls_codec::*, *};
use openmls_basic_credential::SignatureKeyPair;
use openmls_traits::OpenMlsProvider;
use serde_json::{json, Value};

const GROUP: &str = "task:renewal:CHAT";
struct Device { id: Identity, group: GroupState, key: [u8; 32] }
fn identity(secret: &[u8], name: &str, admin: bool) -> Identity {
    let mut id = mls::create_identity().unwrap();
    id.authority = cert::public_of(secret).unwrap().to_vec();
    let certificate = DeviceCert { device_id: name.into(), user_id: format!("u-{name}"), username: name.into(),
        admin, managed: true, mls_key: B64.encode(&id.mls_public), auth_key: String::new(), issued_at: 0, expires_at: 4_000_000_000 };
    id.credential = cert::sign_cert(secret, &certificate).unwrap();
    id
}
fn pair() -> ([u8; 32], Device, Device) {
    let secret = seal::random::<32>().unwrap();
    let one = identity(&secret, "manager", true);
    let mut two = identity(&secret, "phone", false);
    let group = mls::create_group(&one, GROUP).unwrap();
    let packages = mls::key_packages(&mut two, 1).unwrap();
    let added = mls::commit(&one, &group, &packages, &[]).unwrap();
    let group = mls::merge(&one, &added.state).unwrap().0;
    let joined = mls::join(&mut two, GROUP, &added.welcome.unwrap()).unwrap();
    (secret, Device { id: one, group, key: seal::random().unwrap() },
        Device { id: two, group: joined.state, key: seal::random().unwrap() })
}
fn signed(secret: &[u8], device: &Device, change: impl FnOnce(&mut DeviceCert)) -> Vec<u8> {
    let mut certificate = device.id.cert().unwrap();
    change(&mut certificate);
    cert::sign_cert(secret, &certificate).unwrap()
}
fn request(device: &Device, op: &str) -> Value {
    json!({"op":op,"key":B64.encode(device.key),"identity":B64.encode(state::save_identity(&device.key,&device.id).unwrap()),
        "group_id":GROUP,"group":B64.encode(state::save_group(&device.key,&device.group).unwrap())})
}
fn call(request: Value) -> Value {
    serde_json::from_slice(&api::call(&serde_json::to_vec(&request).unwrap())).unwrap()
}
fn renew(device: &mut Device, signed: &[u8]) -> Value {
    let mut req = request(device, "group.renew_credential");
    req["credential"] = json!(B64.encode(signed));
    let out = call(req);
    if out["ok"] == true {
        device.id = state::load_identity(&device.key, &B64.decode(out["identity"].as_str().unwrap()).unwrap()).unwrap();
        device.group = state::load_group(&device.key, GROUP, &B64.decode(out["group"].as_str().unwrap()).unwrap()).unwrap();
    }
    out
}
fn parameters(id: &Identity, signed: &[u8]) -> LeafNodeParameters {
    LeafNodeParameters::builder().with_credential_with_key(CredentialWithKey {
        credential: BasicCredential::new(signed.to_vec()).into(), signature_key: id.mls_public.clone().into(),
    }).build()
}
fn raw_update(device: &Device, signed: &[u8], add: Vec<KeyPackage>) -> (GroupState, Vec<u8>) {
    let mut loaded = mls::load(&device.id, &device.group).unwrap();
    let bundle = loaded.group.commit_builder().force_self_update(true)
        .leaf_node_parameters(parameters(&device.id, signed)).consume_proposal_store(false).propose_adds(add)
        .load_psks(loaded.provider.storage()).unwrap()
        .build(loaded.provider.rand(), loaded.provider.crypto(), &loaded.signer, |_| true).unwrap()
        .stage_commit(&loaded.provider).unwrap();
    let wire = bundle.into_messages().0.tls_serialize_detached().unwrap();
    loaded.group.merge_pending_commit(&loaded.provider).unwrap();
    (loaded.save(GROUP).unwrap(), wire)
}
fn raw_receive(device: &mut Device, wire: &[u8]) {
    let mut loaded = mls::load(&device.id, &device.group).unwrap();
    let protocol = match MlsMessageIn::tls_deserialize_exact(wire).unwrap().extract() {
        MlsMessageBodyIn::PrivateMessage(message) => ProtocolMessage::from(message), _ => panic!("private commit expected"),
    };
    let processed = loaded.group.process_message(&loaded.provider, protocol).unwrap();
    let ProcessedMessageContent::StagedCommitMessage(staged) = processed.into_content() else { panic!("commit expected") };
    loaded.group.merge_staged_commit(&loaded.provider, *staged).unwrap();
    device.group = loaded.save(GROUP).unwrap();
}
fn expired_leaf(secret: &[u8], device: &mut Device, peer: &mut Device) {
    let expired = signed(secret, device, |cert| cert.expires_at = policy::now() - 60);
    let (group, wire) = raw_update(device, &expired, vec![]);
    device.group = group;
    device.id.credential = expired;
    raw_receive(peer, &wire);
}
fn merge_and_receive(device: &mut Device, peer: &mut Device, out: &Value) {
    assert_eq!(out["ok"], true, "{out}");
    assert!(out["welcome"].is_null());
    let loaded = mls::load(&device.id, &device.group).unwrap();
    assert_eq!(loaded.epoch(), out["base_epoch"].as_u64().unwrap());
    assert!(loaded.group.pending_commit().is_some());
    device.group = mls::merge(&device.id, &device.group).unwrap().0;
    peer.group = message::process(&peer.id, &peer.group, &B64.decode(out["commit"].as_str().unwrap()).unwrap()).unwrap().0;
}
fn assert_message(device: &mut Device, peer: &mut Device) {
    let encrypted = message::encrypt(&device.id, &device.group, b"after renewal", b"renewal-msg").unwrap();
    device.group = encrypted.state;
    let (group, _, content) = message::process(&peer.id, &peer.group, &encrypted.message).unwrap();
    peer.group = group;
    let message::Processed::Application { plaintext, aad, .. } = content else { panic!("application expected") };
    assert_eq!(plaintext, b"after renewal");
    assert_eq!(aad, b"renewal-msg");
}

#[test]
fn valid_renewal_stages_then_merges_and_peer_decrypts() {
    let (secret, mut one, mut two) = pair();
    let new = signed(&secret, &one, |cert| { cert.issued_at = policy::now() - 1; cert.username = "renewed".into(); });
    let out = renew(&mut one, &new);
    assert_eq!(out["ok"], true, "{out}");
    assert_eq!(message::encrypt(&one.id, &one.group, b"pending", b"").err().unwrap().code, "commit_pending");
    merge_and_receive(&mut one, &mut two, &out);
    assert_message(&mut one, &mut two);
}

#[test]
fn expired_old_leaf_can_only_recover_with_valid_pure_renewal() {
    let (secret, mut one, mut two) = pair();
    expired_leaf(&secret, &mut one, &mut two);
    assert_eq!(message::encrypt(&one.id, &one.group, b"expired", b"").err().unwrap().code, "expired_certificate");
    let mut loaded = mls::load(&one.id, &one.group).unwrap();
    let expired_message = loaded.group.create_message(&loaded.provider, &loaded.signer, b"expired sender").unwrap()
        .tls_serialize_detached().unwrap();
    assert_eq!(message::process(&two.id, &two.group, &expired_message).err().unwrap().code, "expired_certificate");
    let new = signed(&secret, &one, |cert| { cert.expires_at = 4_000_000_000; cert.issued_at = policy::now() - 1; });
    let out = renew(&mut one, &new);
    merge_and_receive(&mut one, &mut two, &out);
    assert_message(&mut one, &mut two);
}

#[test]
fn renewal_rejects_device_or_user_identity_changes() {
    for change_user in [false, true] {
        let (secret, mut one, two) = pair();
        let new = signed(&secret, &one, |cert| {
            if change_user { cert.user_id = "another-user".into(); } else { cert.device_id = "another-device".into(); }
        });
        assert_eq!(renew(&mut one, &new)["error"], "identity_changed");
        let (_, wire) = raw_update(&one, &new, vec![]);
        assert_eq!(message::process(&two.id, &two.group, &wire).err().unwrap().code, "identity_changed");
    }
}

#[test]
fn renewal_rejects_wrong_root_and_expired_new_certificate() {
    let (secret, mut one, two) = pair();
    let other = seal::random::<32>().unwrap();
    let wrong_root = signed(&other, &one, |_| {});
    assert_eq!(renew(&mut one, &wrong_root)["error"], "untrusted_signature");
    let (_, wire) = raw_update(&one, &wrong_root, vec![]);
    assert_eq!(message::process(&two.id, &two.group, &wire).err().unwrap().code, "untrusted_signature");
    let expired = signed(&secret, &one, |cert| cert.expires_at = policy::now() - 60);
    assert_eq!(renew(&mut one, &expired)["error"], "expired_certificate");
}

#[test]
fn revoked_device_cannot_renew_even_with_new_root_signed_certificate() {
    let (secret, mut one, mut two) = pair();
    let new = signed(&secret, &one, |_| {});
    let (_, wire) = raw_update(&one, &new, vec![]);
    one.id.revocations.revoked.push("manager".into());
    two.id.revocations.revoked.push("manager".into());
    assert_eq!(renew(&mut one, &new)["error"], "revoked_device");
    assert_eq!(message::process(&two.id, &two.group, &wire).err().unwrap().code, "revoked_device");
}

#[test]
fn revocation_between_staging_and_acceptance_blocks_own_renewal_merge() {
    let (secret, mut one, _) = pair();
    let new = signed(&secret, &one, |_| {});
    let out = renew(&mut one, &new);
    assert_eq!(out["ok"], true, "{out}");
    one.id.revocations.revoked.push("manager".into());
    assert_eq!(mls::merge(&one.id, &one.group).err().unwrap().code, "revoked_device");
    let commit = B64.decode(out["commit"].as_str().unwrap()).unwrap();
    assert_eq!(message::process(&one.id, &one.group, &commit).err().unwrap().code, "revoked_device");
}

#[test]
fn renewal_rejects_signature_key_switch_on_send_and_receive() {
    let (secret, mut one, two) = pair();
    let new_signer = SignatureKeyPair::new(mls::SUITE.signature_algorithm()).unwrap();
    let new = signed(&secret, &one, |cert| cert.mls_key = B64.encode(new_signer.public()));
    assert_eq!(renew(&mut one, &new)["error"], "identity_changed");
    let mut loaded = mls::load(&one.id, &one.group).unwrap();
    let credential_with_key = CredentialWithKey { credential: BasicCredential::new(new).into(), signature_key: new_signer.public().into() };
    let bundle = loaded.group.self_update_with_new_signer(&loaded.provider, &loaded.signer,
        openmls::credentials::NewSignerBundle { signer: &new_signer, credential_with_key: credential_with_key.clone() },
        LeafNodeParameters::builder().with_credential_with_key(credential_with_key).build()).unwrap();
    let wire = bundle.into_messages().0.tls_serialize_detached().unwrap();
    assert_eq!(message::process(&two.id, &two.group, &wire).err().unwrap().code, "identity_changed");
}

#[test]
fn expired_old_credential_cannot_smuggle_add_into_renewal() {
    let (secret, mut one, mut two) = pair();
    expired_leaf(&secret, &mut one, &mut two);
    let new = signed(&secret, &one, |cert| cert.expires_at = 4_000_000_000);
    let mut third = identity(&secret, "third", false);
    let kp = mls::key_packages(&mut third, 1).unwrap().remove(0);
    let loaded = mls::load(&one.id, &one.group).unwrap();
    let kp = KeyPackageIn::tls_deserialize_exact(&kp).unwrap().validate(loaded.provider.crypto(), ProtocolVersion::Mls10).unwrap();
    let (_, wire) = raw_update(&one, &new, vec![kp]);
    assert_eq!(message::process(&two.id, &two.group, &wire).err().unwrap().code, "expired_certificate");
}

#[test]
fn root_signed_promotion_only_authorizes_membership_after_leaf_merge() {
    let (secret, mut manager, mut phone) = pair();
    let new = signed(&secret, &phone, |cert| cert.admin = true);
    let mut enrollment = request(&phone, "identity.enroll");
    enrollment["credential"] = json!(B64.encode(&new));
    enrollment["authority"] = json!(B64.encode(&phone.id.authority));
    let enrolled = call(enrollment);
    assert_eq!(enrolled["ok"], true, "{enrolled}");
    phone.id = state::load_identity(&phone.key, &B64.decode(enrolled["identity"].as_str().unwrap()).unwrap()).unwrap();
    let mut third = identity(&secret, "third", false);
    let packages = mls::key_packages(&mut third, 1).unwrap();
    assert_eq!(mls::commit(&phone.id, &phone.group, &packages, &[]).err().unwrap().code, "not_authorized");
    let loaded = mls::load(&phone.id, &phone.group).unwrap();
    let kp = KeyPackageIn::tls_deserialize_exact(&packages[0]).unwrap().validate(loaded.provider.crypto(), ProtocolVersion::Mls10).unwrap();
    let (_, smuggled) = raw_update(&phone, &new, vec![kp]);
    assert_eq!(message::process(&manager.id, &manager.group, &smuggled).err().unwrap().code, "rejected_commit");
    let out = renew(&mut phone, &new);
    merge_and_receive(&mut phone, &mut manager, &out);
    let added = mls::commit(&phone.id, &phone.group, &packages, &[]).unwrap();
    assert!(message::process(&manager.id, &manager.group, &added.commit).is_ok());
}

#[test]
fn certificate_issue_time_tolerates_bounded_clock_skew() {
    let (_secret, one, _two) = pair();
    let mut cert = one.id.cert().unwrap();
    cert.issued_at = policy::now() + 300; cert.expires_at = policy::now() + 86_400;
    assert!(policy::admit(&one.id, "11111111-1111-4111-8111-111111111111:WORK", &cert).is_ok());
    cert.issued_at = policy::now() + policy::MAX_CLOCK_SKEW_SECONDS + 600;
    assert_eq!(policy::admit(&one.id, "11111111-1111-4111-8111-111111111111:WORK", &cert).err().unwrap().code, "invalid_certificate");
    cert.issued_at = policy::now() - 10; cert.expires_at = policy::now() - 1;
    assert_eq!(policy::admit(&one.id, "11111111-1111-4111-8111-111111111111:WORK", &cert).err().unwrap().code, "expired_certificate");
}
