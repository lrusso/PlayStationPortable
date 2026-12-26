  // Core/HLE/sceKernel.cpp: starts and stops the parts of the system, the tables
  // of ThreadManForUser and LoadExecForUser, and the functions for the caches.
  //
  // JS: the kernel objects are in kernelobjects.js. What only the XMB and PS1
  // games use is left out.

  var kernelRunning = false
  var g_GPOBits = 0 // the LEDs of a development kit
  var g_GPIBits = 0 // its switches

  function __KernelInit() {
    if (kernelRunning) {
      ERROR_LOG("sceKernel", "Can't init kernel when kernel is running")
      return
    }
    INFO_LOG("sceKernel", "Initializing kernel...")
    if (typeof __KernelTimeInit === "function") {
      __KernelTimeInit()
    }
    if (typeof __InterruptsInit === "function") {
      __InterruptsInit()
    }
    if (typeof __KernelMemoryInit === "function") {
      __KernelMemoryInit()
    }
    if (typeof __KernelThreadingInit === "function") {
      __KernelThreadingInit()
    }
    if (typeof __KernelAlarmInit === "function") {
      __KernelAlarmInit()
    }
    if (typeof __KernelVTimerInit === "function") {
      __KernelVTimerInit()
    }
    if (typeof __KernelEventFlagInit === "function") {
      __KernelEventFlagInit()
    }
    if (typeof __KernelMbxInit === "function") {
      __KernelMbxInit()
    }
    if (typeof __KernelMutexInit === "function") {
      __KernelMutexInit()
    }
    if (typeof __KernelSemaInit === "function") {
      __KernelSemaInit()
    }
    if (typeof __KernelMsgPipeInit === "function") {
      __KernelMsgPipeInit()
    }
    if (typeof __IoInit === "function") {
      __IoInit()
    }
    if (typeof __JpegInit === "function") {
      __JpegInit()
    }
    if (typeof __AudioInit === "function") {
      __AudioInit()
    }
    if (typeof __Mp3Init === "function") {
      __Mp3Init()
    }
    if (typeof __SasInit === "function") {
      __SasInit()
    }
    if (typeof __AtracInit === "function") {
      __AtracInit()
    }
    if (typeof __CccInit === "function") {
      __CccInit()
    }
    if (typeof __DisplayInit === "function") {
      __DisplayInit()
    }
    if (typeof __GeInit === "function") {
      __GeInit()
    }
    if (typeof __PowerInit === "function") {
      __PowerInit()
    }
    if (typeof __UtilityInit === "function") {
      __UtilityInit()
    }
    if (typeof __UmdInit === "function") {
      __UmdInit()
    }
    if (typeof __MpegBaseInit === "function") {
      __MpegBaseInit()
    }
    if (typeof __MpegInit === "function") {
      __MpegInit()
    }
    if (typeof __PsmfInit === "function") {
      __PsmfInit()
    }
    if (typeof __CtrlInit === "function") {
      __CtrlInit()
    }
    if (typeof __RtcInit === "function") {
      __RtcInit()
    }
    if (typeof __SslInit === "function") {
      __SslInit()
    }
    if (typeof __ImposeInit === "function") {
      __ImposeInit()
    }
    if (typeof __UsbInit === "function") {
      __UsbInit()
    }
    if (typeof __FontInit === "function") {
      __FontInit()
    }
    if (typeof __NetInit === "function") {
      __NetInit()
    }
    if (typeof __NetAdhocInit === "function") {
      __NetAdhocInit()
    }
    if (typeof __NetAdhocMatchingInit === "function") {
      __NetAdhocMatchingInit()
    }
    if (typeof __VaudioInit === "function") {
      __VaudioInit()
    }
    if (typeof __HeapInit === "function") {
      __HeapInit()
    }
    if (typeof __DmacInit === "function") {
      __DmacInit()
    }
    if (typeof __AudioCodecInit === "function") {
      __AudioCodecInit()
    }
    if (typeof __VideocodecInit === "function") {
      __VideocodecInit()
    }
    if (typeof __VideoPmpInit === "function") {
      __VideoPmpInit()
    }
    if (typeof __UsbGpsInit === "function") {
      __UsbGpsInit()
    }
    if (typeof __UsbCamInit === "function") {
      __UsbCamInit()
    }
    if (typeof __UsbMicInit === "function") {
      __UsbMicInit()
    }
    if (typeof __OpenPSIDInit === "function") {
      __OpenPSIDInit()
    }
    if (typeof __HttpInit === "function") {
      __HttpInit()
    }
    if (typeof __NpInit === "function") {
      __NpInit()
    }
    if (typeof __RegInit === "function") {
      __RegInit()
    }
    if (typeof __NpDrmInit === "function") {
      __NpDrmInit()
    }
    if (typeof __PPGeInit === "function") {
      __PPGeInit()
    }
    kernelRunning = true
    g_GPOBits = 0
  }

  function __KernelShutdown() {
    if (!kernelRunning) {
      return
    }
    INFO_LOG("sceKernel", "Shutting down kernel")
    kernelObjects.Clear()
    if (typeof __RegShutdown === "function") {
      __RegShutdown()
    }
    if (typeof __HttpShutdown === "function") {
      __HttpShutdown()
    }
    if (typeof __OpenPSIDShutdown === "function") {
      __OpenPSIDShutdown()
    }
    if (typeof __UsbCamShutdown === "function") {
      __UsbCamShutdown()
    }
    if (typeof __UsbMicShutdown === "function") {
      __UsbMicShutdown()
    }
    if (typeof __UsbGpsShutdown === "function") {
      __UsbGpsShutdown()
    }
    if (typeof __AudioCodecShutdown === "function") {
      __AudioCodecShutdown()
    }
    if (typeof __VideocodecShutdown === "function") {
      __VideocodecShutdown()
    }
    if (typeof __VideoPmpShutdown === "function") {
      __VideoPmpShutdown()
    }
    if (typeof __AACShutdown === "function") {
      __AACShutdown()
    }
    if (typeof __NetAdhocShutdown === "function") {
      __NetAdhocShutdown()
    }
    if (typeof __NetAdhocMatchingShutdown === "function") {
      __NetAdhocMatchingShutdown()
    }
    if (typeof __NetShutdown === "function") {
      __NetShutdown()
    }
    if (typeof __FontShutdown === "function") {
      __FontShutdown()
    }
    if (typeof __Mp3Shutdown === "function") {
      __Mp3Shutdown()
    }
    if (typeof __MpegShutdown === "function") {
      __MpegShutdown()
    }
    if (typeof __MpegBaseShutdown === "function") {
      __MpegBaseShutdown()
    }
    if (typeof __PsmfShutdown === "function") {
      __PsmfShutdown()
    }
    if (typeof __PPGeShutdown === "function") {
      __PPGeShutdown()
    }
    if (typeof __CtrlShutdown === "function") {
      __CtrlShutdown()
    }
    if (typeof __UtilityShutdown === "function") {
      __UtilityShutdown()
    }
    if (typeof __GeShutdown === "function") {
      __GeShutdown()
    }
    if (typeof __SasShutdown === "function") {
      __SasShutdown()
    }
    if (typeof __DisplayShutdown === "function") {
      __DisplayShutdown()
    }
    if (typeof __AtracShutdown === "function") {
      __AtracShutdown()
    }
    if (typeof __AudioShutdown === "function") {
      __AudioShutdown()
    }
    if (typeof __IoShutdown === "function") {
      __IoShutdown()
    }
    if (typeof __HeapShutdown === "function") {
      __HeapShutdown()
    }
    if (typeof __KernelMutexShutdown === "function") {
      __KernelMutexShutdown()
    }
    if (typeof __KernelThreadingShutdown === "function") {
      __KernelThreadingShutdown()
    }
    if (typeof __KernelMemoryShutdown === "function") {
      __KernelMemoryShutdown()
    }
    if (typeof __InterruptsShutdown === "function") {
      __InterruptsShutdown()
    }
    if (typeof __KernelModuleShutdown === "function") {
      __KernelModuleShutdown()
    }
    CoreTiming_ClearPendingEvents()
    CoreTiming_UnregisterAllEvents()
    kernelRunning = false
  }

  function __KernelIsRunning() {
    return kernelRunning
  }

  function sceKernelExitGame() {
    INFO_LOG("sceKernel", "sceKernelExitGame")
    __KernelSwitchOffThread("game exited")
    Core_Stop()
  }

  function sceKernelExitGameWithStatus() {
    INFO_LOG("sceKernel", "sceKernelExitGameWithStatus")
    __KernelSwitchOffThread("game exited")
    Core_Stop()
  }

  function sceKernelDevkitVersion() {
    var version = g_Config.iFirmwareVersion
    var major = Math.floor(version / 100)
    var minor = Math.floor(version / 10) % 10
    var revision = version % 10
    return (major << 24) | (minor << 16) | (revision << 8) | 0x10
  }

  function sceKernelRegisterKprintfHandler() {
    return 0
  }

  function sceKernelRegisterDefaultExceptionHandler() {
    return 0
  }

  function sceKernelSetGPO(ledBits) {
    g_GPOBits = ledBits
  }

  function sceKernelGetGPI() {
    // Always 0 on the PSPs that were sold.
    return g_GPIBits
  }

  function sceKernelDcacheInvalidateRange(addr, size) {
    if (size < 0 || ((addr + size) | 0) < 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    if (size > 0) {
      if (addr % 64 !== 0 || size % 64 !== 0) {
        return SCE_KERNEL_ERROR_CACHE_ALIGNMENT
      }
      if (addr !== 0) {
        gpu_InvalidateCache(addr, size, GPU_INVALIDATE_HINT)
      }
    }
    hleEatCycles(190)
    return 0
  }

  function sceKernelIcacheInvalidateRange(addr, size) {
    if (size !== 0) {
      mips_InvalidateICacheRange(addr, size)
      Core_ReenterDispatcher()
    }
    return 0
  }

  function sceKernelDcacheWritebackAll() {
    // Some games use this a lot: the texture cache is not thrown away.
    gpu_InvalidateCache(0, -1, GPU_INVALIDATE_ALL)
    hleEatCycles(3524)
    hleReSchedule("dcache writeback all")
    return 0
  }

  function sceKernelDcacheWritebackRange(addr, size) {
    if (size < 0) {
      return SCE_KERNEL_ERROR_INVALID_SIZE
    }
    if (size > 0 && addr !== 0) {
      gpu_InvalidateCache(addr, size, GPU_INVALIDATE_HINT)
    }
    hleEatCycles(165)
    return 0
  }

  function sceKernelDcacheWritebackInvalidateRange(addr, size) {
    return sceKernelDcacheWritebackRange(addr, size)
  }

  function sceKernelDcacheWritebackInvalidateAll() {
    gpu_InvalidateCache(0, -1, GPU_INVALIDATE_ALL)
    hleEatCycles(1165)
    hleReSchedule("dcache invalidate all")
    return 0
  }

  function sceKernelIcacheInvalidateAll() {
    mips_InvalidateICacheRange(0, 0x3fffffff)
    Core_ReenterDispatcher()
    return 0
  }

  function sceKernelIcacheClearAll() {
    return sceKernelIcacheInvalidateAll()
  }

  function sceKernelReferSystemStatus(statusPtr) {
    // SystemStatus: size, status and 5 counters
    if (Memory_IsValidRange(statusPtr, 28)) {
      Memory_Memset(statusPtr, 0, 28)
      Memory_Write_U32(28, statusPtr)
    }
    return 0
  }

  // On a PSP it returns null in some 140 cycles.
  function sceKernelReferThreadProfiler() {
    hleEatCycles(140)
    return 0
  }

  function sceKernelReferGlobalProfiler() {
    hleEatCycles(140)
    return 0
  }

  // The type picks one of the kernel's preset stack sizes. This is enough for
  // any of them.
  function sceKernelExtendKernelStack(type, cb, arg) {
    return sceKernelExtendThreadStack(0x4000, cb, arg)
  }

  function sceKernelExitVSH() {
    INFO_LOG("sceKernel", "sceKernelExitVSH")
    __KernelSwitchOffThread("VSH exited")
    Core_Stop()
    return 0
  }

  // Raw deflate, as the kernel's ISO drivers use for CSO blocks. The final
  // block ends the input. nextAddr gets the address after it.
  function sceKernelDeflateDecompress(destAddr, destSize, srcAddr, nextAddr) {
    var info = { consumed: 0 }
    var out
    if (
      !Memory_IsValidRange(destAddr, destSize) ||
      !Memory_IsValidAddress(srcAddr)
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    if (nextAddr && !Memory_IsValidRange(nextAddr, 4)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    out = inflateRaw(
      Memory_GetBytes(srcAddr, Memory_ValidSize(srcAddr, g_MemorySize)),
      destSize,
      info
    )
    if (!out) {
      return SCE_KERNEL_ERROR_ERROR
    }
    Memory_MemcpyFrom(destAddr, out)
    if (nextAddr) {
      Memory_Write_U32(srcAddr + info.consumed, nextAddr)
    }
    return out.length
  }

  function sceKernelBootFrom() {
    return 0x20 // PSP_BOOT_DISC
  }

  // The key configuration. Also known as sceKernelInitKeyConfig.
  function sceKernelApplicationType() {
    return 0x200 // PSP_INIT_KEYCONFIG_GAME
  }

  function sceKernelGetChunk() {
    return -1
  }

  function InitForKernel_9D33A110() {
    return 0
  }

  function Register_ThreadManForUser() {
    RegisterHLEModule("ThreadManForUser", ThreadManForUser_table())
  }

  function ThreadManForUser_table() {
    return [
      [0x55c20a00, sceKernelCreateEventFlag, "sceKernelCreateEventFlag", "i", "sxxx"],
      [0x812346e4, sceKernelClearEventFlag, "sceKernelClearEventFlag", "x", "ix"],
      [0xef9e4c70, sceKernelDeleteEventFlag, "sceKernelDeleteEventFlag", "x", "i"],
      [0x1fb15a32, sceKernelSetEventFlag, "sceKernelSetEventFlag", "x", "ix"],
      [0x402fcf22, sceKernelWaitEventFlag, "sceKernelWaitEventFlag", "i", "ixxpp", HLE_NOT_IN_INTERRUPT],
      [0x328c546a, sceKernelWaitEventFlagCB, "sceKernelWaitEventFlagCB", "i", "ixxpp", HLE_NOT_IN_INTERRUPT],
      [0x30fd48f0, sceKernelPollEventFlag, "sceKernelPollEventFlag", "i", "ixxp"],
      [0xcd203292, sceKernelCancelEventFlag, "sceKernelCancelEventFlag", "x", "ixp"],
      [0xa66b0120, sceKernelReferEventFlagStatus, "sceKernelReferEventFlagStatus", "x", "ix"],
      [0x8ffdf9a2, sceKernelCancelSema, "sceKernelCancelSema", "i", "iix"],
      [0xd6da4ba1, sceKernelCreateSema, "sceKernelCreateSema", "i", "sxiip"],
      [0x28b6489c, sceKernelDeleteSema, "sceKernelDeleteSema", "i", "i"],
      [0x58b1f937, sceKernelPollSema, "sceKernelPollSema", "i", "ii"],
      [0xbc6febc5, sceKernelReferSemaStatus, "sceKernelReferSemaStatus", "i", "ip"],
      [0x3f53e640, sceKernelSignalSema, "sceKernelSignalSema", "i", "ii"],
      [0x4e3a1105, sceKernelWaitSema, "sceKernelWaitSema", "i", "iix", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0x6d212bac, sceKernelWaitSemaCB, "sceKernelWaitSemaCB", "i", "iix", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0x60107536, sceKernelDeleteLwMutex, "sceKernelDeleteLwMutex", "i", "x"],
      [0x19cff145, sceKernelCreateLwMutex, "sceKernelCreateLwMutex", "i", "xsxix"],
      [0x4c145944, sceKernelReferLwMutexStatusByID, "sceKernelReferLwMutexStatusByID", "i", "ip"],
      [0xf8170fbe, sceKernelDeleteMutex, "sceKernelDeleteMutex", "i", "i"],
      [0xb011b11f, sceKernelLockMutex, "sceKernelLockMutex", "i", "iix", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0x5bf4dd27, sceKernelLockMutexCB, "sceKernelLockMutexCB", "i", "iix", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0x6b30100f, sceKernelUnlockMutex, "sceKernelUnlockMutex", "i", "ii"],
      [0xb7d098c6, sceKernelCreateMutex, "sceKernelCreateMutex", "i", "sxip"],
      [0x0ddcd2c9, sceKernelTryLockMutex, "sceKernelTryLockMutex", "i", "ii"],
      [0xa9c2cb9a, sceKernelReferMutexStatus, "sceKernelReferMutexStatus", "i", "ip"],
      [0x87d9223c, sceKernelCancelMutex, "sceKernelCancelMutex", "i", "iix"],
      [0xfccfad26, sceKernelCancelWakeupThread, "sceKernelCancelWakeupThread", "i", "i"],
      [0x1af94d03, null, "sceKernelDonateWakeupThread"],
      [0xea748e31, sceKernelChangeCurrentThreadAttr, "sceKernelChangeCurrentThreadAttr", "i", "xx"],
      [0x71bc9871, sceKernelChangeThreadPriority, "sceKernelChangeThreadPriority", "i", "ii"],
      [0x446d8de6, sceKernelCreateThread, "sceKernelCreateThread", "i", "sxxixx", HLE_NOT_IN_INTERRUPT],
      [0x9fa03cd3, sceKernelDeleteThread, "sceKernelDeleteThread", "i", "i"],
      [0xbd123d9e, sceKernelDelaySysClockThread, "sceKernelDelaySysClockThread", "i", "p", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0x1181e963, sceKernelDelaySysClockThreadCB, "sceKernelDelaySysClockThreadCB", "i", "p", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0xceadeb47, sceKernelDelayThread, "sceKernelDelayThread", "i", "x", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0x68da9e36, sceKernelDelayThreadCB, "sceKernelDelayThreadCB", "i", "x", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0xaa73c935, sceKernelExitThread, "sceKernelExitThread", "i", "i"],
      [0x809ce29b, sceKernelExitDeleteThread, "sceKernelExitDeleteThread", "i", "i"],
      [0x94aa61ee, sceKernelGetThreadCurrentPriority, "sceKernelGetThreadCurrentPriority", "i", ""],
      [0x293b45b8, sceKernelGetThreadId, "sceKernelGetThreadId", "i", "", HLE_NOT_IN_INTERRUPT],
      [0x3b183e26, sceKernelGetThreadExitStatus, "sceKernelGetThreadExitStatus", "i", "i"],
      [0x52089ca1, sceKernelGetThreadStackFreeSize, "sceKernelGetThreadStackFreeSize", "i", "i"],
      [0xffc36a14, sceKernelReferThreadRunStatus, "sceKernelReferThreadRunStatus", "x", "xx"],
      [0x17c1684e, sceKernelReferThreadStatus, "sceKernelReferThreadStatus", "x", "xp"],
      [0x2c34e053, sceKernelReleaseWaitThread, "sceKernelReleaseWaitThread", "i", "i"],
      [0x75156e8f, sceKernelResumeThread, "sceKernelResumeThread", "i", "i"],
      [0x3ad58b8c, sceKernelSuspendDispatchThread, "sceKernelSuspendDispatchThread", "x", "", HLE_NOT_IN_INTERRUPT],
      [0x27e22ec2, sceKernelResumeDispatchThread, "sceKernelResumeDispatchThread", "x", "x", HLE_NOT_IN_INTERRUPT],
      [0x912354a7, sceKernelRotateThreadReadyQueue, "sceKernelRotateThreadReadyQueue", "i", "i"],
      [0x9ace131e, sceKernelSleepThread, "sceKernelSleepThread", "i", "", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0x82826f70, sceKernelSleepThreadCB, "sceKernelSleepThreadCB", "i", "", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0xf475845d, sceKernelStartThread, "sceKernelStartThread", "i", "iix", HLE_NOT_IN_INTERRUPT],
      [0x9944f31f, sceKernelSuspendThread, "sceKernelSuspendThread", "i", "i"],
      [0x616403ba, sceKernelTerminateThread, "sceKernelTerminateThread", "i", "i"],
      [0x383f7bcc, sceKernelTerminateDeleteThread, "sceKernelTerminateDeleteThread", "i", "i"],
      [0x840e8133, sceKernelWaitThreadEndCB, "sceKernelWaitThreadEndCB", "i", "ix"],
      [0xd13bde95, sceKernelCheckThreadStack, "sceKernelCheckThreadStack", "i", ""],
      [0x94416130, sceKernelGetThreadmanIdList, "sceKernelGetThreadmanIdList", "x", "xxxx"],
      [0x57cf62dd, sceKernelGetThreadmanIdType, "sceKernelGetThreadmanIdType", "x", "x"],
      [0xbc80ec7c, sceKernelExtendThreadStack, "sceKernelExtendThreadStack", "x", "xxx"],
      [0x82bc5777, sceKernelGetSystemTimeWide, "sceKernelGetSystemTimeWide", "X", ""],
      [0xdb738f35, sceKernelGetSystemTime, "sceKernelGetSystemTime", "i", "x"],
      [0x369ed59d, sceKernelGetSystemTimeLow, "sceKernelGetSystemTimeLow", "x", ""],
      [0x8218b4dd, sceKernelReferGlobalProfiler, "sceKernelReferGlobalProfiler", "i", ""],
      [0x627e6f3a, sceKernelReferSystemStatus, "sceKernelReferSystemStatus", "i", "x"],
      [0x64d4540e, sceKernelReferThreadProfiler, "sceKernelReferThreadProfiler", "x", ""],
      [0x6652b8ca, sceKernelSetAlarm, "sceKernelSetAlarm", "i", "xxx"],
      [0xb2c25152, sceKernelSetSysClockAlarm, "sceKernelSetSysClockAlarm", "i", "xxx"],
      [0x7e65b999, sceKernelCancelAlarm, "sceKernelCancelAlarm", "i", "i"],
      [0xdaa3f564, sceKernelReferAlarmStatus, "sceKernelReferAlarmStatus", "i", "ix"],
      [0xba6b92e2, sceKernelSysClock2USec, "sceKernelSysClock2USec", "i", "xxx"],
      [0x110dec9a, sceKernelUSec2SysClock, "sceKernelUSec2SysClock", "i", "xx"],
      [0xc8cd158c, sceKernelUSec2SysClockWide, "sceKernelUSec2SysClockWide", "X", "x"],
      [0xe1619d7c, sceKernelSysClock2USecWide, "sceKernelSysClock2USecWide", "i", "xxxx"],
      [0x278c0df5, sceKernelWaitThreadEnd, "sceKernelWaitThreadEnd", "i", "ix"],
      [0xd59ead2f, sceKernelWakeupThread, "sceKernelWakeupThread", "i", "i"],
      [0x0c106e53, sceKernelRegisterThreadEventHandler, "sceKernelRegisterThreadEventHandler", "i", "sixxx"],
      [0x72f3c145, sceKernelReleaseThreadEventHandler, "sceKernelReleaseThreadEventHandler", "i", "i"],
      [0x369eeb6b, sceKernelReferThreadEventHandlerStatus, "sceKernelReferThreadEventHandlerStatus", "i", "ip"],
      [0x349d6d6c, sceKernelCheckCallback, "sceKernelCheckCallback", "i", ""],
      [0xe81caf8f, sceKernelCreateCallback, "sceKernelCreateCallback", "i", "sxx"],
      [0xedba5844, sceKernelDeleteCallback, "sceKernelDeleteCallback", "i", "i"],
      [0xc11ba8c4, sceKernelNotifyCallback, "sceKernelNotifyCallback", "i", "ii"],
      [0xba4051d6, sceKernelCancelCallback, "sceKernelCancelCallback", "i", "i"],
      [0x2a3d44ff, sceKernelGetCallbackCount, "sceKernelGetCallbackCount", "i", "i"],
      [0x730ed8bc, sceKernelReferCallbackStatus, "sceKernelReferCallbackStatus", "i", "ip"],
      [0x8125221d, sceKernelCreateMbx, "sceKernelCreateMbx", "i", "sxx"],
      [0x86255ada, sceKernelDeleteMbx, "sceKernelDeleteMbx", "i", "i"],
      [0xe9b3061e, sceKernelSendMbx, "sceKernelSendMbx", "i", "ix"],
      [0x18260574, sceKernelReceiveMbx, "sceKernelReceiveMbx", "i", "ixx", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0xf3986382, sceKernelReceiveMbxCB, "sceKernelReceiveMbxCB", "i", "ixx", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0x0d81716a, sceKernelPollMbx, "sceKernelPollMbx", "i", "ix"],
      [0x87d4dd36, sceKernelCancelReceiveMbx, "sceKernelCancelReceiveMbx", "i", "ix"],
      [0xa8e8c846, sceKernelReferMbxStatus, "sceKernelReferMbxStatus", "i", "ip"],
      [0x7c0dc2a0, sceKernelCreateMsgPipe, "sceKernelCreateMsgPipe", "i", "sixxp"],
      [0xf0b7da1c, sceKernelDeleteMsgPipe, "sceKernelDeleteMsgPipe", "i", "i"],
      [0x876dbfad, sceKernelSendMsgPipe, "sceKernelSendMsgPipe", "i", "ixxxxx"],
      [0x7c41f2c2, sceKernelSendMsgPipeCB, "sceKernelSendMsgPipeCB", "i", "ixxxxx"],
      [0x884c9f90, sceKernelTrySendMsgPipe, "sceKernelTrySendMsgPipe", "i", "ixxxx"],
      [0x74829b76, sceKernelReceiveMsgPipe, "sceKernelReceiveMsgPipe", "i", "ixxxxx"],
      [0xfbfa697d, sceKernelReceiveMsgPipeCB, "sceKernelReceiveMsgPipeCB", "i", "ixxxxx"],
      [0xdf52098f, sceKernelTryReceiveMsgPipe, "sceKernelTryReceiveMsgPipe", "i", "ixxxx"],
      [0x349b864d, sceKernelCancelMsgPipe, "sceKernelCancelMsgPipe", "i", "ixx"],
      [0x33be4024, sceKernelReferMsgPipeStatus, "sceKernelReferMsgPipeStatus", "i", "ip"],
      [0x56c039b5, sceKernelCreateVpl, "sceKernelCreateVpl", "i", "sixxp"],
      [0x89b3d48c, sceKernelDeleteVpl, "sceKernelDeleteVpl", "i", "i"],
      [0xbed27435, sceKernelAllocateVpl, "sceKernelAllocateVpl", "i", "ixxx", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0xec0a693f, sceKernelAllocateVplCB, "sceKernelAllocateVplCB", "i", "ixxx", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0xaf36d708, sceKernelTryAllocateVpl, "sceKernelTryAllocateVpl", "i", "ixx"],
      [0xb736e9ff, sceKernelFreeVpl, "sceKernelFreeVpl", "i", "ix"],
      [0x1d371b8a, sceKernelCancelVpl, "sceKernelCancelVpl", "i", "ix"],
      [0x39810265, sceKernelReferVplStatus, "sceKernelReferVplStatus", "i", "ip"],
      [0xc07bb470, sceKernelCreateFpl, "sceKernelCreateFpl", "i", "sxxxxp"],
      [0xed1410e0, sceKernelDeleteFpl, "sceKernelDeleteFpl", "i", "i"],
      [0xd979e9bf, sceKernelAllocateFpl, "sceKernelAllocateFpl", "i", "ixx", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0xe7282cb6, sceKernelAllocateFplCB, "sceKernelAllocateFplCB", "i", "ixx", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0x623ae665, sceKernelTryAllocateFpl, "sceKernelTryAllocateFpl", "i", "ix"],
      [0xf6414a71, sceKernelFreeFpl, "sceKernelFreeFpl", "i", "ix"],
      [0xa8aa591f, sceKernelCancelFpl, "sceKernelCancelFpl", "i", "ix"],
      [0xd8199e4c, sceKernelReferFplStatus, "sceKernelReferFplStatus", "i", "ip"],
      [0x20fff560, sceKernelCreateVTimer, "sceKernelCreateVTimer", "x", "sx", HLE_NOT_IN_INTERRUPT],
      [0x328f9e52, sceKernelDeleteVTimer, "sceKernelDeleteVTimer", "x", "i", HLE_NOT_IN_INTERRUPT],
      [0xc68d9437, sceKernelStartVTimer, "sceKernelStartVTimer", "x", "i"],
      [0xd0aeee87, sceKernelStopVTimer, "sceKernelStopVTimer", "x", "i"],
      [0xd2d615ef, sceKernelCancelVTimerHandler, "sceKernelCancelVTimerHandler", "x", "i"],
      [0xb3a59970, sceKernelGetVTimerBase, "sceKernelGetVTimerBase", "x", "ix"],
      [0xb7c18b77, sceKernelGetVTimerBaseWide, "sceKernelGetVTimerBaseWide", "X", "i"],
      [0x034a921f, sceKernelGetVTimerTime, "sceKernelGetVTimerTime", "x", "ix"],
      [0xc0b3ffd2, sceKernelGetVTimerTimeWide, "sceKernelGetVTimerTimeWide", "X", "i"],
      [0x5f32beaa, sceKernelReferVTimerStatus, "sceKernelReferVTimerStatus", "x", "ix"],
      [0x542ad630, sceKernelSetVTimerTime, "sceKernelSetVTimerTime", "x", "ix"],
      [0xfb6425c3, sceKernelSetVTimerTimeWide, "sceKernelSetVTimerTimeWide", "X", "iX"],
      [0xd8b299ae, sceKernelSetVTimerHandler, "sceKernelSetVTimerHandler", "x", "ixxx"],
      [0x53b00e9a, sceKernelSetVTimerHandlerWide, "sceKernelSetVTimerHandlerWide", "x", "iXxx"],
      [0x8daff657, sceKernelCreateTlspl, "sceKernelCreateTlspl", "i", "sxxxxp"],
      [0x32bf938e, sceKernelDeleteTlspl, "sceKernelDeleteTlspl", "i", "i"],
      [0x721067f3, sceKernelReferTlsplStatus, "sceKernelReferTlsplStatus", "i", "ip"],
      [0x4a719fb2, sceKernelFreeTlspl, "sceKernelFreeTlspl", "i", "i"],
      [0x0e927aed, _sceKernelReturnFromTimerHandler, "_sceKernelReturnFromTimerHandler", "v", ""],
      [0x532a522e, _sceKernelExitThread, "_sceKernelExitThread", "v", "i"],
      [0x71ec4271, sceKernelLibcGettimeofday, "sceKernelLibcGettimeofday", "x", "xx"],
      [0x79d1c3fa, sceKernelDcacheWritebackAll, "sceKernelDcacheWritebackAll", "i", ""],
      [0x91e4f6a7, sceKernelLibcClock, "sceKernelLibcClock", "x", ""],
      [0xb435dec5, sceKernelDcacheWritebackInvalidateAll, "sceKernelDcacheWritebackInvalidateAll", "i", ""],
      [0x65f54ffb, _sceKernelAllocateTlspl, "_sceKernelAllocateTlspl", "i", "ixp"],
    ]
  }

  function Register_LoadExecForUser() {
    RegisterHLEModule("LoadExecForUser", LoadExecForUser_table())
  }

  function LoadExecForUser_table() {
    return [
      [0x05572a5f, sceKernelExitGame, "sceKernelExitGame", "v", ""],
      [0x4ac57943, sceKernelRegisterExitCallback, "sceKernelRegisterExitCallback", "i", "i"],
      [0xbd2f1094, sceKernelLoadExec, "sceKernelLoadExec", "i", "sx"],
      [0x2ac9954b, sceKernelExitGameWithStatus, "sceKernelExitGameWithStatus", "v", ""],
      [0x362a956b, LoadExecForUser_362A956B, "LoadExecForUser_362A956B", "i", ""],
      [0x8ada38d3, null, "sceKernelLoadExecNpDrm"],
    ]
  }

  function Register_LoadExecForKernel() {
    RegisterHLEModule("LoadExecForKernel", LoadExecForKernel_table())
  }

  function LoadExecForKernel_table() {
    return [
      [0x4ac57943, sceKernelRegisterExitCallback, "sceKernelRegisterExitCallback", "i", "i", HLE_KERNEL_SYSCALL],
      [0xa3d5e142, sceKernelExitVSH, "sceKernelExitVSHVSH", "i", "x", HLE_KERNEL_SYSCALL],
      [0x28d0d249, sceKernelLoadExec, "sceKernelLoadExecVSHMs2", "i", "sx"],
      [0x6d302d3d, sceKernelExitVSH, "sceKernelExitVSHKernel", "i", "x", HLE_KERNEL_SYSCALL],
      [0x05572a5f, sceKernelExitGame, "sceKernelExitGame", "v", "", HLE_KERNEL_SYSCALL],
      [0x08f7166c, sceKernelExitVSH, "sceKernelExitVSHVSH", "i", "x", HLE_KERNEL_SYSCALL],
      [0xd940c83c, sceKernelLoadExec, "sceKernelLoadExecVSHMs2", "i", "sx"],
      [0xf9cfcf2f, sceKernelLoadExec, "sceKernelLoadExec_F9CFCF2F", "i", "sx"],
      [0xd8320a28, sceKernelLoadExec, "sceKernelLoadExecVSHDisc", "i", "sx"],
      [0xc3474c2a, sceKernelExitVSH, "sceKernelExitVSHKernel", "i", "x", HLE_KERNEL_SYSCALL],
      [0xbef585ec, null, "sceKernelLoadExecBufferVSHUsbWlan"],
      [0x11412288, null, "sceKernelLoadExec_11412288"],
      [0xa5eca6e3, null, "sceKernelLoadExec_11412288"],
      [0x00745486, sceKernelLoadExec, "sceKernelLoadExecVSHMs4", "i", "sx"],
      [0x4fb44d27, null, "sceKernelLoadExecVSHMs1"],
      [0xcc6a47d2, null, "sceKernelLoadExecVSHMs3"],
      [0x7cabed9b, sceKernelLoadExec, "sceKernelLoadExecVSHMs5", "i", "sx"],
      [0x1b305b09, null, "sceKernelLoadExecVSHDiscDebug"],
      [0xd4b49c4b, null, "sceKernelLoadExecVSHDiscUpdater"],
      [0x2b8813af, null, "sceKernelLoadExecBufferVSHUsbWlanDebug"],
      [0x1f08547a, null, "sceKernelInvokeExitCallback"],
      [0x1f88a490, null, "sceKernelRegisterExitCallback"],
      [0x24114598, null, "sceKernelUnregisterExitCallback"],
      [0xb57d0dec, null, "sceKernelCheckExitCallback"],
      [0x032a7938, null, "LoadExecForKernel_032A7938"],
      [0x077ba314, null, "LoadExecForKernel_077BA314"],
      [0x16a68007, null, "LoadExecForKernel_16A68007"],
      [0x1b8ab02e, null, "LoadExecForKernel_1B8AB02E"],
      [0x40564748, null, "LoadExecForKernel_40564748"],
      [0x47a5a49c, null, "LoadExecForKernel_47A5A49C"],
      [0x7cafe77f, null, "LoadExecForKernel_7CAFE77F"],
      [0x87c3589c, null, "LoadExecForKernel_87C3589C"],
      [0x8c4679d3, null, "LoadExecForKernel_8C4679D3"],
      [0x9bd32619, null, "LoadExecForKernel_9BD32619"],
      [0xa6658f10, null, "LoadExecForKernel_A6658F10"],
      [0xb343fdab, null, "LoadExecForKernel_B343FDAB"],
      [0xbc26beef, null, "LoadExecForKernel_BC26BEEF"],
      [0xc11e6df1, null, "LoadExecForKernel_C11E6DF1"],
      [0xc540e3b3, null, "LoadExecForKernel_C540E3B3"],
      [0xc7c83b1e, null, "LoadExecForKernel_C7C83B1E"],
      [0xdbd0cf1b, null, "LoadExecForKernel_DBD0CF1B"],
      [0xe1972a24, null, "LoadExecForKernel_E1972A24"],
      [0xe704ecc3, null, "LoadExecForKernel_E704ECC3"],
      [0xae9efc0d, null, "LoadExecForKernel_AE9EFC0D"],
    ]
  }

  function Register_ExceptionManagerForKernel() {
    RegisterHLEModule("ExceptionManagerForKernel", ExceptionManagerForKernel_table())
  }

  function ExceptionManagerForKernel_table() {
    return [
      [0x565c0b0e, sceKernelRegisterDefaultExceptionHandler, "sceKernelRegisterDefaultExceptionHandler", "i", "", HLE_KERNEL_SYSCALL],
    ]
  }

  function Register_UtilsForKernel() {
    RegisterHLEModule("UtilsForKernel", UtilsForKernel_table())
  }

  function UtilsForKernel_table() {
    return [
      [0xc2df770e, sceKernelIcacheInvalidateRange, "sceKernelIcacheInvalidateRange", "i", "xi", HLE_KERNEL_SYSCALL],
      [0x78934841, null, "sceKernelGzipDecompress"],
      [0xe8db3ce6, sceKernelDeflateDecompress, "sceKernelDeflateDecompress", "i", "xxxx", HLE_KERNEL_SYSCALL],
      [0x840259f1, sceKernelUtilsSha1Digest, "sceKernelUtilsSha1Digest", "i", "xix"],
      [0x9e5c5086, null, "sceKernelUtilsMd5BlockInit"],
      [0x61e1e525, null, "sceKernelUtilsMd5BlockUpdate"],
      [0xb8d24e78, null, "sceKernelUtilsMd5BlockResult"],
      [0xc8186a58, null, "sceKernelUtilsMd5Digest"],
      [0x6c6887ee, null, "UtilsForKernel_6C6887EE"],
      [0x91e4f6a7, null, "sceKernelLibcClock"],
      [0x27cc57f0, null, "sceKernelLibcTime"],
      [0x79d1c3fa, sceKernelDcacheWritebackAll, "sceKernelDcacheWritebackAll", "i", ""],
      [0x3ee30821, sceKernelDcacheWritebackRange, "sceKernelDcacheWritebackRange", "i", "xi"],
      [0x34b9fa9e, sceKernelDcacheWritebackInvalidateRange, "sceKernelDcacheWritebackInvalidateRange", "i", "xi"],
      [0xb435dec5, sceKernelDcacheWritebackInvalidateAll, "sceKernelDcacheWritebackInvalidateAll", "i", ""],
      [0xbfa98062, sceKernelDcacheInvalidateRange, "sceKernelDcacheInvalidateRange", "i", "xi"],
      [0x920f104a, sceKernelIcacheInvalidateAll, "sceKernelIcacheInvalidateAll", "x", ""],
      [0xe860e75e, null, "sceKernelUtilsMt19937Init"],
      [0x06fb8a63, null, "sceKernelUtilsMt19937UInt"],
    ]
  }

  function Register_ThreadManForKernel() {
    RegisterHLEModule("ThreadManForKernel", ThreadManForKernel_table())
  }

  function ThreadManForKernel_table() {
    return [
      [0xceadeb47, sceKernelDelayThread, "sceKernelDelayThread", "i", "x", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED | HLE_KERNEL_SYSCALL],
      [0x446d8de6, sceKernelCreateThread, "sceKernelCreateThread", "i", "sxxixx", HLE_NOT_IN_INTERRUPT | HLE_KERNEL_SYSCALL],
      [0xf475845d, sceKernelStartThread, "sceKernelStartThread", "i", "iix", HLE_NOT_IN_INTERRUPT | HLE_KERNEL_SYSCALL],
      [0x9fa03cd3, sceKernelDeleteThread, "sceKernelDeleteThread", "i", "i", HLE_KERNEL_SYSCALL],
      [0xaa73c935, sceKernelExitThread, "sceKernelExitThread", "i", "i", HLE_KERNEL_SYSCALL],
      [0x809ce29b, sceKernelExitDeleteThread, "sceKernelExitDeleteThread", "i", "i", HLE_KERNEL_SYSCALL],
      [0x9944f31f, sceKernelSuspendThread, "sceKernelSuspendThread", "i", "i", HLE_KERNEL_SYSCALL],
      [0x75156e8f, sceKernelResumeThread, "sceKernelResumeThread", "i", "i", HLE_KERNEL_SYSCALL],
      [0x94416130, sceKernelGetThreadmanIdList, "sceKernelGetThreadmanIdList", "x", "xxxx", HLE_KERNEL_SYSCALL],
      [0x278c0df5, sceKernelWaitThreadEnd, "sceKernelWaitThreadEnd", "i", "ix", HLE_KERNEL_SYSCALL],
      [0xd6da4ba1, sceKernelCreateSema, "sceKernelCreateSema", "i", "sxiip", HLE_KERNEL_SYSCALL],
      [0x28b6489c, sceKernelDeleteSema, "sceKernelDeleteSema", "i", "i", HLE_KERNEL_SYSCALL],
      [0x3f53e640, sceKernelSignalSema, "sceKernelSignalSema", "i", "ii", HLE_KERNEL_SYSCALL],
      [0x4e3a1105, sceKernelWaitSema, "sceKernelWaitSema", "i", "iix", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED | HLE_KERNEL_SYSCALL],
      [0x58b1f937, sceKernelPollSema, "sceKernelPollSema", "i", "ii", HLE_KERNEL_SYSCALL],
      [0x55c20a00, sceKernelCreateEventFlag, "sceKernelCreateEventFlag", "i", "sxxx", HLE_KERNEL_SYSCALL],
      [0xef9e4c70, sceKernelDeleteEventFlag, "sceKernelDeleteEventFlag", "x", "i", HLE_KERNEL_SYSCALL],
      [0x1fb15a32, sceKernelSetEventFlag, "sceKernelSetEventFlag", "x", "ix", HLE_KERNEL_SYSCALL],
      [0x812346e4, sceKernelClearEventFlag, "sceKernelClearEventFlag", "x", "ix", HLE_KERNEL_SYSCALL],
      [0x402fcf22, sceKernelWaitEventFlag, "sceKernelWaitEventFlag", "i", "ixxpp", HLE_NOT_IN_INTERRUPT | HLE_KERNEL_SYSCALL],
      [0xc07bb470, sceKernelCreateFpl, "sceKernelCreateFpl", "i", "sxxxxp", HLE_KERNEL_SYSCALL],
      [0xed1410e0, sceKernelDeleteFpl, "sceKernelDeleteFpl", "i", "i", HLE_KERNEL_SYSCALL],
      [0x623ae665, sceKernelTryAllocateFpl, "sceKernelTryAllocateFpl", "i", "ix", HLE_KERNEL_SYSCALL],
      [0x616403ba, sceKernelTerminateThread, "sceKernelTerminateThread", "i", "i", HLE_KERNEL_SYSCALL],
      [0x383f7bcc, sceKernelTerminateDeleteThread, "sceKernelTerminateDeleteThread", "i", "i", HLE_KERNEL_SYSCALL],
      [0x57cf62dd, sceKernelGetThreadmanIdType, "sceKernelGetThreadmanIdType", "x", "x", HLE_KERNEL_SYSCALL],
      [0x94aa61ee, sceKernelGetThreadCurrentPriority, "sceKernelGetThreadCurrentPriority", "i", "", HLE_KERNEL_SYSCALL],
      [0x293b45b8, sceKernelGetThreadId, "sceKernelGetThreadId", "i", "", HLE_KERNEL_SYSCALL | HLE_NOT_IN_INTERRUPT],
      [0x3b183e26, sceKernelGetThreadExitStatus, "sceKernelGetThreadExitStatus", "i", "i", HLE_KERNEL_SYSCALL],
      [0x82bc5777, sceKernelGetSystemTimeWide, "sceKernelGetSystemTimeWide", "X", "", HLE_KERNEL_SYSCALL],
      [0xdb738f35, sceKernelGetSystemTime, "sceKernelGetSystemTime", "i", "x", HLE_KERNEL_SYSCALL],
      [0x369ed59d, sceKernelGetSystemTimeLow, "sceKernelGetSystemTimeLow", "x", "", HLE_KERNEL_SYSCALL],
      [0x6652b8ca, sceKernelSetAlarm, "sceKernelSetAlarm", "i", "xxx", HLE_KERNEL_SYSCALL],
      [0xb2c25152, sceKernelSetSysClockAlarm, "sceKernelSetSysClockAlarm", "i", "xxx", HLE_KERNEL_SYSCALL],
      [0x7e65b999, sceKernelCancelAlarm, "sceKernelCancelAlarm", "i", "i", HLE_KERNEL_SYSCALL],
      [0xdaa3f564, sceKernelReferAlarmStatus, "sceKernelReferAlarmStatus", "i", "ix", HLE_KERNEL_SYSCALL],
      [0x8125221d, sceKernelCreateMbx, "sceKernelCreateMbx", "i", "sxx", HLE_KERNEL_SYSCALL],
      [0x86255ada, sceKernelDeleteMbx, "sceKernelDeleteMbx", "i", "i", HLE_KERNEL_SYSCALL],
      [0xe9b3061e, sceKernelSendMbx, "sceKernelSendMbx", "i", "ix", HLE_KERNEL_SYSCALL],
      [0x18260574, sceKernelReceiveMbx, "sceKernelReceiveMbx", "i", "ixx", HLE_KERNEL_SYSCALL | HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0xf3986382, sceKernelReceiveMbxCB, "sceKernelReceiveMbxCB", "i", "ixx", HLE_KERNEL_SYSCALL | HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0x0d81716a, sceKernelPollMbx, "sceKernelPollMbx", "i", "ix", HLE_KERNEL_SYSCALL],
      [0x87d4dd36, sceKernelCancelReceiveMbx, "sceKernelCancelReceiveMbx", "i", "ix", HLE_KERNEL_SYSCALL],
      [0xa8e8c846, sceKernelReferMbxStatus, "sceKernelReferMbxStatus", "i", "ip", HLE_KERNEL_SYSCALL],
      [0x56c039b5, sceKernelCreateVpl, "sceKernelCreateVpl", "i", "sixxp", HLE_KERNEL_SYSCALL],
      [0x89b3d48c, sceKernelDeleteVpl, "sceKernelDeleteVpl", "i", "i", HLE_KERNEL_SYSCALL],
      [0xbed27435, sceKernelAllocateVpl, "sceKernelAllocateVpl", "i", "ixxx", HLE_KERNEL_SYSCALL | HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0xec0a693f, sceKernelAllocateVplCB, "sceKernelAllocateVplCB", "i", "ixxx", HLE_KERNEL_SYSCALL | HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED],
      [0xaf36d708, sceKernelTryAllocateVpl, "sceKernelTryAllocateVpl", "i", "ixx", HLE_KERNEL_SYSCALL],
      [0xb736e9ff, sceKernelFreeVpl, "sceKernelFreeVpl", "i", "ix", HLE_KERNEL_SYSCALL],
      [0x1d371b8a, sceKernelCancelVpl, "sceKernelCancelVpl", "i", "ix", HLE_KERNEL_SYSCALL],
      [0x39810265, sceKernelReferVplStatus, "sceKernelReferVplStatus", "i", "ip", HLE_KERNEL_SYSCALL],
      [0xbc31c1b9, sceKernelExtendKernelStack, "sceKernelExtendKernelStack", "x", "ixx", HLE_KERNEL_SYSCALL],
      [0x3ad58b8c, sceKernelSuspendDispatchThread, "sceKernelSuspendDispatchThread", "x", "", HLE_NOT_IN_INTERRUPT | HLE_KERNEL_SYSCALL],
      [0x27e22ec2, sceKernelResumeDispatchThread, "sceKernelResumeDispatchThread", "x", "x", HLE_NOT_IN_INTERRUPT | HLE_KERNEL_SYSCALL],
      [0xc11ba8c4, sceKernelNotifyCallback, "sceKernelNotifyCallback", "i", "ii", HLE_KERNEL_SYSCALL],
      [0xf6427665, sceKernelGetUserLevel, "sceKernelGetUserLevel", "i", "", HLE_KERNEL_SYSCALL],
      [0x85a2a5bf, sceKernelIsUserModeThread, "sceKernelIsUserModeThread", "i", "", HLE_KERNEL_SYSCALL],
      [0x17c1684e, sceKernelReferThreadStatus, "sceKernelReferThreadStatus", "x", "xp", HLE_KERNEL_SYSCALL],
      [0x369eeb6b, sceKernelReferThreadEventHandlerStatus, "sceKernelReferThreadEventHandlerStatus", "i", "ip", HLE_KERNEL_SYSCALL],
      [0x730ed8bc, sceKernelReferCallbackStatus, "sceKernelReferCallbackStatus", "i", "ip", HLE_KERNEL_SYSCALL],
      [0xbc6febc5, sceKernelReferSemaStatus, "sceKernelReferSemaStatus", "i", "ip", HLE_KERNEL_SYSCALL],
      [0xa66b0120, sceKernelReferEventFlagStatus, "sceKernelReferEventFlagStatus", "x", "ix", HLE_KERNEL_SYSCALL],
      [0x33be4024, sceKernelReferMsgPipeStatus, "sceKernelReferMsgPipeStatus", "i", "ip", HLE_KERNEL_SYSCALL],
      [0xd8199e4c, sceKernelReferFplStatus, "sceKernelReferFplStatus", "i", "ip", HLE_KERNEL_SYSCALL],
      [0x5f32beaa, sceKernelReferVTimerStatus, "sceKernelReferVTimerStatus", "x", "ix", HLE_KERNEL_SYSCALL],
      [0x30fd48f0, sceKernelPollEventFlag, "sceKernelPollEventFlag", "i", "ixxp", HLE_KERNEL_SYSCALL],
      [0xd979e9bf, sceKernelAllocateFpl, "sceKernelAllocateFpl", "i", "ixx", HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED | HLE_KERNEL_SYSCALL],
    ]
  }

  function Register_InitForKernel() {
    RegisterHLEModule("InitForKernel", InitForKernel_table())
  }

  function InitForKernel_table() {
    return [
      [0x27932388, sceKernelBootFrom, "sceKernelBootFrom", "x", "", HLE_KERNEL_SYSCALL],
      [0x7233b5bc, sceKernelApplicationType, "sceKernelApplicationType", "x", "", HLE_KERNEL_SYSCALL],
      [0x2c6e9fe9, sceKernelGetChunk, "sceKernelGetChunk", "i", "i", HLE_KERNEL_SYSCALL],
      [0x9d33a110, InitForKernel_9D33A110, "InitForKernel_9D33A110", "i", "", HLE_KERNEL_SYSCALL],
    ]
  }
