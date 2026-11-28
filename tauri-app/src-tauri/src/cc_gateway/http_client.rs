//! HTTP host port used by the original CC Switch OAuth flows.
pub fn get()->reqwest::Client{
 static CLIENT:std::sync::OnceLock<reqwest::Client>=std::sync::OnceLock::new();
 CLIENT.get_or_init(||reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(std::time::Duration::from_secs(45)).build().expect("Rustls HTTP client initialization")).clone()
}
