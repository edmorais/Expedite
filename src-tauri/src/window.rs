//! Reopens the window where it was left: its size and place on the screen, and whether it was
//! maximized. Kept in `window.json` in Expedite's data folder.
//!
//! The size and place kept are those of the window when it is neither maximized, minimized nor
//! full screen (presenting), so un-maximizing after a restart gives the window back as it was.
//! They are written when the window closes, and when the UI asks (before an update closes
//! Expedite to install itself).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewWindow, WindowEvent};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Placement {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

/// Where the window is now, and where it is saved.
pub struct WindowKeeper {
    placement: Mutex<Option<Placement>>,
    path: PathBuf,
}

impl WindowKeeper {
    pub fn save(&self) {
        let Some(p) = *self.placement.lock().unwrap() else { return };
        if let Ok(json) = serde_json::to_string_pretty(&p) {
            let _ = std::fs::write(&self.path, json);
        }
    }
}

pub fn load(path: &Path) -> Option<Placement> {
    let p: Placement = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    (p.width >= 200 && p.height >= 150).then_some(p)
}

/// Before 1.1 the window-state plugin kept the window's place, in the app's config folder.
fn load_from_plugin(config_dir: &Path) -> Option<Placement> {
    let all: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(config_dir.join(".window-state.json")).ok()?).ok()?;
    let main = all.get("main")?;
    let p = Placement {
        x: main.get("x")?.as_i64()? as i32,
        y: main.get("y")?.as_i64()? as i32,
        width: main.get("width")?.as_u64()? as u32,
        height: main.get("height")?.as_u64()? as u32,
        maximized: main.get("maximized").and_then(|m| m.as_bool()).unwrap_or(false),
    };
    (p.width >= 200 && p.height >= 150).then_some(p)
}

/// Whether enough of a window placed at `p` shows on one of the screens to grab it.
fn on_a_screen<R: Runtime>(window: &WebviewWindow<R>, p: &Placement) -> bool {
    let Ok(monitors) = window.available_monitors() else { return false };
    monitors.iter().any(|m| {
        let (mx, my) = (m.position().x, m.position().y);
        let (mw, mh) = (m.size().width as i32, m.size().height as i32);
        let left = p.x.max(mx);
        let right = (p.x + p.width as i32).min(mx + mw);
        let top = p.y.max(my);
        let bottom = (p.y + p.height as i32).min(my + mh);
        right - left >= 100 && bottom - top >= 50
    })
}

/// The window as it is now, if it is in its normal state.
fn normal_now<R: Runtime>(window: &WebviewWindow<R>) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>)> {
    if window.is_maximized().ok()? || window.is_minimized().ok()? || window.is_fullscreen().ok()? {
        return None;
    }
    let size = window.inner_size().ok()?;
    if size.width == 0 || size.height == 0 {
        return None;
    }
    Some((window.outer_position().ok()?, size))
}

/// Puts the window back where it was, shows it, and keeps track of it from then on. The window
/// starts hidden (tauri.conf.json), so it does not show first at its default size.
pub fn restore<R: Runtime>(window: &WebviewWindow<R>, data_dir: &Path, legacy_config_dir: Option<PathBuf>) {
    let path = data_dir.join("window.json");
    let saved = load(&path).or_else(|| legacy_config_dir.and_then(|dir| load_from_plugin(&dir)));
    if let Some(p) = saved {
        let _ = window.set_size(PhysicalSize::new(p.width, p.height));
        if on_a_screen(window, &p) {
            let _ = window.set_position(PhysicalPosition::new(p.x, p.y));
        } else {
            // Its screen is gone: the same size, on the main screen.
            let _ = window.center();
        }
    }
    // Shown before it is maximized, or Windows forgets the size and place to restore it to.
    let _ = window.show();
    if saved.is_some_and(|p| p.maximized) {
        let _ = window.maximize();
    }

    let start = saved.map(|p| Placement { maximized: window.is_maximized().unwrap_or(p.maximized), ..p });
    let start = start.or_else(|| {
        normal_now(window).map(|(pos, size)| Placement { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized: false })
    });
    window.manage(WindowKeeper { placement: Mutex::new(start), path });

    let tracked = window.clone();
    window.on_window_event(move |event| {
        let keeper = tracked.state::<WindowKeeper>();
        match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                if tracked.is_minimized().unwrap_or(true) || tracked.is_fullscreen().unwrap_or(true) {
                    return;
                }
                let mut placement = keeper.placement.lock().unwrap();
                let maximized = tracked.is_maximized().unwrap_or(false);
                match (normal_now(&tracked), placement.as_mut()) {
                    (Some((pos, size)), _) => {
                        *placement = Some(Placement { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized: false });
                    }
                    (None, Some(p)) => p.maximized = maximized,
                    (None, None) => {}
                }
            }
            WindowEvent::Destroyed => keeper.save(),
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("expedite-window-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn reads_and_writes_its_file() {
        let dir = scratch("own");
        let path = dir.join("window.json");
        let p = Placement { x: -1900, y: 40, width: 1400, height: 900, maximized: true };
        let keeper = WindowKeeper { placement: Mutex::new(Some(p)), path: path.clone() };
        keeper.save();
        assert_eq!(load(&path), Some(p));
        std::fs::write(&path, r#"{"x":0,"y":0,"width":10,"height":10,"maximized":false}"#).unwrap();
        assert_eq!(load(&path), None, "too small to be a real window");
        std::fs::write(&path, "not json").unwrap();
        assert_eq!(load(&path), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_the_plugins_file() {
        let dir = scratch("plugin");
        std::fs::write(
            dir.join(".window-state.json"),
            r#"{"main":{"width":1280,"height":820,"x":-8,"y":-8,"prev_x":789,"prev_y":356,"maximized":true,"visible":true,"decorated":true,"fullscreen":false}}"#,
        )
        .unwrap();
        assert_eq!(load_from_plugin(&dir), Some(Placement { x: -8, y: -8, width: 1280, height: 820, maximized: true }));
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(load_from_plugin(&dir), None);
    }
}
