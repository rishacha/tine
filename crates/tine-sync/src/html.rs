//! Tiny HTML rendering helpers — a server-rendered admin UI, no template engine.

/// Escape text for safe interpolation into HTML.
pub fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

const STYLE: &str = "\
:root{color-scheme:dark light}\
body{font:15px/1.5 system-ui,sans-serif;max-width:56rem;margin:2rem auto;padding:0 1rem}\
h1{font-size:1.4rem}h2{font-size:1.1rem;margin-top:2rem}\
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.4rem .6rem;border-bottom:1px solid #8884}\
code,kbd{background:#8882;padding:.1rem .35rem;border-radius:.25rem;font-size:.9em}\
input,select,button{font:inherit;padding:.35rem .5rem}\
button{cursor:pointer}\
.muted{opacity:.7}\
.token{word-break:break-all;background:#8882;padding:.6rem;border-radius:.4rem;display:block}\
nav{margin-bottom:1.5rem}\
nav a{margin-right:1rem}\
";

/// Wrap `body` in the page shell.
pub fn page(title: &str, body: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">\
<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
<title>{title}</title><style>{STYLE}</style></head><body>{body}</body></html>",
        title = escape(title),
    )
}

/// The shared nav bar.
pub fn nav(logged_in: bool) -> &'static str {
    if logged_in {
        "<nav><a href=\"/\">Repos</a><a href=\"/logout\">Sign out</a></nav>"
    } else {
        "<nav><a href=\"/login\">Sign in</a></nav>"
    }
}
