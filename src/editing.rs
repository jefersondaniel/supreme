//! Glue between the editor's single-cursor `TextEdit` and the extra things
//! drawn and handled around it: multiple cursors, find matches.

use std::ops::Range;

use eframe::egui::{self, text::CCursor, text::CCursorRange, Color32, Event, Galley, Key, Pos2, Rect, Shape, Stroke};

use crate::cursors::{Motion, Multi, Sel};

/// Keys a multi-cursor edit handles itself, so the TextEdit must not see them.
const KEYS: &[Key] = &[
    Key::Backspace,
    Key::Delete,
    Key::Enter,
    Key::Tab,
    Key::ArrowLeft,
    Key::ArrowRight,
    Key::ArrowUp,
    Key::ArrowDown,
    Key::Home,
    Key::End,
];

/// The TextEdit's selection, as a [`Sel`].
pub fn selection(ctx: &egui::Context, id: egui::Id) -> Option<Sel> {
    let range = egui::TextEdit::load_state(ctx, id)?.cursor.char_range()?;
    Some(Sel::new(range.secondary.index, range.primary.index))
}

pub fn set_selection(ctx: &egui::Context, id: egui::Id, sel: Sel) {
    let mut state = egui::TextEdit::load_state(ctx, id).unwrap_or_default();
    state.cursor.set_char_range(Some(CCursorRange::two(CCursor::new(sel.anchor), CCursor::new(sel.head))));
    state.store(ctx, id);
}

/// Whether input this frame should drop the extra cursors: Escape (consumed),
/// or select-all and undo/redo (left for the TextEdit to handle).
pub fn cancels_multi(ctx: &egui::Context) -> bool {
    let escape = ctx.input_mut(|i| i.consume_key(egui::Modifiers::NONE, Key::Escape));
    let other = ctx.input(|i| {
        i.events.iter().any(|e| {
            matches!(e, Event::Key { key: Key::A | Key::Z | Key::Y, pressed: true, modifiers, .. } if modifiers.command)
        })
    });
    escape || other
}

/// Takes this frame's editing events away from the TextEdit and applies them
/// to every cursor. Returns (text changed, any event handled).
pub fn apply_events(ctx: &egui::Context, multi: &mut Multi, text: &mut String) -> (bool, bool) {
    let events = ctx.input_mut(|i| {
        // All IME events, not just Commit: a Preedit (an accent typed with a
        // dead key, a word being composed) would make the TextEdit write into
        // the text at the primary cursor, behind the other cursors' backs.
        let (mine, rest): (Vec<Event>, Vec<Event>) = std::mem::take(&mut i.events).into_iter().partition(|e| match e {
            Event::Text(_) | Event::Ime(_) | Event::Paste(_) | Event::Copy | Event::Cut => true,
            Event::Key { key, pressed: true, .. } => KEYS.contains(key),
            _ => false,
        });
        i.events = rest;
        mine
    });
    let mut changed = false;
    let any = !events.is_empty();
    for event in events {
        let before = text.len();
        match event {
            // An empty commit would delete every selection; egui's TextEdit skips it too.
            Event::Text(t) | Event::Ime(egui::ImeEvent::Commit(t)) if !t.is_empty() && t != "\n" && t != "\r" => {
                multi.insert(text, &t);
                changed = true;
            }
            Event::Paste(t) => {
                multi.paste(text, &t.replace("\r\n", "\n"));
                changed = true;
            }
            Event::Copy => {
                if multi.sels.iter().any(|s| !s.is_empty()) {
                    ctx.copy_text(multi.copy(text));
                }
            }
            Event::Cut => {
                if multi.sels.iter().any(|s| !s.is_empty()) {
                    ctx.copy_text(multi.copy(text));
                    multi.insert(text, "");
                    changed = true;
                }
            }
            Event::Key { key, modifiers, .. } => {
                // macOS: Option moves by word and Cmd to the line's ends, as in
                // the single-cursor TextEdit. Elsewhere Ctrl (or Alt) is by word.
                let line = modifiers.mac_cmd;
                let word = modifiers.alt || (modifiers.command && !line);
                let extend = modifiers.shift;
                match key {
                    Key::Backspace | Key::Delete if line => {
                        if multi.sels.iter().all(Sel::is_empty) {
                            let to = if key == Key::Backspace { Motion::Home } else { Motion::End };
                            multi.move_all(text, to, true);
                        }
                        multi.insert(text, "");
                    }
                    Key::ArrowLeft if line => multi.move_all(text, Motion::Home, extend),
                    Key::ArrowRight if line => multi.move_all(text, Motion::End, extend),
                    // Without Shift the carets meet at one end and become one.
                    Key::ArrowUp if line => multi.move_all(text, Motion::Top, extend),
                    Key::ArrowDown if line => multi.move_all(text, Motion::Bottom, extend),
                    Key::Backspace => multi.backspace(text, word),
                    Key::Delete => multi.delete(text, word),
                    Key::Enter => multi.insert(text, "\n"),
                    Key::Tab if !modifiers.shift => multi.insert(text, "\t"),
                    Key::ArrowLeft => multi.move_all(text, if word { Motion::WordLeft } else { Motion::Left }, extend),
                    Key::ArrowRight => multi.move_all(text, if word { Motion::WordRight } else { Motion::Right }, extend),
                    Key::ArrowUp => multi.move_all(text, Motion::Up, extend),
                    Key::ArrowDown => multi.move_all(text, Motion::Down, extend),
                    // Ctrl+Home / Ctrl+End go back to one cursor, at the start or end.
                    Key::Home if modifiers.command => *multi = Multi::new(Sel::caret(0)),
                    Key::End if modifiers.command => *multi = Multi::new(Sel::caret(text.chars().count())),
                    Key::Home => multi.move_all(text, Motion::Home, extend),
                    Key::End => multi.move_all(text, Motion::End, extend),
                    _ => {}
                }
                changed |= text.len() != before || matches!(key, Key::Backspace | Key::Delete | Key::Enter | Key::Tab);
            }
            _ => {}
        }
    }
    (changed, any)
}

