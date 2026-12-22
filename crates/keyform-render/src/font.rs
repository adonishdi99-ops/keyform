//! A tiny 3x5 bitmap font for contact sheet time labels like "0.40s".

use crate::image::Image;

pub const HEIGHT: u32 = 5;
const WIDTH: u32 = 3;
const SPACING: u32 = 1;

fn glyph(c: char) -> Option<[u8; 5]> {
    // Each row is 3 bits, left to right.
    Some(match c {
        '0' => [0b111, 0b101, 0b101, 0b101, 0b111],
        '1' => [0b010, 0b110, 0b010, 0b010, 0b111],
        '2' => [0b111, 0b001, 0b111, 0b100, 0b111],
        '3' => [0b111, 0b001, 0b111, 0b001, 0b111],
        '4' => [0b101, 0b101, 0b111, 0b001, 0b001],
        '5' => [0b111, 0b100, 0b111, 0b001, 0b111],
        '6' => [0b111, 0b100, 0b111, 0b101, 0b111],
        '7' => [0b111, 0b001, 0b001, 0b001, 0b001],
        '8' => [0b111, 0b101, 0b111, 0b101, 0b111],
        '9' => [0b111, 0b101, 0b111, 0b001, 0b111],
        '.' => [0b000, 0b000, 0b000, 0b000, 0b010],
        '-' => [0b000, 0b000, 0b111, 0b000, 0b000],
        's' => [0b011, 0b100, 0b010, 0b001, 0b110],
        _ => return None,
    })
}

/// Width of `text` in unscaled pixels.
pub fn width(text: &str) -> u32 {
    let n = text.chars().filter(|c| glyph(*c).is_some()).count() as u32;
    if n == 0 {
        0
    } else {
        n * (WIDTH + SPACING) - SPACING
    }
}

/// Draw `text` with its top-left corner at (x, y). Unknown characters are skipped.
pub fn draw(img: &mut Image, text: &str, x: u32, y: u32, scale: u32, rgba: [u8; 4]) {
    let mut cx = x;
    for c in text.chars() {
        let Some(rows) = glyph(c) else { continue };
        for (ry, bits) in rows.iter().enumerate() {
            for rx in 0..WIDTH {
                if bits & (1 << (WIDTH - 1 - rx)) != 0 {
                    for dy in 0..scale {
                        for dx in 0..scale {
                            img.set_pixel(cx + rx * scale + dx, y + ry as u32 * scale + dy, rgba);
                        }
                    }
                }
            }
        }
        cx += (WIDTH + SPACING) * scale;
    }
}
