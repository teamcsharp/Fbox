#![allow(unsafe_code)]
//! `elevate` and the elevated `--connect` worker (spec 3.8). Written from the Windows SDK documentation as
//! recalled; NOT exercised end to end on this machine (no UAC prompt was ever triggered by tests).
//!
//! Deviation (recorded in README): the worker opens the pipe through `std::fs::OpenOptions` with
//! `security_qos_flags(SECURITY_IDENTIFICATION)` (std adds SECURITY_SQOS_PRESENT) **and FILE_FLAG_OVERLAPPED**,
//! and does its reads and writes with overlapped I/O. A synchronous handle would serialise the reader
//! thread's blocking ReadFile with the device thread's WriteFile on the same file object and deadlock replies.

use crate::protocol::HelperError;
use crate::server::{self, fatal_line, ElevateRequest, Role};
use crate::sha256::{self, Sha256};
use std::ffi::c_void;
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::AsRawHandle;
use std::sync::Arc;

const FILE_SHARE_READ: u32 = 0x1;
const FILE_FLAG_OVERLAPPED: u32 = 0x4000_0000;
const SECURITY_IDENTIFICATION: u32 = 0x0001_0000;
const TOKEN_QUERY: u32 = 0x0008;
const TOKEN_ELEVATION_CLASS: u32 = 20;
const SEE_MASK_NOCLOSEPROCESS: u32 = 0x0000_0040;
const SEE_MASK_NOASYNC: u32 = 0x0000_0100;
const SEE_MASK_FLAG_NO_UI: u32 = 0x0000_0400;
const SW_HIDE: i32 = 0;
const ERROR_CANCELLED: i32 = 1223;
const ERROR_IO_PENDING: i32 = 997;
const ERROR_BROKEN_PIPE: i32 = 109;
const ERROR_PIPE_NOT_CONNECTED: i32 = 233;
const ERROR_MORE_DATA: i32 = 234;
const COINIT_APARTMENTTHREADED: u32 = 0x2;
const COINIT_DISABLE_OLE1DDE: u32 = 0x4;

#[repr(C)]
struct ShellExecuteInfoW {
    cb_size: u32,
    f_mask: u32,
    hwnd: *mut c_void,
    lp_verb: *const u16,
    lp_file: *const u16,
    lp_parameters: *const u16,
    lp_directory: *const u16,
    n_show: i32,
    h_inst_app: *mut c_void,
    lp_id_list: *mut c_void,
    lp_class: *const u16,
    hkey_class: *mut c_void,
    dw_hot_key: u32,
    h_icon_or_monitor: *mut c_void,
    h_process: *mut c_void,
}

#[repr(C)]
struct Overlapped {
    internal: usize,
    internal_high: usize,
    offset: u32,
    offset_high: u32,
    h_event: *mut c_void,
}

#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentProcess() -> *mut c_void;
    fn GetProcessId(process: *mut c_void) -> u32;
    fn CloseHandle(h: *mut c_void) -> i32;
    fn CreateEventW(attrs: *mut c_void, manual_reset: i32, initial: i32, name: *const u16) -> *mut c_void;
    fn ReadFile(h: *mut c_void, buf: *mut u8, len: u32, read: *mut u32, ov: *mut Overlapped) -> i32;
    fn WriteFile(h: *mut c_void, buf: *const u8, len: u32, written: *mut u32, ov: *mut Overlapped) -> i32;
    fn GetOverlappedResult(h: *mut c_void, ov: *mut Overlapped, n: *mut u32, wait: i32) -> i32;
}

#[link(name = "advapi32")]
extern "system" {
    fn OpenProcessToken(process: *mut c_void, access: u32, token: *mut *mut c_void) -> i32;
    fn GetTokenInformation(token: *mut c_void, class: u32, info: *mut c_void, len: u32, ret: *mut u32) -> i32;
}

#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteExW(info: *mut ShellExecuteInfoW) -> i32;
}

#[link(name = "ole32")]
extern "system" {
    fn CoInitializeEx(reserved: *mut c_void, coinit: u32) -> i32;
}