/// Char offset where each galley row starts, for finding rows by char index.
pub struct Rows {
    starts: Vec<usize>,
}

impl Rows {
    pub fn new(galley: &Galley) -> Self {
        let mut starts = Vec::with_capacity(galley.rows.len());
        let mut at = 0;
        for row in &galley.rows {
            starts.push(at);
            at += row.char_count_including_newline();
        }
        Self { starts }
    }

    fn row_of(&self, c: usize) -> usize {
        self.starts.partition_point(|&s| s <= c).saturating_sub(1)
    }

    /// Position of a char index: its row's rect top-left plus the x offset.
    pub fn caret(&self, galley: &Galley, origin: Pos2, c: usize) -> Rect {
        let r = self.row_of(c);
        let row = &galley.rows[r];
        let x = row.x_offset(c - self.starts[r]);
        Rect::from_min_max(origin + egui::vec2(x, row.min_y()), origin + egui::vec2(x, row.max_y()))
    }

    /// Rectangles covering a char range, one per row; skipped when outside `clip`.
    pub fn range_rects(&self, galley: &Galley, origin: Pos2, range: Range<usize>, clip: Rect) -> Vec<Rect> {
        let (first, last) = (self.row_of(range.start), self.row_of(range.end));
        let mut out = Vec::new();
        for r in first..=last {
            let row = &galley.rows[r];
            let top = origin.y + row.min_y();
            if top > clip.max.y || origin.y + row.max_y() < clip.min.y {
                continue;
            }
            let x0 = if r == first { row.x_offset(range.start - self.starts[r]) } else { row.rect.left() };
            // A selected line break shows as a sliver past the line's end.
            let x1 = if r == last { row.x_offset(range.end - self.starts[r]) } else { row.rect.right() + 4.0 };
            out.push(Rect::from_min_max(
                Pos2::new(origin.x + x0, top),
                Pos2::new(origin.x + x1.max(x0 + 1.0), origin.y + row.max_y()),
            ));
        }
        out
    }
}

/// Shapes for the extra cursors' selections (drawn under the text).
pub fn multi_backgrounds(rows: &Rows, galley: &Galley, origin: Pos2, multi: &Multi, clip: Rect, fill: Color32) -> Vec<Shape> {
    multi
        .sels
        .iter()
        .enumerate()
        .filter(|(i, s)| *i != multi.primary && !s.is_empty())
        .flat_map(|(_, s)| rows.range_rects(galley, origin, s.range(), clip))
        .map(|r| Shape::rect_filled(r, 2.0, fill))
        .collect()
}

