//! Native integration. Constructors/actions run only in the real application, never fixtures.
use crate::settings::AppError;
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub(super) struct Awake {
    child: std::process::Child,
}
#[cfg(any(target_os = "macos", target_os = "linux"))]
impl Awake {
    pub fn start() -> Result<Self, AppError> {
        #[cfg(target_os = "macos")]
        let mut command = {
            let mut value = std::process::Command::new("/usr/bin/caffeinate");
            value.arg("-i");
            value
        };
        #[cfg(target_os = "linux")]
        let mut command = {
            let mut value = std::process::Command::new("/usr/bin/systemd-inhibit");
            value.args([
                "--what=sleep",
                "--who=BoxPlayer",
                "--why=File transfer in progress",
                "--mode=block",
                "/usr/bin/sleep",
                "infinity",
            ]);
            value
        };
        let child = command
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|_| {
                AppError::new("TRANSFER_POWER", "无法阻止系统休眠，请检查系统服务", true)
            })?;
        Ok(Self { child })
    }
}
#[cfg(any(target_os = "macos", target_os = "linux"))]
impl Drop for Awake {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
#[cfg(target_os = "windows")]
pub(super) struct Awake {
    stop: Option<std::sync::mpsc::Sender<()>>,
    thread: Option<std::thread::JoinHandle<()>>,
}
#[cfg(target_os = "windows")]
impl Awake {
    pub fn start() -> Result<Self, AppError> {
        #[link(name = "kernel32")]
        extern "system" {
            fn SetThreadExecutionState(flags: u32) -> u32;
        }
        let (tx, rx) = std::sync::mpsc::channel();
        let (ready, started) = std::sync::mpsc::channel();
        let thread = std::thread::spawn(move || {
            let ok = unsafe { SetThreadExecutionState(0x80000001) } != 0;
            let _ = ready.send(ok);
            if ok {
                let _ = rx.recv();
                unsafe { SetThreadExecutionState(0x80000000) };
            }
        });
        if !started.recv().unwrap_or(false) {
            let _ = thread.join();
            return Err(AppError::new("TRANSFER_POWER", "无法阻止系统休眠", true));
        }
        Ok(Self {
            stop: Some(tx),
            thread: Some(thread),
        })
    }
}
#[cfg(target_os = "windows")]
impl Drop for Awake {
    fn drop(&mut self) {
        self.stop.take();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}
/// Invoked only after the user-enabled, cancellable countdown; no fixture calls this action.
pub(super) async fn shutdown() -> Result<(), AppError> {
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut value = tokio::process::Command::new("/usr/bin/osascript");
        value.args(["-e", "tell application \"System Events\" to shut down"]);
        value
    };
    #[cfg(target_os = "linux")]
    let mut command = {
        let mut value = tokio::process::Command::new("/usr/bin/systemctl");
        value.arg("poweroff");
        value
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        let binary = std::path::PathBuf::from(
            std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()),
        )
        .join("System32/shutdown.exe");
        let mut value = tokio::process::Command::new(binary);
        value.args(["/s", "/t", "0"]);
        value.creation_flags(0x08000000);
        value
    };
    let status = command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .await
        .map_err(|_| AppError::new("TRANSFER_SHUTDOWN", "无法请求系统关机", true))?;
    if !status.success() {
        return Err(AppError::new(
            "TRANSFER_SHUTDOWN",
            "系统拒绝了关机请求，请检查系统授权",
            true,
        ));
    }
    Ok(())
}
