//! Security behaviour of the crypto core, driven only through the same JSON
//! surface the Windows and Android clients use.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use tm_crypto::api;

fn call(req: Value) -> Value {
    serde_json::from_slice(&api::call(&serde_json::to_vec(&req).unwrap())).unwrap()
}

fn ok(req: Value) -> Value {
    let op = req["op"].clone();
    let out = call(req);
    assert_eq!(out["ok"], true, "{op} failed: {out}");
    out
}

fn fails(req: Value, code: &str) {
    let out = call(req);
    assert_eq!(out["ok"], false, "expected {code}, got success: {out}");
    assert_eq!(out["error"], code, "{out}");
}

fn s(v: &Value) -> String {
    v.as_str().expect("string").to_string()
}

struct Authority {
    secret: String,
    public: String,
}

fn authority() -> Authority {
    let a = ok(json!({"op":"authority.generate"}));
    Authority { secret: s(&a["secret"]), public: s(&a["public"]) }
}

struct Device {
    key: String,
    identity: String,
    id: String,
    groups: std::collections::HashMap<String, String>,
}

fn device(a: &Authority, name: &str, admin: bool, managed: bool) -> Device {
    let key = B64.encode([name.len() as u8; 32]);
    let created = ok(json!({"op":"identity.create","key":key}));
    let cert = json!({"device_id":name,"user_id":format!("u-{name}"),"username":name,"admin":admin,
        "managed":managed,"mls_key":created["mls_key"],"auth_key":"","issued_at":0,"expires_at":4_000_000_000i64});
    let cred = ok(json!({"op":"authority.sign_cert","secret":a.secret,"cert":cert}));
    let enrolled = ok(json!({"op":"identity.enroll","key":key,"identity":created["identity"],
        "credential":cred["credential"],"authority":a.public}));
    Device { key, identity: s(&enrolled["identity"]), id: name.into(), groups: Default::default() }
}

impl Device {
    fn key_package(&mut self) -> String {
        let r = ok(json!({"op":"identity.key_packages","key":self.key,"identity":self.identity,"count":1}));
        self.identity = s(&r["identity"]);
        s(&r["key_packages"][0])
    }

    fn create(&mut self, g: &str) {
        let r = ok(json!({"op":"group.create","key":self.key,"identity":self.identity,"group_id":g}));
        self.groups.insert(g.into(), s(&r["group"]));
    }

    fn req(&self, op: &str, g: &str) -> Value {
        json!({"op":op,"key":self.key,"identity":self.identity,"group_id":g,"group":self.groups[g]})
    }

    /// Commit and merge, as the client does after the server accepts.
    fn commit(&mut self, g: &str, add: &[String], remove: &[&str]) -> (String, Option<String>) {
        let mut r = self.req("group.commit", g);
        r["add"] = json!(add);
        r["remove"] = json!(remove);
        let out = ok(r);
        self.groups.insert(g.into(), s(&out["group"]));
        let merged = ok(self.req("group.merge", g));
        self.groups.insert(g.into(), s(&merged["group"]));
        (s(&out["commit"]), out["welcome"].as_str().map(String::from))
    }

    fn join(&mut self, g: &str, welcome: &str) -> Value {
        let r = ok(json!({"op":"group.join","key":self.key,"identity":self.identity,"group_id":g,"welcome":welcome}));
        self.identity = s(&r["identity"]);
        self.groups.insert(g.into(), s(&r["group"]));
        r
    }

    fn encrypt(&mut self, g: &str, text: &str) -> String {
        let mut r = self.req("group.encrypt", g);
        r["plaintext"] = json!(B64.encode(text));
        r["aad"] = json!(B64.encode("msg-1"));
        let out = ok(r);
        self.groups.insert(g.into(), s(&out["group"]));
        s(&out["message"])
    }

    fn process_req(&self, g: &str, message: &str) -> Value {
        let mut r = self.req("group.process", g);
        r["message"] = json!(message);
        r
    }

    fn process(&mut self, g: &str, message: &str) -> Value {
        let out = ok(self.process_req(g, message));
        self.groups.insert(g.into(), s(&out["group"]));
        out
    }

    fn read(&mut self, g: &str, message: &str) -> String {
        let out = self.process(g, message);
        assert_eq!(out["kind"], "application");
        String::from_utf8(B64.decode(s(&out["plaintext"])).unwrap()).unwrap()
    }
}

