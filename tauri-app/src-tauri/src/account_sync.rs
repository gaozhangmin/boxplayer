//! Cross-platform E2EE account cloud sync (`boxplayer-account-sync-v1`).
use crate::{
    accounts::{Account, Accounts, Credentials},
    catalog::{self, Catalog},
    gateway::{Gateway, Headers, HttpRequest},
    settings::AppError,
    storage::{DirectVideoResume, Library},
};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM},
    agreement::{self, EphemeralPrivateKey, UnparsedPublicKey, X25519},
    hkdf::{KeyType, Salt, HKDF_SHA256},
    pbkdf2::{self, PBKDF2_HMAC_SHA256},
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::num::NonZeroU32;

pub const SYNC_SCHEMA_VERSION: u32 = 1;
pub const PASSPHRASE_KDF_ID: &str = "pbkdf2-sha256-v1";
pub const DEFAULT_PASSPHRASE_ITERATIONS: u32 = 600_000;
pub const MIN_PASSPHRASE_ITERATIONS: u32 = 100_000;
pub const MAX_PASSPHRASE_ITERATIONS: u32 = 2_000_000;
pub const MAX_SCRAPED_CHUNK_PLAIN_BYTES: usize = 3_500_000;
pub const MAX_SCRAPED_CHUNKS: usize = 15;
pub const MAX_SNAPSHOT_BYTES: usize = 20 * 1024 * 1024;
const RECOVERY_SALT: &[u8] = b"boxplayer-sync-recovery-v1";
const TRANSFER_SALT: &[u8] = b"boxplayer-dek-transfer-v1";
const CHUNK_MAGIC: &[u8; 4] = b"BPS1";
const LOCAL_DEK_SLOT: &str = "boxplayer-account-sync-dek-v2";
const BASE32_ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

struct LenKeyType(usize);
impl KeyType for LenKeyType {
    fn len(&self) -> usize {
        self.0
    }
}

