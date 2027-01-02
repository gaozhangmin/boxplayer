use super::VideoOutput;
use crate::settings::AppError;
use gtk::{cairo, glib, prelude::*};
use libloading::Library;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use std::{
    cell::RefCell,
    ffi::{c_int, c_void},
    mem, ptr,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

const SURFACE_DATA: &str = "boxplayer-gtk-video-surface";
fn output_size((w, h): (u32, u32), wayland: bool) -> (u32, u32) {
    let (max_w, max_h) = if wayland {
        (3840., 2160.)
    } else {
        (1920., 1080.)
    };
    let scale = (max_w / f64::from(w)).min(max_h / f64::from(h)).min(1.);
    let fit = |v| (f64::from(v) * scale).round().max(1.) as u32;
    (fit(w), fit(h))
}

#[derive(Default)]
struct Frame {
    size: (u32, u32),
    stride: usize,
    offset: usize,
    buffer: Vec<u8>,
}

impl Frame {
    fn prepare(&mut self, size: (u32, u32)) {
        self.size = size;
        self.stride = (size.0 as usize * 4).next_multiple_of(64);
        self.buffer.resize(self.stride * size.1 as usize + 63, 0);
        self.offset = self.buffer.as_ptr().align_offset(64);
    }
}

#[derive(Default)]
struct Surface {
    frame: Mutex<Frame>,
    changed: AtomicBool,
}

pub(super) struct Target {
    pub(super) wayland: bool,
    surface: Arc<Surface>,
    size: (u32, u32),
}

pub(super) fn target(window: &tauri::WebviewWindow) -> Result<VideoOutput, AppError> {
    let handle = window.window_handle().map_err(|_| unavailable())?;
    match handle.as_raw() {
        RawWindowHandle::Wayland(_) | RawWindowHandle::Xlib(_) | RawWindowHandle::Xcb(_) => {
            let size = window.inner_size().map_err(|_| unavailable())?;
            Ok(VideoOutput::Software(Target {
                wayland: matches!(handle.as_raw(), RawWindowHandle::Wayland(_)),
                surface: install_surface(window)?,
                size: (size.width, size.height),
            }))
        }
        _ => Err(unavailable()),
    }
}

fn unavailable() -> AppError {
    AppError::new("RENDER_PLATFORM", "无法初始化 Linux 视频渲染窗口", true)
}

fn install_surface(window: &tauri::WebviewWindow) -> Result<Arc<Surface>, AppError> {
    let native = window.gtk_window().map_err(|_| unavailable())?;
    let webview = window.default_vbox().map_err(|_| unavailable())?;
    // The GTK objects and their private data are accessed only on the main thread.
    if let Some(surface) = unsafe { native.data::<Arc<Surface>>(SURFACE_DATA) } {
        return Ok(unsafe { surface.as_ref() }.clone());
    }

    let surface = Arc::new(Surface::default());
    let area = gtk::DrawingArea::new();
    let overlay = gtk::Overlay::new();
    native.remove(&webview);
    overlay.add(&area);
    overlay.add_overlay(&webview);
    native.add(&overlay);
    area.show();
    overlay.show();

    let draw_surface = surface.clone();
    let image = RefCell::new(None);
    area.connect_draw(move |area, context| {
        if let Err(error) = draw_frame(&draw_surface, &image, area, context) {
            log::debug!("Unable to paint the GTK video surface: {error}");
        }
        glib::Propagation::Proceed
    });
    let tick_surface = surface.clone();
    area.add_tick_callback(move |area, _| {
        if tick_surface.changed.swap(false, Ordering::AcqRel) {
            area.queue_draw();
        }
        glib::ControlFlow::Continue
    });
    unsafe { native.set_data(SURFACE_DATA, surface.clone()) };
    Ok(surface)
}

fn draw_frame(
    surface: &Surface,
    image: &RefCell<Option<cairo::ImageSurface>>,
    area: &gtk::DrawingArea,
    context: &cairo::Context,
) -> Result<(), cairo::Error> {
    let frame = surface.frame.lock().unwrap();
    if frame.buffer.is_empty() {
        return Ok(());
    }
    let (width, height) = (frame.size.0 as i32, frame.size.1 as i32);
    let mut image = image.borrow_mut();
    if image
        .as_ref()
        .is_none_or(|old| (old.width(), old.height()) != (width, height))
    {
        *image = Some(cairo::ImageSurface::create(
            cairo::Format::Rgb24,
            width,
            height,
        )?);
    }
    let image = image.as_mut().unwrap();
    let row_bytes = width as usize * 4;
    let image_stride = image.stride() as usize;
    {
        let Ok(mut pixels) = image.data() else {
            return Ok(());
        };
        for (dst, src) in pixels
            .chunks_exact_mut(image_stride)
            .zip(frame.buffer[frame.offset..].chunks_exact(frame.stride))
        {
            dst[..row_bytes].copy_from_slice(&src[..row_bytes]);
        }
    }
    drop(frame);

    context.save()?;
    context.scale(
        f64::from(area.allocated_width()) / f64::from(width),
        f64::from(area.allocated_height()) / f64::from(height),
    );
    let painted = context
        .set_source_surface(&*image, 0.0, 0.0)
        .and_then(|_| context.paint());
    let restored = context.restore();
    painted.and(restored)
}

// libmpv render.h v0.41: the software context is owned by the playback worker.
#[repr(C)]
struct RenderParam {
    kind: c_int,
    value: *mut c_void,
}

impl RenderParam {
    const END: Self = Self {
        kind: 0,
        value: ptr::null_mut(),
    };

    fn new<T>(kind: c_int, value: *const T) -> Self {
        Self {
            kind,
            value: value.cast_mut().cast(),
        }
    }
}

type Create = unsafe extern "C" fn(*mut *mut c_void, *mut c_void, *mut RenderParam) -> c_int;
type Update = unsafe extern "C" fn(*mut c_void) -> u64;
type Render = unsafe extern "C" fn(*mut c_void, *mut RenderParam) -> c_int;
type Free = unsafe extern "C" fn(*mut c_void);

pub(super) struct Renderer {
    context: *mut c_void,
    update: Update,
    render: Render,
    free: Free,
    target: Target,
    frame: Frame,
    resized: bool,
}

impl Renderer {
    pub(super) fn new(
        library: &Library,
        mpv: *mut c_void,
        target: Target,
    ) -> Result<Self, AppError> {
        unsafe {
            let create: Create = *library
                .get(b"mpv_render_context_create\0")
                .map_err(|_| unavailable())?;
            let update: Update = *library
                .get(b"mpv_render_context_update\0")
                .map_err(|_| unavailable())?;
            let render: Render = *library
                .get(b"mpv_render_context_render\0")
                .map_err(|_| unavailable())?;
            let free: Free = *library
                .get(b"mpv_render_context_free\0")
                .map_err(|_| unavailable())?;
            let mut context = ptr::null_mut();
            let mut params = [RenderParam::new(1, c"sw".as_ptr()), RenderParam::END];
            if create(&mut context, mpv, params.as_mut_ptr()) < 0 || context.is_null() {
                return Err(unavailable());
            }
            Ok(Self {
                context,
                update,
                render,
                free,
                target,
                frame: Frame::default(),
                resized: true,
            })
        }
    }

    pub(super) fn resize(&mut self, width: u32, height: u32) {
        if width > 0 && height > 0 && self.target.size != (width, height) {
            self.target.size = (width, height);
            self.resized = true;
        }
    }

    pub(super) fn update(&mut self) {
        let changed = unsafe { (self.update)(self.context) } & 1 != 0;
        if !changed && !self.resized {
            return;
        }
        let (width, height) = self.target.size;
        if width == 0 || height == 0 {
            return;
        }
        // Cap the CPU conversion cost while retaining the viewport's aspect ratio.
        let size = output_size(self.target.size, self.target.wayland);
        self.frame.prepare(size);
        let size = [size.0 as c_int, size.1 as c_int];
        #[cfg(target_endian = "little")]
        let format = c"bgr0";
        #[cfg(target_endian = "big")]
        let format = c"0rgb";
        let pointer = self.frame.buffer[self.frame.offset..].as_mut_ptr();
        let mut params = [
            RenderParam::new(17, size.as_ptr()),
            RenderParam::new(18, format.as_ptr()),
            RenderParam::new(19, &self.frame.stride),
            RenderParam::new(20, pointer),
            RenderParam::END,
        ];
        self.resized = false;
        if unsafe { (self.render)(self.context, params.as_mut_ptr()) } >= 0 {
            mem::swap(
                &mut self.frame,
                &mut self.target.surface.frame.lock().unwrap(),
            );
            self.target.surface.changed.store(true, Ordering::Release);
        }
    }
}

impl Drop for Renderer {
    fn drop(&mut self) {
        unsafe { (self.free)(self.context) };
        *self.target.surface.frame.lock().unwrap() = Frame::default();
        self.target.surface.changed.store(true, Ordering::Release);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn gtk_video_size_respects_backend_and_aspect_ratio() {
        use super::output_size;
        assert_eq!(output_size((3840, 2160), true), (3840, 2160));
        assert_eq!(output_size((3840, 2160), false), (1920, 1080));
        assert_eq!(output_size((7680, 3200), true), (3840, 1600));
        assert_eq!(output_size((800, 600), true), (800, 600));
    }
}