const CHAT: &str = "task:11111111:CHAT";

#[test]
fn two_way_messages_with_verified_sender_and_no_plaintext_on_wire() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "employee-phone", false, false);
    manager.create(CHAT);
    let (_, welcome) = manager.commit(CHAT, &[phone.key_package()], &[]);
    let joined = phone.join(CHAT, &welcome.unwrap());
    assert_eq!(joined["members"].as_array().unwrap().len(), 2);

    let secret = "SECRET-SYNTHETIC-PAYLOAD-4417";
    let wire = manager.encrypt(CHAT, secret);
    let raw = B64.decode(&wire).unwrap();
    assert!(!raw.windows(secret.len()).any(|w| w == secret.as_bytes()));

    let out = phone.process(CHAT, &wire);
    assert_eq!(B64.decode(s(&out["plaintext"])).unwrap(), secret.as_bytes());
    assert_eq!(out["sender"]["device_id"], "manager-pc");
    assert_eq!(out["aad"], B64.encode("msg-1"));

    let back = phone.encrypt(CHAT, "تم الاستلام");
    assert_eq!(manager.read(CHAT, &back), "تم الاستلام");
}

#[test]
fn removed_device_cannot_read_new_messages() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut one = device(&a, "one", false, false);
    let mut two = device(&a, "two", false, false);
    manager.create(CHAT);
    let kps = [one.key_package(), two.key_package()];
    let (_, welcome) = manager.commit(CHAT, &kps, &[]);
    let welcome = welcome.unwrap();
    one.join(CHAT, &welcome);
    two.join(CHAT, &welcome);

    let (commit, _) = manager.commit(CHAT, &[], &["two"]);
    assert_eq!(one.process(CHAT, &commit)["removed"][0]["device_id"], "two");
    assert_eq!(two.process(CHAT, &commit)["self_removed"], true);

    let wire = manager.encrypt(CHAT, "after removal");
    assert_eq!(one.read(CHAT, &wire), "after removal");
    fails(two.process_req(CHAT, &wire), "decrypt_failed");
}

#[test]
fn newly_added_device_cannot_read_history() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut late = device(&a, "late", false, false);
    manager.create(CHAT);
    let old = manager.encrypt(CHAT, "before joining");
    let (_, welcome) = manager.commit(CHAT, &[late.key_package()], &[]);
    late.join(CHAT, &welcome.unwrap());
    fails(late.process_req(CHAT, &old), "decrypt_failed");
}

#[test]
fn offline_device_catches_up_across_several_epochs() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    let mut extra = device(&a, "extra", false, false);
    manager.create(CHAT);
    let (_, welcome) = manager.commit(CHAT, &[phone.key_package()], &[]);
    phone.join(CHAT, &welcome.unwrap());

    let m1 = manager.encrypt(CHAT, "one");
    let (c1, _) = manager.commit(CHAT, &[extra.key_package()], &[]);
    let m2 = manager.encrypt(CHAT, "two");
    let (c2, _) = manager.commit(CHAT, &[], &["extra"]);
    let m3 = manager.encrypt(CHAT, "three");

    assert_eq!(phone.read(CHAT, &m1), "one");
    phone.process(CHAT, &c1);
    assert_eq!(phone.read(CHAT, &m2), "two");
    phone.process(CHAT, &c2);
    assert_eq!(phone.read(CHAT, &m3), "three");
}

#[test]
fn server_cannot_inject_an_uncertified_device() {
    let real = authority();
    let attacker = authority();
    let mut manager = device(&real, "manager-pc", true, true);
    let mut ghost = device(&attacker, "ghost", false, false);
    manager.create(CHAT);
    let mut r = manager.req("group.commit", CHAT);
    r["add"] = json!([ghost.key_package()]);
    r["remove"] = json!([]);
    fails(r, "untrusted_signature");
}

#[test]
fn employee_device_cannot_change_membership() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    let mut friend = device(&a, "friend", false, false);
    manager.create(CHAT);
    let (_, welcome) = manager.commit(CHAT, &[phone.key_package()], &[]);
    phone.join(CHAT, &welcome.unwrap());
    let mut r = phone.req("group.commit", CHAT);
    r["add"] = json!([friend.key_package()]);
    r["remove"] = json!([]);
    fails(r, "not_authorized");
    fails(json!({"op":"group.create","key":phone.key,"identity":phone.identity,"group_id":"task:2:CHAT"}),
          "not_authorized");
}

