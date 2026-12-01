#![forbid(unsafe_code)]
//! The shipped helper: real OS backend only. Built with the `sim` feature it is a stub that refuses to run,
//! so a sim-feature build can never produce a working real helper.

#[cfg(feature = "sim")]
fn main() {
    println!(
        "{}",
        fm1box_usb::server::fatal_line(
            "E_SIM_BUILD",
            "this fm1box-usb binary was built with the sim feature and refuses to run; rebuild without --features sim"
        )
    );
    std::process::exit(2);
}

#[cfg(not(feature = "sim"))]
fn main() {
    std::process::exit(fm1box_usb::os::main_real(std::env::args_os().skip(1).collect()));
}
