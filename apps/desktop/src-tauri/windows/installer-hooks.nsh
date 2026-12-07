; Session Hub NSIS installer hooks (bundle.windows.nsis.installerHooks).
;
; hubctl.exe is often running while an update installs: `hubctl run` lives as long as the claude -p it
; wraps, and a PermissionRequest hook waits up to ten minutes for an answer. Windows refuses to overwrite a
; running executable ("Error opening file for writing") but allows renaming it; the running copies keep
; working from the renamed file and every new hook or script call starts the new hubctl.exe.

!macro SESSION_HUB_DROP_OLD_HUBCTL
  ; Leftovers of earlier updates; a copy still running stays until the next install or uninstall.
  Delete "$INSTDIR\hubctl.exe.old-*"
!macroend

; Labels, not relative jumps: a plugin call such as System::Call compiles to several instructions.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro SESSION_HUB_DROP_OLD_HUBCTL
  IfFileExists "$INSTDIR\hubctl.exe" session_hub_rename_hubctl session_hub_hubctl_done
  session_hub_rename_hubctl:
    Push $0
    ; A per-install suffix, so a still-running copy from an earlier update never blocks this rename.
    System::Call "kernel32::GetTickCount() i .r0"
    Rename "$INSTDIR\hubctl.exe" "$INSTDIR\hubctl.exe.old-$0"
    Pop $0
  session_hub_hubctl_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro SESSION_HUB_DROP_OLD_HUBCTL
!macroend
