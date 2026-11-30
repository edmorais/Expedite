//! Registers and removes file types under a scratch key of HKEY_CURRENT_USER
//! (Software\ExpediteTest-<process id>), never the real Software\Classes, and deletes it after.
#![cfg(windows)]

use expedite_lib::assoc::Registrar;
use winreg::RegKey;
use winreg::enums::HKEY_CURRENT_USER;

struct Scratch(String);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(&self.0);
    }
}

fn hkcu() -> RegKey {
    RegKey::predef(HKEY_CURRENT_USER)
}

#[test]
fn registers_and_removes_types_without_taking_them_over() {
    let root = format!(r"Software\ExpediteTest-{}", std::process::id());
    let _cleanup = Scratch(root.clone());
    let r = Registrar::under(&root);
    let exe = std::path::Path::new(r"C:\Program Files\Expedite\expedite.exe");

    assert!(r.file_types().iter().all(|t| !t.registered));
    r.register("pdf", exe).unwrap();
    r.register("epub", exe).unwrap();
    assert!(r.is_registered("pdf") && r.is_registered("epub") && !r.is_registered("cbz"));

    // The open command, the Open with entry, and the Default apps listing.
    let command: String = hkcu().open_subkey(format!(r"{root}\Classes\Expedite.pdf\shell\open\command")).unwrap().get_value("").unwrap();
    assert_eq!(command, r#""C:\Program Files\Expedite\expedite.exe" "%1""#);
    let caps: String = hkcu().open_subkey(format!(r"{root}\RegisteredApplications")).unwrap().get_value("Expedite").unwrap();
    assert_eq!(caps, format!(r"{root}\Expedite\Capabilities"));
    let assoc: String = hkcu().open_subkey(format!(r"{root}\Expedite\Capabilities\FileAssociations")).unwrap().get_value(".epub").unwrap();
    assert_eq!(assoc, "Expedite.epub");
    // The type's own default is left alone.
    let default: std::io::Result<String> = hkcu().open_subkey(format!(r"{root}\Classes\.pdf")).unwrap().get_value("");
    assert!(default.is_err(), "the .pdf default must not be set");

    r.unregister("pdf").unwrap();
    assert!(!r.is_registered("pdf") && r.is_registered("epub"));
    assert!(hkcu().open_subkey(format!(r"{root}\RegisteredApplications")).unwrap().get_value::<String, _>("Expedite").is_ok());
    r.unregister("epub").unwrap();
    // With nothing left, Expedite leaves the registered apps.
    assert!(hkcu().open_subkey(format!(r"{root}\RegisteredApplications")).unwrap().get_value::<String, _>("Expedite").is_err());
}

#[test]
fn types_use_their_own_icons_when_installed() {
    use expedite_lib::assoc::icon_for;
    let dir = tempfile::tempdir().unwrap();
    let exe = dir.path().join("expedite.exe");
    // Without the icons, Expedite's own.
    assert_eq!(icon_for("pdf", &exe), format!("\"{}\",0", exe.display()));
    std::fs::create_dir_all(dir.path().join("filetypes")).unwrap();
    std::fs::write(dir.path().join("filetypes").join("pdf.ico"), b"ico").unwrap();
    assert_eq!(icon_for("pdf", &exe), format!("\"{}\",0", dir.path().join("filetypes").join("pdf.ico").display()));
}

#[test]
fn first_install_registers_defaults_once() {
    let root = format!(r"Software\ExpediteTest-{}-once", std::process::id());
    let _cleanup = Scratch(root.clone());
    let r = Registrar::under(&root);
    let exe = std::path::Path::new(r"C:\Expedite\expedite.exe");
    assert!(r.register_once(exe).unwrap());
    assert!(r.is_registered("pdf") && r.is_registered("epub"));
    // The user turns EPUB off; an update must not turn it back on, but brings PDF's command
    // up to date with where Expedite now is.
    r.unregister("epub").unwrap();
    let moved = std::path::Path::new(r"D:\Apps\Expedite\expedite.exe");
    assert!(!r.register_once(moved).unwrap());
    assert!(!r.is_registered("epub"));
    let command: String = hkcu().open_subkey(format!(r"{root}\Classes\Expedite.pdf\shell\open\command")).unwrap().get_value("").unwrap();
    assert!(command.starts_with(r#""D:\Apps\Expedite\expedite.exe""#), "{command}");
    r.unregister_all().unwrap();
    assert!(r.file_types().iter().all(|t| !t.registered));
    // After uninstalling, a new install starts fresh.
    assert!(r.register_once(exe).unwrap());
}
