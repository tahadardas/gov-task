use serde::Serialize;

/// Error returned across the FFI boundary. `code` is a stable identifier the
/// clients map to Arabic messages; `detail` never contains key material or
/// plaintext.
#[derive(Debug, Serialize)]
pub struct Error {
    pub code: &'static str,
    pub detail: String,
}

impl Error {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self { code, detail: detail.into() }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// Maps any library error to a stable code.
pub fn lib<E: std::fmt::Debug>(code: &'static str) -> impl FnOnce(E) -> Error {
    move |e| Error::new(code, format!("{e:?}"))
}
