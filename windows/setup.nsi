; Build from a clean, extracted OmniLink Windows ZIP with windows/setup.ps1.
Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\OmniLink"
!define MUI_ICON "${PAYLOAD}\build\OmniLink.ico"
!define MUI_UNICON "${PAYLOAD}\build\OmniLink.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Welcome to OmniLink"
!define MUI_WELCOMEPAGE_TEXT "Share files and control your Windows PC over your local network.$\r$\n$\r$\nQuit any running copy of OmniLink from the tray before you continue. This installs OmniLink for your Windows account.$\r$\n$\r$\nVersion ${VERSION}  /  Windows x64"
!define MUI_FINISHPAGE_RUN "$INSTDIR\OmniLink.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open OmniLink"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\README.md"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Read the setup guide"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
Name "OmniLink"
OutFile "${OUTPUT}\OmniLink-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\OmniLink"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "OmniLink  /  ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "FileDescription" "OmniLink Setup"
VIAddVersionKey "ProductName" "OmniLink"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "OmniLink contributors, MIT"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "OmniLink requires 64-bit Windows."
    Abort
  ${EndIf}
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\OmniLink"
  IfFileExists "$INSTDIR\*.*" 0 done
  IfFileExists "$INSTDIR\Uninstall.exe" done
  MessageBox MB_ICONSTOP "The installation folder is already in use. Move the existing files first."
  Abort
  done:
FunctionEnd
Section "OmniLink for Windows" App
  SectionIn RO
  SetShellVarContext current
  SetOverwrite on
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\OmniLink.lnk" "$INSTDIR\OmniLink.exe"
  WriteRegStr HKCU "${ARP}" "DisplayName" "OmniLink"
  WriteRegStr HKCU "${ARP}" "Publisher" "OmniLink"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\OmniLink.exe"
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
SectionEnd
Section "Desktop shortcut" Shortcut
  CreateShortCut "$DESKTOP\OmniLink.lnk" "$INSTDIR\OmniLink.exe"
  WriteRegDWORD HKCU "${ARP}" "DesktopShortcut" 1
SectionEnd
!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${App} "Install the Windows host, local dashboard and Start menu shortcut."
  !insertmacro MUI_DESCRIPTION_TEXT ${Shortcut} "Add a shortcut to your desktop."
!insertmacro MUI_FUNCTION_DESCRIPTION_END
Section "Uninstall"
  SetShellVarContext current
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  StrCmp $0 $INSTDIR valid
  Abort
  valid:
  ReadRegDWORD $0 HKCU "${ARP}" "DesktopShortcut"
  StrCmp $0 1 0 +2
  Delete "$DESKTOP\OmniLink.lnk"
  Delete "$SMPROGRAMS\OmniLink.lnk"
  !include "${OUTPUT}\RemovePayload.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${ARP}"
  RMDir "$INSTDIR"
SectionEnd
