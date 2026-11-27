use serde::{Serialize, Serializer};

#[derive(Debug)]
pub struct AppError(pub String);

pub type Result<T> = std::result::Result<T, AppError>;

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.0)
    }
}

impl<E: std::fmt::Display> From<E> for AppError {
    fn from(e: E) -> Self {
        AppError(format!("{e:#}"))
    }
}

pub fn err<T>(msg: impl Into<String>) -> Result<T> {
    Err(AppError(msg.into()))
}
