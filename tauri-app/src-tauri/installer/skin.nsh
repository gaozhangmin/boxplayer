; Included by Tauri before the installer constants. The UI uses the stock NSIS
; maintenance, progress, and finish transitions with customized light Win32 pages.
!define BOX_SETUP_ART "${__FILEDIR__}"
!define BOX_BG "FFFFFF"
!define BOX_CUSTOM_BG "F2F7FF"
!define BOX_TOP_CTRL_BG "EFF6FF"
!define BOX_BORDER "D5E1F2"
!define BOX_FG "18202C"
!define BOX_MUTED "6B778C"
!define BOX_ACCENT "2979FF"

Var BoxSetupCustom
Var BoxSetupAgreed
Var BoxSetupDesktopShortcut
Var BoxSetupAutoStart

Var BoxSetupCover
Var BoxSetupButtonImage
Var BoxSetupFolderImage
Var BoxSetupTitleFont
Var BoxSetupBodyFont
Var BoxSetupActionFont
Var BoxSetupDpi
Var BoxSetupProgressPage
Var BoxSetupProgressCover
Var BoxSetupFramePage
Var BoxSetupOriginalStyle
Var BoxSetupOriginalExStyle
Var BoxSetupOriginalWidth
Var BoxSetupOriginalHeight

Var BoxSetupPrimaryBtn
Var BoxSetupAgreeCheck
Var BoxSetupDesktopCheck
Var BoxSetupAutoStartCheck
Var BoxSetupDirEdit
Var BoxSetupCustomDialog

!macro BoxPx logical out
  IntOp ${out} ${logical} * $BoxSetupDpi
  IntOp ${out} ${out} + 48
  IntOp ${out} ${out} / 96
!macroend

!macro BoxMovePx hwnd x y width height
  Push $9
  Push $3
  Push $4
  Push $5
  Push $6
  StrCpy $9 ${hwnd}
  !insertmacro BoxPx ${x} $3
  !insertmacro BoxPx ${y} $4
  !insertmacro BoxPx ${width} $5
  !insertmacro BoxPx ${height} $6
  System::Call 'user32::MoveWindow(p r9, i r3, i r4, i r5, i r6, i 1)'
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $9
!macroend

!macro BoxLabel x y width height caption color bg font
  nsDialogs::CreateControl "STATIC" ${WS_CHILD}|${WS_VISIBLE} 0 0 0 1 1 "${caption}"
  Pop $0
  !insertmacro BoxMovePx $0 ${x} ${y} ${width} ${height}
  SetCtlColors $0 "${color}" "${bg}"
  SendMessage $0 ${WM_SETFONT} ${font} 1
!macroend

!macro BoxLoadBitmap hwnd filename result
  System::Call '* (i 0, i 0, i 0, i 0) p .r8'
  System::Call 'user32::GetClientRect(p ${hwnd}, p r8)'
  System::Call '*$8(i, i, i .r5, i .r6)'
  System::Free $8
  System::Call 'user32::LoadImageW(p 0, w "${filename}", i ${IMAGE_BITMAP}, i r5, i r6, i ${LR_LOADFROMFILE}) p .r7'
  StrCpy ${result} $7
!macroend

!macro BoxUnpackLangBitmap prefix outname
  Push $OUTDIR
  SetOutPath "$PLUGINSDIR"
  ${If} $LANGUAGE = ${LANG_SIMPCHINESE}
    File /oname=${outname} "${BOX_SETUP_ART}\${prefix}-zh.bmp"
  ${Else}
    File /oname=${outname} "${BOX_SETUP_ART}\${prefix}-en.bmp"
  ${EndIf}
  Pop $9
  SetOutPath "$9"
!macroend

!macro BoxUnpackSharedBitmap srcname outname
  Push $OUTDIR
  SetOutPath "$PLUGINSDIR"
  File /oname=${outname} "${BOX_SETUP_ART}\${srcname}"
  Pop $9
  SetOutPath "$9"
!macroend