/// `GetTokenInformation(TokenElevation)` on the current process token.
pub fn is_elevated() -> bool {
    let mut token: *mut c_void = std::ptr::null_mut();
    // SAFETY: pseudo-handle of the current process; `token` is a valid out pointer.
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
        return false;
    }
    let mut elevation: u32 = 0;
    let mut ret = 0u32;
    // SAFETY: TOKEN_ELEVATION is one DWORD; the token handle is closed once below.
    let ok = unsafe {
        let ok = GetTokenInformation(token, TOKEN_ELEVATION_CLASS, &mut elevation as *mut u32 as *mut c_void, 4, &mut ret);
        CloseHandle(token);
        ok
    };
    ok != 0 && elevation != 0
}

fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

/// What the unelevated helper keeps until `quit`: the image handle (no write/delete sharing, so the file
/// cannot be replaced while it is open) and the worker's process handle.
pub struct Launched {
    _image: File,
    process: *mut c_void,
    pub pid: u32,
}

impl Drop for Launched {
    fn drop(&mut self) {
        if !self.process.is_null() {
            // SAFETY: the process handle came from ShellExecuteExW and is closed once.
            unsafe {
                CloseHandle(self.process);
            }
        }
    }
}

pub fn launch(r: &ElevateRequest) -> Result<Launched, HelperError> {
    // 2. Own image (GetModuleFileNameW via current_exe), opened without write/delete sharing, hashed through that handle.
    let exe = std::env::current_exe()
        .map_err(|e| HelperError::new("E_SELF_HASH", format!("cannot locate the helper image: {}", e)).os(e.raw_os_error()))?;
    let mut image = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(&exe)
        .map_err(|e| HelperError::new("E_SELF_HASH", format!("cannot open the helper image: {}", e)).os(e.raw_os_error()))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 65536];
    loop {
        let n = image
            .read(&mut buf)
            .map_err(|e| HelperError::new("E_SELF_HASH", format!("cannot read the helper image: {}", e)).os(e.raw_os_error()))?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    let got = sha256::hex(&h.finish());
    if got != r.self_sha256 {
        return Err(HelperError::new("E_SELF_HASH", "the helper image does not match self_sha256; refusing to elevate")
            .details(crate::json::obj(vec![("sha256", got.into())])));
    }
    // 3. ShellExecuteExW runas on the same path with --connect <pipe> --token <token>, hidden.
    let verb = wide(std::ffi::OsStr::new("runas"));
    let file = wide(exe.as_os_str());
    let params = wide(std::ffi::OsStr::new(&format!("--connect {} --token {}", r.pipe, r.token)));
    let mut info = ShellExecuteInfoW {
        cb_size: std::mem::size_of::<ShellExecuteInfoW>() as u32,
        f_mask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        hwnd: std::ptr::null_mut(),
        lp_verb: verb.as_ptr(),
        lp_file: file.as_ptr(),
        lp_parameters: params.as_ptr(),
        lp_directory: std::ptr::null(),
        n_show: SW_HIDE,
        h_inst_app: std::ptr::null_mut(),
        lp_id_list: std::ptr::null_mut(),
        lp_class: std::ptr::null(),
        hkey_class: std::ptr::null_mut(),
        dw_hot_key: 0,
        h_icon_or_monitor: std::ptr::null_mut(),
        h_process: std::ptr::null_mut(),
    };
    // SAFETY: COM init for ShellExecuteEx on this thread (result ignored: already-initialised is fine);
    // `info` and the wide strings outlive the call.
    let ok = unsafe {
        CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        ShellExecuteExW(&mut info)
    };
    if ok == 0 {
        let e = std::io::Error::last_os_error();
        return Err(if e.raw_os_error() == Some(ERROR_CANCELLED) {
            HelperError::new("E_ELEVATION_DECLINED", "the UAC prompt was declined").os(e.raw_os_error())
        } else {
            HelperError::new("E_ELEVATION_FAILED", format!("ShellExecuteExW runas failed: {}", e)).os(e.raw_os_error())
        });
    }
    // SAFETY: hProcess is valid because SEE_MASK_NOCLOSEPROCESS was set and the call succeeded.
    let pid = if info.h_process.is_null() { 0 } else { unsafe { GetProcessId(info.h_process) } };
    Ok(Launched { _image: image, process: info.h_process, pid })
}

/// One direction of the overlapped pipe. The event handle is kept as `isize` so the reader is `Send`.
struct PipeIo {
    file: Arc<File>,
    event: isize,
}

