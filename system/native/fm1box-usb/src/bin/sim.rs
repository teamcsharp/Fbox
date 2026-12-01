#![forbid(unsafe_code)]
//! Test-only simulator binary (`required-features = ["sim"]`). Never copied to the package output.
//! `--sim` is mandatory; any other argv (including `--connect`) is refused with exit 2.

fn main() {
    let args: Vec<String> = std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    if args.len() == 1 && args[0] == "--sim" {
        std::process::exit(fm1box_usb::run_sim());
    }
    println!(
        "{}",
        fm1box_usb::server::fatal_line("E_BAD_REQUEST", "fm1box-usb-sim requires exactly one argument: --sim")
    );
    std::process::exit(2);
}