!macro BoxPrimaryButton stage x y width height caption handler
  ${NSD_CreateButton} 0 0 1 1 "${caption}"
  Pop $BoxSetupPrimaryBtn
  !insertmacro BoxMovePx $BoxSetupPrimaryBtn ${x} ${y} ${width} ${height}
  ${NSD_OnClick} $BoxSetupPrimaryBtn ${handler}
  ${NSD_SetFocus} $BoxSetupPrimaryBtn
  !insertmacro BoxUnpackLangBitmap "btn-${stage}" "boxplayer-btn-${stage}.bmp"
  !insertmacro BoxLoadBitmap $BoxSetupPrimaryBtn "$PLUGINSDIR\boxplayer-btn-${stage}.bmp" $BoxSetupButtonImage
  ${If} $BoxSetupButtonImage != 0
    ${NSD_AddStyle} $BoxSetupPrimaryBtn ${BS_BITMAP}
    SendMessage $BoxSetupPrimaryBtn ${BM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupButtonImage
  ${EndIf}
!macroend

!macro BoxSetupFunctions
LangString BoxSetupInstall ${LANG_ENGLISH} "Express Install"
LangString BoxSetupInstall ${LANG_SIMPCHINESE} "极速安装"
LangString BoxSetupInstallNow ${LANG_ENGLISH} "Install Now"
LangString BoxSetupInstallNow ${LANG_SIMPCHINESE} "开始安装"
LangString BoxSetupOptions ${LANG_ENGLISH} "Custom Install >"
LangString BoxSetupOptions ${LANG_SIMPCHINESE} "自定义安装 >"
LangString BoxSetupInstalling ${LANG_ENGLISH} "Installing BoxPlayer..."
LangString BoxSetupInstalling ${LANG_SIMPCHINESE} "正在安装 BoxPlayer..."
LangString BoxSetupLaunch ${LANG_ENGLISH} "Launch BoxPlayer"
LangString BoxSetupLaunch ${LANG_SIMPCHINESE} "立即体验"
LangString BoxSetupLater ${LANG_ENGLISH} "Close"
LangString BoxSetupLater ${LANG_SIMPCHINESE} "完成并关闭"

LangString BoxSetupAgree ${LANG_ENGLISH} "Agree"
LangString BoxSetupAgree ${LANG_SIMPCHINESE} "同意"
LangString BoxSetupAnd ${LANG_ENGLISH} "&"
LangString BoxSetupAnd ${LANG_SIMPCHINESE} "及"
LangString BoxSetupTerms ${LANG_ENGLISH} "Terms of Use"
LangString BoxSetupTerms ${LANG_SIMPCHINESE} "《用户许可协议》"
LangString BoxSetupPrivacy ${LANG_ENGLISH} "Privacy Policy"
LangString BoxSetupPrivacy ${LANG_SIMPCHINESE} "《隐私政策》"
LangString BoxSetupTermsURL ${LANG_ENGLISH} "https://boxplayer.cc/en/terms/"
LangString BoxSetupTermsURL ${LANG_SIMPCHINESE} "https://boxplayer.cc/terms/"
LangString BoxSetupPrivacyURL ${LANG_ENGLISH} "https://boxplayer.cc/en/privacy/"
LangString BoxSetupPrivacyURL ${LANG_SIMPCHINESE} "https://boxplayer.cc/privacy/"

LangString BoxSetupBack ${LANG_ENGLISH} "< Back"
LangString BoxSetupBack ${LANG_SIMPCHINESE} "‹ 返回"
LangString BoxSetupContinue ${LANG_ENGLISH} "Continue"
LangString BoxSetupContinue ${LANG_SIMPCHINESE} "继续"
LangString BoxSetupDesktopShortcut ${LANG_ENGLISH} "Desktop shortcut"
LangString BoxSetupDesktopShortcut ${LANG_SIMPCHINESE} "创建桌面快捷方式"
LangString BoxSetupAutoStart ${LANG_ENGLISH} "Launch at startup"
LangString BoxSetupAutoStart ${LANG_SIMPCHINESE} "加入开机自启"
LangString BoxSetupChooseDirTitle ${LANG_ENGLISH} "Choose BoxPlayer install location"
LangString BoxSetupChooseDirTitle ${LANG_SIMPCHINESE} "选择 BoxPlayer 安装目录"

Function BoxSetupInitDefaults
  StrCpy $BoxSetupCustom 0
  StrCpy $BoxSetupAgreed 1
  StrCpy $BoxSetupDesktopShortcut 1
  StrCpy $BoxSetupAutoStart 0
  StrCpy $BoxSetupDpi 96
FunctionEnd

Function BoxSetupFreeFonts
  ${If} $BoxSetupTitleFont != 0
    System::Call 'gdi32::DeleteObject(p $BoxSetupTitleFont)'
    StrCpy $BoxSetupTitleFont 0
  ${EndIf}
  ${If} $BoxSetupBodyFont != 0
    System::Call 'gdi32::DeleteObject(p $BoxSetupBodyFont)'
    StrCpy $BoxSetupBodyFont 0
  ${EndIf}
  ${If} $BoxSetupActionFont != 0
    System::Call 'gdi32::DeleteObject(p $BoxSetupActionFont)'
    StrCpy $BoxSetupActionFont 0
  ${EndIf}
FunctionEnd

Function BoxSetupFreeMedia
  ${If} $BoxSetupCover != 0
    ${NSD_FreeImage} $BoxSetupCover
    StrCpy $BoxSetupCover 0
  ${EndIf}
  ${If} $BoxSetupButtonImage != 0
    ${NSD_FreeImage} $BoxSetupButtonImage
    StrCpy $BoxSetupButtonImage 0
  ${EndIf}
  ${If} $BoxSetupFolderImage != 0
    ${NSD_FreeImage} $BoxSetupFolderImage
    StrCpy $BoxSetupFolderImage 0
  ${EndIf}
  Call BoxSetupFreeFonts
FunctionEnd

Function BoxSetupCreateFonts
  Call BoxSetupFreeFonts
  ${If} $LANGUAGE = ${LANG_SIMPCHINESE}
    CreateFont $BoxSetupTitleFont "Microsoft YaHei UI" 14 700
    CreateFont $BoxSetupBodyFont "Microsoft YaHei UI" 9 400
    CreateFont $BoxSetupActionFont "Microsoft YaHei UI" 10 600
  ${Else}
    CreateFont $BoxSetupTitleFont "Segoe UI" 14 700
    CreateFont $BoxSetupBodyFont "Segoe UI" 9 400
    CreateFont $BoxSetupActionFont "Segoe UI" 10 600
  ${EndIf}
FunctionEnd

Function BoxSetupEnterFrame
  ; Remove the system caption and size border for frameless rounded pages,
  ; and size the frame in exact DPI-scaled pixels (640x396 @ 96 DPI = 1:2 of 1280x792 art)
  ; instead of DLU `u` units, which distort horizontally on CJK Win32 dialog fonts.
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r7'
  ${If} $7 = 0
    StrCpy $7 96
  ${EndIf}
  StrCpy $BoxSetupDpi $7

  System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -16) i .r7'
  StrCpy $BoxSetupOriginalStyle $7
  System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -20) i .r8'
  StrCpy $BoxSetupOriginalExStyle $8
  IntOp $8 $8 & 0xFFFCFCFE
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -20, i r8)'
  IntOp $7 $7 & 0xFF3BFFFF
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i r7)'
  System::Call '* (i 0, i 0, i 0, i 0) p .r8'
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, p r8)'
  System::Call '*$8(i .r3, i .r4, i .r5, i .r6)'
  System::Free $8
  IntOp $BoxSetupOriginalWidth $5 - $3
  IntOp $BoxSetupOriginalHeight $6 - $4

  !insertmacro BoxPx 640 $5
  !insertmacro BoxPx 396 $6
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i r5, i r6, i 0x0236)'
  System::Call '* (i 0, i 0, i 0, i 0) p .r8'
  System::Call 'user32::GetClientRect(p $HWNDPARENT, p r8)'
  System::Call '*$8(i, i, i .r5, i .r6)'
  System::Free $8
  System::Call 'user32::SetWindowPos(p $BoxSetupFramePage, p 0, i 0, i 0, i r5, i r6, i 0x0010)'
  ; Windows owns the region when SetWindowRgn succeeds.
  !insertmacro BoxPx 14 $7
  IntOp $5 $5 + 1
  IntOp $6 $6 + 1
  System::Call 'gdi32::CreateRoundRectRgn(i 0, i 0, i r5, i r6, i r7, i r7) p .r8'
  ${If} $8 P<> 0
    System::Call 'user32::SetWindowRgn(p $HWNDPARENT, p r8, i 1) i .r7'
    ${If} $7 = 0
      System::Call 'gdi32::DeleteObject(p r8)'
    ${EndIf}
  ${EndIf}
  ShowWindow $mui.Button.Next ${SW_HIDE}
  ShowWindow $mui.Button.Back ${SW_HIDE}
  ShowWindow $mui.Button.Cancel ${SW_HIDE}
  ; MUI draws these as siblings of the page, above its custom caption.
  ShowWindow $mui.Header.Background ${SW_HIDE}
  ShowWindow $mui.Header.Text ${SW_HIDE}
  ShowWindow $mui.Header.SubText ${SW_HIDE}
  ShowWindow $mui.Header.Image ${SW_HIDE}
  ShowWindow $mui.Line.Standard ${SW_HIDE}
  ShowWindow $mui.Line.FullWindow ${SW_HIDE}
  ShowWindow $mui.Branding.Background ${SW_HIDE}
  ShowWindow $mui.Branding.Text ${SW_HIDE}
