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

!macro BoxPrimaryButton stage y caption handler
  ${NSD_CreateButton} 42u ${y} -84u 24u "${caption}"
  Pop $0
  ${NSD_OnClick} $0 ${handler}
  ${NSD_SetFocus} $0
  ; Caption remains available to accessibility tools even with the bitmap set.
  ${If} $LANGUAGE = ${LANG_SIMPCHINESE}
    File /oname=$PLUGINSDIR\boxplayer-${stage}.bmp "${BOX_SETUP_ART}/${stage}-zh.bmp"
  ${Else}
    File /oname=$PLUGINSDIR\boxplayer-${stage}.bmp "${BOX_SETUP_ART}/${stage}-en.bmp"
  ${EndIf}
  System::Call '* (i 0, i 0, i 0, i 0) p .r8'
  System::Call 'user32::GetClientRect(p r0, p r8)'
  System::Call '*$8(i, i, i .r5, i .r6)'
  System::Free $8
  System::Call 'user32::LoadImageW(p 0, w "$PLUGINSDIR\boxplayer-${stage}.bmp", i ${IMAGE_BITMAP}, i r5, i r6, i ${LR_LOADFROMFILE}) p .$BoxSetupButtonImage'
  ${If} $BoxSetupButtonImage != 0
    ${NSD_AddStyle} $0 ${BS_BITMAP}
    SendMessage $0 ${BM_SETIMAGE} ${IMAGE_BITMAP} $BoxSetupButtonImage
  ${EndIf}
!macroend

!macro BoxSetupFunctions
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

Function BoxSetupLoadCover
  InitPluginsDir
  File /oname=$PLUGINSDIR\boxplayer-cinema.bmp "${BOX_SETUP_ART}/cinema.bmp"
FunctionEnd

Function BoxSetupDarkCaption
  ; Windows 11 uses its native caption buttons and the installer icon.
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
FunctionEnd

Function BoxSetupFrame
  Call BoxSetupDarkCaption
  Call BoxSetupLoadCover
  ${NSD_CreateBitmap} 0 0 100% 69u ""
  Pop $0
  ${NSD_SetStretchedImage} $0 "$PLUGINSDIR\boxplayer-cinema.bmp" $BoxSetupCover
  CreateFont $BoxSetupTitleFont "$(^Font)" 19 700
  CreateFont $BoxSetupBodyFont "$(^Font)" 10
  !insertmacro BoxLabel 6u 177u -12u 13u "BoxPlayer for Windows  ·  ${ARCH}" ${BOX_MUTED} $BoxSetupBodyFont
  ShowWindow $mui.Button.Next ${SW_HIDE}
  ShowWindow $mui.Button.Back ${SW_HIDE}
  ShowWindow $mui.Button.Cancel ${SW_HIDE}
FunctionEnd

Function BoxSetupLeave
  ${NSD_FreeImage} $BoxSetupCover
  ${NSD_FreeImage} $BoxSetupButtonImage
  System::Call 'gdi32::DeleteObject(p $BoxSetupTitleFont)'
  System::Call 'gdi32::DeleteObject(p $BoxSetupBodyFont)'
  ShowWindow $mui.Button.Next ${SW_SHOW}
  ShowWindow $mui.Button.Back ${SW_SHOW}
  ShowWindow $mui.Button.Cancel ${SW_SHOW}
FunctionEnd

