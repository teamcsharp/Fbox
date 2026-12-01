#![forbid(unsafe_code)]
//! `selftest` vectors (spec 3.5 command 3). Sends nothing to any device.

use crate::json::{obj, Value};
use crate::protocol::HelperError;
use crate::{b64, crc16, gate, jlcipher, layout, sha256};

pub fn checks() -> Vec<(&'static str, bool)> {
    let mut c = vec![("crc16-xmodem", crc16::xmodem(b"123456789") == 0x31C3)];
    c.extend(sha256::nist_vectors());
    let sample: Vec<u8> = (0..1000u32).map(|i| (i * 13 + 7) as u8).collect();
    c.push(("base64-roundtrip", b64::decode(&b64::encode(&sample)).as_deref() == Some(&sample[..])));
    c.push(("chip-key-cipher-980F", jlcipher::round_trip_ok()));
    c.push(("cdb-golden", gate::golden_failures().is_empty()));
    c.extend(layout::checks());
    c
}

pub fn run() -> Result<Value, HelperError> {
    let c = checks();
    let failed: Vec<Value> = c.iter().filter(|(_, ok)| !ok).map(|(n, _)| Value::from(*n)).collect();
    if !failed.is_empty() {
        return Err(HelperError::new("E_INTERNAL", "selftest failed").details(obj(vec![("failed", Value::Arr(failed))])));
    }
    let list: Vec<Value> = c.iter().map(|(n, ok)| obj(vec![("name", (*n).into()), ("ok", (*ok).into())])).collect();
    Ok(obj(vec![("ok", true.into()), ("checks", Value::Arr(list))]))
}

#[cfg(test)]
mod tests {
    #[test]
    fn t_h2_selftest_passes() {
        for (n, ok) in super::checks() {
            assert!(ok, "{}", n);
        }
        assert!(super::run().is_ok());
    }
}
