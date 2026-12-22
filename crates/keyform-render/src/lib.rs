//! Fast native Lottie rendering for Keyform.
//!
//! Renders single frames and contact sheets with dotlottie-rs (ThorVG),
//! the engine behind LottieFiles' official players. No browser needed.

mod font;
mod image;

use std::ffi::CString;
use std::fmt;
use std::sync::Once;

use dotlottie_rs::{ColorSpace, Player};

pub use image::{Background, Image};

/// What can go wrong while rendering.
#[derive(Debug)]
pub enum Error {
    /// The JSON could not be read, or a required Lottie field is missing.
    InvalidLottie(String),
    /// The player rejected the animation.
    LoadFailed,
    /// An option is out of range.
    InvalidOption(String),
    /// The renderer failed while drawing.
    RenderFailed(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::InvalidLottie(m) => write!(f, "invalid Lottie: {m}"),
            Error::LoadFailed => write!(f, "the Lottie player could not load this animation"),
            Error::InvalidOption(m) => write!(f, "invalid option: {m}"),
            Error::RenderFailed(m) => write!(f, "render failed: {m}"),
        }
    }
}

impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

/// The largest image to render, in pixels. A bigger one is almost certainly a
/// mistake, and would use gigabytes of memory.
const MAX_PIXELS: u64 = 200_000_000;

/// Size and timing read from the Lottie JSON.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Info {
    pub width: f32,
    pub height: f32,
    pub fps: f32,
    pub in_frame: f32,
    pub out_frame: f32,
}

impl Info {
    /// Length in seconds.
    pub fn duration(&self) -> f32 {
        (self.out_frame - self.in_frame) / self.fps
    }

    fn parse(json: &str) -> Result<Info> {
        let v: serde_json::Value =
            serde_json::from_str(json).map_err(|e| Error::InvalidLottie(e.to_string()))?;
        let field = |k: &str| -> Result<f32> {
            v.get(k)
                .and_then(|x| x.as_f64())
                .map(|x| x as f32)
                .ok_or_else(|| Error::InvalidLottie(format!("missing number \"{k}\"")))
        };
        let info = Info {
            width: field("w")?,
            height: field("h")?,
            fps: field("fr")?,
            in_frame: field("ip")?,
            out_frame: field("op")?,
        };
        if info.width <= 0.0
            || info.height <= 0.0
            || info.fps <= 0.0
            || info.out_frame <= info.in_frame
        {
            return Err(Error::InvalidLottie(
                "size, frame rate and frame range must be positive".into(),
            ));
        }
        Ok(info)
    }
}

/// Options shared by frames and contact sheets.
#[derive(Debug, Clone)]
pub struct FrameOptions {
    /// Width of each frame in pixels. Default: the animation's width.
    pub width: Option<u32>,
    /// Pixel density multiplier. Default 1.
    pub scale: f32,
    pub background: Background,
}

impl Default for FrameOptions {
    fn default() -> Self {
        FrameOptions {
            width: None,
            scale: 1.0,
            background: Background::Checker,
        }
    }
}

/// Options for a contact sheet: a grid of evenly spaced frames.
#[derive(Debug, Clone)]
pub struct SheetOptions {
    pub frame: FrameOptions,
    /// Number of frames. Default 8.
    pub count: usize,
    /// Start time in seconds. Default 0.
    pub from: Option<f32>,
    /// End time in seconds. Default: end of the animation.
    pub to: Option<f32>,
    /// Frames per row. Default 4.
    pub columns: usize,
    /// Print each frame's time under it. Default true.
    pub labels: bool,
}

impl Default for SheetOptions {
    fn default() -> Self {
        SheetOptions {
            frame: FrameOptions::default(),
            count: 8,
            from: None,
            to: None,
            columns: 4,
            labels: true,
        }
    }
}

/// Keep ThorVG running until the program ends. It shuts down when its last player
/// closes, which frees the memory of every thread that ever drew, while the other
/// threads still point to theirs and crash on their next frame.
fn keep_engine_running() {
    static STARTED: Once = Once::new();
    STARTED.call_once(|| std::mem::forget(Player::new()));
}

/// A loaded animation that renders frames at one fixed size.
pub struct Animation {
    player: Player,
    // The player draws into this buffer, so it must live as long as the player.
    buffer: Vec<u32>,
    width: u32,
    height: u32,
    info: Info,
    /// The frame currently in `buffer`, if any.
    drawn: Option<f32>,
}

impl Animation {
    /// Load Lottie JSON to render at `width` x `height` pixels.
    pub fn load(json: &str, width: u32, height: u32) -> Result<Animation> {
        let info = Info::parse(json)?;
        if width == 0 || height == 0 || width > 8192 || height > 8192 {
            return Err(Error::InvalidOption(format!(
                "frame size {width}x{height} must be between 1 and 8192"
            )));
        }
        let data =
            CString::new(json).map_err(|_| Error::InvalidLottie("contains a NUL byte".into()))?;
        keep_engine_running();
        let mut anim = Animation {
            player: Player::new(),
            buffer: vec![0; (width * height) as usize],
            width,
            height,
            info,
            drawn: None,
        };
        anim.player
            .set_sw_target(
                &mut anim.buffer,
                width,
                width,
                height,
                ColorSpace::ABGR8888S,
            )
            .map_err(|e| Error::RenderFailed(format!("{e:?}")))?;
        anim.player
            .load_animation_data(&data)
            .map_err(|_| Error::LoadFailed)?;
        // Loading draws the first frame.
        anim.drawn = Some(0.0);
        Ok(anim)
    }

