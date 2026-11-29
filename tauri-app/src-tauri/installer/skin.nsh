; Included by Tauri before the installer constants. The UI uses the stock NSIS
; navigation and installation pages; only their presentation is customized.
!define BOX_SETUP_ART "${__FILEDIR__}"
!define BOX_BG "101318"
!define BOX_FG "F5F6FA"
!define BOX_MUTED "ABB4C6"
!define BOX_ACCENT "ADB6FF"

Var BoxSetupCustom
Var BoxSetupCover
Var BoxSetupButtonImage
Var BoxSetupTitleFont
Var BoxSetupBodyFont
Var BoxSetupProgressPage
Var BoxSetupProgressCover
Var BoxSetupFramePage
Var BoxSetupOriginalStyle
Var BoxSetupOriginalExStyle
Var BoxSetupOriginalWidth
Var BoxSetupOriginalHeight
Var BoxSetupCaptionIcon

!macro BoxLabel x y width height caption color font
  nsDialogs::CreateControl "STATIC" ${WS_CHILD}|${WS_VISIBLE}|${SS_CENTER} 0 ${x} ${y} ${width} ${height} "${caption}"
  Pop $0
  SetCtlColors $0 "${color}" "${BOX_BG}"
  SendMessage $0 ${WM_SETFONT} ${font} 1
!macroend

!macro BoxMove hwnd x y width height
  System::Call '* (i ${x}, i ${y}, i ${width}, i ${height}) p .r8'
  System::Call 'user32::MapDialogRect(p $HWNDPARENT, p r8)'
  System::Call '*$8(i .r3, i .r4, i .r5, i .r6)'
  System::Free $8
  System::Call 'user32::MoveWindow(p ${hwnd}, i r3, i r4, i r5, i r6, i 1)'
!macroend

!macro BoxLoadBitmap hwnd filename result
  System::Call '* (i 0, i 0, i 0, i 0) p .r8'
  System::Call 'user32::GetClientRect(p ${hwnd}, p r8)'
  System::Call '*$8(i, i, i .r5, i .r6)'
  System::Free $8
  System::Call 'user32::LoadImageW(p 0, w "${filename}", i ${IMAGE_BITMAP}, i r5, i r6, i ${LR_LOADFROMFILE}) p .r7'
  StrCpy ${result} $7
!macroend

