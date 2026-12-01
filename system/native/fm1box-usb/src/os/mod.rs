#![deny(unsafe_code)]
//! Real OS backends (never compiled together with the simulator). The children that need FFI opt in with
//! `#![allow(unsafe_code)]`; this file itself contains none.

#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(not(any(windows, target_os = "linux")))]
pub mod unsupported;
#[cfg(windows)]
pub mod windows;

use crate::server::{self, fatal_line, Backend, Role};
use std::ffi::OsString;

pub fn real_backend() -> Box<dyn Backend> {
    #[cfg(windows)]
    {
        Box::new(windows::WindowsBackend::new())
    }
    #[cfg(target_os = "linux")]
    {
        Box::new(linux::LinuxBackend::new())
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        Box::new(unsupported::UnsupportedBackend::new())
    }
}

/// Role `direct`: JSON lines on stdin/stdout.
pub fn run_direct() -> i32 {
    server::run(real_backend(), Box::new(std::io::stdin()), Box::new(std::io::stdout()), Role::Direct)
}

fn fatal(code: &'static str, message: &str, exit: i32) -> i32 {
    println!("{}", fatal_line(code, message));
    exit
}

/// argv handling of the shipped binary (spec 3.2). The argv is never echoed back.
pub fn main_real(args: Vec<OsString>) -> i32 {
    let args: Option<Vec<String>> = args.into_iter().map(|a| a.into_string().ok()).collect();
    let args = match args {
        Some(a) => a,
        None => return fatal("E_BAD_REQUEST", "argv is not valid Unicode", 2),
    };
    if args.is_empty() {
        return run_direct();
    }
    if args.len() == 4 && args[0] == "--connect" && args[2] == "--token" {
        #[cfg(windows)]
        {
            return crate::elevate::windows::run_worker(&args[1], &args[3]);
        }
        #[cfg(not(windows))]
        {
            return fatal("E_ELEVATION_UNSUPPORTED", "--connect exists only on Windows", 2);
        }
    }
    if args.iter().any(|a| a == "--sim") {
        return fatal("E_SIM_ONLY", "--sim exists only in fm1box-usb-sim (tests); this is the real helper", 2);
    }
    if args.iter().any(|a| a == "--allow-write" || a.contains("write")) {
        return fatal("E_WRITE_NOT_COMPILED", "this helper is read-only; there is no write mode", 2);
    }
    fatal("E_BAD_REQUEST", "usage: fm1box-usb (no arguments) | fm1box-usb --connect <pipe> --token <hex64>", 2)
}
