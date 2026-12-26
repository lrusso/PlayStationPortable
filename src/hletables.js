  // Core/HLE/HLETables.cpp: UtilsForUser, LoadCoreForKernel, KDebugForKernel, and
  // the list of all the modules. From Core/HLE/SystemCtrl.cpp, what the loaders of
  // translation patches use of the custom firmware.
  //
  // JS: the modules that only the XMB and custom firmware plugins use are left
  // out.
  var NID_THREADRETURN = 0xc0debabe
  var NID_CALLBACKRETURN = 0xbadc0fee
  var NID_INTERRUPTRETURN = 0xbadd00d5
  var NID_EXTENDRETURN = 0xbad0b0c9
  var NID_MODULERETURN = 0xbad0d318
  var NID_HLECALLRETURN = 0xbad0259b
  var NID_IDLE = 0x1d7e1d7e

  // A pointer to the "SM1 operations" of a driver. There is none.
  function sceKernelSm1ReferOperations() {
    return 0
  }

  // The kernel's debug printf. On a PSP it goes to a serial port.
  function Kprintf(fmtAddr) {
    var formatted = HLEFormatPrintf(fmtAddr, 1)
    if (formatted === null) {
      ERROR_LOG("Printf", "Kprintf: bad format string or args")
      return 0
    }
    INFO_LOG("Printf", "%s", formatted.replace(/\n$/, ""))
    return 0
  }

  function KDebugRetailZero() {
    return 0
  }

  function sceKernelDipsw() {
    return 0
  }

  // JS: the functions that only the menu of the custom firmware (vshctrl) needs
  // are left out: its settings, the UMD file, LZ4, the calls to guest functions...
  var sysctrl_userLevel = 0

  // ARK-4, as PPSSPP says without the files of ARK.
  function sctrlSEGetVersion() {
    return 4
  }

  function sctrlHENGetVersion() {
    return 0
  }

  // 1 for a TestTool, 2 for a DevTool, 0 for a retail PSP.
  function sctrlHENIsToolKit() {
    return 0
  }

  // Privilege levels are not enforced: only the value is kept.
  function sctrlKernelSetUserLevel(level) {
    var previous = sysctrl_userLevel
    sysctrl_userLevel = level
    return previous
  }

  function oe_malloc(size) {
    var addr
    if (size === 0) {
      return 0
    }
    addr = kernelMemory.Alloc(size >>> 0, false, "oe_malloc") | 0
    return addr === -1 ? 0 : addr
  }

  function oe_free(ptr) {
    var addr = ptr & 0x3fffffff
    var heap = addr >= PSP_GetUserMemoryBase() ? userMemory : kernelMemory
    if (addr !== 0) {
      heap.Free(addr)
    }
    return 0
  }

  function sctrlFlushCache() {
    mips_ClearJitCache()
    return 0
  }

  function Register_SystemCtrlForKernel() {
    var K = HLE_KERNEL_SYSCALL
    sysctrl_userLevel = 0
    // prettier-ignore
    RegisterHLEModule("SystemCtrlForKernel", [
      [0x1c90becb, sctrlHENSetStartModuleHandler, "sctrlHENSetStartModuleHandler", "x", "x", K],
      [0x78e46415, sctrlHENFindDriver, "sctrlHENFindDriver", "x", "s", K],
      [0x159af5cc, sctrlHENFindFunction, "sctrlHENFindFunction", "x", "ssx", K],
      [0x72f47790, sctrlHookImportByNID, "sctrlHookImportByNID", "i", "xsxx", K],
      [0xf988c1dc, sctrlHENPatchSyscall, "sctrlHENPatchSyscall", "v", "xx", K],
      [0xb47c9d77, sctrlSEGetVersion, "sctrlSEGetVersion", "i", "", K],
      [0x1090a2e1, sctrlHENGetVersion, "sctrlHENGetVersion", "i", "", K],
      [0x5328b431, sctrlHENGetVersion, "sctrlHENGetMinorVersion", "i", "", K],
      [0x22a45db7, sctrlHENIsToolKit, "sctrlHENIsToolKit", "i", "", K],
      [0xeb74fe45, sctrlKernelSetUserLevel, "sctrlKernelSetUserLevel", "i", "i", K],
      [0xf9584cad, oe_malloc, "oe_malloc", "x", "x", K],
      [0xa65e8bc4, oe_free, "oe_free", "i", "x", K],
      [0x869f24e9, sctrlHookImportByNID, "hookImportByNID", "i", "xsxx", K],
      [0x17691875, sctrlFlushCache, "sctrlFlushCache", "i", "", K],
    ])
  }

  function Register_SystemCtrlForUser() {
    // prettier-ignore
    RegisterHLEModule("SystemCtrlForUser", [
      [0x159af5cc, sctrlHENFindFunction, "sctrlHENFindFunction", "x", "ssx"],
      [0x5328b431, sctrlHENGetVersion, "sctrlHENGetMinorVersion", "i", ""],
      [0x1090a2e1, sctrlHENGetVersion, "sctrlHENGetVersion", "i", ""],
      [0x17691875, sctrlFlushCache, "sctrlFlushCache", "i", ""],
      [0x1c90becb, sctrlHENSetStartModuleHandler, "sctrlHENSetStartModuleHandler", "x", "x"],
      [0x22a45db7, sctrlHENIsToolKit, "sctrlHENIsToolKit", "i", ""],
      [0x72f47790, sctrlHookImportByNID, "sctrlHookImportByNID", "i", "xsxx"],
      [0xb47c9d77, sctrlSEGetVersion, "sctrlSEGetVersion", "i", ""],
    ])
  }

  // Sony renumbered the kernel NIDs in some releases. The functions here are
  // those of 6.60, the first column; a module from an older firmware imports
  // one of the others. 0 where none is needed or it is not known.
  // 6.60-6.61, 6.30-6.39, 6.00-6.20, 5.01-5.55, 3.95-4.05, 3.80-3.90,
  // 3.71-3.73, 2.80-3.52, 1.50
  var hleKernelNids = [
    ["LoadCoreForKernel", 0xf6b1bf0f, 0, 0, 0, 0, 0, 0, 0, 0xcf8a41b1],
    ["ModuleMgrForKernel", 0xe5d6087b, 0, 0, 0, 0, 0, 0, 0, 0xd1ff982a],
    ["SysMemForKernel", 0x7158ce7e, 0, 0, 0, 0, 0, 0, 0, 0x237dbd4f],
    ["InitForKernel", 0x9d33a110, 0xee67e450, 0x977a0f90],
    ["LoadExecForKernel", 0xc3474c2a, 0xfcd765c9, 0x29413885, 0x9c9bb2d8, 0x63d88393],
    ["ModuleMgrForKernel", 0x939e4270, 0xffb9b760, 0xe3ccc6ea, 0xc5a281c5, 0x24c5abc2],
    ["ModuleMgrForKernel", 0x3ff74df1, 0xe6bf3960, 0xdf8fffab, 0xbb8c8fdf, 0x63a3cafb],
    ["sceCtrl_driver", 0x6c86af22, 0xdefad580, 0x7a6436de],
    ["sceDisplay_driver", 0x03f16fd4, 0x3dabe438, 0xaac50d73],
    ["sceDisplay_driver", 0xe38ca615, 0x3e4b1b28, 0x0f82d90a],
    ["sceDisplay_driver", 0xe97e9718, 0x8930b3a9, 0xf4b7b531],
    ["sceGe_driver", 0xd8633888, 0x2444ec4d, 0xd4d665c9, 0x1f226ba9, 0x1dda69ce],
    ["sceGe_driver", 0x4b9554eb, 0xfeec36f7, 0x23e9f5fa],
    ["sceGe_driver", 0x5d28a52b, 0x670f15ed, 0xf489e74b],
    ["sceGe_driver", 0xafe6c9ef, 0xd8a53104, 0x7e2381d2],
    ["sceHprm_driver", 0xb2beadb8, 0xade4b1f4, 0x62cdfb12],
    ["sceMeCore_driver", 0x5dff5c50, 0x99e4dbfa, 0x3a2e60bb, 0x051c1601, 0x8988ad49, 0xd857cf93, 0xc287ad90, 0x47db48c2],
    ["sceImpose_driver", 0xb497314d, 0x3fe74f52, 0x8f1ac24d],
    ["sceImpose_driver", 0x0f067e16, 0x44f17a7a, 0x55864bd7, 0x0bbca0bf, 0xcd1291fd],
    ["sceImpose_driver", 0x5557f4e2, 0xebc850ac, 0x4d849b71, 0xa516434b, 0x869eb4a8],
    ["sceImpose_driver", 0xdc3becff, 0x4c4df719, 0xc94ac8e2, 0x4b02f047, 0x6f502c0a],
    ["sceImpose_driver", 0x133db99a, 0x3bd9e51b, 0x5314204f],
    ["sceImpose_driver", 0x28b97035, 0x027f21c6, 0x25011aab],
    ["scePower_driver", 0x469989ad, 0, 0xebd177d6, 0, 0xebd177d6],
    ["sceRtc_driver", 0x4e267e02, 0xff530d9f, 0x2f20daf0],
    ["sceRtc_driver", 0xe7b3abf4, 0x99037763, 0x43f38ed8],
    ["sceSysreg_driver", 0x41b0337b, 0x9e80b4e2, 0x47966d28, 0x48869494, 0xc4b60ab3],
    ["sceSysreg_driver", 0x4634c9dc, 0xd1999f94, 0x5d3dd0b3, 0x410c74f7, 0xe08034e0],
    ["sceSysreg_driver", 0x4b4cce80, 0x9984a972, 0x94914740, 0xe46a0890, 0x21797dcf],
    ["sceSysreg_driver", 0x8b1dd83a, 0x789597ab, 0xe7849809, 0xc7fc7669, 0x643169e5],
    ["sceSysreg_driver", 0xb1751b06, 0x8e9e76ae, 0xb733a263, 0x823ffd7a, 0x67583ef1],
    ["sceSysreg_driver", 0xc36775ad, 0x3a98cabb, 0x9ebb3c43, 0x923509a1, 0x15574362],
    ["sceSysreg_driver", 0x0ae8e549, 0x86ffe348, 0x119647a7, 0x663d5471, 0xd80e8aaf],
    ["sceSysreg_driver", 0x38527743, 0xd74d9041, 0x2b3be2c8, 0x08e0ee7e, 0xb60fba15],
    ["sceSysreg_driver", 0x48f1c4ad, 0xe2606fcb, 0x2d858336, 0x5f190a4e, 0x8e6586ad],
    ["sceSysreg_driver", 0x457feba9, 0xb70793d7, 0x97ea6913, 0x20c9e2c4, 0xa36c4e9e],
    ["sceSysreg_driver", 0x0143e8a8, 0x45596e3f, 0x4643f826, 0x461b8077, 0xd83733c9],
    ["sceSysreg_driver", 0xdb97c70e, 0x0cfd5a8a, 0x314a489c, 0x0e6301d0, 0xe65b0490],
    ["SysMemForKernel", 0xb4f00cb5, 0xf0e0ab7a, 0xb9796f69, 0x2cff6f90, 0x12720eda],
    ["SysMemForKernel", 0x07c586a1, 0x458a70b5, 0x864ebfd7],
    ["SysMemForKernel", 0xc90b0992, 0x3de3c6df, 0xf5780daa, 0xd7e24299, 0x523e300a],
    ["SysMemForKernel", 0x8ae776af, 0x2cfe3b22],
    ["SysMemForKernel", 0x310802a9, 0x25a760f0, 0x02aea33f],
    ["SysMemForKernel", 0xf12a62f7, 0x52b54b93, 0xfeb5c72b, 0x950bcb31, 0x5136926d, 0, 0, 0, 0x9d9a5ba1],
    ["SysMemForKernel", 0xfdc97d28, 0xf2feafd5, 0xa4ac3934],
    ["SysMemForKernel", 0xef29061c, 0, 0, 0, 0, 0, 0, 0xcd617a94],
  ]

  function GetHLENidAlias(moduleName, nid) {
    var i
    var j
    var row
    for (i = 0; i < hleKernelNids.length; i++) {
      row = hleKernelNids[i]
      for (j = 2; row[0] === moduleName && j < row.length; j++) {
        if (row[j] === nid) {
          return row[1]
        }
      }
    }
    return 0
  }

  function RegisterAllModules() {
    if (typeof Register_Kernel_Library === "function") {
      Register_Kernel_Library()
    }
    if (typeof Register_ThreadManForUser === "function") {
      Register_ThreadManForUser()
    }
    if (typeof Register_ThreadManForKernel === "function") {
      Register_ThreadManForKernel()
    }
    if (typeof Register_LoadExecForUser === "function") {
      Register_LoadExecForUser()
    }
    if (typeof Register_UtilsForKernel === "function") {
      Register_UtilsForKernel()
    }
    if (typeof Register_SysMemUserForUser === "function") {
      Register_SysMemUserForUser()
    }
    if (typeof Register_InterruptManager === "function") {
      Register_InterruptManager()
    }
    if (typeof Register_IoFileMgrForUser === "function") {
      Register_IoFileMgrForUser()
    }
    if (typeof Register_ModuleMgrForUser === "function") {
      Register_ModuleMgrForUser()
    }
    if (typeof Register_ModuleMgrForKernel === "function") {
      Register_ModuleMgrForKernel()
    }
    if (typeof Register_StdioForUser === "function") {
      Register_StdioForUser()
    }
    if (typeof Register_sceHprm === "function") {
      Register_sceHprm()
    }
    if (typeof Register_sceCcc === "function") {
      Register_sceCcc()
    }
    if (typeof Register_sceCtrl === "function") {
      Register_sceCtrl()
    }
    if (typeof Register_sceDisplay === "function") {
      Register_sceDisplay()
    }
    if (typeof Register_sceAudio === "function") {
      Register_sceAudio()
    }
    if (typeof Register_sceSasCore === "function") {
      Register_sceSasCore()
    }
    if (typeof Register_sceFont === "function") {
      Register_sceFont()
    }
    if (typeof Register_sceNet === "function") {
      Register_sceNet()
    }
    if (typeof Register_sceNetResolver === "function") {
      Register_sceNetResolver()
    }
    if (typeof Register_sceNetInet === "function") {
      Register_sceNetInet()
    }
    if (typeof Register_sceNetApctl === "function") {
      Register_sceNetApctl()
    }
    if (typeof Register_sceNetAdhoc === "function") {
      Register_sceNetAdhoc()
    }
    if (typeof Register_sceNetAdhocMatching === "function") {
      Register_sceNetAdhocMatching()
    }
    if (typeof Register_sceNetAdhocDiscover === "function") {
      Register_sceNetAdhocDiscover()
    }
    if (typeof Register_sceNetAdhocctl === "function") {
      Register_sceNetAdhocctl()
    }
    if (typeof Register_sceRtc === "function") {
      Register_sceRtc()
    }
    if (typeof Register_sceWlanDrv === "function") {
      Register_sceWlanDrv()
    }
    if (typeof Register_sceMpeg === "function") {
      Register_sceMpeg()
    }
    if (typeof Register_sceMp3 === "function") {
      Register_sceMp3()
    }
    if (typeof Register_sceHttp === "function") {
      Register_sceHttp()
    }
    if (typeof Register_scePower === "function") {
      Register_scePower()
    }
    if (typeof Register_sceImpose === "function") {
      Register_sceImpose()
    }
    if (typeof Register_sceSuspendForUser === "function") {
      Register_sceSuspendForUser()
    }
    if (typeof Register_sceGe_user === "function") {
      Register_sceGe_user()
    }
    if (typeof Register_sceUmdUser === "function") {
      Register_sceUmdUser()
    }
    if (typeof Register_sceDmac === "function") {
      Register_sceDmac()
    }
    if (typeof Register_sceUtility === "function") {
      Register_sceUtility()
    }
    if (typeof Register_sceAtrac3plus === "function") {
      Register_sceAtrac3plus()
    }
    if (typeof Register_scePsmf === "function") {
      Register_scePsmf()
    }
    if (typeof Register_scePsmfPlayer === "function") {
      Register_scePsmfPlayer()
    }
    if (typeof Register_sceOpenPSID === "function") {
      Register_sceOpenPSID()
    }
    if (typeof Register_sceParseUri === "function") {
      Register_sceParseUri()
    }
    if (typeof Register_sceSsl === "function") {
      Register_sceSsl()
    }
    if (typeof Register_sceParseHttp === "function") {
      Register_sceParseHttp()
    }
    if (typeof Register_sceVaudio === "function") {
      Register_sceVaudio()
    }
    if (typeof Register_sceUsb === "function") {
      Register_sceUsb()
    }
    if (typeof Register_sceChnnlsv === "function") {
      Register_sceChnnlsv()
    }
    if (typeof Register_sceNpDrm === "function") {
      Register_sceNpDrm()
    }
    if (typeof Register_sceP3da === "function") {
      Register_sceP3da()
    }
    if (typeof Register_sceGameUpdate === "function") {
      Register_sceGameUpdate()
    }
    if (typeof Register_sceDeflt === "function") {
      Register_sceDeflt()
    }
    if (typeof Register_sceMp4 === "function") {
      Register_sceMp4()
    }
    if (typeof Register_sceAac === "function") {
      Register_sceAac()
    }
    if (typeof Register_scePauth === "function") {
      Register_scePauth()
    }
    if (typeof Register_sceNp === "function") {
      Register_sceNp()
    }
    if (typeof Register_sceNpCommerce2 === "function") {
      Register_sceNpCommerce2()
    }
    if (typeof Register_sceNpService === "function") {
      Register_sceNpService()
    }
    if (typeof Register_sceNpAuth === "function") {
      Register_sceNpAuth()
    }
    if (typeof Register_sceMd5 === "function") {
      Register_sceMd5()
    }
    if (typeof Register_sceJpeg === "function") {
      Register_sceJpeg()
    }
    if (typeof Register_sceAudiocodec === "function") {
      Register_sceAudiocodec()
    }
    if (typeof Register_sceHeap === "function") {
      Register_sceHeap()
    }
    hle_registerModuleList()
    if (typeof Register_StdioForKernel === "function") {
      Register_StdioForKernel()
    }
    RegisterHLEModule("LoadCoreForKernel", LoadCoreForKernel_table())
    if (typeof Register_IoFileMgrForKernel === "function") {
      Register_IoFileMgrForKernel()
    }
    if (typeof Register_LoadExecForKernel === "function") {
      Register_LoadExecForKernel()
    }
    if (typeof Register_SysMemForKernel === "function") {
      Register_SysMemForKernel()
    }
    if (typeof Register_sceMt19937 === "function") {
      Register_sceMt19937()
    }
    if (typeof Register_SysclibForKernel === "function") {
      Register_SysclibForKernel()
    }
    if (typeof Register_sceCtrl_driver === "function") {
      Register_sceCtrl_driver()
    }
    if (typeof Register_sceDisplay_driver === "function") {
      Register_sceDisplay_driver()
    }
    if (typeof Register_sceMpegbase === "function") {
      Register_sceMpegbase()
    }
    if (typeof Register_sceUsbGps === "function") {
      Register_sceUsbGps()
    }
    if (typeof Register_sceLibFttt === "function") {
      Register_sceLibFttt()
    }
    if (typeof Register_sceSha256 === "function") {
      Register_sceSha256()
    }
    if (typeof Register_sceAdler === "function") {
      Register_sceAdler()
    }
    if (typeof Register_sceSfmt19937 === "function") {
      Register_sceSfmt19937()
    }
    if (typeof Register_sceAudioRouting === "function") {
      Register_sceAudioRouting()
    }
    if (typeof Register_sceUsbCam === "function") {
      Register_sceUsbCam()
    }
    if (typeof Register_sceG729 === "function") {
      Register_sceG729()
    }
    if (typeof Register_sceNetUpnp === "function") {
      Register_sceNetUpnp()
    }
    if (typeof Register_sceNetIfhandle === "function") {
      Register_sceNetIfhandle()
    }
    if (typeof Register_KUBridge === "function") {
      Register_KUBridge()
    }
    if (typeof Register_sceUsbAcc === "function") {
      Register_sceUsbAcc()
    }
    if (typeof Register_sceUsbMic === "function") {
      Register_sceUsbMic()
    }
    if (typeof Register_sceOpenPSID_driver === "function") {
      Register_sceOpenPSID_driver()
    }
    if (typeof Register_semaphore === "function") {
      Register_semaphore()
    }
    if (typeof Register_sceDdrdb === "function") {
      Register_sceDdrdb()
    }
    if (typeof Register_mp4msv === "function") {
      Register_mp4msv()
    }
    if (typeof Register_InterruptManagerForKernel === "function") {
      Register_InterruptManagerForKernel()
    }
    if (typeof Register_sceSircs === "function") {
      Register_sceSircs()
    }
    if (typeof Register_sceNet_lib === "function") {
      Register_sceNet_lib()
    }
    if (typeof Register_sceReg === "function") {
      Register_sceReg()
    }
    if (typeof Register_sceRtc_driver === "function") {
      Register_sceRtc_driver()
    }
    if (typeof Register_scePower_driver === "function") {
      Register_scePower_driver()
    }
    if (typeof Register_sceImpose_driver === "function") {
      Register_sceImpose_driver()
    }
    if (typeof Register_sceHprm_driver === "function") {
      Register_sceHprm_driver()
    }
    if (typeof Register_sceChkreg === "function") {
      Register_sceChkreg()
    }
    if (typeof Register_sceVshBridge === "function") {
      Register_sceVshBridge()
    }
    if (typeof Register_sceResmgr === "function") {
      Register_sceResmgr()
    }
    if (typeof Register_sceVideocodec === "function") {
      Register_sceVideocodec()
    }
    Register_SystemCtrlForKernel()
    if (typeof Register_sceGe_driver === "function") {
      Register_sceGe_driver()
    }
    if (typeof Register_sceMePower_driver === "function") {
      Register_sceMePower_driver()
    }
    Register_SystemCtrlForUser()
    if (typeof Register_ExceptionManagerForKernel === "function") {
      Register_ExceptionManagerForKernel()
    }
    if (typeof Register_sceSysreg_driver === "function") {
      Register_sceSysreg_driver()
    }
    if (typeof Register_sceSysEventForKernel === "function") {
      Register_sceSysEventForKernel()
    }
    if (typeof Register_sceAmctrl_driver === "function") {
      Register_sceAmctrl_driver()
    }
    if (typeof Register_InitForKernel === "function") {
      Register_InitForKernel()
    }
    if (typeof Register_sceVaudio_driver === "function") {
      Register_sceVaudio_driver()
    }
    if (typeof Register_sceNetApctl_lib === "function") {
      Register_sceNetApctl_lib()
    }
    if (typeof Register_sceMeCore_driver === "function") {
      Register_sceMeCore_driver()
    }
    if (typeof Register_sceIdStorage_driver === "function") {
      Register_sceIdStorage_driver()
    }
    if (typeof Register_sceNetAdhocctl_lib === "function") {
      Register_sceNetAdhocctl_lib()
    }
    if (typeof Register_sceNetIfhandle_lib === "function") {
      Register_sceNetIfhandle_lib()
    }
    if (typeof Register_sceSuspendForKernel === "function") {
      Register_sceSuspendForKernel()
    }
  }

  function hle_registerModuleList() {
    RegisterHLEModule("FakeSysCalls", FakeSysCalls_table())
    RegisterHLEModule("UtilsForUser", UtilsForUser_table())
    RegisterHLEModule("KDebugForKernel", KDebugForKernel_table())
    // Known, with no function here.
    RegisterHLEModule("sceSAScore", [])
    RegisterHLEModule("SceBase64_Library", [])
    RegisterHLEModule("sceCert_Loader", [])
    RegisterHLEModule("SceFont_Library", [])
    RegisterHLEModule("sceSIRCS_IrDA_Driver", [])
    RegisterHLEModule("Pspnet_Scan", [])
    RegisterHLEModule("Pspnet_Show_MacAddr", [])
  }

  function FakeSysCalls_table() {
    return [
      [NID_THREADRETURN, __KernelReturnFromThread, "__KernelReturnFromThread", "x", ""],
      [NID_CALLBACKRETURN, __KernelReturnFromMipsCall, "__KernelReturnFromMipsCall", "x", ""],
      [NID_INTERRUPTRETURN, __KernelReturnFromInterrupt, "__KernelReturnFromInterrupt", "x", ""],
      [NID_EXTENDRETURN, __KernelReturnFromExtendStack, "__KernelReturnFromExtendStack", "x", ""],
      [NID_MODULERETURN, __KernelReturnFromModuleFunc, "__KernelReturnFromModuleFunc", "x", ""],
      [NID_IDLE, __KernelIdle, "_sceKernelIdle", "x", ""],
      [NID_HLECALLRETURN, HLEReturnFromMipsCall, "HLEReturnFromMipsCall", "x", ""],
    ]
  }

  function UtilsForUser_table() {
    return [
      [0x91e4f6a7, sceKernelLibcClock, "sceKernelLibcClock", "x", ""],
      [0x27cc57f0, sceKernelLibcTime, "sceKernelLibcTime", "x", "x"],
      [0x71ec4271, sceKernelLibcGettimeofday, "sceKernelLibcGettimeofday", "x", "xx"],
      [0xbfa98062, sceKernelDcacheInvalidateRange, "sceKernelDcacheInvalidateRange", "i", "xi"],
      [0xc8186a58, sceKernelUtilsMd5Digest, "sceKernelUtilsMd5Digest", "i", "xix"],
      [0x9e5c5086, sceKernelUtilsMd5BlockInit, "sceKernelUtilsMd5BlockInit", "i", "x"],
      [0x61e1e525, sceKernelUtilsMd5BlockUpdate, "sceKernelUtilsMd5BlockUpdate", "i", "xxi"],
      [0xb8d24e78, sceKernelUtilsMd5BlockResult, "sceKernelUtilsMd5BlockResult", "i", "xx"],
      [0x840259f1, sceKernelUtilsSha1Digest, "sceKernelUtilsSha1Digest", "i", "xix"],
      [0xf8fcd5ba, sceKernelUtilsSha1BlockInit, "sceKernelUtilsSha1BlockInit", "i", "x"],
      [0x346f6da8, sceKernelUtilsSha1BlockUpdate, "sceKernelUtilsSha1BlockUpdate", "i", "xxi"],
      [0x585f1c09, sceKernelUtilsSha1BlockResult, "sceKernelUtilsSha1BlockResult", "i", "xx"],
      [0xe860e75e, sceKernelUtilsMt19937Init, "sceKernelUtilsMt19937Init", "x", "xx"],
      [0x06fb8a63, sceKernelUtilsMt19937UInt, "sceKernelUtilsMt19937UInt", "x", "x"],
      [0x37fb5c42, sceKernelGetGPI, "sceKernelGetGPI", "x", ""],
      [0x6ad345d7, sceKernelSetGPO, "sceKernelSetGPO", "v", "x"],
      [0x79d1c3fa, sceKernelDcacheWritebackAll, "sceKernelDcacheWritebackAll", "i", ""],
      [0xb435dec5, sceKernelDcacheWritebackInvalidateAll, "sceKernelDcacheWritebackInvalidateAll", "i", ""],
      [0x3ee30821, sceKernelDcacheWritebackRange, "sceKernelDcacheWritebackRange", "i", "xi"],
      [0x34b9fa9e, sceKernelDcacheWritebackInvalidateRange, "sceKernelDcacheWritebackInvalidateRange", "i", "xi"],
      [0xc2df770e, sceKernelIcacheInvalidateRange, "sceKernelIcacheInvalidateRange", "i", "xi"],
      [0x80001c4c, null, "sceKernelDcacheProbe"],
      [0x16641d70, null, "sceKernelDcacheReadTag"],
      [0x4fd31c9d, null, "sceKernelIcacheProbe"],
      [0xfb05fad0, null, "sceKernelIcacheReadTag"],
      [0x920f104a, sceKernelIcacheInvalidateAll, "sceKernelIcacheInvalidateAll", "x", ""],
    ]
  }

  function LoadCoreForKernel_table() {
    return [
      [0xace23476, null, "sceKernelCheckPspConfig"],
      [0x7be1421c, null, "sceKernelCheckExecFile"],
      [0xbf983ef2, null, "sceKernelProbeExecutableObject"],
      [0x7068e6ba, null, "sceKernelLoadExecutableObject"],
      [0xb4d6fecc, null, "sceKernelApplyElfRelSection"],
      [0x54ab2675, null, "sceKernelApplyPspRelSection"],
      [0x2952f5ac, null, "sceKernelDcacheWBinvAll"],
      [0xd8779ac6, sceKernelIcacheClearAll, "sceKernelIcacheClearAll", "x", "", HLE_KERNEL_SYSCALL],
      [0x99a695f0, null, "sceKernelRegisterLibrary"],
      [0x5873a31f, null, "sceKernelRegisterLibraryForUser"],
      [0x0b464512, null, "sceKernelReleaseLibrary"],
      [0x9baf90f6, null, "sceKernelCanReleaseLibrary"],
      [0x0e760dba, null, "sceKernelLinkLibraryEntries"],
      [0x0de1f600, null, "sceKernelLinkLibraryEntriesForUser"],
      [0xda1b09aa, null, "sceKernelUnLinkLibraryEntries"],
      [0xc99dd47a, sceKernelQueryLoadCoreCB, "sceKernelQueryLoadCoreCB", "x", "", HLE_KERNEL_SYSCALL],
      [0x616fcccd, null, "sceKernelSetBootCallbackLevel"],
      [0xf32a2940, null, "sceKernelModuleFromUID"],
      [0xcd0f3bac, null, "sceKernelCreateModule"],
      [0x6b2371c2, null, "sceKernelDeleteModule"],
      [0x7320d964, null, "sceKernelModuleAssign"],
      [0x44b292ab, null, "sceKernelAllocModule"],
      [0xbd61d4d5, null, "sceKernelFreeModule"],
      [0xae7c6e76, null, "sceKernelRegisterModule"],
      [0x74cf001a, null, "sceKernelReleaseModule"],
      [0xfb8ae27d, null, "sceKernelFindModuleByAddress"],
      [0xcce4a157, sceKernelFindModuleByUID, "sceKernelFindModuleByUID", "x", "x", HLE_KERNEL_SYSCALL],
      [0x82ce54ed, null, "sceKernelModuleCount"],
      [0xc0584f0c, null, "sceKernelGetModuleList"],
      [0xf6b1bf0f, sceKernelFindModuleByName, "sceKernelFindModuleByName", "x", "s", HLE_KERNEL_SYSCALL],
      [0xb95fa50d, null, "LoadCoreForKernel_B95FA50D"],
      [0x696594c8, sceKernelQueryLoadCoreCB, "sceKernelQueryLoadCoreCB660", "x", "", HLE_KERNEL_SYSCALL],
    ]
  }

  function KDebugForKernel_table() {
    return [
      [0xe7a3874d, null, "sceKernelRegisterAssertHandler"],
      [0x2ff4e9f9, null, "sceKernelAssert"],
      [0x9b868276, null, "sceKernelGetDebugPutchar"],
      [0xe146606d, null, "sceKernelRegisterDebugPutchar"],
      [0x7ceb2c09, sceKernelRegisterKprintfHandler, "sceKernelRegisterKprintfHandler", "x", "", HLE_KERNEL_SYSCALL],
      [0x84f370bc, Kprintf, "Kprintf", "x", "x", HLE_KERNEL_SYSCALL],
      [0x5ce9838b, null, "sceKernelDebugWrite"],
      [0x66253c4e, null, "sceKernelRegisterDebugWrite"],
      [0xdbb5597f, null, "sceKernelDebugRead"],
      [0xe6554fda, null, "sceKernelRegisterDebugRead"],
      [0xb9c643c9, null, "sceKernelDebugEcho"],
      [0x7d1c74f0, null, "sceKernelDebugEchoSet"],
      [0x24c32559, null, "sceKernelDipsw"],
      [0xd636b827, null, "sceKernelRemoveByDebugSection"],
      [0x5282dd5e, null, "sceKernelDipswSet"],
      [0x9f8703e4, null, "sceKernelDipswCpTime"],
      [0x333dcec7, null, "sceKernelSm1RegisterOperations"],
      [0xe892d9a1, sceKernelSm1ReferOperations, "sceKernelSm1ReferOperations", "x", ""],
      [0xa126f497, null, "KDebugForKernel_A126F497"],
      [0xb7251823, null, "sceKernelAcceptMbogoSig"],
      [0x47570ac5, KDebugRetailZero, "KDebugForKernel_47570AC5", "x", "", HLE_KERNEL_SYSCALL],
      [0xacf427dc, KDebugRetailZero, "KDebugForKernel_ACF427DC", "x", "", HLE_KERNEL_SYSCALL],
      [0x86010fcb, sceKernelDipsw, "sceKernelDipsw", "x", "x", HLE_KERNEL_SYSCALL],
    ]
  }
