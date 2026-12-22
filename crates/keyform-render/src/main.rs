//! keyform-render: render Lottie frames and contact sheets to PNG.
//!
//!   keyform-render anim.json --at 0.5 -o frame.png
//!   keyform-render anim.json --count 8 -o sheet.png
//!   cat anim.json | keyform-render - --at 0.5 > frame.png

use std::io::{self, Read, Write};
use std::process::ExitCode;

use clap::Parser;
use keyform_render::{contact_sheet, render_frame, Background, FrameOptions, SheetOptions};

#[derive(Parser)]
#[command(version, about = "Render Lottie frames and contact sheets to PNG")]
struct Args {
    /// Lottie JSON file, or "-" to read from stdin.
    input: String,

    /// Render one frame at this time (seconds). Without it, renders a contact sheet.
    #[arg(long)]
    at: Option<f32>,

    /// Output PNG path, or "-" for stdout.
    #[arg(short, long, default_value = "-")]
    output: String,

    /// Width of each frame in pixels. Default: the animation's width.
    #[arg(long)]
    width: Option<u32>,

    /// Pixel density multiplier.
    #[arg(long, default_value_t = 1.0)]
    scale: f32,

    /// "checker", "none", or a hex color like "#ffffff".
    #[arg(long, default_value = "checker")]
    background: String,

    /// Contact sheet: number of frames.
    #[arg(long, default_value_t = 8)]
    count: usize,

    /// Contact sheet: start time in seconds.
    #[arg(long)]
    from: Option<f32>,

    /// Contact sheet: end time in seconds.
    #[arg(long)]
    to: Option<f32>,

    /// Contact sheet: frames per row.
    #[arg(long, default_value_t = 4)]
    columns: usize,

    /// Contact sheet: hide the time labels.
    #[arg(long)]
    no_labels: bool,
}

fn main() -> ExitCode {
    match run(Args::parse()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("keyform-render: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run(args: Args) -> Result<(), Box<dyn std::error::Error>> {
    let json = if args.input == "-" {
        let mut s = String::new();
        io::stdin().read_to_string(&mut s)?;
        s
    } else {
        std::fs::read_to_string(&args.input).map_err(|e| format!("{}: {e}", args.input))?
    };

    let background = Background::parse(&args.background).ok_or_else(|| {
        format!(
            "background \"{}\" must be checker, none, or a hex color",
            args.background
        )
    })?;
    let frame = FrameOptions {
        width: args.width,
        scale: args.scale,
        background,
    };

    let image = match args.at {
        Some(t) => render_frame(&json, t, &frame)?,
        None => contact_sheet(
            &json,
            &SheetOptions {
                frame,
                count: args.count,
                from: args.from,
                to: args.to,
                columns: args.columns,
                labels: !args.no_labels,
            },
        )?,
    };

    let png = image.to_png();
    if args.output == "-" {
        io::stdout().lock().write_all(&png)?;
    } else {
        std::fs::write(&args.output, png).map_err(|e| format!("{}: {e}", args.output))?;
    }
    Ok(())
}