impl PipeIo {
    fn new(file: Arc<File>) -> std::io::Result<PipeIo> {
        // SAFETY: anonymous manual-reset event, closed in Drop.
        let ev = unsafe { CreateEventW(std::ptr::null_mut(), 1, 0, std::ptr::null()) };
        if ev.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        Ok(PipeIo { file, event: ev as isize })
    }

    fn finish(&self, ok: i32, ov: &mut Overlapped) -> std::io::Result<usize> {
        if ok == 0 {
            let e = std::io::Error::last_os_error();
            match e.raw_os_error() {
                Some(ERROR_IO_PENDING) => {}
                Some(ERROR_BROKEN_PIPE) | Some(ERROR_PIPE_NOT_CONNECTED) => return Ok(0),
                _ => return Err(e),
            }
        }
        let mut n = 0u32;
        // SAFETY: `ov` is the structure of the operation just started on this handle; wait for completion.
        if unsafe { GetOverlappedResult(self.file.as_raw_handle() as *mut c_void, ov, &mut n, 1) } == 0 {
            let e = std::io::Error::last_os_error();
            return match e.raw_os_error() {
                Some(ERROR_BROKEN_PIPE) | Some(ERROR_PIPE_NOT_CONNECTED) => Ok(0),
                Some(ERROR_MORE_DATA) => Ok(n as usize),
                _ => Err(e),
            };
        }
        Ok(n as usize)
    }

    fn overlapped(&self) -> Overlapped {
        Overlapped { internal: 0, internal_high: 0, offset: 0, offset_high: 0, h_event: self.event as *mut c_void }
    }
}

impl Drop for PipeIo {
    fn drop(&mut self) {
        // SAFETY: the event was created in `new` and is closed once.
        unsafe {
            CloseHandle(self.event as *mut c_void);
        }
    }
}

impl Read for PipeIo {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let mut ov = self.overlapped();
        let len = buf.len().min(u32::MAX as usize) as u32;
        // SAFETY: `buf` and `ov` stay valid until `finish` has waited for completion.
        let ok = unsafe { ReadFile(self.file.as_raw_handle() as *mut c_void, buf.as_mut_ptr(), len, std::ptr::null_mut(), &mut ov) };
        self.finish(ok, &mut ov)
    }
}

impl Write for PipeIo {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let mut ov = self.overlapped();
        let len = buf.len().min(u32::MAX as usize) as u32;
        // SAFETY: as in `read`.
        let ok = unsafe { WriteFile(self.file.as_raw_handle() as *mut c_void, buf.as_ptr(), len, std::ptr::null_mut(), &mut ov) };
        let n = self.finish(ok, &mut ov)?;
        if n == 0 && !buf.is_empty() {
            return Err(std::io::Error::new(std::io::ErrorKind::BrokenPipe, "pipe closed"));
        }
        Ok(n)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// `fm1box-usb --connect <pipe> --token <hex64>`: the elevated worker.
pub fn run_worker(pipe: &str, token: &str) -> i32 {
    if !server::valid_pipe_name(pipe) || !server::valid_token(token) {
        println!("{}", fatal_line("E_BAD_REQUEST", "bad --connect pipe name or --token"));
        return 2;
    }
    // 1. Must be elevated.
    if !is_elevated() {
        println!("{}", fatal_line("E_PRIVILEGE", "the --connect worker is not elevated"));
        return 4;
    }
    // 2. Open the pipe with SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION (no impersonation by a squatter).
    let file = match OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(FILE_FLAG_OVERLAPPED)
        .security_qos_flags(SECURITY_IDENTIFICATION)
        .open(pipe)
    {
        Ok(f) => Arc::new(f),
        Err(e) => {
            println!("{}", fatal_line("E_ELEVATION_FAILED", &format!("cannot open the pipe: {}", e)));
            return 4;
        }
    };
    let (reader, writer) = match (PipeIo::new(file.clone()), PipeIo::new(file)) {
        (Ok(r), Ok(w)) => (r, w),
        _ => {
            println!("{}", fatal_line("E_ELEVATION_FAILED", "cannot create pipe events"));
            return 4;
        }
    };
    // 3-5. Hello with role elevated-worker and the token, then the normal protocol with every gate.
    server::run(
        Box::new(crate::os::windows::WindowsBackend::new()),
        Box::new(reader),
        Box::new(writer),
        Role::ElevatedWorker { token: token.to_string() },
    )
}
