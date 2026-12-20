; RigMatch dual-app installer — component selection + Chat shortcuts
;
; Shortcut cleanup covers BOTH name eras: installs that predate the rename used
; a "RigMatch.AI" Start Menu folder and desktop link. Upgrades and uninstalls
; must clear those too, or renamed installs show the app twice.
;
; Where the "Choose which apps" page goes matters. electron-builder declares its
; own pages (install mode, folder, install, Finish) before it inserts
; customHeader, and NSIS shows pages in the order they are declared, so a page
; declared in customHeader came after Finish: the shortcuts were already decided
; before anyone saw the checkboxes. customPageAfterChangeDir puts it after the
; folder page, before the install runs.
;
; Silent installs (winget, /S) show no pages at all, so customInit starts both
; apps ticked; without it both read as unticked and the install made no RigChat
; shortcuts and deleted the RigMatch desktop shortcut.

!macro customHeader
  ; Only the installer has the page. The uninstaller is built from this file too,
  ; and an unused variable or function there is a warning, which fails the build.
  !ifndef BUILD_UNINSTALLER
    !include nsDialogs.nsh
    !include LogicLib.nsh

    Var InstallRigMatch
    Var InstallChat
    Var HwndCheckRigMatch
    Var HwndCheckChat
    Var RigChatDesktopHad
    Var RigChatMenuHad

    Function rm_AppSelectShow
      ; An in-app update runs this installer with --updated, and keeps the
      ; shortcuts as they are, so it doesn't ask. Abort here skips the page.
      ${If} ${isUpdated}
        Abort
      ${EndIf}

      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}

      ; Both apps are always installed, in one folder: RigMatch starts Chat
      ; for its chat and Chat opens RigMatch. The page said "install" and only
      ; ever chose the shortcuts.
      ${NSD_CreateLabel} 0 0 100% 28u "Both apps are installed together. Choose which ones get a desktop and Start menu shortcut:"
      Pop $0

      ; The boxes show the current choice, so Back and Next keep it.
      ${NSD_CreateCheckbox} 8u 34u 100% 14u "RigMatch  —  benchmark and rank AI models on your hardware"
      Pop $HwndCheckRigMatch
      ${NSD_SetState} $HwndCheckRigMatch $InstallRigMatch

      ${NSD_CreateCheckbox} 8u 54u 100% 14u "RigMatch Chat  —  chat with your top-ranked models"
      Pop $HwndCheckChat
      ${NSD_SetState} $HwndCheckChat $InstallChat

      nsDialogs::Show
    FunctionEnd

    Function rm_AppSelectLeave
      ${NSD_GetState} $HwndCheckRigMatch $InstallRigMatch
      ${NSD_GetState} $HwndCheckChat $InstallChat

      ${If} $InstallRigMatch == 0
      ${AndIf} $InstallChat == 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "Please choose at least one app to get a shortcut, or you will have no way to open them."
        Abort
      ${EndIf}
    FunctionEnd
  !endif
!macroend

!macro customInit
  ; Both ticked until the page says otherwise; a silent install never shows it.
  StrCpy $InstallRigMatch ${BST_CHECKED}
  StrCpy $InstallChat ${BST_CHECKED}

  ; An update runs the installed version's uninstaller before it copies any
  ; files. Up to 0.11.4 that uninstaller deleted the RigChat shortcuts on an
  ; update too, so note now which ones the person has, and customInstall
  ; puts back any the old uninstaller took.
  StrCpy $RigChatDesktopHad "0"
  StrCpy $RigChatMenuHad "0"
  ${If} ${isUpdated}
    ${If} ${FileExists} "$DESKTOP\RigChat.lnk"
      StrCpy $RigChatDesktopHad "1"
    ${EndIf}
    ${If} ${FileExists} "$SMPROGRAMS\RigMatch\RigChat.lnk"
      StrCpy $RigChatMenuHad "1"
    ${EndIf}
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  Page custom rm_AppSelectShow rm_AppSelectLeave
!macroend

