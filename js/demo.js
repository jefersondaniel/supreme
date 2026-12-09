/* A small, pretend Supreme for the website: file tree, tabs, a highlighting
   editor, find and replace, the command palette, themes, language guessing
   and terminal sessions with a toy shell. Nothing here touches the network. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const HOME = '/home/dev';
  const ROOT = HOME + '/acme-shop';

  // ---------------------------------------------------------------- files
  const ORIGINAL = {
    '.gitignore': 'target/\n',
    'Cargo.toml': `[package]
name = "acme-shop"
version = "0.3.0"
edition = "2021"

[dependencies]
serde = { version = "1", features = ["derive"] }
`,
    'README.md': `# Acme Shop

A tiny demo store: products, a cart and checkout totals.

## Try it

\`\`\`bash
cargo run
cargo test
\`\`\`

See the [roadmap](docs/roadmap.md) for what's next.
`,
    'docs/roadmap.md': `# Roadmap

- [x] Cart and totals
- [x] Free shipping over $50
- [ ] Discount codes (see \`Cart::apply_code\`)
- [ ] Stock levels
`,
    'src/main.rs': `mod cart;
mod product;

use cart::Cart;
use product::Product;

fn main() {
    let mut cart = Cart::default();
    cart.add(Product::new("Coffee beans", 1250), 2);
    cart.add(Product::new("Ceramic mug", 900), 1);
    println!("Total: {}", cart.total_display());
}
`,
    'src/product.rs': `/// Something on the shelf. Prices are in cents.
#[derive(Debug, Clone, PartialEq)]
pub struct Product {
    pub name: String,
    pub price: u32,
}

impl Product {
    pub fn new(name: &str, price: u32) -> Self {
        Self { name: name.to_owned(), price }
    }
}
`,
    'src/cart.rs': `use crate::product::Product;

/// Orders over this amount (in cents) ship for free.
const FREE_SHIPPING: u32 = 5_000;
const SHIPPING: u32 = 650;

#[derive(Debug, Default)]
pub struct Cart {
    items: Vec<(Product, u32)>,
}

impl Cart {
    /// Adds \`qty\` of a product, merging with a line already in the cart.
    pub fn add(&mut self, product: Product, qty: u32) {
        match self.items.iter_mut().find(|(p, _)| *p == product) {
            Some((_, n)) => *n += qty,
            None => self.items.push((product, qty)),
        }
    }

    pub fn subtotal(&self) -> u32 {
        self.items.iter().map(|(p, n)| p.price * n).sum()
    }

    pub fn shipping(&self) -> u32 {
        if self.subtotal() >= FREE_SHIPPING { 0 } else { SHIPPING }
    }

    /// Applies a discount code such as "TEN" (10% off).
    pub fn apply_code(&mut self, code: &str) {
        todo!("discount codes: {code}")
    }

    pub fn total_display(&self) -> String {
        let cents = self.subtotal() + self.shipping();
        format!("\${}.{:02}", cents / 100, cents % 100)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_shipping_over_fifty() {
        let mut cart = Cart::default();
        cart.add(Product::new("Grinder", 6_000), 1);
        assert_eq!(cart.shipping(), 0);
    }

    #[test]
    fn ten_percent_off() {
        let mut cart = Cart::default();
        cart.add(Product::new("Kettle", 4_000), 1);
        cart.apply_code("TEN");
        assert_eq!(cart.subtotal(), 3_600);
    }
}
`,
    'tests/checkout.rs': `#[test]
fn empty_cart_pays_shipping() {
    assert_eq!(2 + 2, 4);
}
`,
  };
  const FILES = Object.assign({}, ORIGINAL);

  const dirsOf = () => {
    const set = new Set(['']);
    for (const f of Object.keys(FILES)) {
      const parts = f.split('/');
      for (let i = 1; i < parts.length; i++) set.add(parts.slice(0, i).join('/'));
    }
    return set;
  };
  const baseName = (p) => p.split('/').filter(Boolean).pop() || '/';

  // ---------------------------------------------------------------- languages
  const LANGS = ['Plain Text', 'Rust', 'Python', 'JavaScript', 'TypeScript', 'PHP', 'Shell', 'HTML', 'JSON', 'TOML', 'YAML', 'Markdown', 'SQL'];
  const byName = (path) => {
    const n = baseName(path);
    const ext = n.includes('.') ? n.split('.').pop().toLowerCase() : '';
    return { rs: 'Rust', toml: 'TOML', md: 'Markdown', py: 'Python', js: 'JavaScript', ts: 'TypeScript', json: 'JSON', sh: 'Shell', html: 'HTML', php: 'PHP', sql: 'SQL', yml: 'YAML', yaml: 'YAML' }[ext] || 'Plain Text';
  };

  const firstLine = (text) => {
    const l = text.split('\n', 1)[0];
    if (/^<\?php/.test(l)) return 'PHP';
    if (/^#!.*\bpython/.test(l)) return 'Python';
    if (/^#!.*\b(node|deno)/.test(l)) return 'JavaScript';
    if (/^#!.*\b(ba|z)?sh\b/.test(l)) return 'Shell';
    return null;
  };

  // Weighted rules, like Supreme's detect.toml: each match adds its weight.
  const RULES = {
    Python: [[/^\s*def \w+\(.*\)\s*(->.*)?:\s*$/gm, 4], [/^\s*(from [\w.]+ )?import \w/gm, 3], [/\bself\b/g, 2], [/^\s*(if|for|while|elif|else|with|try|except)\b.*:\s*$/gm, 3], [/\bprint\(/g, 2], [/\b(None|True|False)\b/g, 1]],
    Rust: [[/\bfn \w+/g, 3], [/\blet (mut )?\w+/g, 3], [/\w::\w/g, 2], [/\b(impl|pub|struct)\b/g, 3], [/\b(println|vec|format)!/g, 4], [/&mut |&self/g, 3]],
    JavaScript: [[/\b(const|let|var) \w+\s*=/g, 3], [/=>/g, 3], [/\bfunction\b/g, 3], [/console\.log/g, 4], [/require\(|import .* from ['"]/g, 4]],
    JSON: [[/^\s*[{[]/g, 2], [/"[^"\n]+"\s*:/g, 3]],
    HTML: [[/<\/?(div|span|html|head|body|p|a|ul|li|script|section|h1|h2)\b/gi, 5]],
    SQL: [[/\bSELECT\b[\s\S]*?\bFROM\b/gi, 6], [/\b(INSERT INTO|CREATE TABLE|UPDATE \w+ SET|WHERE|JOIN)\b/gi, 3]],
    Markdown: [[/^#{1,6} /gm, 4], [/^\s*[-*] /gm, 2], [/\[[^\]\n]+\]\([^)\n]+\)/g, 3], [/```/g, 3]],
    Shell: [[/^\s*(echo|export|cd|if \[|fi$|done$|sudo|apt|curl)\b/gm, 3], [/\$\{?\w+/g, 2]],
    YAML: [[/^\s*[\w-]+:\s+\S/gm, 2], [/^---\s*$/gm, 3]],
    TOML: [[/^\s*\[[\w.-]+\]\s*$/gm, 4], [/^\s*[\w-]+\s*=\s*\S/gm, 2]],
  };
  const guess = (text) => {
    const lines = text.split('\n').filter((l) => l.trim()).length;
    if (lines < 3) return null;
    const sample = text.slice(0, 20000);
    const scores = Object.entries(RULES).map(([lang, rules]) => {
      let s = 0;
      for (const [re, w] of rules) s += w * Math.min((sample.match(re) || []).length, 3);
      return [lang, s];
    }).sort((a, b) => b[1] - a[1]);
    const [[best, s1], [, s2]] = scores;
    return s1 >= 6 && s1 >= 1.5 * s2 ? best : null;
  };

  // ---------------------------------------------------------------- highlighting
  const kw = (words) => new RegExp('\\b(?:' + words.split(' ').join('|') + ')\\b', 'y');
  const R = {
    ident: /[A-Za-z_$][\w$]*/y,
    space: /\s+/y,
  };
  const call = /[a-z_$][\w$]*(?=\s*\()/y;
  const capital = /[A-Z][A-Za-z0-9_]*/y;
  const num = /\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?(?:[uif](?:8|16|32|64|128|size))?\b/y;
  const dq = /"(?:\\.|[^"\\\n])*"?/y;
  const sq = /'(?:\\.|[^'\\\n])*'?/y;
  const GRAMMARS = {
    Rust: [
      [/\/\/[^\n]*/y, 'com'], [/\/\*[\s\S]*?(?:\*\/|$)/y, 'com'], [dq, 'str'], [/'(?:\\.|[^'\\])'/y, 'str'],
      [/#!?\[[^\]\n]*\]/y, ''], [num, 'num'], [/\bself\b/y, 'self'],
      [kw('as break const continue crate else enum extern fn for if impl in let loop match mod move mut pub ref return static struct super trait type unsafe use where while async await dyn'), 'kw'],
      [kw('true false'), 'num'], [kw('u8 u16 u32 u64 u128 usize i8 i16 i32 i64 i128 isize f32 f64 bool char str'), 'ty'],
      [/[a-z_]\w*!/y, 'fn'], [call, 'fn'], [capital, 'ty'], [/::|->|=>|[=+\-*/%<>!&|^?]+/y, 'op'], [R.ident, ''],
    ],
    Python: [
      [/#[^\n]*/y, 'com'], [/"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)/y, 'str'], [/[rbfu]*"(?:\\.|[^"\\\n])*"?/y, 'str'], [/[rbfu]*'(?:\\.|[^'\\\n])*'?/y, 'str'],
      [/@[\w.]+/y, 'fn'], [num, 'num'], [/\b(?:self|cls)\b/y, 'self'],
      [kw('def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield global nonlocal async await'), 'kw'],
      [kw('None True False'), 'num'], [call, 'fn'], [capital, 'ty'], [/[=+\-*/%<>!&|^]+/y, 'op'], [R.ident, ''],
    ],
    JavaScript: [
      [/\/\/[^\n]*/y, 'com'], [/\/\*[\s\S]*?(?:\*\/|$)/y, 'com'], [dq, 'str'], [sq, 'str'], [/`(?:\\.|[^`\\])*`?/y, 'str'],
      [num, 'num'], [/\bthis\b/y, 'self'],
      [kw('const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of interface type implements'), 'kw'],
      [kw('null undefined true false'), 'num'], [call, 'fn'], [capital, 'ty'], [/=>|[=+\-*/%<>!&|^?]+/y, 'op'], [R.ident, ''],
    ],
    PHP: [
      [/<\?php|\?>/y, 'tag'], [/(?:\/\/|#)[^\n]*/y, 'com'], [/\/\*[\s\S]*?(?:\*\/|$)/y, 'com'], [dq, 'str'], [sq, 'str'],
      [/\$this\b/y, 'self'], [/\$\w+/y, 'self'], [num, 'num'],
      [kw('function return if else elseif foreach as for while class extends implements public private protected static new echo use namespace array fn match'), 'kw'],
      [kw('null true false'), 'num'], [call, 'fn'], [capital, 'ty'], [/=>|->|::|[=+\-*/%<>!&|^?.]+/y, 'op'], [R.ident, ''],
    ],
    Shell: [
      [/#[^\n]*/y, 'com'], [dq, 'str'], [sq, 'str'], [/\$\{[^}\n]*\}?|\$\w+|\$[?#@*0-9]/y, 'self'], [num, 'num'],
      [kw('if then else elif fi for do done case esac while until function in return export local'), 'kw'],
      [kw('echo cd ls grep cat printf read source exit set'), 'fn'], [/[|&;<>]+/y, 'op'], [R.ident, ''],
    ],
    HTML: [
      [/<!--[\s\S]*?(?:-->|$)/y, 'com'], [/<\/?[A-Za-z][\w-]*|\/?>/y, 'tag'], [/[\w:-]+(?==)/y, 'attr'], [dq, 'str'], [sq, 'str'], [/&\w+;/y, 'num'], [R.ident, ''],
    ],
    JSON: [[/"(?:\\.|[^"\\\n])*"(?=\s*:)/y, 'attr'], [dq, 'str'], [/-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y, 'num'], [kw('true false null'), 'num'], [R.ident, '']],
    TOML: [
      [/#[^\n]*/y, 'com'], [/^[ \t]*\[\[?[^\]\n]*\]\]?/my, 'head'], [/[A-Za-z0-9_.-]+(?=\s*=)/y, 'attr'], [/"(?:\\.|[^"\\\n])*"(?=\s*=)/y, 'attr'],
      [/"""[\s\S]*?(?:"""|$)/y, 'str'], [dq, 'str'], [sq, 'str'], [/\b\d{4}-\d\d-\d\d\b/y, 'num'], [num, 'num'], [kw('true false'), 'num'], [R.ident, ''],
    ],
    YAML: [[/#[^\n]*/y, 'com'], [/^---$/my, 'op'], [/[\w-]+(?=\s*:)/y, 'attr'], [dq, 'str'], [sq, 'str'], [num, 'num'], [kw('true false null yes no'), 'num'], [R.ident, '']],
    Markdown: [
      [/```[\s\S]*?(?:```|$)/y, 'str'], [/^#{1,6} [^\n]*/my, 'head'], [/`[^`\n]+`/y, 'str'], [/\[[^\]\n]*\]\([^)\n]*\)/y, 'link'],
      [/^[ \t]*(?:[-*+]|\d+\.)(?= )/my, 'tag'], [/\*\*[^*\n]+\*\*/y, 'kw'], [/\w+/y, ''],
    ],
    SQL: [
      [/--[^\n]*/y, 'com'], [sq, 'str'], [dq, 'attr'], [num, 'num'],
      [/\b(?:select|from|where|join|left|right|inner|outer|on|group|by|order|insert|into|values|update|set|delete|create|table|and|or|not|null|as|limit|having|distinct|union|primary|key|references|default)\b/iy, 'kw'],
      [call, 'fn'], [R.ident, ''],
    ],
  };
  GRAMMARS.TypeScript = GRAMMARS.JavaScript;

  // Class of every character of `text`.
  const classes = (text, lang) => {
    const g = GRAMMARS[lang];
    const out = new Array(text.length).fill('');
    if (!g || text.length > 200000) return out;
    let i = 0;
    while (i < text.length) {
      let hit = false;
      for (const [re, cls] of g) {
        re.lastIndex = i;
        const m = re.exec(text);
        if (m && m[0].length) {
          if (cls) out.fill(cls, i, i + m[0].length);
          i += m[0].length;
          hit = true;
          break;
        }
      }
      if (!hit) i++;
    }
    return out;
  };

  // ---------------------------------------------------------------- themes
  const THEMES = {
    'Supreme Night': { 'ed-bg': '#292a3d', 'ed-fg': '#daddf0', 'ed-caret': '#ffd27a', 'ed-sel': '#45476a', 'ed-gutter': '#707290', 'c-com': '#7d80a0', 'c-str': '#8ef0c8', 'c-num': '#ffb38a', 'c-kw': '#ffd27a', 'c-op': '#b4b7d4', 'c-fn': '#9ecbff', 'c-type': '#c3a6ff', 'c-tag': '#ff8a8a', 'c-attr': '#ffb38a', 'c-self': '#ffb38a' },
    Dracula: { 'ed-bg': '#282a36', 'ed-fg': '#f8f8f2', 'ed-caret': '#f8f8f0', 'ed-sel': '#44475a', 'ed-gutter': '#6272a4', 'c-com': '#6272a4', 'c-str': '#f1fa8c', 'c-num': '#bd93f9', 'c-kw': '#ff79c6', 'c-op': '#ff79c6', 'c-fn': '#50fa7b', 'c-type': '#8be9fd', 'c-tag': '#ff79c6', 'c-attr': '#50fa7b', 'c-self': '#ffb86c' },
    Nord: { 'ed-bg': '#2e3440', 'ed-fg': '#d8dee9', 'ed-caret': '#d8dee9', 'ed-sel': '#434c5e', 'ed-gutter': '#4c566a', 'c-com': '#616e88', 'c-str': '#a3be8c', 'c-num': '#b48ead', 'c-kw': '#81a1c1', 'c-op': '#81a1c1', 'c-fn': '#88c0d0', 'c-type': '#8fbcbb', 'c-tag': '#81a1c1', 'c-attr': '#8fbcbb', 'c-self': '#81a1c1' },
    'Monokai Extended': { 'ed-bg': '#272822', 'ed-fg': '#f8f8f2', 'ed-caret': '#f8f8f0', 'ed-sel': '#49483e', 'ed-gutter': '#90908a', 'c-com': '#75715e', 'c-str': '#e6db74', 'c-num': '#ae81ff', 'c-kw': '#f92672', 'c-op': '#f92672', 'c-fn': '#a6e22e', 'c-type': '#66d9ef', 'c-tag': '#f92672', 'c-attr': '#a6e22e', 'c-self': '#fd971f' },
    'Solarized (dark)': { 'ed-bg': '#002b36', 'ed-fg': '#93a1a1', 'ed-caret': '#93a1a1', 'ed-sel': '#073642', 'ed-gutter': '#586e75', 'c-com': '#586e75', 'c-str': '#2aa198', 'c-num': '#d33682', 'c-kw': '#859900', 'c-op': '#93a1a1', 'c-fn': '#268bd2', 'c-type': '#b58900', 'c-tag': '#268bd2', 'c-attr': '#93a1a1', 'c-self': '#cb4b16' },
  };

  // ---------------------------------------------------------------- state
  const app = $('app');
  const ta = $('ta'), hl = $('hl'), gutter = $('gutter');
  const term = $('terminal');
  let nextId = 1;
  const docs = new Map();      // id → doc
  let tabs = [];               // doc ids in tab order
  let active = null;           // doc id
  let shown = null;            // terminal session id while one fills the editor area
  let theme = 'Supreme Night';
  let fontSize = 14;
  const expanded = new Set(['', 'src']);
  const sessions = [];
  let message = null, messageTimer = 0;

  const newDoc = (path, text, lang, source) => {
    const d = { id: nextId++, path, text, saved: text, lang, source, sel: [0, 0], scroll: 0, guessTimer: 0 };
    docs.set(d.id, d);
    return d;
  };
  const docFor = (path) => [...docs.values()].find((d) => d.path === path);
  const cur = () => docs.get(active);

  const say = (text) => {
    message = text;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => { message = null; renderStatus(); }, 3500);
    renderStatus();
  };

  // ---------------------------------------------------------------- editor
  const find = { open: false, replace: false, case: false, regex: false, matches: [], current: -1, error: false };

  const computeMatches = () => {
    find.matches = []; find.error = false;
    const d = cur();
    const q = $('fq').value;
    if (!find.open || !d || !q) return;
    let re;
    try {
      re = new RegExp(find.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), find.case ? 'g' : 'gi');
    } catch (e) { find.error = true; return; }
    let m;
    while ((m = re.exec(d.text)) && find.matches.length < 10000) {
      if (!m[0].length) { re.lastIndex++; continue; }
      find.matches.push([m.index, m.index + m[0].length]);
    }
    const [s, e] = [ta.selectionStart, ta.selectionEnd];
    find.current = find.matches.findIndex(([a, b]) => a === s && b === e);
  };

  const renderCode = () => {
    const d = cur();
    if (!d) { hl.innerHTML = ''; gutter.textContent = ''; return; }
    const text = d.text;
    const cls = classes(text, d.lang);
    const mk = new Uint8Array(text.length);
    find.matches.forEach(([a, b], i) => mk.fill(i === find.current ? 2 : 1, a, b));
    let html = '', i = 0;
    while (i < text.length) {
      const c = cls[i], m = mk[i];
      let j = i + 1;
      while (j < text.length && cls[j] === c && mk[j] === m && text[j] !== '\n') j++;
      if (text[i] === '\n') { html += '\n'; i++; continue; }
      let span = esc(text.slice(i, j));
      if (c) span = `<span class="${c}">${span}</span>`;
      if (m) span = `<span class="${m === 2 ? 'mc' : 'm'}">${span}</span>`;
      html += span;
      i = j;
    }
    hl.innerHTML = html + '\n';
    const lines = text.split('\n').length;
    const line = text.slice(0, ta.selectionStart).split('\n').length;
    let g = '';
    for (let n = 1; n <= lines; n++) g += (n === line ? `<span class="cur">${n}</span>` : n) + '\n';
    gutter.innerHTML = g;
    syncScroll();
  };

  const syncScroll = () => {
    hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft;
    gutter.scrollTop = ta.scrollTop;
  };

  const lineHeight = () => fontSize * 1.5;
  const reveal = (pos) => {
    const d = cur();
    const line = d.text.slice(0, pos).split('\n').length - 1;
    const lh = lineHeight();
    const top = line * lh, view = ta.clientHeight;
    if (top < ta.scrollTop + lh || top > ta.scrollTop + view - 3 * lh) ta.scrollTop = Math.max(0, top - view / 3);
    syncScroll();
  };

  const select = (a, b, focus = true) => {
    ta.setSelectionRange(a, b);
    if (focus) ta.focus({ preventScroll: true });
    reveal(a);
  };

  ta.addEventListener('input', () => {
    const d = cur();
    if (!d) return;
    d.text = ta.value;
    if (!d.path && d.source !== 'set by you') {
      const fl = firstLine(d.text);
      if (fl) { d.lang = fl; d.source = 'first line'; }
      clearTimeout(d.guessTimer);
      d.guessTimer = setTimeout(() => {
        if (d.source === 'set by you' || firstLine(d.text)) return;
        const g = guess(d.text);
        d.lang = g || 'Plain Text';
        d.source = g ? 'guessed' : 'no match';
        renderCode(); renderStatus();
      }, 400);
    }
    if (find.open) computeMatches();
    renderCode(); renderTabs(); renderStatus();
  });
  ta.addEventListener('scroll', syncScroll);
  const caretMoved = () => { if (cur()) { renderCode(); renderStatus(); } };
  ta.addEventListener('keyup', caretMoved);
  ta.addEventListener('mouseup', caretMoved);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      document.execCommand('insertText', false, '    ');
    }
  });

  // ---------------------------------------------------------------- tabs and tree
  const openFile = (path) => {
    let d = docFor(path);
    if (!d) d = newDoc(path, FILES[path], byName(path), 'file name');
    if (!tabs.includes(d.id)) tabs.push(d.id);
    activate(d.id);
    return d;
  };

  const storeView = () => {
    const d = cur();
    if (d && shown === null) { d.sel = [ta.selectionStart, ta.selectionEnd]; d.scroll = ta.scrollTop; }
  };

  const activate = (id) => {
    storeView();
    active = id;
    shown = null;
    const d = cur();
    if (d) {
      ta.value = d.text;
      ta.setSelectionRange(d.sel[0], d.sel[1]);
      ta.scrollTop = d.scroll;
    }
    if (find.open) computeMatches();
    render();
  };

  const closeTab = (id) => {
    const d = docs.get(id);
    if (!d) return;
    if (d.text !== d.saved) say(`Closed ${d.path ? baseName(d.path) : 'untitled'} without saving (the real app asks first)`);
    const i = tabs.indexOf(id);
    tabs.splice(i, 1);
    docs.delete(id);
    if (active === id) {
      active = tabs[Math.min(i, tabs.length - 1)] ?? null;
      const n = cur();
      if (n) { ta.value = n.text; ta.setSelectionRange(n.sel[0], n.sel[1]); ta.scrollTop = n.scroll; }
      else ta.value = '';
    }
    render();
  };

  const renderTabs = () => {
    const el = $('tabs');
    el.innerHTML = '';
    for (const id of tabs) {
      const d = docs.get(id);
      const t = document.createElement('div');
      t.className = 'tab' + (id === active && shown === null ? ' active' : '');
      const dirty = d.text !== d.saved ? ' <span class="dirty">•</span>' : '';
      t.innerHTML = `<span class="tl">${esc(d.path ? baseName(d.path) : 'untitled')}${dirty}</span><span class="x" title="Close">×</span>`;
      t.addEventListener('mousedown', (e) => {
        if (e.button === 1) { e.preventDefault(); closeTab(id); }
      });
      t.addEventListener('click', (e) => {
        if (e.target.classList.contains('x')) closeTab(id);
        else { activate(id); ta.focus(); }
      });
      el.appendChild(t);
    }
  };

  const renderTree = () => {
    const el = $('tree');
    el.innerHTML = '';
    const dirs = dirsOf();
    const children = (dir) => {
      const prefix = dir ? dir + '/' : '';
      const names = new Set();
      for (const p of [...dirs, ...Object.keys(FILES)]) {
        if (p && p.startsWith(prefix) && p !== dir) names.add(p.slice(prefix.length).split('/')[0]);
      }
      return [...names].map((n) => prefix + n).sort((a, b) => {
        const da = dirs.has(a), db = dirs.has(b);
        return da !== db ? (da ? -1 : 1) : a.localeCompare(b);
      });
    };
    const curPath = shown === null ? cur()?.path : null;
    const add = (path, depth) => {
      const isDir = path === '' || dirs.has(path);
      const n = document.createElement('div');
      n.className = 'node ' + (isDir ? 'dir' : 'file') + (path === curPath ? ' active' : '');
      n.style.paddingLeft = 6 + depth * 16 + 'px';
      const arrow = isDir ? (expanded.has(path) ? '▼' : '▶') : '';
      n.innerHTML = `<span class="arrow">${arrow}</span><span class="lbl">${esc(path === '' ? 'acme-shop' : baseName(path))}</span>`;
      n.addEventListener('click', () => {
        if (isDir) { expanded.has(path) ? expanded.delete(path) : expanded.add(path); renderTree(); }
        else { openFile(path); ta.focus(); }
      });
      n.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const items = isDir
          ? [['Open Terminal Here', () => newSession(path)], ['Find in Folder…', () => say('Find in Folder searches every file under a folder; it is not in this demo')]]
          : [['Open', () => { openFile(path); ta.focus(); }], ['Open Terminal Here', () => newSession(path.split('/').slice(0, -1).join('/'))]];
        showMenu($('ctxmenu'), e.clientX, e.clientY, items);
      });
      el.appendChild(n);
      if (isDir && expanded.has(path)) for (const c of children(path)) add(c, depth + 1);
    };
    add('', 0);
  };

  // Right-click below the folders: Add Folder to Workspace.
  $('tree').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.node')) return;
    e.preventDefault();
    showMenu($('ctxmenu'), e.clientX, e.clientY, [['Add Folder to Workspace…', () => say('In Supreme this opens the Add Folder dialog (Ctrl+O); this demo has one folder')]]);
  });

  // ---------------------------------------------------------------- status and title
  const renderStatus = () => {
    const left = $('sleft'), right = $('sright');
    left.className = 's-left' + (message ? ' msg' : '');
    if (shown !== null) {
      const s = sessionById(shown);
      left.textContent = message || s.cwd;
      const { cols, rows } = termSize();
      right.innerHTML = `<span class="accent">Terminal: ${esc(s.name())}</span><span>/bin/bash</span><span>${cols}×${rows}</span>`;
    } else {
      const d = cur();
      left.textContent = message || (d ? (d.path ? ROOT + '/' + d.path : 'untitled') : '');
      if (!d) { right.innerHTML = ''; }
      else {
        const before = d.text.slice(0, ta.selectionStart).split('\n');
        const why = d.source === 'no match' ? '' : ` · ${d.source}`;
        right.innerHTML = `<span>Line ${before.length}, Column ${before[before.length - 1].length + 1}</span><span class="lang" title="Change the language">${esc(d.lang)}${esc(why)}</span>`;
        right.querySelector('.lang').addEventListener('click', () => openPalette('set syntax '));
      }
    }
    const d = cur();
    const dirty = [...docs.values()].some((x) => x.text !== x.saved);
    const name = shown !== null ? sessionById(shown).name() : d ? (d.path ? baseName(d.path) : 'untitled') : '';
    $('wintitle').textContent = `${dirty ? '● ' : ''}${name ? name + ' — ' : ''}Supreme`;
  };

  // ---------------------------------------------------------------- find bar
  const openFind = (replace) => {
    if (shown !== null) return;
    find.open = true; find.replace = replace;
    $('findbar').classList.remove('hidden');
    $('frep').classList.toggle('hidden', !replace);
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (sel && !sel.includes('\n')) $('fq').value = sel;
    $('fq').focus(); $('fq').select();
    computeMatches(); renderCode(); renderFindCount();
  };
  const closeFind = () => {
    find.open = false; find.matches = [];
    $('findbar').classList.add('hidden');
    renderCode(); ta.focus();
  };
  const renderFindCount = () => {
    const n = find.matches.length;
    $('fcount').textContent = find.error ? 'bad pattern' : !$('fq').value ? '' : n === 0 ? 'no matches' : find.current >= 0 ? `${find.current + 1} of ${n}` : `${n} match${n === 1 ? '' : 'es'}`;
  };
  const findStep = (back) => {
    computeMatches();
    const n = find.matches.length;
    if (!n) { renderFindCount(); return; }
    const pos = back ? ta.selectionStart : ta.selectionEnd;
    let i = back ? find.matches.map((m) => m[0] < pos).lastIndexOf(true) : find.matches.findIndex((m) => m[0] >= pos);
    if (i < 0) i = back ? n - 1 : 0;
    find.current = i;
    const [a, b] = find.matches[i];
    ta.setSelectionRange(a, b);
    reveal(a);
    renderCode(); renderFindCount(); renderStatus();
  };
  const replaceNext = () => {
    computeMatches();
    const d = cur();
    if (find.current >= 0) {
      const [a, b] = find.matches[find.current];
      let rep = $('fr').value;
      if (find.regex) {
        try { rep = d.text.slice(a, b).replace(new RegExp($('fq').value, find.case ? '' : 'i'), rep.replace(/\$\{(\w+)\}/g, '$<$1>')); } catch (e) { /* keep */ }
      }
      d.text = d.text.slice(0, a) + rep + d.text.slice(b);
      ta.value = d.text;
      ta.setSelectionRange(a + rep.length, a + rep.length);
    }
    findStep(false);
    renderTabs();
  };
  const replaceAll = () => {
    computeMatches();
    const d = cur(), n = find.matches.length;
    if (!n) return;
    const q = $('fq').value;
    const re = new RegExp(find.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), find.case ? 'g' : 'gi');
    const rep = find.regex ? $('fr').value.replace(/\$\{(\w+)\}/g, '$<$1>') : $('fr').value.replace(/\$/g, '$$$$');
    d.text = d.text.replace(re, rep);
    ta.value = d.text;
    computeMatches(); renderCode(); renderTabs(); renderFindCount();
    say(`Replaced ${n} match${n === 1 ? '' : 'es'}`);
  };
  $('fq').addEventListener('input', () => { computeMatches(); renderCode(); renderFindCount(); });
  $('fq').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey); $('fq').focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    else if (e.key === 'Tab' && find.replace) { e.preventDefault(); $('fr').focus(); }
  });
  $('fr').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); replaceNext(); $('fr').focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
  });
  $('fcase').addEventListener('click', () => { find.case = !find.case; $('fcase').classList.toggle('on', find.case); computeMatches(); renderCode(); renderFindCount(); });
  $('fregex').addEventListener('click', () => { find.regex = !find.regex; $('fregex').classList.toggle('on', find.regex); computeMatches(); renderCode(); renderFindCount(); });
  $('fnext').addEventListener('click', () => findStep(false));
  $('fprev').addEventListener('click', () => findStep(true));
  $('frnext').addEventListener('click', replaceNext);
  $('frall').addEventListener('click', replaceAll);
  $('fclose').addEventListener('click', closeFind);

  // ---------------------------------------------------------------- commands
  const save = () => {
    const d = cur();
    if (shown !== null || !d) return;
    if (!d.path) { say('Save As takes a typed path in Supreme; this demo keeps untitled tabs in memory'); return; }
    d.saved = d.text;
    FILES[d.path] = d.text;
    say(`Saved ${ROOT}/${d.path}`);
    renderTabs();
  };
  const newFile = () => {
    const d = newDoc(null, '', 'Plain Text', 'no match');
    tabs.push(d.id);
    activate(d.id);
    ta.focus();
    return d;
  };
  const setFont = (n) => {
    fontSize = Math.max(9, Math.min(28, n));
    app.style.setProperty('--fs', fontSize + 'px');
    say(`Font size ${fontSize}`);
    renderCode();
  };
  const setTheme = (name) => {
    theme = name;
    for (const [k, v] of Object.entries(THEMES[name])) app.style.setProperty('--' + k, v);
    say(`Theme: ${name}`);
  };

  const commands = () => {
    const list = [
      ['File: New File', 'Ctrl+N', newFile],
      ['File: Save', 'Ctrl+S', save],
      ['File: Close Tab', 'Ctrl+W', () => active !== null && closeTab(active)],
      ['Find: Find', 'Ctrl+F', () => openFind(false)],
      ['Find: Find and Replace', 'Ctrl+Shift+F', () => openFind(true)],
      ['View: Font Size Bigger', 'Ctrl+=', () => setFont(fontSize + 1)],
      ['View: Font Size Smaller', 'Ctrl+-', () => setFont(fontSize - 1)],
      ['View: Font Size Default', 'Ctrl+0', () => setFont(14)],
      ['Terminal: New Terminal', '', () => newSession('')],
    ];
    for (const s of sessions) list.push([`Terminal: Show ${s.name()}`, '', () => showSession(s.id)]);
    if (shown !== null) {
      list.push(['Terminal: Rename', '', () => startRename(shown)], ['Terminal: Restart', '', () => restartSession(shown)], ['Terminal: Close', '', () => closeSession(shown)]);
    }
    for (const t of Object.keys(THEMES)) list.push([`Theme: ${t}`, t === theme ? 'current' : '', () => setTheme(t)]);
    for (const l of LANGS) list.push([`Set Syntax: ${l}`, '', () => setSyntax(l)]);
    list.push(['Set Syntax: Auto-detect', '', () => setSyntax(null)]);
    for (const [path] of Object.entries(FILES)) list.push([`Open: ${path}`, '', () => { openFile(path); ta.focus(); }]);
    return list;
  };
  const setSyntax = (lang) => {
    const d = cur();
    if (!d || shown !== null) return;
    if (lang) { d.lang = lang; d.source = 'set by you'; }
    else {
      const fl = firstLine(d.text), g = guess(d.text);
      d.lang = d.path ? byName(d.path) : fl || g || 'Plain Text';
      d.source = d.path ? 'file name' : fl ? 'first line' : g ? 'guessed' : 'no match';
    }
    renderCode(); renderStatus();
  };

  // ---------------------------------------------------------------- palette
  const pal = { items: [], sel: 0, back: null };
  const score = (q, text) => {
    if (!q) return { s: 0, at: [] };
    const t = text.toLowerCase(), at = [];
    let s = 0, j = 0, prev = -2;
    for (const ch of q.toLowerCase()) {
      if (ch === ' ') continue;
      const k = t.indexOf(ch, j);
      if (k < 0) return null;
      s += k === prev + 1 ? 5 : 1;
      if (k === 0 || /[\s:]/.test(t[k - 1])) s += 4;
      at.push(k); prev = k; j = k + 1;
    }
    return { s: s - text.length * 0.02, at };
  };
  const openPalette = (prefill = '') => {
    pal.back = document.activeElement;
    $('palette').classList.remove('hidden');
    $('pq').value = prefill;
    $('pq').focus();
    filterPalette();
  };
  const closePalette = (refocus = true) => {
    $('palette').classList.add('hidden');
    if (refocus) (shown !== null ? term : ta).focus();
  };
  const filterPalette = () => {
    const q = $('pq').value.trim();
    pal.items = commands().map(([name, key, run]) => ({ name, key, run, m: score(q, name) }))
      .filter((c) => c.m)
      .sort((a, b) => b.m.s - a.m.s)
      .slice(0, 60);
    pal.sel = 0;
    renderPalette();
  };
  const renderPalette = () => {
    const el = $('plist');
    if (!pal.items.length) { el.innerHTML = '<div class="pempty">No matching command</div>'; return; }
    el.innerHTML = pal.items.map((c, i) => {
      let name = '';
      [...c.name].forEach((ch, k) => { name += c.m.at.includes(k) ? `<b>${esc(ch)}</b>` : esc(ch); });
      return `<div class="pitem${i === pal.sel ? ' sel' : ''}" data-i="${i}"><span>${name}</span><span class="k">${esc(c.key)}</span></div>`;
    }).join('');
    el.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  };
  const runPalette = (i) => {
    const c = pal.items[i];
    if (!c) return;
    closePalette();
    c.run();
  };
  $('pq').addEventListener('input', filterPalette);
  $('pq').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); pal.sel = Math.min(pal.sel + 1, pal.items.length - 1); renderPalette(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); pal.sel = Math.max(pal.sel - 1, 0); renderPalette(); }
    else if (e.key === 'Enter') { e.preventDefault(); runPalette(pal.sel); }
    else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  });
  $('plist').addEventListener('mousedown', (e) => {
    const it = e.target.closest('.pitem');
    if (it) { e.preventDefault(); runPalette(+it.dataset.i); }
  });
  $('pq').addEventListener('blur', () => setTimeout(() => {
    if (!$('palette').contains(document.activeElement)) $('palette').classList.add('hidden');
  }, 120));

  // ---------------------------------------------------------------- menus
  const showMenu = (el, x, y, items) => {
    const r = app.getBoundingClientRect();
    el.innerHTML = items.map((it, i) => (it === '-' ? '<div class="dsep"></div>' : `<div class="ditem" data-i="${i}"><span>${esc(it[0])}</span><span class="k">${esc(it[2] || '')}</span></div>`)).join('');
    el.classList.remove('hidden');
    el.style.left = Math.min(x - r.left, r.width - el.offsetWidth - 6) + 'px';
    el.style.top = Math.min(y - r.top, r.height - el.offsetHeight - 6) + 'px';
    el.onmousedown = (e) => {
      const d = e.target.closest('.ditem');
      if (!d) return;
      e.preventDefault();
      hideMenus();
      items[+d.dataset.i][1]();
    };
  };
  const hideMenus = () => {
    $('dropdown').classList.add('hidden');
    $('ctxmenu').classList.add('hidden');
    document.querySelectorAll('.menubar span').forEach((s) => s.classList.remove('open'));
  };
  const MENUS = {
    file: () => [['New File', newFile, 'Ctrl+N'], ['Save', save, 'Ctrl+S'], ['Close Tab', () => active !== null && closeTab(active), 'Ctrl+W']],
    find: () => [['Find…', () => openFind(false), 'Ctrl+F'], ['Find and Replace…', () => openFind(true), 'Ctrl+Shift+F']],
    view: () => [['Command Palette…', () => openPalette(), 'Ctrl+Shift+P'], '-', ['Font Size Bigger', () => setFont(fontSize + 1), 'Ctrl+='], ['Font Size Smaller', () => setFont(fontSize - 1), 'Ctrl+-'], ['Font Size Default', () => setFont(14), 'Ctrl+0']],
    terminal: () => [['New Terminal', () => newSession('')], ...(sessions.length ? ['-'] : []), ...sessions.map((s) => [s.name(), () => showSession(s.id)])],
    prefs: () => [...Object.keys(THEMES).map((t) => [`Theme: ${t}`, () => setTheme(t), t === theme ? '✓' : '']), '-',
      ['Open Config Folder', () => say('Opens ~/.config/supreme (or %APPDATA%\\supreme) in the real app')],
      ['Terminal (terminal.toml)', () => say('terminal.toml picks the shell: wsl.exe on Windows, $SHELL on Linux, or anything you name')]],
  };
  document.querySelectorAll('.menubar span').forEach((s) => {
    s.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const wasOpen = s.classList.contains('open');
      hideMenus();
      if (wasOpen) return;
      s.classList.add('open');
      const r = s.getBoundingClientRect();
      showMenu($('dropdown'), r.left, r.bottom + 2, MENUS[s.dataset.menu]());
    });
  });
  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.dropdown, .ctxmenu, .menubar')) hideMenus();
  });

  // ---------------------------------------------------------------- terminals
  const sessionById = (id) => sessions.find((s) => s.id === id);
  const absDir = (rel) => (rel ? ROOT + '/' + rel : ROOT);
  const tilde = (p) => (p === HOME ? '~' : p.startsWith(HOME + '/') ? '~' + p.slice(HOME.length) : p);

  const makeSession = (folderRel) => {
    const s = {
      id: nextId++, folder: folderRel, custom: null, auto: baseName(folderRel ? folderRel : 'acme-shop'),
      cwd: absDir(folderRel), lines: [], input: '', hist: [], hidx: -1, job: null, running: null,
      finished: null, unseen: false, exited: null, last: 0, renaming: false,
      name() { return this.custom || this.auto; },
    };
    sessions.push(s);
    assignNames();
    return s;
  };
  const assignNames = () => {
    const seen = {};
    for (const s of sessions) {
      const base = baseName(s.folder || 'acme-shop');
      seen[base] = (seen[base] || 0) + 1;
      s.auto = seen[base] === 1 ? base : `${base} ${seen[base]}`;
    }
  };
  const newSession = (folderRel) => {
    const s = makeSession(folderRel);
    showSession(s.id);
    return s;
  };
  const showSession = (id) => {
    storeView();
    shown = id;
    const s = sessionById(id);
    s.unseen = false;
    if (!s.running) s.finished = null;
    if (find.open) { find.open = false; $('findbar').classList.add('hidden'); }
    render();
    term.focus({ preventScroll: true });
  };
  const closeSession = (id) => {
    const s = sessionById(id);
    if (s.job) s.job.cancel(true);
    sessions.splice(sessions.indexOf(s), 1);
    assignNames();
    if (shown === id) { shown = null; activate(active); ta.focus(); }
    else render();
  };
  const restartSession = (id) => {
    const s = sessionById(id);
    if (s.job) s.job.cancel(true);
    Object.assign(s, { lines: [], input: '', job: null, running: null, finished: null, unseen: false, exited: null, last: 0, cwd: absDir(s.folder) });
    render();
    if (shown === id) term.focus();
  };
  const startRename = (id) => {
    sessionById(id).renaming = true;
    renderRows();
    const inp = $('termrows').querySelector('input');
    if (inp) { inp.focus(); inp.select(); }
  };

  const markOf = (s) => {
    if (s.exited !== null) return s.exited === 0 ? 'ok' : 'bad';
    if (s.running) return 'run';
    if (s.finished !== null) return s.finished === 0 ? 'ok' : 'bad';
    if (s.unseen) return 'new';
    return 'idle';
  };

  const renderRows = () => {
    const el = $('termrows');
    el.innerHTML = '';
    $('termhint').classList.toggle('hidden', sessions.length > 0);
    for (const s of sessions) {
      const r = document.createElement('div');
      r.className = 'trow' + (s.id === shown ? ' active' : '');
      const sub = s.exited !== null ? `<div class="tsub dim">exited, code ${s.exited}</div>` : s.running ? `<div class="tsub">${esc(s.running)}</div>` : '';
      r.innerHTML = s.renaming
        ? `<div class="tl"><span class="mark ${markOf(s)}"></span><input value="${esc(s.name())}"></div>`
        : `<div class="tl"><span class="mark ${markOf(s)}"></span><span class="tname">${esc(s.name())}</span></div>${sub}`;
      r.addEventListener('click', (e) => { if (!s.renaming && e.button === 0) showSession(s.id); });
      r.addEventListener('dblclick', () => startRename(s.id));
      r.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showMenu($('ctxmenu'), e.clientX, e.clientY, [['Rename', () => startRename(s.id)], ['Restart', () => restartSession(s.id)], ['Close', () => closeSession(s.id)]]);
      });
      const inp = r.querySelector('input');
      if (inp) {
        const done = (keep) => {
          if (!s.renaming) return;
          s.renaming = false;
          if (keep) s.custom = inp.value.trim() || null;
          render();
        };
        inp.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') done(true);
          if (e.key === 'Escape') done(false);
        });
        inp.addEventListener('blur', () => done(true));
      }
      el.appendChild(r);
    }
  };

  const renderTermBar = () => {
    const bar = $('termbar');
    if (shown === null) { bar.classList.add('hidden'); return; }
    const s = sessionById(shown);
    bar.classList.remove('hidden');
    const state = s.exited !== null ? `<span class="tx">exited with code ${s.exited}</span>` : s.running ? `<span class="tr">running ${esc(s.running)}</span>` : '';
    bar.innerHTML = `<span class="tn">${esc(s.name())}</span><span class="tc">${esc(s.cwd)}</span>${state}<span class="sp"></span><button data-a="rename">Rename</button><button data-a="restart">Restart</button><button data-a="close">Close</button>`;
    bar.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      ({ rename: startRename, restart: restartSession, close: closeSession })[b.dataset.a](s.id);
    }));
  };

  // A terminal line is a list of [text, class] runs; paths and URLs become links.
  const LINK = /(https?:\/\/[^\s'")]+)|((?:\.{1,2}\/|\/)?(?:[\w.-]+\/)*[\w.-]+\.(?:rs|toml|md|gitignore)(?::\d+(?::\d+)?)?)/g;
  const runHtml = (text, cls) => {
    let out = '', last = 0, m;
    LINK.lastIndex = 0;
    while ((m = LINK.exec(text))) {
      out += esc(text.slice(last, m.index));
      out += `<span class="lnk" data-t="${esc(m[0])}">${esc(m[0])}</span>`;
      last = m.index + m[0].length;
    }
    out += esc(text.slice(last));
    return cls ? `<span class="${cls}">${out}</span>` : out;
  };
  const lineHtml = (runs) => (typeof runs === 'string' ? runHtml(runs, '') : runs.map((r) => (typeof r === 'string' ? runHtml(r, '') : runHtml(r[0], r[1]))).join(''));
  const promptHtml = (s) => `<span class="pr-u">dev@acme</span>:<span class="pr-p">${esc(tilde(s.cwd))}</span>$ `;

  const print = (s, runs) => {
    s.lines.push(lineHtml(runs));
    if (s.lines.length > 2000) s.lines.splice(0, s.lines.length - 2000);
    if (s.id !== shown) s.unseen = true;
    if (s.id === shown) renderTerminal(); else renderRows();
  };

  const renderTerminal = () => {
    if (shown === null) return;
    const s = sessionById(shown);
    let html = s.lines.join('\n');
    if (s.exited === null) {
      if (s.lines.length) html += '\n';
      html += s.job ? '<span class="caret"> </span>' : promptHtml(s) + esc(s.input) + '<span class="caret"> </span>';
    }
    term.innerHTML = html;
    term.classList.toggle('exited', s.exited !== null);
    term.scrollTop = term.scrollHeight;
  };

  const termSize = () => {
    const probe = document.createElement('span');
    probe.textContent = 'MMMMMMMMMM';
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    term.appendChild(probe);
    const w = probe.getBoundingClientRect().width / 10 || 8;
    probe.remove();
    const lh = fontSize * 1.42;
    return { cols: Math.max(20, Math.floor((term.clientWidth - 20) / w)), rows: Math.max(5, Math.floor((term.clientHeight - 32) / lh)) };
  };

  // ---- the toy shell
  const resolve = (cwd, p) => {
    if (!p || p === '~') return HOME;
    if (p.startsWith('~/')) p = HOME + p.slice(1);
    const parts = (p.startsWith('/') ? p : cwd + '/' + p).split('/');
    const out = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') out.pop(); else out.push(part);
    }
    return '/' + out.join('/');
  };
  const relOf = (abs) => (abs === ROOT ? '' : abs.startsWith(ROOT + '/') ? abs.slice(ROOT.length + 1) : null);
  const isDirAbs = (abs) => abs === '/' || abs === '/home' || abs === HOME || (relOf(abs) !== null && dirsOf().has(relOf(abs)));
  const isFileAbs = (abs) => relOf(abs) !== null && relOf(abs) in FILES;
  const listDir = (abs, all) => {
    if (abs === HOME) return [['acme-shop', true]].concat(all ? [['.bashrc', false]] : []);
    if (abs === '/home') return [['dev', true]];
    if (abs === '/') return ['bin', 'etc', 'home', 'tmp', 'usr'].map((n) => [n, true]);
    const rel = relOf(abs);
    const prefix = rel ? rel + '/' : '';
    const names = new Map();
    for (const p of [...dirsOf(), ...Object.keys(FILES)]) {
      if (p && p.startsWith(prefix) && p !== rel) {
        const n = p.slice(prefix.length).split('/')[0];
        names.set(n, dirsOf().has(prefix + n));
      }
    }
    return [...names].filter(([n]) => all || !n.startsWith('.')).sort((a, b) => a[0].localeCompare(b[0]));
  };
  const parseArgs = (line) => {
    const out = [];
    const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let m;
    while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3]);
    return out;
  };

  const later = (s, steps, code, onDone) => {
    // steps: [delayMs, runs|function]
    let i = 0, timer = 0, cancelled = false;
    const job = {
      cancel(silent) {
        if (cancelled) return;
        cancelled = true; clearTimeout(timer);
        if (!silent) finish(s, 130, [['^C', '']]);
      },
    };
    const tick = () => {
      if (cancelled) return;
      if (i >= steps.length) { const c = typeof code === 'function' ? code() : code; finish(s, c); onDone && onDone(); return; }
      const [delay, what] = steps[i++];
      timer = setTimeout(() => {
        if (cancelled) return;
        if (typeof what === 'function') what(); else if (what !== null) print(s, what);
        tick();
      }, delay);
    };
    s.job = job;
    tick();
    return job;
  };

  const finish = (s, code, extra) => {
    if (extra) print(s, extra);
    s.job = null; s.running = null; s.last = code;
    s.finished = code;
    if (s.id !== shown) s.unseen = true;
    render();
  };

  const cargo = (s, args) => {
    const sub = args[0];
    const compile = [[350, [['   Compiling', 'green bold'], ' acme-shop v0.3.0 (/home/dev/acme-shop)']]];
    if (sub === 'run') {
      return later(s, [...compile, [700, [['    Finished', 'green bold'], ' `dev` profile [unoptimized + debuginfo] target(s) in 1.08s']], [120, [['     Running', 'green bold'], ' `target/debug/acme-shop`']], [80, 'Total: $40.50']], 0);
    }
    if (sub === 'build' || sub === 'check') {
      return later(s, [...compile, [800, [['    Finished', 'green bold'], ' `dev` profile [unoptimized + debuginfo] target(s) in 1.12s']]], 0);
    }
    if (sub === 'test') {
      const cart = FILES['src/cart.rs'];
      const lines = cart.split('\n');
      const li = lines.findIndex((l) => l.includes('todo!('));
      const failing = li >= 0;
      const where = failing ? `src/cart.rs:${li + 1}:${lines[li].indexOf('todo!(') + 1}` : '';
      const steps = [...compile,
        [900, [['    Finished', 'green bold'], ' `test` profile [unoptimized + debuginfo] target(s) in 1.42s']],
        [120, [['     Running', 'green bold'], ' unittests src/main.rs (target/debug/deps/acme_shop-3f1c9a2be07d1e55)']],
        [60, ''], [60, 'running 2 tests'],
        [300, [['test cart::tests::free_shipping_over_fifty ... ', ''], ['ok', 'green']]],
        [250, [['test cart::tests::ten_percent_off ... ', ''], failing ? ['FAILED', 'red'] : ['ok', 'green']]],
      ];
      if (failing) {
        steps.push([60, ''], [10, 'failures:'], [10, ''], [10, '---- cart::tests::ten_percent_off stdout ----'], [10, ''],
          [10, `thread 'cart::tests::ten_percent_off' panicked at ${where}:`], [10, 'not yet implemented: discount codes: TEN'],
          [10, 'note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace'], [10, ''], [10, ''],
          [10, 'failures:'], [10, '    cart::tests::ten_percent_off'], [10, ''],
          [10, [['test result: ', ''], ['FAILED', 'red'], ['. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s', '']]], [10, ''],
          [10, [['error', 'red bold'], [': test failed, to rerun pass `--bin acme-shop`', '']]],
          [10, [['Tip: hold Ctrl and click ', 'dim'], [where, 'dim'], [' to open it at that line.', 'dim']]]);
        return later(s, steps, 101);
      }
      steps.push([60, ''], [10, [['test result: ', ''], ['ok', 'green'], ['. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s', '']]], [200, ''],
        [10, [['     Running', 'green bold'], ' tests/checkout.rs (target/debug/deps/checkout-8a2d4c1f9b3e6a70)']], [10, ''], [10, 'running 1 test'],
        [200, [['test empty_cart_pays_shipping ... ', ''], ['ok', 'green']]], [10, ''],
        [10, [['test result: ', ''], ['ok', 'green'], ['. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s', '']]]);
      return later(s, steps, 0);
    }
    print(s, 'Usage: cargo <build|check|run|test>   (this demo knows those four)');
    return 1;
  };

  const HELP = [
    [['This is a pretend shell running in your browser. It knows:', 'yel']],
    '  ls [-a] [path]   cd [path]   pwd   cat <file>   echo …   grep [-n] [-i] <pattern> [path…]',
    '  cargo build | run | test     git status | log      sleep <seconds>   true   false   exit [code]',
    '  python3 -m http.server       sup <file> (opens it in the editor)       clear   history   whoami',
    '',
    [['Ctrl+C', 'bold'], [' stops a running command, ', ''], ['↑ ↓', 'bold'], [' walk the history, ', ''], ['Tab', 'bold'], [' completes paths, ', ''], ['Ctrl+click', 'bold'], [' opens file:line.', '']],
  ];

  const run = (s, line) => {
    const args = parseArgs(line.replace(/\$\?/g, String(s.last)).replace(/\$(USER|HOME|PWD)\b/g, (_, v) => ({ USER: 'dev', HOME, PWD: s.cwd })[v]));
    const cmd = args.shift();
    const out = (r) => print(s, r);
    const fail = (msg, code = 1) => { out(msg); return code; };
    switch (cmd) {
      case 'help': HELP.forEach(out); return 0;
      case 'clear': s.lines = []; return 0;
      case 'pwd': out(s.cwd); return 0;
      case 'whoami': out('dev'); return 0;
      case 'hostname': out('acme'); return 0;
      case 'date': out(new Date().toString().replace(/ GMT.*/, '')); return 0;
      case 'uname': out(args.includes('-a') ? 'Linux acme 6.8.0 #1 SMP x86_64 GNU/Linux' : 'Linux'); return 0;
      case 'echo': out(args.join(' ')); return 0;
      case 'true': return 0;
      case 'false': return 1;
      case 'history': s.hist.forEach((h, i) => out(`${String(i + 1).padStart(5)}  ${h}`)); return 0;
      case 'cd': {
        const to = resolve(s.cwd, args[0]);
        if (!isDirAbs(to)) return fail(`bash: cd: ${args[0]}: No such file or directory`);
        s.cwd = to;
        return 0;
      }
      case 'ls': case 'll': case 'la': {
        const all = cmd !== 'ls' || args.some((a) => /^-\w*a/.test(a));
        const long = cmd === 'll' || args.some((a) => /^-\w*l/.test(a));
        const paths = args.filter((a) => !a.startsWith('-'));
        const target = resolve(s.cwd, paths[0] || '.');
        if (isFileAbs(target)) { out(paths[0]); return 0; }
        if (!isDirAbs(target)) return fail(`ls: cannot access '${paths[0]}': No such file or directory`, 2);
        const items = listDir(target, all);
        if (long) {
          out(`total ${items.length * 4}`);
          for (const [n, d] of items) {
            const rel = relOf(target);
            const size = d ? 4096 : (FILES[(rel ? rel + '/' : '') + n] || '').length;
            out([[`${d ? 'drwxr-xr-x' : '-rw-r--r--'} 1 dev dev ${String(size).padStart(5)} Dec  9 10:24 `, ''], [n, d ? 'blue' : '']]);
          }
        } else if (items.length) {
          const runs = [];
          items.forEach(([n, d], i) => { if (i) runs.push(['  ', '']); runs.push([n, d ? 'blue' : '']); });
          out(runs);
        }
        return 0;
      }
      case 'cat': case 'less': case 'more': case 'head': {
        if (!args.length) return fail(`${cmd}: missing file operand`);
        for (const a of args.filter((x) => !x.startsWith('-'))) {
          const abs = resolve(s.cwd, a);
          if (abs === HOME + '/.bashrc') { out("PS1='dev@acme:\\w$ '"); continue; }
          if (isDirAbs(abs)) { out(`${cmd}: ${a}: Is a directory`); continue; }
          if (!isFileAbs(abs)) return fail(`${cmd}: ${a}: No such file or directory`);
          let text = FILES[relOf(abs)].replace(/\n$/, '');
          if (cmd === 'head') text = text.split('\n').slice(0, 10).join('\n');
          text.split('\n').forEach((l) => s.lines.push(esc(l)));
        }
        if (s.id === shown) renderTerminal();
        return 0;
      }
      case 'grep': case 'rg': {
        const flags = args.filter((a) => a.startsWith('-')).join('');
        const rest = args.filter((a) => !a.startsWith('-'));
        const pat = rest.shift();
        if (!pat) return fail('Usage: grep [-n] [-i] PATTERN [PATH...]', 2);
        const showN = cmd === 'rg' || flags.includes('n');
        let re;
        try { re = new RegExp(pat, flags.includes('i') ? 'i' : ''); } catch (e) { return fail(`grep: bad pattern: ${pat}`, 2); }
        const targets = (rest.length ? rest : ['.']).map((p) => resolve(s.cwd, p));
        const files = [];
        for (const t of targets) {
          if (isFileAbs(t)) files.push(relOf(t));
          else if (isDirAbs(t) && relOf(t) !== null) {
            const rel = relOf(t);
            Object.keys(FILES).filter((f) => !rel || f.startsWith(rel + '/')).sort().forEach((f) => files.push(f));
          }
        }
        const recursive = files.length > 1 || cmd === 'rg' || (rest.length === 0);
        let hits = 0;
        const cwdRel = relOf(s.cwd);
        for (const f of files) {
          const shownPath = cwdRel === null ? ROOT + '/' + f : cwdRel && f.startsWith(cwdRel + '/') ? f.slice(cwdRel.length + 1) : cwdRel ? '../'.repeat(cwdRel.split('/').length) + f : f;
          FILES[f].split('\n').forEach((l, i) => {
            const m = re.exec(l);
            if (!m) return;
            hits++;
            const runs = [];
            if (recursive) runs.push([shownPath, 'mag'], [':', 'cyan']);
            if (showN) runs.push([String(i + 1), 'green'], [':', 'cyan']);
            runs.push([l.slice(0, m.index), ''], [m[0], 'red bold'], [l.slice(m.index + m[0].length), '']);
            out(runs);
          });
        }
        return hits ? 0 : 1;
      }
      case 'git': {
        if (args[0] === 'status') {
          const changed = Object.keys(FILES).filter((f) => FILES[f] !== ORIGINAL[f]);
          out('On branch master');
          if (!changed.length) { out('nothing to commit, working tree clean'); return 0; }
          out('Changes not staged for commit:');
          changed.forEach((f) => out([['        modified:   ', 'red'], [f, 'red']]));
          return 0;
        }
        if (args[0] === 'log') {
          [['9c41e2a', 'Add free shipping over $50'], ['5d0b7f3', 'Merge cart lines for the same product'], ['a17c2e8', 'Start the cart']].forEach(([h, m], i) => {
            out([[`commit ${h}${'0'.repeat(33)}`, 'yel'], [i === 0 ? ' (HEAD -> master)' : '', 'cyan']]);
            out('Author: Dev <dev@example.com>'); out(''); out('    ' + m); out('');
          });
          return 0;
        }
        return fail('This demo knows git status and git log.');
      }
      case 'cargo': return cargo(s, args);
      case 'sleep': {
        const n = Math.min(parseFloat(args[0]) || 0, 600);
        return later(s, [[n * 1000, null]], 0);
      }
      case 'python3': case 'python': {
        if (args[0] === '-m' && args[1] === 'http.server') {
          const port = args.find((a) => /^\d+$/.test(a)) || '8000';
          out(`Serving HTTP on 127.0.0.1 port ${port} (http://127.0.0.1:${port}/) ...`);
          return later(s, [[3600 * 1000, null]], 0);
        }
        return fail([['The demo shell has no Python. In Supreme this is your real shell, so python3, node and friends just work.', 'dim']], 0);
      }
      case 'sup': case 'subl': {
        if (!args[0]) return fail('Usage: sup FILE');
        const abs = resolve(s.cwd, args[0]);
        if (!isFileAbs(abs)) return fail(`sup: ${args[0]}: not a file in this demo`);
        setTimeout(() => { openFile(relOf(abs)); ta.focus(); }, 150);
        return 0;
      }
      case 'exit': {
        const code = parseInt(args[0] || String(s.last), 10) || 0;
        out('exit');
        s.exited = code;
        render();
        return null;
      }
      case 'vim': case 'vi': case 'nano': case 'htop': case 'top': case 'tmux': case 'man': case 'emacs':
        return fail([[`${cmd} runs in the real Supreme (full-screen programs, tmux splits and mouse mode included). This browser demo only pretends to be a shell.`, 'dim']], 0);
      case 'rm': case 'mv': case 'cp': case 'touch': case 'mkdir':
        return fail([[`${cmd}: the demo's files can only be changed from the editor. Edit a file and press Ctrl+S, then try cat or git status.`, 'dim']], 1);
      case 'sudo': return fail('dev is not in the sudoers file. This incident will be reported.', 1);
      default:
        return fail(`bash: ${cmd}: command not found`, 127);
    }
  };

  const submit = (s) => {
    const line = s.input;
    s.input = ''; s.hidx = -1;
    s.lines.push(promptHtml(s) + esc(line));
    s.finished = null;
    if (!line.trim()) { renderTerminal(); return; }
    s.hist.push(line);
    const r = run(s, line.trim());
    if (r && typeof r === 'object') {
      s.running = line.trim();
      render();
      return;
    }
    if (r !== null) { s.last = r; s.finished = r; }
    render();
  };

  const complete = (s) => {
    const m = s.input.match(/(\S*)$/);
    const word = m[1];
    const dirPart = word.includes('/') ? word.slice(0, word.lastIndexOf('/') + 1) : '';
    const base = word.slice(dirPart.length);
    const dirAbs = resolve(s.cwd, dirPart || '.');
    if (!isDirAbs(dirAbs)) return;
    const opts = listDir(dirAbs, base.startsWith('.')).filter(([n]) => n.startsWith(base));
    if (opts.length === 1) {
      const [n, d] = opts[0];
      s.input = s.input.slice(0, s.input.length - word.length) + dirPart + n + (d ? '/' : ' ');
    } else if (opts.length > 1) {
      let p = opts[0][0];
      for (const [n] of opts) while (!n.startsWith(p)) p = p.slice(0, -1);
      if (p.length > base.length) s.input = s.input.slice(0, s.input.length - word.length) + dirPart + p;
      else {
        s.lines.push(promptHtml(s) + esc(s.input));
        s.lines.push(opts.map(([n, d]) => (d ? `<span class="blue">${esc(n)}/</span>` : esc(n))).join('  '));
      }
    }
    renderTerminal();
  };

  term.addEventListener('keydown', (e) => {
    const s = sessionById(shown);
    if (!s) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === 'Control' || e.key === 'Meta') { term.classList.add('ctrl'); return; }
    if (ctrl && e.shiftKey && (e.key === 'P' || e.key === 'p')) return; // the palette
    if (ctrl && ['=', '+', '-', '0'].includes(e.key)) return;              // font size
    if (ctrl && e.shiftKey && (e.key === 'C' || e.key === 'c')) {
      e.preventDefault();
      const sel = String(window.getSelection());
      if (sel && navigator.clipboard) navigator.clipboard.writeText(sel).then(() => say('Copied'), () => {});
      return;
    }
    if (ctrl && e.shiftKey && (e.key === 'V' || e.key === 'v')) return; // let the paste event come
    if (s.exited !== null) return;
    if (ctrl && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      if (s.job) s.job.cancel(false);
      else { s.lines.push(promptHtml(s) + esc(s.input) + '^C'); s.input = ''; renderTerminal(); }
      return;
    }
    if (s.job) { if (!ctrl) e.preventDefault(); return; }
    if (ctrl && e.key === 'l') { e.preventDefault(); s.lines = []; renderTerminal(); return; }
    if (ctrl && e.key === 'u') { e.preventDefault(); s.input = ''; renderTerminal(); return; }
    if (ctrl && e.key === 'p') { e.preventDefault(); histStep(s, -1); return; }
    if (ctrl && e.key === 'n') { e.preventDefault(); histStep(s, 1); return; }
    if (e.key === 'Enter') { e.preventDefault(); submit(s); return; }
    if (e.key === 'Backspace') { e.preventDefault(); s.input = s.input.slice(0, -1); renderTerminal(); return; }
    if (e.key === 'Tab') { e.preventDefault(); complete(s); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); histStep(s, -1); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); histStep(s, 1); return; }
    if (e.key === 'Escape') { e.preventDefault(); return; }
    if (e.key.length === 1 && !ctrl && !e.altKey) {
      e.preventDefault();
      s.input += e.key;
      renderTerminal();
    }
  });
  const histStep = (s, d) => {
    if (!s.hist.length) return;
    s.hidx = s.hidx < 0 ? (d < 0 ? s.hist.length - 1 : -1) : s.hidx + d;
    if (s.hidx >= s.hist.length) s.hidx = -1;
    s.hidx = Math.max(-1, s.hidx);
    s.input = s.hidx < 0 ? '' : s.hist[s.hidx];
    renderTerminal();
  };
  term.addEventListener('keyup', (e) => { if (e.key === 'Control' || e.key === 'Meta') term.classList.remove('ctrl'); });
  term.addEventListener('blur', () => term.classList.remove('ctrl'));
  term.addEventListener('mousemove', (e) => term.classList.toggle('ctrl', e.ctrlKey || e.metaKey));
  term.addEventListener('paste', (e) => {
    const s = sessionById(shown);
    if (!s || s.job || s.exited !== null) return;
    e.preventDefault();
    s.input += (e.clipboardData.getData('text') || '').replace(/\r?\n/g, ' ');
    renderTerminal();
  });
  term.addEventListener('click', (e) => {
    const l = e.target.closest('.lnk');
    if (l && (e.ctrlKey || e.metaKey)) { e.preventDefault(); openTarget(l.dataset.t); return; }
    if (!String(window.getSelection())) term.focus();
  });

  const openTarget = (t) => {
    if (/^https?:/.test(t)) {
      if (/^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)/.test(t)) { say('That address is inside the pretend shell; in Supreme it opens in your browser'); return; }
      window.open(t, '_blank', 'noopener');
      return;
    }
    const m = t.match(/^(.*?)(?::(\d+))?(?::(\d+))?$/);
    const s = sessionById(shown);
    let rel = relOf(resolve(s.cwd, m[1]));
    if (rel === null || !(rel in FILES)) rel = relOf(resolve(ROOT, m[1]));
    if (rel === null || !(rel in FILES)) { say(`${m[1]}: no such file`); return; }
    const d = openFile(rel);
    const line = Math.max(1, +(m[2] || 1)), col = Math.max(1, +(m[3] || 1));
    const lines = d.text.split('\n');
    let pos = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length - 1); i++) pos += lines[i].length + 1;
    pos += Math.min(col - 1, lines[Math.min(line - 1, lines.length - 1)].length);
    select(pos, pos);
    renderCode(); renderStatus();
    say(`Opened ${rel} at line ${line}, column ${col}`);
  };

  // ---------------------------------------------------------------- render all
  const render = () => {
    const termShown = shown !== null;
    $('editor').classList.toggle('hidden', termShown);
    term.classList.toggle('hidden', !termShown);
    if (termShown) renderTerminal(); else renderCode();
    renderTabs(); renderTree(); renderRows(); renderTermBar(); renderStatus();
  };

  // ---------------------------------------------------------------- keys
  document.addEventListener('keydown', (e) => {
    if (!app.contains(document.activeElement) && document.activeElement !== app) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (!ctrl) {
      if (e.key === 'Escape' && !$('palette').classList.contains('hidden')) closePalette();
      return;
    }
    const k = e.key.toLowerCase();
    if (e.shiftKey && k === 'p') { e.preventDefault(); openPalette(); return; }
    if (k === '=' || k === '+') { e.preventDefault(); setFont(fontSize + 1); return; }
    if (k === '-') { e.preventDefault(); setFont(fontSize - 1); return; }
    if (k === '0') { e.preventDefault(); setFont(14); return; }
    if (shown !== null && document.activeElement === term) return; // everything else is the shell's
    if (k === 'p') { e.preventDefault(); openPalette(); return; }
    if (k === 's') { e.preventDefault(); save(); return; }
    if (k === 'f') { e.preventDefault(); openFind(e.shiftKey); return; }
    if (k === 'h') { e.preventDefault(); openFind(true); return; }
    if (k === 'pagedown' || k === 'pageup') {
      e.preventDefault();
      if (!tabs.length) return;
      const i = Math.max(0, tabs.indexOf(active));
      activate(tabs[(i + (k === 'pagedown' ? 1 : tabs.length - 1)) % tabs.length]);
      ta.focus();
    }
  });
  $('newterm').addEventListener('click', () => newSession(''));
  window.addEventListener('resize', () => renderStatus());

  // ---------------------------------------------------------------- guided tour
  const typeInto = (s, text, then) => {
    let i = 0;
    const step = () => {
      if (s.job || s.exited !== null) return;
      if (i < text.length) { s.input += text[i++]; renderTerminal(); setTimeout(step, 55); }
      else setTimeout(() => { submit(s); then && then(); }, 250);
    };
    step();
  };
  const TOUR = {
    palette: () => { if (shown === null) ta.focus(); openPalette(); },
    find: () => {
      openFile('src/cart.rs');
      ta.setSelectionRange(0, 0);
      $('fq').value = 'cart';
      openFind(true);
      $('fr').value = 'basket';
      findStep(false);
      say('Enter finds the next match; Replace Next or Replace All swap in "basket"');
    },
    test: () => {
      let s = sessions.find((x) => !x.job && x.exited === null && x.folder === '');
      if (!s) s = makeSession('');
      showSession(s.id);
      s.input = '';
      typeInto(s, 'cargo test');
    },
    guess: () => {
      const d = newFile();
      const code = `import json\n\n\ndef load(path):\n    with open(path) as f:\n        return json.load(f)\n\n\nfor item in load("cart.json"):\n    print(item["name"], item["price"])\n`;
      let i = 0;
      const step = () => {
        if (active !== d.id) return;
        const chunk = code.slice(i, i + 3);
        i += chunk.length;
        ta.focus();
        document.execCommand('insertText', false, chunk);
        if (i < code.length) setTimeout(step, 18);
        else say('Paused typing: the status bar now says how the language was chosen');
      };
      step();
    },
    theme: () => { if (shown === null) ta.focus(); openPalette('theme '); },
  };
  document.querySelectorAll('#tour button').forEach((b) => b.addEventListener('click', () => {
    app.scrollIntoView({ behavior: 'smooth', block: 'center' });
    TOUR[b.dataset.tour]();
  }));

  // ---------------------------------------------------------------- page bits
  document.querySelectorAll('.itabs button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.itabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.ipanel').forEach((p) => p.classList.toggle('hidden', p.dataset.os !== b.dataset.os));
  }));
  document.querySelectorAll('.copy').forEach((b) => b.addEventListener('click', () => {
    const text = b.parentElement.querySelector('pre').innerText.replace(/\s+#.*$/gm, '').trim();
    navigator.clipboard?.writeText(text).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1400); });
  }));

  // ---------------------------------------------------------------- start
  for (const p of ['README.md', 'src/main.rs', 'src/cart.rs']) {
    const d = newDoc(p, FILES[p], byName(p), 'file name');
    tabs.push(d.id);
  }
  active = tabs[2];
  ta.value = cur().text;
  ta.setSelectionRange(0, 0);
  const server = makeSession('');
  server.hist.push('python3 -m http.server 8000 --bind 127.0.0.1');
  server.lines.push(promptHtml(server) + 'python3 -m http.server 8000 --bind 127.0.0.1');
  server.lines.push(lineHtml('Serving HTTP on 127.0.0.1 port 8000 (http://127.0.0.1:8000/) ...'));
  server.running = 'python3 -m http.server 8000 --bind 127.0.0.1';
  later(server, [[3600 * 1000, null]], 0);
  render();
})();