!macro BoxPrimaryButton stage y caption handler
  ${NSD_CreateButton} 42u ${y} -84u 24u "${caption}"
  Pop $0
  ${NSD_OnClick} $0 ${handler}
  ${NSD_SetFocus} $0
  ; Caption remains available to accessibility tools even with the bitmap set.
  Push $OUTDIR
  SetOutPath "$PLUGINSDIR"
  ${If} $LANGUAGE = ${LANG_SIMPCHINESE}
    File /oname=boxplayer-${stage}.bmp "${BOX_SETUP_ART}/${stage}-zh.bmp"
  ${Else}
    File /oname=boxplayer-${stage}.bmp "${BOX_SETUP_ART}/${stage}-en.bmp"
  ${EndIf}
  Pop $9
  SetOutPath "$9"
  !insertmacro BoxLoadBitmap $0 "$PLUGINSDIR\boxplayer-${stage}.bmp" $BoxSetupButtonImage
  ${If} $BoxSetupButtonImage != 0
    ${NSD_AddStyle} $0 ${BS_BITMAP}
    SendMessage $0 ${BM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupButtonImage
  ${EndIf}
!macroend

!macro BoxSetupFunctions
LangString BoxSetupCaption ${LANG_ENGLISH} "BoxPlayer Setup"
LangString BoxSetupCaption ${LANG_SIMPCHINESE} "BoxPlayer 安装程序"
LangString BoxSetupInstall ${LANG_ENGLISH} "Install now"
LangString BoxSetupInstall ${LANG_SIMPCHINESE} "立即安装"
LangString BoxSetupOptions ${LANG_ENGLISH} "Custom installation…"
LangString BoxSetupOptions ${LANG_SIMPCHINESE} "自定义安装…"
LangString BoxSetupDescription ${LANG_ENGLISH} "Cloud drives · Media servers · HD playback · AI library"
LangString BoxSetupDescription ${LANG_SIMPCHINESE} "网盘 · 媒体服务器 · 高清播放 · AI 媒体库"
LangString BoxSetupInstalling ${LANG_ENGLISH} "Installing BoxPlayer"
LangString BoxSetupInstalling ${LANG_SIMPCHINESE} "正在安装 BoxPlayer"
LangString BoxSetupDone ${LANG_ENGLISH} "Installation complete"
LangString BoxSetupDone ${LANG_SIMPCHINESE} "安装成功"
LangString BoxSetupLaunch ${LANG_ENGLISH} "Launch BoxPlayer"
LangString BoxSetupLaunch ${LANG_SIMPCHINESE} "启动 BoxPlayer"
LangString BoxSetupLater ${LANG_ENGLISH} "Close"
LangString BoxSetupLater ${LANG_SIMPCHINESE} "关闭"
LangString BoxSetupTerms ${LANG_ENGLISH} "Terms of use"
LangString BoxSetupTerms ${LANG_SIMPCHINESE} "用户协议"
LangString BoxSetupPrivacy ${LANG_ENGLISH} "Privacy policy"
LangString BoxSetupPrivacy ${LANG_SIMPCHINESE} "隐私政策"
LangString BoxSetupTermsURL ${LANG_ENGLISH} "https://www.xbyvideohub.com/en/terms/"
LangString BoxSetupTermsURL ${LANG_SIMPCHINESE} "https://www.xbyvideohub.com/terms/"
LangString BoxSetupPrivacyURL ${LANG_ENGLISH} "https://www.xbyvideohub.com/en/privacy/"
LangString BoxSetupPrivacyURL ${LANG_SIMPCHINESE} "https://www.xbyvideohub.com/privacy/"

LangString BoxSetupContinue ${LANG_ENGLISH} "Continue"
LangString BoxSetupContinue ${LANG_SIMPCHINESE} "继续"
LangString BoxSetupBack ${LANG_ENGLISH} "Back"
LangString BoxSetupBack ${LANG_SIMPCHINESE} "返回"

Function BoxSetupLoadCover
  InitPluginsDir
  Push $OUTDIR
  SetOutPath "$PLUGINSDIR"
  File /oname=boxplayer-cinema.bmp "${BOX_SETUP_ART}/cinema.bmp"
  Pop $9
  SetOutPath "$9"
FunctionEnd

Function BoxSetupEnterFrame
  ; Remove the system caption and size border for branded pages.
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
  System::Call '* (i 0, i 0, i 330, i 222) p .r8'
  System::Call 'user32::MapDialogRect(p $HWNDPARENT, p r8)'
  System::Call '*$8(i, i, i .r5, i .r6)'
  System::Free $8
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i r5, i r6, i 0x0236)'
  System::Call '* (i 0, i 0, i 0, i 0) p .r8'
  System::Call 'user32::GetClientRect(p $HWNDPARENT, p r8)'
  System::Call '*$8(i, i, i .r5, i .r6)'
  System::Free $8
  System::Call 'user32::SetWindowPos(p $BoxSetupFramePage, p 0, i 0, i 0, i r5, i r6, i 0x0010)'
  ; Windows owns the region when SetWindowRgn succeeds.
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r7'
  ${If} $7 = 0
    StrCpy $7 96
  ${EndIf}
  IntOp $7 $7 / 6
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

Function BoxSetupFrame
  Call BoxSetupEnterFrame
  Call BoxSetupLoadCover
  SetCtlColors $BoxSetupFramePage "" "${BOX_BG}"
  CreateFont $BoxSetupTitleFont "$(^Font)" 19 700
  CreateFont $BoxSetupBodyFont "$(^Font)" 10
  ${NSD_CreateIcon} 8u 5u 16u 15u ""
  Pop $0
  ${NSD_SetIconFromInstaller} $0 $BoxSetupCaptionIcon
  ${NSD_CreateLabel} 27u 6u -77u 14u "$(BoxSetupCaption)"
  Pop $0
  SetCtlColors $0 "${BOX_FG}" "${BOX_BG}"
  SendMessage $0 ${WM_SETFONT} $BoxSetupBodyFont 1
  ${NSD_CreateLink} -38u 6u 14u 14u "−"
  Pop $0
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_BG}"
  ${NSD_OnClick} $0 BoxSetupMinimize
  ${NSD_CreateLink} -19u 6u 14u 14u "×"
  Pop $0
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_BG}"
  ${NSD_OnClick} $0 BoxSetupClose
  ${NSD_CreateBitmap} 0 24u 100% 68u ""
  Pop $0
  !insertmacro BoxLoadBitmap $0 "$PLUGINSDIR\boxplayer-cinema.bmp" $BoxSetupCover
  SendMessage $0 ${STM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupCover
  ${NSD_CreateLabel} 0 197u 100% 1u ""
  Pop $0
  SetCtlColors $0 "29313E" "29313E"
  ${NSD_CreateLabel} 8u 204u 180u 13u "BoxPlayer for Windows"
  Pop $0
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_BG}"
  ${NSD_CreateLabel} -30u 204u 24u 13u "${ARCH}"
  Pop $0
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_BG}"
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
  ${NSD_FreeImage} $BoxSetupCover
  ${NSD_FreeImage} $BoxSetupButtonImage
  ${NSD_FreeIcon} $BoxSetupCaptionIcon
  System::Call 'gdi32::DeleteObject(p $BoxSetupTitleFont)'
  System::Call 'gdi32::DeleteObject(p $BoxSetupBodyFont)'
  Call BoxSetupRestoreFrame