FunctionEnd

Function BoxSetupRestoreFrame
  ${If} $BoxSetupOriginalStyle != ""
    System::Call 'user32::SetWindowRgn(p $HWNDPARENT, p 0, i 1)'
    System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i $BoxSetupOriginalStyle)'
    System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -20, i $BoxSetupOriginalExStyle)'
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i $BoxSetupOriginalWidth, i $BoxSetupOriginalHeight, i 0x0236)'
    StrCpy $BoxSetupOriginalStyle ""
  ${EndIf}
  ShowWindow $mui.Button.Next ${SW_SHOW}
  ShowWindow $mui.Button.Back ${SW_SHOW}
  ShowWindow $mui.Button.Cancel ${SW_SHOW}
  ShowWindow $mui.Header.Background ${SW_SHOW}
  ShowWindow $mui.Header.Text ${SW_SHOW}
  ShowWindow $mui.Header.SubText ${SW_SHOW}
  ShowWindow $mui.Header.Image ${SW_SHOW}
  ShowWindow $mui.Line.Standard ${SW_SHOW}
  ShowWindow $mui.Branding.Background ${SW_SHOW}
  ShowWindow $mui.Branding.Text ${SW_SHOW}
FunctionEnd

Function BoxSetupCreateTopControls
  Call BoxSetupCreateFonts
  ${NSD_CreateLink} 0 0 1 1 "−"
  Pop $0
  !insertmacro BoxMovePx $0 574 12 24 24
  ${NSD_AddStyle} $0 ${SS_CENTER}
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_TOP_CTRL_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupActionFont 1
  ${NSD_OnClick} $0 BoxSetupMinimize
  ${NSD_CreateLink} 0 0 1 1 "×"
  Pop $0
  !insertmacro BoxMovePx $0 604 12 24 24
  ${NSD_AddStyle} $0 ${SS_CENTER}
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_TOP_CTRL_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupActionFont 1
  ${NSD_OnClick} $0 BoxSetupClose
