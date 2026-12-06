use tauri::WebviewWindow;

use crate::settings::AppError;

#[tauri::command]
pub(crate) fn player_start_window_drag(window: WebviewWindow) -> Result<(), AppError> {
    if window.label() != "player" || window.is_fullscreen().map_err(|_| drag_error())? {
        return Ok(());
    }
    let player = window.clone();
    window.run_on_main_thread(move || {
        if drag(&player).is_err() {
            log::warn!("Unable to start playback window drag");
        }
    }).map_err(|_| drag_error())
}

fn drag_error() -> AppError {
    AppError::new("PLAYER_WINDOW_DRAG", "无法拖动播放窗口", true)
}

#[cfg(target_os = "linux")]
fn drag(window: &WebviewWindow) -> Result<(), AppError> {
    window.start_dragging().map_err(|_| drag_error())
}

#[cfg(target_os = "macos")]
fn drag(window: &WebviewWindow) -> Result<(), AppError> {
    use objc2_app_kit::{NSEvent, NSEventModifierFlags, NSEventType, NSWindow};

    if NSEvent::pressedMouseButtons() & 1 == 0 {
        return Ok(());
    }
    let pointer = window.ns_window().map_err(|_| drag_error())?;
    // WebKit IPC can arrive after AppKit has finished dispatching the original mouse-down.
    let window = unsafe { &*pointer.cast::<NSWindow>() };
    let location = window.convertPointFromScreen(NSEvent::mouseLocation());
    let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
        NSEventType::LeftMouseDown, location, NSEventModifierFlags::empty(), 0.0,
        window.windowNumber(), None, 0, 1, 1.0,
    ).ok_or_else(drag_error)?;
    window.performWindowDragWithEvent(&event);
    Ok(())
}

#[cfg(target_os = "windows")]
fn drag(window: &WebviewWindow) -> Result<(), AppError> {
    use windows_sys::Win32::{
        Foundation::POINT,
        UI::{
            Input::KeyboardAndMouse::{GetAsyncKeyState, ReleaseCapture, VK_LBUTTON},
            WindowsAndMessaging::{GetCursorPos, PostMessageW, HTCAPTION, WM_NCLBUTTONDOWN},
        },
    };
    let handle = window.hwnd().map_err(|_| drag_error())?.0;
    let mut position = POINT { x: 0, y: 0 };
    unsafe {
        if GetAsyncKeyState(i32::from(VK_LBUTTON)) >= 0 {
            return Ok(());
        }
        if GetCursorPos(&mut position) == 0 {
            return Err(drag_error());
        }
        ReleaseCapture();
        // WM_NCLBUTTONDOWN stores signed screen coordinates in the low and high words.
        let coordinates = u32::from(position.x as u16) | (u32::from(position.y as u16) << 16);
        if PostMessageW(handle, WM_NCLBUTTONDOWN, HTCAPTION as usize, coordinates as isize) == 0 {
            return Err(drag_error());
        }
    }
    Ok(())
}
