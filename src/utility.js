  // Core/HLE/sceUtility.cpp: the services of the system for the games. Opens and
  // closes the dialogs of dialogs.js and savedata.js, "loads" the system's
  // modules and tells the settings of the console.
  //
  // JS: the libraries are always ours (HLE): there is no firmware whose modules
  // could be loaded in their place, as PPSSPP can.

  // enum class UtilityDialogType
  var UtilityDialogType_NONE = 0
  var UtilityDialogType_SAVEDATA = 1
  var UtilityDialogType_MSG = 2
  var UtilityDialogType_OSK = 3
  var UtilityDialogType_NET = 4
  var UtilityDialogType_SCREENSHOT = 5
  var UtilityDialogType_GAMESHARING = 6
  var UtilityDialogType_GAMEDATAINSTALL = 7
  var UtilityDialogType_NPSIGNIN = 8
  var UtilityDialogType_HTMLVIEWER = 9

  // Valid values for PSP_SYSTEMPARAM_ID_INT_LANGUAGE
  var PSP_SYSTEMPARAM_LANGUAGE_JAPANESE = 0
  var PSP_SYSTEMPARAM_LANGUAGE_ENGLISH = 1
  var PSP_SYSTEMPARAM_LANGUAGE_FRENCH = 2
  var PSP_SYSTEMPARAM_LANGUAGE_SPANISH = 3
  var PSP_SYSTEMPARAM_LANGUAGE_GERMAN = 4
  var PSP_SYSTEMPARAM_LANGUAGE_ITALIAN = 5
  var PSP_SYSTEMPARAM_LANGUAGE_DUTCH = 6
  var PSP_SYSTEMPARAM_LANGUAGE_PORTUGUESE = 7
  var PSP_SYSTEMPARAM_LANGUAGE_RUSSIAN = 8
  var PSP_SYSTEMPARAM_LANGUAGE_KOREAN = 9
  var PSP_SYSTEMPARAM_LANGUAGE_CHINESE_TRADITIONAL = 10
  var PSP_SYSTEMPARAM_LANGUAGE_CHINESE_SIMPLIFIED = 11

  // IDs of the system params
  var PSP_SYSTEMPARAM_ID_STRING_NICKNAME = 1
  var PSP_SYSTEMPARAM_ID_INT_ADHOC_CHANNEL = 2
  var PSP_SYSTEMPARAM_ID_INT_WLAN_POWERSAVE = 3
  var PSP_SYSTEMPARAM_ID_INT_DATE_FORMAT = 4
  var PSP_SYSTEMPARAM_ID_INT_TIME_FORMAT = 5
  // Timezone offset from UTC in minutes, (EST = -300 = -5 * 60)
  var PSP_SYSTEMPARAM_ID_INT_TIMEZONE = 6
  var PSP_SYSTEMPARAM_ID_INT_DAYLIGHTSAVINGS = 7
  var PSP_SYSTEMPARAM_ID_INT_LANGUAGE = 8
  // Which button means "OK".
  var PSP_SYSTEMPARAM_ID_INT_BUTTON_PREFERENCE = 9
  var PSP_SYSTEMPARAM_ID_INT_LOCK_PARENTAL_LEVEL = 10

  var PSP_SYSTEMPARAM_ADHOC_CHANNEL_AUTOMATIC = 0
  var PSP_SYSTEMPARAM_WLAN_POWERSAVE_OFF = 0
  var PSP_SYSTEMPARAM_BUTTON_CIRCLE = 0
  var PSP_SYSTEMPARAM_BUTTON_CROSS = 1

  // PSP_NETPARAM_*: what sceUtilityGetNetParam tells.
  var PSP_NETPARAM_NAME = 0 // string
  var PSP_NETPARAM_SSID = 1 // string
  var PSP_NETPARAM_SECURE = 2 // int
  var PSP_NETPARAM_WEPKEY = 3 // string
  var PSP_NETPARAM_IS_STATIC_IP = 4 // int
  var PSP_NETPARAM_IP = 5 // string
  var PSP_NETPARAM_NETMASK = 6 // string
  var PSP_NETPARAM_ROUTE = 7 // string
  var PSP_NETPARAM_MANUAL_DNS = 8 // int
  var PSP_NETPARAM_PRIMARYDNS = 9 // string
  var PSP_NETPARAM_SECONDARYDNS = 10 // string
  var PSP_NETPARAM_PROXY_USER = 11 // string
  var PSP_NETPARAM_PROXY_PASS = 12 // string
  var PSP_NETPARAM_USE_PROXY = 13 // int
  var PSP_NETPARAM_PROXY_SERVER = 14 // string
  var PSP_NETPARAM_PROXY_PORT = 15 // int
  var PSP_NETPARAM_VERSION = 16 // int
  var PSP_NETPARAM_UNKNOWN = 17 // int
  var PSP_NETPARAM_8021X_AUTH_TYPE = 18 // int
  var PSP_NETPARAM_8021X_USER = 19 // string
  var PSP_NETPARAM_8021X_PASS = 20 // string
  var PSP_NETPARAM_WPA_TYPE = 21 // int
  var PSP_NETPARAM_WPA_KEY = 22 // string
  var PSP_NETPARAM_BROWSER = 23 // int
  var PSP_NETPARAM_WIFI_CONFIG = 24 // int

  // X-Men Legends 2, and some homebrew may support up to 10 net config entries,
  // but we currently only have 1 faked net config
  var PSP_NETPARAM_MAX_NUMBER_DUMMY_ENTRIES = 1

  function NotifyLoadStatusAtrac(state, loadAddr) {
    if (state === -1) {
      __AtracNotifyUnloadModule()
      return
    }
    // We try to imitate a recent version of the prx.
    // Let's just give it a piece of the space.
    __AtracNotifyLoadModule(0x105, 0, loadAddr, 0x67c)
  }

  // Not sure if these have official names, or if there's a mapping exactly to HLE
  // modules. [module, size, name, the modules it needs, what to call]
  var utility_moduleLoadInfo = [
    [0x100, 0x00014000, "net_common", []],
    [0x101, 0x00020000, "net_adhoc", []],
    [0x102, 0x00058000, "net_inet", []],
    [0x103, 0x00006000, "net_parse_uri", []],
    [0x104, 0x00002000, "net_parse_http", []],
    [0x105, 0x00028000, "net_http", [0x102, 0x103, 0x104]],
    [0x106, 0x00044000, "net_ssl", [0x102]],
    [0x107, 0x00010000, "unk_0x107", []],
    [0x108, 0x00008000, "usb_pspcm", [0x100, 0x102, 0x103, 0x104, 0x105]],
    [0x200, 0x00000000, "usb_mic", []],
    [0x201, 0x00000000, "usb_cam", []],
    [0x202, 0x00000000, "usb_gps", []],
    [0x203, 0x00000000, "usb_unk_0x203", []],
    [0x2ff, 0x00000000, "unk_0x2ff", []],
    [0x300, 0x00000000, "av_avcodec", [], JpegNotifyLoadStatus], // AudioCodec
    [0x301, 0x00000000, "av_sascore", []],
    // The size varies a bit per version, from about 0x3C00 to 0x4500 bytes. We
    // could make a lookup table... Changing this breaks some bad cheats though..
    [0x302, 0x00008000, "av_atrac3plus", [0x300], NotifyLoadStatusAtrac],
    [0x303, 0x0000c000, "av_mpegbase", [0x300]],
    [0x304, 0x00004000, "av_mp3", []],
    [0x305, 0x0000a300, "av_vaudio", []],
    [0x306, 0x00004000, "av_aac", []],
    [0x307, 0x00000000, "av_g729", []],
    [0x308, 0x0003c000, "av_mp4", [0x300]],
    [0x3fe, 0x00000000, "me_stuff", []],
    [0x3ff, 0x00000000, "me_core", []], // ME Core?
    [0x400, 0x0000c000, "np_common", []],
    [0x401, 0x00018000, "np_service", []],
    [0x402, 0x00048000, "np_matching2", []],
    [0x403, 0x0000e000, "np_unk_0x403", []],
    [0x500, 0x00000000, "np_drm", []],
    [0x600, 0x00000000, "irda", []],
    [0x601, 0x00000000, "unk_0x601", []],
  ]

  // Only a single dialog is allowed at a time.
  var currentDialogType = UtilityDialogType_NONE
  var currentDialogActive = false
  var saveDialog = null
  var msgDialog = null
  var oskDialog = null
  var netDialog = null
  var screenshotDialog = null
  var gamedataInstallDialog = null
  var npSigninDialog = null
  var gameSharingDialog = null
  // Not one of the dialogs above: it has its own state on a PSP, and doesn't
  // count as the current dialog.
  var htmlViewerDialog = null

  // A lot of state seems to be shared between the various dialog types.
  var currentlyLoadedModules = {} // module: address, 0 if it has no memory
  var accessThread = null
  var accessThreadFinished = true
  var accessThreadInitializing = false
  var netParamLatestId = 1

  function CleanupDialogThreads(force) {
    if (!accessThread) {
      return
    }
    if (accessThread.Stopped() || accessThreadFinished) {
      accessThread.Delete()
      accessThread = null
      accessThreadInitializing = false
    } else if (force) {
      // Expected with MsgDialogAutoStatus (Ghost Recon: Predator), where the next
      // dialog can start during a shutdown.
      WARN_LOG(
        "sceUtility",
        "Utility access thread still running, dialog=%d/%d",
        currentDialogType,
        currentDialogActive
      )

      // Try to force shutdown anyway.
      accessThread.Terminate()
      accessThread.Delete()
      accessThread = null
      // An init thread may hold the lock before FinishInit tells its dialog. A
      // dialog whose shutdown thread this was already let go of it (or will), and
      // the lock may be someone else's by now.
      if (accessThreadInitializing) {
        KernelVolatileMemUnlock(0)
      }
      accessThreadInitializing = false
    }
  }

  function ActivateDialog(type) {
    CleanupDialogThreads(false)
    if (!currentDialogActive) {
      currentDialogType = type
      currentDialogActive = true
    }
  }

  function DeactivateDialog() {
    CleanupDialogThreads(false)
    currentDialogActive = false
  }

  function CurrentDialog(type) {
    switch (type) {
      case UtilityDialogType_SAVEDATA:
        return saveDialog
      case UtilityDialogType_MSG:
        return msgDialog
      case UtilityDialogType_OSK:
        return oskDialog
      case UtilityDialogType_NET:
        return netDialog
      case UtilityDialogType_SCREENSHOT:
        return screenshotDialog
      case UtilityDialogType_GAMESHARING:
        return gameSharingDialog
      case UtilityDialogType_GAMEDATAINSTALL:
        return gamedataInstallDialog
      case UtilityDialogType_NPSIGNIN:
        return npSigninDialog
      case UtilityDialogType_HTMLVIEWER:
        return htmlViewerDialog
    }
    return null
  }

  function UtilityDialogBusy() {
    var current = CurrentDialog(currentDialogType)
    return !!current && current.IsBusy()
  }

  // A PSP runs one dialog at a time whatever its type. Until the last one started
  // is back at NONE, every InitStart fails with INVALID_STATUS, before its params
  // are looked at. An InitStart that fails leaves the current type alone
  // (utility/dialog/status).
  function UtilityInitStart(type, paramAddr) {
    var dialog = CurrentDialog(type)
    var current = CurrentDialog(currentDialogType)
    var wasBusy
    var result
    if (UtilityDialogBusy()) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    // One that's only waiting for its SHUTDOWN to be seen gives volatile memory up
    // for the new one either way, but keeps that report unless the new one does
    // start.
    if (current) {
      current.FinishVolatile()
    }
    // This one can only start again from NONE.
    dialog.FinishAutoShutdown()
    wasBusy = dialog.IsBusy()
    result = dialog.Init(paramAddr)
    // Some of ours fail after starting to shut down, and the game may still poll
    // that one's status.
    if (result >= 0 || (!wasBusy && dialog.IsBusy())) {
      if (current && current !== dialog) {
        current.FinishAutoShutdown()
      }
      currentDialogActive = false
      ActivateDialog(type)
    }
    return result
  }

  // JS: what the ShutdownStart, Update and GetStatus of the dialogs do alike.
  function UtilityShutdownStart(type) {
    if (currentDialogType !== type) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }
    DeactivateDialog()
    return CurrentDialog(type).Shutdown(false)
  }

  function UtilityUpdate(type, animSpeed) {
    if (currentDialogType !== type) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }
    return CurrentDialog(type).Update(animSpeed)
  }

  function UtilityGetStatus(type) {
    var status
    if (currentDialogType !== type) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }
    status = CurrentDialog(type).GetStatus()
    CleanupDialogThreads(false)
    return status
  }

  function __UtilityInit() {
    saveDialog = new PSPSaveDialog(UtilityDialogType_SAVEDATA)
    msgDialog = new PSPMsgDialog(UtilityDialogType_MSG)
    oskDialog = new PSPOskDialog(UtilityDialogType_OSK)
    netDialog = new PSPNetconfDialog(UtilityDialogType_NET)
    screenshotDialog = new PSPScreenshotDialog(UtilityDialogType_SCREENSHOT)
    gamedataInstallDialog = new PSPGamedataInstallDialog(
      UtilityDialogType_GAMEDATAINSTALL
    )
    npSigninDialog = new PSPNpSigninDialog(UtilityDialogType_NPSIGNIN)
    gameSharingDialog = new PSPPlaceholderDialog(UtilityDialogType_GAMESHARING)
    htmlViewerDialog = new PSPHtmlViewerDialog(UtilityDialogType_HTMLVIEWER)

    currentDialogType = UtilityDialogType_NONE
    DeactivateDialog()
    SavedataParam_Init()
    currentlyLoadedModules = {}
  }

  function __UtilityShutdown() {
    var type
    var dialog
    for (
      type = UtilityDialogType_SAVEDATA;
      type <= UtilityDialogType_HTMLVIEWER;
      type++
    ) {
      dialog = CurrentDialog(type)
      if (dialog) {
        dialog.Shutdown(true)
      }
    }

    // Don't need to free it during shutdown, may have already been freed.
    accessThread = null
    accessThreadFinished = true
    accessThreadInitializing = false
    currentDialogType = UtilityDialogType_NONE

    saveDialog = null
    msgDialog = null
    oskDialog = null
    netDialog = null
    screenshotDialog = null
    gamedataInstallDialog = null
    npSigninDialog = null
    gameSharingDialog = null
    htmlViewerDialog = null
  }

  // For the keyboard of the computer: whether a game shows its on-screen keyboard.
  function __UtilityOskIsOpen() {
    return !!oskDialog && oskDialog.ReadStatus() === SCE_UTILITY_STATUS_RUNNING
  }

  // Types a key in it: the key of a KeyboardEvent. Whether it was taken: the
  // others, as the arrows, still are buttons.
  function __UtilityOskKey(key) {
    if (
      !__UtilityOskIsOpen() ||
      (key !== "Backspace" && key !== "Enter" && key.length !== 1)
    ) {
      return false
    }
    oskDialog.keyQueue.push(key)
    return true
  }

  // On a PSP, dialog init and shutdown happen partly at the accessThread priority
  // and partly at the graphicsThread priority, one phase after the other. One
  // helper thread that switches priority per phase reproduces who gets to run when
  // - e.g. a game thread with worse priority than both doesn't run again until the
  // dialog has finished starting up or shutting down.
  function PhasePriority(priority, fallback) {
    return priority >= 0x08 && priority <= 0x77 ? priority : fallback
  }

  // It ends up in an ORI immediate and as the helper's priority, so it has to at
  // least be one.
  function HelperPriority(priority) {
    return priority >= 0 && priority <= 0x7f ? priority : 0x20
  }

  // The parts of the code of the helper thread. S0 is the time of each phase.
  function utility_CodeWork(insts) {
    insts.push(
      MIPS_MAKE_ORI(MIPS_REG_A0, MIPS_REG_S0, 0),
      MIPS_MAKE_SYSCALL("sceUtility", "__UtilityWorkUs")
    )
  }

  function utility_CodePriority(insts, priority) {
    insts.push(
      MIPS_MAKE_ORI(MIPS_REG_A0, MIPS_REG_ZERO, 0),
      MIPS_MAKE_ORI(MIPS_REG_A1, MIPS_REG_ZERO, priority),
      MIPS_MAKE_SYSCALL("ThreadManForUser", "sceKernelChangeThreadPriority")
    )
  }

  function utility_CodeEnd(insts, type, func) {
    insts.push(
      MIPS_MAKE_ORI(MIPS_REG_A0, MIPS_REG_ZERO, type),
      MIPS_MAKE_JR_RA(),
      MIPS_MAKE_SYSCALL("sceUtility", func)
    )
  }

  function utility_StartThread(insts, priority, delayUs, initializing) {
    CleanupDialogThreads(true)
    accessThread = new HLEHelperThread(
      "ScePafJob",
      insts,
      insts.length,
      priority,
      0x200
    )
    accessThread.Start(Math.floor(delayUs / 4), 0)
    accessThreadFinished = false
    accessThreadInitializing = initializing
  }

  function UtilityDialogInitialize(
    type,
    delayUs,
    accessPriority,
    graphicsPriority
  ) {
    var insts
    accessPriority = HelperPriority(accessPriority)
    insts = [
      // Make sure we don't discard/deadbeef a0.
      MIPS_MAKE_ORI(MIPS_REG_S0, MIPS_REG_A0, 0),

      MIPS_MAKE_ORI(MIPS_REG_A0, MIPS_REG_ZERO, 0),
      MIPS_MAKE_ORI(MIPS_REG_A1, MIPS_REG_ZERO, 0),
      MIPS_MAKE_ORI(MIPS_REG_A2, MIPS_REG_ZERO, 0),
      MIPS_MAKE_SYSCALL("sceSuspendForUser", "sceKernelVolatileMemLock"),
    ]

    // Loading, at accessThread priority.
    utility_CodeWork(insts)
    utility_CodeWork(insts)
    utility_CodeWork(insts)

    // Setting up the dialog, at graphicsThread priority, then the status goes to
    // RUNNING.
    utility_CodePriority(
      insts,
      PhasePriority(graphicsPriority, accessPriority)
    )
    utility_CodeWork(insts)
    utility_CodeEnd(insts, type, "__UtilityInitDialog")

    utility_StartThread(insts, accessPriority, delayUs, true)
  }

  function UtilityDialogShutdown(
    type,
    delayUs,
    accessPriority,
    graphicsPriority
  ) {
    // Make sure we don't discard/deadbeef 'em.
    var insts = [MIPS_MAKE_ORI(MIPS_REG_S0, MIPS_REG_A0, 0)]
    accessPriority = HelperPriority(accessPriority)

    // Break it up so better-priority rescheduling happens.
    // The windows aren't this regular, but close.
    // Tearing down the dialog, at graphicsThread priority.
    utility_CodePriority(
      insts,
      PhasePriority(graphicsPriority, accessPriority)
    )
    utility_CodeWork(insts)
    utility_CodeWork(insts)

    // Cleaning up at accessThread priority.
    utility_CodePriority(insts, accessPriority)
    utility_CodeWork(insts)
    utility_CodeWork(insts)

    // Then the status goes to NONE. A savedata shutdown ends at priority 0x20,
    // whatever the dialog's thread priorities: a caller at 0x20 gets the CPU back
    // first and sees SHUTDOWN, one at 0x21 or worse only NONE (pspautotests
    // utility/savedata/shutdownstatus). Freak Out calls ShutdownStart from 0x20
    // and waits for SHUTDOWN; NFL Street 3 calls it from 111 and then InitStart
    // straight away.
    utility_CodePriority(
      insts,
      type === UtilityDialogType_SAVEDATA ? 0x20 : accessPriority
    )
    utility_CodeEnd(insts, type, "__UtilityFinishDialog")

    // Starting the thread reschedules normally, so a caller with worse priority
    // than every phase only runs again once the status is NONE.
    utility_StartThread(insts, accessPriority, delayUs, false)
  }

  function UtilityWorkUs(us) {
    // This blocks, but other better priority threads can get time.
    // Simulate this by allowing a reschedule.
    if (us > 1000) {
      hleEatMicro(1000)
      return hleDelayResult(0, "utility work", us - 1000)
    }
    hleEatMicro(us)
    hleReSchedule("utility work")
    return 0
  }

  function UtilityInitDialog(type) {
    var dialog = CurrentDialog(type)
    accessThreadFinished = true
    accessThreadInitializing = false
    return dialog ? dialog.FinishInit() : 0
  }

  function UtilityFinishDialog(type) {
    var dialog = CurrentDialog(type)
    accessThreadFinished = true
    return dialog ? dialog.FinishShutdown() : 0
  }

  function sceUtilitySavedataInitStart(paramAddr) {
    var other
    if (
      UtilityDialogBusy() &&
      currentDialogType !== UtilityDialogType_SAVEDATA &&
      g_CompatFlags.YugiohSaveFix
    ) {
      WARN_LOG("sceUtility", "Yugioh Savedata Correction")
      other = CurrentDialog(currentDialogType)
      // Its own lock first, so the unlock below only takes one its thread held.
      other.FinishVolatile()
      if (accessThread) {
        accessThread.Terminate()
        accessThread.Delete()
        accessThread = null
        accessThreadFinished = true
        accessThreadInitializing = false
        // Try to unlock in case other dialog was shutting down.
        KernelVolatileMemUnlock(0)
      }
      other.Shutdown(true)
    }

    return UtilityInitStart(UtilityDialogType_SAVEDATA, paramAddr)
  }

  function sceUtilitySavedataShutdownStart() {
    var ret
    if (currentDialogType !== UtilityDialogType_SAVEDATA) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }
    DeactivateDialog()
    ret = saveDialog.Shutdown(false)
    hleEatCycles(30000)
    return ret
  }

  function sceUtilitySavedataGetStatus() {
    hleEatCycles(200)
    return UtilityGetStatus(UtilityDialogType_SAVEDATA)
  }

  function sceUtilitySavedataUpdate(animSpeed) {
    var result = UtilityUpdate(UtilityDialogType_SAVEDATA, animSpeed)
    if (result >= 0) {
      return hleDelayResult(result, "savedata update", 300)
    }
    return result
  }

  // The entry of a module in the table, or null.
  function __UtilityModuleInfo(module) {
    var i
    for (i = 0; i < utility_moduleLoadInfo.length; i++) {
      if (utility_moduleLoadInfo[i][0] === module) {
        return utility_moduleLoadInfo[i]
      }
    }
    return null
  }

  // Same as sceUtilityLoadModule, just limited in categories.
  // It seems this just loads module 0x300 + module & 0xFF..
  function sceUtilityLoadAvModule(module) {
    if (module >>> 0 > 7) {
      ERROR_LOG(
        "sceUtility",
        "sceUtilityLoadAvModule(%i): invalid module id",
        module
      )
      return SCE_ERROR_AV_MODULE_BAD_ID
    }
    return hleDelayResult(
      LoadModuleInternal(0x300 | module, true),
      "utility av module loaded",
      25000
    )
  }

  function sceUtilityUnloadAvModule(module) {
    if (module >>> 0 > 7) {
      ERROR_LOG(
        "sceUtility",
        "sceUtilityUnloadAvModule(%i): invalid module id",
        module
      )
      return SCE_ERROR_AV_MODULE_BAD_ID
    }
    return hleDelayResult(
      UnloadModuleInternal(0x300 | module, true),
      "utility av module unloaded",
      800
    )
  }

  // TODO: Each module has its own timing, technically, but this is a low-end.
  function sceUtilityLoadModule(module) {
    return hleDelayResult(
      LoadModuleInternal(module, false),
      "utility module loaded",
      module === 0x3ff ? 130 : 25000
    )
  }

  function sceUtilityUnloadModule(module) {
    return hleDelayResult(
      UnloadModuleInternal(module, false),
      "utility module unloaded",
      module === 0x3ff ? 110 : 400
    )
  }

  function LoadModuleInternal(module, av) {
    var info = __UtilityModuleInfo(module)
    var address = 0
    var i
    if (!info) {
      ERROR_LOG("sceUtility", "Unknown utility module %03x", module)
      return av ? SCE_ERROR_AV_MODULE_BAD_ID : SCE_ERROR_MODULE_BAD_ID
    }

    // Loading a module that is already loaded is a normal answer, not a fault: a
    // game asks for the libraries it wants without tracking whether something else
    // already brought them in, and just ignores this (Tekken 6 loads av_avcodec
    // three times and never unloads it).
    if (currentlyLoadedModules[module] !== undefined) {
      return av
        ? SCE_ERROR_AV_MODULE_ALREADY_LOADED
        : SCE_ERROR_MODULE_ALREADY_LOADED
    }

    // Some games, like Kamen Rider Climax Heroes OOO, require an error if
    // dependencies aren't loaded yet.
    for (i = 0; i < info[3].length; i++) {
      if (currentlyLoadedModules[info[3][i]] === undefined) {
        ERROR_LOG(
          "sceUtility",
          "Utility module %03x needs %03x",
          module,
          info[3][i]
        )
        return SCE_KERNEL_ERROR_LIBRARY_NOTFOUND
      }
    }

    if (info[1] !== 0) {
      address = userMemory.Alloc(
        info[1],
        false,
        "UtilityModule/" + module.toString(16) + "_" + info[2]
      )
      if (address === -1) {
        // Our sizes are rough, so the real module may well have fit. HLE doesn't
        // need the block.
        WARN_LOG(
          "sceUtility",
          "No room for utility module %03x (%08x bytes), loading it without its memory",
          module,
          info[1]
        )
        address = 0
      }
    }
    currentlyLoadedModules[module] = address
    if (info[4]) {
      info[4](1, address)
    }
    INFO_LOG("sceUtility", "Loaded utility module %03x_%s", module, info[2])
    return 0
  }

  function UnloadModuleInternal(module, av) {
    var info = __UtilityModuleInfo(module)
    if (!info) {
      return av ? SCE_ERROR_AV_MODULE_BAD_ID : SCE_ERROR_MODULE_BAD_ID
    }
    if (currentlyLoadedModules[module] === undefined) {
      return av ? SCE_ERROR_AV_MODULE_NOT_LOADED : SCE_ERROR_MODULE_NOT_LOADED
    }
    if (currentlyLoadedModules[module] !== 0) {
      userMemory.Free(currentlyLoadedModules[module])
    }
    delete currentlyLoadedModules[module]

    if (info[4]) {
      info[4](-1, 0)
    }
    return 0
  }

  function sceUtilityMsgDialogInitStart(paramAddr) {
    return UtilityInitStart(UtilityDialogType_MSG, paramAddr)
  }

  function sceUtilityMsgDialogShutdownStart() {
    return UtilityShutdownStart(UtilityDialogType_MSG)
  }

  function sceUtilityMsgDialogUpdate(animSpeed) {
    var ret = UtilityUpdate(UtilityDialogType_MSG, animSpeed)
    if (ret >= 0) {
      return hleDelayResult(ret, "msgdialog update", 800)
    }
    return ret
  }

  function sceUtilityMsgDialogGetStatus() {
    return UtilityGetStatus(UtilityDialogType_MSG)
  }

  function sceUtilityMsgDialogAbort() {
    if (currentDialogType !== UtilityDialogType_MSG) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }
    return msgDialog.Abort()
  }

  // On screen keyboard
  function sceUtilityOskInitStart(oskPtr) {
    return UtilityInitStart(UtilityDialogType_OSK, oskPtr)
  }

  function sceUtilityOskShutdownStart() {
    return UtilityShutdownStart(UtilityDialogType_OSK)
  }

  function sceUtilityOskUpdate(animSpeed) {
    if (currentDialogType !== UtilityDialogType_OSK) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }

    // This is the vblank period, plus a little slack. Needed to fix timing bug in
    // Ghost Recon: Predator. See issue #12044.
    hleEatCycles(msToCycles(0.7315 + 0.1))
    return oskDialog.Update(animSpeed)
  }

  function sceUtilityOskGetStatus() {
    return UtilityGetStatus(UtilityDialogType_OSK)
  }

  function sceUtilityNetconfInitStart(paramsAddr) {
    return UtilityInitStart(UtilityDialogType_NET, paramsAddr)
  }

  function sceUtilityNetconfShutdownStart() {
    return UtilityShutdownStart(UtilityDialogType_NET)
  }

  function sceUtilityNetconfUpdate(animSpeed) {
    return UtilityUpdate(UtilityDialogType_NET, animSpeed)
  }

  function sceUtilityNetconfGetStatus() {
    return UtilityGetStatus(UtilityDialogType_NET)
  }

  // Check existence of a Net Configuration: id is from 1 to n.
  // Note: some homebrew may only support a limited number of entries (ie. 10
  // entries)
  function sceUtilityCheckNetParam(id) {
    // We only have 1 faked net config entry
    return id >= 0 && id <= PSP_NETPARAM_MAX_NUMBER_DUMMY_ENTRIES
      ? 0
      : SCE_ERROR_NETPARAM_BAD_NETCONF
  }

  // Get Net Configuration Parameter. id is from 1 to n (0 returns valid but seems
  // to be a copy of the last config requested).
  function sceUtilityGetNetParam(id, param, dataAddr) {
    // TODO: Replace the temporary netApctlInfo with netConfInfo, since some of
    // netApctlInfo contents supposed to be taken from netConfInfo during
    // ApctlInit, while sceUtilityGetNetParam can be used before Apctl Initialized
    var info = netApctlInfo
    var value
    var size
    if (id < 0 || id > 24) {
      WARN_LOG("sceUtility", "sceUtilityGetNetParam: invalid id=%d", id)
      return SCE_ERROR_NETPARAM_BAD_NETCONF
    }

    // value: a string that fills size bytes, or a number of size bytes.
    size = 4
    switch (param) {
      case PSP_NETPARAM_NAME:
        value = defaultNetConfigName + (id === 0 ? netParamLatestId : id)
        size = 64
        break
      case PSP_NETPARAM_SSID:
        value = info.ssid
        size = 32
        break
      case PSP_NETPARAM_SECURE:
        // 0 is no security.
        // 1 is WEP (64-bit).
        // 2 is WEP (128-bit).
        // 3 is WPA (256-bit ?).
        value = 1
        break
      case PSP_NETPARAM_WEPKEY:
        // WEP 64-bit = 10 hex digits key or 5-digit ASCII equivalent
        // WEP 128-bit = 26 hex digits key or 13-digit ASCII equivalent
        // WEP 256-bit = 58 hex digits key or 29-digit ASCII equivalent
        // WPA 256-bit = 64 hex digits key or 8 to 63-chars ASCII passphrases?
        value = "XXXXX"
        size = 5
        break
      case PSP_NETPARAM_IS_STATIC_IP:
        // 0 is DHCP.
        // 1 is static.
        // 2 is PPPOE.
        value = 1
        break
      case PSP_NETPARAM_IP:
        value = info.ip
        size = 16
        break
      case PSP_NETPARAM_NETMASK:
        value = info.subNetMask
        size = 16
        break
      case PSP_NETPARAM_ROUTE:
        value = info.gateway
        size = 16
        break
      case PSP_NETPARAM_MANUAL_DNS:
        // 0 is auto.
        // 1 is manual. We always use manual.
        value = 1
        break
      case PSP_NETPARAM_PRIMARYDNS:
        value = info.primaryDns
        size = 16
        break
      case PSP_NETPARAM_SECONDARYDNS:
        value = info.secondaryDns
        size = 16
        break
      case PSP_NETPARAM_PROXY_USER:
      case PSP_NETPARAM_PROXY_PASS:
      case PSP_NETPARAM_8021X_USER:
      case PSP_NETPARAM_8021X_PASS:
        // FIXME: Username / Password max length = 255 chars?
        value = "PPSSPP"
        size = 255
        break
      case PSP_NETPARAM_USE_PROXY:
        // 0 is to not use proxy.
        // 1 is to use proxy.
        value = info.useProxy
        break
      case PSP_NETPARAM_PROXY_SERVER:
        value = info.proxyUrl
        size = 128
        break
      case PSP_NETPARAM_PROXY_PORT:
        value = info.proxyPort
        size = 2
        break
      case PSP_NETPARAM_VERSION:
        // 0 is not used.
        // 1 is old version.
        // 2 is new version.
        value = 2
        break
      case PSP_NETPARAM_UNKNOWN:
        value = 0 // reserved?
        break
      case PSP_NETPARAM_8021X_AUTH_TYPE:
        // 0 is none.
        // 1 is EAP (MD5).
        value = info.eapType
        break
      case PSP_NETPARAM_WPA_TYPE:
        // 0 is key in hexadecimal format.
        // 1 is key in ASCII format.
        value = 1
        break
      case PSP_NETPARAM_WPA_KEY:
        // FIXME: WPA 256-bit = 64 hex digits key or 8 to 63-chars ASCII
        // passphrases?
        value = "XXXXXXXX"
        size = 63
        break
      case PSP_NETPARAM_BROWSER:
        // 0 is to not start the native browser.
        // 1 is to start the native browser.
        value = info.startBrowser
        break
      case PSP_NETPARAM_WIFI_CONFIG:
        // 0 is no config.
        // 1 is unknown. (WISP ?)
        // 2 is Playstation Spot.
        // 3 is unknown.
        value = 0
        break
      default:
        WARN_LOG("sceUtility", "sceUtilityGetNetParam: invalid param=%d", param)
        return SCE_ERROR_NETPARAM_BAD_PARAM
    }

    if (!Memory_IsValidRange(dataAddr, size)) {
      ERROR_LOG("sceNet", "sceUtilityGetNetParam: invalid arg")
      return -1
    }
    if (typeof value === "string") {
      savedata_StrNCpyTo(dataAddr, value, size)
    } else if (size === 2) {
      Memory_Write_U16(value, dataAddr)
    } else {
      Memory_Write_U32(value, dataAddr)
    }
    return 0
  }

  // Get Current Net Configuration ID (ie. The actual Net Config ID when using ID=0
  // on sceUtilityGetNetParam ?)
  function sceUtilityGetNetParamLatestID(idAddr) {
    // This function is saving the last net param ID (non-zero ID?) and not the
    // number of net configurations.
    Memory_Write_U32(netParamLatestId, idAddr)
    return 0
  }

  // TODO: Implement all sceUtilityScreenshot* for real, it doesn't seem to be
  // complex but it requires more investigation
  function sceUtilityScreenshotInitStart(paramAddr) {
    return UtilityInitStart(UtilityDialogType_SCREENSHOT, paramAddr)
  }

  function sceUtilityScreenshotShutdownStart() {
    return UtilityShutdownStart(UtilityDialogType_SCREENSHOT)
  }

  function sceUtilityScreenshotUpdate(animSpeed) {
    return UtilityUpdate(UtilityDialogType_SCREENSHOT, animSpeed)
  }

  function sceUtilityScreenshotGetStatus() {
    return UtilityGetStatus(UtilityDialogType_SCREENSHOT)
  }

  function sceUtilityScreenshotContStart() {
    if (currentDialogType !== UtilityDialogType_SCREENSHOT) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }
    return screenshotDialog.ContStart()
  }

  function sceUtilityGamedataInstallInitStart(paramsAddr) {
    return UtilityInitStart(UtilityDialogType_GAMEDATAINSTALL, paramsAddr)
  }

  function sceUtilityGamedataInstallShutdownStart() {
    return UtilityShutdownStart(UtilityDialogType_GAMEDATAINSTALL)
  }

  function sceUtilityGamedataInstallUpdate(animSpeed) {
    return UtilityUpdate(UtilityDialogType_GAMEDATAINSTALL, animSpeed)
  }

  function sceUtilityGamedataInstallGetStatus() {
    if (currentDialogType !== UtilityDialogType_GAMEDATAINSTALL) {
      // This is called incorrectly all the time by some games. So let's not bother
      // warning.
      hleEatCycles(200)
    }
    return UtilityGetStatus(UtilityDialogType_GAMEDATAINSTALL)
  }

  function sceUtilityGamedataInstallAbort() {
    if (currentDialogType !== UtilityDialogType_GAMEDATAINSTALL) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }
    DeactivateDialog()
    return gamedataInstallDialog.Abort()
  }

  function sceUtilitySetSystemParamString(id, strPtr) {
    WARN_LOG(
      "sceUtility",
      "sceUtilitySetSystemParamString(%d, %08x)",
      id,
      strPtr
    )
    return 0
  }

  function sceUtilityGetSystemParamString(id, destAddr, destSize) {
    // A size that isn't positive can't hold the string, and that's what the PSP
    // reports - not a bad-buffer error. Range checking it first would turn a
    // negative size into a huge range.
    if (destSize > 0 && !Memory_IsValidRange(destAddr, destSize)) {
      // TODO: What error code?
      return -1
    }
    if (id !== PSP_SYSTEMPARAM_ID_STRING_NICKNAME) {
      return SCE_ERROR_UTILITY_INVALID_SYSTEM_PARAM_ID
    }
    // If there's not enough space for the string and null terminator, fail.
    if (destSize <= utf8Encode(g_Config.sNickName).length) {
      return SCE_ERROR_UTILITY_STRING_TOO_LONG
    }
    // TODO: should we zero-pad the output as strncpy does? And what are the
    // semantics for the terminating null if destSize == length?
    savedata_StrNCpyTo(destAddr, g_Config.sNickName, destSize)
    return 0
  }

  function sceUtilitySetSystemParamInt(id, value) {
    switch (id) {
      case PSP_SYSTEMPARAM_ID_INT_ADHOC_CHANNEL:
        if (value !== 0 && value !== 1 && value !== 6 && value !== 11) {
          return SCE_ERROR_UTILITY_INVALID_ADHOC_CHANNEL
        }
        // Save the setting? We don't really care about this one.
        break
      case PSP_SYSTEMPARAM_ID_INT_WLAN_POWERSAVE:
        break
      default:
        // PSP can only set above int parameters
        return SCE_ERROR_UTILITY_INVALID_SYSTEM_PARAM_ID
    }
    return 0
  }

  function sceUtilityGetSystemParamInt(id, destaddr) {
    var param = 0
    switch (id) {
      case PSP_SYSTEMPARAM_ID_INT_ADHOC_CHANNEL:
        param = PSP_SYSTEMPARAM_ADHOC_CHANNEL_AUTOMATIC
        // Only once adhocctl is up: utility/systemparam gets a plain 0 out of the
        // hardware before any adhoc module is initialized, which is the state
        // nearly every game asks this in.
        if (netAdhocctlInited) {
          Memory_Write_U32(param, destaddr)
          return 0x800adf4
        }
        break
      case PSP_SYSTEMPARAM_ID_INT_WLAN_POWERSAVE:
        param = PSP_SYSTEMPARAM_WLAN_POWERSAVE_OFF
        break
      case PSP_SYSTEMPARAM_ID_INT_DATE_FORMAT:
        param = g_Config.iDateFormat
        break
      case PSP_SYSTEMPARAM_ID_INT_TIME_FORMAT:
        param = g_Config.iTimeFormat === 1 ? 1 : 0
        break
      case PSP_SYSTEMPARAM_ID_INT_TIMEZONE:
        param = g_Config.iTimeZoneOffset
        break
      case PSP_SYSTEMPARAM_ID_INT_DAYLIGHTSAVINGS:
        param = g_Config.bDayLightSavings ? 1 : 0
        break
      case PSP_SYSTEMPARAM_ID_INT_LANGUAGE:
        param = GetPSPLanguage()
        if (
          g_CompatFlags.EnglishOrJapaneseOnly &&
          param !== PSP_SYSTEMPARAM_LANGUAGE_JAPANESE
        ) {
          param = PSP_SYSTEMPARAM_LANGUAGE_ENGLISH
        }
        break
      case PSP_SYSTEMPARAM_ID_INT_BUTTON_PREFERENCE:
        param = g_CompatFlags.ForceCircleButtonConfirm
          ? PSP_SYSTEMPARAM_BUTTON_CIRCLE
          : g_Config.iButtonPreference
        break
      case PSP_SYSTEMPARAM_ID_INT_LOCK_PARENTAL_LEVEL:
        param = g_Config.iLockParentalLevel
        break
      default:
        return SCE_ERROR_UTILITY_INVALID_SYSTEM_PARAM_ID
    }

    Memory_Write_U32(param, destaddr)
    return 0
  }

  function sceUtilityLoadNetModule(module) {
    // Driver 76 actually checks using sceKernelGetModuleIdList, so we load the HLE
    // module here for checking
    var list = []
    var modid
    var i
    if (module === 1) {
      // PSP_NET_MODULE_COMMON on pspsdk
      list = ["ifhandle", "pspnet"]
    } else if (module === 2) {
      // PSP_NET_MODULE_ADHOC on pspsdk
      list = [
        "pspnet_adhoc",
        "pspnet_adhocctl",
        "pspnet_adhoc_matching",
        "pspnet_adhoc_download",
        "pspnet_adhoc_discover",
      ]
    }
    for (i = 0; i < list.length; i++) {
      modid = sceKernelLoadModule("flash0:/kd/" + list[i] + ".prx", 0, 0)
      if (modid >= 0) {
        sceKernelStartModule(modid, 0, 0, 0, 0)
      }
    }
    return 0
  }

  function sceUtilityUnloadNetModule() {
    return 0
  }

  function sceUtilityNpSigninInitStart(paramsPtr) {
    return UtilityInitStart(UtilityDialogType_NPSIGNIN, paramsPtr)
  }

  function sceUtilityNpSigninShutdownStart() {
    return UtilityShutdownStart(UtilityDialogType_NPSIGNIN)
  }

  function sceUtilityNpSigninUpdate(animSpeed) {
    return UtilityUpdate(UtilityDialogType_NPSIGNIN, animSpeed)
  }

  function sceUtilityNpSigninGetStatus() {
    return UtilityGetStatus(UtilityDialogType_NPSIGNIN)
  }

  function sceUtilityInstallInitStart() {
    WARN_LOG("sceUtility", "UNIMPL sceUtilityInstallInitStart()")
  }

  function sceUtilityStoreCheckoutShutdownStart() {
    ERROR_LOG("sceUtility", "UNIMPL sceUtilityStoreCheckoutShutdownStart()")
    return 0
  }

  function sceUtilityStoreCheckoutInitStart() {
    ERROR_LOG("sceUtility", "UNIMPL sceUtilityStoreCheckoutInitStart()")
    return 0
  }

  function sceUtilityStoreCheckoutUpdate() {
    ERROR_LOG("sceUtility", "UNIMPL sceUtilityStoreCheckoutUpdate()")
    return 0
  }

  function sceUtilityStoreCheckoutGetStatus() {
    ERROR_LOG("sceUtility", "UNIMPL sceUtilityStoreCheckoutGetStatus()")
    return 0
  }

  // We don't implement game sharing: a placeholder dialog runs the normal
  // lifecycle and reports that the user cancelled. Outside it, WRONG_TYPE is the
  // normal answer (a PSP gives it for any type other than the last one started),
  // and games like Sega Rally poll GetStatus every frame.
  function sceUtilityGameSharingShutdownStart() {
    return UtilityShutdownStart(UtilityDialogType_GAMESHARING)
  }

  function sceUtilityGameSharingInitStart(paramsPtr) {
    return UtilityInitStart(UtilityDialogType_GAMESHARING, paramsPtr)
  }

  function sceUtilityGameSharingUpdate(animSpeed) {
    return UtilityUpdate(UtilityDialogType_GAMESHARING, animSpeed)
  }

  function sceUtilityGameSharingGetStatus() {
    return UtilityGetStatus(UtilityDialogType_GAMESHARING)
  }

  // The HtmlViewer keeps its own state on a PSP: other dialogs don't make it busy
  // or change its type, and until one has been started its calls return WRONG_TYPE
  // (utility/dialog/htmlviewer).
  function sceUtilityHtmlViewerInitStart(paramsPtr) {
    return htmlViewerDialog.Init(paramsPtr)
  }

  function sceUtilityHtmlViewerShutdownStart() {
    if (!htmlViewerDialog.HasStarted()) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }
    return htmlViewerDialog.Shutdown(false)
  }

  function sceUtilityHtmlViewerUpdate(animSpeed) {
    if (!htmlViewerDialog.HasStarted()) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }
    return htmlViewerDialog.Update(animSpeed)
  }

  function sceUtilityHtmlViewerGetStatus() {
    if (!htmlViewerDialog.HasStarted()) {
      return SCE_ERROR_UTILITY_WRONG_TYPE
    }
    return htmlViewerDialog.GetStatus()
  }

  function sceUtilityLoadUsbModule(module) {
    WARN_LOG("sceUtility", "UNIMPL sceUtilityLoadUsbModule(%d)", module)
    return 0
  }

  function sceUtilityUnloadUsbModule(module) {
    WARN_LOG("sceUtility", "UNIMPL sceUtilityUnloadUsbModule(%d)", module)
    return 0
  }

  function Register_sceUtility() {
    RegisterHLEModule("sceUtility", [
      [0x1579a159, sceUtilityLoadNetModule, "sceUtilityLoadNetModule", "x", "x"],
      [0x64d50c56, sceUtilityUnloadNetModule, "sceUtilityUnloadNetModule", "x", "x"],
      [0xf88155f6, sceUtilityNetconfShutdownStart, "sceUtilityNetconfShutdownStart", "i", ""],
      [0x4db1e739, sceUtilityNetconfInitStart, "sceUtilityNetconfInitStart", "i", "x"],
      [0x91e70e35, sceUtilityNetconfUpdate, "sceUtilityNetconfUpdate", "i", "i"],
      [0x6332aa39, sceUtilityNetconfGetStatus, "sceUtilityNetconfGetStatus", "i", ""],
      [0x5eee6548, sceUtilityCheckNetParam, "sceUtilityCheckNetParam", "i", "i"],
      [0x434d4b3a, sceUtilityGetNetParam, "sceUtilityGetNetParam", "i", "iix"],
      [0x4fed24d8, sceUtilityGetNetParamLatestID, "sceUtilityGetNetParamLatestID", "i", "x"],
      [0x67af3428, sceUtilityMsgDialogShutdownStart, "sceUtilityMsgDialogShutdownStart", "i", ""],
      [0x2ad8e239, sceUtilityMsgDialogInitStart, "sceUtilityMsgDialogInitStart", "i", "x"],
      [0x95fc253b, sceUtilityMsgDialogUpdate, "sceUtilityMsgDialogUpdate", "i", "i"],
      [0x9a1c91d7, sceUtilityMsgDialogGetStatus, "sceUtilityMsgDialogGetStatus", "i", ""],
      [0x4928bd96, sceUtilityMsgDialogAbort, "sceUtilityMsgDialogAbort", "i", ""],
      [0x9790b33c, sceUtilitySavedataShutdownStart, "sceUtilitySavedataShutdownStart", "i", ""],
      [0x50c4cd57, sceUtilitySavedataInitStart, "sceUtilitySavedataInitStart", "i", "x"],
      [0xd4b95ffb, sceUtilitySavedataUpdate, "sceUtilitySavedataUpdate", "i", "i"],
      [0x8874dbe0, sceUtilitySavedataGetStatus, "sceUtilitySavedataGetStatus", "i", ""],
      [0x3dfaeba9, sceUtilityOskShutdownStart, "sceUtilityOskShutdownStart", "i", ""],
      [0xf6269b82, sceUtilityOskInitStart, "sceUtilityOskInitStart", "i", "x"],
      [0x4b85c861, sceUtilityOskUpdate, "sceUtilityOskUpdate", "i", "i"],
      [0xf3f76017, sceUtilityOskGetStatus, "sceUtilityOskGetStatus", "i", ""],
      [0x41e30674, sceUtilitySetSystemParamString, "sceUtilitySetSystemParamString", "x", "xx"],
      [0x45c18506, sceUtilitySetSystemParamInt, "sceUtilitySetSystemParamInt", "x", "xx"],
      [0x34b78343, sceUtilityGetSystemParamString, "sceUtilityGetSystemParamString", "x", "xxi"],
      [0xa5da2406, sceUtilityGetSystemParamInt, "sceUtilityGetSystemParamInt", "x", "xx"],
      [0xc492f751, sceUtilityGameSharingInitStart, "sceUtilityGameSharingInitStart", "i", "x"],
      [0xefc6f80f, sceUtilityGameSharingShutdownStart, "sceUtilityGameSharingShutdownStart", "i", ""],
      [0x7853182d, sceUtilityGameSharingUpdate, "sceUtilityGameSharingUpdate", "i", "i"],
      [0x946963f3, sceUtilityGameSharingGetStatus, "sceUtilityGameSharingGetStatus", "i", ""],
      [0x2995d020, null, "sceUtilitySavedataErrInitStart", "?", ""],
      [0xb62a4061, null, "sceUtilitySavedataErrShutdownStart", "?", ""],
      [0xed0fad38, null, "sceUtilitySavedataErrUpdate", "?", ""],
      [0x88bc7406, null, "sceUtilitySavedataErrGetStatus", "?", ""],
      [0xbda7d894, sceUtilityHtmlViewerGetStatus, "sceUtilityHtmlViewerGetStatus", "i", ""],
      [0xcdc3aa41, sceUtilityHtmlViewerInitStart, "sceUtilityHtmlViewerInitStart", "i", "x"],
      [0xf5ce1134, sceUtilityHtmlViewerShutdownStart, "sceUtilityHtmlViewerShutdownStart", "i", ""],
      [0x05afb9e4, sceUtilityHtmlViewerUpdate, "sceUtilityHtmlViewerUpdate", "i", "i"],
      [0x16a1a8d8, null, "sceUtilityAuthDialogGetStatus", "?", ""],
      [0x943cba46, null, "sceUtilityAuthDialogInitStart", "?", ""],
      [0x0f3eeaac, null, "sceUtilityAuthDialogShutdownStart", "?", ""],
      [0x147f7c85, null, "sceUtilityAuthDialogUpdate", "?", ""],
      [0xc629af26, sceUtilityLoadAvModule, "sceUtilityLoadAvModule", "x", "x"],
      [0xf7d8d092, sceUtilityUnloadAvModule, "sceUtilityUnloadAvModule", "x", "x"],
      [0x2a2b3de0, sceUtilityLoadModule, "sceUtilityLoadModule", "x", "x"],
      [0xe49bfe92, sceUtilityUnloadModule, "sceUtilityUnloadModule", "x", "x"],
      [0x0251b134, sceUtilityScreenshotInitStart, "sceUtilityScreenshotInitStart", "i", "x"],
      [0xf9e0008c, sceUtilityScreenshotShutdownStart, "sceUtilityScreenshotShutdownStart", "i", ""],
      [0xab083ea9, sceUtilityScreenshotUpdate, "sceUtilityScreenshotUpdate", "i", "i"],
      [0xd81957b7, sceUtilityScreenshotGetStatus, "sceUtilityScreenshotGetStatus", "i", ""],
      [0x86a03a27, sceUtilityScreenshotContStart, "sceUtilityScreenshotContStart", "i", "x"],
      [0x0d5bc6d2, sceUtilityLoadUsbModule, "sceUtilityLoadUsbModule", "x", "x"],
      [0xf64910f0, sceUtilityUnloadUsbModule, "sceUtilityUnloadUsbModule", "x", "x"],
      [0x24ac31eb, sceUtilityGamedataInstallInitStart, "sceUtilityGamedataInstallInitStart", "i", "x"],
      [0x32e32dcb, sceUtilityGamedataInstallShutdownStart, "sceUtilityGamedataInstallShutdownStart", "i", ""],
      [0x4aecd179, sceUtilityGamedataInstallUpdate, "sceUtilityGamedataInstallUpdate", "i", "i"],
      [0xb57e95d9, sceUtilityGamedataInstallGetStatus, "sceUtilityGamedataInstallGetStatus", "i", ""],
      [0x180f7b62, sceUtilityGamedataInstallAbort, "sceUtilityGamedataInstallAbort", "i", ""],
      [0x16d02af0, sceUtilityNpSigninInitStart, "sceUtilityNpSigninInitStart", "i", "x"],
      [0xe19c97d6, sceUtilityNpSigninShutdownStart, "sceUtilityNpSigninShutdownStart", "i", ""],
      [0xf3fbc572, sceUtilityNpSigninUpdate, "sceUtilityNpSigninUpdate", "i", "i"],
      [0x86abdb1b, sceUtilityNpSigninGetStatus, "sceUtilityNpSigninGetStatus", "i", ""],
      [0x1281da8e, sceUtilityInstallInitStart, "sceUtilityInstallInitStart", "v", "x"],
      [0x5ef1c24a, null, "sceUtilityInstallShutdownStart", "?", ""],
      [0xa03d29ba, null, "sceUtilityInstallUpdate", "?", ""],
      [0xc4700fa3, null, "sceUtilityInstallGetStatus", "?", ""],
      [0x54a5c62f, sceUtilityStoreCheckoutShutdownStart, "sceUtilityStoreCheckoutShutdownStart", "i", ""],
      [0xda97f1aa, sceUtilityStoreCheckoutInitStart, "sceUtilityStoreCheckoutInitStart", "i", "x"],
      [0xb8592d5f, sceUtilityStoreCheckoutUpdate, "sceUtilityStoreCheckoutUpdate", "i", "i"],
      [0x3aad51dc, sceUtilityStoreCheckoutGetStatus, "sceUtilityStoreCheckoutGetStatus", "i", ""],
      [0xd17a0573, null, "sceUtilityPS3ScanShutdownStart", "?", ""],
      [0x42071a83, null, "sceUtilityPS3ScanInitStart", "?", ""],
      [0xd852cdce, null, "sceUtilityPS3ScanUpdate", "?", ""],
      [0x89317c8f, null, "sceUtilityPS3ScanGetStatus", "?", ""],
      [0xe1bc175e, null, "sceUtility_E1BC175E", "?", ""],
      [0x43e521b7, null, "sceUtility_43E521B7", "?", ""],
      [0xdb4149ee, null, "sceUtility_DB4149EE", "?", ""],
      [0xcfe7c460, null, "sceUtility_CFE7C460", "?", ""],
      [0xc130d441, null, "sceUtilityPsnShutdownStart", "?", ""],
      [0xa7bb7c67, null, "sceUtilityPsnInitStart", "?", ""],
      [0x0940a1b9, null, "sceUtilityPsnUpdate", "?", ""],
      [0x094198b8, null, "sceUtilityPsnGetStatus", "?", ""],
      [0x9f313d14, null, "sceUtilityAutoConnectShutdownStart", "?", ""],
      [0x3a15cd0a, null, "sceUtilityAutoConnectInitStart", "?", ""],
      [0xd23665f4, null, "sceUtilityAutoConnectUpdate", "?", ""],
      [0xd4c2bd73, null, "sceUtilityAutoConnectGetStatus", "?", ""],
      [0x0e0c27af, null, "sceUtilityAutoConnectAbort", "?", ""],
      [0x06a48659, null, "sceUtilityRssSubscriberShutdownStart", "?", ""],
      [0x4b0a8fe5, null, "sceUtilityRssSubscriberInitStart", "?", ""],
      [0xa084e056, null, "sceUtilityRssSubscriberUpdate", "?", ""],
      [0x2b96173b, null, "sceUtilityRssSubscriberGetStatus", "?", ""],
      [0x149a7895, null, "sceUtilityDNASShutdownStart", "?", ""],
      [0xdde5389d, null, "sceUtilityDNASInitStart", "?", ""],
      [0x4a833ba4, null, "sceUtilityDNASUpdate", "?", ""],
      [0xa50e5b30, null, "sceUtilityDNASGetStatus", "?", ""],
      [0xe7b778d8, null, "sceUtilityRssReaderShutdownStart", "?", ""],
      [0x81c44706, null, "sceUtilityRssReaderInitStart", "?", ""],
      [0x6f56f9cf, null, "sceUtilityRssReaderUpdate", "?", ""],
      [0x8326ab05, null, "sceUtilityRssReaderGetStatus", "?", ""],
      [0xb0fb7ff5, null, "sceUtilityRssReaderContStart", "?", ""],
      [0xbc6b6296, null, "sceNetplayDialogShutdownStart", "?", ""],
      [0x3ad50ae7, null, "sceNetplayDialogInitStart", "?", ""],
      [0x417bed54, null, "sceNetplayDialogUpdate", "?", ""],
      [0xb6cee597, null, "sceNetplayDialogGetStatus", "?", ""],
      [0x28d35634, null, "sceUtility_28D35634", "?", ""],
      [0x70267adf, null, "sceUtility_70267ADF", "?", ""],
      [0xece1d3e5, null, "sceUtility_ECE1D3E5", "?", ""],
      [0xef3582b2, null, "sceUtility_EF3582B2", "?", ""],
      [0x05e242a1, null, "sceUtility_05e242a1", "?", ""],
      [0x644b513b, null, "sceUtility_644b513b", "?", ""],
      [0x043ebe3e, null, "sceUtility_043ebe3e", "?", ""],
      [0xc0de0001, UtilityFinishDialog, "__UtilityFinishDialog", "i", "i"],
      [0xc0de0002, UtilityWorkUs, "__UtilityWorkUs", "i", "i"],
      [0xc0de0003, UtilityInitDialog, "__UtilityInitDialog", "i", "i"],
    ])
  }
