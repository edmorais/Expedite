//! Registering Expedite with Windows for document types, for the current user only (under
//! HKEY_CURRENT_USER, so no administrator rights are needed).
//!
//! Expedite follows Microsoft's advice for an app that opens a file type without taking it
//! over: it adds itself to the type's "Open with" list (`OpenWithProgids`) and lists the types
//! it can open in its registered Capabilities, so it shows in Windows' Default apps page. It
//! never changes which app a type opens with by default; only the user does that, in Windows.
//!
//! The installer registers PDF and EPUB on first install (`--register-file-types-once`), and the
//! uninstaller removes every registration (`--unregister-file-types`). Settings can add or remove
//! each type.

use serde::Serialize;
use std::io;
use std::path::Path;

/// The document types Expedite can be registered for, with Windows' description of each.
pub const TYPES: &[(&str, &str)] = &[
    ("pdf", "PDF document"),
    ("epub", "EPUB book"),
    ("mobi", "Mobipocket book"),
    ("azw3", "Kindle book"),
    ("fb2", "FictionBook"),
    ("fbz", "FictionBook (zipped)"),
    ("cbz", "Comic book archive"),
];

/// Registered on a first install.
pub const DEFAULT_TYPES: &[&str] = &["pdf", "epub"];

pub const APP_NAME: &str = "Expedite";

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileType {
    pub kind: &'static str,
    pub label: &'static str,
    pub registered: bool,
}

/// Where in HKEY_CURRENT_USER the registrations live: `Software` for real; a scratch key in tests.
pub struct Registrar {
    root: String,
}

fn prog_id(kind: &str) -> String {
    format!("{APP_NAME}.{kind}")
}

fn label_of(kind: &str) -> Option<&'static str> {
    TYPES.iter().find(|(k, _)| *k == kind).map(|(_, l)| *l)
}

impl Registrar {
    /// The real registrations, under HKEY_CURRENT_USER\Software.
    pub fn windows() -> Self {
        Self { root: "Software".into() }
    }

    /// Registrations under another key of HKEY_CURRENT_USER, for tests.
    pub fn under(root: impl Into<String>) -> Self {
        Self { root: root.into() }
    }

    /// The real registrations, unless EXPEDITE_REGISTRY_ROOT names another key of
    /// HKEY_CURRENT_USER (to try the installer's flags or Settings without registering anything).
    pub fn from_env() -> Self {
        match std::env::var("EXPEDITE_REGISTRY_ROOT") {
            Ok(root) if !root.trim().is_empty() => Self::under(root.trim()),
            _ => Self::windows(),
        }
    }

    fn classes(&self) -> String {
        format!(r"{}\Classes", self.root)
    }

    fn capabilities(&self) -> String {
        format!(r"{}\{APP_NAME}\Capabilities", self.root)
    }

    fn registered_apps(&self) -> String {
        format!(r"{}\RegisteredApplications", self.root)
    }

    fn marker(&self) -> String {
        format!(r"{}\{APP_NAME}", self.root)
    }

    #[cfg(windows)]
    fn hkcu() -> winreg::RegKey {
        winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
    }

    /// Each type, and whether Expedite is registered for it.
    pub fn file_types(&self) -> Vec<FileType> {
        TYPES.iter().map(|(kind, label)| FileType { kind, label, registered: self.is_registered(kind) }).collect()
    }

    #[cfg(windows)]
    pub fn is_registered(&self, kind: &str) -> bool {
        Self::hkcu()
            .open_subkey(format!(r"{}\.{kind}\OpenWithProgids", self.classes()))
            .and_then(|k| k.get_raw_value(prog_id(kind)))
            .is_ok()
    }