FunctionEnd

Function BoxSetupMinimize
  Pop $0
  ShowWindow $HWNDPARENT ${SW_MINIMIZE}
FunctionEnd

Function BoxSetupClose
  Pop $0
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 2, p 0)'
FunctionEnd

Function BoxSetupLeave
  Call BoxSetupFreeMedia
  Call BoxSetupRestoreFrame
FunctionEnd

; Screen 1: Express Install (Default Landing)
Function BoxSetupWelcome
  ShowWindow $mui.WelcomePage.Image ${SW_HIDE}
  ShowWindow $mui.WelcomePage.Title ${SW_HIDE}
  ShowWindow $mui.WelcomePage.Text ${SW_HIDE}
  SetCtlColors $mui.WelcomePage "" "${BOX_BG}"
  StrCpy $BoxSetupFramePage $mui.WelcomePage
  Call BoxSetupEnterFrame

  Call BoxSetupCreateTopControls

  !insertmacro BoxUnpackLangBitmap "hero-express" "boxplayer-hero-express.bmp"
  ${NSD_CreateBitmap} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 0 0 640 260
  ${NSD_AddStyle} $0 ${WS_CLIPSIBLINGS}
  !insertmacro BoxLoadBitmap $0 "$PLUGINSDIR\boxplayer-hero-express.bmp" $BoxSetupCover
  SendMessage $0 ${STM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupCover

  !insertmacro BoxPrimaryButton express 185 282 270 52 "$(BoxSetupInstall)" BoxSetupInstallNow
  ${If} $BoxSetupAgreed <> 1
    EnableWindow $BoxSetupPrimaryBtn 0
  ${EndIf}

  ${NSD_CreateCheckbox} 0 0 1 1 "$(BoxSetupAgree)"
  Pop $BoxSetupAgreeCheck
  !insertmacro BoxMovePx $BoxSetupAgreeCheck 24 356 62 22
  SetCtlColors $BoxSetupAgreeCheck "" "${BOX_BG}"
  SendMessage $BoxSetupAgreeCheck ${WM_SETFONT} $BoxSetupBodyFont 1
  ${If} $BoxSetupAgreed = 1
    SendMessage $BoxSetupAgreeCheck ${BM_SETCHECK} ${BST_CHECKED} 0
  ${EndIf}
  ${NSD_OnClick} $BoxSetupAgreeCheck BoxSetupToggleAgree

  ${NSD_CreateLink} 0 0 1 1 "$(BoxSetupTerms)"
  Pop $0
  !insertmacro BoxMovePx $0 86 358 104 20
  SetCtlColors $0 "${BOX_ACCENT}" "${BOX_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupBodyFont 1
  ${NSD_OnClick} $0 BoxSetupOpenTerms

  ${NSD_CreateLabel} 0 0 1 1 "$(BoxSetupAnd)"
  Pop $0
  !insertmacro BoxMovePx $0 190 358 18 20
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupBodyFont 1

  ${NSD_CreateLink} 0 0 1 1 "$(BoxSetupPrivacy)"
  Pop $0
  !insertmacro BoxMovePx $0 208 358 96 20
  SetCtlColors $0 "${BOX_ACCENT}" "${BOX_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupBodyFont 1
  ${NSD_OnClick} $0 BoxSetupOpenPrivacy

  ${NSD_CreateLink} 0 0 1 1 "$(BoxSetupOptions)"
  Pop $0
  !insertmacro BoxMovePx $0 486 358 130 20
  ${NSD_AddStyle} $0 ${SS_RIGHT}
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupBodyFont 1
  ${NSD_OnClick} $0 BoxSetupChooseFolder
FunctionEnd

Function BoxSetupToggleAgree
  Pop $0
  ${NSD_GetState} $BoxSetupAgreeCheck $1
  ${If} $1 = ${BST_CHECKED}
    StrCpy $BoxSetupAgreed 1
  ${Else}
    StrCpy $BoxSetupAgreed 0
  ${EndIf}
  EnableWindow $BoxSetupPrimaryBtn $BoxSetupAgreed
FunctionEnd

Function BoxSetupOpenTerms
  Pop $0
  ExecShell "open" "$(BoxSetupTermsURL)"
FunctionEnd

Function BoxSetupOpenPrivacy
  Pop $0
  ExecShell "open" "$(BoxSetupPrivacyURL)"
FunctionEnd

Function BoxSetupInstallNow
  Pop $0
  ${If} $BoxSetupAgreed <> 1
    Return
  ${EndIf}
  StrCpy $BoxSetupCustom 0
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
FunctionEnd

Function BoxSetupChooseFolder
  Pop $0
  StrCpy $BoxSetupCustom 1
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
FunctionEnd

; Screen 2: Custom Install (replaces legacy MUI_PAGE_DIRECTORY)
Function BoxSetupCustomPage
  Call SkipIfPassive
  ${If} $BoxSetupCustom <> 1
    Abort
  ${EndIf}

  nsDialogs::Create 1018
  Pop $BoxSetupCustomDialog
  ${IfThen} $(^RTL) = 1 ${|} nsDialogs::SetRTL $(^RTL) ${|}

  StrCpy $BoxSetupFramePage $BoxSetupCustomDialog
  Call BoxSetupEnterFrame
  SetCtlColors $BoxSetupCustomDialog "" "${BOX_CUSTOM_BG}"

  Call BoxSetupCreateTopControls

  ${NSD_CreateLink} 0 0 1 1 "$(BoxSetupBack)"
  Pop $0
  !insertmacro BoxMovePx $0 20 14 84 22
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_TOP_CTRL_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupActionFont 1
  ${NSD_OnClick} $0 BoxSetupBackToExpress

  !insertmacro BoxUnpackLangBitmap "hero-custom" "boxplayer-hero-custom.bmp"
  ${NSD_CreateBitmap} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 0 0 640 180
  ${NSD_AddStyle} $0 ${WS_CLIPSIBLINGS}
  !insertmacro BoxLoadBitmap $0 "$PLUGINSDIR\boxplayer-hero-custom.bmp" $BoxSetupCover
  SendMessage $0 ${STM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupCover

  !insertmacro BoxPrimaryButton install 185 192 270 52 "$(BoxSetupInstallNow)" BoxSetupCustomInstallNow
  ${If} $BoxSetupAgreed <> 1
    EnableWindow $BoxSetupPrimaryBtn 0
  ${EndIf}

  ; Non-overlapping rounded-look directory card (x=64..576, y=264..304)
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 64 264 512 1
  SetCtlColors $0 "${BOX_BORDER}" "${BOX_BORDER}"
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 64 303 512 1
  SetCtlColors $0 "${BOX_BORDER}" "${BOX_BORDER}"
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 64 265 1 38
  SetCtlColors $0 "${BOX_BORDER}" "${BOX_BORDER}"
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 575 265 1 38
  SetCtlColors $0 "${BOX_BORDER}" "${BOX_BORDER}"

  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 65 265 13 38
  SetCtlColors $0 "${BOX_BG}" "${BOX_BG}"
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 78 265 446 9
  SetCtlColors $0 "${BOX_BG}" "${BOX_BG}"
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 78 296 446 7
  SetCtlColors $0 "${BOX_BG}" "${BOX_BG}"
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 524 265 51 4
  SetCtlColors $0 "${BOX_BG}" "${BOX_BG}"
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 524 299 51 4
  SetCtlColors $0 "${BOX_BG}" "${BOX_BG}"
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 524 269 8 30
  SetCtlColors $0 "${BOX_BG}" "${BOX_BG}"
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 568 269 7 30
  SetCtlColors $0 "${BOX_BG}" "${BOX_BG}"

  ${NSD_CreateText} 0 0 1 1 "$INSTDIR"
  Pop $BoxSetupDirEdit
  !insertmacro BoxMovePx $BoxSetupDirEdit 78 274 446 22
  System::Call 'user32::GetWindowLongW(p $BoxSetupDirEdit, i -16) i .r7'
  IntOp $7 $7 & 0xFF7FFFFF
  System::Call 'user32::SetWindowLongW(p $BoxSetupDirEdit, i -16, i r7)'
  System::Call 'user32::GetWindowLongW(p $BoxSetupDirEdit, i -20) i .r8'
  IntOp $8 $8 & 0xFFFFFDFF
  System::Call 'user32::SetWindowLongW(p $BoxSetupDirEdit, i -20, i r8)'
  SetCtlColors $BoxSetupDirEdit "${BOX_FG}" "${BOX_BG}"
  SendMessage $BoxSetupDirEdit ${WM_SETFONT} $BoxSetupBodyFont 1
  ${NSD_OnChange} $BoxSetupDirEdit BoxSetupDirChanged

  ${NSD_CreateButton} 0 0 1 1 "..."
  Pop $0
  !insertmacro BoxMovePx $0 532 269 36 30
  ${NSD_OnClick} $0 BoxSetupBrowseFolder
  !insertmacro BoxUnpackSharedBitmap "btn-folder.bmp" "boxplayer-btn-folder.bmp"
  !insertmacro BoxLoadBitmap $0 "$PLUGINSDIR\boxplayer-btn-folder.bmp" $BoxSetupFolderImage
  ${If} $BoxSetupFolderImage != 0
    ${NSD_AddStyle} $0 ${BS_BITMAP}
    SendMessage $0 ${BM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupFolderImage
  ${EndIf}

  ; Bottom options row (x=64..576): Agree + Terms, Desktop Shortcut, Auto Start
  ${NSD_CreateCheckbox} 0 0 1 1 "$(BoxSetupAgree)"
  Pop $BoxSetupAgreeCheck
  !insertmacro BoxMovePx $BoxSetupAgreeCheck 64 334 56 22
  SetCtlColors $BoxSetupAgreeCheck "" "${BOX_CUSTOM_BG}"
  SendMessage $BoxSetupAgreeCheck ${WM_SETFONT} $BoxSetupBodyFont 1
  ${If} $BoxSetupAgreed = 1
    SendMessage $BoxSetupAgreeCheck ${BM_SETCHECK} ${BST_CHECKED} 0
  ${EndIf}
  ${NSD_OnClick} $BoxSetupAgreeCheck BoxSetupToggleCustomAgree

  ${NSD_CreateLink} 0 0 1 1 "$(BoxSetupTerms)"
  Pop $0
  !insertmacro BoxMovePx $0 120 336 112 20
  SetCtlColors $0 "${BOX_ACCENT}" "${BOX_CUSTOM_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupBodyFont 1
  ${NSD_OnClick} $0 BoxSetupOpenTerms

  ${NSD_CreateCheckbox} 0 0 1 1 "$(BoxSetupDesktopShortcut)"
  Pop $BoxSetupDesktopCheck
  !insertmacro BoxMovePx $BoxSetupDesktopCheck 248 334 152 22
  SetCtlColors $BoxSetupDesktopCheck "" "${BOX_CUSTOM_BG}"
  SendMessage $BoxSetupDesktopCheck ${WM_SETFONT} $BoxSetupBodyFont 1
  ${If} $BoxSetupDesktopShortcut = 1
    SendMessage $BoxSetupDesktopCheck ${BM_SETCHECK} ${BST_CHECKED} 0
  ${EndIf}
  ${NSD_OnClick} $BoxSetupDesktopCheck BoxSetupToggleDesktop

  ${NSD_CreateCheckbox} 0 0 1 1 "$(BoxSetupAutoStart)"
  Pop $BoxSetupAutoStartCheck
  !insertmacro BoxMovePx $BoxSetupAutoStartCheck 416 334 160 22
  SetCtlColors $BoxSetupAutoStartCheck "" "${BOX_CUSTOM_BG}"
  SendMessage $BoxSetupAutoStartCheck ${WM_SETFONT} $BoxSetupBodyFont 1
  ${If} $BoxSetupAutoStart = 1
    SendMessage $BoxSetupAutoStartCheck ${BM_SETCHECK} ${BST_CHECKED} 0
  ${EndIf}
  ${NSD_OnClick} $BoxSetupAutoStartCheck BoxSetupToggleAutoStart

  nsDialogs::Show
FunctionEnd

Function BoxSetupCustomLeave
  ${NSD_GetText} $BoxSetupDirEdit $0
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
  Call BoxSetupFreeMedia
  Call BoxSetupRestoreFrame
FunctionEnd

Function BoxSetupDirChanged
  Pop $0
  ${NSD_GetText} $BoxSetupDirEdit $1
  ${If} $1 != ""
    StrCpy $INSTDIR $1
  ${EndIf}
FunctionEnd

Function BoxSetupBrowseFolder
  Pop $0
  nsDialogs::SelectFolderDialog "$(BoxSetupChooseDirTitle)" "$INSTDIR"
  Pop $0
  ${If} $0 != "error"
  ${AndIf} $0 != ""
    ; Strip trailing backslash if user chose a drive root or padded path.
    StrCpy $1 $0 1 -1
    ${If} $1 == "\"
      StrCpy $0 $0 -1
    ${EndIf}
    StrLen $1 "${PRODUCTNAME}"
    StrLen $2 $0
    ${If} $2 >= $1
      IntOp $3 $2 - $1
      StrCpy $4 $0 $1 $3
      ${If} $4 != "${PRODUCTNAME}"
        StrCpy $0 "$0\${PRODUCTNAME}"
      ${EndIf}
    ${Else}
      StrCpy $0 "$0\${PRODUCTNAME}"
    ${EndIf}
    StrCpy $INSTDIR $0
    ${NSD_SetText} $BoxSetupDirEdit $INSTDIR
  ${EndIf}
FunctionEnd

Function BoxSetupToggleCustomAgree
  Pop $0
  ${NSD_GetState} $BoxSetupAgreeCheck $1
  ${If} $1 = ${BST_CHECKED}
    StrCpy $BoxSetupAgreed 1
  ${Else}
    StrCpy $BoxSetupAgreed 0
  ${EndIf}
  EnableWindow $BoxSetupPrimaryBtn $BoxSetupAgreed
FunctionEnd

Function BoxSetupToggleDesktop
  Pop $0
  ${NSD_GetState} $BoxSetupDesktopCheck $1
  ${If} $1 = ${BST_CHECKED}
    StrCpy $BoxSetupDesktopShortcut 1
  ${Else}
    StrCpy $BoxSetupDesktopShortcut 0
  ${EndIf}
FunctionEnd

Function BoxSetupToggleAutoStart
  Pop $0
  ${NSD_GetState} $BoxSetupAutoStartCheck $1
  ${If} $1 = ${BST_CHECKED}
    StrCpy $BoxSetupAutoStart 1
  ${Else}
    StrCpy $BoxSetupAutoStart 0
  ${EndIf}
FunctionEnd

Function BoxSetupBackToExpress
  Pop $0
  StrCpy $BoxSetupCustom 0
  Call BoxSetupCustomLeave
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 3, p 0)'
FunctionEnd

Function BoxSetupCustomInstallNow
  Pop $0
  ${If} $BoxSetupAgreed <> 1
    Return
  ${EndIf}
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
FunctionEnd

; Shared Chrome for Maintenance / Reinstall Page
Function BoxSetupMaintenanceChrome
  Call BoxSetupEnterFrame
  Call BoxSetupCreateTopControls

  !insertmacro BoxUnpackLangBitmap "hero-custom" "boxplayer-hero-custom.bmp"
  ${NSD_CreateBitmap} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 0 0 640 180
  ${NSD_AddStyle} $0 ${WS_CLIPSIBLINGS}
  !insertmacro BoxLoadBitmap $0 "$PLUGINSDIR\boxplayer-hero-custom.bmp" $BoxSetupCover
  SendMessage $0 ${STM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupCover

  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 0 180 640 1
  SetCtlColors $0 "${BOX_BORDER}" "${BOX_BORDER}"
FunctionEnd

Function BoxSetupMaintenanceNext
  Pop $0
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
FunctionEnd

Function BoxSetupMaintenanceBack
  Pop $0
  Call BoxSetupLeave
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 3, p 0)'
FunctionEnd

; Screen 3: Installing Progress
Function BoxSetupProgress
  ${If} $PassiveMode = 1
    Return
  ${EndIf}
  StrCpy $BoxSetupProgressPage $mui.InstFilesPage
  StrCpy $BoxSetupFramePage $BoxSetupProgressPage
  Call BoxSetupEnterFrame
  Call BoxSetupCreateFonts
  SetCtlColors $BoxSetupProgressPage "" "${BOX_BG}"
  SetCtlColors $mui.InstFilesPage.Text "${BOX_MUTED}" "${BOX_BG}"
  SetCtlColors $mui.InstFilesPage.Log "${BOX_FG}" "${BOX_BG}"
  System::Call 'uxtheme::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w " ", w " ")'
  SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBARCOLOR} 0 0x00FF7929
  SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBKCOLOR} 0 0x00FBEFE6

  !insertmacro BoxUnpackLangBitmap "hero-express" "boxplayer-hero-progress.bmp"
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SS_BITMAP}, i 0, i 0, i 0, i 0, p $BoxSetupProgressPage, p 0, p 0, p 0) p .r0'
  !insertmacro BoxMovePx $0 0 0 640 260
  !insertmacro BoxLoadBitmap $0 "$PLUGINSDIR\boxplayer-hero-progress.bmp" $BoxSetupProgressCover
  SendMessage $0 ${STM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupProgressCover

  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "$(BoxSetupInstalling)", i ${WS_CHILD}|${WS_VISIBLE}|${SS_CENTER}, i 0, i 0, i 0, i 0, p $BoxSetupProgressPage, p 0, p 0, p 0) p .r0'
  !insertmacro BoxMovePx $0 28 268 584 28
  SetCtlColors $0 "${BOX_FG}" "${BOX_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupTitleFont 1

  !insertmacro BoxMovePx $mui.InstFilesPage.ProgressBar 28 304 584 10
  !insertmacro BoxMovePx $mui.InstFilesPage.Text 28 324 452 22
  SendMessage $mui.InstFilesPage.Text ${WM_SETFONT} $BoxSetupBodyFont 1
  !insertmacro BoxMovePx $mui.InstFilesPage.ShowLogButton 492 320 120 26
  SendMessage $mui.InstFilesPage.ShowLogButton ${WM_SETFONT} $BoxSetupBodyFont 1
  !insertmacro BoxMovePx $mui.InstFilesPage.Log 28 352 584 36
  SendMessage $mui.InstFilesPage.Log ${WM_SETFONT} $BoxSetupBodyFont 1