FunctionEnd

Function BoxSetupWelcome
  ShowWindow $mui.WelcomePage.Image ${SW_HIDE}
  ShowWindow $mui.WelcomePage.Title ${SW_HIDE}
  ShowWindow $mui.WelcomePage.Text ${SW_HIDE}
  SetCtlColors $mui.WelcomePage "" "${BOX_BG}"
  StrCpy $BoxSetupFramePage $mui.WelcomePage
  Call BoxSetupFrame
  !insertmacro BoxLabel 8u 98u -16u 25u "BoxPlayer" ${BOX_FG} $BoxSetupTitleFont
  !insertmacro BoxLabel 8u 125u -16u 18u "$(BoxSetupDescription)" ${BOX_MUTED} $BoxSetupBodyFont
  !insertmacro BoxPrimaryButton install 147u "$(BoxSetupInstall)" BoxSetupInstallNow
  ${NSD_CreateButton} 99u 174u -198u 17u "$(BoxSetupOptions)"
  Pop $0
  ${NSD_OnClick} $0 BoxSetupChooseFolder
  ${NSD_CreateLink} 12u 180u 72u 12u "$(BoxSetupTerms)"
  Pop $0
  SetCtlColors $0 "${BOX_ACCENT}" "${BOX_BG}"
  ${NSD_OnClick} $0 BoxSetupOpenTerms
  ${NSD_CreateLink} -80u 180u 74u 12u "$(BoxSetupPrivacy)"
  Pop $0
  SetCtlColors $0 "${BOX_ACCENT}" "${BOX_BG}"
  ${NSD_OnClick} $0 BoxSetupOpenPrivacy
FunctionEnd

Function BoxSetupOpenTerms
  Pop $0
  ExecShell "open" "$(BoxSetupTermsURL)"
FunctionEnd

Function BoxSetupOpenPrivacy
  Pop $0
  ExecShell "open" "$(BoxSetupPrivacyURL)"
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

Function BoxSetupInstallNow
  Pop $0
  StrCpy $BoxSetupCustom 0
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
FunctionEnd

Function BoxSetupChooseFolder
  Pop $0
  StrCpy $BoxSetupCustom 1
  System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
FunctionEnd

Function BoxSetupDirectory
  Call SkipIfPassive
  ${If} $BoxSetupCustom != 1
    Abort
  ${EndIf}
FunctionEnd

Function BoxSetupFinish
  ShowWindow $mui.FinishPage.Image ${SW_HIDE}
  ShowWindow $mui.FinishPage.Title ${SW_HIDE}
  ShowWindow $mui.FinishPage.Text ${SW_HIDE}
  ShowWindow $mui.FinishPage.Run ${SW_HIDE}
  SetCtlColors $mui.FinishPage "" "${BOX_BG}"
  StrCpy $BoxSetupFramePage $mui.FinishPage
  Call BoxSetupFrame
  !insertmacro BoxLabel 8u 96u -16u 17u "✓" 61DDA7 $BoxSetupBodyFont
  !insertmacro BoxLabel 8u 115u -16u 26u "$(BoxSetupDone)" ${BOX_FG} $BoxSetupTitleFont
  !insertmacro BoxPrimaryButton launch 147u "$(BoxSetupLaunch)" BoxSetupFinishLaunch
  !insertmacro BoxMove $mui.FinishPage.ShowReadme 12 176 96 16
  System::Call 'uxtheme::SetWindowTheme(p $mui.FinishPage.ShowReadme, w " ", w " ")'
  SetCtlColors $mui.FinishPage.ShowReadme "${BOX_MUTED}" "${BOX_BG}"
  ${NSD_CreateButton} 116u 174u -232u 17u "$(BoxSetupLater)"
  Pop $0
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