fn sync_err(code: &'static str, message: &str, retryable: bool) -> AppError {
    AppError::new(code, message, retryable)
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
struct LocalDekRecord {
    user_id: String,
    pub dek_b64u: String,
    pub key_version: u32,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DekTransferEnvelope {
    pub v: u32,
    pub pub_old: String,
    pub nonce: String,
    pub ciphertext: String,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UnwrappedDek {
    pub dek: [u8; 32],
    pub key_version: u32,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WrappedDekEnvelope {
    pub v: u32,
    pub nonce: String,
    pub ciphertext: String,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WrappedPassphraseEnvelope {
    pub v: u32,
    pub kdf: String,
    pub iterations: u32,
    pub salt: String,
    pub nonce: String,
    pub ciphertext: String,
}

pub struct EphemeralX25519Keypair {
    private_key: EphemeralPrivateKey,
    pub_bytes: [u8; 32],
}

impl EphemeralX25519Keypair {
    pub fn generate() -> Result<Self, AppError> {
        let rng = SystemRandom::new();
        let private_key = EphemeralPrivateKey::generate(&X25519, &rng)
            .map_err(|_| sync_err("SYNC_CRYPTO", "无法生成临时密钥", false))?;
        let public_key = private_key
            .compute_public_key()
            .map_err(|_| sync_err("SYNC_CRYPTO", "无法导出临时公钥", false))?;
        let mut pub_bytes = [0u8; 32];
        pub_bytes.copy_from_slice(public_key.as_ref());
        Ok(Self {
            private_key,
            pub_bytes,
        })
    }

    pub fn public_key_b64u(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.pub_bytes)
    }

    pub fn open_dek_transfer(
        self,
        short_code: &str,
        user_id: &str,
        envelope: &DekTransferEnvelope,
    ) -> Result<UnwrappedDek, AppError> {
        let pub_old = decode_fixed_32(&envelope.pub_old)?;
        let pub_new = self.pub_bytes;
        let peer = UnparsedPublicKey::new(&X25519, pub_old);
        let code = short_code.to_owned();
        let uid = user_id.to_owned();
        let env_clone = envelope.clone();
        agreement::agree_ephemeral(self.private_key, &peer, |shared| {
            open_dek_transfer_with_shared(shared, &pub_old, &pub_new, &code, &uid, &env_clone)
        })
        .map_err(|_| sync_err("SYNC_CRYPTO", "密钥交换协商失败", false))?
    }
}

pub fn generate_dek() -> Result<[u8; 32], AppError> {
    let mut dek = [0u8; 32];
    SystemRandom::new()
        .fill(&mut dek)
        .map_err(|_| sync_err("SYNC_CRYPTO", "无法生成同步密钥", false))?;
    Ok(dek)
}

pub fn format_recovery_key(key: &[u8; 32]) -> String {
    let mut out = String::with_capacity(52);
    let mut bits: u32 = 0;
    let mut val: u32 = 0;
    for &byte in key {
        val = (val << 8) | u32::from(byte);
        bits += 8;
        while bits >= 5 {
            out.push(BASE32_ALPHABET[((val >> (bits - 5)) & 31) as usize] as char);
            bits -= 5;
        }
    }
    if bits > 0 {
        out.push(BASE32_ALPHABET[((val << (5 - bits)) & 31) as usize] as char);
    }
    let groups: Vec<&str> = out
        .as_bytes()
        .chunks(4)
        .map(|chunk| std::str::from_utf8(chunk).unwrap_or_default())
        .collect();
    format!("BPXK-{}", groups.join("-"))
}

pub fn parse_recovery_key(formatted: &str) -> Result<[u8; 32], AppError> {
    let trimmed = formatted.trim().to_ascii_uppercase();
    let stripped = trimmed.strip_prefix("BPXK-").unwrap_or(&trimmed);
    let clean: String = stripped
        .chars()
        .filter(|ch| !matches!(ch, '-' | ' ' | '\t' | '\n' | '\r' | '='))
        .collect();
    if clean.len() != 52 {
        return Err(sync_err("SYNC_RECOVERY_KEY", "恢复密钥格式无效", false));
    }
    let mut bytes = Vec::with_capacity(32);
    let mut bits: u32 = 0;
    let mut val: u32 = 0;
    for ch in clean.bytes() {
        let idx = BASE32_ALPHABET
            .iter()
            .position(|&b| b == ch)
            .ok_or_else(|| sync_err("SYNC_RECOVERY_KEY", "恢复密钥包含无效字符", false))?;
        val = (val << 5) | (idx as u32);
        bits += 5;
        if bits >= 8 {
            bytes.push(((val >> (bits - 8)) & 0xff) as u8);
            bits -= 8;
        }
    }
    if bytes.len() != 32 {
        return Err(sync_err("SYNC_RECOVERY_KEY", "恢复密钥长度无效", false));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

fn hkdf_sha256_32(ikm: &[u8], salt: &[u8], info: &[u8]) -> Result<[u8; 32], AppError> {
    let hkdf_salt = Salt::new(HKDF_SHA256, salt);
    let prk = hkdf_salt.extract(ikm);
    let info_slices = [info];
    let okm = prk
        .expand(&info_slices, LenKeyType(32))
        .map_err(|_| sync_err("SYNC_CRYPTO", "密钥派生失败", false))?;
    let mut out = [0u8; 32];
    okm.fill(&mut out)
        .map_err(|_| sync_err("SYNC_CRYPTO", "密钥派生填充失败", false))?;
    Ok(out)
}

fn aes_gcm_encrypt_with_nonce(
    key: &[u8; 32],
    nonce: &[u8; 12],
    plaintext: &[u8],
    aad: &[u8],
) -> Result<Vec<u8>, AppError> {
    let unbound = UnboundKey::new(&AES_256_GCM, key)
        .map_err(|_| sync_err("SYNC_CRYPTO", "加密密钥无效", false))?;
    let less_safe = LessSafeKey::new(unbound);
    let mut buffer = plaintext.to_vec();
    less_safe
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(*nonce),
            Aad::from(aad),
            &mut buffer,
        )
        .map_err(|_| sync_err("SYNC_CRYPTO", "AEAD 加密失败", false))?;
    Ok(buffer)
}

fn aes_gcm_decrypt(
    key: &[u8; 32],
    nonce: &[u8; 12],
    ciphertext_and_tag: &[u8],
    aad: &[u8],
) -> Result<Vec<u8>, AppError> {
    let unbound = UnboundKey::new(&AES_256_GCM, key)
        .map_err(|_| sync_err("SYNC_CRYPTO", "解密密钥无效", false))?;
    let less_safe = LessSafeKey::new(unbound);
    let mut buffer = ciphertext_and_tag.to_vec();
    let plain = less_safe
        .open_in_place(
            Nonce::assume_unique_for_key(*nonce),
            Aad::from(aad),
            &mut buffer,
        )
        .map_err(|_| sync_err("SYNC_CRYPTO", "数据校验或解密失败", false))?;
    Ok(plain.to_vec())
}

pub fn wrap_dek_with_recovery_key(
    recovery_key: &[u8; 32],
    dek: &[u8; 32],
    user_id: &str,
    key_version: u32,
) -> Result<WrappedDekEnvelope, AppError> {
    let mut nonce = [0u8; 12];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| sync_err("SYNC_CRYPTO", "随机数生成失败", false))?;
    wrap_dek_with_recovery_key_nonce(recovery_key, dek, user_id, key_version, &nonce)
}

pub fn wrap_dek_with_recovery_key_nonce(
    recovery_key: &[u8; 32],
    dek: &[u8; 32],
    user_id: &str,
    key_version: u32,
    nonce: &[u8; 12],
) -> Result<WrappedDekEnvelope, AppError> {
    let kek = derive_recovery_kek(recovery_key, user_id, key_version)?;
    let aad = format!("boxplayer-sync-wrap-v1|recovery|{user_id}|{key_version}");
    let ct = aes_gcm_encrypt_with_nonce(&kek, nonce, dek, aad.as_bytes())?;
    Ok(WrappedDekEnvelope {
        v: 1,
        nonce: URL_SAFE_NO_PAD.encode(nonce),
        ciphertext: URL_SAFE_NO_PAD.encode(ct),
    })
}

pub fn unwrap_dek_with_recovery_key(
    recovery_key: &[u8; 32],
    user_id: &str,
    key_version: u32,
    envelope: &WrappedDekEnvelope,
) -> Result<[u8; 32], AppError> {
    if envelope.v != 1 {
        return Err(sync_err("SYNC_CRYPTO", "不支持的密钥封装版本", false));
    }
    let nonce = decode_fixed_12(&envelope.nonce)?;
    let ct = URL_SAFE_NO_PAD
        .decode(envelope.ciphertext.trim())
        .map_err(|_| sync_err("SYNC_CRYPTO", "密钥密文编码无效", false))?;
    let kek = derive_recovery_kek(recovery_key, user_id, key_version)?;
    let aad = format!("boxplayer-sync-wrap-v1|recovery|{user_id}|{key_version}");
    let plain = aes_gcm_decrypt(&kek, &nonce, &ct, aad.as_bytes())?;
    if plain.len() != 32 {
        return Err(sync_err("SYNC_CRYPTO", "DEK 长度无效", false));
    }
    let mut dek = [0u8; 32];
    dek.copy_from_slice(&plain);
    Ok(dek)
}

fn derive_recovery_kek(
    recovery_key: &[u8; 32],
    user_id: &str,
    key_version: u32,
) -> Result<[u8; 32], AppError> {
    let info = format!("v1|{user_id}|{key_version}");
    hkdf_sha256_32(recovery_key, RECOVERY_SALT, info.as_bytes())
}

pub fn seal_dek_transfer(
    pub_new_b64u: &str,
    short_code: &str,
    user_id: &str,
    dek: &[u8; 32],
    key_version: u32,
) -> Result<DekTransferEnvelope, AppError> {
    let pub_new = decode_fixed_32(pub_new_b64u)?;
    let mut nonce = [0u8; 12];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| sync_err("SYNC_CRYPTO", "随机数生成失败", false))?;
    let old_kp = EphemeralX25519Keypair::generate()?;
    let pub_old = old_kp.pub_bytes;
    let peer = UnparsedPublicKey::new(&X25519, pub_new);
    let code = short_code.trim().to_ascii_uppercase();
    let uid = user_id.to_owned();
    let dek_copy = *dek;
    agreement::agree_ephemeral(old_kp.private_key, &peer, |shared| {
        seal_dek_transfer_with_shared(
            shared,
            &pub_old,
            &pub_new,
            &code,
            &uid,
            &dek_copy,
            key_version,
            &nonce,
        )
    })
    .map_err(|_| sync_err("SYNC_CRYPTO", "密钥交换失败", false))?
}

#[allow(clippy::too_many_arguments)]
pub fn seal_dek_transfer_with_shared(
    shared: &[u8],
    pub_old: &[u8; 32],
    pub_new: &[u8; 32],
    short_code: &str,
    user_id: &str,
    dek: &[u8; 32],
    key_version: u32,
    nonce: &[u8; 12],
) -> Result<DekTransferEnvelope, AppError> {
    let key = derive_transfer_key(shared, pub_old, pub_new, short_code, user_id)?;
    let code = short_code.trim().to_ascii_uppercase();
    let aad = format!("v1|{user_id}|{code}");
    let plaintext = format!(
        "{{\"dek\":\"{}\",\"keyVersion\":{key_version}}}",
        URL_SAFE_NO_PAD.encode(dek)
    );
    let ct = aes_gcm_encrypt_with_nonce(&key, nonce, plaintext.as_bytes(), aad.as_bytes())?;
    Ok(DekTransferEnvelope {
        v: 1,
        pub_old: URL_SAFE_NO_PAD.encode(pub_old),
        nonce: URL_SAFE_NO_PAD.encode(nonce),
        ciphertext: URL_SAFE_NO_PAD.encode(ct),
    })
}

pub fn open_dek_transfer_with_shared(
    shared: &[u8],
    pub_old: &[u8; 32],
    pub_new: &[u8; 32],
    short_code: &str,
    user_id: &str,
    envelope: &DekTransferEnvelope,
) -> Result<UnwrappedDek, AppError> {
    if envelope.v != 1 {
        return Err(sync_err("SYNC_CRYPTO", "不支持的密钥传输版本", false));
    }
    let key = derive_transfer_key(shared, pub_old, pub_new, short_code, user_id)?;
    let nonce = decode_fixed_12(&envelope.nonce)?;
    let ct = URL_SAFE_NO_PAD
        .decode(envelope.ciphertext.trim())
        .map_err(|_| sync_err("SYNC_CRYPTO", "传输密文无效", false))?;
    let code = short_code.trim().to_ascii_uppercase();
    let aad = format!("v1|{user_id}|{code}");
    let plain = aes_gcm_decrypt(&key, &nonce, &ct, aad.as_bytes())?;
    let parsed: Value =
        serde_json::from_slice(&plain).map_err(|_| sync_err("SYNC_CRYPTO", "传输载荷无效", false))?;
    let dek_b64u = parsed["dek"]
        .as_str()
        .ok_or_else(|| sync_err("SYNC_CRYPTO", "缺少 DEK", false))?;
    let key_version = parsed["keyVersion"]
        .as_u64()
        .and_then(|v| u32::try_from(v).ok())
        .filter(|&v| v >= 1)
        .ok_or_else(|| sync_err("SYNC_CRYPTO", "缺少密钥版本", false))?;
    Ok(UnwrappedDek {
        dek: decode_fixed_32(dek_b64u)?,
        key_version,
    })
}

fn derive_transfer_key(
    shared: &[u8],
    pub_old: &[u8; 32],
    pub_new: &[u8; 32],
    short_code: &str,
    user_id: &str,
) -> Result<[u8; 32], AppError> {
    let code = short_code.trim().to_ascii_uppercase();
    let prefix = format!("{code}|{user_id}|");
    let mut info = Vec::with_capacity(prefix.len() + 64);
    info.extend_from_slice(prefix.as_bytes());
    info.extend_from_slice(pub_old);
    info.extend_from_slice(pub_new);
    hkdf_sha256_32(shared, TRANSFER_SALT, &info)
}

pub fn encrypt_chunk_bps1(
    dek: &[u8; 32],
    user_id: &str,
    snapshot_id: &str,
    chunk_name: &str,
    chunk_index: u32,
    schema_version: u32,
    plaintext: &[u8],
) -> Result<Vec<u8>, AppError> {
    let mut nonce = [0u8; 12];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| sync_err("SYNC_CRYPTO", "分片随机数生成失败", false))?;
    encrypt_chunk_bps1_with_nonce(
        dek,
        user_id,
        snapshot_id,
        chunk_name,
        chunk_index,
        schema_version,
        plaintext,
        &nonce,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn encrypt_chunk_bps1_with_nonce(
    dek: &[u8; 32],
    user_id: &str,
    snapshot_id: &str,
    chunk_name: &str,
    chunk_index: u32,
    schema_version: u32,
    plaintext: &[u8],
    nonce: &[u8; 12],
) -> Result<Vec<u8>, AppError> {
    let aad =
        format!("boxplayer-sync-v1|{user_id}|{snapshot_id}|{chunk_name}|{chunk_index}|{schema_version}");
    let ct = aes_gcm_encrypt_with_nonce(dek, nonce, plaintext, aad.as_bytes())?;
    let mut out = Vec::with_capacity(16 + ct.len());
    out.extend_from_slice(CHUNK_MAGIC);
    out.extend_from_slice(nonce);
    out.extend_from_slice(&ct);
    Ok(out)
}

pub fn decrypt_chunk_bps1(
    dek: &[u8; 32],
    user_id: &str,
    snapshot_id: &str,
    chunk_name: &str,
    chunk_index: u32,
    schema_version: u32,
    wire: &[u8],
) -> Result<Vec<u8>, AppError> {
    if wire.len() < 32 || &wire[0..4] != CHUNK_MAGIC {
        return Err(sync_err("SYNC_CRYPTO", "分片数据格式无效", false));
    }
    let mut nonce = [0u8; 12];
    nonce.copy_from_slice(&wire[4..16]);
    let aad =
        format!("boxplayer-sync-v1|{user_id}|{snapshot_id}|{chunk_name}|{chunk_index}|{schema_version}");
    aes_gcm_decrypt(dek, &nonce, &wire[16..], aad.as_bytes())
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub fn derive_passphrase_kek(
    passphrase: &str,
    salt: &[u8],
    iterations: u32,
) -> Result<[u8; 32], AppError> {
    if passphrase.is_empty() || salt.is_empty() {
        return Err(sync_err("SYNC_CRYPTO", "同步密码或盐值不能为空", false));
    }
    let iter = NonZeroU32::new(iterations)
        .ok_or_else(|| sync_err("SYNC_CRYPTO", "口令迭代次数无效", false))?;
    let mut out = [0u8; 32];
    pbkdf2::derive(PBKDF2_HMAC_SHA256, iter, salt, passphrase.as_bytes(), &mut out);
    Ok(out)
}

pub fn wrap_dek_with_passphrase(
    passphrase: &str,
    dek: &[u8; 32],
    user_id: &str,
    key_version: u32,
    iterations: u32,
) -> Result<WrappedPassphraseEnvelope, AppError> {
    if !(MIN_PASSPHRASE_ITERATIONS..=MAX_PASSPHRASE_ITERATIONS).contains(&iterations) {
        return Err(sync_err("SYNC_CRYPTO", "同步密码迭代次数超出允许范围", false));
    }
    let mut salt = [0u8; 16];
    let mut nonce = [0u8; 12];
    let rng = SystemRandom::new();
    rng.fill(&mut salt)
        .map_err(|_| sync_err("SYNC_CRYPTO", "随机盐生成失败", false))?;
    rng.fill(&mut nonce)
        .map_err(|_| sync_err("SYNC_CRYPTO", "Nonce 生成失败", false))?;
    wrap_dek_with_passphrase_deterministic(passphrase, dek, user_id, key_version, iterations, &salt, &nonce)
}

pub fn wrap_dek_with_passphrase_deterministic(
    passphrase: &str,
    dek: &[u8; 32],
    user_id: &str,
    key_version: u32,
    iterations: u32,
    salt: &[u8],
    nonce: &[u8; 12],
) -> Result<WrappedPassphraseEnvelope, AppError> {
    let kek = derive_passphrase_kek(passphrase, salt, iterations)?;
    let aad = format!("boxplayer-sync-wrap-v1|passphrase|{user_id}|{key_version}");
    let ct = aes_gcm_encrypt_with_nonce(&kek, nonce, dek, aad.as_bytes())?;
    Ok(WrappedPassphraseEnvelope {
        v: 1,
        kdf: PASSPHRASE_KDF_ID.into(),
        iterations,
        salt: URL_SAFE_NO_PAD.encode(salt),
        nonce: URL_SAFE_NO_PAD.encode(nonce),
        ciphertext: URL_SAFE_NO_PAD.encode(ct),
    })
}

pub fn unwrap_dek_with_passphrase(
    passphrase: &str,
    user_id: &str,
    key_version: u32,
    envelope: &WrappedPassphraseEnvelope,
) -> Result<[u8; 32], AppError> {
    if envelope.v != 1
        || envelope.kdf != PASSPHRASE_KDF_ID
        || !(MIN_PASSPHRASE_ITERATIONS..=MAX_PASSPHRASE_ITERATIONS).contains(&envelope.iterations)
    {
        return Err(sync_err("SYNC_CRYPTO", "同步密码信封版本或强度无效", false));
    }
    unwrap_dek_with_passphrase_inner(passphrase, user_id, key_version, envelope)
}

fn unwrap_dek_with_passphrase_inner(
    passphrase: &str,
    user_id: &str,
    key_version: u32,
    envelope: &WrappedPassphraseEnvelope,
) -> Result<[u8; 32], AppError> {
    if envelope.v != 1 || envelope.kdf != PASSPHRASE_KDF_ID {
        return Err(sync_err("SYNC_CRYPTO", "不支持的同步密码信封格式", false));
    }
    let salt = URL_SAFE_NO_PAD
        .decode(envelope.salt.trim())
        .map_err(|_| sync_err("SYNC_CRYPTO", "盐值格式无效", false))?;
    let nonce = decode_fixed_12(&envelope.nonce)?;
    let ct = URL_SAFE_NO_PAD
        .decode(envelope.ciphertext.trim())
        .map_err(|_| sync_err("SYNC_CRYPTO", "密文格式无效", false))?;
    let kek = derive_passphrase_kek(passphrase, &salt, envelope.iterations)?;
    let aad = format!("boxplayer-sync-wrap-v1|passphrase|{user_id}|{key_version}");
    let plain = aes_gcm_decrypt(&kek, &nonce, &ct, aad.as_bytes())?;
    plain
        .try_into()
        .map_err(|_| sync_err("SYNC_CRYPTO", "解封后的 DEK 长度无效", false))
}

pub fn append_qr_ephemeral_key(verification_url: &str, pub_b64u: &str) -> Result<String, AppError> {
    let mut parsed =
        url::Url::parse(verification_url).map_err(|_| sync_err("SYNC_URL", "二维码地址无效", false))?;
    parsed.query_pairs_mut().append_pair("ek", pub_b64u);
    Ok(parsed.into())
}

pub fn extract_qr_ephemeral_key(qr_url: &str) -> Option<String> {
    let parsed = url::Url::parse(qr_url).ok()?;
    parsed
        .query_pairs()
        .find(|(k, _)| k == "ek")
        .map(|(_, v)| v.into_owned())
        .filter(|v| v.len() == 43)
}

fn local_dek_slot(user_id: &str) -> Result<String, AppError> {
    if user_id.trim().is_empty() {
        return Err(sync_err("SYNC_USER_ID", "无法获取账号同步标识，请重新登录", true));
    }
    Ok(format!("{LOCAL_DEK_SLOT}:{}", sha256_hex(user_id.as_bytes())))
}

pub fn save_local_dek(accounts: &Accounts, user_id: &str, dek: &[u8; 32], key_version: u32) -> Result<(), AppError> {
    let record = LocalDekRecord {
        user_id: user_id.to_owned(),
        dek_b64u: URL_SAFE_NO_PAD.encode(dek),
        key_version,
    };
    let encoded = serde_json::to_string(&record)
        .map_err(|_| sync_err("SYNC_VAULT", "无法编码同步密钥", false))?;
    accounts.write_vault_secret(&local_dek_slot(user_id)?, &encoded)
}

fn load_local_dek(accounts: &Accounts, user_id: &str) -> Result<Option<UnwrappedDek>, AppError> {
    let raw = match accounts.read_vault_secret(&local_dek_slot(user_id)?) {
        Ok(val) => val,
        Err(_) => return Ok(None),
    };
    let record: LocalDekRecord = serde_json::from_str(&raw)
        .map_err(|_| sync_err("SYNC_VAULT", "本地同步密钥已损坏", false))?;
    if record.user_id != user_id || record.key_version == 0 {
        return Ok(None);
    }
    Ok(Some(UnwrappedDek {
        dek: decode_fixed_32(&record.dek_b64u)?,
        key_version: record.key_version,
    }))
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedSourceRecord {
    pub account: Account,
    pub credentials: Credentials,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalCloudDriveEntry {
    pub provider: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub canonical_source_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refresh_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cookie: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drive_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub root_folder_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_user_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ext: Option<Value>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalMediaServerEntry {
    pub server_type: String,
    pub name: String,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub canonical_source_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_user_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ext: Option<Value>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalNetworkShareEntry {
    pub share_type: String,
    pub name: String,
    pub host: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub canonical_source_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub share_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tls: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ext: Option<Value>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SourceEntryEnvelope<T> {
    Legacy(SyncedSourceRecord),
    Canonical(T),
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalFavoriteFolderEntry {
    pub canonical_source_id: String,
    pub folder_id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drive_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_drive_root: Option<bool>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RestoredFavoriteFolder {
    pub source_id: String,
    pub path: String,
    pub name: String,
    #[serde(default)]
    pub local: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalSourcesSnapshot {
    pub schema_version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exported_at: Option<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub device_platform: String,
    #[serde(default)]
    pub cloud_drives: Vec<SourceEntryEnvelope<CanonicalCloudDriveEntry>>,
    #[serde(default)]
    pub media_servers: Vec<SourceEntryEnvelope<CanonicalMediaServerEntry>>,
    #[serde(default)]
    pub network_shares: Vec<SourceEntryEnvelope<CanonicalNetworkShareEntry>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub favorite_folders: Vec<CanonicalFavoriteFolderEntry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub music_complete: Option<bool>,
}

fn is_media_server_provider(provider_id: &str) -> bool {
    matches!(provider_id, "emby" | "jellyfin" | "plex")
}

fn is_network_share_provider(provider_id: &str) -> bool {
    matches!(provider_id, "smb" | "nfs" | "ftp" | "webdav" | "alist")
}

fn canonical_drive_provider(provider_id: &str) -> String {
    match provider_id.trim().to_ascii_lowercase().as_str() {
        "google" | "google_drive" => "google_drive".into(),
        "alipan-open" | "alipan" | "aliyun" => "aliyun".into(),
        "drive115" | "115" => "115".into(),
        "drive123" | "cloud123" | "123" => "123".into(),
        other => other.into(),
    }
}

fn tauri_drive_provider(canonical_provider: &str) -> Option<&'static str> {
    match canonical_provider.trim().to_ascii_lowercase().as_str() {
        "aliyun" | "alipan-open" | "alipan" => Some("alipan-open"),
        "baidu" => Some("baidu"),
        "123" | "drive123" | "cloud123" => Some("123"),
        "115" | "drive115" => Some("115"),
        "quark" => Some("quark"),
        "pikpak" => Some("pikpak"),
        "onedrive" => Some("onedrive"),
        "dropbox" => Some("dropbox"),
        "box" => Some("box"),
        "google" | "google_drive" => Some("google"),
        "139" | "cloud139" => Some("139"),
        "189" | "cloud189" => Some("189"),
        "guangya" => Some("guangya"),
        _ => None,
    }
}

fn default_base_url_for_provider(provider: &str) -> &'static str {
    match provider {
        "aliyun" | "alipan-open" => "https://openapi.alipan.com",
        "baidu" => "https://pan.baidu.com",
        "123" => "https://open-api.123pan.com",
        "115" => "https://proapi.115.com",
        "quark" => "https://drive-pc.quark.cn",
        "pikpak" => "https://api-drive.mypikpak.com",
        "onedrive" => "https://graph.microsoft.com",
        "google" => "https://www.googleapis.com",
        "dropbox" => "https://api.dropboxapi.com",
        "box" => "https://api.box.com",
        "139" => "https://yun.139.com",
        "189" => "https://cloud.189.cn",
        "guangya" => "https://api-drive.mypikpak.com",
        _ => "https://boxplayer.cc",
    }
}

fn header_ci<'a>(headers: &'a Headers, target: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(target))
        .map(|(_, v)| v.as_str())
}

fn extract_bearer_or_raw(headers: &Headers) -> Option<String> {
    let auth = header_ci(headers, "Authorization")?.trim();
    if auth.is_empty() {
        return None;
    }
    if let Some(rest) = auth.strip_prefix("Bearer ").or_else(|| auth.strip_prefix("bearer ")) {
        let trimmed = rest.trim();
        return (!trimmed.is_empty()).then(|| trimmed.to_owned());
    }
    if auth.starts_with("Basic ") || auth.starts_with("basic ") {
        return None;
    }
    if auth
        .get(..13)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("mediabrowser "))
    {
        return None;
    }
    Some(auth.to_owned())
}

fn extract_basic_auth(headers: &Headers) -> (Option<String>, Option<String>) {
    let Some(auth) = header_ci(headers, "Authorization") else {
        return (None, None);
    };
    let Some(encoded) = auth.trim().strip_prefix("Basic ").or_else(|| auth.trim().strip_prefix("basic ")) else {
        return (None, None);
    };
    let Ok(bytes) = STANDARD.decode(encoded.trim()) else {
        return (None, None);
    };
    let Ok(decoded) = String::from_utf8(bytes) else {
        return (None, None);
    };
    match decoded.split_once(':') {
        Some((user, pass)) => (
            (!user.is_empty()).then(|| user.to_owned()),
            (!pass.is_empty()).then(|| pass.to_owned()),
        ),
        None => (None, None),
    }
}

fn non_empty_string(val: Option<&str>) -> Option<String> {
    val.map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExportedSourceInfo {
    pub canonical_source_id: String,
    pub provider_id: String,
    pub base_url: String,
    pub drive_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RestoredSourceBinding {
    pub account_id: String,
    pub provider_id: String,
    pub base_url: String,
    pub drive_id: Option<String>,
}

fn normalize_canonical_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let Ok(mut parsed) = url::Url::parse(trimmed) else {
        return trimmed.trim_end_matches('/').to_ascii_lowercase();
    };
    parsed.set_query(None);
    parsed.set_fragment(None);
    let _ = parsed.set_username("");
    let _ = parsed.set_password(None);
    parsed.to_string().trim_end_matches('/').to_owned()
}

fn normalize_share_type_canonical(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "smb" | "smbcloud" => "smb".into(),
        "nfs" | "nfscloud" => "nfs".into(),
        "ftp" | "ftpcloud" => "ftp".into(),
        "sftp" => "sftp".into(),
        "webdav" | "webdavcloud" => "webdav".into(),
        "alist" => "alist".into(),
        other => other.into(),
    }
}

fn default_port_for_share(share_type: &str, tls: Option<bool>) -> u16 {
    match share_type {
        "smb" => 445,
        "nfs" => 2049,
        "ftp" => 21,
        "sftp" => 22,
        "webdav" | "alist" => {
            if tls == Some(true) {
                443
            } else {
                80
            }
        }
        _ => 0,
    }
}

fn normalize_share_combined_path(share_name: Option<&str>, path: Option<&str>) -> String {
    let s = share_name
        .unwrap_or("")
        .replace('\\', "/")
        .trim_matches('/')
        .to_owned();
    let p = path
        .unwrap_or("")
        .replace('\\', "/")
        .trim_matches('/')
        .to_owned();
    match (s.is_empty(), p.is_empty()) {
        (false, false) => format!("{s}/{p}"),
        (false, true) => s,
        (true, false) => p,
        (true, true) => String::new(),
    }
}

pub fn compute_cloud_drive_canonical_id(
    provider: &str,
    external_user_id: Option<&str>,
    drive_id: Option<&str>,
    name: &str,
) -> String {
    let p = canonical_drive_provider(provider);
    let u = external_user_id.map(str::trim).filter(|s| !s.is_empty());
    let d = drive_id.map(str::trim).filter(|s| !s.is_empty());
    match (u, d) {
        (Some(uid), Some(did)) => format!("drive:{p}:{uid}:{did}"),
        (Some(uid), None) => format!("drive:{p}:{uid}"),
        (None, Some(did)) => format!("drive:{p}:{did}"),
        (None, None) => format!("drive:{p}:{}", name.trim().to_ascii_lowercase()),
    }
}

pub fn compute_media_server_canonical_id(
    server_type: &str,
    url: &str,
    external_user_id: Option<&str>,
    username: Option<&str>,
) -> String {
    let t = server_type.trim().to_ascii_lowercase();
    let u_norm = normalize_canonical_url(url);
    let user = external_user_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(|| {
            username
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_ascii_lowercase())
        });
    match user {
        Some(u) => format!("server:{t}:{u_norm}:{u}"),
        None => format!("server:{t}:{u_norm}"),
    }
}

pub fn compute_network_share_canonical_id(
    share_type: &str,
    host: &str,
    port: Option<u16>,
    tls: Option<bool>,
    share_name: Option<&str>,
    path: Option<&str>,
) -> String {
    let t = normalize_share_type_canonical(share_type);
    let h = host
        .trim()
        .trim_matches(['[', ']'])
        .to_ascii_lowercase();
    let p = port.unwrap_or_else(|| default_port_for_share(&t, tls));
    let combined = normalize_share_combined_path(share_name, path);
    if combined.is_empty() {
        format!("share:{t}:{h}:{p}")
    } else {
        format!("share:{t}:{h}:{p}:{combined}")
    }
}

fn build_tauri_ext(account: &Account, credentials: &Credentials) -> Value {
    json!({
        "tauri": {
            "account": account,
            "credentials": credentials,
        }
    })
}

fn try_restore_tauri_ext(
    accounts: &Accounts,
    ext: Option<&Value>,
) -> Option<Result<(Account, Option<String>), AppError>> {
    let tauri_obj = ext?.get("tauri")?;
    let mut record: SyncedSourceRecord = serde_json::from_value(tauri_obj.clone()).ok()?;
    record.account.id = String::new();
    if is_media_server_provider(&record.account.provider_id) {
        record.account.device_id = uuid::Uuid::new_v4().to_string();
    }
    let drive_id = non_empty_string(
        record.credentials.provider_data["driveId"]
            .as_str()
            .or_else(|| record.credentials.provider_data["defaultDriveId"].as_str()),
    );
    Some(
        accounts
            .save_synced_login(record.account, record.credentials)
            .map(|saved| (saved, drive_id)),
    )
}

pub fn export_sources_snapshot_with_map(
    accounts: &Accounts,
) -> Result<(CanonicalSourcesSnapshot, HashMap<String, ExportedSourceInfo>), AppError> {
    let mut cloud_drives = Vec::new();
    let mut media_servers = Vec::new();
    let mut network_shares = Vec::new();
    let mut source_map = HashMap::new();

    for mut account in accounts.list()? {
        if account.provider_id == "boxplayer" || account.provider_id == "local" {
            continue;
        }
        let local_id = account.id.clone();
        let credentials = accounts.credentials(&account.id)?;
        // Canonical snapshot strips local DB row ID and media-server device_id.
        account.id = String::new();
        if is_media_server_provider(&account.provider_id) {
            account.device_id = String::new();
        }
        let ext = Some(build_tauri_ext(&account, &credentials));

        if is_media_server_provider(&account.provider_id) {
            let token = header_ci(&credentials.headers, "X-Emby-Token")
                .or_else(|| header_ci(&credentials.headers, "X-Plex-Token"))
                .map(str::to_owned)
                .or_else(|| {
                    header_ci(&credentials.headers, "Authorization")
                        .and_then(|value| crate::accounts::extract_mediabrowser_param(value, "Token"))
                })
                .or_else(|| extract_bearer_or_raw(&credentials.headers))
                .or_else(|| header_ci(&credentials.query, "X-Plex-Token").map(str::to_owned));
            let username = non_empty_string(credentials.provider_data["username"].as_str());
            let password = non_empty_string(credentials.provider_data["password"].as_str());
            let ext_uid = non_empty_string(Some(account.user_id.as_str()));
            let canonical_id = compute_media_server_canonical_id(
                &account.provider_id,
                &account.base_url,
                ext_uid.as_deref(),
                username.as_deref(),
            );
            source_map.insert(
                local_id,
                ExportedSourceInfo {
                    canonical_source_id: canonical_id.clone(),
                    provider_id: account.provider_id.clone(),
                    base_url: account.base_url.clone(),
                    drive_id: None,
                },
            );
            media_servers.push(SourceEntryEnvelope::Canonical(CanonicalMediaServerEntry {
                server_type: account.provider_id.clone(),
                name: account.name.clone(),
                url: account.base_url.clone(),
                canonical_source_id: Some(canonical_id),
                username,
                password,
                token,
                server_id: None,
                external_user_id: ext_uid,
                updated_at: None,
                ext,
            }));
        } else if is_network_share_provider(&account.provider_id) {
            let parsed_url = url::Url::parse(&account.base_url).ok();
            let pdata = &credentials.provider_data;
            let host = non_empty_string(pdata["host"].as_str())
                .or_else(|| {
                    parsed_url
                        .as_ref()
                        .and_then(|u| u.host_str())
                        .map(|h| h.trim_matches(['[', ']']).to_owned())
                })
                .unwrap_or_default();
            let port = pdata["port"]
                .as_u64()
                .and_then(|v| u16::try_from(v).ok())
                .or_else(|| parsed_url.as_ref().and_then(|u| u.port_or_known_default()));
            let path = non_empty_string(pdata["root"].as_str()).or_else(|| {
                parsed_url
                    .as_ref()
                    .map(|u| u.path().trim_matches('/').to_owned())
                    .filter(|p| !p.is_empty())
            });
            let (basic_user, basic_pass) = extract_basic_auth(&credentials.headers);
            let username = non_empty_string(pdata["username"].as_str()).or(basic_user);
            let password = non_empty_string(pdata["password"].as_str()).or(basic_pass);
            let token = extract_bearer_or_raw(&credentials.headers);
            let tls = parsed_url
                .as_ref()
                .map(|u| u.scheme().eq_ignore_ascii_case("https"))
                .filter(|is_tls| *is_tls);
            let canonical_id = compute_network_share_canonical_id(
                &account.provider_id,
                &host,
                port,
                tls,
                None,
                path.as_deref(),
            );
            source_map.insert(
                local_id,
                ExportedSourceInfo {
                    canonical_source_id: canonical_id.clone(),
                    provider_id: account.provider_id.clone(),
                    base_url: account.base_url.clone(),
                    drive_id: None,
                },
            );
            network_shares.push(SourceEntryEnvelope::Canonical(CanonicalNetworkShareEntry {
                share_type: account.provider_id.clone(),
                name: account.name.clone(),
                host,
                canonical_source_id: Some(canonical_id),
                port,
                share_name: None,
                path,
                username,
                password,
                token,
                tls,
                updated_at: None,
                ext,
            }));
        } else {
            let token = extract_bearer_or_raw(&credentials.headers)
                .or_else(|| credentials.query.get("access_token").cloned());
            let drive_id = non_empty_string(
                credentials.provider_data["driveId"]
                    .as_str()
                    .or_else(|| credentials.provider_data["defaultDriveId"].as_str()),
            );
            let root_folder_id = non_empty_string(
                credentials.provider_data["rootFolderId"]
                    .as_str()
                    .or_else(|| credentials.provider_data["resourceDriveId"].as_str()),
            );
            let canon_provider = canonical_drive_provider(&account.provider_id);
            let ext_uid = non_empty_string(Some(account.user_id.as_str()));
            let canonical_id = compute_cloud_drive_canonical_id(
                &canon_provider,
                ext_uid.as_deref(),
                drive_id.as_deref(),
                &account.name,
            );
            source_map.insert(
                local_id,
                ExportedSourceInfo {
                    canonical_source_id: canonical_id.clone(),
                    provider_id: account.provider_id.clone(),
                    base_url: account.base_url.clone(),
                    drive_id: drive_id.clone(),
                },
            );
            cloud_drives.push(SourceEntryEnvelope::Canonical(CanonicalCloudDriveEntry {
                provider: canon_provider,
                name: account.name.clone(),
                canonical_source_id: Some(canonical_id),
                url: non_empty_string(Some(account.base_url.as_str())),
                token,
                refresh_token: credentials.refresh_token.clone(),
                cookie: credentials.cookie_store.clone(),
                drive_id,
                root_folder_id,
                external_user_id: ext_uid,
                updated_at: None,
                ext,
            }));
        }
    }

    let snapshot = CanonicalSourcesSnapshot {
        schema_version: SYNC_SCHEMA_VERSION,
        exported_at: Some(chrono::Utc::now().to_rfc3339()),
        device_platform: std::env::consts::OS.into(),
        cloud_drives,
        media_servers,
        network_shares,
        favorite_folders: Vec::new(),
        music_complete: None,
    };
    Ok((snapshot, source_map))
}

fn build_exported_favorite_folders(
    folders: &[RestoredFavoriteFolder],
    source_map: &HashMap<String, ExportedSourceInfo>,
) -> Vec<CanonicalFavoriteFolderEntry> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for folder in folders {
        if folder.local {
            continue;
        }
        let Some(info) = source_map.get(&folder.source_id) else {
            continue;
        };
        let raw_path = folder.path.trim();
        let is_root = raw_path.is_empty()
            || matches!(
                raw_path,
                "/" | "0" | "root" | "quark_root" | "baidu_root" | "google_root" | "google_shared"
            );
        let (folder_id, path, drive_id) = if is_root {
            ("root".to_string(), None, info.drive_id.clone())
        } else if matches!(info.provider_id.as_str(), "aliyun" | "alipan-open") {
            if let Ok(loc) = serde_json::from_str::<Value>(raw_path) {
                let fid = loc["fileId"].as_str().unwrap_or(raw_path).to_string();
                let did = loc["driveId"]
                    .as_str()
                    .map(str::to_owned)
                    .or_else(|| info.drive_id.clone());
                (fid, Some(raw_path.to_string()), did)
            } else {
                (raw_path.to_string(), Some(raw_path.to_string()), info.drive_id.clone())
            }
        } else if matches!(info.provider_id.as_str(), "smb" | "nfs" | "ftp") {
            let stripped = raw_path
                .strip_prefix("network:/")
                .unwrap_or(raw_path)
                .trim_start_matches('/');
            let canon = if stripped.is_empty() {
                "/".to_string()
            } else {
                format!("/{stripped}")
            };
            (canon.clone(), Some(canon), info.drive_id.clone())
        } else if info.provider_id == "webdav" {
            let base = info.base_url.trim_end_matches('/');
            let canon = if !base.is_empty() && raw_path.starts_with(base) {
                let rel = &raw_path[base.len()..];
                if rel.starts_with('/') {
                    rel.to_string()
                } else {
                    format!("/{rel}")
                }
            } else {
                raw_path.to_string()
            };
            (raw_path.to_string(), Some(canon), info.drive_id.clone())
        } else {
            (
                raw_path.to_string(),
                raw_path.starts_with('/').then(|| raw_path.to_string()),
                info.drive_id.clone(),
            )
        };
        let dedup_key = (
            info.canonical_source_id.clone(),
            drive_id.clone().unwrap_or_default(),
            folder_id.clone(),
            path.clone().unwrap_or_default(),
        );
        if !seen.insert(dedup_key) {
            continue;
        }
        let name = if folder.name.trim().is_empty() {
            "所有文件".to_string()
        } else {
            folder.name.trim().to_string()
        };
        out.push(CanonicalFavoriteFolderEntry {
            canonical_source_id: info.canonical_source_id.clone(),
            folder_id,
            name,
            path,
            drive_id,
            is_drive_root: is_root.then_some(true),
        });
    }
    out
}

pub fn resolve_restored_favorite_folders(
    entries: &[CanonicalFavoriteFolderEntry],
    source_map: &HashMap<String, RestoredSourceBinding>,
) -> Vec<RestoredFavoriteFolder> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for entry in entries {
        let Some(binding) = source_map.get(&entry.canonical_source_id) else {
            continue;
        };
        let raw_folder_id = entry.folder_id.trim();
        let raw_path = entry.path.as_deref().map(str::trim).unwrap_or("");
        let is_root = entry.is_drive_root == Some(true)
            || raw_folder_id.is_empty()
            || matches!(
                raw_folder_id,
                "/" | "0" | "root" | "quark_root" | "baidu_root" | "google_root" | "google_shared"
            )
                && (raw_path.is_empty() || raw_path == "/");
        let resolved_path = if is_root {
            String::new()
        } else {
            match binding.provider_id.as_str() {
                "aliyun" | "alipan-open" => {
                    if raw_folder_id.starts_with('{') {
                        raw_folder_id.to_string()
                    } else if let Some(did) = entry
                        .drive_id
                        .as_deref()
                        .filter(|s| !s.trim().is_empty())
                        .or_else(|| binding.drive_id.as_deref().filter(|s| !s.trim().is_empty()))
                    {
                        json!({ "driveId": did, "fileId": raw_folder_id }).to_string()
                    } else {
                        raw_folder_id.to_string()
                    }
                }
                "smb" | "nfs" | "ftp" => {
                    let chosen = if !raw_path.is_empty() { raw_path } else { raw_folder_id };
                    let rel = chosen
                        .strip_prefix("network:/")
                        .unwrap_or(chosen)
                        .trim_start_matches('/');
                    if rel.is_empty() {
                        String::new()
                    } else {
                        format!("network:/{rel}")
                    }
                }
                "webdav" => {
                    if raw_folder_id.starts_with("http://") || raw_folder_id.starts_with("https://") {
                        raw_folder_id.to_string()
                    } else {
                        let chosen = if !raw_path.is_empty() { raw_path } else { raw_folder_id };
                        if chosen.starts_with("http://") || chosen.starts_with("https://") {
                            chosen.to_string()
                        } else {
                            let base = binding.base_url.trim_end_matches('/');
                            if base.is_empty() {
                                chosen.to_string()
                            } else {
                                format!("{base}/{}", chosen.trim_start_matches('/'))
                            }
                        }
                    }
                }
                "alist" => {
                    let chosen = if !raw_path.is_empty() { raw_path } else { raw_folder_id };
                    if chosen.starts_with('/') {
                        chosen.to_string()
                    } else {
                        format!("/{chosen}")
                    }
                }
                "baidu" | "dropbox" => {
                    if !raw_path.is_empty() {
                        raw_path.to_string()
                    } else {
                        raw_folder_id.to_string()
                    }
                }
                _ => {
                    if !raw_folder_id.is_empty() {
                        raw_folder_id.to_string()
                    } else {
                        raw_path.to_string()
                    }
                }
            }
        };
        let dedup_key = (binding.account_id.clone(), resolved_path.clone());
        if !seen.insert(dedup_key) {
            continue;
        }
        let name = if entry.name.trim().is_empty() {
            "所有文件".to_string()
        } else {
            entry.name.trim().to_string()
        };
        out.push(RestoredFavoriteFolder {
            source_id: binding.account_id.clone(),
            path: resolved_path,
            name,
            local: false,
        });
    }
    out
}

pub fn export_sources_snapshot(accounts: &Accounts) -> Result<CanonicalSourcesSnapshot, AppError> {
    Ok(export_sources_snapshot_with_map(accounts)?.0)
}

fn clean_http_base_url(raw: Option<&str>, fallback: &str) -> String {
    if let Some(candidate) = raw.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(mut parsed) = url::Url::parse(candidate) {
            if matches!(parsed.scheme(), "http" | "https") && parsed.host_str().is_some() {
                parsed.set_query(None);
                parsed.set_fragment(None);
                let _ = parsed.set_username("");
                let _ = parsed.set_password(None);
                return parsed.to_string().trim_end_matches('/').to_owned();
            }
        }
    }
    fallback.to_owned()
}

fn import_canonical_cloud_drive(
    accounts: &Accounts,
    entry: &CanonicalCloudDriveEntry,
) -> Result<Option<(Account, Vec<String>, Option<String>)>, AppError> {
    let recomputed_id = compute_cloud_drive_canonical_id(
        &entry.provider,
        entry.external_user_id.as_deref(),
        entry.drive_id.as_deref(),
        &entry.name,
    );
    let mut keys = Vec::new();
    if let Some(cid) = non_empty_string(entry.canonical_source_id.as_deref()) {
        keys.push(cid);
    }
    keys.push(recomputed_id);

    if let Some(res) = try_restore_tauri_ext(accounts, entry.ext.as_ref()) {
        let (saved, drive_id) = res?;
        return Ok(Some((saved, keys, drive_id.or_else(|| entry.drive_id.clone()))));
    }
    let Some(mut provider_id) = tauri_drive_provider(&entry.provider) else {
        return Ok(None);
    };
    if provider_id == "alipan-open"
        && entry
            .url
            .as_deref()
            .is_some_and(|u| u.to_ascii_lowercase().contains("aliyundrive.com"))
    {
        provider_id = "aliyun";
    }
    let base_url = clean_http_base_url(
        entry.url.as_deref(),
        default_base_url_for_provider(provider_id),
    );
    let Ok(parsed) = url::Url::parse(&base_url) else {
        return Ok(None);
    };
    let origin = parsed.origin().ascii_serialization();
    let name = if entry.name.trim().is_empty() {
        provider_id.to_owned()
    } else {
        entry.name.trim().chars().take(200).collect()
    };
    let mut query = Headers::new();
    let mut headers = Headers::new();
    if let Some(token) = non_empty_string(entry.token.as_deref()) {
        if provider_id == "baidu" {
            query.insert("access_token".into(), token);
            headers.insert("User-Agent".into(), "pan.baidu.com".into());
            headers.insert("Referer".into(), "https://pan.baidu.com/".into());
        } else {
            headers.insert("Authorization".into(), format!("Bearer {token}"));
            if provider_id == "123" {
                headers.insert("Platform".into(), "open_platform".into());
            }
        }
    }
    let mut pdata = serde_json::Map::new();
    let drive_id = non_empty_string(entry.drive_id.as_deref());
    if let Some(did) = drive_id.as_ref() {
        pdata.insert("driveId".into(), Value::String(did.clone()));
    }
    if let Some(rfid) = non_empty_string(entry.root_folder_id.as_deref()) {
        pdata.insert("rootFolderId".into(), Value::String(rfid));
    }
    let account = Account {
        id: String::new(),
        provider_id: provider_id.into(),
        name,
        base_url,
        user_id: entry.external_user_id.clone().unwrap_or_default(),
        device_id: String::new(),
        auth_origins: vec![origin],
    };
    let refresh_token = non_empty_string(entry.refresh_token.as_deref());
    let oauth = refresh_token
        .as_ref()
        .and_then(|_| crate::oauth::default_oauth_secret(provider_id));
    let credentials = Credentials {
        query,
        headers,
        refresh_token,
        cookie_store: non_empty_string(entry.cookie.as_deref()),
        oauth,
        provider_data: if pdata.is_empty() {
            Value::Null
        } else {
            Value::Object(pdata)
        },
        ..Default::default()
    };
    let saved = accounts.save_synced_login(account, credentials)?;
    Ok(Some((saved, keys, drive_id)))
}

fn import_canonical_media_server(
    accounts: &Accounts,
    entry: &CanonicalMediaServerEntry,
) -> Result<Option<(Account, Vec<String>, Option<String>)>, AppError> {
    let recomputed_id = compute_media_server_canonical_id(
        &entry.server_type,
        &entry.url,
        entry.external_user_id.as_deref(),
        entry.username.as_deref(),
    );
    let mut keys = Vec::new();
    if let Some(cid) = non_empty_string(entry.canonical_source_id.as_deref()) {
        keys.push(cid);
    }
    keys.push(recomputed_id);

    if let Some(res) = try_restore_tauri_ext(accounts, entry.ext.as_ref()) {
        let (saved, _) = res?;
        return Ok(Some((saved, keys, None)));
    }
    let server_type = entry.server_type.trim().to_ascii_lowercase();
    if !is_media_server_provider(&server_type) {
        return Ok(None);
    }
    let base_url = clean_http_base_url(Some(&entry.url), "");
    let Ok(parsed) = url::Url::parse(&base_url) else {
        return Ok(None);
    };
    let origin = parsed.origin().ascii_serialization();
    let device_id = uuid::Uuid::new_v4().to_string();
    let mut headers = Headers::new();
    if let Some(token) = non_empty_string(entry.token.as_deref()) {
        if server_type == "plex" {
            headers.insert("X-Plex-Token".into(), token);
        } else {
            headers.extend(crate::accounts::media_server_auth_headers(
                &server_type,
                &device_id,
                &token,
            ));
        }
    }
    let mut pdata = serde_json::Map::new();
    if let Some(u) = non_empty_string(entry.username.as_deref()) {
        pdata.insert("username".into(), Value::String(u));
    }
    if let Some(p) = non_empty_string(entry.password.as_deref()) {
        pdata.insert("password".into(), Value::String(p));
    }
    let name = if entry.name.trim().is_empty() {
        server_type.clone()
    } else {
        entry.name.trim().chars().take(200).collect()
    };
    let account = Account {
        id: String::new(),
        provider_id: server_type,
        name,
        base_url,
        user_id: entry.external_user_id.clone().unwrap_or_default(),
        device_id,
        auth_origins: vec![origin],
    };
    let credentials = Credentials {
        headers,
        provider_data: if pdata.is_empty() {
            Value::Null
        } else {
            Value::Object(pdata)
        },
        ..Default::default()
    };
    let saved = accounts.save_synced_login(account, credentials)?;
    Ok(Some((saved, keys, None)))
}

fn import_canonical_network_share(
    accounts: &Accounts,
    entry: &CanonicalNetworkShareEntry,
) -> Result<Option<(Account, Vec<String>, Option<String>)>, AppError> {
    let recomputed_id = compute_network_share_canonical_id(
        &entry.share_type,
        &entry.host,
        entry.port,
        entry.tls,
        entry.share_name.as_deref(),
        entry.path.as_deref(),
    );
    let mut keys = Vec::new();
    if let Some(cid) = non_empty_string(entry.canonical_source_id.as_deref()) {
        keys.push(cid);
    }
    keys.push(recomputed_id);

    if let Some(res) = try_restore_tauri_ext(accounts, entry.ext.as_ref()) {
        let (saved, _) = res?;
        return Ok(Some((saved, keys, None)));
    }
    let share_type = match entry.share_type.trim().to_ascii_lowercase().as_str() {
        "smb" | "smbcloud" => "smb",
        "nfs" | "nfscloud" => "nfs",
        "ftp" | "ftpcloud" => "ftp",
        "webdav" | "webdavcloud" => "webdav",
        "alist" => "alist",
        _ => return Ok(None),
    };
    let raw_host = entry.host.trim().trim_matches(['[', ']']);
    if raw_host.is_empty() {
        return Ok(None);
    }
    let host_formatted = if raw_host.contains(':') {
        format!("[{raw_host}]")
    } else {
        raw_host.to_owned()
    };
    let name = if entry.name.trim().is_empty() {
        share_type.to_ascii_uppercase()
    } else {
        entry.name.trim().chars().take(200).collect()
    };

    let combined_path = normalize_share_combined_path(
        entry.share_name.as_deref(),
        entry.path.as_deref(),
    );

    if matches!(share_type, "smb" | "nfs" | "ftp") {
        let port = entry.port.unwrap_or(match share_type {
            "smb" => 445,
            "nfs" => 2049,
            _ => 21,
        });
        let root = combined_path;
        let base_url = if root.is_empty() {
            format!("{share_type}://{host_formatted}:{port}")
        } else {
            format!("{share_type}://{host_formatted}:{port}/{root}")
        };
        let account = Account {
            id: String::new(),
            provider_id: share_type.into(),
            name,
            base_url,
            user_id: String::new(),
            device_id: String::new(),
            auth_origins: vec![],
        };
        let credentials = Credentials {
            provider_data: json!({
                "provider": share_type,
                "host": raw_host,
                "port": port,
                "root": root,
                "username": entry.username.clone().unwrap_or_default(),
                "password": entry.password.clone().unwrap_or_default(),
                "mountPort": Value::Null,
            }),
            ..Default::default()
        };
        let saved = accounts.save_synced_login(account, credentials)?;
        return Ok(Some((saved, keys, None)));
    }

    // webdav / alist
    let scheme = if entry.tls.unwrap_or(false) { "https" } else { "http" };
    let port_part = entry.port.map(|p| format!(":{p}")).unwrap_or_default();
    let path_part = if combined_path.is_empty() {
        String::new()
    } else {
        format!("/{combined_path}")
    };
    let base_url = clean_http_base_url(
        Some(&format!("{scheme}://{host_formatted}{port_part}{path_part}")),
        "",
    );
    let Ok(parsed) = url::Url::parse(&base_url) else {
        return Ok(None);
    };
    let origin = parsed.origin().ascii_serialization();
    let mut headers = Headers::new();
    if share_type == "webdav" {
        if let (Some(u), Some(p)) = (
            non_empty_string(entry.username.as_deref()),
            Some(entry.password.clone().unwrap_or_default()),
        ) {
            headers.insert("Authorization".into(), format!("Basic {}", STANDARD.encode(format!("{u}:{p}"))));
        }
    } else if let Some(tok) = non_empty_string(entry.token.as_deref()) {
        headers.insert("Authorization".into(), tok);
    }
    let mut pdata = serde_json::Map::new();
    if let Some(u) = non_empty_string(entry.username.as_deref()) {
        pdata.insert("username".into(), Value::String(u));
    }
    if let Some(p) = non_empty_string(entry.password.as_deref()) {
        pdata.insert("password".into(), Value::String(p));
    }
    let account = Account {
        id: String::new(),
        provider_id: share_type.into(),
        name,
        base_url,
        user_id: String::new(),
        device_id: String::new(),
        auth_origins: vec![origin],
    };
    let credentials = Credentials {
        headers,
        provider_data: if pdata.is_empty() {
            Value::Null
        } else {
            Value::Object(pdata)
        },
        ..Default::default()
    };
    let saved = accounts.save_synced_login(account, credentials)?;
    Ok(Some((saved, keys, None)))
}

fn register_restored_binding(
    map: &mut HashMap<String, RestoredSourceBinding>,
    keys: Vec<String>,
    saved: Account,
    drive_id: Option<String>,
) {
    let binding = RestoredSourceBinding {
        account_id: saved.id.clone(),
        provider_id: saved.provider_id.clone(),
        base_url: saved.base_url.clone(),
        drive_id,
    };
    map.insert(saved.id.clone(), binding.clone());
    for key in keys {
        if !key.trim().is_empty() {
            map.insert(key, binding.clone());
        }
    }
}

pub fn import_sources_snapshot_with_map(
    accounts: &Accounts,
    snapshot: &CanonicalSourcesSnapshot,
) -> Result<(usize, HashMap<String, RestoredSourceBinding>), AppError> {
    apply_sources_snapshot(accounts, snapshot, |_, _| Ok(()))
        .map(|(count, source_map, ())| (count, source_map))
}

fn apply_sources_snapshot<T>(
    accounts: &Accounts,
    snapshot: &CanonicalSourcesSnapshot,
    apply_media: impl FnOnce(&HashMap<String, RestoredSourceBinding>, &std::collections::HashSet<String>) -> Result<T, AppError>,
) -> Result<(usize, HashMap<String, RestoredSourceBinding>, T), AppError> {
    if snapshot.schema_version != SYNC_SCHEMA_VERSION {
        return Err(sync_err("SYNC_SCHEMA", "不支持的同步来源格式版本", false));
    }
    let checkpoint = accounts.restore_checkpoint()?;
    let mut source_map = HashMap::new();
    let result = (|| {
        let count = stage_sources_snapshot(accounts, snapshot, &mut source_map)?;
        let retained: std::collections::HashSet<&str> = source_map.values()
            .map(|source| source.account_id.as_str()).collect();
        if snapshot.favorite_folders.iter().any(|folder| !source_map.contains_key(&folder.canonical_source_id)) {
            return Err(sync_err("SYNC_SOURCE_BINDING", "快照中的收藏目录无法匹配媒体来源", false));
        }
        let stale = checkpoint.ids().filter(|id| !retained.contains(id.as_str())).cloned().collect();
        let media = apply_media(&source_map, &stale)?;
        Ok((count, media, stale))
    })();
    match result {
        Ok((count, media, stale)) => {
            for id in stale {
                accounts.remove(&id)?;
            }
            Ok((count, source_map, media))
        }
        Err(error) => {
            let touched = source_map.values().map(|source| source.account_id.clone()).collect();
            checkpoint.rollback(&touched)
                .map_err(|_| sync_err("SYNC_SOURCE_ROLLBACK", "恢复失败，且本机来源回滚未完成", true))?;
            Err(error)
        }
    }
}

fn stage_sources_snapshot(
    accounts: &Accounts,
    snapshot: &CanonicalSourcesSnapshot,
    source_map: &mut HashMap<String, RestoredSourceBinding>,
) -> Result<usize, AppError> {
    let mut restored = 0usize;
    for envelope in &snapshot.cloud_drives {
        match envelope {
            SourceEntryEnvelope::Legacy(item) => {
                let old_id = item.account.id.clone();
                let mut account = item.account.clone();
                account.id = String::new();
                {
                    let saved = accounts.save_synced_login(account, item.credentials.clone())?;
                    restored += 1;
                    let did = non_empty_string(
                        item.credentials.provider_data["driveId"]
                            .as_str()
                            .or_else(|| item.credentials.provider_data["defaultDriveId"].as_str()),
                    );
                    let cid = compute_cloud_drive_canonical_id(
                        &saved.provider_id,
                        non_empty_string(Some(saved.user_id.as_str())).as_deref(),
                        did.as_deref(),
                        &saved.name,
                    );
                    let mut keys = vec![cid];
                    if !old_id.is_empty() {
                        keys.push(old_id);
                    }
                    register_restored_binding(source_map, keys, saved, did);
                }
            }
            SourceEntryEnvelope::Canonical(entry) => {
                let (saved, keys, did) = import_canonical_cloud_drive(accounts, entry)?
                    .ok_or_else(|| sync_err("SYNC_UNSUPPORTED_SOURCE", "此设备无法恢复快照中的网盘", false))?;
                {
                    restored += 1;
                    register_restored_binding(source_map, keys, saved, did);
                }
            }
        }
    }
    for envelope in &snapshot.media_servers {
        match envelope {
            SourceEntryEnvelope::Legacy(item) => {
                let old_id = item.account.id.clone();
                let mut account = item.account.clone();
                account.id = String::new();
                account.device_id = uuid::Uuid::new_v4().to_string();
                {
                    let saved = accounts.save_synced_login(account, item.credentials.clone())?;
                    restored += 1;
                    let cid = compute_media_server_canonical_id(
                        &saved.provider_id,
                        &saved.base_url,
                        non_empty_string(Some(saved.user_id.as_str())).as_deref(),
                        non_empty_string(item.credentials.provider_data["username"].as_str()).as_deref(),
                    );
                    let mut keys = vec![cid];
                    if !old_id.is_empty() {
                        keys.push(old_id);
                    }
                    register_restored_binding(source_map, keys, saved, None);
                }
            }
            SourceEntryEnvelope::Canonical(entry) => {
                let (saved, keys, did) = import_canonical_media_server(accounts, entry)?
                    .ok_or_else(|| sync_err("SYNC_UNSUPPORTED_SOURCE", "此设备无法恢复快照中的媒体服务器", false))?;
                {
                    restored += 1;
                    register_restored_binding(source_map, keys, saved, did);
                }
            }
        }
    }
    for envelope in &snapshot.network_shares {
        match envelope {
            SourceEntryEnvelope::Legacy(item) => {
                let old_id = item.account.id.clone();
                let mut account = item.account.clone();
                account.id = String::new();
                {
                    let saved = accounts.save_synced_login(account, item.credentials.clone())?;
                    restored += 1;
                    let mut keys = Vec::new();
                    if !old_id.is_empty() {
                        keys.push(old_id);
                    }
                    register_restored_binding(source_map, keys, saved, None);
                }
            }
            SourceEntryEnvelope::Canonical(entry) => {
                let (saved, keys, did) = import_canonical_network_share(accounts, entry)?
                    .ok_or_else(|| sync_err("SYNC_UNSUPPORTED_SOURCE", "此设备无法恢复快照中的网络共享", false))?;
                {
                    restored += 1;
                    register_restored_binding(source_map, keys, saved, did);
                }
            }
        }
    }
    Ok(restored)
}

pub fn import_sources_snapshot(
    accounts: &Accounts,
    snapshot: &CanonicalSourcesSnapshot,
) -> Result<usize, AppError> {
    Ok(import_sources_snapshot_with_map(accounts, snapshot)?.0)
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalWork {
    pub work_key: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tmdb_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tvdb_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub imdb_id: Option<String>,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overview: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub poster_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backdrop_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rating: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub genres: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub year: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub music: Option<Value>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaBinding {
    pub work_key: String,
    pub canonical_source_id: String,
    pub remote_file_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drive_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pick_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_size: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entry_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub season_number: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub episode_number: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_item: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_folder_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub favorite_folder_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subtitles: Vec<Value>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncedCollection {
    pub collection_key: String,
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub work_keys: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncedWatchState {
    pub work_key: String,
    #[serde(default)]
    pub position_ms: i64,
    #[serde(default)]
    pub duration_ms: i64,
    #[serde(default)]
    pub completed: bool,
    #[serde(default)]
    pub updated_at: u64,
}

fn deserialize_optional_string_or_int<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let val: Option<Value> = Option::deserialize(deserializer)?;
    Ok(match val {
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_owned())
        }
        Some(Value::Number(n)) => n.as_i64().filter(|v| *v > 0).map(|v| v.to_string()),
        _ => None,
    })
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncedVideoNote {
    pub id: String,
    #[serde(default)]
    pub media_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub series_key: Option<String>,
    #[serde(default)]
    pub media_title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub episode_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub season_number: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub episode_number: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub canonical_source_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_optional_string_or_int")]
    pub tmdb_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_item_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_file_key: Option<String>,
    #[serde(default)]
    pub position_ms: i64,
    #[serde(default)]
    pub duration_ms: i64,
    #[serde(default)]
    pub note_text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail_base64: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail_mime: Option<String>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScrapedMediaChunk {
    pub schema_version: u32,
    pub chunk_index: usize,
    pub total_chunks: usize,
    #[serde(default)]
    pub canonical_works: Vec<CanonicalWork>,
    #[serde(default)]
    pub media_bindings: Vec<MediaBinding>,
    #[serde(default)]
    pub collections: Vec<SyncedCollection>,
    #[serde(default)]
    pub watch_states: Vec<SyncedWatchState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video_notes: Option<Vec<SyncedVideoNote>>,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct ScrapedMediaAggregate {
    pub canonical_works: Vec<CanonicalWork>,
    pub media_bindings: Vec<MediaBinding>,
    pub collections: Vec<SyncedCollection>,
    pub watch_states: Vec<SyncedWatchState>,
    pub video_notes: Vec<SyncedVideoNote>,
    pub has_video_notes: bool,
}

fn is_local_catalog_item(item: &Value) -> bool {
    if item.get("local").and_then(|v| v.as_bool()) == Some(true) {
        return true;
    }
    let source_type = item.get("sourceType").and_then(|v| v.as_str()).unwrap_or("");
    let provider_id = item.get("providerId").and_then(|v| v.as_str()).unwrap_or("");
    let source_id = item.get("sourceId").and_then(|v| v.as_str()).unwrap_or("");
    source_type == "local" || provider_id == "local" || source_id == "local"
}

fn canonical_work_kind(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "tv" | "series" | "tvshow" => "series",
        "movie" => "movie",
        _ => "unmatched",
    }
}

fn extract_tmdb_id_string(item: &Value) -> Option<String> {
    match item.get("tmdbId") {
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            (!trimmed.is_empty() && trimmed != "0").then(|| trimmed.to_owned())
        }
        Some(Value::Number(n)) => n
            .as_i64()
            .filter(|id| *id > 0)
            .map(|id| id.to_string()),
        _ => None,
    }
}

fn extract_year_num(item: &Value) -> Option<i64> {
    if let Some(y) = item.get("year").and_then(|v| v.as_i64()) {
        return (y > 0).then_some(y);
    }
    if let Some(s) = item.get("year").and_then(|v| v.as_str()) {
        if let Ok(y) = s.trim().parse::<i64>() {
            return (y > 0).then_some(y);
        }
    }
    item.get("releaseDate")
        .and_then(|v| v.as_str())
        .and_then(|s| s.get(..4))
        .and_then(|s| s.parse::<i64>().ok())
        .filter(|y| *y > 0)
}

fn derive_work_key(item: &Value) -> String {
    if let Some(wk) = item.get("workKey").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        return wk.to_string();
    }
    let kind = canonical_work_kind(
        item.get("type")
            .or_else(|| item.get("kind"))
            .or_else(|| item.get("mediaType"))
            .and_then(|v| v.as_str())
            .unwrap_or("video"),
    );
    if let Some(tmdb) = extract_tmdb_id_string(item) {
        if kind != "unmatched" {
            return format!("{kind}:tmdb:{tmdb}");
        }
        return format!("movie:tmdb:{tmdb}");
    }
    let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("unknown");
    format!("item:{id}")
}

fn extract_export_binding_locator(
    item: &Value,
    source_info: Option<&ExportedSourceInfo>,
) -> (String, Option<String>, Option<String>) {
    let raw_file_id = item
        .get("fileId")
        .or_else(|| item.get("remotePath"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_owned();
    let provider_id = source_info.map(|s| s.provider_id.as_str()).unwrap_or("");
    let default_drive_id = source_info.and_then(|s| s.drive_id.clone());

    if matches!(provider_id, "aliyun" | "alipan-open") {
        if let Ok(loc) = serde_json::from_str::<Value>(&raw_file_id) {
            if let Some(fid) = loc.get("fileId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                let did = loc
                    .get("driveId")
                    .and_then(|v| v.as_str())
                    .map(str::to_owned)
                    .or(default_drive_id);
                let path = item.get("folderPath").and_then(|v| v.as_str()).map(|p| {
                    let fname = item.get("fileName").and_then(|f| f.as_str()).unwrap_or("");
                    if p.trim().is_empty() || fname.is_empty() {
                        raw_file_id.clone()
                    } else {
                        format!("{}/{}", p.trim_end_matches('/'), fname)
                    }
                });
                return (fid.to_owned(), path, did);
            }
        }
    }

    if matches!(provider_id, "smb" | "nfs" | "ftp") {
        let stripped = raw_file_id
            .strip_prefix("network:/")
            .unwrap_or(&raw_file_id)
            .trim_start_matches('/');
        let canonical_path = if stripped.is_empty() {
            String::new()
        } else {
            format!("/{stripped}")
        };
        return (canonical_path.clone(), (!canonical_path.is_empty()).then_some(canonical_path), default_drive_id);
    }

    if provider_id == "webdav" {
        if let Some(base) = source_info.map(|s| s.base_url.trim_end_matches('/')) {
            if !base.is_empty() && raw_file_id.starts_with(base) {
                let rel = &raw_file_id[base.len()..];
                let canonical_path = if rel.starts_with('/') {
                    rel.to_owned()
                } else {
                    format!("/{rel}")
                };
                return (raw_file_id, Some(canonical_path), default_drive_id);
            }
        }
    }

    let path = item
        .get("remotePath")
        .and_then(|v| v.as_str())
        .map(str::to_owned)
        .or_else(|| {
            if raw_file_id.starts_with('/') {
                Some(raw_file_id.clone())
            } else {
                None
            }
        });
    (raw_file_id, path, default_drive_id)
}

fn resolve_tauri_file_id(binding: &MediaBinding, source: &RestoredSourceBinding) -> Option<String> {
    let key = binding.remote_file_key.trim();
    let path = binding.remote_path.as_deref().map(str::trim).unwrap_or("");
    match source.provider_id.as_str() {
        "smb" | "nfs" | "ftp" => {
            let chosen = if !path.is_empty() { path } else { key };
            let rel = chosen
                .strip_prefix("network:/")
                .unwrap_or(chosen)
                .trim_start_matches('/');
            (!rel.is_empty()).then(|| format!("network:/{rel}"))
        }
        "aliyun" | "alipan-open" => {
            if key.starts_with('{') {
                return (!key.is_empty()).then(|| key.to_owned());
            }
            if key.is_empty() {
                return None;
            }
            if let Some(did) = binding
                .drive_id
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| source.drive_id.as_deref().filter(|s| !s.trim().is_empty()))
            {
                Some(json!({ "driveId": did, "fileId": key }).to_string())
            } else {
                Some(key.to_owned())
            }
        }
        "webdav" => {
            if key.starts_with("http://") || key.starts_with("https://") {
                return Some(key.to_owned());
            }
            let chosen = if !path.is_empty() { path } else { key };
            if chosen.starts_with("http://") || chosen.starts_with("https://") {
                return Some(chosen.to_owned());
            }
            if chosen.is_empty() {
                return None;
            }
            let base = source.base_url.trim_end_matches('/');
            if base.is_empty() {
                Some(chosen.to_owned())
            } else {
                Some(format!("{base}/{}", chosen.trim_start_matches('/')))
            }
        }
        "alist" => {
            let chosen = if !path.is_empty() { path } else { key };
            if chosen.is_empty() {
                return None;
            }
            if chosen.starts_with('/') {
                Some(chosen.to_owned())
            } else {
                Some(format!("/{chosen}"))
            }
        }
        _ => {
            let chosen = if !key.is_empty() { key } else { path };
            (!chosen.is_empty()).then(|| chosen.to_owned())
        }
    }
}

fn merge_canonical_work_fields(existing: &mut CanonicalWork, incoming: CanonicalWork) {
    if existing.title.is_empty() && !incoming.title.is_empty() {
        existing.title = incoming.title;
    }
    if existing.original_title.is_none() {
        existing.original_title = incoming.original_title;
    }
    if existing.release_date.is_none() {
        existing.release_date = incoming.release_date;
    }
    if existing.overview.is_none() {
        existing.overview = incoming.overview;
    }
    if existing.poster_url.is_none() {
        existing.poster_url = incoming.poster_url;
    }
    if existing.backdrop_url.is_none() {
        existing.backdrop_url = incoming.backdrop_url;
    }
    if existing.rating.is_none() {
        existing.rating = incoming.rating;
    }
    if existing.genres.is_none() {
        existing.genres = incoming.genres;
    }
    if existing.year.is_none() {
        existing.year = incoming.year;
    }
    if existing.tmdb_id.is_none() {
        existing.tmdb_id = incoming.tmdb_id;
    }
    if existing.imdb_id.is_none() {
        existing.imdb_id = incoming.imdb_id;
    }
    if existing.tvdb_id.is_none() {
        existing.tvdb_id = incoming.tvdb_id;
    }
    if existing.metadata.is_none() {
        existing.metadata = incoming.metadata;
    }
}

pub fn split_scraped_media_into_chunks(
    works: Vec<CanonicalWork>,
    bindings: Vec<MediaBinding>,
    collections: Vec<SyncedCollection>,
    watch_states: Vec<SyncedWatchState>,
    max_chunk_bytes: usize,
) -> Result<Vec<ScrapedMediaChunk>, AppError> {
    split_scraped_media_into_chunks_with_notes(
        works,
        bindings,
        collections,
        watch_states,
        None,
        max_chunk_bytes,
    )
}

pub fn split_scraped_media_into_chunks_with_notes(
    works: Vec<CanonicalWork>,
    bindings: Vec<MediaBinding>,
    collections: Vec<SyncedCollection>,
    watch_states: Vec<SyncedWatchState>,
    video_notes: Option<Vec<SyncedVideoNote>>,
    max_chunk_bytes: usize,
) -> Result<Vec<ScrapedMediaChunk>, AppError> {
    let has_notes_field = video_notes.is_some();
    let safe_notes = video_notes.unwrap_or_default();
    if works.is_empty()
        && bindings.is_empty()
        && collections.is_empty()
        && watch_states.is_empty()
        && safe_notes.is_empty()
    {
        return Ok(Vec::new());
    }
    let empty = |init_notes: bool| ScrapedMediaChunk {
        schema_version: SYNC_SCHEMA_VERSION,
        // Reserve the maximum header width before assigning final indices.
        chunk_index: MAX_SCRAPED_CHUNKS - 1,
        total_chunks: MAX_SCRAPED_CHUNKS,
        canonical_works: Vec::new(),
        media_bindings: Vec::new(),
        collections: Vec::new(),
        watch_states: Vec::new(),
        video_notes: init_notes.then(Vec::new),
    };
    let encoded_size = |value: &ScrapedMediaChunk| {
        serde_json::to_vec(value)
            .map(|bytes| bytes.len())
            .map_err(|_| sync_err("SYNC_SERIALIZE", "无法序列化媒体分片", false))
    };
    let base_size = encoded_size(&empty(has_notes_field))?;
    let mut chunks = Vec::new();
    let mut current = empty(has_notes_field);
    let mut current_size = base_size;
    // Serialize each record once instead of the growing chunk after every insert.
    macro_rules! append_records {
        ($records:expr, $field:ident) => {
            for record in $records {
                let size = serde_json::to_vec(&record)
                    .map_err(|_| sync_err("SYNC_SERIALIZE", "无法序列化媒体记录", false))?
                    .len();
                let comma = usize::from(!current.$field.is_empty());
                if current_size > base_size && current_size + size + comma > max_chunk_bytes {
                    chunks.push(current);
                    current = empty(false);
                    current_size = base_size;
                }
                current_size += size + usize::from(!current.$field.is_empty());
                current.$field.push(record);
            }
        };
    }
    append_records!(works, canonical_works);
    append_records!(bindings, media_bindings);
    append_records!(collections, collections);
    append_records!(watch_states, watch_states);
    for note in safe_notes {
        let size = serde_json::to_vec(&note)
            .map_err(|_| sync_err("SYNC_SERIALIZE", "无法序列化视频笔记记录", false))?
            .len();
        let existing_len = current.video_notes.as_ref().map_or(0, Vec::len);
        let extra = usize::from(existing_len > 0) + usize::from(current.video_notes.is_none()) * 16;
        if current_size > base_size && current_size + size + extra > max_chunk_bytes {
            chunks.push(current);
            current = empty(true);
            current_size = base_size;
        }
        let list = current.video_notes.get_or_insert_with(Vec::new);
        current_size += size + usize::from(!list.is_empty());
        list.push(note);
    }
    chunks.push(current);
    if chunks.len() > MAX_SCRAPED_CHUNKS {
        return Err(sync_err("SYNC_QUOTA", "已刮削媒体分片数量超出云端上限", false));
    }
    let total = chunks.len();
    for (idx, chunk) in chunks.iter_mut().enumerate() {
        chunk.chunk_index = idx;
        chunk.total_chunks = total;
    }
    Ok(chunks)
}

pub fn export_scraped_media_chunks_with_sources(
    catalog: &Catalog,
    resume: &[DirectVideoResume],
    source_map: &HashMap<String, ExportedSourceInfo>,
    music: &[Value],
) -> Result<Vec<ScrapedMediaChunk>, AppError> {
    export_scraped_media_chunks_with_sources_and_notes(catalog, resume, source_map, music, None)
}

pub fn export_scraped_media_chunks_with_sources_and_notes(
    catalog: &Catalog,
    resume: &[DirectVideoResume],
    source_map: &HashMap<String, ExportedSourceInfo>,
    music: &[Value],
    video_notes: Option<Vec<SyncedVideoNote>>,
) -> Result<Vec<ScrapedMediaChunk>, AppError> {
    let mut work_index_by_key: HashMap<String, usize> = HashMap::new();
    let mut works: Vec<CanonicalWork> = Vec::new();
    let mut bindings: Vec<MediaBinding> = Vec::new();
    let mut seen_bindings = std::collections::HashSet::new();
    let mut item_id_to_work_key: HashMap<String, String> = HashMap::new();
    let mut favorite_work_keys: Vec<String> = Vec::new();
    let mut seen_favorites = std::collections::HashSet::new();
    let mut watch_state_by_key: HashMap<String, SyncedWatchState> = HashMap::new();

    for item in &catalog.items {
        if is_local_catalog_item(item) {
            continue;
        }
        let work_key = derive_work_key(item);
        if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
            item_id_to_work_key.insert(id.to_string(), work_key.clone());
        }
        let kind = canonical_work_kind(
            item.get("type")
                .or_else(|| item.get("kind"))
                .or_else(|| item.get("mediaType"))
                .and_then(|v| v.as_str())
                .unwrap_or("movie"),
        )
        .to_string();
        let tmdb_id = extract_tmdb_id_string(item);
        let title = item
            .get("seriesName")
            .or_else(|| item.get("title"))
            .or_else(|| item.get("name"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let genres = item
            .get("genres")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|g| g.as_str().map(str::to_owned))
                    .collect::<Vec<_>>()
            })
            .filter(|g| !g.is_empty());

        let work = CanonicalWork {
            work_key: work_key.clone(),
            kind,
            tmdb_id,
            tvdb_id: item
                .get("tvdbId")
                .or_else(|| item.get("communityTvdbId"))
                .and_then(|v| v.as_str())
                .map(str::to_owned),
            imdb_id: item
                .get("imdbId")
                .and_then(|v| v.as_str())
                .or_else(|| item["originalMetadata"]["imdbId"].as_str())
                .map(str::to_owned),
            title,
            original_title: item["originalMetadata"]["originalTitle"]
                .as_str()
                .or_else(|| item.get("originalTitle").and_then(|v| v.as_str()))
                .map(str::to_owned),
            release_date: item.get("releaseDate").and_then(|v| v.as_str()).map(str::to_owned),
            overview: item.get("overview").and_then(|v| v.as_str()).map(str::to_owned),
            poster_url: item.get("poster").and_then(|v| v.as_str()).map(str::to_owned),
            backdrop_url: item.get("backdrop").and_then(|v| v.as_str()).map(str::to_owned),
            rating: item.get("rating").and_then(|v| v.as_f64()),
            genres,
            year: extract_year_num(item),
            metadata: Some(item.clone()),
            music: None,
        };
        if let Some(&idx) = work_index_by_key.get(&work_key) {
            merge_canonical_work_fields(&mut works[idx], work);
        } else {
            work_index_by_key.insert(work_key.clone(), works.len());
            works.push(work);
        }

        let local_source_id = item
            .get("sourceId")
            .and_then(|v| v.as_str())
            .unwrap_or("remote");
        let source_info = source_map.get(local_source_id);
        let canonical_source_id = source_info
            .map(|s| s.canonical_source_id.clone())
            .unwrap_or_else(|| local_source_id.to_owned());
        let (remote_file_key, remote_path, drive_id) =
            extract_export_binding_locator(item, source_info);
        let season_number = item.get("seasonNumber").and_then(|v| v.as_i64());
        let episode_number = item.get("episodeNumber").and_then(|v| v.as_i64());
        let binding_dedup_key = (
            work_key.clone(),
            canonical_source_id.clone(),
            remote_file_key.clone(),
            season_number,
            episode_number,
        );
        if !remote_file_key.is_empty() && seen_bindings.insert(binding_dedup_key) {
            bindings.push(MediaBinding {
                work_key: work_key.clone(),
                canonical_source_id,
                remote_file_key,
                remote_path,
                file_name: item.get("fileName").and_then(|v| v.as_str()).map(str::to_owned),
                drive_id,
                pick_code: item.get("pickCode").and_then(|v| v.as_str()).map(str::to_owned),
                file_hash: item.get("fileHash").and_then(|v| v.as_str()).map(str::to_owned),
                file_size: item.get("size").and_then(|v| v.as_i64()),
                duration_ms: item
                    .get("duration")
                    .and_then(|v| v.as_f64())
                    .filter(|d| *d > 0.0)
                    .map(|d| (d * 1000.0).round() as i64),
                entry_type: Some("media".into()),
                title: item.get("name").and_then(|v| v.as_str()).map(str::to_owned),
                season_number,
                episode_number,
                source_item: None,
                parent_folder_id: item["parentFolderId"].as_str().map(str::to_owned),
                favorite_folder_ids: item["favoriteFolderIds"].as_array().into_iter().flatten()
                    .filter_map(Value::as_str).map(str::to_owned).collect(),
                subtitles: item["syncSubtitles"].as_array().cloned().unwrap_or_default(),
            });
        }

        if item.get("favorite").and_then(|v| v.as_bool()) == Some(true)
            && seen_favorites.insert(work_key.clone())
        {
            favorite_work_keys.push(work_key.clone());
        }

        let watched = item.get("watched").and_then(|v| v.as_bool()).unwrap_or(false);
        let progress = item.get("progress").and_then(|v| v.as_f64()).unwrap_or(0.0);
        if watched || progress > 0.0 {
            let duration_ms = item
                .get("duration")
                .and_then(|v| v.as_f64())
                .map(|d| (d * 1000.0).round() as i64)
                .unwrap_or(0);
            let clamped = progress.clamp(0.0, 1.0);
            let position_ms = if duration_ms > 0 {
                (duration_ms as f64 * clamped).round() as i64
            } else {
                0
            };
            watch_state_by_key.insert(
                work_key,
                SyncedWatchState {
                    work_key: String::new(),
                    position_ms,
                    duration_ms,
                    completed: watched || clamped >= 0.99,
                    updated_at: 0,
                },
            );
        }
    }

    let mut collections = Vec::new();
    if !favorite_work_keys.is_empty() {
        collections.push(SyncedCollection {
            collection_key: "favorites".into(),
            kind: "favorite".into(),
            name: "Favorites".into(),
            work_keys: favorite_work_keys,
        });
    }
    for (kind, map_val) in [("playlist", &catalog.playlists), ("series", &catalog.series)] {
        if let Some(obj) = map_val.as_object() {
            for (name, val) in obj {
                let Some(arr) = val.as_array() else { continue };
                let mut seen_keys = std::collections::HashSet::new();
                let keys: Vec<String> = arr
                    .iter()
                    .filter_map(|v| v.as_str())
                    .filter_map(|id| item_id_to_work_key.get(id).cloned())
                    .filter(|wk| seen_keys.insert(wk.clone()))
                    .collect();
                if !keys.is_empty() {
                    collections.push(SyncedCollection {
                        collection_key: format!("{kind}:{name}"),
                        kind: kind.to_string(),
                        name: name.clone(),
                        work_keys: keys,
                    });
                }
            }
        }
    }

    let mut watch_states: Vec<SyncedWatchState> = watch_state_by_key
        .into_iter()
        .map(|(wk, mut ws)| {
            ws.work_key = wk;
            ws
        })
        .collect();
    for entry in resume {
        let Some(source) = source_map.get(&entry.source_id) else { continue; };
        let locator = json!([source.canonical_source_id, entry.file_id, entry.title]);
        watch_states.push(SyncedWatchState {
            work_key: format!("resume:v2:{}", URL_SAFE_NO_PAD.encode(locator.to_string())),
            position_ms: (entry.position * 1000.0).round() as i64,
            duration_ms: (entry.duration * 1000.0).round() as i64,
            completed: entry.duration > 0.0 && entry.position / entry.duration >= 0.95,
            updated_at: entry.updated_at,
        });
    }

    let mut seen_music = std::collections::HashSet::new();
    let mut music_bindings = Vec::new();
    for track in music {
        if let Some((work, binding)) = export_music_track(track, source_map) {
            if seen_music.insert((binding.canonical_source_id.clone(), binding.drive_id.clone(), binding.remote_file_key.clone())) {
                works.push(work);
                music_bindings.push(binding);
            }
        }
    }
    bindings.retain(|binding| !seen_music.contains(&(
        binding.canonical_source_id.clone(), binding.drive_id.clone(), binding.remote_file_key.clone(),
    )));
    bindings.extend(music_bindings);
    let bound_keys: std::collections::HashSet<&str> = bindings.iter().map(|binding| binding.work_key.as_str()).collect();
    works.retain(|work| bound_keys.contains(work.work_key.as_str()));

    split_scraped_media_into_chunks_with_notes(
        works,
        bindings,
        collections,
        watch_states,
        video_notes,
        MAX_SCRAPED_CHUNK_PLAIN_BYTES,
    )
}

fn export_music_track(track: &Value, sources: &HashMap<String, ExportedSourceInfo>) -> Option<(CanonicalWork, MediaBinding)> {
    let account_id = track["user_id"].as_str().or_else(|| track["drive_id"].as_str())?;
    let source = sources.get(account_id)?;
    let file_id = track["file_id"].as_str()?;
    let filename = track["file_name"].as_str().filter(|name| !name.is_empty())?;
    let parent = track["parent_path"].as_str().filter(|path| !path.is_empty());
    let locator = json!({"fileId": file_id, "fileName": filename, "folderPath": parent,
        "remotePath": parent.map(|path| format!("{}/{}", path.trim_end_matches('/'), filename))});
    let (key, path, drive_id) = extract_export_binding_locator(&locator, Some(source));
    if key.is_empty() {
        return None;
    }
    let fingerprint = format!("{}\0{}\0{}", source.canonical_source_id, drive_id.as_deref().unwrap_or_default(), key);
    let work_key = format!("music:{}", sha256_hex(fingerprint.as_bytes()));
    let artwork = ["artwork_url", "cover", "poster", "artwork"].into_iter()
        .filter_map(|name| track[name].as_str())
        .find(|url| url.starts_with("https://") || url.starts_with("http://"))
        .map(str::to_owned);
    let title = track["title"].as_str().filter(|title| !title.is_empty()).unwrap_or(filename);
    let mut metadata = serde_json::Map::new();
    for (source_field, wire_field) in [
        ("artist", "artist"), ("album", "album"), ("album_artist", "albumArtist"),
        ("genre", "genre"), ("track_number", "trackNumber"), ("disc_number", "discNumber")
    ] {
        if let Some(value) = track.get(source_field).filter(|value| !value.is_null()) {
            metadata.insert(wire_field.to_owned(), value.clone());
        }
    }
    Some((
        CanonicalWork {
            work_key: work_key.clone(), kind: "music".into(), title: title.to_owned(),
            poster_url: artwork, music: Some(Value::Object(metadata)), ..Default::default()
        },
        MediaBinding {
            work_key, canonical_source_id: source.canonical_source_id.clone(), remote_file_key: key,
            remote_path: path, file_name: Some(filename.to_owned()), drive_id,
            pick_code: track["pick_code"].as_str().or_else(|| track["pickCode"].as_str()).map(str::to_owned),
            file_hash: track["file_hash"].as_str().or_else(|| track["fileHash"].as_str()).map(str::to_owned),
            file_size: track["size"].as_i64(), duration_ms: track["duration_ms"].as_i64(),
            entry_type: Some("media".into()),
            parent_folder_id: track["parent_file_id"].as_str().map(str::to_owned),
            favorite_folder_ids: track["favorite_folder_ids"].as_array().into_iter().flatten()
                .filter_map(Value::as_str).map(str::to_owned).collect(),
            ..Default::default()
        }
    ))
}

pub fn export_scraped_media_chunks(
    catalog: &Catalog,
    resume: &[DirectVideoResume],
) -> Result<Vec<ScrapedMediaChunk>, AppError> {
    export_scraped_media_chunks_with_sources(catalog, resume, &HashMap::new(), &[])
}

pub fn merge_scraped_media_chunks(
    chunks: &[ScrapedMediaChunk],
) -> Result<ScrapedMediaAggregate, AppError> {
    let mut agg = ScrapedMediaAggregate::default();
    for (idx, chunk) in chunks.iter().enumerate() {
        if chunk.schema_version != SYNC_SCHEMA_VERSION || chunk.chunk_index != idx || chunk.total_chunks != chunks.len() {
            return Err(sync_err("SYNC_SCHEMA", "已刮削分片版本或序号不匹配", false));
        }
        agg.canonical_works.extend(chunk.canonical_works.iter().cloned());
        agg.media_bindings.extend(chunk.media_bindings.iter().cloned());
        agg.collections.extend(chunk.collections.iter().cloned());
        agg.watch_states.extend(chunk.watch_states.iter().cloned());
        if let Some(chunk_notes) = &chunk.video_notes {
            agg.has_video_notes = true;
            agg.video_notes.extend(chunk_notes.iter().cloned());
        }
    }
    Ok(agg)
}

fn has_positive_episode_coords(binding: &MediaBinding) -> bool {
    binding.season_number.map(|n| n > 0).unwrap_or(false)
        || binding.episode_number.map(|n| n > 0).unwrap_or(false)
}

fn has_audio_extension(value: Option<&str>) -> bool {
    const AUDIO_EXTENSIONS: &[&str] = &[
        ".mp3", ".flac", ".wav", ".wma", ".aac", ".m4a", ".ogg", ".opus", ".ape", ".alac", ".aiff",
        ".dsf", ".dff", ".aif", ".ac3", ".dts",
    ];
    let Some(raw) = value else {
        return false;
    };
    let normalized = raw.trim().to_ascii_lowercase();
    AUDIO_EXTENSIONS.iter().any(|ext| normalized.ends_with(ext))
}

fn is_audio_work(kind: &str) -> bool {
    matches!(kind.trim().to_ascii_lowercase().as_str(), "music" | "audio" | "song" | "track")
}

fn is_audio_only_media(work_kind: &str, binding: &MediaBinding) -> bool {
    is_audio_work(work_kind)
        || [
            binding.file_name.as_deref(),
            binding.remote_path.as_deref(),
            Some(binding.remote_file_key.as_str()),
        ]
        .into_iter()
        .any(has_audio_extension)
}

fn restored_music_track(
    work: &CanonicalWork,
    binding: &MediaBinding,
    source: &RestoredSourceBinding,
    file_id: &str,
    item_id: &str,
) -> Value {
    let file_name = binding.file_name.as_deref().filter(|name| !name.trim().is_empty())
        .or_else(|| {
            [binding.remote_path.as_deref(), Some(binding.remote_file_key.as_str())]
                .into_iter()
                .flatten()
                .find(|path| has_audio_extension(Some(path)))
                .and_then(|path| path.rsplit(['/','\\']).next())
        })
        .unwrap_or(&work.title);
    let title = binding.title.as_deref().filter(|title| !title.trim().is_empty())
        .or_else(|| (!work.title.trim().is_empty()).then_some(work.title.as_str()))
        .unwrap_or(file_name);
    let parent = binding.remote_path.as_deref()
        .and_then(|path| path.rsplit_once('/'))
        .map(|(parent, _)| parent)
        .unwrap_or_default();
    let ext = file_name.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase()).unwrap_or_default();
    let mut track = json!({
        "id": item_id,
        "user_id": source.account_id,
        "drive_id": source.account_id,
        "file_id": file_id,
        "parent_file_id": binding.parent_folder_id.as_deref().unwrap_or(parent),
        "favorite_folder_ids": binding.favorite_folder_ids,
        "parent_path": parent,
        "file_name": file_name,
        "ext": ext,
        "size": binding.file_size.unwrap_or_default().max(0),
        "category": "audio",
        "title": title,
        "duration_ms": binding.duration_ms.filter(|ms| *ms > 0),
        "scanned_at": chrono::Utc::now().timestamp_millis(),
        "account_sync_restored": true,
    });
    if let Some(metadata) = work.music.as_ref().or(work.metadata.as_ref()) {
        for (field, wire_field) in [
            ("artist", "artist"), ("album", "album"), ("album_artist", "albumArtist"),
            ("genre", "genre"), ("track_number", "trackNumber"), ("disc_number", "discNumber")
        ] {
            if let Some(value) = metadata.get(wire_field).or_else(|| metadata.get(field)).filter(|v| !v.is_null()) {
                track[field] = value.clone();
            }
        }
    }
    if let Some(artwork) = work.poster_url.as_deref().filter(|url| url.starts_with("http://") || url.starts_with("https://")) {
        track["artwork_url"] = json!(artwork);
    }
    if let Some(pick_code) = &binding.pick_code {
        track["pick_code"] = json!(pick_code);
    }
    if let Some(file_hash) = &binding.file_hash {
        track["file_hash"] = json!(file_hash);
    }
    track
}

fn parse_tmdb_id_from_work_key(work_key: &str) -> Option<String> {
    work_key
        .strip_prefix("movie:tmdb:")
        .or_else(|| work_key.strip_prefix("series:tmdb:"))
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "0")
        .map(str::to_owned)
}

fn build_tauri_item_from_work_and_binding(
    work: &CanonicalWork,
    binding: &MediaBinding,
    source: &RestoredSourceBinding,
    file_id: &str,
    item_id: &str,
    is_favorite: bool,
    watch: Option<&SyncedWatchState>,
) -> Value {
    let work_kind = canonical_work_kind(&work.kind);
    let has_ep_coords = has_positive_episode_coords(binding);
    let tmdb_num = work
        .tmdb_id
        .as_deref()
        .and_then(|s| s.trim().parse::<i64>().ok())
        .filter(|id| *id > 0)
        .or_else(|| {
            parse_tmdb_id_from_work_key(&work.work_key)
                .and_then(|s| s.parse::<i64>().ok())
                .filter(|id| *id > 0)
        });
    let is_unmatched = work_kind == "unmatched"
        || (tmdb_num.is_none()
            && !work.work_key.starts_with("movie:")
            && !work.work_key.starts_with("series:")
            && !has_ep_coords);
    let is_tv = !is_unmatched
        && (work_kind == "series" || (work_kind != "movie" && has_ep_coords));
    let media_type = if is_unmatched {
        "unmatched"
    } else if is_tv {
        "tv"
    } else {
        "movie"
    };
    let season_for_item = binding.season_number.filter(|s| {
        *s > 0 || (*s == 0 && binding.episode_number.map(|e| e > 0).unwrap_or(false))
    });
    let episode_for_item = binding.episode_number.filter(|e| *e > 0);
    let (watched, progress) = match watch {
        Some(ws) => {
            let p = if ws.completed {
                1.0
            } else if ws.duration_ms > 0 && ws.position_ms > 0 {
                (ws.position_ms as f64 / ws.duration_ms as f64).clamp(0.0, 1.0)
            } else {
                0.0
            };
            (ws.completed, p)
        }
        None => (false, 0.0),
    };

    if let Some(Value::Object(mut obj)) = work.metadata.clone() {
        let same_binding = obj.get("fileId").and_then(|v| v.as_str()) == Some(file_id);
        obj.insert("id".into(), Value::String(item_id.to_owned()));
        obj.insert("sourceId".into(), Value::String(source.account_id.clone()));
        obj.insert("fileId".into(), Value::String(file_id.to_owned()));
        obj.insert("local".into(), Value::Bool(false));
        obj.insert("type".into(), Value::String(media_type.to_owned()));
        if is_favorite {
            obj.insert("favorite".into(), Value::Bool(true));
        }
        if watch.is_some() {
            obj.insert("watched".into(), Value::Bool(watched));
            obj.insert("progress".into(), json!(progress));
        }
        if let Some(fname) = binding.file_name.as_deref().filter(|s| !s.is_empty()) {
            obj.insert("fileName".into(), Value::String(fname.to_owned()));
        } else if !obj.contains_key("fileName") {
            obj.insert("fileName".into(), Value::String(work.title.clone()));
        }
        if let Some(pc) = binding.pick_code.as_deref().filter(|s| !s.is_empty()) {
            obj.insert("pickCode".into(), Value::String(pc.to_owned()));
        } else if !same_binding {
            obj.remove("pickCode");
        }
        if let Some(fh) = binding.file_hash.as_deref().filter(|s| !s.is_empty()) {
            obj.insert("fileHash".into(), Value::String(fh.to_owned()));
        } else if !same_binding {
            obj.remove("fileHash");
        }
        if let Some(sz) = binding.file_size {
            obj.insert("size".into(), json!(sz));
        } else if !same_binding {
            obj.insert("size".into(), json!(0));
        }
        if let Some(dms) = binding.duration_ms.filter(|d| *d > 0) {
            obj.insert("duration".into(), json!(dms / 1000));
        }
        if is_tv {
            if let Some(s) = season_for_item {
                obj.insert("seasonNumber".into(), json!(s));
            } else if !same_binding {
                obj.remove("seasonNumber");
            }
            if let Some(e) = episode_for_item {
                obj.insert("episodeNumber".into(), json!(e));
            } else if !same_binding {
                obj.remove("episodeNumber");
            }
        } else {
            obj.remove("seriesId");
            obj.remove("seriesName");
            obj.remove("seasonNumber");
            obj.remove("episodeNumber");
        }
        if !obj.contains_key("imdbId") {
            if let Some(imdb) = work
                .imdb_id
                .as_deref()
                .map(str::trim)
                .filter(|s| s.starts_with("tt") && s[2..].chars().all(|c| c.is_ascii_digit()) && !s[2..].is_empty())
            {
                obj.insert("imdbId".into(), Value::String(imdb.to_owned()));
            }
        }
        if !obj.contains_key("communityTvdbId")
            && (!is_tv || episode_for_item.unwrap_or(0) > 0)
        {
            if let Some(tvdb) = work
                .tvdb_id
                .as_deref()
                .map(str::trim)
                .filter(|s| s.parse::<u64>().is_ok_and(|id| id > 0))
            {
                obj.insert("communityTvdbId".into(), Value::String(tvdb.to_owned()));
            }
        }
        return Value::Object(obj);
    }

    let file_name = binding
        .file_name
        .clone()
        .filter(|s| !s.is_empty())
        .or_else(|| binding.title.clone().filter(|s| !s.is_empty()))
        .unwrap_or_else(|| work.title.clone());
    let display_name = if !work.title.is_empty() {
        work.title.clone()
    } else {
        file_name.clone()
    };
    let added_at = chrono::Utc::now().to_rfc3339();
    let mut item = serde_json::Map::new();
    item.insert("id".into(), Value::String(item_id.to_owned()));
    item.insert("sourceId".into(), Value::String(source.account_id.clone()));
    item.insert("fileId".into(), Value::String(file_id.to_owned()));
    item.insert("fileName".into(), Value::String(file_name));
    item.insert("name".into(), Value::String(display_name.clone()));
    item.insert("type".into(), Value::String(media_type.to_owned()));
    item.insert("local".into(), Value::Bool(false));
    item.insert("addedAt".into(), Value::String(added_at));
    item.insert(
        "genres".into(),
        Value::Array(
            work.genres
                .clone()
                .unwrap_or_default()
                .into_iter()
                .map(Value::String)
                .collect(),
        ),
    );
    item.insert("size".into(), json!(binding.file_size.unwrap_or(0)));
    if let Some(year) = work.year {
        item.insert("year".into(), Value::String(year.to_string()));
    }
    if let Some(rd) = work.release_date.as_deref() {
        item.insert("releaseDate".into(), Value::String(rd.to_owned()));
    }
    if let Some(r) = work.rating {
        item.insert("rating".into(), json!(r));
    }
    if let Some(ov) = work.overview.as_deref() {
        item.insert("overview".into(), Value::String(ov.to_owned()));
    }
    if let Some(p) = work.poster_url.as_deref() {
        item.insert("poster".into(), Value::String(p.to_owned()));
    }
    if let Some(b) = work.backdrop_url.as_deref() {
        item.insert("backdrop".into(), Value::String(b.to_owned()));
    }
    if let Some(dms) = binding.duration_ms.filter(|d| *d > 0) {
        item.insert("duration".into(), json!(dms / 1000));
    }
    if let Some(tid) = tmdb_num {
        item.insert("tmdbId".into(), json!(tid));
    }
    if let Some(imdb) = work
        .imdb_id
        .as_deref()
        .map(str::trim)
        .filter(|s| s.starts_with("tt") && s[2..].chars().all(|c| c.is_ascii_digit()) && !s[2..].is_empty())
    {
        item.insert("imdbId".into(), Value::String(imdb.to_owned()));
    }
    if !is_tv || episode_for_item.unwrap_or(0) > 0 {
        if let Some(tvdb) = work
            .tvdb_id
            .as_deref()
            .map(str::trim)
            .filter(|s| s.parse::<u64>().is_ok_and(|id| id > 0))
        {
            item.insert("communityTvdbId".into(), Value::String(tvdb.to_owned()));
        }
    }
    if is_tv {
        if let Some(tid) = tmdb_num {
            item.insert("seriesId".into(), Value::String(format!("series:tmdb:{tid}")));
        }
        item.insert("seriesName".into(), Value::String(display_name));
        if let Some(s) = season_for_item {
            item.insert("seasonNumber".into(), json!(s));
        }
        if let Some(e) = episode_for_item {
            item.insert("episodeNumber".into(), json!(e));
        }
    }
    if is_favorite {
        item.insert("favorite".into(), Value::Bool(true));
    }
    if watch.is_some() {
        item.insert("watched".into(), Value::Bool(watched));
        item.insert("progress".into(), json!(progress));
    }
    item.insert(
        "metadataSource".into(),
        Value::String(if is_unmatched { "filename" } else { "tmdb" }.into()),
    );
    Value::Object(item)
}

pub fn import_scraped_media_to_catalog_with_sources(
    library: &Library,
    aggregate: &ScrapedMediaAggregate,
    source_map: &HashMap<String, RestoredSourceBinding>,
) -> Result<usize, AppError> {
    restore_scraped_media(library, aggregate, source_map).map(|restored| restored.video_count)
}

struct RestoredMedia {
    video_count: usize,
    music_count: usize,
    music_revision: Option<u64>,
}

fn restore_scraped_media(
    library: &Library,
    aggregate: &ScrapedMediaAggregate,
    source_map: &HashMap<String, RestoredSourceBinding>,
) -> Result<RestoredMedia, AppError> {
    restore_scraped_media_with_music_policy(library, aggregate, source_map, true, &Default::default())
}

fn restore_scraped_media_with_music_policy(
    library: &Library,
    aggregate: &ScrapedMediaAggregate,
    source_map: &HashMap<String, RestoredSourceBinding>,
    music_complete: bool,
    stale_source_ids: &std::collections::HashSet<String>,
) -> Result<RestoredMedia, AppError> {
    let current = catalog::load(library)?;
    let mut merged_items: Vec<Value> = current
        .items
        .into_iter()
        .filter(is_local_catalog_item)
        .collect();
    let mut seen_ids: std::collections::HashSet<String> = merged_items
        .iter()
        .filter_map(|v| v.get("id").and_then(|id| id.as_str()).map(str::to_owned))
        .collect();

    let mut work_map: HashMap<String, CanonicalWork> = HashMap::new();
    for w in &aggregate.canonical_works {
        if let Some(existing) = work_map.get_mut(&w.work_key) {
            merge_canonical_work_fields(existing, w.clone());
        } else {
            work_map.insert(w.work_key.clone(), w.clone());
        }
    }

    let mut favorite_keys = std::collections::HashSet::new();
    for col in &aggregate.collections {
        if col.kind.eq_ignore_ascii_case("favorite") || col.kind.eq_ignore_ascii_case("collect") {
            for wk in &col.work_keys {
                favorite_keys.insert(wk.clone());
            }
        }
    }
    let mut watch_map: HashMap<String, &SyncedWatchState> = HashMap::new();
    for ws in &aggregate.watch_states {
        if !ws.work_key.starts_with("resume:") {
            watch_map.insert(ws.work_key.clone(), ws);
        }
    }

    let mut imported_count = 0usize;
    let mut music_tracks = Vec::new();
    let mut music_ids = std::collections::HashSet::new();
    let mut seen_bindings = std::collections::HashSet::new();
    let mut restored_ids_by_work: HashMap<String, Vec<String>> = HashMap::new();
    if !aggregate.media_bindings.is_empty() {
        for binding in &aggregate.media_bindings {
            let Some(restored_source) = source_map.get(&binding.canonical_source_id) else {
                return Err(sync_err("SYNC_SOURCE_BINDING", "快照中的媒体来源无法映射到此设备", false));
            };
            let Some(file_id) = resolve_tauri_file_id(binding, restored_source) else {
                return Err(sync_err("SYNC_FILE_LOCATOR", "快照中有媒体缺少文件定位", false));
            };
            let dedup_key = (
                binding.work_key.clone(),
                restored_source.account_id.clone(),
                file_id.clone(),
                binding.season_number,
                binding.episode_number,
            );
            if !seen_bindings.insert(dedup_key) {
                continue;
            }
            let item_id = serde_json::to_string(&[&restored_source.account_id, &file_id])
                .unwrap_or_else(|_| format!("{}:{file_id}", restored_source.account_id));
            let has_ep_coords = has_positive_episode_coords(binding);
            let fallback_kind = if binding.work_key.starts_with("series:") || has_ep_coords {
                "series"
            } else if binding.work_key.starts_with("movie:") {
                "movie"
            } else {
                "unmatched"
            };
            let fallback_work = CanonicalWork {
                work_key: binding.work_key.clone(),
                kind: fallback_kind.into(),
                tmdb_id: parse_tmdb_id_from_work_key(&binding.work_key),
                title: binding
                    .title
                    .clone()
                    .or_else(|| binding.file_name.clone())
                    .unwrap_or_else(|| binding.work_key.clone()),
                ..Default::default()
            };
            let work = work_map.get(&binding.work_key).unwrap_or(&fallback_work);
            if is_audio_only_media(&work.kind, binding) {
                if music_ids.insert(item_id.clone()) {
                    music_tracks.push(restored_music_track(work, binding, restored_source, &file_id, &item_id));
                }
                continue;
            }
            if !seen_ids.insert(item_id.clone()) {
                continue;
            }
            let is_favorite = favorite_keys.contains(&binding.work_key);
            let episode_key = binding.episode_number.filter(|episode| *episode > 0)
                .map(|episode| format!("episode:{}:{}:{episode}", binding.work_key, binding.season_number.unwrap_or(0)));
            let watch = episode_key.as_deref().and_then(|key| watch_map.get(key))
                .or_else(|| watch_map.get(&binding.work_key)).copied();
            restored_ids_by_work.entry(binding.work_key.clone()).or_default().push(item_id.clone());
            let mut item = build_tauri_item_from_work_and_binding(
                work,
                binding,
                restored_source,
                &file_id,
                &item_id,
                is_favorite,
                watch,
            );
            item["parentFolderId"] = json!(binding.parent_folder_id);
            item["favoriteFolderIds"] = json!(binding.favorite_folder_ids);
            item["syncSubtitles"] = json!(binding.subtitles);
            merged_items.push(item);
            imported_count += 1;
        }
    } else {
        for work in work_map.values() {
            if is_audio_work(&work.kind) {
                continue;
            }
            let mut item = work.metadata.clone().unwrap_or_else(|| {
                json!({
                    "id": work.work_key,
                    "workKey": work.work_key,
                    "type": if canonical_work_kind(&work.kind) == "series" { "tv" } else { "movie" },
                    "tmdbId": work.tmdb_id,
                    "name": work.title,
                    "local": false,
                    "genres": [],
                    "size": 0,
                    "fileName": work.title,
                    "addedAt": chrono::Utc::now().to_rfc3339(),
                })
            });
            if let Some(obj) = item.as_object_mut() {
                if let Some(old_sid) = obj.get("sourceId").and_then(|v| v.as_str()).map(str::to_owned) {
                    if let Some(mapped) = source_map.get(&old_sid) {
                        obj.insert("sourceId".into(), Value::String(mapped.account_id.clone()));
                        if let Some(fid) = obj.get("fileId").and_then(|v| v.as_str()).map(str::to_owned) {
                            if let Ok(nid) = serde_json::to_string(&[&mapped.account_id, &fid]) {
                                obj.insert("id".into(), Value::String(nid));
                            }
                        }
                    }
                }
                if obj.get("id").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
                    obj.insert("id".into(), Value::String(work.work_key.clone()));
                }
            }
            let item_id = item.get("id").and_then(|v| v.as_str()).unwrap_or("").to_owned();
            if item_id.is_empty() || !seen_ids.insert(item_id) {
                continue;
            }
            merged_items.push(item);
            imported_count += 1;
        }
    }

    let valid_ids: std::collections::HashSet<&str> = seen_ids.iter().map(String::as_str).collect();
    let filter_groups = |val: Value| -> Value {
        let Some(obj) = val.as_object() else { return json!({}) };
        let mut out = serde_json::Map::new();
        for (k, arr_val) in obj {
            if let Some(arr) = arr_val.as_array() {
                let kept: Vec<Value> = arr
                    .iter()
                    .filter(|v| v.as_str().map(|id| valid_ids.contains(id)).unwrap_or(false))
                    .cloned()
                    .collect();
                if !kept.is_empty() {
                    out.insert(k.clone(), Value::Array(kept));
                }
            }
        }
        Value::Object(out)
    };

    let restore_groups = |kind: &str, mut existing: Value| {
        for group in aggregate.collections.iter().filter(|group| group.kind.eq_ignore_ascii_case(kind)) {
            if group.name.trim().is_empty() { continue; }
            let mut seen = std::collections::HashSet::new();
            let ids: Vec<&String> = group.work_keys.iter()
                .flat_map(|key| restored_ids_by_work.get(key).into_iter().flatten())
                .filter(|id| seen.insert((*id).clone())).collect();
            if !ids.is_empty() {
                existing[&group.name] = json!(ids);
            }
        }
        existing
    };
    let next_catalog = Catalog {
        schema_version: current.schema_version,
        revision: current.revision,
        items: merged_items,
        playlists: restore_groups("playlist", filter_groups(current.playlists)),
        series: restore_groups("series", filter_groups(current.series)),
    };
    let music_count = music_tracks.len();
    let mut resumes = Vec::new();
    for ws in &aggregate.watch_states {
        let Some(rest) = ws.work_key.strip_prefix("resume:") else { continue; };
        let decoded = if let Some(encoded) = rest.strip_prefix("v2:") {
            URL_SAFE_NO_PAD.decode(encoded).ok()
                .and_then(|bytes| serde_json::from_slice::<(String, String, String)>(&bytes).ok())
        } else {
            rest.split_once(':').map(|(source, file)| (source.to_owned(), file.to_owned(), file.to_owned()))
        };
        let Some((source, file_id, title)) = decoded else { continue; };
        let Some(restored) = source_map.get(&source) else { continue; };
        let entry = DirectVideoResume {
            source_id: restored.account_id.clone(), file_id, title,
            position: ws.position_ms as f64 / 1000.0, duration: ws.duration_ms as f64 / 1000.0,
            updated_at: ws.updated_at,
        };
        resumes.push((entry, ws.completed));
    }
    let music_revision = catalog::save_restored(library, current.revision, next_catalog, catalog::MediaRestore {
        music: music_tracks,
        music_complete,
        stale_source_ids,
        resumes,
    })?;
    Ok(RestoredMedia { video_count: imported_count, music_count, music_revision })
}

pub fn import_scraped_media_to_catalog(
    library: &Library,
    aggregate: &ScrapedMediaAggregate,
) -> Result<usize, AppError> {
    import_scraped_media_to_catalog_with_sources(library, aggregate, &HashMap::new())
}

#[allow(clippy::too_many_arguments)]
async fn upload_full_overwrite_with_wrapped_at(
    gateway: &Arc<Gateway>,
    accounts: &Accounts,
    library: &Library,
    video_notes: Option<&crate::video_notes::Store>,
    site: &str,
    bearer_token: &str,
    user_id: &str,
    expected_revision: u64,
    recovery_key: Option<&[u8; 32]>,
    dek_record: &UnwrappedDek,
    existing_wrapped_recovery: Option<Value>,
    passphrase_envelope: Option<Value>,
    favorite_folders: &[RestoredFavoriteFolder],
) -> Result<(Value, usize, usize), AppError> {
    let wrapped_rec = match existing_wrapped_recovery {
        Some(existing) if valid_recovery_envelope(&existing) => existing,
        Some(_) => return Err(sync_err("SYNC_MANIFEST", "现有云端恢复密钥信息无效，已停止覆盖", false)),
        None => serde_json::to_value(wrap_dek_with_recovery_key(
            recovery_key.ok_or_else(|| sync_err("SYNC_RECOVERY_BACKUP_REQUIRED", "请先生成并保存恢复密钥，再确认上传", false))?,
            &dek_record.dek, user_id, dek_record.key_version,
        )?).map_err(|_| sync_err("SYNC_SERIALIZE", "无法编码恢复密钥信封", false))?,
    };
    let (mut snapshot, source_map) = export_sources_snapshot_with_map(accounts)?;
    snapshot.favorite_folders = build_exported_favorite_folders(favorite_folders, &source_map);
    snapshot.music_complete = Some(true);
    let source_count =
        snapshot.cloud_drives.len() + snapshot.media_servers.len() + snapshot.network_shares.len();
    let sources_plain = serde_json::to_vec(&snapshot)
        .map_err(|_| sync_err("SYNC_SERIALIZE", "无法序列化来源快照", false))?;

    let catalog_data = catalog::load(library)?;
    let resume_data = library.direct_video_history()?;
    let music_document = crate::media_store::load(library)?;
    let music = music_document.data["music"].as_array().map(Vec::as_slice).unwrap_or_default();
    let exported_notes = match video_notes {
        Some(store) => Some(store.export_for_account_sync(
            crate::video_notes::ACCOUNT_SYNC_MAX_TOTAL_THUMB_BYTES,
            crate::video_notes::ACCOUNT_SYNC_MAX_SINGLE_THUMB_BYTES,
        )?),
        None => None,
    };
    let scraped_chunks = export_scraped_media_chunks_with_sources_and_notes(
        &catalog_data,
        &resume_data,
        &source_map,
        music,
        exported_notes,
    )?;
    let media_work_count: usize = scraped_chunks.iter().map(|c| c.canonical_works.len()).sum();

    let snapshot_id = uuid::Uuid::new_v4().to_string();
    let mut encrypted_chunks: Vec<(String, usize, Vec<u8>, String)> = Vec::new();
    let sources_wire = encrypt_chunk_bps1(
        &dek_record.dek,
        user_id,
        &snapshot_id,
        "sources.enc",
        0,
        SYNC_SCHEMA_VERSION,
        &sources_plain,
    )?;
    let sources_sha = sha256_hex(&sources_wire);
    encrypted_chunks.push(("sources.enc".into(), 0, sources_wire, sources_sha));

    for (idx, chunk) in scraped_chunks.iter().enumerate() {
        let chunk_name = format!("scraped_{idx:03}.enc");
        let chunk_index = idx + 1;
        let plain = serde_json::to_vec(chunk)
            .map_err(|_| sync_err("SYNC_SERIALIZE", "无法序列化媒体分片", false))?;
        let wire = encrypt_chunk_bps1(
            &dek_record.dek,
            user_id,
            &snapshot_id,
            &chunk_name,
            chunk_index as u32,
            SYNC_SCHEMA_VERSION,
            &plain,
        )?;
        let wire_sha = sha256_hex(&wire);
        encrypted_chunks.push((chunk_name, chunk_index, wire, wire_sha));
    }

    let total_cipher_bytes: usize = encrypted_chunks.iter().map(|(_, _, w, _)| w.len()).sum();
    if total_cipher_bytes > MAX_SNAPSHOT_BYTES {
        return Err(sync_err("SYNC_QUOTA", "账号云端同步快照总大小超过 20 MiB 上限", false));
    }

    let prep_chunks: Vec<Value> = encrypted_chunks
        .iter()
        .map(|(name, index, wire, sha)| {
            json!({
                "chunkName": name,
                "chunkIndex": index,
                "sha256": sha,
                "cipherBytes": wire.len()
            })
        })
        .collect();

    let prepare_req = json!({
        "snapshotId": snapshot_id,
        "expectedRevision": expected_revision,
        "schemaVersion": SYNC_SCHEMA_VERSION,
        "keyVersion": dek_record.key_version,
        "devicePlatform": std::env::consts::OS,
        "sourceCount": source_count,
        "mediaWorkCount": media_work_count,
        "chunks": prep_chunks
    });
    let (prep_status, prep_data) = site_api(
        gateway,
        site,
        "/api/app/sync/snapshots/prepare",
        "POST",
        Some(prepare_req),
        bearer_token,
    )
    .await?;
    if prep_status == 409 {
        return Err(sync_err("REVISION_CONFLICT", "云端存在更新的同步快照，请重试", true));
    }
    if prep_status != 200 {
        return Err(sync_err("SYNC_PREPARE", "准备账号云端同步失败", true));
    }

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| sync_err("SYNC_UPLOAD", "无法建立上传客户端", true))?;
    let uploads = prep_data["uploads"]
        .as_array()
        .ok_or_else(|| sync_err("SYNC_PREPARE", "同步服务未返回上传列表", true))?;
    for (idx, (_, _, wire, _)) in encrypted_chunks.iter().enumerate() {
        let upload_url = uploads
            .get(idx)
            .and_then(|u| u["uploadUrl"].as_str())
            .ok_or_else(|| sync_err("SYNC_PREPARE", "缺少分片上传地址", true))?;
        let put_resp = client
            .put(upload_url)
            .body(wire.clone())
            .send()
            .await
            .map_err(|_| sync_err("SYNC_UPLOAD", "分片上传失败", true))?;
        if !put_resp.status().is_success() {
            return Err(sync_err("SYNC_UPLOAD", "分片上传被存储服务拒绝", true));
        }
    }

    let mut manifest = json!({
        "schemaVersion": SYNC_SCHEMA_VERSION,
        "keyVersion": dek_record.key_version,
        "wrappedDekByRecoveryKey": wrapped_rec,
        "chunks": prep_chunks
    });
    if let Some(pass_env) = passphrase_envelope.filter(|v| v.is_object()) {
        manifest["wrappedDekByPassphrase"] = pass_env;
    }

    let (commit_status, commit_data) = site_api(
        gateway,
        site,
        "/api/app/sync/snapshots/commit",
        "POST",
        Some(json!({
            "snapshotId": snapshot_id,
            "manifest": manifest
        })),
        bearer_token,
    )
    .await?;
    if commit_status != 200 {
        return Err(sync_err("SYNC_COMMIT", "提交账号云端快照失败", true));
    }
    if commit_data["snapshotId"].as_str() != Some(snapshot_id.as_str())
        || commit_data["revision"].as_u64() != expected_revision.checked_add(1)
        || commit_data["keyVersion"].as_u64() != Some(u64::from(dek_record.key_version))
    {
        return Err(sync_err("SYNC_COMMIT", "无法验证云端快照提交结果，请刷新同步状态", true));
    }
    Ok((commit_data, source_count, media_work_count))
}

