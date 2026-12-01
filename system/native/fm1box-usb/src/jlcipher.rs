#![forbid(unsafe_code)]
//! JieLi "CrcDecode" stream cipher with key 0xFFFFFFFF, used to decode the chip key returned by READ_KEY.
//! Source: `fm1_rescue.py:81-90` (`crc_cipher`) and `fm1_rescue.py:250-254` (`chip`).

use crate::crc16::crc16;

pub const MAGIC: [u8; 16] = [
    0xC3, 0xCF, 0xC0, 0xE8, 0xCE, 0xD2, 0xB0, 0xAE, 0xC4, 0xE3, 0xA3, 0xAC, 0xD3, 0xF1, 0xC1, 0xD6,
];

/// In place; the cipher is an XOR stream, so applying it twice is the identity.
pub fn crc_cipher(buf: &mut [u8]) {
    let mut crc = crc16(&[0xFF, 0xFF], 0xFFFF);
    for (i, b) in buf.iter_mut().enumerate() {
        crc = crc16(&MAGIC[i % 16..i % 16 + 1], crc);
        *b ^= (crc & 0xFF) as u8;
    }
}

/// Decodes the chip key from the 14-byte READ_KEY payload: key = cipher(payload[5], payload[4]) as LE u16.
pub fn decode_chip_key(payload: &[u8; 14]) -> u16 {
    let mut k = [payload[5], payload[4]];
    crc_cipher(&mut k);
    u16::from_le_bytes(k)
}

/// Inverse of `decode_chip_key`: the (payload[4], payload[5]) bytes a device would send for `key`
/// (as the third-party mock at `test_unbrick.py:1263-1264` builds them). Used by the simulator and selftest.
pub fn encode_chip_key(key: u16) -> (u8, u8) {
    let mut e = key.to_le_bytes();
    crc_cipher(&mut e);
    (e[1], e[0])
}

/// Round trip of 0x980F through the cipher (selftest check).
pub fn round_trip_ok() -> bool {
    let (p4, p5) = encode_chip_key(0x980F);
    let mut p = [0u8; 14];
    p[4] = p4;
    p[5] = p5;
    decode_chip_key(&p) == 0x980F && (p4, p5) != (0x0F, 0x98)
}

#[cfg(test)]
mod tests {
    #[test]
    fn chip_key_round_trip() {
        assert!(super::round_trip_ok());
        for key in [0u16, 1, 0x1234, 0x980F, 0xFFFF] {
            let (a, b) = super::encode_chip_key(key);
            let mut p = [0u8; 14];
            p[4] = a;
            p[5] = b;
            assert_eq!(super::decode_chip_key(&p), key);
        }
    }
}