!macro customInstall
  ; Updates (auto-update, winget upgrade) pass --updated and show no pages, so
  ; they leave the RigChat shortcuts as the person has them.
  ${IfNot} ${isUpdated}
    ; --- RigMatch Chat shortcuts ---
    ${If} $InstallChat == ${BST_CHECKED}
      ${If} ${FileExists} "$INSTDIR\companions\rigmatch-chat.exe"
        CreateDirectory "$SMPROGRAMS\RigMatch"
        Delete "$DESKTOP\RigMatch Chat.lnk"
        Delete "$SMPROGRAMS\RigMatch\RigMatch Chat.lnk"
        CreateShortCut "$DESKTOP\RigChat.lnk" "$INSTDIR\companions\rigmatch-chat.exe" "" "$INSTDIR\companions\rigmatch-chat.exe" 0
        CreateShortCut "$SMPROGRAMS\RigMatch\RigChat.lnk" "$INSTDIR\companions\rigmatch-chat.exe" "" "$INSTDIR\companions\rigmatch-chat.exe" 0
      ${EndIf}
    ${EndIf}

    ; --- If the person unticked RigMatch, remove the shortcuts electron-builder
    ; just made for it (it has no folder: $SMPROGRAMS\RigMatch.lnk) ---
    ${If} $InstallRigMatch <> ${BST_CHECKED}
      Delete "$newDesktopLink"
      Delete "$newStartMenuLink"
    ${EndIf}
  ${Else}
    ; Put back what an old uninstaller deleted (see customInit).
    ${If} ${FileExists} "$INSTDIR\companions\rigmatch-chat.exe"
      ${If} $RigChatDesktopHad == "1"
      ${AndIfNot} ${FileExists} "$DESKTOP\RigChat.lnk"
        CreateShortCut "$DESKTOP\RigChat.lnk" "$INSTDIR\companions\rigmatch-chat.exe" "" "$INSTDIR\companions\rigmatch-chat.exe" 0
      ${EndIf}
      ${If} $RigChatMenuHad == "1"
      ${AndIfNot} ${FileExists} "$SMPROGRAMS\RigMatch\RigChat.lnk"
        CreateDirectory "$SMPROGRAMS\RigMatch"
        CreateShortCut "$SMPROGRAMS\RigMatch\RigChat.lnk" "$INSTDIR\companions\rigmatch-chat.exe" "" "$INSTDIR\companions\rigmatch-chat.exe" 0
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ; --- Old-name leftovers: upgrading from a RigMatch.AI-branded install ---
  Delete "$SMPROGRAMS\RigMatch.AI\RigChat.lnk"
  Delete "$SMPROGRAMS\RigMatch.AI\RigMatch Chat.lnk"
  Delete "$SMPROGRAMS\RigMatch.AI\RigMatch.AI.lnk"
  RMDir "$SMPROGRAMS\RigMatch.AI"
  Delete "$DESKTOP\RigMatch.AI.lnk"
!macroend

!macro customUnInstall
  ; Installing over an existing copy (an in-app update, winget, or running a
  ; newer setup) first runs this uninstaller with --updated. That is not the
  ; person removing RigMatch, so the shortcuts stay.
  ${IfNot} ${isUpdated}
    Delete "$DESKTOP\RigChat.lnk"
    Delete "$SMPROGRAMS\RigMatch\RigChat.lnk"
    Delete "$DESKTOP\RigMatch Chat.lnk"
    Delete "$SMPROGRAMS\RigMatch\RigMatch Chat.lnk"
    RMDir "$SMPROGRAMS\RigMatch"
  ${EndIf}
  ; Old-name leftovers from installs that predate the rename.
  Delete "$SMPROGRAMS\RigMatch.AI\RigChat.lnk"
  Delete "$SMPROGRAMS\RigMatch.AI\RigMatch Chat.lnk"
  RMDir "$SMPROGRAMS\RigMatch.AI"
!macroend
