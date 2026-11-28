//! M6 native transfer core. Provider/UI adapters are connected separately.
//! Durable records contain identities and progress, never resolved URLs or headers.
pub(crate) mod download;
pub(crate) mod limits;
pub(crate) mod runtime;
mod segments;
mod system;
pub(crate) mod upload;

pub(crate) mod zip;

/// Presentation-only changes such as renaming an account must not invalidate a transfer.
pub(crate) fn account_identity(
    account: &crate::accounts::Account,
) -> Result<String, crate::settings::AppError> {
    serde_json::to_string(&(
        &account.id,
        &account.provider_id,
        &account.user_id,
        &account.device_id,
        &account.base_url,
        &account.auth_origins,
    ))
    .map_err(download::disk)
}
pub(crate) fn identity_matches(value: &str, account: &crate::accounts::Account) -> bool {
    account_identity(account).is_ok_and(|expected| {
        value == expected
            || serde_json::from_str::<crate::accounts::Account>(value)
                .ok()
                .and_then(|previous| account_identity(&previous).ok())
                .as_ref()
                == Some(&expected)
    })
}

#[cfg(test)]
mod identity_tests {
    use super::*;
    #[test]
    fn rename_preserves_identity_but_replacing_the_remote_account_does_not() {
        let mut account = crate::accounts::Account {
            id: "account".into(),
            provider_id: "google".into(),
            name: "Before".into(),
            base_url: String::new(),
            auth_origins: vec!["https://www.googleapis.com".into()],
            user_id: "subject".into(),
            device_id: String::new(),
        };
        let current = account_identity(&account).unwrap();
        let legacy = serde_json::to_string(&account).unwrap();
        account.name = "After".into();
        assert!(identity_matches(&current, &account));
        assert!(identity_matches(&legacy, &account));
        account.user_id = "different".into();
        assert!(!identity_matches(&current, &account));
        assert!(!identity_matches(&legacy, &account));
    }
}