pub async fn fetch_latest_snapshot_at(
    gateway: &Arc<Gateway>,
    site: &str,
    bearer_token: &str,
    rollback: bool,
) -> Result<Value, AppError> {
    let path = if rollback {
        "/api/app/sync/snapshots/latest?version=rollback"
    } else {
        "/api/app/sync/snapshots/latest"
    };
    let (status, data) = site_api(gateway, site, path, "GET", None, bearer_token).await?;
    if status != 200 {
        return Err(sync_err("SYNC_LATEST", "获取账号云端快照失败", true));
    }
    Ok(data)
}

pub async fn rollback_cloud_snapshot_at(
    gateway: &Arc<Gateway>,
    site: &str,
    bearer_token: &str,
    expected_revision: u64,
) -> Result<Value, AppError> {
    let (status, data) = site_api(
        gateway,
        site,
        "/api/app/sync/snapshots/rollback",
        "POST",
        Some(json!({ "expectedRevision": expected_revision })),
        bearer_token,
    )
    .await?;
    if status == 404 {
        return Err(sync_err("NO_ROLLBACK_SNAPSHOT", "没有可回滚的上一版本快照", false));
    }
    if status == 409 {
        return Err(sync_err("REVISION_CONFLICT", "云端同步版本已变化，请刷新后重试", true));
    }
    if status != 200 {
        return Err(sync_err("SYNC_ROLLBACK", "回滚账号云端快照失败", true));
    }
    Ok(data)
}