FunctionEnd

Function BoxSetupProgressLeave
  ${If} $BoxSetupProgressPage != ""
    ${If} $BoxSetupProgressCover != 0
      ${NSD_FreeImage} $BoxSetupProgressCover
      StrCpy $BoxSetupProgressCover 0
    ${EndIf}
    Call BoxSetupFreeFonts
    Call BoxSetupRestoreFrame
    StrCpy $BoxSetupProgressPage ""
  ${EndIf}
FunctionEnd

; Screen 4: Finish Page
Function BoxSetupFinish
  ShowWindow $mui.FinishPage.Image ${SW_HIDE}
  ShowWindow $mui.FinishPage.Title ${SW_HIDE}
  ShowWindow $mui.FinishPage.Text ${SW_HIDE}
  ShowWindow $mui.FinishPage.Run ${SW_HIDE}
  SetCtlColors $mui.FinishPage "" "${BOX_BG}"
  StrCpy $BoxSetupFramePage $mui.FinishPage
  Call BoxSetupEnterFrame
  Call BoxSetupCreateTopControls

  !insertmacro BoxUnpackLangBitmap "hero-finish" "boxplayer-hero-finish.bmp"
  ${NSD_CreateBitmap} 0 0 1 1 ""
  Pop $0
  !insertmacro BoxMovePx $0 0 0 640 260
  ${NSD_AddStyle} $0 ${WS_CLIPSIBLINGS}
  !insertmacro BoxLoadBitmap $0 "$PLUGINSDIR\boxplayer-hero-finish.bmp" $BoxSetupCover
  SendMessage $0 ${STM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupCover

  !insertmacro BoxPrimaryButton launch 185 282 270 52 "$(BoxSetupLaunch)" BoxSetupFinishLaunch

  ${NSD_CreateLink} 0 0 1 1 "$(BoxSetupLater)"
  Pop $0
  !insertmacro BoxMovePx $0 486 358 130 20
  ${NSD_AddStyle} $0 ${SS_RIGHT}
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupBodyFont 1
  ${NSD_OnClick} $0 BoxSetupFinishClose
FunctionEnd

Function BoxSetupFinishLaunch
  Pop $0
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
FunctionEnd

Function BoxSetupFinishClose
  Pop $0
  SendMessage $mui.FinishPage.Run ${BM_SETCHECK} ${BST_UNCHECKED} 0
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
FunctionEnd
!macroend
