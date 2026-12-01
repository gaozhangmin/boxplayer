// Copy only application registration keys into ignored build output. Never read user accounts.
fn main() {
    // App builds inject registration through tauri.mjs. Direct Cargo tests may omit it.
    let mut config = serde_json::Map::new();
    for key in [
        "ALIYUN_APP_ID",
        "ALIYUN_APP_SECRET",
        "BAIDU_APP_ID",
        "BAIDU_APP_SECRET",
        "BAIDU_PCS_APP_ID",
        "CLOUD123_APP_ID",
        "CLOUD123_APP_SECRET",
        "DRIVE115_APP_ID",
        "DRIVE115_APP_SECRET",
        "ONEDRIVE_CLIENT_ID",
        "GOOGLE_CLIENT_ID",
        "GOOGLE_CLIENT_SECRET",
        "DROPBOX_APP_KEY",
        "DROPBOX_APP_SECRET",
        "BOX_CLIENT_ID",
        "BOX_CLIENT_SECRET",
        "GUANGYA_CLIENT_ID",
        "CLOUD189_APP_ID",
        "PIKPAK_CLIENT_ID",
        "PIKPAK_CLIENT_SECRET",
        "BOXPLAYER_SITE_URL",
        "TRAKT_CLIENT_ID", "SUBTITLE_DOWNLOAD_API_KEY", "SUBTITLE_SEARCH_API_KEY",
    ] {
        let env_key = format!("BOXPLAYER_{}", key);
        println!("cargo:rerun-if-env-changed={}", env_key);
        let value = std::env::var(&env_key).unwrap_or_default();
        config.insert(key.into(), value.into());
    }
    let output =
        std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("provider-config.json");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    use std::io::Write;
    options
        .open(output)
        .expect("Unable to create private provider build config")
        .write_all(&serde_json::to_vec(&config).unwrap())
        .expect("Unable to write provider build config");
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if target_os == "windows" && target_env == "msvc" {
        let manifest_path = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap())
            .join("windows-app-manifest.xml");
        std::fs::write(
            &manifest_path,
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*"
      />
    </dependentAssembly>
  </dependency>
</assembly>
"#,
        )
        .expect("Unable to write Windows application manifest");
        let attrs = tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        if let Err(error) = tauri_build::try_build(attrs) {
            panic!("{error:#}");
        }
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest_path.display());
    } else {
        tauri_build::build();
    }
}