    pub fn info(&self) -> Info {
        self.info
    }

    /// Render the frame at `seconds` and return a copy of it.
    pub fn frame_at(&mut self, seconds: f32) -> Result<Image> {
        if !seconds.is_finite() {
            return Err(Error::InvalidOption("time must be a finite number".into()));
        }
        let last = (self.player.total_frames() - 1.0).max(0.0);
        let frame = (seconds * self.info.fps).clamp(0.0, last);
        if self.drawn != Some(frame) {
            // The player reports an error when asked for the frame it already shows;
            // `drawn` avoids that case, so any error here is real.
            self.player
                .set_frame(frame)
                .map_err(|e| Error::RenderFailed(format!("set frame {frame}: {e:?}")))?;
            self.player
                .render()
                .map_err(|e| Error::RenderFailed(format!("frame {frame}: {e:?}")))?;
            self.drawn = Some(frame);
        }
        Ok(Image::from_abgr(self.width, self.height, &self.buffer))
    }
}

/// Pixel size of each frame for the given options.
fn frame_size(info: &Info, opts: &FrameOptions) -> Result<(u32, u32)> {
    if !(opts.scale > 0.0 && opts.scale <= 8.0) {
        return Err(Error::InvalidOption(
            "scale must be above 0 and at most 8".into(),
        ));
    }
    let css_w = opts.width.map(|w| w as f32).unwrap_or(info.width);
    let w = (css_w * opts.scale).round().max(1.0);
    let h = (w * info.height / info.width).round().max(1.0);
    Ok((w as u32, h as u32))
}

/// Render one frame at `seconds`.
pub fn render_frame(json: &str, seconds: f32, opts: &FrameOptions) -> Result<Image> {
    let info = Info::parse(json)?;
    let (w, h) = frame_size(&info, opts)?;
    let mut anim = Animation::load(json, w, h)?;
    let frame = anim.frame_at(seconds)?;
    Ok(frame.over(&opts.background))
}

/// The times a contact sheet shows: evenly spread, including both ends.
/// The last one sits one frame before the end, because a Lottie's
/// out point is not part of the animation.
pub fn sheet_times(info: &Info, opts: &SheetOptions) -> Vec<f32> {
    let count = opts.count.max(1);
    let duration = info.duration();
    let from = opts.from.unwrap_or(0.0).clamp(0.0, duration);
    let to = opts.to.unwrap_or(duration).clamp(from, duration);
    let last = (to - 1.0 / info.fps).max(from);
    (0..count)
        .map(|i| {
            if count == 1 {
                from
            } else {
                from + (last - from) * i as f32 / (count - 1) as f32
            }
        })
        .collect()
}

/// Render a grid of evenly spaced frames, with each frame's time under it.
pub fn contact_sheet(json: &str, opts: &SheetOptions) -> Result<Image> {
    let info = Info::parse(json)?;
    let (w, h) = frame_size(&info, &opts.frame)?;
    let columns = opts.columns.max(1);
    let count = opts.count.max(1);
    let rows = count.div_ceil(columns);
    let cols = columns.min(count);

    let s = opts.frame.scale;
    let pad = (12.0 * s).round() as u32;
    let label_scale = (2.0 * s).round().max(1.0) as u32;
    let label_h = if opts.labels {
        font::HEIGHT * label_scale + (6.0 * s).round() as u32
    } else {
        0
    };

    let span = |n: usize, each: u32| {
        (n as u64)
            .saturating_mul((each + pad) as u64)
            .saturating_add(pad as u64)
    };
    let sheet_w = span(cols, w);
    let sheet_h = span(rows, h + label_h);
    if sheet_w.saturating_mul(sheet_h) > MAX_PIXELS {
        return Err(Error::InvalidOption(format!(
            "a {sheet_w}x{sheet_h} contact sheet is too big; use fewer frames, or a smaller width or scale"
        )));
    }
    let (sheet_w, sheet_h) = (sheet_w as u32, sheet_h as u32);
    let mut sheet = Image::filled(sheet_w, sheet_h, [0xf9, 0xfa, 0xfb, 0xff]);

    let times = sheet_times(&info, opts);
    let mut anim = Animation::load(json, w, h)?;
    for (i, &t) in times.iter().enumerate() {
        let x = pad + (i % columns) as u32 * (w + pad);
        let y = pad + (i / columns) as u32 * (h + label_h + pad);
        let frame = anim.frame_at(t)?.over(&opts.frame.background);
        sheet.blit(&frame, x, y);
        if opts.labels {
            let text = format!("{t:.2}s");
            let tw = font::width(&text) * label_scale;
            let tx = x + w.saturating_sub(tw) / 2;
            font::draw(
                &mut sheet,
                &text,
                tx,
                y + h + (4.0 * s).round() as u32,
                label_scale,
                [0x37, 0x41, 0x51, 0xff],
            );
        }
    }
    Ok(sheet)
}
