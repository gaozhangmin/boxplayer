use crate::settings::{AppError, AppIcon};
use objc2::{rc::Retained, AllocAnyThread, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSImage};
use objc2_foundation::NSData;

pub struct PreparedIcon {
    application: Retained<NSApplication>,
    image: Retained<NSImage>,
}

impl PreparedIcon {
    pub fn new(icon: AppIcon) -> Result<Self, AppError> {
        let main_thread = MainThreadMarker::new().ok_or_else(|| {
            AppError::new("APP_ICON_THREAD", "Unable to change the Dock icon", true)
        })?;
        let bytes: &[u8] = match icon {
            AppIcon::Default => include_bytes!("../icons/icon.icns"),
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
        };
        let data = NSData::with_bytes(bytes);
        let image = NSImage::initWithData(NSImage::alloc(), &data).ok_or_else(|| {
            AppError::new("APP_ICON_INVALID", "Unable to load the Dock icon", false)
        })?;
        Ok(Self {
            application: NSApplication::sharedApplication(main_thread),
            image,
        })
    }

    pub fn apply(self) {
        // Prepared on the main thread and held locally through the settings commit.
        unsafe { self.application.setApplicationIconImage(Some(&self.image)) };
    }
}
