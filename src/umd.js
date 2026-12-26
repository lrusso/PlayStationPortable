  // Core/HLE/sceUmd.cpp and DetectUmdDiscType of Core/Loaders.cpp: the UMD drive.
  // JS: the disc is the one that the emulator started with. Replacing, inserting
  // and ejecting discs are left out, since they belong to the UI.

  var PSP_UMD_INIT = 0x00
  var PSP_UMD_NOT_PRESENT = 0x01
  var PSP_UMD_PRESENT = 0x02
  var PSP_UMD_CHANGED = 0x04
  var PSP_UMD_NOT_READY = 0x08
  var PSP_UMD_READY = 0x10
  var PSP_UMD_READABLE = 0x20

  var PSP_UMD_TYPE_GAME = 0x10
  var PSP_UMD_TYPE_VIDEO = 0x20
  var PSP_UMD_TYPE_AUDIO = 0x40

  var MICRO_DELAY_ACTIVATE = 4000
  // Does not include PSP_UMD_CHANGED.
  var UMD_STAT_ALLOW_WAIT =
    PSP_UMD_NOT_PRESENT |
    PSP_UMD_PRESENT |
    PSP_UMD_NOT_READY |
    PSP_UMD_READY |
    PSP_UMD_READABLE

  var umdActivated = true
  var umdErrorStat = 0
  var driveCBId = 0
  var umdStatTimeoutEvent = -1
  var umdStatChangeEvent = -1
  var umdWaitingThreads = []
  // The deadlines in ticks of the waits that a callback interrupted, or 0.
  var umdPausedWaits = {}

  function __UmdInit() {
    umdStatTimeoutEvent = CoreTiming_RegisterEvent(
      "UmdTimeout",
      __UmdStatTimeout
    )
    umdStatChangeEvent = CoreTiming_RegisterEvent("UmdChange", __UmdStatChange)
    umdActivated = true
    umdErrorStat = 0
    driveCBId = 0
    umdWaitingThreads = []
    umdPausedWaits = {}
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_UMD,
      __UmdBeginCallback,
      __UmdEndCallback
    )
  }

  function __KernelUmdGetState() {
    // Most games seem to expect the disc to be ready early on, active or not.
    // It seems like the PSP sets this state when the disc is "ready".
    return (
      PSP_UMD_PRESENT | PSP_UMD_READY | (umdActivated ? PSP_UMD_READABLE : 0)
    )
  }

  // Wakes anyone waiting on the state.
  function UmdWakeThreads() {
    var waiting = []
    var threadID
    var i
    for (i = 0; i < umdWaitingThreads.length; ++i) {
      threadID = umdWaitingThreads[i]
      if (HLEKernel_VerifyWait(threadID, WAITTYPE_UMD, 1)) {
        if ((__KernelGetWaitValue(threadID) & __KernelUmdGetState()) === 0) {
          // Only if they are still waiting do we keep them in the list.
          waiting.push(threadID)
        } else {
          __KernelResumeThreadFromWait(threadID, 0)
        }
      }
    }
    umdWaitingThreads = waiting
  }

  function __UmdStatChange(userdata) {
    umdActivated = userdata !== 0
    UmdWakeThreads()
  }

  function __KernelUmdActivate() {
    var notifyArg = PSP_UMD_PRESENT | PSP_UMD_READABLE
    // PSP_UMD_READY will be returned when sceKernelGetCompiledSdkVersion() != 0
    if (sceKernelGetCompiledSdkVersion() !== 0) {
      notifyArg |= PSP_UMD_READY
    }
    if (driveCBId !== 0) {
      __KernelNotifyCallback(driveCBId, notifyArg)
    }
    // Don't activate immediately, take time to "spin up."
    CoreTiming_RemoveEvent(umdStatChangeEvent)
    CoreTiming_ScheduleEvent(
      usToCycles(MICRO_DELAY_ACTIVATE),
      umdStatChangeEvent,
      1
    )
  }

  function __KernelUmdDeactivate() {
    if (driveCBId !== 0) {
      __KernelNotifyCallback(driveCBId, PSP_UMD_PRESENT | PSP_UMD_READY)
    }
    CoreTiming_RemoveEvent(umdStatChangeEvent)
    __UmdStatChange(0)
  }

  function __UmdBeginCallback(threadID, prevCallbackId) {
    var pauseKey = prevCallbackId === 0 ? threadID : prevCallbackId
    var cyclesLeft
    if (!HLEKernel_VerifyWait(threadID, WAITTYPE_UMD, 1)) {
      WARN_LOG(
        "sceIo",
        "sceUmdWaitDriveStatCB: beginning callback with bad wait id?"
      )
      return
    }
    // Shouldn't happen: each nesting level pauses under its own key.
    if (umdPausedWaits[pauseKey] !== undefined) {
      return
    }
    cyclesLeft = CoreTiming_UnscheduleEvent(umdStatTimeoutEvent, threadID)
    umdPausedWaits[pauseKey] =
      cyclesLeft !== 0 ? CoreTiming_GetTicks() + cyclesLeft : 0
    HLEKernel_RemoveWaitingThread(umdWaitingThreads, threadID)
  }

  function __UmdEndCallback(threadID, prevCallbackId) {
    var pauseKey = prevCallbackId === 0 ? threadID : prevCallbackId
    var stat = __KernelGetWaitValue(threadID)
    var waitDeadline = umdPausedWaits[pauseKey]
    var cyclesLeft
    if (waitDeadline === undefined) {
      WARN_LOG("sceIo", "__UmdEndCallback(): UMD paused wait missing")
      __KernelResumeThreadFromWait(threadID, 0)
      return
    }
    delete umdPausedWaits[pauseKey]

    if ((stat & __KernelUmdGetState()) !== 0) {
      __KernelResumeThreadFromWait(threadID, 0)
      return
    }
    cyclesLeft = waitDeadline - CoreTiming_GetTicks()
    if (cyclesLeft < 0 && waitDeadline !== 0) {
      __KernelResumeThreadFromWait(threadID, SCE_KERNEL_ERROR_WAIT_TIMEOUT)
      return
    }
    // A deadline of 0 means the wait has no timeout.
    if (waitDeadline !== 0) {
      CoreTiming_ScheduleEvent(
        cyclesLeft,
        umdStatTimeoutEvent,
        __KernelGetCurThread()
      )
    }
    umdWaitingThreads.push(threadID)
  }

  function sceUmdCheckMedium() {
    return 1 // non-zero: disc in drive
  }

  function sceUmdGetDiscInfo(infoAddr) {
    var type
    // A user mode caller can't pass a kernel address. (mediaman.prx checks these
    // with k1.)
    if (
      !Memory_IsValidRange(infoAddr, 8) ||
      infoAddr >>> 31 ||
      Memory_Read_U32(infoAddr) !== 8
    ) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    // Games see a game disc, whatever else is on it.
    type = __UmdDiscType()
    Memory_Write_U32(
      type & PSP_UMD_TYPE_GAME || type === 0 ? PSP_UMD_TYPE_GAME : type,
      infoAddr + 4
    )
    return 0
  }

  function sceUmdActivate(mode, namePtr) {
    var name
    if (mode < 1 || mode > 2) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    name = namePtr >>> 31 ? null : Memory_GetString(namePtr, 7)
    if (name !== "disc0:") {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    __KernelUmdActivate()
    return 0
  }

  function sceUmdDeactivate(mode, namePtr) {
    // Why 18?  No idea.
    // Unlike sceUmdActivate(), the name isn't compared, and only mode 2 requires
    // one.
    if (mode > 18 || (mode === 2 && namePtr === 0) || namePtr >>> 31) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    __KernelUmdDeactivate()
    return 0
  }

  function sceUmdRegisterUMDCallBack(cbId) {
    if (!kernelObjects.Get(cbId, SCE_KERNEL_TMID_Callback)) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    // There's only ever one.
    driveCBId = cbId
    return 0
  }

  function sceUmdUnRegisterUMDCallBack(cbId) {
    if (cbId !== driveCBId) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    driveCBId = 0
    return sceKernelGetCompiledSdkVersion() > 0x3000000 ? 0 : cbId
  }

  function sceUmdGetDriveStat() {
    return __KernelUmdGetState()
  }

  function __UmdStatTimeout(threadID) {
    // Assuming it's still waiting.
    if (__KernelGetWaitID(threadID, WAITTYPE_UMD) === 1) {
      __KernelResumeThreadFromWait(threadID, SCE_KERNEL_ERROR_WAIT_TIMEOUT)
    }
    HLEKernel_RemoveWaitingThread(umdWaitingThreads, threadID)
  }

  // The firmware waits on an event flag holding the drive state (mediaman.prx),
  // and passes no timeout at all for 0, so that waits forever.
  function __UmdWaitStat(timeout, callbacks) {
    if (timeout === 0) {
      return
    }
    // Measured on hardware. Oddly, the CB version doesn't have the shortest step.
    if (timeout <= 1 && !callbacks) {
      timeout = 25
    } else if (timeout <= 209) {
      timeout = 240
    }
    CoreTiming_ScheduleEvent(
      usToCycles(timeout | 0),
      umdStatTimeoutEvent,
      __KernelGetCurThread()
    )
  }

  // What the three wait functions check first: an error or 0.
  function umd_checkWait(stat) {
    if ((stat & UMD_STAT_ALLOW_WAIT) === 0) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    if (__IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    hleEatCycles(520)
    return 0
  }

  function umd_wait(stat, timeout, callbacks, reason) {
    __UmdWaitStat(timeout, callbacks)
    umdWaitingThreads.push(__KernelGetCurThread())
    __KernelWaitCurThread(WAITTYPE_UMD, 1, stat, 0, callbacks, reason)
  }

  function sceUmdWaitDriveStat(stat) {
    var error = umd_checkWait(stat)
    if (error === 0 && (stat & __KernelUmdGetState()) === 0) {
      umd_wait(stat, 0, false, "umd stat waited")
    }
    return error
  }

  function sceUmdWaitDriveStatWithTimer(stat, timeout) {
    var error = umd_checkWait(stat)
    if (error !== 0) {
      return error
    }
    if ((stat & __KernelUmdGetState()) === 0) {
      umd_wait(stat, timeout, false, "umd stat waited with timer")
    } else {
      hleReSchedule("umd stat checked")
    }
    return 0
  }

  function sceUmdWaitDriveStatCB(stat, timeout) {
    var error = umd_checkWait(stat)
    if (error !== 0) {
      return error
    }
    hleCheckCurrentCallbacks()
    if ((stat & __KernelUmdGetState()) === 0) {
      umd_wait(stat, timeout, true, "umd stat waited")
    } else {
      hleReSchedule("umd stat waited")
    }
    return 0
  }

  function sceUmdCancelWaitDriveStat() {
    var i
    for (i = 0; i < umdWaitingThreads.length; ++i) {
      CoreTiming_UnscheduleEvent(umdStatTimeoutEvent, umdWaitingThreads[i])
      HLEKernel_ResumeFromWait(
        umdWaitingThreads[i],
        WAITTYPE_UMD,
        1,
        SCE_KERNEL_ERROR_WAIT_CANCEL
      )
    }
    umdWaitingThreads = []
    return 0
  }

  function sceUmdGetErrorStat() {
    return umdErrorStat
  }

  // What is on a disc (PSP_UMD_TYPE_* bits). root is like "disc0:".
  function DetectUmdDiscType(root) {
    var type = 0
    var data = null
    var fields
    function exists(path) {
      return pspFileSystem_GetFileInfo(root + path).exists
    }
    // Pressed discs carry UMD_DATA.BIN, "ULUS-10041|06B7CAAD47576766|0001|G",
    // whose fourth field lists the content: G for a game, V for video, A for
    // audio. The EUR Video Demo Disc says GVA.
    if (exists("/UMD_DATA.BIN")) {
      data = pspFileSystem_ReadEntireFile(root + "/UMD_DATA.BIN", true)
    }
    if (data) {
      fields = utf8Decode(data, 0, Math.min(data.length, 128)).split("|")
      if (fields.length >= 4) {
        type =
          (fields[3].indexOf("G") >= 0 ? PSP_UMD_TYPE_GAME : 0) |
          (fields[3].indexOf("V") >= 0 ? PSP_UMD_TYPE_VIDEO : 0) |
          (fields[3].indexOf("A") >= 0 ? PSP_UMD_TYPE_AUDIO : 0)
      }
    }
    if (type === 0) {
      // Homebrew and patched images often have no UMD_DATA.BIN.
      type =
        (exists("/PSP_GAME") ? PSP_UMD_TYPE_GAME : 0) |
        (exists("/UMD_VIDEO") ? PSP_UMD_TYPE_VIDEO : 0) |
        (exists("/UMD_AUDIO") ? PSP_UMD_TYPE_AUDIO : 0)
    }
    // Some video discs have a PSP_GAME holding nothing but a firmware update
    // (SYSDIR/UPDATE).
    if (
      type & PSP_UMD_TYPE_GAME &&
      (type & ~PSP_UMD_TYPE_GAME) !== 0 &&
      !exists("/PSP_GAME/SYSDIR/EBOOT.BIN")
    ) {
      type &= ~PSP_UMD_TYPE_GAME
    }
    return type
  }

  function __UmdDiscType() {
    // A loose game directory or an ISO without the usual layout still boots as a
    // game.
    return DetectUmdDiscType("disc0:") || PSP_UMD_TYPE_GAME
  }

  // Changing discs is up to the UI in the C++: these are only accepted.
  function sceUmdReplaceProhibit() {
    return 0
  }

  function sceUmdReplacePermit() {
    return 0
  }

  function Register_sceUmdUser() {
    RegisterHLEModule("sceUmdUser", [
      [0xc6183d47, sceUmdActivate, "sceUmdActivate", "i", "xx"],
      [0x6b4a146c, sceUmdGetDriveStat, "sceUmdGetDriveStat", "x", ""],
      [0x46ebb729, sceUmdCheckMedium, "sceUmdCheckMedium", "i", ""],
      [0xe83742ba, sceUmdDeactivate, "sceUmdDeactivate", "i", "xx"],
      [0x8ef08fce, sceUmdWaitDriveStat, "sceUmdWaitDriveStat", "i", "x"],
      [0x56202973, sceUmdWaitDriveStatWithTimer, "sceUmdWaitDriveStatWithTimer", "i", "xx"],
      [0x4a9e5e29, sceUmdWaitDriveStatCB, "sceUmdWaitDriveStatCB", "i", "xx"],
      [0x6af9b50a, sceUmdCancelWaitDriveStat, "sceUmdCancelWaitDriveStat", "x", ""],
      [0x20628e6f, sceUmdGetErrorStat, "sceUmdGetErrorStat", "x", ""],
      [0x340b7686, sceUmdGetDiscInfo, "sceUmdGetDiscInfo", "x", "x"],
      [0xaee7404d, sceUmdRegisterUMDCallBack, "sceUmdRegisterUMDCallBack", "x", "i"],
      [0xbd2bde07, sceUmdUnRegisterUMDCallBack, "sceUmdUnRegisterUMDCallBack", "i", "i"],
      [0x87533940, sceUmdReplaceProhibit, "sceUmdReplaceProhibit", "x", ""],
      [0xcbe9f02a, sceUmdReplacePermit, "sceUmdReplacePermit", "x", ""],
      [0x14c6c45c, null, "sceUmdUnuseUMDInMsUsbWlan", "v", ""],
      [0xb103fa38, null, "sceUmdUseUMDInMsUsbWlan", "v", ""],
      [0x1a2485d2, null, "sceUmdUseUMDDetectIntr", "v", ""],
      [0x3ba4ec53, null, "sceUmdUnuseUMDDetectIntr", "v", ""],
    ])
  }
