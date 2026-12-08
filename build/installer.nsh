!macro preserveLegacyImages REGISTRY
  ReadRegStr $R0 ${REGISTRY} "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
  ${If} $R0 == "1.0.0"
    ReadRegStr $R0 ${REGISTRY} "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${If} $R0 != ""
      ${AndIf} ${FileExists} "$R0\img_*.*"
      CreateDirectory "$LOCALAPPDATA\LumaFrame\Recovered"
      ClearErrors
      GetTempFileName $R1 "$LOCALAPPDATA\LumaFrame\Recovered"
      ${IfNot} ${Errors}
        Delete "$R1"
        CreateDirectory "$R1"
        CopyFiles /SILENT "$R0\img_*.*" "$R1"
      ${EndIf}
      ${If} ${Errors}
        MessageBox MB_ICONSTOP|MB_OK "Unable to preserve images before upgrading. Copy them outside the installation folder and retry." /SD IDOK
        SetErrorLevel 1
        Quit
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro customInit
  !insertmacro preserveLegacyImages HKCU
  !insertmacro preserveLegacyImages HKLM
!macroend

!macro customInstall
  CreateDirectory "$INSTDIR\output"
!macroend

!macro customRemoveFiles
  SetOutPath $TEMP
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\resources"
  Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  Delete "$INSTDIR\uninstallerIcon.ico"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\electron_wer.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vulkan-1.dll"
  RMDir "$INSTDIR\output"
  RMDir "$INSTDIR"
!macroend
