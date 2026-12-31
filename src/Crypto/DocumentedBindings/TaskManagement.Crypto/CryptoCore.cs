using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;

namespace TaskManagement.Crypto;

/// <summary>Error reported by the native crypto core; <see cref="Code"/> is stable.</summary>
public sealed class CryptoException(string code, string detail) : Exception($"{code}: {detail}")
{
    public string Code { get; } = code;
}

/// <summary>
/// Thin P/Invoke layer over tm_crypto (Rust, OpenMLS). No cryptography is
/// implemented in C#; buffers are copied and released immediately.
/// </summary>
public static unsafe partial class CryptoCore
{
    private const string Lib = "tm_crypto";

    [LibraryImport(Lib)]
    private static partial byte* tm_call(byte* request, nuint len, nuint* outLen);

    [LibraryImport(Lib)]
    private static partial byte* tm_attachment_seal(byte* data, nuint len, nuint* outLen);

    [LibraryImport(Lib)]
    private static partial byte* tm_attachment_open(byte* key, byte* data, nuint len, nuint* outLen);

    [LibraryImport(Lib)]
    private static partial void tm_free(byte* ptr, nuint len);

    private static byte[] Take(byte* ptr, nuint len)
    {
        try { return new ReadOnlySpan<byte>(ptr, checked((int)len)).ToArray(); }
        finally { tm_free(ptr, len); }
    }

    public static JsonObject Call(JsonObject request)
    {
        var input = Encoding.UTF8.GetBytes(request.ToJsonString());
        byte[] output;
        fixed (byte* p = input)
        {
            nuint len;
            var result = tm_call(p, (nuint)input.Length, &len);
            if (result == null) throw new CryptoException("internal", "no response");
            output = Take(result, len);
        }
        var response = JsonNode.Parse(output)!.AsObject();
        if (response["ok"]?.GetValue<bool>() != true)
            throw new CryptoException((string?)response["error"] ?? "internal", (string?)response["detail"] ?? "");
        return response;
    }

    public static JsonObject Call(string op, params (string Name, object? Value)[] args)
    {
        var request = new JsonObject { ["op"] = op };
        foreach (var (name, value) in args)
        {
            request[name] = value switch
            {
                null => null,
                byte[] b => Convert.ToBase64String(b),
                string s => s,
                int i => i,
                long l => l,
                ulong u => u,
                bool f => f,
                JsonNode n => n,
                IEnumerable<byte[]> many => new JsonArray([.. many.Select(x => (JsonNode)Convert.ToBase64String(x))]),
                IEnumerable<string> many => new JsonArray([.. many.Select(x => (JsonNode)x)]),
                _ => throw new ArgumentException($"unsupported argument type for {name}"),
            };
        }
        return Call(request);
    }

    public static byte[] Bytes(this JsonObject o, string name) =>
        Convert.FromBase64String((string?)o[name] ?? throw new CryptoException("internal", $"missing {name}"));

    public static (byte[] Key, byte[] Sealed) SealAttachment(byte[] plaintext)
    {
        fixed (byte* p = plaintext)
        {
            nuint len;
            var result = tm_attachment_seal(p, (nuint)plaintext.Length, &len);
            if (result == null) throw new CryptoException("seal", "attachment encryption failed");
            var blob = Take(result, len);
            return (blob[..32], blob[32..]);
        }
    }

    /// <summary>TMA2: authenticates the exact agreed UTF-8 envelope context.</summary>
    public static (byte[] Key, byte[] Sealed) SealAttachment(byte[] plaintext, byte[] aad)
    {
        var result = Call("attachment.seal", ("data", plaintext), ("aad", aad));
        return (result.Bytes("key"), result.Bytes("data"));
    }

    /// <summary>Legacy TMA1 needs explicit opt-in and empty AAD; never silently downgrade.</summary>
    public static byte[] OpenAttachment(byte[] key, byte[] sealedData, byte[] aad, bool allowLegacy = false)
    {
        return Call("attachment.open", ("key", key), ("data", sealedData), ("aad", aad),
            ("allow_legacy", allowLegacy)).Bytes("data");
    }

    public static byte[] OpenAttachment(byte[] key, byte[] sealedData)
    {
        if (key.Length != 32) throw new CryptoException("bad_key", "key must be 32 bytes");
        fixed (byte* k = key)
        fixed (byte* p = sealedData)
        {
            nuint len;
            var result = tm_attachment_open(k, p, (nuint)sealedData.Length, &len);
            if (result == null) throw new CryptoException("auth_failed", "attachment was modified or key is wrong");
            return Take(result, len);
        }
    }
}
