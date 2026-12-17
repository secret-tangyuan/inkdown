; InkDown setup shell.
;
; The shell itself does almost nothing: it unpacks the installer and the
; payload, starts the installer, waits for it and cleans up. The interface
; lives inside the installer (HTML drawn in WebView2).
;
; Why the shell exists:
;   1. the deliverable is a single exe -- the payload is packed in;
;   2. on a machine without the WebView2 runtime the drawn interface
;      cannot start. Then we fall back to a plain native message that
;      says what is missing and where to get it.
;
; The shell has no interface of its own: it runs silently and only shows
; a native message when WebView2 is missing. Every screen the user sees
; is drawn by the installer.
;
; Build:
;   makensis -WX -DINSTALLER=<installer.exe> -DPAYLOAD=<payload.zip> \
;            -DOUTFILE=<setup.exe> setup.nsi
;
; This file must stay pure ASCII (makensis refuses a non-ASCII script
; without a BOM). The Chinese texts live in lang-inkdown.nsh, which has a
; BOM.

!ifndef INSTALLER
  !error "define INSTALLER (path to the installer executable)"
!endif
!ifndef PAYLOAD
  !error "define PAYLOAD (path to payload.zip)"
!endif
!ifndef OUTFILE
  !error "define OUTFILE (path of the setup executable to produce)"
!endif

!define PRODUCTNAME "InkDown Setup"
!define SETUPTEMP "$TEMP\inkdown-setup"
!define WEBVIEW2_CLIENT_ID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define WEBVIEW2_URL "https://developer.microsoft.com/microsoft-edge/webview2/"

OutFile "${OUTFILE}"
Unicode True
RequestExecutionLevel user
ManifestDPIAware true

; The payload is already a zip; compressing it again only wastes time.
SetCompressor zlib

; The shell shows nothing: the installer draws every screen.
SilentInstall silent

!include x64.nsh

; Chinese texts (this file has a BOM, so non-ASCII is fine here)
!include "lang-inkdown.nsh"

Var WebView2Missing
Var InstallerExe

Function .onInit
  ${If} ${RunningX64}
    SetRegView 64
  ${EndIf}
  Call DetectWebView2

  ; Without WebView2 the drawn interface cannot start. Say it plainly and
  ; point at the runtime -- better than dying halfway through the install.
  ${If} $WebView2Missing = 1
    MessageBox MB_YESNO|MB_ICONEXCLAMATION "$(inkdownWebview2Missing)" IDYES webview2_open IDNO webview2_skip
    webview2_open:
      ExecShell "open" "${WEBVIEW2_URL}"
    webview2_skip:
    Abort
  ${EndIf}

  StrCpy $InstallerExe "${SETUPTEMP}\installer.exe"
FunctionEnd

; Is the WebView2 runtime installed? The EdgeUpdate client key exists in
; both the 64 bit and the 32 bit registry view, so both are checked.
Function DetectWebView2
  StrCpy $WebView2Missing 0
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_CLIENT_ID}" "pv"
  ${If} $0 != ""
    Return
  ${EndIf}
  SetRegView 32
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_CLIENT_ID}" "pv"
  ${If} $0 != ""
    SetRegView 64
    Return
  ${EndIf}
  SetRegView 64
  ReadRegStr $0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_CLIENT_ID}" "pv"
  ${If} $0 != ""
    Return
  ${EndIf}
  StrCpy $WebView2Missing 1
FunctionEnd

Section "Install"
  ; Unpack the installer and the payload
  SetOutPath "${SETUPTEMP}"
  File "${INSTALLER}"
  File "${PAYLOAD}"
  SetOutPath "$TEMP"

  ; Start the installer and wait for it.
  ; /S means silent: the installer hides its window and installs quietly.
  ${If} ${Silent}
    ExecWait '"$InstallerExe" --silent'
  ${Else}
    ExecWait '"$InstallerExe"'
  ${EndIf}
  Pop $0

  ; Leave nothing behind in the temp directory
  RMDir /r "${SETUPTEMP}"

  ${If} $0 != 0
    StrCpy $1 "$(inkdownInstallFailed)"
    MessageBox MB_OK|MB_ICONEXCLAMATION "$1"
  ${EndIf}
SectionEnd

; There is no uninstall section here on purpose: the shell does not install
; anything, it only unpacks the installer and starts it. Uninstalling is the
; installer's job (the uninstall-inkdown.exe it copies into the install
; directory) -- it knows which files belong to the user.
