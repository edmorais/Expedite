; Expedite's additions to the NSIS installer (see tauri.conf.json, bundle.windows.nsis).
;
; On a first install, Expedite registers itself for PDF and EPUB: in the types' "Open with"
; lists and in Windows' Default apps, without taking either type over. Updates leave the
; user's choices in Settings alone. Uninstalling removes every registration.

!macro NSIS_HOOK_POSTINSTALL
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --register-file-types-once'
!macroend

; An update runs the old uninstaller with /UPDATE first ($UpdateMode is 1 then); the
; registrations stay, so the user's choices do too.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --unregister-file-types'
  ${EndIf}
!macroend