pub async fn download_and_decrypt_chunks(
    latest_data: &Value,
    user_id: &str,
    dek: &[u8; 32],
) -> Result<(CanonicalSourcesSnapshot, Vec<ScrapedMediaChunk>), AppError> {
    let snapshot_id = latest_data["snapshotId"]
        .as_str()
        .ok_or_else(|| sync_err("SYNC_LATEST", "快照缺少标识", false))?;
    let schema_version = latest_data["schemaVersion"].as_u64().unwrap_or(1) as u32;
    let chunks = latest_data["chunks"]
        .as_array()
        .ok_or_else(|| sync_err("SYNC_LATEST", "快照缺少分片清单", false))?;
    let expected = latest_data["manifest"]["chunks"].as_array()
        .ok_or_else(|| sync_err("SYNC_MANIFEST", "快照缺少分片清单", false))?;
    if latest_data["userId"].as_str() != Some(user_id)
        || chunks.first().and_then(|item| item["chunkName"].as_str()) != Some("sources.enc")
        || chunks.len() > MAX_SCRAPED_CHUNKS + 1
        || chunks.len() != expected.len()
        || chunks.iter().enumerate().any(|(index, received)| {
            let expected_name = if index == 0 { "sources.enc".to_owned() } else { format!("scraped_{:03}.enc", index - 1) };
            received["chunkIndex"].as_u64() != Some(index as u64)
                || received["chunkName"].as_str() != Some(expected_name.as_str())
                || !expected.iter().any(|item| ["chunkName", "chunkIndex", "sha256", "cipherBytes"]
                    .iter().all(|field| item[*field] == received[*field]))
        })
    {
        return Err(sync_err("SYNC_MANIFEST", "快照分片缺失或与清单不一致", false));
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| sync_err("SYNC_DOWNLOAD", "无法建立下载客户端", true))?;

    let mut sources: Option<CanonicalSourcesSnapshot> = None;
    let mut scraped = Vec::new();
    for item in chunks {
        let name = item["chunkName"].as_str().unwrap_or("");
        let index = item["chunkIndex"].as_u64().unwrap_or(0) as u32;
        let expected_sha = item["sha256"].as_str().unwrap_or("");
        let url = item["downloadUrl"]
            .as_str()
            .ok_or_else(|| sync_err("SYNC_DOWNLOAD", "分片缺少下载地址", true))?;
        let resp = client
            .get(url)
            .send()
            .await
            .map_err(|_| sync_err("SYNC_DOWNLOAD", "分片下载失败", true))?;
        if !resp.status().is_success() {
            return Err(sync_err("SYNC_DOWNLOAD", "分片下载被拒绝", true));
        }
        let wire = resp
            .bytes()
            .await
            .map_err(|_| sync_err("SYNC_DOWNLOAD", "读取分片响应失败", true))?;
        if item["cipherBytes"].as_u64() != Some(wire.len() as u64)
            || !sha256_hex(&wire).eq_ignore_ascii_case(expected_sha) {
            return Err(sync_err("SYNC_INTEGRITY", "分片 SHA-256 校验失败", false));
        }
        let plain = decrypt_chunk_bps1(
            dek,
            user_id,
            snapshot_id,
            name,
            index,
            schema_version,
            &wire,
        )?;
        if name == "sources.enc" {
            let parsed: CanonicalSourcesSnapshot = serde_json::from_slice(&plain)
                .map_err(|_| sync_err("SYNC_DESERIALIZE", "解析来源分片失败", false))?;
            sources = Some(parsed);
        } else if name.starts_with("scraped_") {
            let parsed: ScrapedMediaChunk = serde_json::from_slice(&plain)
                .map_err(|_| sync_err("SYNC_DESERIALIZE", "解析已刮削媒体分片失败", false))?;
            scraped.push(parsed);
        }
    }
    let resolved_sources =
        sources.ok_or_else(|| sync_err("SYNC_DESERIALIZE", "云端快照缺少 sources.enc", false))?;
    Ok((resolved_sources, scraped))
}