#[test]
fn personal_device_is_refused_in_restricted_group() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    let g = "task:11111111:RESTRICTED";
    manager.create(g);
    let mut r = manager.req("group.commit", g);
    r["add"] = json!([phone.key_package()]);
    r["remove"] = json!([]);
    fails(r, "unmanaged_device");
}

#[test]
fn revocation_freezes_publishing_until_member_is_removed() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    manager.create(CHAT);
    let (_, welcome) = manager.commit(CHAT, &[phone.key_package()], &[]);
    phone.join(CHAT, &welcome.unwrap());

    let list = ok(json!({"op":"authority.sign_revocations","secret":a.secret,"seq":1,"revoked":["phone"]}));
    let applied = ok(json!({"op":"identity.revocations","key":manager.key,"identity":manager.identity,"signed":list["signed"]}));
    manager.identity = s(&applied["identity"]);
    let mut r = manager.req("group.encrypt", CHAT);
    r["plaintext"] = json!(B64.encode("x"));
    r["aad"] = json!("");
    fails(r, "revoked_member_present");

    manager.commit(CHAT, &[], &["phone"]);
    manager.encrypt(CHAT, "clean again");

    let old = ok(json!({"op":"authority.sign_revocations","secret":a.secret,"seq":0,"revoked":[]}));
    fails(json!({"op":"identity.revocations","key":manager.key,"identity":manager.identity,"signed":old["signed"]}),
          "rollback");
}

#[test]
fn tampered_message_wrong_group_and_wrong_state_key_are_rejected() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    manager.create(CHAT);
    let (_, welcome) = manager.commit(CHAT, &[phone.key_package()], &[]);
    let welcome = welcome.unwrap();
    fails(json!({"op":"group.join","key":phone.key,"identity":phone.identity,"group_id":"task:other:CHAT","welcome":welcome}),
          "wrong_group");
    phone.join(CHAT, &welcome);

    let mut wire = B64.decode(manager.encrypt(CHAT, "payload")).unwrap();
    let last = wire.len() - 1;
    wire[last] ^= 1;
    fails(phone.process_req(CHAT, &B64.encode(&wire)), "decrypt_failed");

    let mut r = phone.req("group.members", CHAT);
    r["key"] = json!(B64.encode([0u8; 32]));
    fails(r, "auth_failed");
}

#[test]
fn discarded_commit_leaves_group_usable() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    manager.create(CHAT);
    let mut r = manager.req("group.commit", CHAT);
    r["add"] = json!([phone.key_package()]);
    r["remove"] = json!([]);
    let out = ok(r);
    manager.groups.insert(CHAT.into(), s(&out["group"]));
    let discarded = ok(manager.req("group.discard", CHAT));
    manager.groups.insert(CHAT.into(), s(&discarded["group"]));
    let members = ok(manager.req("group.members", CHAT));
    assert_eq!(members["members"].as_array().unwrap().len(), 1);
    assert_eq!(members["epoch"], 0);
    manager.encrypt(CHAT, "still works");
}

#[test]
fn own_commit_echo_merges_the_pending_commit() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    manager.create(CHAT);
    let mut r = manager.req("group.commit", CHAT);
    r["add"] = json!([phone.key_package()]);
    r["remove"] = json!([]);
    let out = ok(r);
    manager.groups.insert(CHAT.into(), s(&out["group"]));
    let echoed = manager.process(CHAT, &s(&out["commit"]));
    assert_eq!(echoed["kind"], "own_commit");
    assert_eq!(echoed["epoch"], 1);
}

#[test]
fn losing_a_commit_race_drops_the_pending_commit() {
    let a = authority();
    let mut first = device(&a, "manager-pc", true, true);
    let mut second = device(&a, "manager-phone", true, false);
    let mut extra = device(&a, "extra", false, false);
    first.create(CHAT);
    let (_, welcome) = first.commit(CHAT, &[second.key_package()], &[]);
    second.join(CHAT, &welcome.unwrap());

    let mut r = second.req("group.commit", CHAT);
    r["add"] = json!([]);
    r["remove"] = json!([]);
    let mine = ok(r);
    second.groups.insert(CHAT.into(), s(&mine["group"]));

    let (winner, _) = first.commit(CHAT, &[extra.key_package()], &[]);
    assert_eq!(second.process(CHAT, &winner)["kind"], "commit");
    let members = ok(second.req("group.members", CHAT));
    assert_eq!(members["pending_commit"], false);
    let wire = second.encrypt(CHAT, "in sync");
    assert_eq!(first.read(CHAT, &wire), "in sync");
}

