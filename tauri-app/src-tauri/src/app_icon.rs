use crate::settings::{AppError, AppIcon};
use tauri::AppHandle;
#[cfg(not(target_os = "macos"))]
use tauri::{image::Image, Manager};
#[cfg(target_os = "macos")]
use {
    objc2::{rc::Retained, AllocAnyThread, MainThreadMarker},
    objc2_app_kit::{NSApplication, NSImage},
    objc2_foundation::NSData,
};

#[cfg(target_os = "macos")]
const DEFAULT_ICON: &[u8] = include_bytes!("../icons/icon.icns");
#[cfg(not(target_os = "macos"))]
const DEFAULT_ICON: &[u8] = include_bytes!("../icons/32x32.png");

fn icon_bytes(icon: AppIcon) -> &'static [u8] {
    match icon {
        AppIcon::Default => DEFAULT_ICON,
        AppIcon::Light => include_bytes!("../../public/app-icons/light.png"),
        AppIcon::Dark => include_bytes!("../../public/app-icons/dark.png"),
        AppIcon::InvertedLight => include_bytes!("../../public/app-icons/inverted-light.png"),
        AppIcon::InvertedDark => include_bytes!("../../public/app-icons/inverted-dark.png"),
        AppIcon::DarkBlue => include_bytes!("../../public/app-icons/dark-blue.png"),
        AppIcon::DarkOrange => include_bytes!("../../public/app-icons/dark-orange.png"),
        AppIcon::DarkRed => include_bytes!("../../public/app-icons/dark-red.png"),
        AppIcon::DarkYellow => include_bytes!("../../public/app-icons/dark-yellow.png"),
        AppIcon::LightBlue => include_bytes!("../../public/app-icons/light-blue.png"),
        AppIcon::LightOrange => include_bytes!("../../public/app-icons/light-orange.png"),
        AppIcon::LightRed => include_bytes!("../../public/app-icons/light-red.png"),
        AppIcon::LightYellow => include_bytes!("../../public/app-icons/light-yellow.png"),
        AppIcon::InvertedDarkBlue => include_bytes!("../../public/app-icons/inverted-dark-blue.png"),
        AppIcon::InvertedDarkOrange => include_bytes!("../../public/app-icons/inverted-dark-orange.png"),
        AppIcon::InvertedDarkRed => include_bytes!("../../public/app-icons/inverted-dark-red.png"),
        AppIcon::InvertedDarkYellow => include_bytes!("../../public/app-icons/inverted-dark-yellow.png"),
        AppIcon::InvertedLightBlue => include_bytes!("../../public/app-icons/inverted-light-blue.png"),
        AppIcon::InvertedLightOrange => include_bytes!("../../public/app-icons/inverted-light-orange.png"),
        AppIcon::InvertedLightRed => include_bytes!("../../public/app-icons/inverted-light-red.png"),
        AppIcon::InvertedLightYellow => include_bytes!("../../public/app-icons/inverted-light-yellow.png"),
        AppIcon::AmberCinema => include_bytes!("../../public/app-icons/amber-cinema.png"),
        AppIcon::AuroraPrism => include_bytes!("../../public/app-icons/aurora-prism.png"),
        AppIcon::Vinyl => include_bytes!("../../public/app-icons/vinyl.png"),
        AppIcon::Celadon => include_bytes!("../../public/app-icons/celadon.png"),
        AppIcon::Porcelain => include_bytes!("../../public/app-icons/porcelain.png"),
    }
}

fn invalid_icon() -> AppError {
    AppError::new("APP_ICON_INVALID", "Unable to load the app icon", false)
}

pub struct PreparedIcon {
    #[cfg(target_os = "macos")]
    application: Retained<NSApplication>,
    #[cfg(target_os = "macos")]
    image: Retained<NSImage>,
    #[cfg(not(target_os = "macos"))]
    image: Image<'static>,
}

impl PreparedIcon {
    #[cfg(target_os = "macos")]
    pub fn new(icon: AppIcon) -> Result<Self, AppError> {
        let main_thread = MainThreadMarker::new().ok_or_else(|| {
            AppError::new("APP_ICON_THREAD", "Unable to change the Dock icon", true)
        })?;
        let data = NSData::with_bytes(icon_bytes(icon));
        let image = NSImage::initWithData(NSImage::alloc(), &data).ok_or_else(invalid_icon)?;
        Ok(Self {
            application: NSApplication::sharedApplication(main_thread),
            image,
        })
    }

    #[cfg(not(target_os = "macos"))]
    pub fn new(icon: AppIcon) -> Result<Self, AppError> {
        Ok(Self {
            image: Image::from_bytes(icon_bytes(icon)).map_err(|_| invalid_icon())?,
        })
    }

    #[cfg(target_os = "macos")]
    pub fn apply(&self, _app: &AppHandle) -> Result<(), AppError> {
        unsafe { self.application.setApplicationIconImage(Some(&self.image)) };
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    pub fn apply(&self, app: &AppHandle) -> Result<(), AppError> {
        let window = app.get_webview_window("main").ok_or_else(|| {
            AppError::new("APP_ICON_WINDOW", "Unable to find the BoxPlayer window", true)
        })?;
        window.set_icon(self.image.clone()).map_err(|_| {
            AppError::new("APP_ICON_WINDOW", "Unable to change the BoxPlayer window icon", true)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pro_icons_are_embedded_native_images() {
        for icon in [
            AppIcon::AmberCinema, AppIcon::AuroraPrism, AppIcon::Vinyl,
            AppIcon::Celadon, AppIcon::Porcelain,
        ] {
            assert!(icon.requires_pro());
            let image = tauri::image::Image::from_bytes(icon_bytes(icon)).unwrap();
            assert_eq!((image.width(), image.height()), (512, 512));
        }
    }
}
