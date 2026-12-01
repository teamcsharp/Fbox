#![forbid(unsafe_code)]
//! CRC-16/XMODEM (poly 0x1021, no reflection, no final xor), as `fm1_rescue.py:66-72` `crc16(data, crc)`.

pub fn crc16(data: &[u8], init: u16) -> u16 {
    let mut crc = init;
    for &b in data {
        crc ^= (b as u16) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 { (crc << 1) ^ 0x1021 } else { crc << 1 };
        }
    }
    crc
}

pub fn xmodem(data: &[u8]) -> u16 {
    crc16(data, 0)
}

#[cfg(test)]
mod tests {
    #[test]
    fn check_value() {
        assert_eq!(super::xmodem(b"123456789"), 0x31C3);
    }
}
