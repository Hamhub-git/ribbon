//! Telegram MTProto transport framing: Abridged (`0xef`) and Intermediate (`0xeeeeeeee`).

use crate::ProtoError;

pub const ABRIDGED_INIT: u8 = 0xef;
pub const INTERMEDIATE_INIT: [u8; 4] = [0xee, 0xee, 0xee, 0xee];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FramingMode {
    Abridged,
    Intermediate,
}

pub fn encode_frame(mode: FramingMode, payload: &[u8]) -> Result<Vec<u8>, ProtoError> {
    if payload.len() % 4 != 0 {
        return Err(ProtoError::InvalidLength);
    }
    match mode {
        FramingMode::Abridged => {
            let words = payload.len() / 4;
            let mut out = Vec::with_capacity(payload.len() + 4);
            if words < 0x7f {
                out.push(words as u8);
            } else {
                out.push(0x7f);
                out.push((words & 0xFF) as u8);
                out.push(((words >> 8) & 0xFF) as u8);
                out.push(((words >> 16) & 0xFF) as u8);
            }
            out.extend_from_slice(payload);
            Ok(out)
        }
        FramingMode::Intermediate => {
            let mut out = Vec::with_capacity(payload.len() + 4);
            out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            out.extend_from_slice(payload);
            Ok(out)
        }
    }
}

pub fn decode_frame(mode: FramingMode, frame: &[u8]) -> Result<(&[u8], usize), ProtoError> {
    match mode {
        FramingMode::Abridged => {
            if frame.is_empty() {
                return Err(ProtoError::InvalidLength);
            }
            let (header, words) = if frame[0] < 0x7f {
                (1usize, frame[0] as usize)
            } else if frame[0] == 0x7f && frame.len() >= 4 {
                let w = (frame[1] as usize)
                    | ((frame[2] as usize) << 8)
                    | ((frame[3] as usize) << 16);
                (4usize, w)
            } else {
                return Err(ProtoError::InvalidLength);
            };
            let len = words * 4;
            if frame.len() < header + len {
                return Err(ProtoError::InvalidLength);
            }
            Ok((&frame[header..header + len], header + len))
        }
        FramingMode::Intermediate => {
            if frame.len() < 4 {
                return Err(ProtoError::InvalidLength);
            }
            let len = u32::from_le_bytes(frame[0..4].try_into().unwrap()) as usize;
            if frame.len() < 4 + len {
                return Err(ProtoError::InvalidLength);
            }
            Ok((&frame[4..4 + len], 4 + len))
        }
    }
}
