//! Offline native-backend throughput probe. No device access or host audio output.
use fm1_web::*;
use std::time::Instant;

/// Boot the supplied FWSC and measure identical 2,000-quantum boot, idle and held-key
/// stages. Prints elapsed time and short-render counts; panics on missing/invalid input.
fn main() {
    let bytes = std::fs::read(std::env::args().nth(1).expect("FWSC path required")).unwrap();
    unsafe {
        let ptr = fm1_alloc(bytes.len() as u32);
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
        assert_eq!(fm1_boot_fwsc(ptr, bytes.len() as u32, std::ptr::null_mut(), 0, 100), 0);
    }
    fm1_jit(1, 16);
    fm1_ahead(1024);
    fm1_pot(900);
    let mut playing = false;
    for mode in ["boot", "idle", "note"] {
        if mode == "note" { fm1_key(0, 1); }
        let start = Instant::now();
        let mut short = 0;
        for _ in 0..2000 {
            let real = fm1_render(128, if playing { 435_375 } else { 2_000_000 });
            playing |= real > 0;
            if playing && real < 128 { short += 1; }
        }
        println!("{mode}: {:.1} ms for 5805 ms audio; short={short}", start.elapsed().as_secs_f64() * 1000.0);
    }
}
