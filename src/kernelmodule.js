  // Core/HLE/sceKernelModule.cpp, and the list of modules with HLE of
  // Core/HLE/HLE.cpp: loading programs and modules, linking their imports and
  // exports, and starting and stopping them.
  //
  // JS: left out are the PSX emulator, the VSH, the plugins, the replay of GE
  // dumps, and the symbols and the analysis of the code, which only the debugger
  // and the replacements use. Addresses are unsigned Numbers.

  // Function exports.
  var NID_MODULE_START = 0xd632acdb
  var NID_MODULE_STOP = 0xcee8593c
  var NID_MODULE_REBOOT_BEFORE = 0x2f064fa6
  var NID_MODULE_REBOOT_PHASE = 0xadf12745
  var NID_MODULE_BOOTSTART = 0xd3744be0
  // Variable exports.
  var NID_MODULE_INFO = 0xf01d73a7
  var NID_MODULE_START_THREAD_PARAMETER = 0x0f7c276c
  var NID_MODULE_STOP_THREAD_PARAMETER = 0xcf0cc697
  var NID_MODULE_REBOOT_BEFORE_THREAD_PARAMETER = 0xf4f4299d
  var NID_MODULE_SDK_VERSION = 0x11b97506

  var MODULE_STATUS_STARTING = 4
  var MODULE_STATUS_STARTED = 5
  var MODULE_STATUS_STOPPING = 6
  var MODULE_STATUS_STOPPED = 7
  var MODULE_STATUS_UNLOADING = 8

  // struct sizes
  var PSPMODULEINFO_SIZE = 52
  var PSPLIBSTUBENTRY_SIZE = 28
  var PSPLIBENTENTRY_SIZE = 20
  var PSPHEADER_SIZE = 0x150
  var NATIVEMODULE_SIZE = 0xc4
  var SCEKERNELLMOPTION_SIZE = 20
  var SCEKERNELSMOPTION_SIZE = 20

  // The modules that games load from the disc, by their name (not that of the
  // library), and the library for which there is HLE in their place.
  //
  // JS: PPSSPP runs the module of the game for some of them, when there is one.
  // So do we for those with "true", plain code without dependencies; with no
  // module loaded, their functions go to the HLE if there is one. mpeg.prx,
  // which PPSSPP also runs by default, stays with the HLE: the decoder of the
  // videos is that of the browser. The two of PSMF call our sceMpeg.
  var g_moduleMeta = [
    ["sceATRAC3plus_Library", "sceAtrac3plus", false],
    ["sceFont_Library", "sceLibFont", false],
    ["SceFont_Library", "sceLibFttt", false],
    ["SceHttp_Library", "sceHttp", false],
    ["sceMpeg_library", "sceMpeg", false],
    ["sceMp3_Library", "sceMp3", false],
    ["sceAac_Library", "sceAac", false],
    ["sceNetAdhocctl_Library", null, false],
    ["sceNetAdhocDownload_Library", null, false],
    ["sceNetAdhocDiscover_Library", "sceNetAdhocDiscover", false],
    ["sceNetAdhocMatching_Library", null, false],
    ["sceNetApDialogDummy_Library", null, false],
    ["sceNetAdhoc_Library", null, false],
    ["sceNetApctl_Library", null, false],
    ["sceNetInet_Library", null, false],
    ["sceNetResolver_Library", null, false],
    ["sceNet_Library", null, false],
    ["sceNetAdhocAuth_Service", null, false],
    ["sceNetIfhandle_Service", null, false],
    ["sceSsl_Module", null, false],
    ["sceMemab", null, false], // the cryptography of the ad hoc network
    ["sceAvcodec_driver", null, false],
    ["sceAudiocodec_Driver", null, false],
    ["sceAudiocodec", null, false],
    ["sceVideocodec_Driver", null, false],
    ["sceVideocodec", null, false],
    ["sceMpegbase_Driver", null, false],
    ["sceMpegbase", null, false],
    ["scePsmf_library", "scePsmf", true],
    ["scePsmfP_library", "scePsmfPlayer", true],
    ["scePsmfPlayer", "scePsmfPlayer", true],
    ["sceSAScore", "sceSasCore", false],
    ["sceCcc_Library", "sceCcc", true],
    ["sceMp4_library", "sceMp4", false],
    ["mp4msv_module", "mp4msv", false],
    ["SceParseHTTPheader_Library", "sceParseHttp", false],
    ["SceParseURI_Library", "sceParseUri", false],
    ["sceDEFLATE_Library", "sceDeflt", true],
    ["sceADLER32_Library", "sceAdler", true],
    ["sceMD5_Library", "sceMd5", true],
    ["sceSHA256_Library", "sceSha256", true],
    ["sceMT19937_Library", "sceMt19937", true],
    ["sceSfmt19937_Library", "sceSfmt19937", true],
    ["sceHeap_Library", "sceHeap", true],
    ["sceJpeg", "sceJpeg", false],
    ["sceJpeg_library", "sceJpeg", false],
  ]

  function module_runsReal(row) {
    return row[2] && !(g_CompatFlags.ForceHLEPsmf && /^scePsmf/.test(row[1]))
  }

  // Whether the module with that name is not run, because there is HLE for it.
  function ShouldHLEModule(modname) {
    var i
    var name = modname.toLowerCase()
    for (i = 0; i < g_moduleMeta.length; i++) {
      if (g_moduleMeta[i][0].toLowerCase() === name) {
        return !module_runsReal(g_moduleMeta[i])
      }
    }
    return false
  }

  // The same, by the name of the library in the imports.
  function ShouldHLEModuleByImportName(library) {
    var i
    for (i = 0; i < g_moduleMeta.length; i++) {
      if (g_moduleMeta[i][1] === library) {
        return !module_runsReal(g_moduleMeta[i])
      }
    }
    return GetHLEModuleIndex(library) >= 0
  }

  // This is a workaround for misbehaving homebrew (like TBL's Suicide Barbie
  // (Final)) and games: Driver 76 looks with sceKernelGetModuleIdList and
  // sceKernelQueryModuleInfo whether the ad hoc modules are loaded.
  var lieAboutSuccessModules = [
    ["flash0:/kd/audiocodec.prx", "sceAudiocodec_Driver"],
    ["flash0:/kd/audiocodec_260.prx", "sceAudiocodec_Driver"],
    ["flash0:/kd/libatrac3plus.prx", "sceATRAC3plus_Library"],
    ["disc0:/PSP_GAME/SYSDIR/UPDATE/EBOOT.BIN", ""],
    ["flash0:/kd/ifhandle.prx", "sceNet_Service"],
    ["flash0:/kd/pspnet.prx", "sceNet_Library"],
    ["flash0:/kd/pspnet_inet.prx", "sceNetInet_Library"],
    ["flash0:/kd/pspnet_apctl.prx", "sceNetApctl_Library"],
    ["flash0:/kd/pspnet_resolver.prx", "sceNetResolver_Library"],
    ["flash0:/kd/pspnet_adhoc.prx", "sceNetAdhoc_Library"],
    ["flash0:/kd/pspnet_adhocctl.prx", "sceNetAdhocctl_Library"],
    ["flash0:/kd/pspnet_adhoc_matching.prx", "sceNetAdhocMatching_Library"],
    ["flash0:/kd/pspnet_adhoc_download.prx", "sceNetAdhocDownload_Library"],
    ["flash0:/kd/pspnet_adhoc_discover.prx", "sceNetAdhocDiscover_Library"],
  ]

  function liedAboutThisModule(module) {
    var i
    for (i = 0; i < lieAboutSuccessModules.length; i++) {
      if (lieAboutSuccessModules[i][1] === module.nm.name) {
        return true
      }
    }
    return false
  }

  // Registered by the loaders of translation patches (SystemCtrlForKernel), see
  // sctrlHENSetStartModuleHandler.
  var g_startModuleHandler = 0
  // LoadCore's control block, for sceKernelQueryLoadCoreCB. Made on first use.
  var g_loadCoreCB = 0
  // Import stubs that sctrlHookImportByNID wrote, with their first word.
  var g_hookedImportStubs = {}
  // Redirections of the imports from user mode of a function
  // (sctrlHENPatchSyscall), and of all of them (sctrlHENHijackFunction):
  // { library, nid, stubAddr }, where stubAddr is the new target.
  var g_syscallRedirects = []
  var g_hijackRedirects = []
  // Stubs that sctrlHENFindFunction made for functions with HLE.
  var g_hleFunctionStubs = []
  // The thread of the main module, until a handler is registered, and where it
  // starts, before a trampoline for a handler went in front.
  var g_mainModuleThread = 0
  var g_mainModuleThreadModule = 0
  var g_mainModuleEntry = 0

  // The uids of the modules, in order.
  var loadedModules = []

  // By waiting thread: { name, flags, option }. The module of
  // sceKernelLoadModule is only put in memory when its wait ends.
  var g_pendingModuleLoads = {}
  var eventModuleLoadDone = -1
  // The wait ID of a thread in sceKernelLoadModule, so that the event of
  // hleDelayResult can not end that wait.
  var LOAD_MODULE_WAIT_ID = 0x4c4d

  function NativeModule() {
    this.next = 0
    this.attribute = 0
    this.version = [0, 0]
    this.name = ""
    this.status = 0
    this.unk1 = 0
    this.modid = 0
    this.usermod_thid = 0
    this.memid = 0
    this.mpidtext = 0
    this.mpiddata = 0
    this.ent_top = 0
    this.ent_size = 0
    this.stub_top = 0
    this.stub_size = 0
    this.module_start_func = 0
    this.module_stop_func = 0
    this.module_bootstart_func = 0
    this.module_reboot_before_func = 0
    this.module_reboot_phase_func = 0
    this.entry_addr = 0
    this.gp_value = 0
    this.text_addr = 0
    this.text_size = 0
    this.data_size = 0
    this.bss_size = 0
    this.nsegment = 0
    this.segmentaddr = [0, 0, 0, 0]
    this.segmentsize = [0, 0, 0, 0]
    this.module_start_thread_priority = 0
    this.module_start_thread_stacksize = 0
    this.module_start_thread_attr = 0
    this.module_stop_thread_priority = 0
    this.module_stop_thread_stacksize = 0
    this.module_stop_thread_attr = 0
    this.module_reboot_before_thread_priority = 0
    this.module_reboot_before_thread_stacksize = 0
    this.module_reboot_before_thread_attr = 0
  }

  NativeModule.prototype.Write = function (a) {
    var words
    var i
    Memory_Write_U32(this.next, a)
    Memory_Write_U16(this.attribute, a + 4)
    Memory_Write_U8(this.version[0], a + 6)
    Memory_Write_U8(this.version[1], a + 7)
    Memory_WriteString(a + 8, this.name, 28)
    words = [
      this.status,
      this.unk1,
      this.modid,
      this.usermod_thid,
      this.memid,
      this.mpidtext,
      this.mpiddata,
      this.ent_top,
      this.ent_size,
      this.stub_top,
      this.stub_size,
      this.module_start_func,
      this.module_stop_func,
      this.module_bootstart_func,
      this.module_reboot_before_func,
      this.module_reboot_phase_func,
      this.entry_addr,
      this.gp_value,
      this.text_addr,
      this.text_size,
      this.data_size,
      this.bss_size,
      this.nsegment,
      this.segmentaddr[0],
      this.segmentaddr[1],
      this.segmentaddr[2],
      this.segmentaddr[3],
      this.segmentsize[0],
      this.segmentsize[1],
      this.segmentsize[2],
      this.segmentsize[3],
      this.module_start_thread_priority,
      this.module_start_thread_stacksize,
      this.module_start_thread_attr,
      this.module_stop_thread_priority,
      this.module_stop_thread_stacksize,
      this.module_stop_thread_attr,
      this.module_reboot_before_thread_priority,
      this.module_reboot_before_thread_stacksize,
      this.module_reboot_before_thread_attr,
    ]
    for (i = 0; i < words.length; i++) {
      Memory_Write_U32(words[i], a + 0x24 + i * 4)
    }
  }

  // Imports are { library, nid, stubAddr }, and type for the variables. Exports
  // are { library, nid, symAddr }.
  function PSPModule() {
    this.type = PPSSPP_KERNEL_TMID_Module
    this.name = ""
    this.uid = 0
    this.nm = new NativeModule()
    this.waitingThreads = [] // { threadID, statusPtr }
    this.exportedFuncs = []
    this.importedFuncs = []
    this.exportedVars = []
    this.importedVars = []
    this.libraries = {} // those that it imports or exports
    this.libstub = 0
    this.libstubend = 0
    this.memoryBlockAddr = 0
    this.memoryBlockSize = 0
    this.modulePtr = 0
    this.isFake = false
  }

  // Creates it, gives it a uid and adds it to the loaded ones.
  function module_create() {
    var module = new PSPModule()
    var i
    kernelObjects.Create(module)
    for (i = loadedModules.length; i > 0; i--) {
      if (loadedModules[i - 1] < module.uid) {
        break
      }
    }
    loadedModules.splice(i, 0, module.uid)
    return module
  }

  function module_setName(module, name) {
    module.nm.name = name
    module.name = name
  }

  function module_get(uid) {
    return kernelObjects.Get(uid, PPSSPP_KERNEL_TMID_Module)
  }

  // The loaded modules, a copy of the list.
  function module_list() {
    var list = []
    var i
    var module
    for (i = 0; i < loadedModules.length; i++) {
      module = module_get(loadedModules[i])
      if (module) {
        list.push(module)
      }
    }
    return list
  }

  // ~PSPModule
  function module_destroy(module) {
    var addr = module.memoryBlockAddr
    kernelObjects.Destroy(module.uid, PPSSPP_KERNEL_TMID_Module)
    if (addr) {
      if (BlockAllocatorFromAddr(addr) === volatileMemory) {
        volatileMemory.Free(addr)
      } else if (
        addr < PSP_GetUserMemoryBase() ||
        addr > PSP_GetUserMemoryEnd()
      ) {
        kernelMemory.Free(addr)
      } else {
        userMemory.Free(addr)
      }
    }
    if (module.modulePtr) {
      kernelMemory.Free(module.modulePtr)
    }
  }

  // The copy of the struct that the game can see.
  function module_allocNative(module) {
    var addr = kernelMemory.Alloc(
      NATIVEMODULE_SIZE,
      true,
      "SceModule-" + module.nm.modid
    )
    if (addr >>> 0 !== 0xffffffff) {
      module.modulePtr = addr >>> 0
      module.nm.Write(module.modulePtr)
    }
  }

  PSPModule.prototype.GetName = function () {
    return this.nm.name
  }

  PSPModule.prototype.GetBSSAddr = function () {
    return this.nm.text_addr + this.nm.text_size + this.nm.data_size
  }

  PSPModule.prototype.ImportFunc = function (func, reimporting) {
    if (!Memory_IsValidAddress(func.stubAddr)) {
      WARN_LOG("Loader", "Bad stub of %s %08x", func.library, func.nid)
      return
    }
    this.importedFuncs.push(func)
    this.libraries["$" + func.library] = true
    ImportFuncSymbol(func, reimporting, this.nm.name)
  }

  PSPModule.prototype.ImportVar = function (state, v) {
    this.importedVars.push(v)
    this.libraries["$" + v.library] = true
    ImportVarSymbol(state, v)
  }

  PSPModule.prototype.ExportFunc = function (func) {
    if (this.isFake) {
      return
    }
    this.exportedFuncs.push(func)
    this.libraries["$" + func.library] = true
    ExportFuncSymbol(func)
  }

  PSPModule.prototype.ExportVar = function (v) {
    if (this.isFake) {
      return
    }
    this.exportedVars.push(v)
    this.libraries["$" + v.library] = true
    ExportVarSymbol(v)
  }

  PSPModule.prototype.Cleanup = function () {
    var i = loadedModules.indexOf(this.uid)
    var nm = this.nm
    var clearSize
    if (i >= 0) {
      loadedModules.splice(i, 1)
    }
    for (i = 0; i < this.exportedVars.length; i++) {
      UnexportVarSymbol(this.exportedVars[i])
    }
    for (i = 0; i < this.exportedFuncs.length; i++) {
      UnexportFuncSymbol(this.exportedFuncs[i])
    }
    if (
      this.memoryBlockAddr !== 0 &&
      nm.text_addr !== 0 &&
      this.memoryBlockSize >= nm.data_size + nm.bss_size + nm.text_size
    ) {
      clearSize = Memory_ValidSize(nm.text_addr, nm.text_size + 3)
      for (i = 0; i < clearSize; i += 4) {
        Memory_Write_U32(0x0000004d, nm.text_addr + i) // break 1
      }
      Memory_Memset(
        nm.text_addr + nm.text_size,
        0xff,
        Memory_ValidSize(
          nm.text_addr + nm.text_size,
          nm.data_size + nm.bss_size
        )
      )
      mips_InvalidateICacheRange(this.memoryBlockAddr, this.memoryBlockSize)
    }
  }

  function KernelFindModuleExport(libraryName, nid) {
    var list = module_list()
    var i
    var j
    var f
    for (i = 0; i < list.length; i++) {
      for (j = 0; j < list[i].exportedFuncs.length; j++) {
        f = list[i].exportedFuncs[j]
        if (f.nid === nid >>> 0 && f.library === libraryName) {
          return f.symAddr
        }
      }
    }
    return 0
  }

  function __KernelModuleInit() {
    eventModuleLoadDone = CoreTiming_RegisterEvent(
      "LoadModuleDone",
      __KernelLoadModuleDone
    )
  }

  function __KernelModuleShutdown() {
    loadedModules = []
    g_pendingModuleLoads = {}
    g_loadCoreCB = 0
    g_startModuleHandler = 0
    g_hookedImportStubs = {}
    g_syscallRedirects = []
    g_hleFunctionStubs = []
    g_hijackRedirects = []
    g_mainModuleThread = 0
    g_mainModuleThreadModule = 0
    g_mainModuleEntry = 0
  }

  // The state of the relocations of one variable. There may be several LO16 or
  // HI16 per pair, whatever the ABI says: the HI16 (which are + 1 or not
  // according to the LO16) wait in lastHI16Relocs as { addr, data }.
  function WriteVarSymbolState() {
    this.lastHI16ExportAddress = 0
    this.lastHI16Relocs = []
    this.lastHI16Processed = true
  }

  function WriteVarSymbol(state, exportAddress, relocAddress, type, reverse) {
    var relocData = Memory_Read_U32(relocAddress)
    var delta = reverse ? -exportAddress : exportAddress
    var offsetLo
    var full
    var high
    var hi
    var i
    if (type === R_MIPS_NONE) {
      WARN_LOG("Loader", "Var relocation type NONE at %08x", relocAddress)
    } else if (type === R_MIPS_32) {
      relocData = (relocData + delta) | 0
    } else if (type === R_MIPS_HI16) {
      if (state.lastHI16ExportAddress !== exportAddress) {
        if (!state.lastHI16Processed && state.lastHI16Relocs.length) {
          WARN_LOG("Loader", "Unpaired HI16 variable at %08x", relocAddress)
        }
        state.lastHI16ExportAddress = exportAddress
        state.lastHI16Relocs = []
      }
      // After this will be an R_MIPS_LO16, often at another address. If that
      // addition overflows, it counts in the HI16.
      state.lastHI16Relocs.push({ addr: relocAddress, data: relocData })
      state.lastHI16Processed = false
    } else if (type === R_MIPS_LO16) {
      offsetLo = (relocData << 16) >> 16
      // Only used in the error case (no hi, or a wrong one).
      full = (offsetLo + delta) | 0
      if (!state.lastHI16Relocs.length) {
        ERROR_LOG("Loader", "LO16 without any HI16 at %08x", relocAddress)
      } else if (state.lastHI16ExportAddress !== exportAddress) {
        ERROR_LOG("Loader", "HI16 and LO16 do not match at %08x", relocAddress)
      } else {
        for (i = 0; i < state.lastHI16Relocs.length; i++) {
          hi = state.lastHI16Relocs[i]
          full = ((hi.data << 16) + offsetLo + delta) | 0
          // The low instruction is a signed add: 0x8000 subtracts.
          high = (full >>> 16) + (full & 0x8000 ? 1 : 0)
          Memory_Write_U32((hi.data & ~0xffff) | (high & 0xffff), hi.addr)
          mips_InvalidateICacheRange(hi.addr, 4)
        }
        state.lastHI16Processed = true
      }
      relocData = (relocData & ~0xffff) | (full & 0xffff)
    } else {
      WARN_LOG("Loader", "Bad var relocation %d at %08x", type, relocAddress)
    }
    Memory_Write_U32(relocData, relocAddress)
    mips_InvalidateICacheRange(relocAddress, 4)
  }

  function ImportVarSymbol(state, v) {
    var list
    var i
    var j
    var e
    if (v.nid === 0) {
      ERROR_LOG("Loader", "Var import with nid = 0, type = %d", v.type)
      return
    }
    if (!Memory_IsValidAddress(v.stubAddr)) {
      ERROR_LOG("Loader", "Bad address for var %08x: %08x", v.nid, v.stubAddr)
      return
    }
    // The exports that are already there.
    list = module_list()
    for (i = 0; i < list.length; i++) {
      if (!list[i].libraries["$" + v.library]) {
        continue
      }
      for (j = 0; j < list[i].exportedVars.length; j++) {
        e = list[i].exportedVars[j]
        if (e.nid === v.nid && e.library === v.library) {
          WriteVarSymbol(state, e.symAddr, v.stubAddr, v.type, false)
          return
        }
      }
    }
    // It hasn't been exported yet, but hopefully it will later.
    DEBUG_LOG("Loader", "Variable (%s,%08x) unresolved", v.library, v.nid)
  }

  // Hooks up, or reverses, the imports of a variable in the loaded modules.
  function module_relinkVar(v, reverse) {
    var list = module_list()
    var state
    var imported
    var i
    var j
    for (i = 0; i < list.length; i++) {
      if (!list[i].libraries["$" + v.library]) {
        continue
      }
      state = new WriteVarSymbolState()
      for (j = 0; j < list[i].importedVars.length; j++) {
        imported = list[i].importedVars[j]
        if (imported.nid === v.nid && imported.library === v.library) {
          WriteVarSymbol(
            state,
            v.symAddr,
            imported.stubAddr,
            imported.type,
            reverse
          )
        }
      }
    }
  }

  function ExportVarSymbol(v) {
    module_relinkVar(v, false)
  }

  function UnexportVarSymbol(v) {
    module_relinkVar(v, true)
  }

  function FuncImportIsHLE(library, nid) {
    return ShouldHLEModuleByImportName(library) && !!GetHLEFunc(library, nid)
  }

  // User modules call others through the table of syscalls, which a custom
  // firmware can patch (sctrlHENPatchSyscall). Kernel modules link directly.
  function IsUserModeStub(stubAddr) {
    var addr = stubAddr & 0x3fffffff
    return addr >= PSP_GetUserMemoryBase() && addr < PSP_GetUserMemoryEnd()
  }

  function FindRedirect(redirects, library, nid) {
    var i
    for (i = 0; i < redirects.length; i++) {
      if (redirects[i].nid === nid && redirects[i].library === library) {
        return redirects[i]
      }
    }
    return null
  }

  function module_writeFuncStub(stubAddr, symAddr) {
    WriteFuncStub(stubAddr, symAddr)
    mips_InvalidateICacheRange(stubAddr, 8)
  }

  // The stub of a function that nobody exports.
  // JS: for the libraries that PPSSPP only takes from the disc, the HLE is
  // better than nothing when the module is not loaded.
  function module_writeMissingStub(func) {
    if (GetHLEFunc(func.library, func.nid)) {
      WriteHLESyscall(func.library, func.nid, func.stubAddr)
    } else {
      WriteFuncMissingStub(func.stubAddr)
    }
    mips_InvalidateICacheRange(func.stubAddr, 8)
  }

  function ImportFuncSymbol(func, reimporting, importingModule) {
    var hooked = g_hookedImportStubs[func.stubAddr]
    var redirect
    var shouldHLE
    var list
    var i
    var j
    var e
    // A custom firmware hooked this import: it stays, unless another module was
    // loaded over it since.
    if (hooked !== undefined) {
      if (Memory_Read_U32(func.stubAddr) === hooked) {
        return
      }
      delete g_hookedImportStubs[func.stubAddr]
    }
    redirect =
      (IsUserModeStub(func.stubAddr) &&
        FindRedirect(g_syscallRedirects, func.library, func.nid)) ||
      FindRedirect(g_hijackRedirects, func.library, func.nid)
    if (redirect) {
      module_writeFuncStub(func.stubAddr, redirect.stubAddr)
      return
    }

    // The HLE goes first.
    shouldHLE = ShouldHLEModuleByImportName(func.library)
    if (shouldHLE && GetHLEFunc(func.library, func.nid)) {
      WriteHLESyscall(func.library, func.nid, func.stubAddr)
      mips_InvalidateICacheRange(func.stubAddr, 8)
      return
    }

    // The exports that are already there.
    list = module_list()
    for (i = 0; i < list.length; i++) {
      if (!list[i].libraries["$" + func.library]) {
        continue
      }
      for (j = 0; j < list[i].exportedFuncs.length; j++) {
        e = list[i].exportedFuncs[j]
        if (e.nid === func.nid && e.library === func.library) {
          module_writeFuncStub(func.stubAddr, e.symAddr)
          return
        }
      }
    }

    // It hasn't been exported yet, but hopefully it will later.
    if (shouldHLE) {
      WARN_LOG(
        "Loader",
        "Unknown syscall from known HLE module '%s': 0x%08x (import for '%s')",
        func.library,
        func.nid,
        importingModule
      )
    } else {
      DEBUG_LOG(
        "Loader",
        "Function (%s,%08x) unresolved in '%s'",
        func.library,
        func.nid,
        importingModule
      )
    }
    if (shouldHLE || !reimporting) {
      module_writeMissingStub(func)
    }
  }

  // Calls visit(import) with each import of a function in the loaded modules.
  function module_forImports(func, visit) {
    var list = module_list()
    var i
    var j
    var imported
    for (i = 0; i < list.length; i++) {
      if (!list[i].libraries["$" + func.library]) {
        continue
      }
      for (j = 0; j < list[i].importedFuncs.length; j++) {
        imported = list[i].importedFuncs[j]
        if (imported.nid === func.nid && imported.library === func.library) {
          visit(imported)
        }
      }
    }
  }

  function ExportFuncSymbol(func) {
    if (FuncImportIsHLE(func.library, func.nid)) {
      // HLE covers this already.
      WARN_LOG(
        "Loader",
        "Ignoring func export %s/%08x, already implemented in HLE.",
        func.library,
        func.nid
      )
      return
    }
    module_forImports(func, function (imported) {
      module_writeFuncStub(imported.stubAddr, func.symAddr)
    })
  }

  function UnexportFuncSymbol(func) {
    if (FuncImportIsHLE(func.library, func.nid)) {
      return
    }
    module_forImports(func, module_writeMissingStub)
  }

  // The import that a stub is for: { library, nid, module }, or null.
  function KernelFindImportByStubAddr(stubAddr) {
    var list = module_list()
    var i
    var j
    var f
    for (i = 0; i < list.length; i++) {
      for (j = 0; j < list[i].importedFuncs.length; j++) {
        f = list[i].importedFuncs[j]
        if ((f.stubAddr & 0x3fffffff) === (stubAddr & 0x3fffffff)) {
          return { library: f.library, nid: f.nid, module: list[i].nm.name }
        }
      }
    }
    return null
  }

  // A library's name, or null if it is not a string that ends.
  function module_libraryName(addr) {
    var o
    var end
    if (!Memory_IsValidAddress(addr)) {
      return null
    }
    o = Memory_Offset(addr)
    end = o + Memory_ValidSize(addr, 0x01000000)
    while (o < end && HEAPU8[o]) {
      o++
    }
    return o < end
      ? Memory_GetString(addr).slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
      : null
  }

  // Links the imports of a module. Returns the address of the first stub, 0 if
  // it has none, or -1 on an error.
  function KernelImportModuleFuncs(module, reimporting) {
    var first = 0
    var pos = module.libstub
    var end = module.libstubend
    var entry
    var size
    var library
    var numVars
    var numFuncs
    var nidData
    var firstSymAddr
    var varData
    var varRefs
    var varRefsEnd
    var nid
    var ref
    var state
    var i
    if (pos === 0) {
      return -1
    }
    if (!Memory_IsValidRange(pos, end - pos)) {
      ERROR_LOG("Loader", "%s: Garbage libstub %08x", module.nm.name, pos)
      return -1
    }
    while (pos < end) {
      entry = pos
      if (!Memory_IsValidRange(entry, PSPLIBSTUBENTRY_SIZE)) {
        ERROR_LOG("Loader", "Stub entry %08x past the end of memory", entry)
        break
      }
      size = Memory_Read_U8(entry + 8)
      pos += size * 4
      library = module_libraryName(Memory_Read_U32(entry))
      if (library === null) {
        library = "(invalidname)"
      }
      // 7 words are unexpected, but only if the last one is not 0.
      if (size < 5 || size > 7) {
        WARN_LOG("Loader", "Unexpected module entry size %d", size)
      }
      // Prevent infinite spin on bad data.
      if (size === 0) {
        break
      }
      numVars = Memory_Read_U8(entry + 9)
      numFuncs = Memory_Read_U16(entry + 10)
      nidData = Memory_Read_U32(entry + 12) >>> 0
      firstSymAddr = Memory_Read_U32(entry + 16) >>> 0
      // May have garbage if size < 6.
      varData = Memory_Read_U32(entry + 20) >>> 0

      // If nidData is 0, only variables are being imported.
      if (numFuncs > 0 && nidData !== 0) {
        if (!Memory_IsValidRange(nidData, numFuncs * 4)) {
          ERROR_LOG("Loader", "Crazy nidData %08x, skipping", nidData)
          continue
        }
        if (
          (firstSymAddr & 3) !== 0 ||
          !Memory_IsValidRange(firstSymAddr, numFuncs * 8)
        ) {
          ERROR_LOG("Loader", "Crazy stubs %08x, skipping", firstSymAddr)
          continue
        }
        for (i = 0; i < numFuncs; i++) {
          module.ImportFunc(
            {
              library: library,
              nid: Memory_Read_U32(nidData + i * 4) >>> 0,
              stubAddr: firstSymAddr + i * 8,
            },
            reimporting
          )
        }
        if (first === 0 || first > firstSymAddr) {
          first = firstSymAddr
        }
      } else if (numFuncs > 0) {
        WARN_LOG("Loader", "%d imports but no valid address", numFuncs)
      }

      // Not the variables when reimporting, which might double the offset.
      if (numVars > 0 && varData !== 0 && !reimporting) {
        if (!Memory_IsValidRange(varData, numVars * 8)) {
          ERROR_LOG("Loader", "Crazy varData address %08x, skipping", varData)
          continue
        }
        for (i = 0; i < numVars; i++) {
          varRefs = Memory_Read_U32(varData + i * 8) >>> 0
          nid = Memory_Read_U32(varData + i * 8 + 4) >>> 0
          if (!Memory_IsValidAddress(varRefs)) {
            WARN_LOG("Loader", "Bad relocation list %08x of %s", nid, library)
            continue
          }
          state = new WriteVarSymbolState()
          // It ends with a 0.
          varRefsEnd = varRefs + (Memory_ValidSize(varRefs, 0x01000000) & ~3)
          for (; varRefs < varRefsEnd; varRefs += 4) {
            ref = Memory_Read_U32(varRefs)
            if (ref === 0) {
              break
            }
            module.ImportVar(state, {
              library: library,
              nid: nid,
              stubAddr: (ref & 0x03ffffff) << 2,
              type: ref >>> 26,
            })
          }
        }
      } else if (numVars > 0 && !reimporting) {
        WARN_LOG("Loader", "%d var imports but no valid address", numVars)
      }
    }
    return first
  }

  function module_read32(data, o) {
    return (
      (data[o] | (data[o + 1] << 8) | (data[o + 2] << 16) | (data[o + 3] << 24)) >>>
      0
    )
  }

  // A name in a field of 28 bytes, which may have no end.
  function module_name(data, o) {
    var end = o
    while (end < o + 28 && data[end]) {
      end++
    }
    return utf8Decode(data, o, end)
  }

  // Tells the HLE of a library that the game loaded its module: some behave
  // according to the version.
  function module_notifyHLE(module, name, version, devkitVersion, fileData) {
    var crc
    if (name === "sceMpeg_library") {
      crc = crc32(0, fileData, fileData.length)
      __MpegLoadModule(version, crc)
    } else if (
      name === "scePsmfP_library" ||
      name === "scePsmfPlayer" ||
      name === "libpsmfplayer" ||
      name === "psmf_jk" ||
      name === "jkPsmfP_library"
    ) {
      crc = crc32(0, fileData, fileData.length)
      __PsmfPlayerLoadModule(devkitVersion, crc)
    } else if (name === "sceATRAC3plus_Library") {
      crc = crc32(0, fileData, fileData.length)
      __AtracNotifyLoadModule(
        version,
        crc,
        module.GetBSSAddr(),
        module.nm.bss_size
      )
    }
  }

  // Undoes an unfinished load, with the reason in result.
  function module_loadFailed(module, result, error, text) {
    ERROR_LOG("sceModule", "%s", text)
    module.Cleanup()
    module_destroy(module)
    result.error = error
    result.errorString = text
    return null
  }

  // A module that is not run, from the header of its ~PSP file: its memory is
  // allocated, since the HLE may use it (sceAtrac puts its contexts there).
  function module_loadFake(module, data, fromTop, result, fileData) {
    var view = new DataView(data.buffer, data.byteOffset, data.length)
    var nm = module.nm
    var name = module_name(data, 0x0a)
    var totalSize = 0
    var align
    var memblock
    var addr
    var i
    module.isFake = true
    module_setName(module, name.slice(0, 27))
    nm.entry_addr = 0xffffffff
    nm.gp_value = 0xffffffff
    for (i = 0; i < 4; i++) {
      nm.segmentsize[i] = view.getUint32(0x54 + i * 4, true)
      if (nm.segmentsize[i]) {
        align = (view.getUint16(0x3c + i * 2, true) - 1) | 0
        totalSize = ((totalSize + align) & ~align) + nm.segmentsize[i]
      }
    }
    memblock = view.getUint16(4, true) & 0x1000 ? kernelMemory : userMemory
    addr = memblock.Alloc(totalSize, fromTop, "ELF/" + name) >>> 0
    if (addr === 0xffffffff) {
      return module_loadFailed(
        module,
        result,
        SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED,
        "No memory for the module " + name
      )
    }
    module.memoryBlockAddr = addr
    module.memoryBlockSize = memblock.allocSize
    nm.text_addr = addr
    nm.bss_size = view.getInt32(0x38, true)
    nm.nsegment = data[0x27]
    nm.version[0] = data[9]
    nm.version[1] = data[8]
    for (i = 0; i < 4; i++) {
      if (nm.segmentsize[i]) {
        nm.segmentaddr[i] = addr
        addr += nm.segmentsize[i]
      }
    }
    module_notifyHLE(
      module,
      name,
      (data[9] << 8) | data[8],
      view.getUint32(0x78, true),
      fileData
    )
    return module
  }

  // ptr is a Uint8Array with an ELF, or a ~PSP or ~SCE file. Returns the module,
  // or null: then result has error and errorString. It always gets magic.
  function __KernelLoadELFFromPtr(
    ptr,
    loadAddress,
    fromTop,
    result,
    filename,
    prxSeed
  ) {
    var fileData = ptr
    var module
    var nm
    var reader
    var devkitVersion = 0
    var headBssSize = 0
    var modInfoName
    var modinfo
    var section
    var headerSize
    var error
    var text
    var firstImportStubAddr
    var libent
    var libentend
    var i
    result.error = 0
    result.errorString = ""
    result.magic = 0
    if (ptr.length < 8) {
      result.error = SCE_KERNEL_ERROR_FILEERR
      result.errorString = "ELF file truncated - can't load"
      return null
    }

    module = module_create()
    nm = module.nm
    nm.modid = module.uid

    if (module_read32(ptr, 0) === SCE_MAGIC) {
      headerSize = module_read32(ptr, 4)
      if (headerSize < ptr.length && ptr.length - headerSize >= 4) {
        ptr = ptr.subarray(headerSize)
      } else {
        ERROR_LOG("sceModule", "~SCE module: bad data")
      }
    }
    result.magic = module_read32(ptr, 0)
    if (result.magic === PSP_MAGIC && ptr.length > PSPHEADER_SIZE) {
      devkitVersion = module_read32(ptr, 0x78)
      // JS: it is not decrypted, since nothing reads it then.
      if (ShouldHLEModule(module_name(ptr, 0x0a))) {
        INFO_LOG("sceModule", "HLE of module %s", module_name(ptr, 0x0a))
        return module_loadFake(module, ptr, fromTop, result, fileData)
      }
      headBssSize = module_read32(ptr, 0x38)
      ptr = pspDecryptPRX(ptr, null, 0, prxSeed)
      if (!ptr) {
        return module_loadFailed(
          module,
          result,
          SCE_KERNEL_ERROR_FILEERR,
          "ELF/PRX could not be decrypted"
        )
      }
      nm.bss_size = headBssSize
    }

    if (ptr.length < 4 || module_read32(ptr, 0) !== ELF_MAGIC) {
      return module_loadFailed(
        module,
        result,
        SCE_KERNEL_ERROR_UNSUPPORTED_PRX_TYPE,
        "File corrupt"
      )
    }

    reader = new ElfReader(ptr)
    error = reader.LoadInto(loadAddress, fromTop)
    if (error !== SCE_KERNEL_ERROR_OK) {
      text = reader.LoadError() || "ELF load failed (" + hex8(error) + ")"
      return module_loadFailed(module, result, error, text)
    }
    module.memoryBlockAddr = reader.GetVaddr()
    module.memoryBlockSize = reader.GetTotalSize()
    mips_InvalidateICacheRange(module.memoryBlockAddr, module.memoryBlockSize)

    section = reader.GetSectionByName(".rodata.sceModuleInfo")
    if (section !== -1) {
      modinfo = reader.GetSectionAddr(section)
    } else {
      modinfo =
        reader.GetSegmentVaddr(0) +
        ((reader.GetSegmentPaddr(0) & 0x7fffffff) >>> 0) -
        reader.GetSegmentOffset(0)
    }
    if (!Memory_IsValidRange(modinfo, PSPMODULEINFO_SIZE)) {
      return module_loadFailed(
        module,
        result,
        SCE_KERNEL_ERROR_BAD_FILE,
        "Bad module info address " + hex8(modinfo)
      )
    }
    modInfoName = module_name(HEAPU8, Memory_Offset(modinfo + 4))

    nm.nsegment = reader.GetNumSegments()
    nm.attribute = Memory_Read_U16(modinfo)

    // Even if it is an ELF, it might be one that is not run: mpeg.prx in Tony
    // Hawk's Underground 2.
    if (ShouldHLEModule(modInfoName)) {
      module.isFake = true
    }

    nm.version[0] = Memory_Read_U8(modinfo + 2)
    nm.version[1] = Memory_Read_U8(modinfo + 3)
    for (i = 0; i < reader.GetNumSegments() && i < 4; i++) {
      nm.segmentsize[i] = reader.GetSegmentMemSize(i)
      nm.segmentaddr[i] = nm.segmentsize[i] ? reader.GetSegmentVaddr(i) : 0
    }
    nm.gp_value = Memory_Read_U32(modinfo + 32) >>> 0
    module_setName(module, modInfoName.slice(0, 27))

    section = reader.GetSectionByName(".text")
    if (section !== -1) {
      nm.text_addr = reader.GetSectionAddr(section)
      nm.text_size = reader.GetTotalTextSize()
    }
    nm.bss_size = reader.GetTotalSectionSizeByPrefix(".bss")
    nm.data_size = (reader.GetTotalDataSize() - nm.bss_size) >>> 0
    module.libstub = Memory_Read_U32(modinfo + 44) >>> 0
    module.libstubend = Memory_Read_U32(modinfo + 48) >>> 0

    firstImportStubAddr = KernelImportModuleFuncs(module, false)
    DEBUG_LOG("Loader", "First stub at %08x", firstImportStubAddr)

    if (section === -1) {
      // The PSP sets these values even with no section. Reference: JPCSP.
      nm.text_addr = reader.GetVaddr()
      if (reader.GetFirstSegmentAlign() > 0) {
        nm.text_addr =
          (nm.text_addr & ~(reader.GetFirstSegmentAlign() - 1)) >>> 0
      }
      nm.text_size = reader.GetTotalTextSizeFromSeg()
    }

    libent = Memory_Read_U32(modinfo + 36) >>> 0
    libentend = Memory_Read_U32(modinfo + 40) >>> 0
    nm.ent_top = libent
    nm.ent_size = (libentend - libent) >>> 0
    nm.stub_top = module.libstub
    nm.stub_size = (module.libstubend - module.libstub) >>> 0
    i = module_loadExports(module, libent, libentend)
    if (i !== 0) {
      devkitVersion = i
    }

    if (!module.isFake) {
      nm.entry_addr = reader.GetEntryPoint()
      // use module_start_func instead of entry_addr if entry_addr is 0
      if (nm.entry_addr === 0) {
        nm.entry_addr = nm.module_start_func
      }
    } else {
      nm.entry_addr = 0xffffffff
      INFO_LOG("sceModule", "HLE of module %s", modInfoName)
      module_notifyHLE(
        module,
        modInfoName,
        Memory_Read_U16(modinfo + 2),
        devkitVersion,
        fileData
      )
    }
    INFO_LOG(
      "Loader",
      "Module %s of %s at %08x, %d bytes",
      nm.name,
      filename,
      module.memoryBlockAddr,
      module.memoryBlockSize
    )

    module_allocNative(module)
    return module
  }

  // The exports of a module that is in memory. Returns the version of its SDK,
  // or 0.
  function module_loadExports(module, libent, libentend) {
    var nm = module.nm
    var devkitVersion = 0
    var pos = libent
    var ent
    var size
    var nameAddr
    var library
    var fcount
    var vcount
    var resident
    var exportPtr
    var nid
    var addr
    var isThreadParam
    var j
    // A module that wasn't relocated (cut off before its relocations) still has
    // link-time addresses here.
    if (!Memory_IsValidRange(libent, libentend - libent)) {
      WARN_LOG("Loader", "Garbage libent address %08x, no exports", libent)
      return 0
    }
    while (pos < libentend) {
      ent = pos
      if (!Memory_IsValidRange(ent, PSPLIBENTENTRY_SIZE)) {
        WARN_LOG("Loader", "Export entry %08x past the end of memory", ent)
        break
      }
      size = Memory_Read_U8(ent + 8)
      if (size === 0) {
        WARN_LOG("Loader", "Invalid export entry size 0")
        pos += 16
        continue
      }
      pos += size * 4
      fcount = Memory_Read_U16(ent + 10)
      vcount = Memory_Read_U8(ent + 9)
      if (size > 4) {
        vcount = Math.max(vcount, Memory_Read_U16(ent + 16))
      }
      nameAddr = Memory_Read_U32(ent) >>> 0
      library = nameAddr === 0 ? nm.name : module_libraryName(nameAddr)
      if (library === null) {
        library = "invalid?"
      }
      resident = Memory_Read_U32(ent + 12) >>> 0
      // The NIDs, then the addresses, a word each per function and variable.
      if (
        !Memory_IsValidAddress(resident) ||
        !Memory_IsValidRange(resident, (fcount + vcount) * 8)
      ) {
        if (fcount + vcount > 0) {
          WARN_LOG("Loader", "Invalid export resident address %08x", resident)
        }
        continue
      }
      exportPtr = resident + (fcount + vcount) * 4

      for (j = 0; j < fcount; j++) {
        nid = Memory_Read_U32(resident + j * 4) >>> 0
        addr = Memory_Read_U32(exportPtr + j * 4) >>> 0
        if (addr & 3) {
          ERROR_LOG("Loader", "Bad fn export address %08x", addr)
        }
        switch (nid) {
          case NID_MODULE_START:
            nm.module_start_func = addr
            break
          case NID_MODULE_STOP:
            nm.module_stop_func = addr
            break
          case NID_MODULE_REBOOT_BEFORE:
            nm.module_reboot_before_func = addr
            break
          case NID_MODULE_REBOOT_PHASE:
            nm.module_reboot_phase_func = addr
            break
          case NID_MODULE_BOOTSTART:
            nm.module_bootstart_func = addr
            break
          default:
            module.ExportFunc({ library: library, nid: nid, symAddr: addr })
            break
        }
      }

      for (j = 0; j < vcount; j++) {
        nid = Memory_Read_U32(resident + (fcount + j) * 4) >>> 0
        // These can be unaligned (small variables or char arrays).
        addr = Memory_Read_U32(exportPtr + (fcount + j) * 4) >>> 0
        isThreadParam =
          nid === NID_MODULE_START_THREAD_PARAMETER ||
          nid === NID_MODULE_STOP_THREAD_PARAMETER ||
          nid === NID_MODULE_REBOOT_BEFORE_THREAD_PARAMETER
        if (
          !Memory_IsValidAddress(addr) ||
          (isThreadParam && !Memory_IsValidRange(addr, 16)) ||
          (nid === NID_MODULE_SDK_VERSION && !Memory_IsValidRange(addr, 4))
        ) {
          WARN_LOG("Loader", "Invalid var %08x, address %08x", nid, addr)
          continue
        }
        if (isThreadParam) {
          // How many words follow: 3, or none.
          if (Memory_Read_U32(addr) !== 0) {
            module_setThreadParam(nm, nid, addr)
          }
        } else if (nid === NID_MODULE_SDK_VERSION) {
          devkitVersion = Memory_Read_U32(addr) >>> 0
        } else if (nid !== NID_MODULE_INFO) {
          module.ExportVar({ library: library, nid: nid, symAddr: addr })
        }
      }
    }
    return devkitVersion
  }

  function module_setThreadParam(nm, nid, addr) {
    var priority = Memory_Read_U32(addr + 4)
    var stacksize = Memory_Read_U32(addr + 8) >>> 0
    var attr = Memory_Read_U32(addr + 12) >>> 0
    if (nid === NID_MODULE_START_THREAD_PARAMETER) {
      nm.module_start_thread_priority = priority
      nm.module_start_thread_stacksize = stacksize
      nm.module_start_thread_attr = attr
    } else if (nid === NID_MODULE_STOP_THREAD_PARAMETER) {
      nm.module_stop_thread_priority = priority
      nm.module_stop_thread_stacksize = stacksize
      nm.module_stop_thread_attr = attr
    } else {
      nm.module_reboot_before_thread_priority = priority
      nm.module_reboot_before_thread_stacksize = stacksize
      nm.module_reboot_before_thread_attr = attr
    }
  }

  // Takes a module out again, and its memory with it.
  function KernelUnloadModuleByID(moduleId) {
    var module = module_get(moduleId)
    if (!module) {
      return false
    }
    module.Cleanup()
    module_destroy(module)
    return true
  }

  // Resolves again the imports of a library in every module.
  function KernelReimportLibrary(library) {
    var list = module_list()
    var i
    var j
    for (i = 0; i < list.length; i++) {
      for (j = 0; j < list[i].importedFuncs.length; j++) {
        if (list[i].importedFuncs[j].library === library) {
          ImportFuncSymbol(list[i].importedFuncs[j], true, list[i].nm.name)
        }
      }
    }
  }

  // Whether a real module, not one with HLE, has that name.
  function KernelModuleIsLoaded(name) {
    var list = module_list()
    var i
    for (i = 0; i < list.length; i++) {
      if (!list[i].isFake && list[i].nm.name === name) {
        return true
      }
    }
    return false
  }

  // Returns the uid, or an error. result, optional, gets errorString.
  function KernelLoadModule(filename, result, fromTop, loadAddress) {
    var data = pspFileSystem_ReadEntireFile(filename)
    var module
    result = result || {}
    if (!data) {
      return SCE_KERNEL_ERROR_NOFILE
    }
    module = __KernelLoadELFFromPtr(
      data,
      loadAddress || 0,
      !!fromTop,
      result,
      filename
    )
    return module ? module.uid : result.error
  }

  // The program of an ELF, PRX or PBP file.
  function __KernelLoadModule(data, filename, result) {
    var offsets = []
    var numfiles
    var i
    result.errorString = "ELF file truncated - can't load"
    if (data.length <= PSPHEADER_SIZE) {
      return null
    }
    if (module_read32(data, 0) === 0x50425000) {
      // PBP
      numfiles = (module_read32(data, 8) - 8) >>> 2
      if (numfiles < 7 || numfiles > 16) {
        result.errorString = "Invalid PBP header - can't load"
        return null
      }
      for (i = 0; i < numfiles; i++) {
        offsets.push(module_read32(data, 8 + 4 * i))
      }
      // 6 is DATA.PSP and 7 DATA.PSAR.
      if (offsets[7] > data.length || offsets[6] > offsets[7]) {
        return null
      }
      data = data.subarray(offsets[6], offsets[7])
    }
    return __KernelLoadELFFromPtr(data, 0, false, result, filename)
  }

  // __KernelStartModule(PSPModule *, ...): the main one, which becomes the
  // current thread. argp is a Uint8Array.
  function module_startMain(m, argp, options) {
    var threadID
    m.nm.status = MODULE_STATUS_STARTED
    if (
      m.nm.module_start_func !== 0 &&
      m.nm.module_start_func !== 0xffffffff
    ) {
      // Only module_start_func runs, also if it is not the entry (in modified
      // games).
      R[REG_PC] = m.nm.module_start_func
    }
    threadID = __KernelSetupRootThread(
      m.uid,
      argp.length,
      argp,
      options.priority,
      options.stacksize,
      options.attribute
    )
    __KernelSetThreadRA(threadID, NID_MODULERETURN)
    g_mainModuleThread = threadID
    g_mainModuleThreadModule = m.uid
    g_mainModuleEntry = 0
  }

  function __KernelGetModuleGP(uid) {
    var module = module_get(uid)
    return module ? module.nm.gp_value : 0
  }

  function KernelModuleIsKernelMode(uid) {
    var module = module_get(uid)
    return !!module && (module.nm.attribute & 0x1000) !== 0
  }

  // LoadExec resets the entire system.
  function __KernelLoadReset() {
    var module
    if (__KernelIsRunning()) {
      while (loadedModules.length) {
        module = module_get(loadedModules[0])
        if (module) {
          module.Cleanup()
        } else {
          loadedModules.shift()
        }
      }
      __KernelShutdown()
      HLEInit()
    }
    __KernelModuleInit()
    __KernelInit()
  }

  // Everything past the point where the bytes of the program are there. Returns
  // whether it started; if not, result.errorString tells why. filename is what
  // the program gets as its first argument.
  function __KernelLoadExecFromPtr(data, filename, paramPtr, result) {
    var argp = null
    var args = 0
    var argpAddr
    var module
    var nm
    var option
    if (Memory_IsValidRange(paramPtr, 16)) {
      args = Memory_Read_U32(paramPtr + 4) >>> 0
      argpAddr = Memory_Read_U32(paramPtr + 8)
      argp = new Uint8Array(args)
      argp.set(Memory_GetBytes(argpAddr, Memory_ValidSize(argpAddr, args)))
    } else if (paramPtr) {
      argp = new Uint8Array(0)
    } else {
      argp = utf8Encode(filename + "\0")
    }

    __KernelLoadReset()

    module = __KernelLoadModule(data, filename, result)
    if (!module || module.isFake) {
      if (module) {
        module.Cleanup()
        module_destroy(module)
      }
      result.errorString =
        "Failed to load executable: " + (result.errorString || "")
      ERROR_LOG("Loader", "%s: %s", filename, result.errorString)
      return false
    }
    nm = module.nm
    R[REG_PC] = nm.entry_addr
    INFO_LOG("Loader", "Module entry: %08x (%s)", nm.entry_addr, nm.name)

    option = {
      attribute: PSP_THREAD_ATTR_USER,
      priority: 0x20,
      stacksize: 0x40000, // crazy? but seems to be the truth
    }
    // Replace start options with module-specified values if they exist.
    if (nm.module_start_thread_attr !== 0) {
      option.attribute = nm.module_start_thread_attr
    }
    if (nm.module_start_thread_priority !== 0) {
      if (nm.module_start_thread_priority >>> 0 <= 0x7e) {
        option.priority = nm.module_start_thread_priority
      } else {
        ERROR_LOG("sceModule", "Ignoring the root thread priority, out of range")
      }
    }
    if (nm.module_start_thread_stacksize !== 0) {
      if (nm.module_start_thread_stacksize >= 0x200) {
        option.stacksize = nm.module_start_thread_stacksize
      } else {
        ERROR_LOG("sceModule", "Ignoring the root thread stack size, too small")
      }
    }

    module_startMain(module, argp, option)
    __KernelStartIdleThreads(module.uid)
    hleSkipDeadbeef()
    return true
  }

  // Loads a program in the place of all that runs. result, optional, gets
  // errorString if it fails.
  function __KernelLoadExec(filename, paramPtr, result) {
    var data = pspFileSystem_ReadEntireFile(filename)
    result = result || {}
    if (!data) {
      ERROR_LOG("Loader", "Failed to load %s: it doesn't exist", filename)
      result.errorString = "Could not find executable " + filename
      __KernelShutdown()
      return false
    }
    return __KernelLoadExecFromPtr(data, filename, paramPtr, result)
  }

  function __KernelLoadExecFromBuffer(data, paramPtr, result) {
    return __KernelLoadExecFromPtr(data, "vshbuffer", paramPtr, result || {})
  }

  function sceKernelLoadExec(filename, paramPtr) {
    var info
    var eboot
    var ebootInfo
    var result = {}
    if (filename === null) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    info = pspFileSystem_GetFileInfo(filename)
    // If there's an EBOOT.BIN, redirect to that instead.
    if (info.exists && /\/BOOT\.BIN$/.test(filename)) {
      eboot = filename.slice(0, -8) + "EBOOT.BIN"
      ebootInfo = pspFileSystem_GetFileInfo(eboot)
      if (ebootInfo.exists) {
        filename = eboot
        info = ebootInfo
      }
    }
    if (!info.exists) {
      ERROR_LOG("Loader", "sceKernelLoadExec(%s): no such file", filename)
      return SCE_KERNEL_ERROR_NOFILE
    }
    if (!info.size) {
      ERROR_LOG("Loader", "sceKernelLoadExec(%s): the size is 0", filename)
      return SCE_KERNEL_ERROR_ILLEGAL_OBJECT
    }
    if (!__KernelLoadExec(filename, paramPtr, result)) {
      Core_HLEError("sceKernelLoadExec failed: " + result.errorString)
      return -1
    }
    gpu_Reinitialize()
    return 0
  }

  // struct SceKernelLMOption, or null.
  function module_readLMOption(addr) {
    if (!addr || !Memory_IsValidRange(addr, SCEKERNELLMOPTION_SIZE)) {
      return null
    }
    return {
      size: Memory_Read_U32(addr) >>> 0,
      mpidtext: Memory_Read_U32(addr + 4),
      mpiddata: Memory_Read_U32(addr + 8),
      flags: Memory_Read_U32(addr + 12) >>> 0,
      position: (Memory_Read_U8(addr + 16) << 24) >> 24,
      access: Memory_Read_U8(addr + 17),
    }
  }

  // struct SceKernelSMOption, or null.
  function module_readSMOption(addr) {
    if (!addr || !Memory_IsValidRange(addr, SCEKERNELSMOPTION_SIZE)) {
      return null
    }
    return {
      size: Memory_Read_U32(addr) >>> 0,
      mpidstack: Memory_Read_U32(addr + 4),
      stacksize: Memory_Read_U32(addr + 8) >>> 0,
      priority: Memory_Read_U32(addr + 12),
      attribute: Memory_Read_U32(addr + 16) >>> 0,
    }
  }

  // What sceKernelLoadModule does once the file has been read. Returns the uid
  // or an error. Sets result.tryLoadExec for a BOOT.BIN that is not a module.
  function KernelLoadModuleFromFile(name, option, result) {
    var data = pspFileSystem_ReadEntireFile(name)
    if (!data) {
      ERROR_LOG("Loader", "sceKernelLoadModule(%s): no such file", name)
      return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    }
    if (!data.length) {
      ERROR_LOG("Loader", "sceKernelLoadModule(%s): file size is 0", name)
      return SCE_KERNEL_ERROR_FILEERR
    }
    return KernelLoadModuleFromData(name, data, option, result, null)
  }

  function KernelLoadModuleFromData(name, data, option, result, secureId) {
    var module
    var payload
    var prxSeed = null
    // A .sprx of a game update comes in an NPDRM container, "\0PSPEDAT": a
    // header, then the ~PSP file, encrypted with a key that comes from it.
    if (
      data.length > 0x90 &&
      module_read32(data, 0) === 0x50535000 &&
      module_read32(data, 4) === 0x54414445
    ) {
      payload = data[0x0c] | (data[0x0d] << 8)
      if (payload >= 0x90 && payload < data.length) {
        prxSeed = NpDrmDeriveModuleKey(data)
        if (!prxSeed) {
          WARN_LOG("Loader", "No NPDRM key for '%s'", name)
        }
        data = data.subarray(payload)
      } else {
        WARN_LOG("Loader", "'%s' has a bad EDAT header", name)
      }
    }

    if (option && option.mpidtext === 5) {
      g_elfAllocatorOverride = volatileMemory
    }
    module = __KernelLoadELFFromPtr(
      data,
      0,
      !!option && option.position === PSP_SMEM_High,
      result,
      name,
      prxSeed || secureId
    )
    g_elfAllocatorOverride = null

    if (!module) {
      if (result.magic === 0x46535000) {
        // Tekken 6 needs this error when it loads PARAM.SFO as a module.
        ERROR_LOG("Loader", "sceKernelLoadModule(%s): it is an SFO", name)
        return -1
      }
      if (pspFileSystem_GetFileInfo(name).name === "BOOT.BIN") {
        result.tryLoadExec = true
        return 0
      }
      ERROR_LOG(
        "Loader",
        "sceKernelLoadModule(%s): failed to load (%08x)",
        name,
        result.error
      )
      return result.error
    }
    INFO_LOG("sceModule", "%d = sceKernelLoadModule(%s)", module.uid, name)
    return module.uid
  }

  function sceKernelLoadModule(name, flags, optionAddr) {
    var option = null
    var module
    var info
    var loadUs
    var threadID
    var fullName
    var cwd
    var value
    var result = {}
    var i
    if (name === null) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    for (i = 0; i < lieAboutSuccessModules.length; i++) {
      if (name === lieAboutSuccessModules[i][0]) {
        module = module_create()
        module_setName(module, lieAboutSuccessModules[i][1])
        module.isFake = true
        module.nm.entry_addr = 0xffffffff
        module.nm.gp_value = 0xffffffff
        module_allocNative(module)
        return module.uid
      }
    }

    info = pspFileSystem_GetFileInfo(name)
    if (!info.exists) {
      ERROR_LOG("Loader", "sceKernelLoadModule(%s): no such file", name)
      return hleDelayResult(
        SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND,
        "module loaded",
        500
      )
    }
    if (info.size === 0) {
      return hleDelayResult(SCE_KERNEL_ERROR_FILEERR, "module loaded", 500)
    }
    option = module_readLMOption(optionAddr)
    if (option) {
      value = 0
      if (
        option.position < PSP_SMEM_Low ||
        option.position > PSP_SMEM_HighAligned
      ) {
        value = SCE_KERNEL_ERROR_ILLEGAL_MEMBLOCKTYPE
      } else if (
        option.position === PSP_SMEM_LowAligned ||
        option.position === PSP_SMEM_HighAligned
      ) {
        value = SCE_KERNEL_ERROR_ILLEGAL_ALIGNMENT_SIZE
      } else if (option.position === PSP_SMEM_Addr) {
        value = SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
      }
      if (value) {
        ERROR_LOG("Loader", "sceKernelLoadModule(%s): bad position", name)
        return hleDelayResult(value, "module loaded", 500)
      }
    }

    // Opening and reading the file, then about 1ms plus 30us per KB of loader
    // work, the caller waiting throughout (threads/scheduling/callcosts).
    loadUs =
      __IoOpenDelayUs(name) +
      __IoReadDelayUs(info.size) +
      1000 +
      Math.floor(info.size / 34)

    // The module only reaches memory once the wait is over, and until then other
    // threads may use the memory it will occupy: SOCOM: Fireteam Bravo 2's EU
    // loader does (modules/loadrace). A BOOT.BIN may turn into a LoadExec, which
    // can't happen from an event.
    if (
      info.name !== "BOOT.BIN" &&
      __KernelIsDispatchEnabled() &&
      !__IsInInterrupt()
    ) {
      threadID = __KernelGetCurThread()
      fullName = name
      // The event loads outside of any thread, so a relative path (Crash Tag
      // Team Racing) has to be resolved now.
      if (fullName.indexOf(":") < 0) {
        cwd = pspFileSystem_GetCurrentDirForThread(threadID)
        if (cwd) {
          fullName = cwd + "/" + fullName
        }
      }
      g_pendingModuleLoads[threadID] = {
        name: fullName,
        flags: flags,
        option: option,
      }
      CoreTiming_ScheduleEvent(
        usToCycles(loadUs),
        eventModuleLoadDone,
        threadID
      )
      __KernelWaitCurThread(
        WAITTYPE_HLEDELAY,
        LOAD_MODULE_WAIT_ID,
        0,
        0,
        false,
        "module loaded"
      )
      return 0
    }

    value = KernelLoadModuleFromFile(name, option, result)
    if (result.tryLoadExec) {
      gpu_Reinitialize()
      return __KernelLoadExec(name, 0, result) ? 1 : 0
    }
    return hleDelayResult(value, "module loaded", loadUs)
  }

  function __KernelLoadModuleDone(threadID) {
    var load = g_pendingModuleLoads[threadID]
    var result
    if (!load) {
      ERROR_LOG("Loader", "No pending module load for thread %d", threadID)
      return
    }
    delete g_pendingModuleLoads[threadID]
    if (
      __KernelGetWaitID(threadID, WAITTYPE_HLEDELAY) !== LOAD_MODULE_WAIT_ID
    ) {
      WARN_LOG("Loader", "%s: its thread stopped waiting", load.name)
      return
    }
    result = KernelLoadModuleFromFile(load.name, load.option, {})
    __KernelResumeThreadFromWait(threadID, result)
    __KernelReSchedule("module loaded")
  }

  function sceKernelLoadModuleNpDrm(name, flags, optionAddr) {
    // The container is recognized by its own magic.
    return sceKernelLoadModule(name, flags, optionAddr)
  }

  // The only thread attributes a SceKernelSMOption may carry (VFPU, SCRATCH_SRAM
  // and 0x00F00000).
  var SM_OPTION_ATTR_MASK = 0x00f06000

  // Loaded modules have no status of their own here (it stays 0), so anything
  // before STARTING is one.
  function IsModuleLoadedNotStarted(module) {
    return module.nm.status < MODULE_STATUS_STARTING
  }

  // What stopping a module that isn't started returns (modules/startresult).
  function ModuleStopStateError(module) {
    if (IsModuleLoadedNotStarted(module)) {
      return SCE_KERNEL_ERROR_NOT_STARTED
    }
    if (module.nm.status === MODULE_STATUS_STOPPED) {
      return SCE_KERNEL_ERROR_ALREADY_STOPPED
    }
    if (module.nm.status === MODULE_STATUS_STOPPING) {
      return SCE_KERNEL_ERROR_ALREADY_STOPPING
    }
    return SCE_KERNEL_ERROR_ERROR
  }

  // What the calls that start and stop check in their option before anything
  // else.
  function ValidateSMOption(option) {
    if (
      (sceKernelGetCompiledSdkVersion() & 0xffff0000) >>> 0 > 0x0207ffff &&
      option.size !== SCEKERNELSMOPTION_SIZE
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_SIZE
    }
    if ((option.attribute & ~SM_OPTION_ATTR_MASK) !== 0) {
      return SCE_KERNEL_ERROR_ERROR
    }
    return 0
  }

  // The parameters of the thread of module_start or module_stop: a nonzero field
  // of the option wins, then what the module exports, then the defaults. The
  // stack must be in a partition that the module could use itself. Returns
  // { priority, stacksize, attr, stackAllocator }, or an error (a Number).
  function ResolveModuleThreadParams(module, priority, stacksize, attr, option) {
    var kernelModule = (module.nm.attribute & 0x1000) !== 0
    var params = {
      priority: priority !== 0 ? priority : 0x20,
      stacksize: stacksize !== 0 ? stacksize : kernelModule ? 0x1000 : 0x40000,
      attr: attr,
      // null leaves the stack where the attr puts it
      stackAllocator: null,
    }
    if (option) {
      if (option.priority !== 0) {
        params.priority = option.priority
      }
      if (option.stacksize !== 0) {
        params.stacksize = option.stacksize
      }
      params.attr |= option.attribute & SM_OPTION_ATTR_MASK
      switch (option.mpidstack) {
        case 0:
          break
        case 1:
        case 3:
        case 4:
          if (!kernelModule) {
            return SCE_KERNEL_ERROR_PARTITION_MISMATCH
          }
          params.stackAllocator = kernelMemory
          break
        case 2:
        case 5:
        case 6:
          if (kernelModule) {
            return SCE_KERNEL_ERROR_PARTITION_MISMATCH
          }
          params.stackAllocator =
            option.mpidstack === 5 ? volatileMemory : userMemory
          break
        default:
          return SCE_KERNEL_ERROR_PARTITION_MISMATCH
      }
    }
    // The top four bits (user mode and its privilege level) are cleared, and
    // threadman sets them.
    params.attr &= 0x0fffffff
    return params
  }

  // Creates and starts the thread of module_start or module_stop. Returns its id
  // or an error.
  function module_startThread(module, func, params, argsize, argAddr) {
    var threadID = __KernelCreateThread(
      module.nm.name,
      module.uid,
      func,
      params.priority,
      params.stacksize,
      params.attr,
      0,
      (module.nm.attribute & 0x1000) !== 0,
      null,
      params.stackAllocator
    )
    if (threadID < 0) {
      return threadID
    }
    __KernelStartThreadValidate(threadID, argsize, argAddr)
    __KernelSetThreadRA(threadID, NID_MODULERETURN)
    return threadID
  }

  // The loaders of translation patches (Utawarerumono Portable) register a
  // handler that patches each module before it starts
  // (sctrlHENSetStartModuleHandler). It runs from a trampoline just before
  // module_start, with a pointer to the struct of the module. The trampoline
  // goes in the unused part of the k0 area of the thread, which must not have
  // run yet.
  function InstallStartModuleHandlerCall(module, threadID, entryAddr) {
    var thread
    var k0
    var tramp
    var lo
    var hi
    var code
    var i
    if (g_startModuleHandler === 0 || !module.modulePtr) {
      return
    }
    thread = kernelObjects.Get(threadID, SCE_KERNEL_TMID_Thread)
    k0 = thread ? thread.context.r[MIPS_REG_K0] >>> 0 : 0
    if (!thread || !Memory_IsValidRange(k0 + 0x80, 0x30)) {
      return
    }
    entryAddr = entryAddr || thread.context.pc
    tramp = k0 + 0x80
    lo = (module.modulePtr << 16) >> 16
    hi = (module.modulePtr - lo) >>> 16
    code = [
      0x27bdfff0, // addiu sp, sp, -16
      0xafa40000, // sw a0, 0(sp)
      0xafa50004, // sw a1, 4(sp)
      0xafbf0008, // sw ra, 8(sp)
      0x3c040000 | hi, // lui a0, hi
      0x0c000000 | ((g_startModuleHandler & 0x0fffffff) >>> 2), // jal handler
      0x24840000 | (lo & 0xffff), // addiu a0, a0, lo
      0x8fa40000, // lw a0, 0(sp)
      0x8fa50004, // lw a1, 4(sp)
      0x8fbf0008, // lw ra, 8(sp)
      0x08000000 | ((entryAddr & 0x0fffffff) >>> 2), // j entry
      0x27bd0010, // addiu sp, sp, 16
    ]
    for (i = 0; i < code.length; i++) {
      Memory_Write_U32(code[i], tramp + i * 4)
    }
    // Stacks get reused: an older trampoline may be compiled here.
    mips_InvalidateICacheRange(tramp, 0x30)
    thread.context.pc = tramp
    thread.nt.entrypoint = tramp
  }

  function sctrlHENSetStartModuleHandler(handlerAddr) {
    var previous = g_startModuleHandler
    var mainModule = module_get(g_mainModuleThreadModule)
    var mainThread = null
    g_startModuleHandler = handlerAddr
    // The main module gets it too if it hasn't run yet. The saved context of a
    // thread is stale while it runs.
    if (g_mainModuleThread && g_mainModuleThread !== __KernelGetCurThread()) {
      mainThread = kernelObjects.Get(g_mainModuleThread, SCE_KERNEL_TMID_Thread)
    }
    if (
      handlerAddr &&
      mainModule &&
      mainThread &&
      mainThread.context.pc >>> 0 === mainThread.nt.entrypoint >>> 0 &&
      mainThread.nt.status !== THREADSTATUS_DORMANT &&
      mainModule.nm.status === MODULE_STATUS_STARTED
    ) {
      if (g_mainModuleEntry === 0) {
        g_mainModuleEntry = mainThread.context.pc
      }
      InstallStartModuleHandlerCall(
        mainModule,
        g_mainModuleThread,
        g_mainModuleEntry
      )
    } else {
      g_mainModuleThread = 0
    }
    return previous
  }

  // Imported by CLANNAD's chfont.prx. No driver is patched, so it is always
  // found.
  function sctrlHENFindDriver() {
    return 0
  }

  // A stub that makes the syscall of a function with HLE, which has no address
  // of its own. 0 if there is no memory.
  function HLEFunctionStub(library, nid) {
    var stub = FindRedirect(g_hleFunctionStubs, library, nid)
    var stubAddr
    if (stub) {
      return stub.stubAddr
    }
    stubAddr = kernelMemory.Alloc(8, false, "CFW HLE stub") >>> 0
    if (stubAddr === 0xffffffff || !WriteHLESyscall(library, nid, stubAddr)) {
      return 0
    }
    g_hleFunctionStubs.push({ library: library, nid: nid, stubAddr: stubAddr })
    mips_InvalidateICacheRange(stubAddr, 8)
    return stubAddr
  }

  // The export of a loaded module, by the names of the module and the library
  // (either may be null) and the NID.
  function sctrlHENFindFunction(moduleName, library, nid) {
    var list = module_list()
    var i
    var j
    var f
    nid = nid >>> 0
    for (i = 0; i < list.length; i++) {
      if (moduleName !== null && list[i].nm.name !== moduleName) {
        continue
      }
      for (j = 0; j < list[i].exportedFuncs.length; j++) {
        f = list[i].exportedFuncs[j]
        if (f.nid === nid && (library === null || f.library === library)) {
          return f.symAddr
        }
      }
    }
    // The name of the module is that of the firmware: the library matters.
    if (library !== null && GetHLEFunc(library, nid)) {
      return HLEFunctionStub(library, nid)
    }
    return 0
  }

  // Adds, or replaces, a redirection of the imports of a function, those of user
  // mode or all, and applies it to the loaded modules. Returns how many.
  function RedirectImports(library, nid, newAddr, allModes) {
    var redirects = allModes ? g_hijackRedirects : g_syscallRedirects
    var old = FindRedirect(redirects, library, nid)
    var count = 0
    if (old) {
      redirects.splice(redirects.indexOf(old), 1)
    }
    redirects.push({ library: library, nid: nid, stubAddr: newAddr })
    module_forImports({ library: library, nid: nid }, function (imported) {
      var user = IsUserModeStub(imported.stubAddr)
      if (
        (!allModes && !user) ||
        g_hookedImportStubs[imported.stubAddr] !== undefined ||
        (allModes && user && FindRedirect(g_syscallRedirects, library, nid))
      ) {
        return
      }
      module_writeFuncStub(imported.stubAddr, newAddr)
      count++
    })
    return count
  }

  // If stubAddr is one of HLEFunctionStub, sends all the imports of its function
  // to newAddr, as patching the function would.
  function __KernelHijackHLEFunction(stubAddr, newAddr) {
    var i
    var stub
    for (i = 0; i < g_hleFunctionStubs.length; i++) {
      stub = g_hleFunctionStubs[i]
      if ((stub.stubAddr & 0x3fffffff) === (stubAddr & 0x3fffffff)) {
        RedirectImports(stub.library, stub.nid, newAddr, true)
        return true
      }
    }
    return false
  }

  // Points an import of a module, given by its struct, to func; or, when func is
  // up to 0xFFFF, to a stub that returns that value.
  function sctrlHookImportByNID(modPtr, library, nid, func) {
    var list = module_list()
    var module = null
    var imported
    var i
    for (i = 0; i < list.length; i++) {
      if (
        modPtr &&
        list[i].modulePtr &&
        (list[i].modulePtr & 0x3fffffff) === (modPtr & 0x3fffffff)
      ) {
        module = list[i]
      }
    }
    if (!module || library === null) {
      return -1
    }
    func = func >>> 0
    imported = FindRedirect(module.importedFuncs, library, nid >>> 0)
    if (!imported) {
      return -2
    }
    if (func > 0xffff && !Memory_IsValid4AlignedAddress(func)) {
      return -1
    }
    if (func <= 0xffff) {
      Memory_Write_U32(0x03e00008, imported.stubAddr) // jr ra
      Memory_Write_U32(0x24020000 | func, imported.stubAddr + 4) // li v0, func
      mips_InvalidateICacheRange(imported.stubAddr, 8)
    } else {
      module_writeFuncStub(imported.stubAddr, func)
    }
    g_hookedImportStubs[imported.stubAddr] = Memory_Read_U32(imported.stubAddr)
    return 0
  }

  // Sends every call from user mode of the function at addr (an export, or a
  // stub of sctrlHENFindFunction) to newAddr, now and in what loads later.
  function sctrlHENPatchSyscall(addr, newAddr) {
    var list = module_list()
    var found = null
    var i
    var j
    for (i = 0; i < g_hleFunctionStubs.length && !found; i++) {
      if (
        (g_hleFunctionStubs[i].stubAddr & 0x3fffffff) ===
        (addr & 0x3fffffff)
      ) {
        found = g_hleFunctionStubs[i]
      }
    }
    for (i = 0; i < list.length && !found && addr; i++) {
      for (j = 0; j < list[i].exportedFuncs.length && !found; j++) {
        if (
          (list[i].exportedFuncs[j].symAddr & 0x3fffffff) ===
          (addr & 0x3fffffff)
        ) {
          found = list[i].exportedFuncs[j]
        }
      }
    }
    if (!found || !Memory_IsValid4AlignedAddress(newAddr)) {
      WARN_LOG("sceModule", "sctrlHENPatchSyscall(%08x): no function", addr)
      return
    }
    RedirectImports(found.library, found.nid, newAddr, false)
  }

  // Starts the thread of module_start. Returns the id of the module or an error.
  // wait, optional, gets needsWait.
  function __KernelStartModule(
    moduleId,
    argsize,
    argAddr,
    returnValueAddr,
    option,
    wait
  ) {
    var module = module_get(moduleId)
    var nm
    var entryAddr
    var params
    var threadID
    if (wait) {
      wait.needsWait = false
    }
    if (!module) {
      return SCE_KERNEL_ERROR_UNKNOWN_MODULE
    }
    nm = module.nm
    entryAddr = nm.entry_addr
    if (nm.module_start_func !== 0 && nm.module_start_func !== 0xffffffff) {
      entryAddr = nm.module_start_func
    }
    if (Memory_IsValidAddress(entryAddr)) {
      params = ResolveModuleThreadParams(
        module,
        nm.module_start_thread_priority,
        nm.module_start_thread_stacksize,
        nm.module_start_thread_attr,
        option || null
      )
      if (typeof params === "number") {
        return params
      }
      threadID = module_startThread(module, entryAddr, params, argsize, argAddr)
      if (threadID < 0) {
        return threadID
      }
      InstallStartModuleHandlerCall(module, threadID, 0)
      if (wait) {
        wait.needsWait = true
      }
    } else if (entryAddr === 0 || entryAddr === 0xffffffff) {
      nm.status = MODULE_STATUS_STARTED
      // The status is still set to 0 (modules/nostart). R-Type Tactics gives up
      // on its fonts otherwise.
      if (returnValueAddr) {
        Memory_Write_U32(0, returnValueAddr)
      }
    } else {
      ERROR_LOG("sceModule", "Invalid entry address %08x", entryAddr)
      return -1
    }
    return moduleId
  }

  function sceKernelStartModule(
    moduleId,
    argsize,
    argAddr,
    returnValueAddr,
    optionAddr
  ) {
    var option = module_readSMOption(optionAddr)
    var module
    var wait = { needsWait: false }
    var result
    if (option) {
      result = ValidateSMOption(option)
      if (result < 0) {
        return result
      }
    }
    module = module_get(moduleId)
    if (!module) {
      WARN_LOG("sceModule", "sceKernelStartModule(%d): no module", moduleId)
      return SCE_KERNEL_ERROR_UNKNOWN_MODULE
    }
    if (module.isFake) {
      if (returnValueAddr) {
        Memory_Write_U32(0, returnValueAddr)
      }
      return moduleId
    }
    if (!IsModuleLoadedNotStarted(module)) {
      // Not a started or a stopped one (modules/startresult).
      return SCE_KERNEL_ERROR_ERROR
    }
    result = __KernelStartModule(
      moduleId,
      argsize,
      argAddr,
      returnValueAddr,
      option,
      wait
    )
    if (wait.needsWait) {
      __KernelWaitCurThread(
        WAITTYPE_MODULE,
        moduleId,
        1,
        0,
        false,
        "started module"
      )
      module.nm.status = MODULE_STATUS_STARTING
      module.waitingThreads.push({
        threadID: __KernelGetCurThread(),
        statusPtr: returnValueAddr,
      })
    }
    return result
  }

  function sceKernelStopModule(
    moduleId,
    argSize,
    argAddr,
    returnValueAddr,
    optionAddr
  ) {
    var option = module_readSMOption(optionAddr)
    var module
    var nm
    var params
    var result
    if (option) {
      result = ValidateSMOption(option)
      if (result < 0) {
        return result
      }
    }
    module = module_get(moduleId)
    if (!module) {
      ERROR_LOG("sceModule", "sceKernelStopModule(%d): no module", moduleId)
      return SCE_KERNEL_ERROR_UNKNOWN_MODULE
    }
    nm = module.nm
    if (module.isFake) {
      if (returnValueAddr) {
        Memory_Write_U32(0, returnValueAddr)
      }
      return 0
    }
    if (nm.status !== MODULE_STATUS_STARTED) {
      return ModuleStopStateError(module)
    }
    if (!Memory_IsValid4AlignedAddress(nm.module_stop_func)) {
      nm.status = MODULE_STATUS_STOPPED
      return 0
    }
    params = ResolveModuleThreadParams(
      module,
      nm.module_stop_thread_priority,
      nm.module_stop_thread_stacksize,
      nm.module_stop_thread_attr,
      option
    )
    if (typeof params === "number") {
      return params
    }
    result = module_startThread(
      module,
      nm.module_stop_func,
      params,
      argSize,
      argAddr
    )
    if (result < 0) {
      return result
    }
    __KernelWaitCurThread(
      WAITTYPE_MODULE,
      moduleId,
      1,
      0,
      false,
      "stopped module"
    )
    nm.status = MODULE_STATUS_STOPPING
    module.waitingThreads.push({
      threadID: __KernelGetCurThread(),
      statusPtr: returnValueAddr,
    })
    return 0
  }

  function sceKernelUnloadModule(moduleId) {
    var module = module_get(moduleId)
    if (!module) {
      ERROR_LOG("sceModule", "sceKernelUnloadModule(%d): no module", moduleId)
      return hleDelayResult(
        SCE_KERNEL_ERROR_UNKNOWN_MODULE,
        "module unloaded",
        150
      )
    }
    // A started module (or one starting or stopping) has to be stopped first
    // (modules/startresult).
    if (
      !module.isFake &&
      !IsModuleLoadedNotStarted(module) &&
      module.nm.status !== MODULE_STATUS_STOPPED
    ) {
      return SCE_KERNEL_ERROR_NOT_REMOVABLE
    }
    module.Cleanup()
    module_destroy(module)
    // About 400us of work that better threads can preempt, and worse ones don't
    // get in on (threads/scheduling/syscallkinds).
    return __KernelBusyDelayResult(moduleId, usToCycles(400), "module unloaded")
  }

  // The module an address belongs to. The range starts at the text and is as long
  // as the text, data and bss together, which leaves out any alignment gap before
  // the data (modules/selfunload).
  function FindModuleByAddress(addr) {
    var found = null
    addr = addr >>> 0
    kernelObjects.Iterate(PPSSPP_KERNEL_TMID_Module, function (module) {
      var nm = module.nm
      var size = nm.text_size + nm.data_size + nm.bss_size
      if (
        nm.text_addr !== 0 &&
        addr >= nm.text_addr &&
        addr - nm.text_addr < size
      ) {
        found = module
        return false
      }
      return true
    })
    return found
  }

  // "The caller's module" is the one the return address is in, not the thread's
  // (modules/selfunload).
  function GetCallerModuleId() {
    var module = FindModuleByAddress(R[MIPS_REG_RA])
    return module ? module.uid : __KernelGetCurThreadModuleId()
  }

  // A user caller can't pass kernel addresses.
  function IsUserKernelAddress(addr) {
    return addr >>> 0 >= 0x80000000 && !__KernelCurThreadIsKernelMode()
  }

  function IsUserKernelRange(addr, size) {
    return (
      ((addr | size | (addr + size)) & 0x80000000) !== 0 &&
      !__KernelCurThreadIsKernelMode()
    )
  }

  function __KernelStopUnloadSelfModule(
    exitCode,
    argSize,
    argp,
    statusAddr,
    optionAddr
  ) {
    var option
    var module
    var nm
    var params
    var result
    if (__IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    if (
      (argp !== 0 && IsUserKernelRange(argp, argSize)) ||
      (statusAddr !== 0 && IsUserKernelRange(statusAddr, 4)) ||
      (optionAddr !== 0 &&
        IsUserKernelRange(optionAddr, SCEKERNELSMOPTION_SIZE))
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    option = module_readSMOption(optionAddr)
    if (option) {
      result = ValidateSMOption(option)
      if (result < 0) {
        return result
      }
    }
    module = module_get(GetCallerModuleId())
    if (!module || (module.nm.attribute & 1) !== 0) {
      return SCE_KERNEL_ERROR_CAN_NOT_STOP
    }
    nm = module.nm
    if (nm.status !== MODULE_STATUS_STARTED) {
      return ModuleStopStateError(module)
    }
    if (Memory_IsValid4AlignedAddress(nm.module_stop_func)) {
      params = ResolveModuleThreadParams(
        module,
        nm.module_stop_thread_priority,
        nm.module_stop_thread_stacksize,
        nm.module_stop_thread_attr,
        option
      )
      if (typeof params === "number") {
        return params
      }
      result = module_startThread(
        module,
        nm.module_stop_func,
        params,
        argSize,
        argp
      )
      if (result < 0) {
        return result
      }
      // The wait value keeps the exit code until module_stop returns.
      __KernelWaitCurThread(
        WAITTYPE_MODULE,
        module.uid,
        exitCode,
        0,
        false,
        "unloadstopped module"
      )
      nm.status = MODULE_STATUS_UNLOADING
      module.waitingThreads.push({
        threadID: __KernelGetCurThread(),
        statusPtr: statusAddr,
      })
      return 0
    }
    // No module_stop: the module is unloaded and the thread exits right away.
    module.Cleanup()
    module_destroy(module)
    sceKernelExitDeleteThread(exitCode | 0)
    return 0
  }

  // Used in Tom Clancy's Splinter Cell Essentials, Ghost in the Shell Stand Alone
  // Complex.
  function sceKernelSelfStopUnloadModule(exitCode, argSize, argp) {
    return __KernelStopUnloadSelfModule(exitCode, argSize, argp, 0, 0)
  }

  // No exit code here: the thread exits with 0.
  function sceKernelStopUnloadSelfModule(
    argSize,
    argp,
    statusAddr,
    optionAddr
  ) {
    return __KernelStopUnloadSelfModule(
      0,
      argSize,
      argp,
      statusAddr,
      optionAddr
    )
  }

  function sceKernelStopUnloadSelfModuleWithStatus(
    exitCode,
    argSize,
    argp,
    statusAddr,
    optionAddr
  ) {
    return __KernelStopUnloadSelfModule(
      exitCode,
      argSize,
      argp,
      statusAddr,
      optionAddr
    )
  }

  // Where module_start and module_stop return to.
  function __KernelReturnFromModuleFunc() {
    var leftModuleID
    var leftThreadID
    var exitStatus
    var module
    var waitResult = 0
    var deleteModule = false
    var unloadedSelf = false
    var waiting
    var exitCode
    var i
    // Return from the thread as normal.
    hleSkipDeadbeef()
    __KernelReturnFromThread()

    leftModuleID = __KernelGetCurThreadModuleId()
    leftThreadID = __KernelGetCurThread()
    exitStatus = __KernelGetThreadExitStatus(leftThreadID) | 0

    // Reschedule immediately (to leave the thread) and delete it and its stack.
    __KernelReSchedule("returned from module")
    sceKernelDeleteThread(leftThreadID)

    module = module_get(leftModuleID)
    if (!module) {
      ERROR_LOG("sceModule", "Returned from deleted module start/stop func")
      return
    }

    // What the start or stop call returns (modules/startresult). A nonzero
    // module_start result gets rid of the module, and returns 0 for 1 (no
    // resident) and the value itself otherwise. A nonzero module_stop result
    // leaves the module started; 1 means it refused to stop. When stopping and
    // unloading itself, other values refuse the unload (modules/selfunload).
    if (module.nm.status === MODULE_STATUS_STARTING) {
      if (exitStatus === 0) {
        module.nm.status = MODULE_STATUS_STARTED
        waitResult = leftModuleID
      } else {
        module.nm.status = MODULE_STATUS_STOPPED
        waitResult = exitStatus === 1 ? 0 : exitStatus
        deleteModule = true
      }
    } else if (module.nm.status === MODULE_STATUS_STOPPING) {
      if (exitStatus === 0) {
        module.nm.status = MODULE_STATUS_STOPPED
      } else {
        module.nm.status = MODULE_STATUS_STARTED
        waitResult =
          exitStatus === 1 ? SCE_KERNEL_ERROR_CAN_NOT_STOP : exitStatus
      }
    } else if (module.nm.status === MODULE_STATUS_UNLOADING) {
      if (exitStatus === 0) {
        unloadedSelf = true
      } else {
        module.nm.status = MODULE_STATUS_STARTED
        waitResult =
          exitStatus === 1
            ? SCE_KERNEL_ERROR_CAN_NOT_STOP
            : SCE_KERNEL_ERROR_NOT_REMOVABLE
      }
    }
    for (i = 0; i < module.waitingThreads.length; i++) {
      waiting = module.waitingThreads[i]
      // Still waiting?
      if (
        !HLEKernel_VerifyWait(waiting.threadID, WAITTYPE_MODULE, leftModuleID)
      ) {
        continue
      }
      if (waiting.statusPtr !== 0) {
        Memory_Write_U32(exitStatus, waiting.statusPtr)
      }
      if (unloadedSelf) {
        // The thread that asked exits with its exit code, which was kept as the
        // wait value.
        exitCode = __KernelGetWaitValue(waiting.threadID) | 0
        if (exitCode < 0) {
          exitCode = SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
        }
        __KernelDeleteThread(
          waiting.threadID,
          exitCode,
          "stopped and unloaded own module"
        )
      } else {
        __KernelResumeThreadFromWait(waiting.threadID, waitResult)
      }
    }
    module.waitingThreads = []

    if (unloadedSelf || deleteModule) {
      module.Cleanup()
      module_destroy(module)
    }
  }

  // The gp of whichever module contains an address: how a library that is handed
  // function pointers of another module can call them (libmp4.prx).
  function sceKernelGetModuleGPByAddress(addr, gpPtr) {
    var module
    if (
      IsUserKernelAddress(addr) ||
      !Memory_IsValidRange(gpPtr, 4) ||
      IsUserKernelRange(gpPtr, 4)
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    module = FindModuleByAddress(addr)
    if (!module) {
      return SCE_KERNEL_ERROR_UNKNOWN_MODULE
    }
    Memory_Write_U32(module.nm.gp_value, gpPtr)
    return 0
  }

  function sceKernelGetModuleIdByAddress(moduleAddr) {
    var module
    if (IsUserKernelAddress(moduleAddr)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    module = FindModuleByAddress(moduleAddr)
    return module ? module.uid : SCE_KERNEL_ERROR_UNKNOWN_MODULE
  }

  function sceKernelGetModuleId() {
    return GetCallerModuleId()
  }

  function sceKernelFindModuleByUID(uid) {
    var module = module_get(uid)
    return module && !module.isFake ? module.modulePtr : 0
  }

  // The firmware's semawm.prx walks the first 0x200 bytes, the 128 hash buckets
  // of the registered libraries, for those that a custom firmware adds. Every
  // bucket is empty.
  function sceKernelQueryLoadCoreCB() {
    var addr
    if (!g_loadCoreCB) {
      addr = kernelMemory.Alloc(0x400, false, "LoadCoreCB") >>> 0
      if (addr === 0xffffffff) {
        return 0
      }
      Memory_Memset(addr, 0, 0x400)
      g_loadCoreCB = addr
    }
    return g_loadCoreCB
  }

  // The struct of a loaded module, or 0. Not a system function.
  function __KernelFindModuleByName(name) {
    var list = module_list()
    var i
    for (i = 0; i < list.length; i++) {
      if (!list[i].isFake && list[i].nm.name === name) {
        return list[i].modulePtr
      }
    }
    return 0
  }

  function sceKernelFindModuleByName(name) {
    var list = module_list()
    var i
    for (i = 0; i < list.length; i++) {
      if (list[i].nm.name === name) {
        return list[i].isFake
          ? hleDelayResult(0, "Module Fake", 1000 * 1000)
          : list[i].modulePtr
      }
    }
    return 0
  }

  // What the loads from a file handle and from memory return when there is no
  // module.
  function module_loadError(result) {
    if (result.magic !== 0x46535000 && result.error >= 0) {
      // A kernel module we don't want to run: as if it worked.
      return 1
    }
    return result.error
  }

  // On hardware this fails with a handle of ms0: or host0: that the game opened.
  // As PPSSPP, every device passes.
  function sceKernelLoadModuleByID(id, flags, lmoptionPtr) {
    var handle = __IoGetFileHandleFromId(id)
    var option
    var pos
    var size
    var data
    var module
    var read
    var result = {}
    if (handle === null || handle === undefined || handle === -1) {
      ERROR_LOG("sceModule", "sceKernelLoadModuleByID(%d): bad file", id)
      return SCE_KERNEL_ERROR_BADF
    }
    option = module_readLMOption(lmoptionPtr)
    pos = pspFileSystem_SeekFile(handle, 0, FILEMOVE_CURRENT)
    size = pspFileSystem_SeekFile(handle, 0, FILEMOVE_END)
    pspFileSystem_SeekFile(handle, pos, FILEMOVE_BEGIN)
    data = new Uint8Array(Math.max(size - pos, 0))
    read = pspFileSystem_ReadFile(handle, data, data.length)
    module = __KernelLoadELFFromPtr(
      data.subarray(0, Math.min(read, data.length)),
      0,
      !!option && option.position === PSP_SMEM_High,
      result,
      "",
      null
    )
    return module ? module.uid : module_loadError(result)
  }

  // Loads a module that the DRM BB install utility put in the memory stick, like
  // the patch of Killzone: Liberation, whose loader takes any error as "no patch".
  // JS: such a module is encrypted for the PSP that installed it, by its Fuse ID,
  // which there is no setting for. One that isn't encrypted loads.
  function sceKernelLoadModuleDNAS(name, keyAddr, flags, optionAddr) {
    var option
    var data
    var loadUs
    var value
    if (name === null || !Memory_IsValidRange(keyAddr, 16)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    option = module_readLMOption(optionAddr)
    if (optionAddr && !option) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    data = pspFileSystem_ReadEntireFile(name)
    if (!data) {
      return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    }
    if (!data.length) {
      return SCE_KERNEL_ERROR_FILEERR
    }
    loadUs =
      __IoOpenDelayUs(name) +
      __IoReadDelayUs(data.length) +
      1000 +
      Math.floor(data.length / 34)
    if (data.length >= 0x90 && module_read32(data, 0) === 0x44475000) {
      value = SCE_ERROR_PGD_INVALID_HEADER
    } else {
      value = KernelLoadModuleFromData(
        name,
        data,
        option,
        {},
        new Uint8Array(Memory_GetBytes(keyAddr, 16))
      )
    }
    return hleDelayResult(value, "module loaded", loadUs)
  }

  // Pretty sure this is a badly brute-forced function name...
  function sceKernelLoadModuleBufferUsbWlan(size, bufPtr, flags, lmoptionPtr) {
    var option = module_readLMOption(lmoptionPtr)
    var module
    var result = {}
    if (!Memory_IsValidRange(bufPtr, size)) {
      ERROR_LOG("Loader", "Bad module buffer %08x (%d bytes)", bufPtr, size)
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    module = __KernelLoadELFFromPtr(
      // A copy, as the module may be put over it.
      new Uint8Array(Memory_GetBytes(bufPtr, size)),
      0,
      !!option && option.position === PSP_SMEM_High,
      result,
      "moduleByPtr_" + hex8(bufPtr),
      null
    )
    return module ? module.uid : module_loadError(result)
  }

  function sceKernelQueryModuleInfo(uid, infoAddr) {
    var size
    var module
    var nm
    var i
    // The pointer is checked before the id, and once an SDK version past 2.07 is
    // set, only the two struct sizes are accepted (modules/queryinfo).
    if (!Memory_IsValidRange(infoAddr, 0x40)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    size = Memory_Read_U32(infoAddr)
    if (
      (sceKernelGetCompiledSdkVersion() & 0xffff0000) >>> 0 > 0x0207ffff &&
      size !== 0x40 &&
      size !== 0x60
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_SIZE
    }
    module = module_get(uid)
    if (!module) {
      return SCE_KERNEL_ERROR_UNKNOWN_MODULE
    }
    nm = module.nm
    Memory_Write_U32(nm.nsegment, infoAddr + 4)
    for (i = 0; i < 4; i++) {
      Memory_Write_U32(nm.segmentaddr[i], infoAddr + 8 + i * 4)
      Memory_Write_U32(nm.segmentsize[i], infoAddr + 24 + i * 4)
    }
    Memory_Write_U32(nm.entry_addr, infoAddr + 40)
    Memory_Write_U32(nm.gp_value, infoAddr + 44)
    Memory_Write_U32(nm.text_addr, infoAddr + 48)
    Memory_Write_U32(nm.text_size, infoAddr + 52)
    Memory_Write_U32(nm.data_size, infoAddr + 56)
    Memory_Write_U32(nm.bss_size, infoAddr + 60)
    // Even if it's bigger, if it's not exactly 96, skip this extra data.
    if (size === 96) {
      Memory_Write_U16(nm.attribute, infoAddr + 64)
      Memory_Write_U8(nm.version[0], infoAddr + 66)
      Memory_Write_U8(nm.version[1], infoAddr + 67)
      Memory_WriteString(infoAddr + 68, nm.name, 28)
    }
    return 0
  }

  function sceKernelGetModuleIdList(buffer, bufferSize, idCountAddr) {
    var list
    var idCount = 0
    var offset = 0
    var i
    // modules/idlist: the size is in bytes, a partial entry at the end still gets
    // written, and the count covers every module whether it fit or not.
    if (
      buffer === 0 ||
      (bufferSize | 0) < 0 ||
      IsUserKernelRange(buffer, bufferSize) ||
      !Memory_IsValidRange(idCountAddr, 4) ||
      IsUserKernelRange(idCountAddr, 4)
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    list = module_list()
    for (i = 0; i < list.length; i++) {
      if (!list[i].isFake || liedAboutThisModule(list[i])) {
        if (offset < bufferSize) {
          Memory_Write_U32(list[i].uid, buffer + offset)
          offset += 4
        }
        idCount++
      }
    }
    Memory_Write_U32(idCount, idCountAddr)
    return 0
  }

  // Which module, and which part of it, an address is in: for the logs.
  function DescribeModuleAddress(address) {
    var list = module_list()
    var parts
    var nm
    var i
    var j
    address = address >>> 0
    for (i = 0; i < list.length; i++) {
      nm = list[i].nm
      parts = [
        [".text", nm.text_addr, nm.text_size],
        [".data", nm.text_addr + nm.text_size, nm.data_size],
        [".bss", list[i].GetBSSAddr(), nm.bss_size],
        [".seg0", nm.segmentaddr[0], nm.segmentsize[0]],
        [".seg1", nm.segmentaddr[1], nm.segmentsize[1]],
        [".seg2", nm.segmentaddr[2], nm.segmentsize[2]],
        [".seg3", nm.segmentaddr[3], nm.segmentsize[3]],
      ]
      for (j = 0; j < parts.length; j++) {
        if (address >= parts[j][1] && address < parts[j][1] + parts[j][2]) {
          return nm.name + parts[j][0] + "+" + (address - parts[j][1]).toString(16)
        }
      }
    }
    return ""
  }

  // fix for tiger x dragon
  function sceKernelLoadModuleForLoadExecVSHDisc(name, flags, optionAddr) {
    return sceKernelLoadModule(name, flags, optionAddr)
  }

  function sceKernelLoadModuleVSH(name, flags, optionAddr) {
    return sceKernelLoadModule(name, flags, optionAddr)
  }

  // The uid of a loaded module, by its name.
  function sceKernelSearchModuleByName(name) {
    var list
    var i
    if (name === null) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    list = module_list()
    for (i = 0; i < list.length; i++) {
      if (list[i].nm.name === name) {
        return list[i].uid
      }
    }
    return SCE_KERNEL_ERROR_UNKNOWN_MODULE
  }

  // Where PPSSPP has 'v' in sceKernelStartModule, only its log uses it: the
  // result goes to v0 as well.
  function Register_ModuleMgrForUser() {
    var noWait = HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED
    /* eslint-disable prettier/prettier */
    RegisterHLEModule("ModuleMgrForUser", [
      [0x977de386, sceKernelLoadModule, "sceKernelLoadModule", "x", "sxx"],
      [0xb7f46618, sceKernelLoadModuleByID, "sceKernelLoadModuleByID", "x", "xxx"],
      [0x50f0c1ec, sceKernelStartModule, "sceKernelStartModule", "x", "xxxxx", noWait],
      [0xd675ebb8, sceKernelSelfStopUnloadModule, "sceKernelSelfStopUnloadModule", "x", "xxx"],
      [0xd1ff982a, sceKernelStopModule, "sceKernelStopModule", "x", "xxxxx", noWait],
      [0x2e0911aa, sceKernelUnloadModule, "sceKernelUnloadModule", "x", "x"],
      [0x710f61b5, null, "sceKernelLoadModuleMs", "?", ""],
      [0xf9275d98, sceKernelLoadModuleBufferUsbWlan, "sceKernelLoadModuleBufferUsbWlan", "i", "xxxx"],
      [0xcc1d3699, sceKernelStopUnloadSelfModule, "sceKernelStopUnloadSelfModule", "x", "xxxx"],
      [0x748cbed9, sceKernelQueryModuleInfo, "sceKernelQueryModuleInfo", "x", "xx"],
      [0xd8b73127, sceKernelGetModuleIdByAddress, "sceKernelGetModuleIdByAddress", "x", "x"],
      [0xf0a26395, sceKernelGetModuleId, "sceKernelGetModuleId", "x", ""],
      [0x8f2df740, sceKernelStopUnloadSelfModuleWithStatus, "sceKernelStopUnloadSelfModuleWithStatus", "x", "xxxxx"],
      [0xfef27dc1, sceKernelLoadModuleDNAS, "sceKernelLoadModuleDNAS", "x", "sxxx"],
      [0x644395e2, sceKernelGetModuleIdList, "sceKernelGetModuleIdList", "x", "xxx"],
      [0xf2d8d1b4, sceKernelLoadModuleNpDrm, "sceKernelLoadModuleNpDrm", "x", "sxx"],
      [0xe4c4211c, null, "sceKernelLoadModuleWithBlockOffset", "?", ""],
      [0xfbe27467, null, "sceKernelLoadModuleByIDWithBlockOffset", "?", ""],
      [0xd2fbc957, sceKernelGetModuleGPByAddress, "sceKernelGetModuleGPByAddress", "x", "xx"],
    ])
    /* eslint-enable prettier/prettier */
  }

  function Register_ModuleMgrForKernel() {
    var kernel = HLE_KERNEL_SYSCALL
    var noWait = HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED | kernel
    /* eslint-disable prettier/prettier */
    RegisterHLEModule("ModuleMgrForKernel", [
      [0x50f0c1ec, sceKernelStartModule, "sceKernelStartModule", "x", "xxxxx", noWait],
      [0x977de386, sceKernelLoadModule, "sceKernelLoadModule", "x", "sxx", kernel],
      [0xa1a78c58, sceKernelLoadModuleForLoadExecVSHDisc, "sceKernelLoadModuleForLoadExecVSHDisc", "x", "sxx", kernel],
      [0xcc1d3699, sceKernelStopUnloadSelfModule, "sceKernelStopUnloadSelfModule", "x", "xxxx", kernel],
      [0xe5d6087b, sceKernelStopModule, "sceKernelStopModule", "x", "xxxxx", noWait],
      [0x748cbed9, sceKernelQueryModuleInfo, "sceKernelQueryModuleInfo", "x", "xx", kernel],
      [0x644395e2, sceKernelGetModuleIdList, "sceKernelGetModuleIdList", "x", "xxx", kernel],
      [0x2e0911aa, sceKernelUnloadModule, "sceKernelUnloadModule", "x", "x", kernel],
      [0xd675ebb8, sceKernelSelfStopUnloadModule, "sceKernelSelfStopUnloadModule", "x", "xxx", kernel],
      [0xd5ddab1f, sceKernelLoadModuleVSH, "sceKernelLoadModuleVSH", "x", "sxx", kernel],
      [0xd86dd11b, sceKernelSearchModuleByName, "sceKernelSearchModuleByName", "x", "s", kernel],
      [0xa4370e7c, sceKernelLoadModuleVSH, "sceKernelLoadModuleVSH", "x", "sxx", kernel],
      [0xccde84a8, sceKernelLoadModuleVSH, "sceKernelLoadModuleVSH", "x", "sxx", kernel],
      [0xfe586962, sceKernelLoadModuleVSH, "sceKernelLoadModuleVSH", "x", "sxx", kernel],
      [0x329c89db, sceKernelLoadModuleVSH, "sceKernelLoadModuleVSH", "x", "sxx", kernel],
      [0x8909a807, sceKernelLoadModuleVSH, "sceKernelLoadModuleVSH", "x", "sxx", kernel],
      [0xbdfeec4f, sceKernelLoadModuleVSH, "sceKernelLoadModuleVSH", "x", "sxx", kernel],
      // 6.60 NIDs.
      [0x939e4270, sceKernelLoadModule, "sceKernelLoadModuleForKernel", "x", "sxx", kernel],
      [0x3ff74df1, sceKernelStartModule, "sceKernelStartModule", "x", "xxxxx", noWait],
      [0x387e3ca9, sceKernelUnloadModule, "sceKernelUnloadModule", "x", "x", kernel],
    ])
    /* eslint-enable prettier/prettier */
  }
