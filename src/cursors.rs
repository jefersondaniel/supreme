//! Multiple cursors (Ctrl+D, Ctrl+Alt+Up/Down): a set of selections edited
//! together. Positions are char indices, like egui's `CCursor`.
//!
//! The editor's own `TextEdit` only knows one cursor, so while there are
//! several, the app takes the editing keys away from it and applies them
//! here, to every selection; the TextEdit just shows the primary one.

use std::ops::Range;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sel {
    /// The end that stays put when extending.
    pub anchor: usize,
    /// The end that moves; where the caret is drawn.
    pub head: usize,
}

impl Sel {
    pub fn caret(at: usize) -> Self {
        Self { anchor: at, head: at }
    }

    pub fn new(anchor: usize, head: usize) -> Self {
        Self { anchor, head }
    }

    pub fn start(&self) -> usize {
        self.anchor.min(self.head)
    }

    pub fn end(&self) -> usize {
        self.anchor.max(self.head)
    }

    pub fn is_empty(&self) -> bool {
        self.anchor == self.head
    }

    pub fn range(&self) -> Range<usize> {
        self.start()..self.end()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Motion {
    Left,
    Right,
    WordLeft,
    WordRight,
    Up,
    Down,
    Home,
    End,
    /// Start and end of the text.
    Top,
    Bottom,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Multi {
    /// Sorted by position, never overlapping.
    pub sels: Vec<Sel>,
    /// Index of the newest selection: the one the TextEdit shows and the
    /// view follows.
    pub primary: usize,
    /// Set when Ctrl+D started from a bare caret: later matches must be
    /// whole words, as in Sublime.
    pub whole_word: bool,
    /// Column that Ctrl+Alt+Up/Down aims for, kept across short lines.
    line_goal: Option<usize>,
}

impl Multi {
    pub fn new(sel: Sel) -> Self {
        Self { sels: vec![sel], primary: 0, whole_word: false, line_goal: None }
    }

    /// Selections at the given ranges (Find All); the primary is the first
    /// one at or after `near`.
    pub fn from_ranges(ranges: &[Range<usize>], near: usize) -> Option<Self> {
        let first = ranges.first()?;
        let mut m = Self::new(Sel::new(first.start, first.end));
        m.sels = ranges.iter().map(|r| Sel::new(r.start, r.end)).collect();
        m.primary = ranges.iter().position(|r| r.start >= near).unwrap_or(0);
        m.normalize();
        Some(m)
    }

    pub fn primary(&self) -> Sel {
        self.sels[self.primary]
    }

    pub fn is_multi(&self) -> bool {
        self.sels.len() > 1
    }

    /// Ctrl+D: a bare caret selects its word; a selection adds the next
    /// occurrence of its text after the newest one (wrapping around).
    /// Returns false if there was nothing to add.
    pub fn select_next(&mut self, text: &str) -> bool {
        let p = self.primary();
        if self.sels.len() == 1 && p.is_empty() {
            let chars: Vec<char> = text.chars().collect();
            let mut start = p.head.min(chars.len());
            let mut end = start;
            while start > 0 && is_word(chars[start - 1]) {
                start -= 1;
            }
            while end < chars.len() && is_word(chars[end]) {
                end += 1;
            }
            if start == end {
                return false;
            }
            self.sels[0] = Sel::new(start, end);
            self.whole_word = true;
            return true;
        }
        let map = CharMap::new(text);
        let needle = &text[map.byte(p.start())..map.byte(p.end())];
        if needle.is_empty() {
            return false;
        }
        let from = map.byte(p.end());
        let found = occurrences(text, needle, self.whole_word)
            .into_iter()
            .map(|r| (map.char(r.start), map.char(r.end)))
            .filter(|(s, e)| !self.sels.iter().any(|sel| sel.start() < *e && *s < sel.end()))
            .min_by_key(|(s, _)| if map.byte(*s) >= from { map.byte(*s) } else { map.byte(*s) + text.len() + 1 });
        match found {
            Some((s, e)) => {
                self.push(Sel::new(s, e));
                true
            }
            None => false,
        }
    }

    /// Ctrl+Alt+Up/Down: a new caret on the line above the topmost cursor
    /// (or below the bottommost), at the same column or the line's end.
    pub fn add_line(&mut self, text: &str, up: bool) -> bool {
        let lines = Lines::new(text);
        let edge = if up { self.sels.first() } else { self.sels.last() }.expect("never empty");
        let (line, col) = lines.line_col(edge.head);
        let goal = *self.line_goal.get_or_insert(col);
        let target = if up { line.checked_sub(1) } else { Some(line + 1).filter(|&l| l < lines.count()) };
        let Some(target) = target else { return false };
        let at = lines.start(target) + goal.min(lines.len(target));
        self.push(Sel::caret(at));
        self.line_goal = Some(goal);
        true
    }

    /// Every selection's text, joined by newlines (Ctrl+C).
    pub fn copy(&self, text: &str) -> String {
        let map = CharMap::new(text);
        let parts: Vec<&str> = self.sels.iter().map(|s| &text[map.byte(s.start())..map.byte(s.end())]).collect();
        parts.join("\n")
    }

    /// Replaces every selection with `s` (typing).
    pub fn insert(&mut self, text: &mut String, s: &str) {
        let parts = vec![s; self.sels.len()];
        self.replace(text, &parts);
    }

    /// Pastes: one line per cursor when the clipboard has exactly as many
    /// lines as there are cursors, the whole text at each one otherwise.
    pub fn paste(&mut self, text: &mut String, clip: &str) {
        let lines: Vec<&str> = clip.split('\n').collect();
        if lines.len() == self.sels.len() && self.sels.len() > 1 {
            self.replace(text, &lines);
        } else {
            self.insert(text, clip);
        }
    }

    pub fn backspace(&mut self, text: &mut String, word: bool) {
        self.widen_empty(text, true, word);
        self.insert(text, "");
    }

    pub fn delete(&mut self, text: &mut String, word: bool) {
        self.widen_empty(text, false, word);
        self.insert(text, "");
    }

    /// Makes each empty selection cover the char (or word) before or after it.
    fn widen_empty(&mut self, text: &str, back: bool, word: bool) {
        let chars: Vec<char> = text.chars().collect();
        for sel in &mut self.sels {
            if sel.is_empty() {
                let to = if back {
                    if word { word_left(&chars, sel.head) } else { sel.head.saturating_sub(1) }
                } else if word {
                    word_right(&chars, sel.head)
                } else {
                    (sel.head + 1).min(chars.len())
                };
                *sel = Sel::new(sel.head, to);
            }
        }
    }

    /// Replaces selection i with parts[i]; carets end after the inserted text.
    fn replace(&mut self, text: &mut String, parts: &[&str]) {
        let map = CharMap::new(text);
        let byte_ranges: Vec<Range<usize>> = self.sels.iter().map(|s| map.byte(s.start())..map.byte(s.end())).collect();
        for (range, part) in byte_ranges.iter().zip(parts).rev() {
            text.replace_range(range.clone(), part);
        }
        let mut shift: isize = 0;
        for (sel, part) in self.sels.iter_mut().zip(parts) {
            let inserted = part.chars().count() as isize;
            let at = (sel.start() as isize + shift + inserted) as usize;
            shift += inserted - (sel.end() - sel.start()) as isize;
            *sel = Sel::caret(at);
        }
        self.normalize();
    }

    pub fn move_all(&mut self, text: &str, motion: Motion, extend: bool) {
        let chars: Vec<char> = text.chars().collect();
        let lines = Lines::new(text);
        for sel in &mut self.sels {
            // Without shift, Left/Right first collapse a selection to its edge.
            let head = match motion {
                Motion::Left if !extend && !sel.is_empty() => sel.start(),
                Motion::Right if !extend && !sel.is_empty() => sel.end(),
                Motion::Left => sel.head.saturating_sub(1),
                Motion::Right => (sel.head + 1).min(chars.len()),
                Motion::WordLeft => word_left(&chars, sel.head),
                Motion::WordRight => word_right(&chars, sel.head),
                Motion::Up | Motion::Down => {
                    let (line, col) = lines.line_col(sel.head);
                    let target = if motion == Motion::Up { line.checked_sub(1) } else { Some(line + 1).filter(|&l| l < lines.count()) };
                    match target {
                        Some(t) => lines.start(t) + col.min(lines.len(t)),
                        None if motion == Motion::Up => 0,
                        None => chars.len(),
                    }
                }
                Motion::Home => {
                    // To the first non-blank char, or the line start if already there.
                    let (line, _) = lines.line_col(sel.head);
                    let start = lines.start(line);
                    let indent = chars[start..start + lines.len(line)].iter().take_while(|c| **c == ' ' || **c == '\t').count();
                    if sel.head == start + indent { start } else { start + indent }
                }
                Motion::End => {
                    let (line, _) = lines.line_col(sel.head);
                    lines.start(line) + lines.len(line)
                }
                Motion::Top => 0,
                Motion::Bottom => chars.len(),
            };
            *sel = if extend { Sel::new(sel.anchor, head) } else { Sel::caret(head) };
        }
        self.normalize();
    }

    fn push(&mut self, sel: Sel) {
        self.line_goal = None;
        self.sels.push(sel);
        self.primary = self.sels.len() - 1;
        self.normalize();
    }

    /// Sorts and merges touching selections, keeping track of the primary.
    fn normalize(&mut self) {
        self.line_goal = None;
        let primary = self.sels[self.primary];
        let mut sels = std::mem::take(&mut self.sels);
        sels.sort_by_key(|s| (s.start(), s.end()));
        let mut out: Vec<Sel> = Vec::with_capacity(sels.len());
        for s in sels {
            if let Some(last) = out.last_mut() {
                // Overlapping, or a caret at the same place or at a selection's edge.
                let overlap = s.start() < last.end()
                    || (s.start() == last.end() && (s.is_empty() || last.is_empty()));
                if overlap {
                    let start = last.start().min(s.start());
                    let end = last.end().max(s.end());
                    let forward = last.head >= last.anchor;
                    *last = if forward { Sel::new(start, end) } else { Sel::new(end, start) };
                    continue;
                }
            }
            out.push(s);
        }
        self.primary = out
            .iter()
            .position(|s| s.start() <= primary.head && primary.head <= s.end())
            .unwrap_or(out.len() - 1);
        self.sels = out;
    }
}

pub fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// Start of the word before `at`; a line break counts as one step.
fn word_left(chars: &[char], at: usize) -> usize {
    let mut at = at.min(chars.len());
    if at > 0 && chars[at - 1] == '\n' {
        return at - 1;
    }
    while at > 0 && chars[at - 1] != '\n' && !is_word(chars[at - 1]) {
        at -= 1;
    }
    while at > 0 && is_word(chars[at - 1]) {
        at -= 1;
    }
    at
}

/// End of the word after `at`; a line break counts as one step.
fn word_right(chars: &[char], at: usize) -> usize {
    let mut at = at.min(chars.len());
    if at < chars.len() && chars[at] == '\n' {
        return at + 1;
    }
    while at < chars.len() && chars[at] != '\n' && !is_word(chars[at]) {
        at += 1;
    }
    while at < chars.len() && is_word(chars[at]) {
        at += 1;
    }
    at
}

/// Byte ranges where `needle` occurs; with `whole_word`, only where it isn't
/// part of a longer word.
fn occurrences(text: &str, needle: &str, whole_word: bool) -> Vec<Range<usize>> {
    text.match_indices(needle)
        .map(|(i, m)| i..i + m.len())
        .filter(|r| {
            !whole_word
                || (!text[..r.start].chars().next_back().is_some_and(is_word)
                    && !text[r.end..].chars().next().is_some_and(is_word))
        })
        .collect()
}

/// Char index <-> byte offset for one text.
pub struct CharMap {
    /// Byte offset of every char, plus the text's length at the end.
    bytes: Vec<usize>,
}

impl CharMap {
    pub fn new(text: &str) -> Self {
        let mut bytes: Vec<usize> = text.char_indices().map(|(b, _)| b).collect();
        bytes.push(text.len());
        Self { bytes }
    }

    pub fn byte(&self, char_index: usize) -> usize {
        self.bytes[char_index.min(self.bytes.len() - 1)]
    }

    pub fn char(&self, byte: usize) -> usize {
        self.bytes.partition_point(|&b| b < byte)
    }
}

/// Line starts and lengths in chars.
struct Lines {
    starts: Vec<usize>,
    total: usize,
}

impl Lines {
    fn new(text: &str) -> Self {
        let mut starts = vec![0];
        let mut total = 0;
        for c in text.chars() {
            total += 1;
            if c == '\n' {
                starts.push(total);
            }
        }
        Self { starts, total }
    }

    fn count(&self) -> usize {
        self.starts.len()
    }

    fn start(&self, line: usize) -> usize {
        self.starts[line]
    }

    /// Length without the newline.
    fn len(&self, line: usize) -> usize {
        match self.starts.get(line + 1) {
            Some(next) => next - 1 - self.starts[line],
            None => self.total - self.starts[line],
        }
    }

    fn line_col(&self, at: usize) -> (usize, usize) {
        let line = self.starts.partition_point(|&s| s <= at) - 1;
        (line, at - self.starts[line])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Renders the text with `|` at carets and `[` `]` around selections.
    fn show(text: &str, m: &Multi) -> String {
        let chars: Vec<char> = text.chars().collect();
        let mut out = String::new();
        for (i, c) in chars.iter().copied().chain(std::iter::once('\0')).enumerate() {
            for s in &m.sels {
                if s.is_empty() && s.head == i {
                    out.push('|');
                } else if !s.is_empty() && s.start() == i {
                    out.push('[');
                } else if !s.is_empty() && s.end() == i {
                    out.push(']');
                }
            }
            if c != '\0' {
                out.push(c);
            }
        }
        out
    }

    fn at(text: &str, pos: &[usize]) -> Multi {
        let mut m = Multi::new(Sel::caret(pos[0]));
        for &p in &pos[1..] {
            m.push(Sel::caret(p));
        }
        let _ = text;
        m
    }

    #[test]
    fn ctrl_d_selects_word_then_whole_word_matches() {
        let text = "foo bar foobar foo\nfoo";
        let mut m = Multi::new(Sel::caret(1));
        assert!(m.select_next(text));
        assert_eq!(show(text, &m), "[foo] bar foobar foo\nfoo");
        assert!(m.select_next(text));
        assert_eq!(show(text, &m), "[foo] bar foobar [foo]\nfoo", "skips foobar");
        assert!(m.select_next(text));
        assert!(!m.select_next(text), "all taken");
        assert_eq!(m.sels.len(), 3);
        assert_eq!(m.primary(), Sel::new(19, 22));
    }

    #[test]
    fn ctrl_d_from_a_selection_matches_inside_words_and_wraps() {
        let text = "ab xab ab";
        let mut m = Multi::new(Sel::new(7, 9));
        assert!(m.select_next(text));
        assert_eq!(show(text, &m), "[ab] xab [ab]", "wraps to the start");
        assert!(m.select_next(text));
        assert_eq!(show(text, &m), "[ab] x[ab] [ab]", "not whole-word: matches inside xab");
    }

    #[test]
    fn typing_and_deleting_at_every_cursor() {
        let mut text = String::from("let a = 1;\nlet b = 2;\nlet c = 3;");
        let mut m = at(&text, &[4, 15, 26]);
        m.insert(&mut text, "xy");
        assert_eq!(text, "let xya = 1;\nlet xyb = 2;\nlet xyc = 3;");
        assert_eq!(show(&text, &m), "let xy|a = 1;\nlet xy|b = 2;\nlet xy|c = 3;");
        m.backspace(&mut text, false);
        assert_eq!(text, "let xa = 1;\nlet xb = 2;\nlet xc = 3;");
        m.delete(&mut text, false);
        assert_eq!(text, "let x = 1;\nlet x = 2;\nlet x = 3;");
        m.insert(&mut text, "\n");
        assert_eq!(text, "let x\n = 1;\nlet x\n = 2;\nlet x\n = 3;");
    }

    #[test]
    fn replacing_selections_of_different_lengths() {
        let mut text = String::from("aa bbbb c");
        let mut m = Multi::new(Sel::new(0, 2));
        m.push(Sel::new(3, 7));
        m.push(Sel::new(8, 9));
        m.insert(&mut text, "Z");
        assert_eq!(show(&text, &m), "Z| Z| Z|");
    }

    #[test]
    fn unicode_positions_are_chars() {
        let mut text = String::from("é1\né2");
        let mut m = at(&text, &[1, 4]);
        m.insert(&mut text, "ü");
        assert_eq!(text, "éü1\néü2");
        assert_eq!(m.copy(&text), "\n");
    }

    #[test]
    fn add_line_keeps_the_column_or_clamps() {
        let text = "abcdef\nab\nabcdef";
        let mut m = Multi::new(Sel::caret(4));
        assert!(m.add_line(text, false));
        assert!(m.add_line(text, false));
        assert_eq!(show(text, &m), "abcd|ef\nab|\nabcd|ef", "back to column 4 after the short line");
        assert!(!m.add_line(text, false), "no line below");
        assert!(!m.add_line(text, true), "no line above");
    }

    #[test]
    fn moving_merges_cursors_that_meet() {
        let text = "ab\nc";
        let mut m = at(text, &[1, 2]);
        m.move_all(text, Motion::Down, false);
        assert_eq!(show(text, &m), "ab\nc|", "both clamp to the end of the short line: merged");
        assert_eq!(m.sels.len(), 1);
        let mut m = at(text, &[1, 4]);
        m.move_all(text, Motion::Up, false);
        assert_eq!(show(text, &m), "|a|b\nc", "on the first line, Up goes to the start");
    }

    #[test]
    fn shift_extends_and_plain_arrows_collapse() {
        let text = "one two\nthree four";
        let mut m = at(text, &[0, 8]);
        m.move_all(text, Motion::WordRight, true);
        assert_eq!(show(text, &m), "[one] two\n[three] four");
        assert_eq!(m.copy(text), "one\nthree");
        m.move_all(text, Motion::Left, false);
        assert_eq!(show(text, &m), "|one two\n|three four");
        m.move_all(text, Motion::End, false);
        assert_eq!(show(text, &m), "one two|\nthree four|");
        m.move_all(text, Motion::Home, false);
        assert_eq!(show(text, &m), "|one two\n|three four");
    }

    #[test]
    fn paste_distributes_lines() {
        let mut text = String::from("a\nb");
        let mut m = at(&text, &[1, 3]);
        m.paste(&mut text, "1\n2");
        assert_eq!(text, "a1\nb2");
        m.paste(&mut text, "xyz");
        assert_eq!(text, "a1xyz\nb2xyz");
    }

    #[test]
    fn cut_style_delete_of_word() {
        let mut text = String::from("hello world\nhello there");
        let mut m = at(&text, &[11, 23]);
        m.backspace(&mut text, true);
        assert_eq!(text, "hello \nhello ");
    }
}