#[test]
fn attachments_round_trip_and_reject_modification() {
    for size in [0usize, 1, 65_536, 65_537, 300_000] {
        let data: Vec<u8> = (0..size).map(|i| (i % 251) as u8).collect();
        let mut len = 0usize;
        // SAFETY: pointers come from live buffers; results freed with tm_free.
        unsafe {
            let p = tm_crypto::tm_attachment_seal(data.as_ptr(), data.len(), &mut len);
            assert!(!p.is_null());
            let blob = std::slice::from_raw_parts(p, len).to_vec();
            tm_crypto::tm_free(p, len);
            let (key, sealed) = blob.split_at(32);
            assert_eq!(&sealed[..4], b"TMA1", "legacy C ABI must not change format");

            let mut out_len = 0usize;
            let o = tm_crypto::tm_attachment_open(key.as_ptr(), sealed.as_ptr(), sealed.len(), &mut out_len);
            assert!(!o.is_null(), "size {size}");
            assert_eq!(std::slice::from_raw_parts(o, out_len), &data[..]);
            tm_crypto::tm_free(o, out_len);

            let mut bad = sealed.to_vec();
            *bad.last_mut().unwrap() ^= 1;
            assert!(tm_crypto::tm_attachment_open(key.as_ptr(), bad.as_ptr(), bad.len(), &mut out_len).is_null());
            let cut = &sealed[..sealed.len() - 1];
            assert!(tm_crypto::tm_attachment_open(key.as_ptr(), cut.as_ptr(), cut.len(), &mut out_len).is_null());
        }
    }
}

#[test]
fn application_replay_and_envelope_relabeling_are_rejected() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    manager.create(CHAT);
    let (_, welcome) = manager.commit(CHAT, &[phone.key_package()], &[]);
    phone.join(CHAT, &welcome.unwrap());
    let wire = manager.encrypt(CHAT, "once");
    let mut mislabeled = phone.process_req(CHAT, &wire);
    mislabeled["expected_aad"] = json!(B64.encode("different-message-id"));
    fails(mislabeled, "aad_mismatch");
    // A rejected response exposes no plaintext/state; persisted input remains usable.
    let mut correct = phone.process_req(CHAT, &wire);
    correct["expected_aad"] = json!(B64.encode("msg-1"));
    let out = ok(correct);
    phone.groups.insert(CHAT.into(), s(&out["group"]));
    fails(phone.process_req(CHAT, &wire), "decrypt_failed");
}

#[test]
fn epoch_commit_replay_and_future_epoch_are_rejected() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    manager.create(CHAT);
    let (_, welcome) = manager.commit(CHAT, &[phone.key_package()], &[]);
    phone.join(CHAT, &welcome.unwrap());
    let (commit, _) = manager.commit(CHAT, &[], &[]);
    let wire = manager.encrypt(CHAT, "new epoch");
    fails(phone.process_req(CHAT, &wire), "decrypt_failed");
    phone.process(CHAT, &commit);
    fails(phone.process_req(CHAT, &commit), "decrypt_failed");
    assert_eq!(phone.read(CHAT, &wire), "new epoch");
}

#[test]
fn revocation_sequence_equivocation_and_unrevocation_are_rejected() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let signed = ok(json!({"op":"authority.sign_revocations","secret":a.secret,"seq":1,"revoked":["phone"]}));
    let applied = ok(json!({"op":"identity.revocations","key":manager.key,"identity":manager.identity,"signed":signed["signed"]}));
    manager.identity = s(&applied["identity"]);
    ok(json!({"op":"identity.revocations","key":manager.key,"identity":manager.identity,"signed":signed["signed"]}));
    for seq in [1, 2] {
        let replacement = ok(json!({"op":"authority.sign_revocations","secret":a.secret,"seq":seq,"revoked":[]}));
        fails(json!({"op":"identity.revocations","key":manager.key,"identity":manager.identity,"signed":replacement["signed"]}), "rollback");
    }
}

