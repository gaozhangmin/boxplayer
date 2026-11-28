//! Server ZIP adapters retain the original Dropbox/Box request and polling contract.
//! Only source identities persist. Authorization and generated ZIP links stay native.
use crate::{
    accounts::Account,
    commands::Backend,
    gateway::{Headers, HttpRequest, ResolvedMedia},
    settings::AppError,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Item {
    pub id: String,
    pub is_directory: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Spec {
    pub items: Vec<Item>,
    pub name: String,
}
fn fail() -> AppError {
    AppError::new("TRANSFER_ZIP", "ZIP 下载来源、文件或响应无效", false)
}
impl Spec {
    pub fn validate(&self, provider: &str) -> Result<(), AppError> {
        if !matches!(provider, "dropbox" | "box")
            || self.items.is_empty()
            || self.items.len() > 10000
            || self.name.is_empty()
            || self.name.len() > 255
            || self.name.contains(['/', '\\'])
            || self.name.chars().any(char::is_control)
            || !self.name.ends_with(".zip")
            || self
                .items
                .iter()
                .any(|item| item.id.is_empty() || item.id.len() > 4096)
            || provider == "dropbox" && (self.items.len() != 1 || !self.items[0].is_directory)
        {
            return Err(fail());
        }
        Ok(())
    }
}
fn trusted_box_url(value: &str) -> Result<String, AppError> {
    let url = url::Url::parse(value).map_err(|_| fail())?;
    let host = url.host_str().unwrap_or("");
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || !(host == "api.box.com" || host == "boxcloud.com" || host.ends_with(".boxcloud.com"))
    {
        return Err(fail());
    }
    Ok(url.into())
}
pub(crate) async fn resolve(
    backend: &Backend,
    account: &Account,
    task: &super::download::Task,
    spec: &Spec,
) -> Result<ResolvedMedia, AppError> {
    spec.validate(&account.provider_id)?;
    let mut headers: Headers;
    let url = if account.provider_id == "dropbox" {
        let mut request = HttpRequest {
            request_id: uuid::Uuid::new_v4().to_string(),
            provider_id: account.provider_id.clone(),
            account_id: account.id.clone(),
            method: "GET".into(),
            url: "https://content.dropboxapi.com/2/files/download_zip".into(),
            headers: Headers::new(),
            body: None,
            timeout_ms: None,
            proxy: None,
        };
        backend.accounts.authorize(&mut request)?;
        headers = request.headers;
        headers.insert(
            "Dropbox-API-Arg".into(),
            json!({"path":spec.items[0].id}).to_string(),
        );
        request.url
    } else {
        let request=HttpRequest{request_id:uuid::Uuid::new_v4().to_string(),provider_id:account.provider_id.clone(),account_id:account.id.clone(),method:"POST".into(),url:"https://api.box.com/2.0/zip_downloads".into(),headers:Headers::from([("content-type".into(),"application/json".into())]),body:Some(serde_json::to_vec(&json!({"items":spec.items.iter().map(|item|json!({"id":item.id,"type":if item.is_directory{"folder"}else{"file"}})).collect::<Vec<_>>(),"download_file_name":spec.name})).map_err(|_|fail())?),timeout_ms:Some(120000),proxy:None};
        let response = backend.request(request).await?;
        if !(200..300).contains(&response.status) {
            return Err(fail());
        }
        let zip: serde_json::Value = serde_json::from_slice(&response.body).map_err(|_| fail())?;
        let status = trusted_box_url(zip["status_url"].as_str().ok_or_else(fail)?)?;
        let fallback = trusted_box_url(zip["download_url"].as_str().ok_or_else(fail)?)?;
        let credential = backend.accounts.credentials(&account.id)?;
        headers = credential
            .headers
            .into_iter()
            .filter(|(name, _)| name.eq_ignore_ascii_case("authorization"))
            .collect();
        let mut result = None;
        for _ in 0..120 {
            let response = backend
                .gateway
                .request(HttpRequest {
                    request_id: uuid::Uuid::new_v4().to_string(),
                    provider_id: String::new(),
                    account_id: account.id.clone(),
                    method: "GET".into(),
                    url: status.clone(),
                    headers: headers.clone(),
                    body: None,
                    timeout_ms: Some(30000),
                    proxy: None,
                })
                .await?;
            if !(200..300).contains(&response.status) {
                return Err(fail());
            }
            let value: serde_json::Value =
                serde_json::from_slice(&response.body).map_err(|_| fail())?;
            match value["state"].as_str() {
                Some("succeeded") => {
                    result = Some(trusted_box_url(
                        value["download_url"].as_str().unwrap_or(&fallback),
                    )?);
                    break;
                }
                Some("failed") => return Err(fail()),
                _ => tokio::time::sleep(std::time::Duration::from_secs(1)).await,
            }
        }
        result.ok_or_else(|| {
            AppError::new("TRANSFER_ZIP_TIMEOUT", "Box ZIP 创建超时，请重试任务", true)
        })?
    };
    Ok(ResolvedMedia {
        schema_version: 1,
        source_id: task.source_id.clone(),
        account_id: task.account_id.clone(),
        file_id: task.file_id.clone(),
        url,
        headers,
        expires_at: None,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_original_zip_boundaries_and_rejects_untrusted_status_hosts() {
        let mut spec = Spec {
            items: vec![Item {
                id: "folder".into(),
                is_directory: true,
            }],
            name: "Folder.zip".into(),
        };
        assert!(spec.validate("dropbox").is_ok());
        spec.items.push(Item {
            id: "file".into(),
            is_directory: false,
        });
        assert!(spec.validate("dropbox").is_err());
        assert!(spec.validate("box").is_ok());
        assert!(spec.validate("google").is_err());
        for value in [
            "https://api.box.com/2.0/status",
            "https://dl.boxcloud.com/status",
        ] {
            assert!(trusted_box_url(value).is_ok())
        }
        for value in [
            "https://api.box.com.evil.test/status",
            "http://api.box.com/status",
            "https://token@api.box.com/status",
        ] {
            assert!(trusted_box_url(value).is_err())
        }
    }
}