Function BoxSetupWelcome
  ShowWindow $mui.WelcomePage.Image ${SW_HIDE}
  ShowWindow $mui.WelcomePage.Title ${SW_HIDE}
  ShowWindow $mui.WelcomePage.Text ${SW_HIDE}
  SetCtlColors $mui.WelcomePage "" "${BOX_BG}"
  Call BoxSetupFrame
  !insertmacro BoxLabel 8u 78u -16u 25u "BoxPlayer" ${BOX_FG} $BoxSetupTitleFont
  !insertmacro BoxLabel 8u 106u -16u 18u "$(BoxSetupDescription)" ${BOX_MUTED} $BoxSetupBodyFont
  !insertmacro BoxPrimaryButton install 126u "$(BoxSetupInstall)" BoxSetupInstallNow
  ${NSD_CreateButton} 99u 154u -198u 17u "$(BoxSetupOptions)"
  Pop $0
  ${NSD_OnClick} $0 BoxSetupChooseFolder
  ${NSD_CreateLink} 12u 160u 72u 12u "$(BoxSetupTerms)"
  Pop $0
  SetCtlColors $0 "${BOX_ACCENT}" "${BOX_BG}"
  ${NSD_OnClick} $0 BoxSetupOpenTerms
  ${NSD_CreateLink} -80u 160u 74u 12u "$(BoxSetupPrivacy)"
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
  Call BoxSetupFrame
  !insertmacro BoxLabel 8u 74u -16u 17u "✓" 61DDA7 $BoxSetupBodyFont
  !insertmacro BoxLabel 8u 92u -16u 26u "$(BoxSetupDone)" ${BOX_FG} $BoxSetupTitleFont
  !insertmacro BoxPrimaryButton launch 125u "$(BoxSetupLaunch)" BoxSetupFinishLaunch
  !insertmacro BoxMove $mui.FinishPage.ShowReadme 12 155 96 16
  System::Call 'uxtheme::SetWindowTheme(p $mui.FinishPage.ShowReadme, w " ", w " ")'
  SetCtlColors $mui.FinishPage.ShowReadme "${BOX_MUTED}" "${BOX_BG}"
  ${NSD_CreateButton} 116u 154u -232u 17u "$(BoxSetupLater)"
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
  Call BoxSetupDarkCaption
  Call BoxSetupLoadCover
  StrCpy $BoxSetupProgressPage $mui.InstFilesPage
  SetCtlColors $BoxSetupProgressPage "" "${BOX_BG}"
  SetCtlColors $mui.InstFilesPage.Text "${BOX_MUTED}" "${BOX_BG}"
  SetCtlColors $mui.InstFilesPage.Log "${BOX_FG}" "${BOX_BG}"
  System::Call 'uxtheme::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w " ", w " ")'
  SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBARCOLOR} 0 0x00F4776C
  SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBKCOLOR} 0 0x003F332D

  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SS_BITMAP}, i 0, i 0, i 0, i 0, p $BoxSetupProgressPage, p 0, p 0, p 0) p .r0'
  !insertmacro BoxMove $0 0 0 294 48
  ${NSD_SetStretchedImage} $0 "$PLUGINSDIR\boxplayer-cinema.bmp" $BoxSetupProgressCover

  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "$(BoxSetupInstalling)", i ${WS_CHILD}|${WS_VISIBLE}|${SS_CENTER}, i 0, i 0, i 0, i 0, p $BoxSetupProgressPage, p 0, p 0, p 0) p .r0'
  !insertmacro BoxMove $0 6 54 282 20
  SetCtlColors $0 "${BOX_FG}" "${BOX_BG}"
  CreateFont $BoxSetupTitleFont "$(^Font)" 14 700
  SendMessage $0 ${WM_SETFONT} $BoxSetupTitleFont 1
  !insertmacro BoxMove $mui.InstFilesPage.ProgressBar 8 80 278 7
  !insertmacro BoxMove $mui.InstFilesPage.Text 8 93 278 13
  !insertmacro BoxMove $mui.InstFilesPage.ShowLogButton 8 111 70 14
  !insertmacro BoxMove $mui.InstFilesPage.Log 8 111 278 25
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "BoxPlayer for Windows  ·  ${ARCH}", i ${WS_CHILD}|${WS_VISIBLE}|${SS_CENTER}, i 0, i 0, i 0, i 0, p $BoxSetupProgressPage, p 0, p 0, p 0) p .r0'
  !insertmacro BoxMove $0 8 138 278 12
  SetCtlColors $0 "${BOX_MUTED}" "${BOX_BG}"
  SendMessage $BoxSetupProgressPage ${WM_GETFONT} 0 0 $1
  SendMessage $0 ${WM_SETFONT} $1 1
FunctionEnd

Function BoxSetupProgressLeave
  ${If} $BoxSetupProgressPage != ""
    ${NSD_FreeImage} $BoxSetupProgressCover
    System::Call 'gdi32::DeleteObject(p $BoxSetupTitleFont)'
    StrCpy $BoxSetupProgressPage ""
  ${EndIf}
FunctionEnd
!macroend