#[test]
fn revoked_self_cannot_create_or_publish_key_packages() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let list = ok(json!({"op":"authority.sign_revocations","secret":a.secret,"seq":1,"revoked":[manager.id]}));
    let applied = ok(json!({"op":"identity.revocations","key":manager.key,"identity":manager.identity,"signed":list["signed"]}));
    manager.identity = s(&applied["identity"]);
    fails(json!({"op":"identity.key_packages","key":manager.key,"identity":manager.identity,"count":1}), "revoked_device");
    fails(json!({"op":"group.create","key":manager.key,"identity":manager.identity,"group_id":CHAT}), "revoked_device");
}

#[test]
fn enrollment_rejects_expired_future_and_wrong_key_credentials() {
    let a = authority();
    let key = B64.encode([7u8; 32]);
    let created = ok(json!({"op":"identity.create","key":key}));
    for (issued, expires, mls_key, error) in [
        (0i64, 1i64, created["mls_key"].clone(), "expired_certificate"),
        (3_999_999_999, 4_000_000_000, created["mls_key"].clone(), "invalid_certificate"),
        (0, 4_000_000_000, json!(B64.encode([1u8; 32])), "untrusted_member"),
    ] {
        let cert = json!({"device_id":"d","user_id":"u","username":"u","admin":true,"managed":true,
            "mls_key":mls_key,"auth_key":"","issued_at":issued,"expires_at":expires});
        let cred = ok(json!({"op":"authority.sign_cert","secret":a.secret,"cert":cert}));
        fails(json!({"op":"identity.enroll","key":key,"identity":created["identity"],"credential":cred["credential"],"authority":a.public}), error);
    }
}

#[test]
fn versioned_attachments_authenticate_external_context() {
    let aad = B64.encode(r#"["task:11111111:CHAT","msg-7","file-3","report.pdf","application/pdf",7]"#);
    let plain = B64.encode("payload");
    let out = ok(json!({"op":"attachment.seal","data":plain,"aad":aad}));
    assert_eq!(out["version"], 2);
    assert_eq!(&B64.decode(s(&out["data"])).unwrap()[..4], b"TMA2");
    let opened = ok(json!({"op":"attachment.open","key":out["key"],"data":out["data"],"aad":aad}));
    assert_eq!(opened["data"], plain);
    fails(json!({"op":"attachment.open","key":out["key"],"data":out["data"],"aad":B64.encode("relabeled")}), "auth_failed");
    fails(json!({"op":"attachment.seal","data":plain,"aad":""}), "bad_aad");
}

#[test]
fn pinned_authority_cannot_be_replaced() {
    let a = authority();
    let other = authority();
    let manager = device(&a, "manager-pc", true, true);
    let info = ok(json!({"op":"identity.info","key":manager.key,"identity":manager.identity}));
    let cred = ok(json!({"op":"authority.sign_cert","secret":other.secret,"cert":info["cert"]}));
    fails(json!({"op":"identity.enroll","key":manager.key,"identity":manager.identity,
        "credential":cred["credential"],"authority":other.public}), "authority_changed");
}

#[test]
fn welcome_key_package_is_single_use_after_persistence() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    manager.create(CHAT);
    let (_, welcome) = manager.commit(CHAT, &[phone.key_package()], &[]);
    let welcome = welcome.unwrap();
    phone.join(CHAT, &welcome);
    fails(json!({"op":"group.join","key":phone.key,"identity":phone.identity,"group_id":CHAT,"welcome":welcome}), "welcome_rejected");
}

#[test]
fn authenticated_state_alone_does_not_prevent_snapshot_rollback() {
    let a = authority();
    let mut manager = device(&a, "manager-pc", true, true);
    let mut phone = device(&a, "phone", false, false);
    manager.create(CHAT);
    let (_, welcome) = manager.commit(CHAT, &[phone.key_package()], &[]);
    phone.join(CHAT, &welcome.unwrap());
    let snapshot = phone.groups[CHAT].clone();
    let wire = manager.encrypt(CHAT, "once per persisted ratchet");
    phone.process(CHAT, &wire);
    fails(phone.process_req(CHAT, &wire), "decrypt_failed");
    // This is an explicit limitation, not a promise of rollback protection.
    phone.groups.insert(CHAT.into(), snapshot);
    assert_eq!(phone.read(CHAT, &wire), "once per persisted ratchet");
}
