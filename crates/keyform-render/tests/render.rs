use keyform_render::{
    contact_sheet, render_frame, sheet_times, Animation, Background, Error, FrameOptions,
    SheetOptions,
};

const CHECKMARK: &str = include_str!("fixtures/checkmark.lottie.json");
const GREEN: [u8; 3] = [0x22, 0xc5, 0x5e];

fn transparent() -> FrameOptions {
    FrameOptions {
        background: Background::None,
        ..Default::default()
    }
}

fn rgb(p: [u8; 4]) -> [u8; 3] {
    [p[0], p[1], p[2]]
}

#[test]
fn reads_info() {
    let anim = Animation::load(CHECKMARK, 200, 200).unwrap();
    let info = anim.info();
    assert_eq!((info.width, info.height, info.fps), (200.0, 200.0, 60.0));
    assert!((info.duration() - 1.2).abs() < 1e-6);
}

#[test]
fn first_frame_is_empty() {
    // The circle starts at scale 0.
    let img = render_frame(CHECKMARK, 0.0, &transparent()).unwrap();
    assert_eq!(img.pixel(100, 100)[3], 0);
}

#[test]
fn draws_circle_and_check() {
    let img = render_frame(CHECKMARK, 1.15, &transparent()).unwrap();
    assert_eq!((img.width, img.height), (200, 200));
    assert_eq!(rgb(img.pixel(100, 100)), GREEN);
    // The check's corner point.
    assert_eq!(img.pixel(88, 127), [255, 255, 255, 255]);
    // Outside the circle stays transparent.
    assert_eq!(img.pixel(2, 2)[3], 0);
}

#[test]
fn scales_output() {
    let img = render_frame(
        CHECKMARK,
        1.15,
        &FrameOptions {
            width: Some(100),
            scale: 2.0,
            ..transparent()
        },
    )
    .unwrap();
    assert_eq!((img.width, img.height), (200, 200));
    let img = render_frame(
        CHECKMARK,
        1.15,
        &FrameOptions {
            scale: 0.5,
            ..transparent()
        },
    )
    .unwrap();
    assert_eq!((img.width, img.height), (100, 100));
    assert_eq!(rgb(img.pixel(50, 50)), GREEN);
}

#[test]
fn clamps_times_past_the_end() {
    let a = render_frame(CHECKMARK, 99.0, &transparent()).unwrap();
    let b = render_frame(CHECKMARK, 1.2 - 1.0 / 60.0, &transparent()).unwrap();
    assert_eq!(a, b);
}

#[test]
fn reuses_a_loaded_animation() {
    let mut anim = Animation::load(CHECKMARK, 200, 200).unwrap();
    let a = anim.frame_at(1.15).unwrap();
    let again = anim.frame_at(1.15).unwrap();
    let start = anim.frame_at(0.0).unwrap();
    assert_eq!(a, again);
    assert_ne!(a, start);
}

#[test]
fn draws_on_many_threads_at_once() {
    let expected = render_frame(CHECKMARK, 1.15, &transparent()).unwrap();
    std::thread::scope(|s| {
        for _ in 0..8 {
            s.spawn(|| {
                for _ in 0..25 {
                    let img = render_frame(CHECKMARK, 1.15, &transparent()).unwrap();
                    assert_eq!(img, expected);
                }
            });
        }
    });
}

#[test]
fn contact_sheet_layout() {
    let opts = SheetOptions {
        count: 4,
        columns: 2,
        frame: FrameOptions {
            width: Some(100),
            ..Default::default()
        },
        ..Default::default()
    };
    let sheet = contact_sheet(CHECKMARK, &opts).unwrap();
    assert_eq!(sheet.width, 12 + 2 * (100 + 12));
    // Each row: frame + label (5px font at 2x + 6px gap) + padding.
    assert_eq!(sheet.height, 12 + 2 * (100 + 16 + 12));
}

#[test]
fn refuses_enormous_sheets() {
    for (count, columns) in [(24, 8), (usize::MAX, 4)] {
        let opts = SheetOptions {
            count,
            columns,
            frame: FrameOptions {
                width: Some(8192),
                ..Default::default()
            },
            ..Default::default()
        };
        assert!(matches!(
            contact_sheet(CHECKMARK, &opts),
            Err(Error::InvalidOption(_))
        ));
    }
}

#[test]
fn contact_sheet_times() {
    let anim = Animation::load(CHECKMARK, 10, 10).unwrap();
    let times = sheet_times(
        &anim.info(),
        &SheetOptions {
            count: 3,
            from: Some(0.2),
            to: Some(0.6),
            ..Default::default()
        },
    );
    assert_eq!(times.len(), 3);
    assert!((times[0] - 0.2).abs() < 1e-6);
    assert!((times[2] - (0.6 - 1.0 / 60.0)).abs() < 1e-6);
}

#[test]
fn rejects_bad_input() {
    assert!(matches!(
        render_frame("{", 0.0, &transparent()),
        Err(Error::InvalidLottie(_))
    ));
    assert!(matches!(
        render_frame(r#"{"w":10,"h":10,"fr":30}"#, 0.0, &transparent()),
        Err(Error::InvalidLottie(_))
    ));
    assert!(matches!(
        render_frame(
            CHECKMARK,
            0.0,
            &FrameOptions {
                scale: 0.0,
                ..transparent()
            }
        ),
        Err(Error::InvalidOption(_))
    ));
    assert!(matches!(
        render_frame(CHECKMARK, f32::NAN, &transparent()),
        Err(Error::InvalidOption(_))
    ));
}
