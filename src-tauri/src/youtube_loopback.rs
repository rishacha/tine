//! Loopback-only YouTube identity page for macOS production. This module has
//! no Tauri or storage dependency, so its native test can run independently.

pub(crate) fn start() -> Option<String> {
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).ok()?;
    let origin = format!("http://{}", listener.local_addr().ok()?);
    std::thread::Builder::new()
        .name("tine-youtube-loopback".into())
        .spawn(move || {
            for stream in listener.incoming() {
                match stream {
                    Ok(stream) => serve(stream),
                    Err(_) => break,
                }
            }
        })
        .ok()?;
    Some(origin)
}

fn serve(mut stream: std::net::TcpStream) {
    use std::io::{Read, Write};
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(2)));
    let mut request = [0_u8; 1024];
    let mut used = 0;
    while used < request.len() {
        let read = match stream.read(&mut request[used..]) {
            Ok(0) => break,
            Ok(read) => read,
            Err(_) => return,
        };
        used += read;
        if request[..used]
            .windows(4)
            .any(|window| window == b"\r\n\r\n")
        {
            break;
        }
    }
    let request = String::from_utf8_lossy(&request[..used]);
    let path = request
        .split_whitespace()
        .nth(1)
        .unwrap_or_default()
        .split('?')
        .next()
        .unwrap_or_default();
    let id = path.strip_prefix("/embed/").unwrap_or_default();
    let valid = id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_');
    let (status, body) = if valid && request.starts_with("GET ") {
        ("200 OK", LOOPBACK_HTML.replace("__VIDEO_ID__", id))
    } else {
        ("404 Not Found", "Not found".to_owned())
    };
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: strict-origin-when-cross-origin\r\nContent-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src https://www.youtube.com\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let mut remaining = response.as_bytes();
    while !remaining.is_empty() {
        match stream.write(remaining) {
            Ok(0) => break,
            Ok(written) => remaining = &remaining[written..],
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
}

const LOOPBACK_HTML: &str = r#"<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body,iframe{width:100%;height:100%;margin:0;border:0;overflow:hidden;background:#000}
</style></head><body>
<iframe id="player" src="https://www.youtube.com/embed/__VIDEO_ID__?enablejsapi=1"
 allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
 referrerpolicy="strict-origin-when-cross-origin" allowfullscreen title="YouTube video"></iframe>
<script>
(() => {
  const player = document.getElementById('player');
  const listen = () => player.contentWindow?.postMessage(JSON.stringify({
    event: 'listening', id: 'tine', channel: 'widget'
  }), 'https://www.youtube.com');
  player.addEventListener('load', listen);
  setInterval(listen, 1000);
  window.addEventListener('message', (event) => {
    if (event.source === player.contentWindow && event.origin === 'https://www.youtube.com') {
      try {
        const message = JSON.parse(event.data);
        if (message.event === 'infoDelivery' && message.info) {
          parent.postMessage({ type: 'tine-youtube-state',
            currentTime: Number(message.info.currentTime) || 0,
            playerState: message.info.playerState
          }, '*');
        } else if (message.event === 'onStateChange') {
          parent.postMessage({ type: 'tine-youtube-state',
            playerState: Number(message.info)
          }, '*');
        }
      } catch {}
      return;
    }
    if (event.source !== parent || !event.data || event.data.type !== 'tine-youtube-seek') return;
    const seconds = Number(event.data.seconds);
    if (!Number.isFinite(seconds)) return;
    player.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'seekTo',
      args: [Math.max(0, seconds), event.data.allowSeekAhead !== false]
    }), 'https://www.youtube.com');
  });
})();
</script></body></html>"#;

#[cfg(test)]
mod tests {
    use super::start;
    use std::io::{Read, Write};

    fn request(origin: &str, path: &str) -> String {
        let mut stream =
            std::net::TcpStream::connect(origin.trim_start_matches("http://")).unwrap();
        write!(stream, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    #[test]
    fn serves_only_a_validated_embed() {
        let origin = start().unwrap();
        let response = request(&origin, "/embed/JI-AyLv68Xs");
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        assert!(response.contains("https://www.youtube.com/embed/JI-AyLv68Xs?enablejsapi=1"));
        assert!(response.contains("Referrer-Policy: strict-origin-when-cross-origin"));
        assert!(request(&origin, "/embed/..%2f..%2f").starts_with("HTTP/1.1 404"));
        assert!(request(&origin, "/").starts_with("HTTP/1.1 404"));
    }
}
