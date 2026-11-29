//! Cross-platform E2EE account cloud sync (`boxplayer-account-sync-v1`).
use crate::{
    accounts::{Account, Accounts, Credentials},
    gateway::{Gateway, Headers, HttpRequest},
    settings::AppError,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM},
    agreement::{self, EphemeralPrivateKey, UnparsedPublicKey, X25519},
    hkdf::{Algorithm, KeyType, Salt, HKDF_SHA256},
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub const SYNC_SCHEMA_VERSION: u32 = 1;
const RECOVERY_SALT: &[u8] = b"boxplayer-sync-recovery-v1";
const TRANSFER_SALT: &[u8] = b"boxplayer-dek-transfer-v1";
const CHUNK_MAGIC: &[u8; 4] = b"BPS1";
const LOCAL_DEK_SLOT: &str = "boxplayer-account-sync-dek-v1";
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
pub struct LocalDekRecord {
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

pub fn save_local_dek(accounts: &Accounts, dek: &[u8; 32], key_version: u32) -> Result<(), AppError> {
    let record = LocalDekRecord {
        dek_b64u: URL_SAFE_NO_PAD.encode(dek),
        key_version,
    };
    let encoded = serde_json::to_string(&record)
        .map_err(|_| sync_err("SYNC_VAULT", "无法编码同步密钥", false))?;
    accounts.write_vault_secret(LOCAL_DEK_SLOT, &encoded)
}

pub fn load_local_dek(accounts: &Accounts) -> Result<Option<UnwrappedDek>, AppError> {
    let raw = match accounts.read_vault_secret(LOCAL_DEK_SLOT) {
        Ok(val) => val,
        Err(_) => return Ok(None),
    };
    let record: LocalDekRecord = serde_json::from_str(&raw)
        .map_err(|_| sync_err("SYNC_VAULT", "本地同步密钥已损坏", false))?;
    Ok(Some(UnwrappedDek {
        dek: decode_fixed_32(&record.dek_b64u)?,
        key_version: record.key_version,
    }))
}

pub fn clear_local_dek(accounts: &Accounts) -> Result<(), AppError> {
    accounts.remove_vault_secret(LOCAL_DEK_SLOT)
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncedSourceRecord {
    pub account: Account,
    pub credentials: Credentials,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalSourcesSnapshot {
    pub schema_version: u32,
    pub device_platform: String,
    pub cloud_drives: Vec<SyncedSourceRecord>,
    pub media_servers: Vec<SyncedSourceRecord>,
    pub network_shares: Vec<SyncedSourceRecord>,
}

fn is_media_server_provider(provider_id: &str) -> bool {
    matches!(provider_id, "emby" | "jellyfin" | "plex")
}

fn is_network_share_provider(provider_id: &str) -> bool {
    matches!(provider_id, "smb" | "nfs" | "ftp" | "webdav" | "alist")
}

pub fn export_sources_snapshot(accounts: &Accounts) -> Result<CanonicalSourcesSnapshot, AppError> {
    let mut cloud_drives = Vec::new();
    let mut media_servers = Vec::new();
    let mut network_shares = Vec::new();

    for mut account in accounts.list()? {
        if account.provider_id == "boxplayer" || account.provider_id == "local" {
            continue;
        }
        let credentials = accounts.credentials(&account.id)?;
        // Canonical snapshot strips local DB row ID and device_id.
        account.id = String::new();
        if is_media_server_provider(&account.provider_id) {
            account.device_id = String::new();
        }
        let record = SyncedSourceRecord {
            account,
            credentials,
        };
        if is_media_server_provider(&record.account.provider_id) {
            media_servers.push(record);
        } else if is_network_share_provider(&record.account.provider_id) {
            network_shares.push(record);
        } else {
            cloud_drives.push(record);
        }
    }

    Ok(CanonicalSourcesSnapshot {
        schema_version: SYNC_SCHEMA_VERSION,
        device_platform: std::env::consts::OS.into(),
        cloud_drives,
        media_servers,
        network_shares,
    })
}

pub fn import_sources_snapshot(
    accounts: &Accounts,
    snapshot: &CanonicalSourcesSnapshot,
) -> Result<usize, AppError> {
    if snapshot.schema_version != SYNC_SCHEMA_VERSION {
        return Err(sync_err("SYNC_SCHEMA", "不支持的同步来源格式版本", false));
    }
    let existing = accounts.list()?;
    for account in existing {
        if account.provider_id != "boxplayer" && account.provider_id != "local" {
            accounts.remove(&account.id)?;
        }
    }

    let mut restored = 0usize;
    for item in snapshot
        .cloud_drives
        .iter()
        .chain(snapshot.media_servers.iter())
        .chain(snapshot.network_shares.iter())
    {
        let mut account = item.account.clone();
        account.id = String::new();
        if is_media_server_provider(&account.provider_id) {
            account.device_id = uuid::Uuid::new_v4().to_string();
        }
        accounts.save_login(account, item.credentials.clone())?;
        restored += 1;
    }
    Ok(restored)
}

pub async fn upload_overwrite_at(
    gateway: &Arc<Gateway>,
    accounts: &Accounts,
    site: &str,
    bearer_token: &str,
    user_id: &str,
    expected_revision: u64,
    recovery_key: &[u8; 32],
) -> Result<Value, AppError> {
    let dek_record = match load_local_dek(accounts)? {
        Some(existing) => existing,
        None => {
            let fresh = generate_dek()?;
            save_local_dek(accounts, &fresh, 1)?;
            UnwrappedDek {
                dek: fresh,
                key_version: 1,
            }
        }
    };

    let snapshot = export_sources_snapshot(accounts)?;
    let source_count =
        snapshot.cloud_drives.len() + snapshot.media_servers.len() + snapshot.network_shares.len();
    let plain = serde_json::to_vec(&snapshot)
        .map_err(|_| sync_err("SYNC_SERIALIZE", "无法序列化来源快照", false))?;

    // Client selects a fresh UUID v4 snapshotId before encrypting chunks so BPS1 AAD
    // binds the exact snapshotId and prepare/commit share identical sha256 + cipherBytes.
    let snapshot_id = uuid::Uuid::new_v4().to_string();
    let wire = encrypt_chunk_bps1(
        &dek_record.dek,
        user_id,
        &snapshot_id,
        "sources.enc",
        0,
        SYNC_SCHEMA_VERSION,
        &plain,
    )?;
    let wire_sha = sha256_hex(&wire);

    let prepare_req = json!({
        "snapshotId": snapshot_id,
        "expectedRevision": expected_revision,
        "schemaVersion": SYNC_SCHEMA_VERSION,
        "keyVersion": dek_record.key_version,
        "devicePlatform": std::env::consts::OS,
        "sourceCount": source_count,
        "mediaWorkCount": 0,
        "chunks": [{
            "chunkName": "sources.enc",
            "chunkIndex": 0,
            "sha256": wire_sha,
            "cipherBytes": wire.len()
        }]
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
    let returned_snapshot_id = prep_data["snapshotId"]
        .as_str()
        .ok_or_else(|| sync_err("SYNC_PREPARE", "同步服务未返回快照标识", true))?;
    if !returned_snapshot_id.eq_ignore_ascii_case(&snapshot_id) {
        return Err(sync_err("SYNC_PREPARE", "同步服务返回的快照标识不匹配", true));
    }
    let upload_url = prep_data["uploads"][0]["uploadUrl"]
        .as_str()
        .ok_or_else(|| sync_err("SYNC_PREPARE", "同步服务未返回上传地址", true))?;

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| sync_err("SYNC_UPLOAD", "无法建立上传客户端", true))?;
    let put_resp = client
        .put(upload_url)
        .body(wire.clone())
        .send()
        .await
        .map_err(|_| sync_err("SYNC_UPLOAD", "分片上传失败", true))?;
    if !put_resp.status().is_success() {
        return Err(sync_err("SYNC_UPLOAD", "分片上传被存储服务拒绝", true));
    }

    let wrapped_rec = wrap_dek_with_recovery_key(
        recovery_key,
        &dek_record.dek,
        user_id,
        dek_record.key_version,
    )?;
    let manifest = json!({
        "schemaVersion": SYNC_SCHEMA_VERSION,
        "keyVersion": dek_record.key_version,
        "wrappedDekByRecoveryKey": wrapped_rec,
        "chunks": [{
            "chunkName": "sources.enc",
            "chunkIndex": 0,
            "sha256": wire_sha,
            "cipherBytes": wire.len()
        }]
    });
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
    Ok(commit_data)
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

        let exported = export_sources_snapshot(&source_accounts).unwrap();
        assert_eq!(exported.cloud_drives.len(), 1);
        assert_eq!(exported.media_servers.len(), 1);
        assert_eq!(exported.media_servers[0].account.device_id, "");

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
        assert_eq!(restored_count, 2);
        let list = target_accounts.list().unwrap();
        assert_eq!(list.len(), 3);
        let restored_emby = list.iter().find(|a| a.provider_id == "emby").unwrap();
        assert!(!restored_emby.device_id.is_empty());
        assert_ne!(restored_emby.device_id, "old-device-id");
        assert!(list.iter().any(|a| a.provider_id == "boxplayer" && a.name == "target@example.com"));
        save_local_dek(&target_accounts, &dek, 1).unwrap();
        assert_eq!(load_local_dek(&target_accounts).unwrap().unwrap().dek, dek);
    }

    mod hex {
        pub fn encode_lower(bytes: &[u8]) -> String {
            bytes.iter().map(|b| format!("{b:02x}")).collect()
        }
    }
}
