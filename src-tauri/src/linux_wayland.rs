//! Startup session policy: keep Wayland off a display that is not a display.
//!
//! A Wayland session whose only connected DRM connector is a writeback — a
//! capture/streaming output such as Sunshine's, or a headless compositor
//! output — reports no physical size for that output. WebKitGTK then lays the
//! page out for a viewport orders of magnitude larger than the window and
//! paints it scaled down: the app renders unstyled with tiny text, and any
//! cross-process iframe (a YouTube embed) paints black instead of its player.
//!
//! X11 derives the same metrics from the X server and renders correctly, so
//! fall back to it before GTK/WebKit initializes. The fallback is guarded to
//! the actual problem case: only on Wayland, only when no real display is
//! attached, only when an X server is reachable, and only once (this runs
//! before any webview exists, so there is no re-exec to repeat). An ordinary
//! desktop never notices. TINE_X11=1 forces the fallback and TINE_X11=0
//! disables it; any other explicit value opts out of the automatic policy.
//! Mirrors the TINE_GPU policy in `linux_gpu`.

use std::ffi::OsStr;

const VIRTUAL_DISPLAY: &str =
    "Wayland session with no connected display (virtual/headless output) → set GDK_BACKEND=x11";
const USER_FALLBACK: &str = "TINE_X11=1 → set GDK_BACKEND=x11";

/// A writeback connector is a capture path, never a display: it reads as
/// connected whenever something is recording, even with no monitor attached.
fn is_writeback(connector: &str) -> bool {
    connector.contains("Writeback")
}

/// Whether any connector that can actually show a window is connected.
fn connected_display(connectors: &[(String, String)]) -> bool {
    connectors
        .iter()
        .any(|(connector, status)| status.trim() == "connected" && !is_writeback(connector))
}

fn fallback_reason(
    wayland: bool,
    x11_reachable: bool,
    real_display: bool,
    gdk_backend: Option<&OsStr>,
    tine_x11: Option<&OsStr>,
) -> Option<&'static str> {
    // A single-name GDK_BACKEND is a deliberate choice, and is never clobbered.
    // A session default is a list — Hyprland ships "wayland,x11,*" — which is
    // not a choice: the fallback still applies there, and that is the case this
    // fix exists for.
    if gdk_backend.is_some_and(|value| !value.to_string_lossy().contains(',')) {
        return None;
    }
    if tine_x11 == Some(OsStr::new("0")) {
        return None;
    }
    let forced = tine_x11 == Some(OsStr::new("1"));
    // Any other explicit value opts out of the automatic policy.
    if !forced && tine_x11.is_some_and(|value| !value.is_empty()) {
        return None;
    }
    if !x11_reachable {
        return None;
    }
    if forced {
        return Some(USER_FALLBACK);
    }
    if !wayland || real_display {
        return None;
    }
    Some(VIRTUAL_DISPLAY)
}

/// Every DRM connector with its `status`, from `/sys/class/drm`. Connector
/// entries carry a `-` (`card0-DP-1`); `card0`, `renderD128` and `version` do
/// not.
fn drm_connectors() -> Vec<(String, String)> {
    let Ok(entries) = std::fs::read_dir("/sys/class/drm") else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let connector = entry.file_name().to_string_lossy().into_owned();
            if !connector.contains('-') {
                return None;
            }
            let status = std::fs::read_to_string(entry.path().join("status")).ok()?;
            Some((connector, status))
        })
        .collect()
}

pub(crate) fn configure() {
    let reason = fallback_reason(
        std::env::var_os("XDG_SESSION_TYPE").as_deref() == Some(OsStr::new("wayland"))
            || std::env::var_os("WAYLAND_DISPLAY").is_some(),
        std::env::var_os("DISPLAY").is_some(),
        connected_display(&drm_connectors()),
        std::env::var_os("GDK_BACKEND").as_deref(),
        std::env::var_os("TINE_X11").as_deref(),
    );
    if let Some(reason) = reason {
        // Both are required: GTK still picks the Wayland backend when a Wayland
        // display is advertised, even with GDK_BACKEND=x11.
        std::env::set_var("GDK_BACKEND", "x11");
        std::env::remove_var("WAYLAND_DISPLAY");
        crate::diag(reason);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn connectors(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(name, status)| (name.to_string(), status.to_string()))
            .collect()
    }

    #[test]
    fn a_virtual_output_alone_is_not_a_display() {
        // Sunshine's capture connector is connected with no monitor attached.
        let recording_only = connectors(&[
            ("card0-DP-1", "disconnected"),
            ("card1-Writeback-1", "connected"),
        ]);
        assert!(!connected_display(&recording_only));
        let attached = connectors(&[
            ("card0-DP-1", "connected"),
            ("card1-Writeback-1", "connected"),
        ]);
        assert!(connected_display(&attached));
    }

    #[test]
    fn a_virtual_wayland_output_falls_back_to_x11() {
        assert_eq!(
            fallback_reason(true, true, false, None, None),
            Some(VIRTUAL_DISPLAY)
        );
    }

    #[test]
    fn an_ordinary_desktop_and_a_native_x11_session_are_left_alone() {
        for wayland in [true, false] {
            assert_eq!(fallback_reason(wayland, true, true, None, None), None);
        }
        assert_eq!(fallback_reason(false, true, false, None, None), None);
    }

    #[test]
    fn without_an_x_server_there_is_nothing_to_fall_back_to() {
        assert_eq!(fallback_reason(true, false, false, None, None), None);
    }

    #[test]
    fn explicit_settings_win() {
        // TINE_X11=0 keeps Wayland.
        assert_eq!(
            fallback_reason(true, true, false, None, Some(OsStr::new("0"))),
            None
        );
        // A single-name GDK_BACKEND is a deliberate choice.
        for backend in ["wayland", "x11"] {
            assert_eq!(
                fallback_reason(true, true, false, Some(OsStr::new(backend)), None),
                None,
                "{backend}"
            );
        }
        // A session's backend list is not a choice, so the fallback still
        // applies — the case this fix exists for.
        assert_eq!(
            fallback_reason(true, true, false, Some(OsStr::new("wayland,x11,*")), None),
            Some(VIRTUAL_DISPLAY)
        );
        // Any other explicit TINE_X11 value opts out of the automatic policy.
        assert_eq!(
            fallback_reason(true, true, false, None, Some(OsStr::new("custom"))),
            None
        );
    }

    #[test]
    fn tine_x11_one_forces_the_fallback() {
        assert_eq!(
            fallback_reason(true, true, true, None, Some(OsStr::new("1"))),
            Some(USER_FALLBACK)
        );
        // With no Wayland session the request is still reported, so a user can
        // see that it was honoured rather than silently ignored.
        assert_eq!(
            fallback_reason(false, true, true, None, Some(OsStr::new("1"))),
            Some(USER_FALLBACK)
        );
        // A request that cannot be honoured is not claimed.
        assert_eq!(
            fallback_reason(false, false, true, None, Some(OsStr::new("1"))),
            None
        );
    }
}