; Keep the actual NSIS progress control and status text. The stock details button
; remains in the progress page for installation and WebView2 errors.
Function BoxSetupProgress
  ${If} $PassiveMode = 1
    Return
  ${EndIf}
  StrCpy $BoxSetupProgressPage $mui.InstFilesPage
  StrCpy $BoxSetupFramePage $BoxSetupProgressPage
  Call BoxSetupEnterFrame
  Call BoxSetupLoadCover
  SetCtlColors $BoxSetupProgressPage "" "${BOX_BG}"
  SetCtlColors $mui.InstFilesPage.Text "${BOX_MUTED}" "${BOX_BG}"
  SetCtlColors $mui.InstFilesPage.Log "${BOX_FG}" "${BOX_BG}"
  System::Call 'uxtheme::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w " ", w " ")'
  SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBARCOLOR} 0 0x00F4776C
  SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBKCOLOR} 0 0x003F332D

  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "$(BoxSetupCaption)", i ${WS_CHILD}|${WS_VISIBLE}, i 0, i 0, i 0, i 0, p $BoxSetupProgressPage, p 0, p 0, p 0) p .r0'
  !insertmacro BoxMove $0 27 6 285 14
  SetCtlColors $0 "${BOX_FG}" "${BOX_BG}"
  SendMessage $BoxSetupProgressPage ${WM_GETFONT} 0 0 $1
  SendMessage $0 ${WM_SETFONT} $1 1

  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SS_ICON}, i 0, i 0, i 0, i 0, p $BoxSetupProgressPage, p 0, p 0, p 0) p .r0'
  !insertmacro BoxMove $0 8 5 16 15
  ${NSD_SetIconFromInstaller} $0 $BoxSetupCaptionIcon

  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SS_BITMAP}, i 0, i 0, i 0, i 0, p $BoxSetupProgressPage, p 0, p 0, p 0) p .r0'
  !insertmacro BoxMove $0 0 24 330 68
  !insertmacro BoxLoadBitmap $0 "$PLUGINSDIR\boxplayer-cinema.bmp" $BoxSetupProgressCover
  SendMessage $0 ${STM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupProgressCover

  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "$(BoxSetupInstalling)", i ${WS_CHILD}|${WS_VISIBLE}|${SS_CENTER}, i 0, i 0, i 0, i 0, p $BoxSetupProgressPage, p 0, p 0, p 0) p .r0'
  !insertmacro BoxMove $0 8 103 314 22
  SetCtlColors $0 "${BOX_FG}" "${BOX_BG}"
  CreateFont $BoxSetupTitleFont "$(^Font)" 14 700
  SendMessage $0 ${WM_SETFONT} $BoxSetupTitleFont 1
  !insertmacro BoxMove $mui.InstFilesPage.ProgressBar 14 135 302 8
  !insertmacro BoxMove $mui.InstFilesPage.Text 14 149 302 14
  !insertmacro BoxMove $mui.InstFilesPage.ShowLogButton 14 166 70 14
  !insertmacro BoxMove $mui.InstFilesPage.Log 14 166 302 29
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "BoxPlayer for Windows  ·  ${ARCH}", i ${WS_CHILD}|${WS_VISIBLE}|${SS_CENTER}, i 0, i 0, i 0, i 0, p $BoxSetupProgressPage, p 0, p 0, p 0) p .r0'
  !insertmacro BoxMove $0 8 204 314 12
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_BG}"
  SendMessage $BoxSetupProgressPage ${WM_GETFONT} 0 0 $1
  SendMessage $0 ${WM_SETFONT} $1 1
FunctionEnd

Function BoxSetupProgressLeave
  ${If} $BoxSetupProgressPage != ""
    ${NSD_FreeImage} $BoxSetupProgressCover
    ${NSD_FreeIcon} $BoxSetupCaptionIcon
    System::Call 'gdi32::DeleteObject(p $BoxSetupTitleFont)'
    Call BoxSetupRestoreFrame
    StrCpy $BoxSetupProgressPage ""
  ${EndIf}
FunctionEnd
!macroend
