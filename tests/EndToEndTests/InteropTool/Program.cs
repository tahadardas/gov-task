// Windows side of the Windows/Android E2EE proof.
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using TaskManagement.Crypto;

var (step, dir) = (args[0], args[1]);
const string Group = "task:interop:CHAT";

string PathOf(string name) => Path.Combine(dir, name);
byte[] Read(string name) => File.ReadAllBytes(PathOf(name));
void Write(string name, byte[] data) => File.WriteAllBytes(PathOf(name), data);
JsonObject Json(string name) => JsonNode.Parse(File.ReadAllText(PathOf(name)))!.AsObject();
void Out(string name, JsonObject o) => File.WriteAllText(PathOf(name), o.ToJsonString());
static string B64(byte[] b) => Convert.ToBase64String(b);
static string Sha(byte[] b) => B64(SHA256.HashData(b));

byte[] Key() => Read("win.key");

string Encrypt(string text, string aad)
{
    var r = CryptoCore.Call("group.encrypt", ("key", Key()), ("identity", Read("win.identity")), ("group_id", Group),
        ("group", Read("win.group")), ("plaintext", Encoding.UTF8.GetBytes(text)), ("aad", Encoding.UTF8.GetBytes(aad)));
    Write("win.group", r.Bytes("group"));
    return (string)r["message"]!;
}

(string Commit, string? Welcome) Commit(string[] add, string[] remove)
{
    var r = CryptoCore.Call("group.commit", ("key", Key()), ("identity", Read("win.identity")), ("group_id", Group),
        ("group", Read("win.group")), ("add", new JsonArray([.. add.Select(a => (JsonNode)a)])), ("remove", remove));
    var merged = CryptoCore.Call("group.merge", ("key", Key()), ("identity", Read("win.identity")),
        ("group_id", Group), ("group", r.Bytes("group")));
    Write("win.group", merged.Bytes("group"));
    return ((string)r["commit"]!, (string?)r["welcome"]);
}

JsonObject Certificate(string device, bool admin, string mlsKey) => new()
{
    ["device_id"] = device, ["user_id"] = "user-" + device, ["username"] = device, ["admin"] = admin,
    ["managed"] = admin, ["mls_key"] = mlsKey, ["auth_key"] = "", ["issued_at"] = 0, ["expires_at"] = 4_000_000_000L,
};

switch (step)
{
    case "w1": // authority + manager identity + phone certificate
    {
        Write("win.key", RandomNumberGenerator.GetBytes(32));
        var authority = CryptoCore.Call("authority.generate");
        var mine = CryptoCore.Call("identity.create", ("key", Key()));
        var cred = CryptoCore.Call("authority.sign_cert", ("secret", authority.Bytes("secret")),
            ("cert", Certificate("manager-pc", true, (string)mine["mls_key"]!)));
        var enrolled = CryptoCore.Call("identity.enroll", ("key", Key()), ("identity", mine.Bytes("identity")),
            ("credential", cred.Bytes("credential")), ("authority", authority.Bytes("public")));
        Write("win.identity", enrolled.Bytes("identity"));
        var phone = CryptoCore.Call("authority.sign_cert", ("secret", authority.Bytes("secret")),
            ("cert", Certificate("android-phone", false, (string)Json("out.json")["mls_key"]!)));
        Out("in.json", new JsonObject { ["credential"] = (string)phone["credential"]!, ["authority"] = (string)authority["public"]! });
        break;
    }
    case "w2": // create group, add phone, send message with three attachments
    {
        var kp = (string)Json("out.json")["key_package"]!;
        var created = CryptoCore.Call("group.create", ("key", Key()), ("identity", Read("win.identity")), ("group_id", Group));
        Write("win.group", created.Bytes("group"));
        var (_, welcome) = Commit([kp], []);
        var body = new JsonObject { ["text"] = "رسالة سرية تجريبية من الحاسوب" };
        var input = new JsonObject { ["welcome"] = welcome };
        foreach (var (name, header) in new[] { ("image", "\u0089PNG synthetic"), ("pdf", "%PDF-1.7 synthetic"), ("voice", "OggS synthetic") })
        {
            byte[] plain = [.. Encoding.UTF8.GetBytes(header), .. RandomNumberGenerator.GetBytes(200_000)];
            var (key, data) = CryptoCore.SealAttachment(plain);
            body[name] = new JsonObject { ["key"] = B64(key), ["sha256"] = Sha(plain) };
            input[name] = B64(data);
        }
        input["message"] = Encrypt(body.ToJsonString(), "m1");
        Out("in.json", input);
        break;
    }
    case "w3": // read the phone's reply and attachment, then send again
    {
        var o = Json("out.json");
        var r = CryptoCore.Call("group.process", ("key", Key()), ("identity", Read("win.identity")), ("group_id", Group),
            ("group", Read("win.group")), ("message", o.Bytes("message")));
        Write("win.group", r.Bytes("group"));
        var body = JsonNode.Parse(Encoding.UTF8.GetString(r.Bytes("plaintext")))!.AsObject();
        if ((string?)body["text"] != "تم الاستلام من الهاتف") throw new Exception("reply text mismatch");
        if ((string?)r["sender"]!["device_id"] != "android-phone") throw new Exception("sender mismatch");
        var plain = CryptoCore.OpenAttachment(body.Bytes("key"), o.Bytes("attachment"));
        if (Sha(plain) != (string?)body["sha256"]) throw new Exception("attachment hash mismatch");
        Console.WriteLine($"Windows decrypted the Android reply and a {plain.Length} byte attachment");
        Out("in.json", new JsonObject { ["message"] = Encrypt("رسالة بعد إعادة التشغيل", "m3") });
        break;
    }
    case "w4": // remove the phone and send something it must not read
    {
        var (commit, _) = Commit([], ["android-phone"]);
        Out("in.json", new JsonObject { ["commit"] = commit, ["message"] = Encrypt("بعد الإزالة", "m4") });
        break;
    }
    default:
        throw new ArgumentException("unknown step");
}
Console.WriteLine($"{step} ok");
