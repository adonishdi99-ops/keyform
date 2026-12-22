use std::io::Write;

/// What goes behind transparent pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Background {
    /// Keep transparency.
    None,
    /// A light gray checkerboard, so transparent areas are visible.
    Checker,
    /// A solid color, RGBA.
    Color([u8; 4]),
}

impl Background {
    /// Parse "none", "checker", or a hex color like "#fff" or "#112233".
    pub fn parse(s: &str) -> Option<Background> {
        match s {
            "none" | "transparent" => Some(Background::None),
            "checker" => Some(Background::Checker),
            hex => {
                let h = hex.strip_prefix('#')?;
                let h: String = match h.len() {
                    3 | 4 => h.chars().flat_map(|c| [c, c]).collect(),
                    6 | 8 => h.to_string(),
                    _ => return None,
                };
                let ch = |i: usize| u8::from_str_radix(h.get(i..i + 2)?, 16).ok();
                Some(Background::Color([
                    ch(0)?,
                    ch(2)?,
                    ch(4)?,
                    if h.len() == 8 { ch(6)? } else { 255 },
                ]))
            }
        }
    }
}

/// An RGBA image, 8 bits per channel, straight (not premultiplied) alpha.
#[derive(Debug, Clone, PartialEq)]
pub struct Image {
    pub width: u32,
    pub height: u32,
    /// Row-major RGBA bytes.
    pub pixels: Vec<u8>,
}

impl Image {
    pub fn filled(width: u32, height: u32, rgba: [u8; 4]) -> Image {
        Image {
            width,
            height,
            pixels: rgba.repeat(width as usize * height as usize),
        }
    }

    /// From ThorVG's ABGR8888 buffer: on little-endian machines each u32 is R, G, B, A in memory.
    pub(crate) fn from_abgr(width: u32, height: u32, buffer: &[u32]) -> Image {
        let pixels = buffer.iter().flat_map(|p| p.to_le_bytes()).collect();
        Image {
            width,
            height,
            pixels,
        }
    }

    /// Where a pixel's bytes start.
    fn index(&self, x: u32, y: u32) -> usize {
        (y as usize * self.width as usize + x as usize) * 4
    }

    pub fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        let i = self.index(x, y);
        [
            self.pixels[i],
            self.pixels[i + 1],
            self.pixels[i + 2],
            self.pixels[i + 3],
        ]
    }

    pub fn set_pixel(&mut self, x: u32, y: u32, rgba: [u8; 4]) {
        if x < self.width && y < self.height {
            let i = self.index(x, y);
            self.pixels[i..i + 4].copy_from_slice(&rgba);
        }
    }

    /// This image composited over a background.
    pub fn over(&self, bg: &Background) -> Image {
        if *bg == Background::None {
            return self.clone();
        }
        let mut out = self.clone();
        let cell = 8;
        for y in 0..self.height {
            for x in 0..self.width {
                let under = match bg {
                    Background::Color(c) => *c,
                    _ => {
                        if ((x / cell) + (y / cell)) % 2 == 0 {
                            [0xe5, 0xe7, 0xeb, 0xff]
                        } else {
                            [0xff, 0xff, 0xff, 0xff]
                        }
                    }
                };
                out.set_pixel(x, y, blend(self.pixel(x, y), under));
            }
        }
        out
    }

    /// Copy `src` onto this image at (x, y). `src` must be opaque or already composited.
    pub fn blit(&mut self, src: &Image, x: u32, y: u32) {
        for sy in 0..src.height {
            let dy = y + sy;
            if dy >= self.height {
                break;
            }
            let w = src.width.min(self.width.saturating_sub(x));
            let s = src.index(0, sy);
            let d = self.index(x, dy);
            let n = w as usize * 4;
            self.pixels[d..d + n].copy_from_slice(&src.pixels[s..s + n]);
        }
    }

    /// Encode as PNG.
    pub fn write_png<W: Write>(&self, out: W) -> Result<(), png::EncodingError> {
        let mut enc = png::Encoder::new(out, self.width, self.height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        enc.write_header()?.write_image_data(&self.pixels)
    }

    pub fn to_png(&self) -> Vec<u8> {
        let mut buf = Vec::new();
        self.write_png(&mut buf)
            .expect("writing PNG to memory cannot fail");
        buf
    }
}

/// Straight-alpha "source over" blend.
fn blend(src: [u8; 4], dst: [u8; 4]) -> [u8; 4] {
    let sa = src[3] as f32 / 255.0;
    let da = dst[3] as f32 / 255.0;
    let oa = sa + da * (1.0 - sa);
    if oa <= 0.0 {
        return [0, 0, 0, 0];
    }
    let ch = |i: usize| ((src[i] as f32 * sa + dst[i] as f32 * da * (1.0 - sa)) / oa).round() as u8;
    [ch(0), ch(1), ch(2), (oa * 255.0).round() as u8]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_backgrounds() {
        assert_eq!(Background::parse("none"), Some(Background::None));
        assert_eq!(
            Background::parse("#fff"),
            Some(Background::Color([255, 255, 255, 255]))
        );
        assert_eq!(
            Background::parse("#11223380"),
            Some(Background::Color([0x11, 0x22, 0x33, 0x80]))
        );
        assert_eq!(Background::parse("red"), None);
        assert_eq!(Background::parse("#12345"), None);
    }

    #[test]
    fn blends() {
        assert_eq!(blend([255, 0, 0, 255], [0, 0, 255, 255]), [255, 0, 0, 255]);
        assert_eq!(blend([255, 0, 0, 0], [0, 0, 255, 255]), [0, 0, 255, 255]);
        assert_eq!(
            blend([255, 0, 0, 128], [0, 0, 255, 255]),
            [128, 0, 127, 255]
        );
    }
}
