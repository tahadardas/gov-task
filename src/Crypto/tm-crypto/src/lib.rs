//! Client-side cryptography for the task system: MLS (RFC 9420) via OpenMLS,
//! AES-256-GCM for attachments and local state.

pub mod api;
mod cert;
mod error;
mod message;
mod mls;
mod policy;
mod seal;
mod state;
#[cfg(test)]
mod renewal_tests;

/// Same UTF-8 JSON dispatcher as tm_call; wasm-bindgen generates the JS glue.
/// No keys or state are retained in JavaScript by this wrapper.
#[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = cryptoCall)]
pub fn wasm_crypto_call(request: &str) -> String {
    // api::call always serializes JSON, so its bytes are valid UTF-8.
    String::from_utf8(api::call(request.as_bytes())).expect("JSON is UTF-8")
}

/// Returns a heap buffer the caller releases with `tm_free`.
fn hand_over(data: Vec<u8>, out_len: *mut usize) -> *mut u8 {
    let boxed = data.into_boxed_slice();
    // SAFETY: out_len is checked for null by the callers below.
    unsafe { *out_len = boxed.len() };
    Box::into_raw(boxed) as *mut u8
}

/// # Safety
/// `ptr` must be valid for `len` bytes.
unsafe fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(ptr, len)
    }
}

/// # Safety
/// `request` must be valid for `len` bytes and `out_len` writable.
#[no_mangle]
pub unsafe extern "C" fn tm_call(request: *const u8, len: usize, out_len: *mut usize) -> *mut u8 {
    if out_len.is_null() {
        return std::ptr::null_mut();
    }
    hand_over(api::call(input(request, len)), out_len)
}

/// Output: 32 byte key followed by the sealed attachment. Null on failure.
///
/// # Safety
/// `data` must be valid for `len` bytes and `out_len` writable.
#[no_mangle]
pub unsafe extern "C" fn tm_attachment_seal(data: *const u8, len: usize, out_len: *mut usize) -> *mut u8 {
    if out_len.is_null() {
        return std::ptr::null_mut();
    }
    let data = input(data, len);
    match std::panic::catch_unwind(|| seal::attachment_seal(data)) {
        Ok(Ok((key, sealed))) => {
            let mut out = Vec::with_capacity(32 + sealed.len());
            out.extend_from_slice(&key);
            out.extend_from_slice(&sealed);
            hand_over(out, out_len)
        }
        _ => std::ptr::null_mut(),
    }
}

/// Null when the data was modified or the key is wrong.
///
/// # Safety
/// `key` must be valid for 32 bytes, `data` for `len` bytes, `out_len` writable.
#[no_mangle]
pub unsafe extern "C" fn tm_attachment_open(
    key: *const u8,
    data: *const u8,
    len: usize,
    out_len: *mut usize,
) -> *mut u8 {
    if out_len.is_null() {
        return std::ptr::null_mut();
    }
    let (key, data) = (input(key, 32), input(data, len));
    match std::panic::catch_unwind(|| seal::attachment_open(key, data)) {
        Ok(Ok(plain)) => hand_over(plain, out_len),
        _ => std::ptr::null_mut(),
    }
}

/// # Safety
/// `ptr`/`len` must come from one of the functions above, freed once.
#[no_mangle]
pub unsafe extern "C" fn tm_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        let mut data = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len));
        zeroize::Zeroize::zeroize(&mut *data);
    }
}