/// The extra cursors' carets (drawn over the text).
pub fn paint_carets(painter: &egui::Painter, rows: &Rows, galley: &Galley, origin: Pos2, multi: &Multi, color: Color32) {
    for (i, sel) in multi.sels.iter().enumerate() {
        if i == multi.primary {
            continue;
        }
        let r = rows.caret(galley, origin, sel.head);
        if painter.clip_rect().intersects(r.expand(2.0)) {
            painter.line_segment([r.left_top(), r.left_bottom()], Stroke::new(2.0_f32, color));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use egui::{ImeEvent, Modifiers};

    /// Runs one frame with these events through `apply_events`; returns the
    /// events left for the TextEdit.
    fn frame(multi: &mut Multi, text: &mut String, events: Vec<Event>) -> Vec<Event> {
        let ctx = egui::Context::default();
        let input = egui::RawInput { events, ..Default::default() };
        let mut left = Vec::new();
        let _ = ctx.run(input, |ctx| {
            apply_events(ctx, multi, text);
            left = ctx.input(|i| i.events.clone());
        });
        left
    }

    fn key(key: Key, modifiers: Modifiers) -> Event {
        Event::Key { key, physical_key: None, pressed: true, repeat: false, modifiers }
    }

    /// Two carets: after "a" on each line.
    fn two_carets() -> (Multi, String) {
        let mut m = Multi::new(Sel::caret(1));
        m.sels.push(Sel::caret(6));
        (m, "a bc\na bc".to_owned())
    }

    const MAC_CMD: Modifiers = Modifiers { mac_cmd: true, command: true, ..Modifiers::NONE };

    #[test]
    fn ime_composition_types_at_every_cursor() {
        let (mut m, mut text) = two_carets();
        let left = frame(&mut m, &mut text, vec![Event::Ime(ImeEvent::Enabled), Event::Ime(ImeEvent::Preedit("´".into()))]);
        // The TextEdit would write a preedit at the primary cursor only.
        assert!(!left.iter().any(|e| matches!(e, Event::Ime(_))), "IME events left for the TextEdit: {left:?}");
        assert_eq!(text, "a bc\na bc");
        frame(&mut m, &mut text, vec![Event::Ime(ImeEvent::Commit("é".into())), Event::Ime(ImeEvent::Disabled)]);
        assert_eq!(text, "aé bc\naé bc");
        assert_eq!(m.sels, vec![Sel::caret(2), Sel::caret(8)]);
    }

    #[test]
    fn cmd_arrows_and_backspace_work_on_lines_on_macos() {
        let (mut m, mut text) = two_carets();
        frame(&mut m, &mut text, vec![key(Key::ArrowRight, MAC_CMD)]);
        assert_eq!(m.sels, vec![Sel::caret(4), Sel::caret(9)]);
        frame(&mut m, &mut text, vec![key(Key::Backspace, MAC_CMD)]);
        assert_eq!(text, "\n");
        assert_eq!(m.sels, vec![Sel::caret(0), Sel::caret(1)]);
    }

    #[test]
    fn cmd_up_and_down_go_to_the_ends_shift_selects() {
        let (mut m, mut text) = two_carets();
        frame(&mut m, &mut text, vec![key(Key::ArrowDown, MAC_CMD | Modifiers::SHIFT)]);
        // Both selections reach the end and merge into one.
        assert_eq!(m.sels, vec![Sel::new(1, 9)]);
        let (mut m, mut text) = two_carets();
        frame(&mut m, &mut text, vec![key(Key::ArrowUp, MAC_CMD)]);
        assert_eq!(m.sels, vec![Sel::caret(0)]);
    }

    #[test]
    fn option_and_ctrl_move_by_word() {
        for mods in [Modifiers::ALT, Modifiers::CTRL | Modifiers::COMMAND] {
            let (mut m, mut text) = two_carets();
            frame(&mut m, &mut text, vec![key(Key::ArrowRight, mods)]);
            assert_eq!(m.sels, vec![Sel::caret(4), Sel::caret(9)], "{mods:?}");
            frame(&mut m, &mut text, vec![key(Key::Backspace, mods)]);
            assert_eq!(text, "a \na ", "{mods:?}");
        }
    }
}
