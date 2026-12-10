//! Keys to the bytes a terminal program expects (xterm conventions).

use eframe::egui::{Key, Modifiers};

/// Bytes for a key press, or `None` when the key sends nothing by itself
/// (plain letters arrive as text instead).
pub fn encode(key: Key, mods: Modifiers, app_cursor: bool) -> Option<Vec<u8>> {
    // xterm's modifier parameter: 1 + shift + 2·alt + 4·ctrl.
    let m = 1 + u8::from(mods.shift) + 2 * u8::from(mods.alt) + 4 * u8::from(mods.ctrl);
    let csi = |end: char| -> Vec<u8> {
        if m == 1 {
            if app_cursor { format!("\x1bO{end}") } else { format!("\x1b[{end}") }.into_bytes()
        } else {
            format!("\x1b[1;{m}{end}").into_bytes()
        }
    };
    let tilde = |n: u8| -> Vec<u8> {
        if m == 1 { format!("\x1b[{n}~") } else { format!("\x1b[{n};{m}~") }.into_bytes()
    };
    let ss3 = |end: char| -> Vec<u8> {
        if m == 1 { format!("\x1bO{end}") } else { format!("\x1b[1;{m}{end}") }.into_bytes()
    };
    let alt = |bytes: &[u8]| -> Vec<u8> {
        let mut v = Vec::new();
        if mods.alt {
            v.push(0x1b);
        }
        v.extend_from_slice(bytes);
        v
    };
    let bytes = match key {
        Key::ArrowUp => csi('A'),
        Key::ArrowDown => csi('B'),
        Key::ArrowRight => csi('C'),
        Key::ArrowLeft => csi('D'),
        Key::Home => csi('H'),
        Key::End => csi('F'),
        Key::Insert => tilde(2),
        Key::Delete => tilde(3),
        Key::PageUp => tilde(5),
        Key::PageDown => tilde(6),
        Key::F1 => ss3('P'),
        Key::F2 => ss3('Q'),
        Key::F3 => ss3('R'),
        Key::F4 => ss3('S'),
        Key::F5 => tilde(15),
        Key::F6 => tilde(17),
        Key::F7 => tilde(18),
        Key::F8 => tilde(19),
        Key::F9 => tilde(20),
        Key::F10 => tilde(21),
        Key::F11 => tilde(23),
        Key::F12 => tilde(24),
        Key::Enter => alt(b"\r"),
        Key::Tab if mods.shift => b"\x1b[Z".to_vec(),
        Key::Tab => alt(b"\t"),
        Key::Backspace if mods.ctrl => alt(b"\x08"),
        Key::Backspace => alt(b"\x7f"),
        Key::Escape => b"\x1b".to_vec(),
        Key::Space if mods.ctrl => alt(b"\x00"),
        _ if mods.ctrl => alt(&[control(key)?]),
        _ if mods.alt => {
            // Alt+letter: ESC then the letter (the text event is skipped).
            let c = letter(key)?;
            let c = if mods.shift { c.to_ascii_uppercase() } else { c };
            vec![0x1b, c as u8]
        }
        _ => return None,
    };
    Some(bytes)
}

/// Whether the key types text without Alt, so egui also sends that text: with
/// Alt it is sent as ESC + letter by [`encode`] and its text event must be
/// skipped. Backspace, Enter, Tab… type no text, so there is none to skip.
pub fn types_text(key: Key, mods: Modifiers, app_cursor: bool) -> bool {
    encode(key, Modifiers { alt: false, ..mods }, app_cursor).is_none()
}

/// The control character Ctrl+key sends.
fn control(key: Key) -> Option<u8> {
    if let Some(c) = letter(key).filter(char::is_ascii_lowercase) {
        return Some(c as u8 - b'a' + 1);
    }
    Some(match key {
        Key::OpenBracket => 0x1b,
        Key::Backslash => 0x1c,
        Key::CloseBracket => 0x1d,
        Key::Num2 => 0x00,
        Key::Num6 => 0x1e,
        Key::Minus | Key::Slash => 0x1f,
        _ => return None,
    })
}

fn letter(key: Key) -> Option<char> {
    let name = key.name();
    let mut chars = name.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) if c.is_ascii_alphanumeric() => Some(c.to_ascii_lowercase()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn enc(key: Key, mods: Modifiers) -> Vec<u8> {
        encode(key, mods, false).unwrap()
    }

    #[test]
    fn only_keys_that_type_have_text_to_skip() {
        for key in [Key::A, Key::B, Key::Num1, Key::Period] {
            assert!(types_text(key, Modifiers::ALT, false), "{key:?}");
        }
        for key in [Key::Backspace, Key::Enter, Key::Tab, Key::ArrowLeft, Key::Delete] {
            assert!(!types_text(key, Modifiers::ALT, false), "{key:?}");
        }
    }

    #[test]
    fn xterm_sequences() {
        assert_eq!(enc(Key::ArrowUp, Modifiers::NONE), b"\x1b[A");
        assert_eq!(encode(Key::ArrowUp, Modifiers::NONE, true).unwrap(), b"\x1bOA");
        assert_eq!(enc(Key::ArrowLeft, Modifiers::CTRL), b"\x1b[1;5D");
        assert_eq!(enc(Key::Delete, Modifiers::NONE), b"\x1b[3~");
        assert_eq!(enc(Key::Delete, Modifiers::SHIFT), b"\x1b[3;2~");
        assert_eq!(enc(Key::F5, Modifiers::NONE), b"\x1b[15~");
        assert_eq!(enc(Key::F1, Modifiers::NONE), b"\x1bOP");
        assert_eq!(enc(Key::Tab, Modifiers::SHIFT), b"\x1b[Z");
        assert_eq!(enc(Key::Backspace, Modifiers::NONE), b"\x7f");
        assert_eq!(enc(Key::Enter, Modifiers::NONE), b"\r");
    }

    #[test]
    fn control_and_alt() {
        assert_eq!(enc(Key::A, Modifiers::CTRL), b"\x01");
        assert_eq!(enc(Key::Z, Modifiers::CTRL), b"\x1a");
        assert_eq!(enc(Key::R, Modifiers::CTRL.plus(Modifiers::ALT)), b"\x1b\x12");
        assert_eq!(enc(Key::B, Modifiers::ALT), b"\x1bb");
        assert_eq!(enc(Key::OpenBracket, Modifiers::CTRL), b"\x1b");
        assert_eq!(encode(Key::A, Modifiers::NONE, false), None);
    }
}