    /// Registers Expedite (at `exe`) for a type.
    #[cfg(windows)]
    pub fn register(&self, kind: &str, exe: &Path) -> io::Result<()> {
        let label = label_of(kind).ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, format!("unknown type {kind}")))?;
        let hkcu = Self::hkcu();
        let exe = exe.to_string_lossy();
        let id = prog_id(kind);

        let (class, _) = hkcu.create_subkey(format!(r"{}\{id}", self.classes()))?;
        class.set_value("", &label)?;
        class.set_value("FriendlyTypeName", &label)?;
        class.create_subkey("DefaultIcon")?.0.set_value("", &icon_for(kind, Path::new(exe.as_ref())))?;
        let (open, _) = class.create_subkey(r"shell\open")?;
        open.set_value("", &format!("Open with {APP_NAME}"))?;
        open.create_subkey("command")?.0.set_value("", &format!("\"{exe}\" \"%1\""))?;

        // In the type's "Open with" list. An empty value, as Windows documents.
        let (with, _) = hkcu.create_subkey(format!(r"{}\.{kind}\OpenWithProgids", self.classes()))?;
        with.set_value(&id, &"")?;

        // In Expedite's Capabilities, which Windows' Default apps page lists.
        let (caps, _) = hkcu.create_subkey(self.capabilities())?;
        caps.set_value("ApplicationName", &APP_NAME)?;
        caps.set_value("ApplicationDescription", &"A fast PDF and EPUB reader")?;
        caps.create_subkey("FileAssociations")?.0.set_value(format!(".{kind}"), &id)?;
        let (apps, _) = hkcu.create_subkey(self.registered_apps())?;
        // RegisteredApplications names the Capabilities key relative to HKEY_CURRENT_USER.
        apps.set_value(APP_NAME, &self.capabilities())?;
        Ok(())
    }

    /// Removes Expedite's registration for a type. When no type is left, Expedite also leaves
    /// Windows' list of registered apps.
    #[cfg(windows)]
    pub fn unregister(&self, kind: &str) -> io::Result<()> {
        let hkcu = Self::hkcu();
        let id = prog_id(kind);
        let _ = hkcu.delete_subkey_all(format!(r"{}\{id}", self.classes()));
        if let Ok(with) = hkcu.open_subkey_with_flags(format!(r"{}\.{kind}\OpenWithProgids", self.classes()), winreg::enums::KEY_ALL_ACCESS) {
            let _ = with.delete_value(&id);
        }
        if let Ok(assoc) = hkcu.open_subkey_with_flags(format!(r"{}\FileAssociations", self.capabilities()), winreg::enums::KEY_ALL_ACCESS) {
            let _ = assoc.delete_value(format!(".{kind}"));
        }
        if TYPES.iter().all(|(k, _)| !self.is_registered(k)) {
            let _ = hkcu.delete_subkey_all(self.capabilities());
            if let Ok(apps) = hkcu.open_subkey_with_flags(self.registered_apps(), winreg::enums::KEY_ALL_ACCESS) {
                let _ = apps.delete_value(APP_NAME);
            }
        }
        Ok(())
    }

    /// Removes every registration, and the record of the first install (for the uninstaller).
    #[cfg(windows)]
    pub fn unregister_all(&self) -> io::Result<()> {
        for (kind, _) in TYPES {
            self.unregister(kind)?;
        }
        let _ = Self::hkcu().delete_subkey_all(self.marker());
        Ok(())
    }

    /// On a first install, registers the default types; later installs (updates) leave the
    /// user's choices alone, but bring the registered types' icons and command up to date.
    #[cfg(windows)]
    pub fn register_once(&self, exe: &Path) -> io::Result<bool> {
        let hkcu = Self::hkcu();
        let (marker, _) = hkcu.create_subkey(self.marker())?;
        if marker.get_value::<u32, _>("FileTypesSetUp").is_ok() {
            for (kind, _) in TYPES {
                if self.is_registered(kind) {
                    self.register(kind, exe)?;
                }
            }
            return Ok(false);
        }
        for kind in DEFAULT_TYPES {
            self.register(kind, exe)?;
        }
        marker.set_value("FileTypesSetUp", &1u32)?;
        Ok(true)
    }

    #[cfg(not(windows))]
    pub fn is_registered(&self, _kind: &str) -> bool {
        false
    }
    #[cfg(not(windows))]
    pub fn register(&self, _kind: &str, _exe: &Path) -> io::Result<()> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "file types are a Windows feature"))
    }
    #[cfg(not(windows))]
    pub fn unregister(&self, _kind: &str) -> io::Result<()> {
        Ok(())
    }
    #[cfg(not(windows))]
    pub fn unregister_all(&self) -> io::Result<()> {
        Ok(())
    }
    #[cfg(not(windows))]
    pub fn register_once(&self, _exe: &Path) -> io::Result<bool> {
        Ok(false)
    }
}

/// The icon File Explorer shows for a type: its own (installed next to Expedite, in `filetypes`),
/// or Expedite's when that is missing.
pub fn icon_for(kind: &str, exe: &Path) -> String {
    let own = exe.parent().map(|d| d.join("filetypes").join(format!("{kind}.ico")));
    match own {
        Some(path) if path.exists() => format!("\"{}\",0", path.display()),
        _ => format!("\"{}\",0", exe.display()),
    }
}

/// Tells File Explorer that file associations changed, so it shows them at once.
pub fn notify_changed() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::Shell::{SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify};
        SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, std::ptr::null(), std::ptr::null());
    }
}

/// Handles the installer's command-line flags. Returns true when one was handled, and Expedite
/// should then exit without opening a window.
pub fn handle_install_flags(args: &[String]) -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    let registrar = Registrar::from_env();
    let handled = if args.iter().any(|a| a == "--register-file-types-once") {
        let _ = registrar.register_once(&exe);
        true
    } else if args.iter().any(|a| a == "--unregister-file-types") {
        let _ = registrar.unregister_all();
        true
    } else {
        false
    };
    if handled {
        notify_changed();
    }
    handled
}