use std::sync::Arc;

async fn site_api(
    gateway: &Arc<Gateway>,
    site: &str,
    path: &str,
    method: &str,
    body: Option<Value>,
    bearer_token: &str,
) -> Result<(u16, Value), AppError> {
    let headers = Headers::from([
        ("content-type".into(), "application/json".into()),
        ("Authorization".into(), format!("Bearer {bearer_token}")),
    ]);
    let response = gateway
        .request(HttpRequest {
            request_id: uuid::Uuid::new_v4().to_string(),
            provider_id: "boxplayer".into(),
            account_id: String::new(),
            method: method.into(),
            url: format!("{site}{path}"),
            headers,
            body: body.map(|v| v.to_string().into_bytes()),
            timeout_ms: Some(15000),
            proxy: None,
        })
        .await?;
    if url::Url::parse(&response.final_url).ok().map(|u| u.origin())
        != url::Url::parse(site).ok().map(|u| u.origin())
    {
        return Err(sync_err("SYNC_HTTP", "同步服务重定向无效", false));
    }
    let parsed = serde_json::from_slice(&response.body)
        .map_err(|_| sync_err("SYNC_HTTP", "同步服务响应无效", true))?;
    Ok((response.status, parsed))
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountSyncStatus {
    pub signed_in: bool,
    pub email: String,
    pub user_id: Option<String>,
    pub has_local_dek: bool,
    pub local_source_count: usize,
    pub local_media_count: usize,
    pub cloud_exists: bool,
    pub revision: u64,
    pub has_rollback: bool,
    pub cloud_source_count: usize,
    pub cloud_media_count: usize,
    pub device_platform: Option<String>,
    pub committed_at: Option<String>,
    pub used_bytes: u64,
    pub max_snapshot_bytes: u64,
    pub has_passphrase: bool,
    pub has_recovery_envelope: bool,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountSyncUnlockResult {
    pub key_version: u32,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountSyncUploadResult {
    pub snapshot_id: String,
    pub revision: u64,
    pub source_count: usize,
    pub media_work_count: usize,
    pub recovery_key_created: Option<String>,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountSyncRestoreResult {
    pub snapshot_id: String,
    pub revision: u64,
    pub source_count: usize,
    pub media_work_count: usize,
    pub music_track_count: usize,
    #[serde(skip)]
    pub music_revision: Option<u64>,
    #[serde(default)]
    pub favorite_folders: Vec<RestoredFavoriteFolder>,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountSyncRollbackResult {
    pub snapshot_id: String,
    pub revision: u64,
    pub has_rollback: bool,
}

fn count_local_syncable_state(accounts: &Accounts, library: &Library) -> Result<(usize, usize), AppError> {
    // Querying status must remain available when an old source credential
    // cannot be read. Only export needs to unlock provider credentials.
    let source_count = accounts.list()?.iter()
        .filter(|account| account.provider_id != "boxplayer" && account.provider_id != "local")
        .count();
    let catalog_data = catalog::load(library)?;
    let media_count = catalog_data
        .items
        .iter()
        .filter(|item| !is_local_catalog_item(item))
        .count();
    Ok((source_count, media_count))
}

fn resolve_sync_user_id(latest: &Value) -> Option<String> {
    latest["userId"]
        .as_str()
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

fn snapshot_key_version(latest: &Value) -> u32 {
    latest["keyVersion"].as_u64()
        .or_else(|| latest["manifest"]["keyVersion"].as_u64())
        .unwrap_or(1) as u32
}

async fn session_and_latest(
    gateway: &Arc<Gateway>,
    accounts: &Accounts,
    site: &str,
) -> Result<(Account, String, Value), AppError> {
    let (mut account, mut token, _) =
        crate::boxplayer_account::current_session_at(accounts, site)?
            .ok_or_else(|| sync_err("ACCOUNT_REQUIRED", "请先登录 BoxPlayer 账号", false))?;
    let (mut status, mut latest) =
        site_api(gateway, site, "/api/app/sync/snapshots/latest", "GET", None, &token).await?;
    if status == 401 {
        let refreshed =
            crate::boxplayer_account::refresh_session_at(gateway, accounts, &account.id, site)
                .await?;
        account = refreshed.0;
        token = refreshed.1;
        (status, latest) =
            site_api(gateway, site, "/api/app/sync/snapshots/latest", "GET", None, &token).await?;
    }
    if status != 200 {
        return Err(sync_err(
            if status == 401 { "ACCOUNT_EXPIRED" } else { "SYNC_LATEST" },
            if status == 401 {
                "登录已失效，请重新登录"
            } else {
                "获取账号云端快照失败"
            },
            status != 401,
        ));
    }
    Ok((account, token, latest))
}

pub async fn status(
    gateway: &Arc<Gateway>,
    accounts: &Accounts,
    library: &Library,
    site: &str,
) -> Result<AccountSyncStatus, AppError> {
    let (local_source_count, local_media_count) = count_local_syncable_state(accounts, library)?;
    let Some(_) = crate::boxplayer_account::current_session_at(accounts, site)? else {
        return Ok(AccountSyncStatus {
            signed_in: false,
            email: String::new(),
            user_id: None,
            has_local_dek: false,
            local_source_count,
            local_media_count,
            cloud_exists: false,
            revision: 0,
            has_rollback: false,
            cloud_source_count: 0,
            cloud_media_count: 0,
            device_platform: None,
            committed_at: None,
            used_bytes: 0,
            max_snapshot_bytes: MAX_SNAPSHOT_BYTES as u64,
            has_passphrase: false,
            has_recovery_envelope: false,
        });
    };
    let (account, _token, latest) = session_and_latest(gateway, accounts, site).await?;
    let cloud_exists = latest["exists"].as_bool().unwrap_or(false);
    let user_id = resolve_sync_user_id(&latest);
    let has_local_dek = match user_id.as_deref() {
        Some(id) => load_local_dek(accounts, id)?.is_some_and(|key|
            !cloud_exists || key.key_version == snapshot_key_version(&latest)),
        None => false,
    };
    Ok(AccountSyncStatus {
        signed_in: true,
        email: account.name,
        user_id,
        has_local_dek,
        local_source_count,
        local_media_count,
        cloud_exists,
        revision: latest["revision"].as_u64().unwrap_or(0),
        has_rollback: latest["hasRollback"].as_bool().unwrap_or(false),
        cloud_source_count: latest["sourceCount"].as_u64().unwrap_or(0) as usize,
        cloud_media_count: latest["mediaWorkCount"].as_u64().unwrap_or(0) as usize,
        device_platform: latest["devicePlatform"].as_str().map(str::to_owned),
        committed_at: latest["committedAt"].as_str().map(str::to_owned),
        used_bytes: latest["quota"]["usedBytes"]
            .as_u64()
            .or_else(|| latest["totalBytes"].as_u64())
            .unwrap_or(0),
        max_snapshot_bytes: latest["quota"]["maxSnapshotBytes"]
            .as_u64()
            .unwrap_or(MAX_SNAPSHOT_BYTES as u64),
        has_passphrase: latest["manifest"]["wrappedDekByPassphrase"].is_object(),
        has_recovery_envelope: latest["manifest"]["wrappedDekByRecoveryKey"].is_object(),
    })
}

pub async fn unlock(
    gateway: &Arc<Gateway>,
    accounts: &Accounts,
    site: &str,
    secret: &str,
    is_passphrase: bool,
) -> Result<AccountSyncUnlockResult, AppError> {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return Err(sync_err("SYNC_INPUT", "请输入恢复密钥或同步密码", false));
    }
    let (_account, _token, latest) = session_and_latest(gateway, accounts, site).await?;
    if !latest["exists"].as_bool().unwrap_or(false) {
        return Err(sync_err("SYNC_EMPTY", "云端尚未保存可解锁的同步快照", false));
    }
    let user_id = resolve_sync_user_id(&latest)
        .ok_or_else(|| sync_err("SYNC_USER_ID", "无法获取账号同步标识，请重新登录", true))?;
    let key_version = latest["keyVersion"]
        .as_u64()
        .or_else(|| latest["manifest"]["keyVersion"].as_u64())
        .unwrap_or(1) as u32;

    let dek = if is_passphrase {
        let env_val = latest["manifest"]["wrappedDekByPassphrase"].clone();
        let envelope: WrappedPassphraseEnvelope = serde_json::from_value(env_val)
            .map_err(|_| sync_err("SYNC_NO_PASSPHRASE", "云端快照未设置同步密码，请使用恢复密钥或旧设备扫码解锁", false))?;
        unwrap_dek_with_passphrase(trimmed, &user_id, key_version, &envelope)?
    } else {
        let env_val = latest["manifest"]["wrappedDekByRecoveryKey"].clone();
        let envelope: WrappedDekEnvelope = serde_json::from_value(env_val)
            .map_err(|_| sync_err("SYNC_MANIFEST", "云端快照缺少恢复密钥信息", false))?;
        let recovery_key = parse_recovery_key(trimmed)?;
        unwrap_dek_with_recovery_key(&recovery_key, &user_id, key_version, &envelope)?
    };
    save_local_dek(accounts, &user_id, &dek, key_version)?;
    Ok(AccountSyncUnlockResult { key_version })
}

// First-snapshot recovery preparation is local-only, scoped to the current account and
// revision. A second native call must acknowledge the exact prepared token.
struct PendingRecovery {
    id: String,
    user_id: String,
    revision: u64,
    key_version: u32,
    session_fingerprint: String,
    local_dek_fingerprint: Option<String>,
    expires_at: std::time::Instant,
    seed: [u8; 32],
}
static ACCOUNT_SYNC_UPLOAD_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static PENDING_RECOVERY: std::sync::Mutex<Option<PendingRecovery>> = std::sync::Mutex::new(None);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSyncPreparedRecovery {
    pub id: String,
    pub user_id: String,
    pub recovery_key: String,
}

fn consume_prepared_recovery(
    pending: &mut Option<PendingRecovery>,
    acknowledged_id: Option<&str>,
    user_id: &str,
    revision: u64,
    key_version: u32,
    session_fingerprint: &str,
    local_dek_fingerprint: Option<&str>,
    cloud_exists: bool,
    recovery_envelope: &Value,
) -> Result<Option<[u8; 32]>, AppError> {
    if cloud_exists {
        if acknowledged_id.is_some() {
            return Err(sync_err("SYNC_RECOVERY_CHANGED", "云端同步已存在，请刷新同步状态；不要重复创建恢复密钥", false));
        }
        if !valid_recovery_envelope(recovery_envelope) {
            return Err(sync_err("SYNC_MANIFEST", "现有云端恢复密钥信息无效，已停止覆盖", false));
        }
        return Ok(None);
    }
    if !pending.as_ref().is_some_and(|key| {
        Some(key.id.as_str()) == acknowledged_id && key.user_id == user_id
            && key.revision == revision && key.key_version == key_version
            && key.session_fingerprint == session_fingerprint
            && key.local_dek_fingerprint.as_deref() == local_dek_fingerprint
            && key.expires_at > std::time::Instant::now()
    }) {
        return Err(sync_err("SYNC_RECOVERY_BACKUP_REQUIRED", "请先生成并保存恢复密钥，再确认上传", false));
    }
    Ok(pending.take().map(|key| key.seed))
}

fn valid_recovery_envelope(value: &Value) -> bool {
    serde_json::from_value::<WrappedDekEnvelope>(value.clone()).ok().is_some_and(|env| {
        env.v == 1 && decode_fixed_12(&env.nonce).is_ok()
            && URL_SAFE_NO_PAD.decode(env.ciphertext.trim()).is_ok_and(|ct| ct.len() == 48)
    })
}

fn cancel_pending_recovery(pending: &mut Option<PendingRecovery>, id: &str) {
    if pending.as_ref().is_some_and(|value| value.id == id) {
        *pending = None;
    }
}

pub fn cancel_recovery(id: &str) -> Result<(), AppError> {
    cancel_pending_recovery(
        &mut *PENDING_RECOVERY.lock().map_err(|_| sync_err("SYNC_VAULT", "无法取消恢复密钥", true))?, id);
    Ok(())
}

pub async fn prepare_recovery(
    gateway: &Arc<Gateway>,
    accounts: &Accounts,
    site: &str,
) -> Result<AccountSyncPreparedRecovery, AppError> {
    let _upload_guard = ACCOUNT_SYNC_UPLOAD_LOCK.lock().await;
    let (_account, token, latest) = session_and_latest(gateway, accounts, site).await?;
    if latest["exists"].as_bool() != Some(false) {
        return Err(sync_err("SYNC_RECOVERY_CHANGED", "云端同步状态已变化，请刷新", false));
    }
    let user_id = resolve_sync_user_id(&latest)
        .ok_or_else(|| sync_err("SYNC_USER_ID", "无法获取账号同步标识，请重新登录", true))?;
    let revision = latest["revision"].as_u64()
        .ok_or_else(|| sync_err("SYNC_LATEST", "获取账号云端快照版本失败", true))?;
    let local_dek = load_local_dek(accounts, &user_id)?;
    let key_version = local_dek.as_ref().map(|r| r.key_version).unwrap_or(1);
    let local_dek_fingerprint = local_dek.as_ref().map(|r| sha256_hex(&r.dek));
    let seed = generate_dek()?;
    let prepared = AccountSyncPreparedRecovery {
        id: uuid::Uuid::new_v4().to_string(),
        user_id: user_id.clone(),
        recovery_key: format_recovery_key(&seed),
    };
    *PENDING_RECOVERY.lock().map_err(|_| sync_err("SYNC_VAULT", "无法准备恢复密钥", true))? =
        Some(PendingRecovery {
            id: prepared.id.clone(), user_id, revision, key_version,
            session_fingerprint: sha256_hex(token.as_bytes()), local_dek_fingerprint,
            expires_at: std::time::Instant::now() + std::time::Duration::from_secs(15 * 60),
            seed,
        });
    Ok(prepared)
}

fn first_commit_matches(
    current: &Value,
    committed: &Value,
    same_session: bool,
    user_id: &str,
    key_version: u32,
    seed: Option<&[u8;32]>,
    dek: &[u8;32],
) -> bool {
    same_session
        && resolve_sync_user_id(current).as_deref() == Some(user_id)
        && current["exists"].as_bool() == Some(true)
        && current["snapshotId"].as_str().is_some_and(|id| !id.is_empty())
        && current["snapshotId"] == committed["snapshotId"]
        && current["revision"].as_u64().is_some()
        && current["revision"] == committed["revision"]
        && snapshot_key_version(current) == key_version
        && seed.is_some_and(|seed| {
            serde_json::from_value::<WrappedDekEnvelope>(current["manifest"]["wrappedDekByRecoveryKey"].clone())
                .ok().and_then(|env| unwrap_dek_with_recovery_key(seed, user_id, key_version, &env).ok())
                .is_some_and(|unwrapped| &unwrapped == dek)
        })
}

pub async fn overwrite_cloud(
    gateway: &Arc<Gateway>,
    accounts: &Accounts,
    library: &Library,
    video_notes: Option<&crate::video_notes::Store>,
    site: &str,
    optional_passphrase: Option<&str>,
    favorite_folders: Option<&[RestoredFavoriteFolder]>,
    acknowledged_recovery_id: Option<&str>,
) -> Result<AccountSyncUploadResult, AppError> {
    let _upload_guard = ACCOUNT_SYNC_UPLOAD_LOCK.lock().await;
    let (_account, token, latest) = session_and_latest(gateway, accounts, site).await?;
    let user_id = resolve_sync_user_id(&latest)
        .ok_or_else(|| sync_err("SYNC_USER_ID", "无法获取账号同步标识，请重新登录", true))?;
    let cloud_exists = latest["exists"].as_bool()
        .ok_or_else(|| sync_err("SYNC_LATEST", "获取账号云端快照状态失败", true))?;
    let expected_revision = latest["revision"].as_u64()
        .ok_or_else(|| sync_err("SYNC_LATEST", "获取账号云端快照版本失败", true))?;
    let cloud_key_version = snapshot_key_version(&latest);

    let existing_dek = load_local_dek(accounts, &user_id)?;
    if cloud_exists && !existing_dek.as_ref().is_some_and(|key| key.key_version == cloud_key_version) {
        return Err(sync_err(
            "SYNC_KEY_REQUIRED",
            "检测到云端已有加密同步数据，请先使用恢复密钥或同步密码解锁此设备",
            false,
        ));
    }

    // Call the backup gate before creating any new local DEK or uploading anything.
    let key_version = existing_dek.as_ref().map(|r| r.key_version).unwrap_or(1);
    let local_dek_fingerprint = existing_dek.as_ref().map(|r| sha256_hex(&r.dek));
    let prepared_seed = consume_prepared_recovery(
        &mut *PENDING_RECOVERY.lock().map_err(|_| sync_err("SYNC_VAULT", "无法确认恢复密钥", true))?,
        acknowledged_recovery_id,
        &user_id,
        expected_revision,
        key_version,
        &sha256_hex(token.as_bytes()),
        local_dek_fingerprint.as_deref(),
        cloud_exists,
        &latest["manifest"]["wrappedDekByRecoveryKey"],
    )?;
    let new_local_dek = existing_dek.is_none();
    let dek_record = match existing_dek {
        Some(record) => record,
        None => {
            let fresh = generate_dek()?;
            UnwrappedDek {
                dek: fresh,
                key_version: 1,
            }
        }
    };

    let existing_recovery_env = if cloud_exists
        && cloud_key_version == dek_record.key_version
        && latest["manifest"]["wrappedDekByRecoveryKey"].is_object()
    {
        Some(latest["manifest"]["wrappedDekByRecoveryKey"].clone())
    } else {
        None
    };

    // The user has already seen and explicitly saved the exact seed before this call.
    // Existing snapshots retain the original envelope, including on retries after lost ACK.
    let recovery_key_created = None;

    let passphrase_value = if let Some(raw_pass) = optional_passphrase.map(str::trim).filter(|s| !s.is_empty()) {
        let env = wrap_dek_with_passphrase(
            raw_pass,
            &dek_record.dek,
            &user_id,
            dek_record.key_version,
            DEFAULT_PASSPHRASE_ITERATIONS,
        )?;
        Some(
            serde_json::to_value(env)
                .map_err(|_| sync_err("SYNC_SERIALIZE", "无法编码同步密码信封", false))?,
        )
    } else if cloud_exists
        && cloud_key_version == dek_record.key_version
        && latest["manifest"]["wrappedDekByPassphrase"].is_object()
    {
        Some(latest["manifest"]["wrappedDekByPassphrase"].clone())
    } else {
        None
    };

    let (committed, source_count, media_work_count) = upload_full_overwrite_with_wrapped_at(
        gateway,
        accounts,
        library,
        video_notes,
        site,
        &token,
        &user_id,
        expected_revision,
        prepared_seed.as_ref(),
        &dek_record,
        existing_recovery_env,
        passphrase_value,
        favorite_folders.unwrap_or(&[]),
    )
    .await?;

    // A failed first commit, including a competing device's revision conflict or
    // lost reply, must not persist this device's uncommitted DEK as the winner's v1.
    if new_local_dek {
        let (_current_account, current_token, current) = session_and_latest(gateway, accounts, site).await?;
        let verified = first_commit_matches(
            &current, &committed, current_token == token, &user_id, dek_record.key_version,
            prepared_seed.as_ref(), &dek_record.dek,
        );
        if !verified {
            return Err(sync_err("SYNC_COMMIT", "云端提交后状态已变化，请刷新并使用已保存的恢复密钥解锁", true));
        }
        match load_local_dek(accounts, &user_id)? {
            Some(current) if current.key_version == dek_record.key_version && current.dek == dek_record.dek => (),
            Some(_) => return Err(sync_err("SYNC_COMMIT", "本地同步密钥已变化，请刷新状态并确认已保存的恢复密钥", false)),
            None => save_local_dek(accounts, &user_id, &dek_record.dek, dek_record.key_version)?,
        }
    }
    Ok(AccountSyncUploadResult {
        snapshot_id: committed["snapshotId"].as_str().unwrap_or("").to_owned(),
        revision: committed["revision"].as_u64().unwrap_or(expected_revision + 1),
        source_count,
        media_work_count,
        recovery_key_created,
    })
}

pub async fn overwrite_device(
    gateway: &Arc<Gateway>,
    accounts: &Accounts,
    library: &Library,
    video_notes: Option<&crate::video_notes::Store>,
    site: &str,
) -> Result<AccountSyncRestoreResult, AppError> {
    let (account, token, latest) = session_and_latest(gateway, accounts, site).await?;
    if !latest["exists"].as_bool().unwrap_or(false) {
        return Err(sync_err("SYNC_EMPTY", "账号云端还没有同步快照", false));
    }
    let user_id = resolve_sync_user_id(&latest)
        .ok_or_else(|| sync_err("SYNC_USER_ID", "无法获取账号同步标识，请重新登录", true))?;
    let Some(dek_record) = load_local_dek(accounts, &user_id)?.filter(|key| key.key_version == snapshot_key_version(&latest)) else {
        return Err(sync_err(
            "SYNC_KEY_REQUIRED",
            "请先输入恢复密钥或同步密码解锁此设备",
            false,
        ));
    };
    let (sources, scraped_chunks) =
        download_and_decrypt_chunks(&latest, &user_id, &dek_record.dek).await?;
    let current = crate::boxplayer_account::current_session_at(accounts, site)?;
    if !current.is_some_and(|(active, access_token, _)| active.id == account.id && access_token == token) {
        return Err(sync_err("SYNC_SESSION_CHANGED", "BoxPlayer 登录会话已变化，请重试恢复", true));
    }
    let aggregate = merge_scraped_media_chunks(&scraped_chunks)?;
    let (source_count, source_map, restored) = apply_sources_snapshot(accounts, &sources, |map, stale| {
        restore_scraped_media_with_music_policy(library, &aggregate, map, sources.music_complete == Some(true), stale)
    })?;
    if aggregate.has_video_notes {
        if let Some(store) = video_notes {
            let _ = store.import_from_account_sync(&aggregate.video_notes)?;
        }
    }
    let favorite_folders = resolve_restored_favorite_folders(&sources.favorite_folders, &source_map);
    Ok(AccountSyncRestoreResult {
        snapshot_id: latest["snapshotId"].as_str().unwrap_or("").to_owned(),
        revision: latest["revision"].as_u64().unwrap_or(0),
        source_count,
        media_work_count: restored.video_count,
        music_track_count: restored.music_count,
        music_revision: restored.music_revision,
        favorite_folders,
    })
}

pub async fn rollback_cloud(
    gateway: &Arc<Gateway>,
    accounts: &Accounts,
    site: &str,
) -> Result<AccountSyncRollbackResult, AppError> {
    let (_account, token, latest) = session_and_latest(gateway, accounts, site).await?;
    if !latest["hasRollback"].as_bool().unwrap_or(false) {
        return Err(sync_err(
            "NO_ROLLBACK_SNAPSHOT",
            "云端暂无可恢复的上一版本快照",
            false,
        ));
    }
    let expected_revision = latest["revision"].as_u64().unwrap_or(0);
    let res = rollback_cloud_snapshot_at(gateway, site, &token, expected_revision).await?;
    Ok(AccountSyncRollbackResult {
        snapshot_id: res["snapshotId"].as_str().unwrap_or("").to_owned(),
        revision: res["revision"].as_u64().unwrap_or(expected_revision + 1),
        has_rollback: res["hasRollback"].as_bool().unwrap_or(false),
    })
}

fn decode_fixed_32(b64u: &str) -> Result<[u8; 32], AppError> {
    let raw = URL_SAFE_NO_PAD
        .decode(b64u.trim())
        .map_err(|_| sync_err("SYNC_CRYPTO", "Base64URL 密钥无效", false))?;
    if raw.len() != 32 {
        return Err(sync_err("SYNC_CRYPTO", "密钥长度必须为 32 字节", false));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&raw);
    Ok(out)
}

fn decode_fixed_12(b64u: &str) -> Result<[u8; 12], AppError> {
    let raw = URL_SAFE_NO_PAD
        .decode(b64u.trim())
        .map_err(|_| sync_err("SYNC_CRYPTO", "Base64URL Nonce 无效", false))?;
    if raw.len() != 12 {
        return Err(sync_err("SYNC_CRYPTO", "Nonce 长度必须为 12 字节", false));
    }
    let mut out = [0u8; 12];
    out.copy_from_slice(&raw);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::Vault;
    use std::{collections::HashMap, sync::Mutex};

    #[derive(Default)]
    struct MemoryVault(Mutex<HashMap<String, String>>);
    impl Vault for MemoryVault {
        fn put(&self, id: &str, value: &str) -> Result<(), AppError> {
            self.0.lock().unwrap().insert(id.into(), value.into());
            Ok(())
        }
        fn get(&self, id: &str) -> Result<String, AppError> {
            self.0
                .lock()
                .unwrap()
                .get(id)
                .cloned()
                .ok_or_else(|| sync_err("MISSING", "missing", false))
        }
        fn remove(&self, id: &str) -> Result<(), AppError> {
            self.0.lock().unwrap().remove(id);
            Ok(())
        }
    }

    #[test]
    fn recovery_backup_gate_requires_exact_token_and_retains_existing_envelope() {
        let make = || Some(PendingRecovery { id: "fixture".into(), user_id: "user-a".into(), revision: 0,
            key_version: 1, session_fingerprint: "fixture-session".into(), local_dek_fingerprint: None,
            expires_at: std::time::Instant::now() + std::time::Duration::from_secs(60),
            seed: [7u8; 32] });
        let mut pending = make();
        cancel_pending_recovery(&mut pending, "different");
        assert!(pending.is_some());
        cancel_pending_recovery(&mut pending, "fixture");
        assert!(pending.is_none());
        pending = make();
        let null = Value::Null;
        assert!(consume_prepared_recovery(&mut pending, None, "user-a", 0, 1, "fixture-session", None, false, &null).is_err());
        assert!(consume_prepared_recovery(&mut pending, Some("other"), "user-a", 0, 1, "fixture-session", None, false, &null).is_err());
        assert!(consume_prepared_recovery(&mut pending, Some("fixture"), "user-b", 0, 1, "fixture-session", None, false, &null).is_err());
        assert!(consume_prepared_recovery(&mut pending, Some("fixture"), "user-a", 1, 1, "fixture-session", None, false, &null).is_err());
        assert!(consume_prepared_recovery(&mut pending, Some("fixture"), "user-a", 0, 2, "fixture-session", None, false, &null).is_err());
        assert!(consume_prepared_recovery(&mut pending, Some("fixture"), "user-a", 0, 1, "changed-session", None, false, &null).is_err());
        assert!(consume_prepared_recovery(&mut pending, Some("fixture"), "user-a", 0, 1, "fixture-session", Some("changed-dek"), false, &null).is_err());
        assert_eq!(consume_prepared_recovery(&mut pending, Some("fixture"), "user-a", 0, 1, "fixture-session", None, false, &null).unwrap(), Some([7; 32]));
        assert!(pending.is_none());
        assert!(consume_prepared_recovery(&mut pending, Some("fixture"), "user-a", 0, 1, "fixture-session", None, false, &null).is_err());
        let envelope = serde_json::to_value(wrap_dek_with_recovery_key_nonce(
            &[7;32], &[8;32], "user-a", 1, &[9;12],
        ).unwrap()).unwrap();
        assert!(consume_prepared_recovery(&mut pending, Some("fixture"), "user-a", 1, 1, "fixture-session", None, true, &envelope).is_err());
        assert_eq!(consume_prepared_recovery(&mut pending, None, "user-a", 1, 1, "fixture-session", None, true, &envelope).unwrap(), None);
        assert!(consume_prepared_recovery(&mut pending, None, "user-a", 1, 1, "fixture-session", None, true, &null).is_err());
    }

    #[test]
    fn first_commit_requires_matching_snapshot_session_and_wrapped_dek() {
        let envelope = serde_json::to_value(wrap_dek_with_recovery_key_nonce(
            &[7;32], &[8;32], "user-a", 1, &[9;12],
        ).unwrap()).unwrap();
        let committed = json!({"snapshotId":"own","revision":1,"keyVersion":1});
        let mut current = json!({"exists":true,"userId":"user-a","snapshotId":"own","revision":1,
            "keyVersion":1,"manifest":{"wrappedDekByRecoveryKey":envelope}});
        assert!(first_commit_matches(&current, &committed, true, "user-a", 1, Some(&[7;32]), &[8;32]));
        assert!(!first_commit_matches(&current, &committed, false, "user-a", 1, Some(&[7;32]), &[8;32]));
        assert!(!first_commit_matches(&current, &committed, true, "user-b", 1, Some(&[7;32]), &[8;32]));
        assert!(!first_commit_matches(&current, &committed, true, "user-a", 1, None, &[8;32]));
        assert!(!first_commit_matches(&current, &committed, true, "user-a", 1, Some(&[6;32]), &[8;32]));
        assert!(!first_commit_matches(&current, &committed, true, "user-a", 1, Some(&[7;32]), &[6;32]));
        current["snapshotId"] = json!("competing-device");
        assert!(!first_commit_matches(&current, &committed, true, "user-a", 1, Some(&[7;32]), &[8;32]));
    }

    #[test]
    fn local_sync_status_does_not_require_source_credentials() {
        let dir = tempfile::tempdir().unwrap();
        let accounts = Accounts::with_vault(dir.path(), Box::<MemoryVault>::default()).unwrap();
        accounts.save_login(Account {
            id: String::new(), provider_id: "webdav".into(), name: "Existing share".into(),
            base_url: "https://example.test".into(), user_id: String::new(),
            device_id: String::new(), auth_origins: vec!["https://example.test".into()],
        }, Credentials::default()).unwrap();
        // Reopen metadata with a vault that cannot read the saved credentials.
        let locked = Accounts::with_vault(dir.path(), Box::<MemoryVault>::default()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        assert!(export_sources_snapshot(&locked).is_err());
        assert_eq!(count_local_syncable_state(&locked, &library).unwrap(), (1, 0));
    }

    #[test]
    fn chunk_sizing_preserves_large_libraries_and_all_record_types() {
        let works: Vec<_> = (0..1000).map(|id| CanonicalWork {
            work_key: format!("movie:{id}"), kind: "movie".into(),
            title: format!("片名\"{id}\n"), ..Default::default()
        }).collect();
        let collections = vec![SyncedCollection { collection_key:"favorites".into(), kind:"favorite".into(), name:"Favorites".into(), work_keys:vec!["movie:1".into()] }];
        let watches = vec![SyncedWatchState {work_key:"movie:1".into(),position_ms:1200,duration_ms:3000,completed:false,updated_at:1}];
        let chunks = split_scraped_media_into_chunks(works.clone(), vec![], collections.clone(), watches.clone(), 32_000).unwrap();
        assert!(chunks.len() > 1);
        assert!(chunks.iter().all(|chunk| serde_json::to_vec(chunk).unwrap().len() <= 32_000));
        let merged = merge_scraped_media_chunks(&chunks).unwrap();
        assert_eq!(merged.canonical_works, works);
        assert_eq!(merged.collections, collections);
        assert_eq!(merged.watch_states, watches);
    }

    #[test]
    fn cloud_restore_replaces_unreadable_credentials_and_rolls_back_opaque_slots() {
        let dir = tempfile::tempdir().unwrap();
        let old = Accounts::with_vault(dir.path(), Box::<MemoryVault>::default()).unwrap();
        let account = old.save_login(Account {
            id: String::new(), provider_id: "webdav".into(), name: "Old share".into(),
            base_url: "https://example.test".into(), user_id: "user".into(),
            device_id: String::new(), auth_origins: vec!["https://example.test".into()],
        }, Credentials::default()).unwrap();
        let db = rusqlite::Connection::open(dir.path().join("accounts.sqlite")).unwrap();
        let original_slot: String = db.query_row("SELECT slot FROM credential_slots WHERE id=?1", [&account.id], |r|r.get(0)).unwrap();
        let restored = Accounts::with_vault(dir.path(), Box::<MemoryVault>::default()).unwrap();
        assert!(restored.credentials(&account.id).is_err());
        let snapshot: CanonicalSourcesSnapshot = serde_json::from_value(json!({
            "schemaVersion":1,"cloudDrives":[],"mediaServers":[],
            "networkShares":[{"shareType":"webdav","name":"Recovered share","host":"example.test","tls":true,"username":"user","password":"fixture-only"}]
        })).unwrap();
        let failure = apply_sources_snapshot(&restored, &snapshot, |_,_| Err::<(),_>(sync_err("TEST_MEDIA_FAILURE", "fixture", false)));
        assert_eq!(failure.unwrap_err().code, "TEST_MEDIA_FAILURE");
        assert!(restored.list().unwrap() == vec![account.clone()]);
        let rolled_back_slot: String = db.query_row("SELECT slot FROM credential_slots WHERE id=?1", [&account.id], |r|r.get(0)).unwrap();
        assert_eq!(rolled_back_slot, original_slot);
        assert!(restored.credentials(&account.id).is_err());
        let (count, map) = import_sources_snapshot_with_map(&restored, &snapshot).unwrap();
        assert_eq!(count, 1);
        assert_eq!(restored.list().unwrap().len(),1);
        assert!(restored.credentials(&map.values().next().unwrap().account_id).is_ok());
    }

    fn from_hex(hex_str: &str) -> Vec<u8> {
        (0..hex_str.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex_str[i..i + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn matches_canonical_golden_vectors_byte_for_byte() {
        let vectors: Value = serde_json::from_str(
            r#"{
  "spec": "boxplayer-account-sync-v1",
  "userId": "00000000-0000-4000-8000-000000000001",
  "shortCode": "ABCD1234",
  "keyVersion": 1,
  "snapshotId": "11111111-1111-4111-8111-111111111111",
  "dekHex": "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
  "dekB64u": "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
  "recovery": {
    "keyHex": "f0e1d2c3b4a5968778695a4b3c2d1e0f00112233445566778899aabbccddeeff",
    "formatted": "BPXK-6DQ5-FQ5U-UWLI-O6DJ-LJFT-YLI6-B4AB-CIRT-IRKW-M54I-TGVL-XTG5-537Q",
    "kekHex": "16fed80260b2ace084aa89ea4edc19565d24622586116691319fe8921141fbe9",
    "nonceB64u": "EBESExQVFhcYGRob",
    "ciphertextB64u": "PAr7-le6fnE86aE6zof6IDM3ueuIsZHxO8csR9JnBaK66GDpruvRXjCAZigJVyK9"
  },
  "x25519": {
    "privOldHex": "70076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c6a",
    "pubOldB64u": "hSDwCYkwp1R0i33ctD73Wg2_Og0mOBr066SpjqqbTmo",
    "privNewHex": "58ab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e06b",
    "pubNewB64u": "3p7bfXt9wbTTW2HC7OQ1Nz-DQ8hbeGdNrfx-FG-IK08",
    "sharedHex": "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742",
    "transferKeyHex": "7e8f02daf72c6496789531dcaf6bd5e9da76e5f3d9fdbf7a646e677db979f0e0",
    "envelope": {
      "v": 1,
      "pubOld": "hSDwCYkwp1R0i33ctD73Wg2_Og0mOBr066SpjqqbTmo",
      "nonce": "ICEiIyQlJicoKSor",
      "ciphertext": "GqE7yWGD2VmS30kpb0YcMSp3bputGzKBgczYX6bZI5O0FlzisccOSBuyhtuB2F0XARMSdPRcOki651LTt2woxIQGpxNeyPC0-RQyegVe6ZNzOdOn"
    }
  },
  "chunk": {
    "chunkName": "sources.enc",
    "chunkIndex": 0,
    "schemaVersion": 1,
    "nonceHex": "303132333435363738393a3b",
    "plaintextUtf8": "{\"schemaVersion\":1,\"cloudDrives\":[{\"provider\":\"aliyun\",\"name\":\"My Aliyun\"}]}",
    "wireB64u": "QlBTMTAxMjM0NTY3ODk6O8gXQqOBCidifFb8n3v2UEqmFmN1oFIrcEP6IyWe1g0ceTt3Rlyy9NHHQHc7WPzxTMIlJDxFk-kFwyEMMWJyc7kpRv_j_dBCUdJmxCvjWL1ui0tkNWM2Y65ikGP4",
    "sha256": "20cc7d36330795cc07978e8664a205184c1a1c970d6e8e12c0e62809e650dc26"
  },
  "passphrase": {
    "passphraseUtf8": "boxplayer-sync-passphrase-2026",
    "kdf": "pbkdf2-sha256-v1",
    "iterations": 10000,
    "saltHex": "a0a1a2a3a4a5a6a7a8a9aaabacadaeaf",
    "saltB64u": "oKGio6SlpqeoqaqrrK2urw",
    "kekHex": "463327f3fb0a508cf207f2d7d5b86e9ff26f9ee55298847a9f19c7e87f6fcba6",
    "nonceB64u": "ICEiIyQlJicoKSor",
    "ciphertextB64u": "71qZQdaJII3P-k1yXro0GNLV6iLLKhjESSoRyb55MYL3Msnx_jJ1C3UqWQENnNnf"
  },
  "scrapedChunk": {
    "chunkName": "scraped_000.enc",
    "chunkIndex": 1,
    "schemaVersion": 1,
    "nonceHex": "404142434445464748494a4b",
    "plaintextUtf8": "{\"schemaVersion\":1,\"chunkIndex\":0,\"totalChunks\":1,\"canonicalWorks\":[{\"workKey\":\"movie:tmdb:603\",\"kind\":\"movie\",\"tmdbId\":\"603\",\"title\":\"The Matrix\",\"year\":1999}],\"mediaBindings\":[{\"workKey\":\"movie:tmdb:603\",\"canonicalSourceId\":\"aliyun:u1\",\"remoteFileKey\":\"/Movies/Matrix.mkv\"}],\"collections\":[],\"watchStates\":[{\"workKey\":\"movie:tmdb:603\",\"positionMs\":1234000,\"durationMs\":8160000,\"completed\":false,\"updatedAt\":1764417600000}]}",
    "wireB64u": "QlBTMUBBQkNERUZHSElKS5mb3UBOWepim6FlRfILfXlD935-1F16TRwOIIHya8_hqCTR2LHNvjhinH4B-n794PpdiFJSqY1n6Hm1aHCFWquXMe_xf_xcxSWqKODvWsZKIxckok5QYOITtB8JKzMGeZWYE4TsIl3iJX3j0tLp3i780jmM4vtQR_WIhddKhGC33ncCoCQLW9ObHvjl3SsZp8jqn7I7lp3FDW20xKGcBxDR6pV_GtpnQUBbzr34RYHw8Ez7BrNvNOjSuE_A-t7Lez6fXaUYSqHNL-4gBGIUTzJUzSMlfk0jVGacs7Hn94V7LO6ASI4XZo9GmNLXmrfLJHqFAVDQhEpCjW7cJJYlF9QFVWk713hz8zF9I7Sge3DtxV1oO8RRyWW0ikE02KRG6PwKyRuvfpNoEtpZvGGoUJ9c5X7YDOQNHH5VpQmxMxErcno-UIuY-bhsgmCJw64egDcxvqTe8lLTCOiYcQr9L031Ivv-TA7pzK885FPX60AMXDsGi9YoyOEYKnG5h274zxOnYNTD3nyBcVB53HmdASpMnCQrSdwZcGWg39TxA27MK2rlwrc-1IF4LwqgpjFDwL8Lw8JWhvwDGg",
    "sha256": "591d524ae40d33ec343d7beea571d9671350e9311f876e7b903585f1266e3a30"
  }
}"#,
        )
        .unwrap();

        let user_id = vectors["userId"].as_str().unwrap();
        let short_code = vectors["shortCode"].as_str().unwrap();
        let key_version = vectors["keyVersion"].as_u64().unwrap() as u32;
        let snapshot_id = vectors["snapshotId"].as_str().unwrap();

        let dek_vec = from_hex(vectors["dekHex"].as_str().unwrap());
        let dek: [u8; 32] = dek_vec.try_into().unwrap();
        assert_eq!(URL_SAFE_NO_PAD.encode(dek), vectors["dekB64u"].as_str().unwrap());

        // 1. Recovery key Base32 formatting + KEK + wrap/unwrap
        let rec_vec = from_hex(vectors["recovery"]["keyHex"].as_str().unwrap());
        let recovery_key: [u8; 32] = rec_vec.try_into().unwrap();
        assert_eq!(
            format_recovery_key(&recovery_key),
            vectors["recovery"]["formatted"].as_str().unwrap()
        );
        assert_eq!(
            parse_recovery_key(vectors["recovery"]["formatted"].as_str().unwrap()).unwrap(),
            recovery_key
        );
        assert_eq!(
            hex::encode_lower(&derive_recovery_kek(&recovery_key, user_id, key_version).unwrap()),
            vectors["recovery"]["kekHex"].as_str().unwrap()
        );
        let rec_nonce = decode_fixed_12(vectors["recovery"]["nonceB64u"].as_str().unwrap()).unwrap();
        let wrapped =
            wrap_dek_with_recovery_key_nonce(&recovery_key, &dek, user_id, key_version, &rec_nonce)
                .unwrap();
        assert_eq!(
            wrapped.ciphertext,
            vectors["recovery"]["ciphertextB64u"].as_str().unwrap()
        );
        assert_eq!(
            unwrap_dek_with_recovery_key(&recovery_key, user_id, key_version, &wrapped).unwrap(),
            dek
        );

        // 2. X25519 HKDF + dekTransfer envelope
        let shared = from_hex(vectors["x25519"]["sharedHex"].as_str().unwrap());
        let pub_old = decode_fixed_32(vectors["x25519"]["pubOldB64u"].as_str().unwrap()).unwrap();
        let pub_new = decode_fixed_32(vectors["x25519"]["pubNewB64u"].as_str().unwrap()).unwrap();
        assert_eq!(
            hex::encode_lower(&derive_transfer_key(&shared, &pub_old, &pub_new, short_code, user_id).unwrap()),
            vectors["x25519"]["transferKeyHex"].as_str().unwrap()
        );
        let x_nonce = decode_fixed_12(vectors["x25519"]["envelope"]["nonce"].as_str().unwrap()).unwrap();
        let sealed = seal_dek_transfer_with_shared(
            &shared,
            &pub_old,
            &pub_new,
            short_code,
            user_id,
            &dek,
            key_version,
            &x_nonce,
        )
        .unwrap();
        assert_eq!(
            sealed.ciphertext,
            vectors["x25519"]["envelope"]["ciphertext"].as_str().unwrap()
        );
        let opened = open_dek_transfer_with_shared(
            &shared,
            &pub_old,
            &pub_new,
            short_code,
            user_id,
            &sealed,
        )
        .unwrap();
        assert_eq!(opened.dek, dek);
        assert_eq!(opened.key_version, key_version);

        // 3. BPS1 Chunk framing + SHA-256 + AAD tamper rejection
        let chunk_name = vectors["chunk"]["chunkName"].as_str().unwrap();
        let chunk_index = vectors["chunk"]["chunkIndex"].as_u64().unwrap() as u32;
        let schema_version = vectors["chunk"]["schemaVersion"].as_u64().unwrap() as u32;
        let c_nonce_vec = from_hex(vectors["chunk"]["nonceHex"].as_str().unwrap());
        let c_nonce: [u8; 12] = c_nonce_vec.try_into().unwrap();
        let pt = vectors["chunk"]["plaintextUtf8"].as_str().unwrap().as_bytes();
        let wire = encrypt_chunk_bps1_with_nonce(
            &dek,
            user_id,
            snapshot_id,
            chunk_name,
            chunk_index,
            schema_version,
            pt,
            &c_nonce,
        )
        .unwrap();
        assert_eq!(
            URL_SAFE_NO_PAD.encode(&wire),
            vectors["chunk"]["wireB64u"].as_str().unwrap()
        );
        assert_eq!(sha256_hex(&wire), vectors["chunk"]["sha256"].as_str().unwrap());
        assert_eq!(
            decrypt_chunk_bps1(
                &dek,
                user_id,
                snapshot_id,
                chunk_name,
                chunk_index,
                schema_version,
                &wire
            )
            .unwrap(),
            pt
        );
        assert!(decrypt_chunk_bps1(
            &dek,
            "00000000-0000-4000-8000-000000000999",
            snapshot_id,
            chunk_name,
            chunk_index,
            schema_version,
            &wire
        )
        .is_err());

        // 4. Phase 3: PBKDF2-SHA256 passphrase wrap/unwrap
        let pass_str = vectors["passphrase"]["passphraseUtf8"].as_str().unwrap();
        let pass_iters = vectors["passphrase"]["iterations"].as_u64().unwrap() as u32;
        let pass_salt = from_hex(vectors["passphrase"]["saltHex"].as_str().unwrap());
        assert_eq!(
            URL_SAFE_NO_PAD.encode(&pass_salt),
            vectors["passphrase"]["saltB64u"].as_str().unwrap()
        );
        assert_eq!(
            hex::encode_lower(&derive_passphrase_kek(pass_str, &pass_salt, pass_iters).unwrap()),
            vectors["passphrase"]["kekHex"].as_str().unwrap()
        );
        let pass_nonce =
            decode_fixed_12(vectors["passphrase"]["nonceB64u"].as_str().unwrap()).unwrap();
        let wrapped_pass = wrap_dek_with_passphrase_deterministic(
            pass_str,
            &dek,
            user_id,
            key_version,
            pass_iters,
            &pass_salt,
            &pass_nonce,
        )
        .unwrap();
        assert_eq!(
            wrapped_pass.ciphertext,
            vectors["passphrase"]["ciphertextB64u"].as_str().unwrap()
        );
        assert_eq!(
            unwrap_dek_with_passphrase_inner(pass_str, user_id, key_version, &wrapped_pass).unwrap(),
            dek
        );
        assert!(unwrap_dek_with_passphrase_inner("wrong-pass", user_id, key_version, &wrapped_pass).is_err());

        // 5. Phase 3: scraped_000.enc chunk golden vector
        let sc_name = vectors["scrapedChunk"]["chunkName"].as_str().unwrap();
        let sc_idx = vectors["scrapedChunk"]["chunkIndex"].as_u64().unwrap() as u32;
        let sc_schema = vectors["scrapedChunk"]["schemaVersion"].as_u64().unwrap() as u32;
        let sc_nonce: [u8; 12] =
            from_hex(vectors["scrapedChunk"]["nonceHex"].as_str().unwrap())
                .try_into()
                .unwrap();
        let sc_pt = vectors["scrapedChunk"]["plaintextUtf8"].as_str().unwrap().as_bytes();
        let sc_wire = encrypt_chunk_bps1_with_nonce(
            &dek,
            user_id,
            snapshot_id,
            sc_name,
            sc_idx,
            sc_schema,
            sc_pt,
            &sc_nonce,
        )
        .unwrap();
        assert_eq!(
            URL_SAFE_NO_PAD.encode(&sc_wire),
            vectors["scrapedChunk"]["wireB64u"].as_str().unwrap()
        );
        assert_eq!(sha256_hex(&sc_wire), vectors["scrapedChunk"]["sha256"].as_str().unwrap());
        assert_eq!(
            decrypt_chunk_bps1(&dek, user_id, snapshot_id, sc_name, sc_idx, sc_schema, &sc_wire)
                .unwrap(),
            sc_pt
        );
    }

    #[test]
    fn scraped_media_export_excludes_local_and_splits_and_merges_chunks() {
        let catalog = Catalog {
            schema_version: 1,
            revision: 3,
            items: vec![
                json!({ "id": "local-1", "sourceType": "local", "title": "Local Movie" }),
                json!({ "id": "ali-1", "sourceType": "cloud", "sourceId": "aliyun:u1", "fileId": "/Movies/Matrix.mkv", "kind": "movie", "tmdbId": "603", "title": "The Matrix", "year": 1999 }),
                json!({ "id": "emby-2", "sourceType": "media_server", "sourceId": "emby:srv1", "fileId": "emby-item-2", "kind": "series", "tmdbId": "1396", "title": "Breaking Bad", "year": 2008 }),
            ],
            playlists: json!({ "Favs": ["local-1", "ali-1"] }),
            series: json!({}),
        };
        let resume = vec![
            DirectVideoResume {
                source_id: "local".into(),
                file_id: "f1".into(),
                title: "Local".into(),
                position: 50.0,
                duration: 100.0,
                updated_at: 10,
            },
            DirectVideoResume {
                source_id: "aliyun:u1".into(),
                file_id: "/Movies/Matrix.mkv".into(),
                title: "The Matrix".into(),
                position: 1234.0,
                duration: 8160.0,
                updated_at: 20,
            },
        ];
        let source_map = HashMap::from([("aliyun:u1".into(), ExportedSourceInfo {
            canonical_source_id: "drive:aliyun:u1:main".into(),
            provider_id: "alipan-open".into(),
            base_url: "https://openapi.alipan.com".into(),
            drive_id: None,
        })]);
        let chunks = export_scraped_media_chunks_with_sources(&catalog, &resume, &source_map, &[]).unwrap();
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].canonical_works.len(), 2);
        assert_eq!(chunks[0].collections.len(), 1);
        assert_eq!(chunks[0].collections[0].work_keys, vec!["movie:tmdb:603".to_string()]);
        assert_eq!(chunks[0].watch_states.len(), 1);

        let split = split_scraped_media_into_chunks(
            chunks[0].canonical_works.clone(),
            chunks[0].media_bindings.clone(),
            Vec::new(),
            Vec::new(),
            260,
        )
        .unwrap();
        assert!(split.len() >= 2);
        let merged = merge_scraped_media_chunks(&split).unwrap();
        assert_eq!(merged.canonical_works.len(), 2);
        assert_eq!(merged.media_bindings.len(), 2);
    }

    #[test]
    fn live_x25519_qr_key_transfer_and_sources_roundtrip_preserve_boxplayer_and_rotate_device_id() {
        let new_kp = EphemeralX25519Keypair::generate().unwrap();
        let pub_new = new_kp.public_key_b64u();
        let dek = generate_dek().unwrap();
        let qr = append_qr_ephemeral_key("https://boxplayer.cc/account/?device_code=WXYZ9876", &pub_new).unwrap();
        assert_eq!(extract_qr_ephemeral_key(&qr).as_deref(), Some(pub_new.as_str()));

        let env = seal_dek_transfer(&pub_new, "WXYZ9876", "u-123", &dek, 1).unwrap();
        let unwrapped = new_kp.open_dek_transfer("WXYZ9876", "u-123", &env).unwrap();
        assert_eq!(unwrapped.dek, dek);
        assert_eq!(unwrapped.key_version, 1);

        let dir1 = tempfile::tempdir().unwrap();
        let source_accounts = Accounts::with_vault(dir1.path(), Box::<MemoryVault>::default()).unwrap();
        source_accounts
            .save_login(
                Account {
                    id: String::new(),
                    provider_id: "boxplayer".into(),
                    name: "me@example.com".into(),
                    base_url: "https://boxplayer.cc".into(),
                    user_id: "me@example.com".into(),
                    device_id: String::new(),
                    auth_origins: vec!["https://boxplayer.cc".into()],
                },
                Credentials {
                    headers: Headers::from([("Authorization".into(), "Bearer bp_keep".into())]),
                    ..Default::default()
                },
            )
            .unwrap();
        source_accounts
            .save_login(
                Account {
                    id: String::new(),
                    provider_id: "aliyun".into(),
                    name: "My Aliyun".into(),
                    base_url: "https://openapi.alipan.com".into(),
                    user_id: "ali_u1".into(),
                    device_id: String::new(),
                    auth_origins: vec!["https://openapi.alipan.com".into()],
                },
                Credentials {
                    refresh_token: Some("ali_refresh_tok".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        source_accounts
            .save_login(
                Account {
                    id: String::new(),
                    provider_id: "emby".into(),
                    name: "Home Emby".into(),
                    base_url: "https://emby.local:8920".into(),
                    user_id: "emby_u1".into(),
                    device_id: "old-device-id".into(),
                    auth_origins: vec!["https://emby.local:8920".into()],
                },
                Credentials {
                    headers: Headers::from([("X-Emby-Token".into(), "emby_tok".into())]),
                    ..Default::default()
                },
            )
            .unwrap();
        source_accounts
            .save_login(
                Account {
                    id: String::new(),
                    provider_id: "jellyfin".into(),
                    name: "Home Jellyfin".into(),
                    base_url: "https://jf.local:8096".into(),
                    user_id: "jf_u1".into(),
                    device_id: "jf-old-dev".into(),
                    auth_origins: vec!["https://jf.local:8096".into()],
                },
                Credentials {
                    headers: crate::accounts::media_server_auth_headers(
                        "jellyfin",
                        "jf-old-dev",
                        "jf_tok",
                    ),
                    ..Default::default()
                },
            )
            .unwrap();

        let exported = export_sources_snapshot(&source_accounts).unwrap();
        assert_eq!(exported.cloud_drives.len(), 1);
        assert_eq!(exported.media_servers.len(), 2);
        assert!(exported.exported_at.is_some());
        let exported_emby = exported
            .media_servers
            .iter()
            .find_map(|e| match e {
                SourceEntryEnvelope::Canonical(entry) if entry.server_type == "emby" => Some(entry),
                _ => None,
            })
            .expect("expected canonical emby export");
        assert_eq!(exported_emby.token.as_deref(), Some("emby_tok"));
        assert_eq!(
            exported_emby.ext.as_ref().and_then(|v| v["tauri"]["account"]["deviceId"].as_str()),
            Some("")
        );
        let exported_jf = exported
            .media_servers
            .iter()
            .find_map(|e| match e {
                SourceEntryEnvelope::Canonical(entry) if entry.server_type == "jellyfin" => Some(entry),
                _ => None,
            })
            .expect("expected canonical jellyfin export");
        assert_eq!(exported_jf.token.as_deref(), Some("jf_tok"));

        let dir2 = tempfile::tempdir().unwrap();
        let target_accounts = Accounts::with_vault(dir2.path(), Box::<MemoryVault>::default()).unwrap();
        target_accounts
            .save_login(
                Account {
                    id: String::new(),
                    provider_id: "boxplayer".into(),
                    name: "target@example.com".into(),
                    base_url: "https://boxplayer.cc".into(),
                    user_id: "target@example.com".into(),
                    device_id: String::new(),
                    auth_origins: vec!["https://boxplayer.cc".into()],
                },
                Credentials {
                    headers: Headers::from([("Authorization".into(), "Bearer bp_target".into())]),
                    ..Default::default()
                },
            )
            .unwrap();
        let restored_count = import_sources_snapshot(&target_accounts, &exported).unwrap();
        assert_eq!(restored_count, 3);
        let list = target_accounts.list().unwrap();
        assert_eq!(list.len(), 4);
        let restored_emby = list.iter().find(|a| a.provider_id == "emby").unwrap();
        assert!(!restored_emby.device_id.is_empty());
        assert_ne!(restored_emby.device_id, "old-device-id");
        let restored_jf = list.iter().find(|a| a.provider_id == "jellyfin").unwrap();
        let restored_jf_creds = target_accounts.credentials(&restored_jf.id).unwrap();
        let jf_auth = restored_jf_creds.headers.get("Authorization").unwrap();
        assert_eq!(
            crate::accounts::extract_mediabrowser_param(jf_auth, "Token").as_deref(),
            Some("jf_tok")
        );
        assert!(!restored_jf_creds.headers.contains_key("X-Emby-Token"));
        assert!(!restored_jf_creds.headers.contains_key("X-Emby-Authorization"));
        assert!(list.iter().any(|a| a.provider_id == "boxplayer" && a.name == "target@example.com"));
        save_local_dek(&target_accounts, "account-a", &dek, 1).unwrap();
        assert!(load_local_dek(&target_accounts, "account-b").unwrap().is_none());
        assert_eq!(load_local_dek(&target_accounts, "account-a").unwrap().unwrap().dek, dek);
    }

    #[test]
    fn imports_apple_and_android_canonical_sources_and_scraped_chunks() {
        let apple_sources_json = json!({
            "schemaVersion": 1,
            "exportedAt": "2026-11-30T01:00:00Z",
            "devicePlatform": "ios",
            "cloudDrives": [
                {
                    "provider": "google_drive",
                    "name": "My GDrive",
                    "token": "gd_access_1",
                    "refreshToken": "gd_refresh_1",
                    "driveId": "root",
                    "externalUserId": "gd_u1"
                },
                {
                    "provider": "pcloud",
                    "name": "Unsupported on Tauri"
                }
            ],
            "mediaServers": [
                {
                    "serverType": "emby",
                    "name": "Apple Emby",
                    "url": "https://emby.apple.example:8920",
                    "username": "alice",
                    "password": "secret",
                    "token": "emby_token_1",
                    "externalUserId": "u_emby_1"
                }
            ],
            "networkShares": [
                {
                    "shareType": "smb",
                    "name": "Home NAS",
                    "host": "192.168.1.10",
                    "port": 445,
                    "path": "/Media/Movies",
                    "username": "nasuser",
                    "password": "naspassword"
                },
                {
                    "shareType": "webdav",
                    "name": "Cloud DAV",
                    "host": "dav.example.com",
                    "port": 8443,
                    "path": "/dav",
                    "username": "davuser",
                    "password": "davpass",
                    "tls": true
                }
            ]
        });

        let mut parsed: CanonicalSourcesSnapshot = serde_json::from_value(apple_sources_json).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let accounts = Accounts::with_vault(dir.path(), Box::<MemoryVault>::default()).unwrap();
        let error = import_sources_snapshot(&accounts, &parsed).unwrap_err();
        assert_eq!(error.code, "SYNC_UNSUPPORTED_SOURCE");
        assert!(accounts.list().unwrap().is_empty());
        parsed.cloud_drives.pop();
        let restored = import_sources_snapshot(&accounts, &parsed).unwrap();
        assert_eq!(restored, 4);

        let list = accounts.list().unwrap();
        let gdrive = list.iter().find(|a| a.provider_id == "google").unwrap();
        assert_eq!(gdrive.base_url, "https://www.googleapis.com");
        assert_eq!(gdrive.user_id, "gd_u1");
        let gdrive_creds = accounts.credentials(&gdrive.id).unwrap();
        assert_eq!(gdrive_creds.headers.get("Authorization").map(String::as_str), Some("Bearer gd_access_1"));
        assert_eq!(gdrive_creds.refresh_token.as_deref(), Some("gd_refresh_1"));

        let emby = list.iter().find(|a| a.provider_id == "emby").unwrap();
        let emby_creds = accounts.credentials(&emby.id).unwrap();
        assert_eq!(emby_creds.headers.get("X-Emby-Token").map(String::as_str), Some("emby_token_1"));

        let smb = list.iter().find(|a| a.provider_id == "smb").unwrap();
        assert_eq!(smb.base_url, "smb://192.168.1.10:445/Media/Movies");
        assert!(smb.auth_origins.is_empty());
        let smb_creds = accounts.credentials(&smb.id).unwrap();
        assert_eq!(smb_creds.provider_data["host"], "192.168.1.10");
        assert_eq!(smb_creds.provider_data["username"], "nasuser");

        let dav = list.iter().find(|a| a.provider_id == "webdav").unwrap();
        assert_eq!(dav.base_url, "https://dav.example.com:8443/dav");
        let dav_creds = accounts.credentials(&dav.id).unwrap();
        assert!(dav_creds.headers.get("Authorization").unwrap().starts_with("Basic "));

        // Verify Android-style chunk with ext.android deserializes cleanly in Tauri
        let android_chunk_json = json!({
            "schemaVersion": 1,
            "chunkIndex": 0,
            "totalChunks": 1,
            "canonicalWorks": [{ "workKey": "movie:tmdb:603", "kind": "movie", "tmdbId": "603", "title": "The Matrix", "year": 1999 }],
            "mediaBindings": [],
            "collections": [{ "collectionKey": "collect:ali:1", "kind": "collect", "name": "Fav", "workKeys": ["movie:tmdb:603"], "ext": { "android": { "vodId": "1" } } }],
            "watchStates": [{ "workKey": "movie:tmdb:603", "positionMs": 120000, "durationMs": 7200000, "completed": false, "updatedAt": 1764417600000_u64 }]
        });
        let chunk: ScrapedMediaChunk = serde_json::from_value(android_chunk_json).unwrap();
        assert_eq!(chunk.canonical_works.len(), 1);
        assert_eq!(chunk.watch_states[0].position_ms, 120000);

        // Verify legacy Tauri { account, credentials } snapshot still imports cleanly.
        let legacy_tauri_json = json!({
            "schemaVersion": 1,
            "devicePlatform": "macos",
            "cloudDrives": [
                {
                    "account": {
                        "id": "",
                        "providerId": "baidu",
                        "name": "Legacy Baidu",
                        "baseUrl": "https://pan.baidu.com",
                        "userId": "bd_1",
                        "deviceId": "",
                        "authOrigins": ["https://pan.baidu.com"]
                    },
                    "credentials": {
                        "headers": { "Authorization": "Bearer bd_legacy_tok" },
                        "refreshToken": "bd_legacy_ref",
                        "query": {},
                        "providerData": null,
                        "cookieStore": null,
                        "oauth": null,
                        "expiresAt": null
                    }
                }
            ],
            "mediaServers": [],
            "networkShares": []
        });
        let legacy_parsed: CanonicalSourcesSnapshot = serde_json::from_value(legacy_tauri_json).unwrap();
        let dir_legacy = tempfile::tempdir().unwrap();
        let legacy_accounts = Accounts::with_vault(dir_legacy.path(), Box::<MemoryVault>::default()).unwrap();
        let legacy_restored = import_sources_snapshot(&legacy_accounts, &legacy_parsed).unwrap();
        assert_eq!(legacy_restored, 1);
        let bd = legacy_accounts.list().unwrap().into_iter().find(|a| a.provider_id == "baidu").unwrap();
        assert_eq!(
            legacy_accounts.credentials(&bd.id).unwrap().refresh_token.as_deref(),
            Some("bd_legacy_ref")
        );
    }

    #[test]
    fn requires_a_server_verified_sync_user_id() {
        assert_eq!(resolve_sync_user_id(&json!({"exists": false})), None);
        assert_eq!(resolve_sync_user_id(&json!({"exists": false, "userId": "server-user"})), Some("server-user".into()));
    }

    #[test]
    fn route_a_deduplicates_same_tmdb_multi_source_and_restores_playable_tauri_bindings() {
        let dir = tempfile::tempdir().unwrap();
        let src_accounts = Accounts::with_vault(dir.path(), Box::<MemoryVault>::default()).unwrap();
        let ali_acc = src_accounts
            .save_login(
                Account {
                    id: String::new(),
                    provider_id: "aliyun".into(),
                    name: "Aliyun Drive".into(),
                    base_url: "https://openapi.alipan.com".into(),
                    user_id: "ali_u1".into(),
                    device_id: String::new(),
                    auth_origins: vec!["https://openapi.alipan.com".into()],
                },
                Credentials {
                    headers: Headers::from([("Authorization".into(), "Bearer ali_tok".into())]),
                    provider_data: json!({ "driveId": "d_res_1" }),
                    ..Default::default()
                },
            )
            .unwrap();
        let smb_acc = src_accounts
            .save_login(
                Account {
                    id: String::new(),
                    provider_id: "smb".into(),
                    name: "Home NAS".into(),
                    base_url: "smb://192.168.1.50:445/Media".into(),
                    user_id: String::new(),
                    device_id: String::new(),
                    auth_origins: vec![],
                },
                Credentials {
                    provider_data: json!({
                        "provider": "smb",
                        "host": "192.168.1.50",
                        "port": 445,
                        "root": "Media",
                        "username": "nas",
                        "password": "pw",
                    }),
                    ..Default::default()
                },
            )
            .unwrap();

        let (snapshot, export_map) = export_sources_snapshot_with_map(&src_accounts).unwrap();
        let cat = Catalog {
            schema_version: 1,
            revision: 0,
            items: vec![
                json!({
                    "id": serde_json::to_string(&["local-folder-1", "/tmp/Interstellar.mkv"]).unwrap(),
                    "sourceId": "local-folder-1",
                    "fileId": "/tmp/Interstellar.mkv",
                    "fileName": "Interstellar.mkv",
                    "name": "星际穿越",
                    "type": "movie",
                    "local": true,
                    "tmdbId": 157336,
                    "addedAt": "2026-11-30T00:00:00Z",
                    "genres": ["科幻"],
                    "size": 1000
                }),
                json!({
                    "id": serde_json::to_string(&[&ali_acc.id, &json!({"driveId":"d_res_1","fileId":"f_ali_1"}).to_string()]).unwrap(),
                    "sourceId": ali_acc.id,
                    "fileId": json!({"driveId":"d_res_1","fileId":"f_ali_1"}).to_string(),
                    "fileName": "Interstellar.4K.mkv",
                    "name": "星际穿越",
                    "type": "movie",
                    "local": false,
                    "tmdbId": 157336,
                    "favorite": true,
                    "watched": true,
                    "progress": 1.0,
                    "duration": 10140,
                    "addedAt": "2026-11-30T00:00:00Z",
                    "genres": ["科幻"],
                    "size": 2000
                }),
                json!({
                    "id": serde_json::to_string(&[smb_acc.id.as_str(), "network:/Movies/Interstellar.Remux.mkv"]).unwrap(),
                    "sourceId": smb_acc.id,
                    "fileId": "network:/Movies/Interstellar.Remux.mkv",
                    "fileName": "Interstellar.Remux.mkv",
                    "name": "星际穿越",
                    "type": "movie",
                    "local": false,
                    "tmdbId": 157336,
                    "addedAt": "2026-11-30T00:00:00Z",
                    "genres": ["科幻"],
                    "size": 3000
                }),
            ],
            playlists: json!({}),
            series: json!({}),
        };

        let chunks = export_scraped_media_chunks_with_sources(&cat, &[], &export_map, &[]).unwrap();
        assert_eq!(chunks.len(), 1);
        // Same TMDB ID across Aliyun + SMB -> 1 deduplicated canonicalWork + 2 distinct playable bindings; local omitted.
        assert_eq!(chunks[0].canonical_works.len(), 1);
        assert_eq!(chunks[0].canonical_works[0].work_key, "movie:tmdb:157336");
        assert_eq!(chunks[0].media_bindings.len(), 2);
        let ali_binding = chunks[0]
            .media_bindings
            .iter()
            .find(|b| b.canonical_source_id == "drive:aliyun:ali_u1:d_res_1")
            .unwrap();
        assert_eq!(ali_binding.remote_file_key, "f_ali_1");
        assert_eq!(ali_binding.drive_id.as_deref(), Some("d_res_1"));
        let smb_binding = chunks[0]
            .media_bindings
            .iter()
            .find(|b| b.canonical_source_id == "share:smb:192.168.1.50:445:Media")
            .unwrap();
        assert_eq!(smb_binding.remote_file_key, "/Movies/Interstellar.Remux.mkv");

        // Import onto a fresh device that already has a local folder item with the same TMDB ID!
        let dst_dir = tempfile::tempdir().unwrap();
        let dst_accounts =
            Accounts::with_vault(dst_dir.path(), Box::<MemoryVault>::default()).unwrap();
        let dst_library = Library::open(dst_dir.path()).unwrap();
        catalog::save(
            &dst_library,
            0,
            Catalog {
                schema_version: 1,
                revision: 0,
                items: vec![json!({
                    "id": "local-keep-1",
                    "sourceId": "local-dst-folder",
                    "fileId": "/Users/test/Movies/Interstellar.local.mkv",
                    "fileName": "Interstellar.local.mkv",
                    "name": "星际穿越",
                    "type": "movie",
                    "local": true,
                    "tmdbId": 157336,
                    "addedAt": "2026-11-30T00:00:00Z",
                    "genres": ["科幻"],
                    "size": 500
                })],
                playlists: json!({}),
                series: json!({}),
            },
        )
        .unwrap();

        let (restored_sources, import_map) =
            import_sources_snapshot_with_map(&dst_accounts, &snapshot).unwrap();
        assert_eq!(restored_sources, 2);
        let agg = merge_scraped_media_chunks(&chunks).unwrap();
        let imported_bindings =
            import_scraped_media_to_catalog_with_sources(&dst_library, &agg, &import_map).unwrap();
        assert_eq!(imported_bindings, 2);

        let loaded = catalog::load(&dst_library).unwrap();
        assert_eq!(loaded.items.len(), 3);
        assert!(loaded.items.iter().any(|it| it["id"] == "local-keep-1" && it["local"] == true));
        let restored_ali = loaded
            .items
            .iter()
            .find(|it| it["fileName"] == "Interstellar.4K.mkv")
            .unwrap();
        assert_ne!(restored_ali["sourceId"], ali_acc.id);
        assert_eq!(
            restored_ali["fileId"],
            json!({"driveId": "d_res_1", "fileId": "f_ali_1"}).to_string()
        );
        let restored_smb = loaded
            .items
            .iter()
            .find(|it| it["fileName"] == "Interstellar.Remux.mkv")
            .unwrap();
        assert_eq!(restored_smb["fileId"], "network:/Movies/Interstellar.Remux.mkv");

        // Also test Apple/Android -> Tauri playable import (no `metadata` object in canonicalWork!)
        let cross_dir = tempfile::tempdir().unwrap();
        let cross_accounts =
            Accounts::with_vault(cross_dir.path(), Box::<MemoryVault>::default()).unwrap();
        let cross_library = Library::open(cross_dir.path()).unwrap();
        let apple_sources: CanonicalSourcesSnapshot = serde_json::from_value(json!({
            "schemaVersion": 1,
            "cloudDrives": [{
                "provider": "aliyun",
                "name": "Apple Aliyun",
                "externalUserId": "ali_u9",
                "driveId": "d_apple",
                "token": "tok_apple"
            }],
            "mediaServers": [],
            "networkShares": []
        }))
        .unwrap();
        let (_, cross_map) =
            import_sources_snapshot_with_map(&cross_accounts, &apple_sources).unwrap();
        let cross_chunk: ScrapedMediaChunk = serde_json::from_value(json!({
            "schemaVersion": 1,
            "chunkIndex": 0,
            "totalChunks": 1,
            "canonicalWorks": [{
                "workKey": "series:tmdb:1399",
                "kind": "series",
                "tmdbId": "1399",
                "title": "权力的游戏",
                "year": 2011,
                "posterUrl": "https://image.tmdb.org/t/p/w500/got.jpg"
            }],
            "mediaBindings": [{
                "workKey": "series:tmdb:1399",
                "canonicalSourceId": "drive:aliyun:ali_u9:d_apple",
                "remoteFileKey": "f_ep_1",
                "fileName": "Game.of.Thrones.S01E01.mkv",
                "driveId": "d_apple",
                "fileSize": 4200,
                "seasonNumber": 1,
                "episodeNumber": 1
            }],
            "collections": [{ "collectionKey": "favorites", "kind": "favorite", "name": "Favorites", "workKeys": ["series:tmdb:1399"] }],
            "watchStates": [{ "workKey": "series:tmdb:1399", "positionMs": 600000, "durationMs": 3000000, "completed": false, "updatedAt": 1764417600000_u64 }]
        }))
        .unwrap();
        let cross_agg = merge_scraped_media_chunks(&[cross_chunk]).unwrap();
        let cross_imported =
            import_scraped_media_to_catalog_with_sources(&cross_library, &cross_agg, &cross_map)
                .unwrap();
        assert_eq!(cross_imported, 1);
        let cross_catalog = catalog::load(&cross_library).unwrap();
        assert_eq!(cross_catalog.items.len(), 1);
        let ep = &cross_catalog.items[0];
        assert_eq!(ep["type"], "tv");
        assert_eq!(ep["seriesId"], "series:tmdb:1399");
        assert_eq!(ep["tmdbId"], 1399);
        assert_eq!(ep["seasonNumber"], 1);
        assert_eq!(ep["episodeNumber"], 1);
        assert_eq!(ep["favorite"], true);
        assert_eq!(
            ep["fileId"],
            json!({"driveId": "d_apple", "fileId": "f_ep_1"}).to_string()
        );
    }

    #[test]
    fn shared_snapshot_roundtrips_through_native_music_and_video_stores() {
        let bytes = include_str!("../tests/fixtures/boxplayer-sync-roundtrip.json").trim();
        assert_eq!(sha256_hex(bytes.as_bytes()), "571971a57d704129357744643509768a37ceca134678fadfeea3dc4977b63df1");
        let received = std::env::var_os("BOXPLAYER_SYNC_QA_INPUT")
            .map(|path| std::fs::read_to_string(path).unwrap());
        let value: Value = serde_json::from_str(received.as_deref().unwrap_or(bytes)).unwrap();
        let sources: CanonicalSourcesSnapshot = serde_json::from_value(value["sources"].clone()).unwrap();
        let media: ScrapedMediaChunk = serde_json::from_value(value["media"].clone()).unwrap();
        let aggregate = merge_scraped_media_chunks(&[media]).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let accounts = Accounts::with_vault(directory.path(), Box::<MemoryVault>::default()).unwrap();
        let library = Library::open(directory.path()).unwrap();
        let (_, first_map, restored) = apply_sources_snapshot(&accounts, &sources, |map, stale| {
            restore_scraped_media_with_music_policy(&library, &aggregate, map, true, stale)
        }).unwrap();
        assert_eq!(restored.video_count, 3);
        assert_eq!(restored.music_count, 2);
        let (_, second_map) = import_sources_snapshot_with_map(&accounts, &sources).unwrap();
        assert_eq!(first_map, second_map);
        let stored = crate::media_store::load(&library).unwrap();
        let tracks = stored.data["music"].as_array().unwrap();
        assert_eq!(tracks.len(), 2);
        for track in tracks {
            assert_eq!(track["artist"], "QA");
            assert!(track["file_id"].as_str().unwrap().starts_with("http://127.0.0.1:18756/"));
        }
        if std::env::var("BOXPLAYER_SYNC_QA_PLAYBACK").as_deref() == Ok("1") {
            let track = tracks.iter().find(|track| track["title"] == "Tone A").unwrap();
            let runtime = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos");
            let mut player = crate::player::ffi::Mpv::audio(&runtime).unwrap();
            player.set("volume", "0").unwrap();
            player.command(&["loadfile", track["file_id"].as_str().unwrap(), "replace"]).unwrap();
            player.set("pause", "no").unwrap();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
            while player.number("time-pos").unwrap_or(0.0) < 0.25 && std::time::Instant::now() < deadline {
                player.wait(0.02);
            }
            assert!(player.number("time-pos").unwrap_or(0.0) >= 0.25);
        }
        let (mut exported_sources, export_map) = export_sources_snapshot_with_map(&accounts).unwrap();
        exported_sources.music_complete = Some(true);
        let catalog = catalog::load(&library).unwrap();
        assert_eq!(catalog.playlists["QA"].as_array().unwrap().len(), 3);
        let exported_chunks = export_scraped_media_chunks_with_sources(&catalog, &[], &export_map, tracks).unwrap();
        let exported = merge_scraped_media_chunks(&exported_chunks).unwrap();
        if let Some(dir) = std::env::var_os("BOXPLAYER_SYNC_QA_OUTPUT_DIR") {
            let value = json!({"sources": exported_sources, "media": exported_chunks[0]});
            let file = std::path::PathBuf::from(dir).join("tauri-roundtrip.json");
            std::fs::write(file, serde_json::to_vec(&value).unwrap()).unwrap();
        }
        assert_eq!(exported.canonical_works.iter().filter(|work| work.kind == "music").count(), 2);
        assert_eq!(exported.media_bindings.iter().filter(|binding| binding.work_key == "movie:tmdb:603")
            .map(|binding| &binding.canonical_source_id)
            .collect::<std::collections::HashSet<_>>().len(), 2);
        assert!(exported.media_bindings.iter().any(|binding| binding.file_name.as_deref() == Some("other.mp4")));
    }

    #[test]
    fn imports_android_movies_unmatched_and_favorite_folders_correctly() {
        let dir = tempfile::tempdir().unwrap();
        let accounts =
            Accounts::with_vault(dir.path(), Box::<MemoryVault>::default()).unwrap();
        let library = Library::open(dir.path()).unwrap();

        let android_sources: CanonicalSourcesSnapshot = serde_json::from_value(json!({
            "schemaVersion": 1,
            "cloudDrives": [
                {
                    "provider": "aliyun",
                    "name": "15558182007",
                    "externalUserId": "ali_u1",
                    "driveId": "55307005",
                    "token": "tok"
                },
                {
                    "provider": "baidu",
                    "name": "Baidu",
                    "token": "bd_tok",
                    "refreshToken": "bd_ref"
                },
                {
                    "provider": "123",
                    "name": "123Pan",
                    "token": "pan123_tok",
                    "refreshToken": "pan123_ref"
                }
            ],
            "mediaServers": [],
            "networkShares": [],
            "favoriteFolders": [
                {
                    "canonicalSourceId": "drive:aliyun:ali_u1:55307005",
                    "folderId": "root",
                    "name": "All files",
                    "driveId": "55307005",
                    "isDriveRoot": true
                },
                {
                    "canonicalSourceId": "drive:aliyun:ali_u1:55307005",
                    "folderId": "folder_123",
                    "name": "MoviesDir",
                    "driveId": "55307005"
                }
            ]
        }))
        .unwrap();

        let (_, import_map) =
            import_sources_snapshot_with_map(&accounts, &android_sources).unwrap();
        let imported_accounts = accounts.list().unwrap();
        let ali_acc = imported_accounts
            .iter()
            .find(|a| a.name == "15558182007")
            .unwrap();
        assert_eq!(ali_acc.provider_id, "alipan-open");
        assert_eq!(ali_acc.base_url, "https://openapi.alipan.com");

        let baidu_acc = imported_accounts.iter().find(|a| a.provider_id == "baidu").unwrap();
        let baidu_creds = accounts.credentials(&baidu_acc.id).unwrap();
        assert_eq!(
            baidu_creds.query.get("access_token").map(String::as_str),
            Some("bd_tok")
        );
        assert_eq!(
            baidu_creds.headers.get("User-Agent").map(String::as_str),
            Some("pan.baidu.com")
        );
        assert_eq!(
            baidu_creds.headers.get("Referer").map(String::as_str),
            Some("https://pan.baidu.com/")
        );

        let pan123_acc = imported_accounts.iter().find(|a| a.provider_id == "123").unwrap();
        let pan123_creds = accounts.credentials(&pan123_acc.id).unwrap();
        assert_eq!(
            pan123_creds.headers.get("Platform").map(String::as_str),
            Some("open_platform")
        );
        assert_eq!(
            pan123_creds.headers.get("Authorization").map(String::as_str),
            Some("Bearer pan123_tok")
        );
        let restored_favorites =
            resolve_restored_favorite_folders(&android_sources.favorite_folders, &import_map);
        assert_eq!(restored_favorites.len(), 2);
        assert_eq!(restored_favorites[0].name, "All files");
        assert_eq!(restored_favorites[0].path, "");
        assert_eq!(restored_favorites[1].name, "MoviesDir");
        assert_eq!(
            restored_favorites[1].path,
            json!({"driveId": "55307005", "fileId": "folder_123"}).to_string()
        );

        let android_chunk: ScrapedMediaChunk = serde_json::from_value(json!({
            "schemaVersion": 1,
            "chunkIndex": 0,
            "totalChunks": 1,
            "canonicalWorks": [
                {
                    "workKey": "movie:tmdb:675445",
                    "kind": "movie",
                    "tmdbId": "675445",
                    "title": "汪汪队立大功大电影"
                },
                {
                    "workKey": "series:tmdb:57532",
                    "kind": "series",
                    "tmdbId": "57532",
                    "title": "汪汪队立大功"
                },
                {
                    "workKey": "entry:f_music_1",
                    "kind": "music",
                    "title": "一路向北"
                }
            ],
            "mediaBindings": [
                {
                    "workKey": "movie:tmdb:675445",
                    "canonicalSourceId": "drive:aliyun:ali_u1:55307005",
                    "remoteFileKey": "f_movie_1",
                    "fileName": "paw_movie.mp4",
                    "driveId": "55307005",
                    "seasonNumber": 0,
                    "episodeNumber": 0
                },
                {
                    "workKey": "series:tmdb:57532",
                    "canonicalSourceId": "drive:aliyun:ali_u1:55307005",
                    "remoteFileKey": "f_ep_1",
                    "fileName": "paw_s07e21.mp4",
                    "driveId": "55307005",
                    "seasonNumber": 7,
                    "episodeNumber": 21
                },
                {
                    "workKey": "entry:f_unmatched_1",
                    "canonicalSourceId": "drive:aliyun:ali_u1:55307005",
                    "remoteFileKey": "f_unmatched_1",
                    "fileName": "lesson1.mp4",
                    "title": "Lesson 1",
                    "driveId": "55307005",
                    "seasonNumber": 0,
                    "episodeNumber": 0
                },
                {
                    "workKey": "entry:f_music_1",
                    "canonicalSourceId": "drive:aliyun:ali_u1:55307005",
                    "remoteFileKey": "f_music_1",
                    "fileName": "一路向北.wma",
                    "title": "一路向北",
                    "driveId": "55307005",
                    "seasonNumber": 0,
                    "episodeNumber": 0
                }
            ]
        }))
        .unwrap();

        let mut agg = merge_scraped_media_chunks(&[android_chunk]).unwrap();
        let ali_source = "drive:aliyun:ali_u1:55307005";
        let remote_audio = MediaBinding {
            work_key: "entry:outside-music-kind".into(),
            canonical_source_id: ali_source.into(),
            remote_file_key: "music/second.FLAC".into(),
            ..Default::default()
        };
        agg.media_bindings.extend([remote_audio.clone(), remote_audio]);
        agg.media_bindings.push(MediaBinding {
            work_key: "entry:missing-source".into(),
            canonical_source_id: "missing".into(),
            remote_file_key: "unknown.mp3".into(),
            ..Default::default()
        });
        let before = crate::media_store::upsert_batch(&library, crate::media_store::MediaLibraryBatch {
            music: Some(vec![json!({"id":"local-track","user_id":"local"})]),
            books: Some(vec![json!({"id":"keep-book"})]),
            ..Default::default()
        }).unwrap();

        let error = restore_scraped_media(&library, &agg, &import_map).err().unwrap();
        assert_eq!(error.code, "SYNC_SOURCE_BINDING");
        assert_eq!(crate::media_store::load(&library).unwrap().revision, before.revision);
        agg.media_bindings.pop();
        let restored = restore_scraped_media(&library, &agg, &import_map).unwrap();
        assert_eq!(restored.video_count, 3);
        assert_eq!(restored.music_count, 2);
        assert_eq!(restored.music_revision, Some(before.revision + 1));
        let music = crate::media_store::load(&library).unwrap();
        assert_eq!(music.data["music"].as_array().unwrap().len(), 3);
        assert_eq!(music.data["books"][0]["id"], "keep-book");
        let restored_track = music.data["music"].as_array().unwrap().iter()
            .find(|row| row["file_name"] == "一路向北.wma").unwrap();
        assert_eq!(restored_track["user_id"], ali_acc.id);
        assert_eq!(restored_track["drive_id"], ali_acc.id);
        assert_eq!(restored_track["title"], "一路向北");
        assert_eq!(restored_track["file_id"], json!({"driveId":"55307005","fileId":"f_music_1"}).to_string());

        let repeated = restore_scraped_media(&library, &agg, &import_map).unwrap();
        assert_eq!(repeated.music_revision, None);
        assert_eq!(crate::media_store::load(&library).unwrap().data, music.data);

        let loaded = catalog::load(&library).unwrap();
        assert!(!loaded.items.iter().any(|it| it["fileName"] == "一路向北.wma"));
        let movie = loaded.items.iter().find(|it| it["fileName"] == "paw_movie.mp4").unwrap();
        assert_eq!(movie["type"], "movie");
        assert!(movie.get("seriesId").is_none());
        assert!(movie.get("seasonNumber").is_none());
        assert!(movie.get("episodeNumber").is_none());

        let tv = loaded.items.iter().find(|it| it["fileName"] == "paw_s07e21.mp4").unwrap();
        assert_eq!(tv["type"], "tv");
        assert_eq!(tv["seriesId"], "series:tmdb:57532");
        assert_eq!(tv["seasonNumber"], 7);
        assert_eq!(tv["episodeNumber"], 21);

        let unmatched = loaded.items.iter().find(|it| it["fileName"] == "lesson1.mp4").unwrap();
        assert_eq!(unmatched["type"], "unmatched");
        assert_eq!(unmatched["metadataSource"], "filename");
        assert!(unmatched.get("seriesId").is_none());

        let mut remapped = import_map.clone();
        remapped.get_mut(ali_source).unwrap().account_id = "new-restored-account".into();
        restore_scraped_media(&library, &agg, &remapped).unwrap();
        let after = crate::media_store::load(&library).unwrap();
        let tracks = after.data["music"].as_array().unwrap();
        assert_eq!(tracks.len(), 3);
        assert_eq!(tracks.iter().filter(|row| row["user_id"] == "new-restored-account").count(), 2);
        assert!(tracks.iter().any(|row| row["id"] == "local-track"));
        assert_eq!(after.data["books"][0]["id"], "keep-book");

        // A corrupt music document must roll back the video write in the same transaction.
        let video_revision = catalog::load(&library).unwrap().revision;
        library.connect().unwrap().execute("UPDATE media_library_document SET body='broken'", []).unwrap();
        assert_eq!(restore_scraped_media(&library, &agg, &remapped).err().unwrap().code, "MEDIA_STORE_CORRUPT");
        assert_eq!(catalog::load(&library).unwrap().revision, video_revision);

        // Verify export round-trip for favorite folders.
        let (_, export_map) = export_sources_snapshot_with_map(&accounts).unwrap();
        let exported_folders = build_exported_favorite_folders(&restored_favorites, &export_map);
        assert_eq!(exported_folders.len(), 2);
        assert_eq!(exported_folders[0].is_drive_root, Some(true));
        assert_eq!(exported_folders[1].folder_id, "folder_123");
    }

    mod hex {
        pub fn encode_lower(bytes: &[u8]) -> String {
            bytes.iter().map(|b| format!("{b:02x}")).collect()
        }
    }
}
