  // Core/HLE/scePower.cpp (with sceSuspendForUser), sceImpose.cpp, sceHprm.cpp,
  // sceOpenPSID.cpp, sceDmac.cpp, sceUsb.cpp, sceUsbAcc.cpp, sceUsbGps.cpp,
  // sceUsbMic.cpp, sceUsbCam.cpp: the clocks and the battery, the volatile
  // memory, the DMA copies, and the accessories, of which there is none.
  var PSP_POWER_ERROR_TAKEN_SLOT = 0x80000020 | 0
  var PSP_POWER_ERROR_SLOTS_FULL = 0x80000022 | 0
  var PSP_POWER_ERROR_EMPTY_SLOT = 0x80000025 | 0
  var PSP_POWER_ERROR_INVALID_CB = 0x80000100 | 0
  var PSP_POWER_ERROR_INVALID_SLOT = 0x80000102 | 0

  var PSP_POWER_CB_AC_POWER = 0x00001000
  var PSP_POWER_CB_BATTERY_EXIST = 0x00000080
  var PSP_POWER_CB_BATTERY_PERCENT = 0x0000007f
  var POWER_CB_AUTO = -1

  // The callback slots for programs in user mode, and in kernel mode.
  var POWER_CB_SLOTS = 16
  var POWER_CB_SLOTS_PRIVATE = 32
  var POWER_BATTERY_PERCENT = 100

  var VOLATILE_MEMORY_START = 0x08400000
  var VOLATILE_MEMORY_SIZE = 0x00400000

  var power_cbSlots = []
  var power_volatileMemLocked = false
  var power_volatileWaitingThreads = [] // { threadID, addrPtr, sizePtr }

  // What the game has set. It takes effect unless the page locked the speed.
  var power_realPllFreq = 222000000
  var power_realBusFreq = 111000000
  var power_realCpuFreq = 222000000
  // What is in effect, which the game reads back.
  var power_pllFreq = 222000000
  var power_busFreq = 111000000
  // The lock last applied, to notice when the setting changes.
  var power_appliedLockMhz = 0

  // A duration measured at 222 MHz, at the clock of now: the CPU, the bus, the
  // Media Engine and the GE all run from the one PLL.
  function PowerScaleFromDefaultClock(us) {
    return Math.floor(
      (us * 222000000) / (power_pllFreq > 0 ? power_pllFreq : 222000000)
    )
  }

  function GetLockedCPUSpeedMhz() {
    return g_CompatFlags.RequireDefaultCPUClock ? 0 : g_Config.iLockedCPUSpeed
  }

  // The CPU can only run at a multiple of the PLL divided by 511.
  function PowerCpuMhzToHz(desired, pllHz) {
    var maxfreq = desired * 1000000
    var step = pllHz / 511
    var freq = 0
    // These values seem to be locked.
    if (pllHz >= 333000000 && desired === 333) {
      return 333000000
    }
    if (pllHz >= 222000000 && desired === 222) {
      return 222000000
    }
    while (freq + step < maxfreq) {
      freq += step
    }
    // With the same float error as the PSP.
    return Math.floor(fround(fround(freq / 1000000) * 1000000))
  }

  function PowerPllMhzToHz(mhz) {
    // These seem to be the only steps it has.
    if (mhz <= 190) {
      return 190285721
    }
    if (mhz <= 222) {
      return 222000000
    }
    if (mhz <= 266) {
      return 266399994
    }
    if (mhz <= 333) {
      return 333000000
    }
    return mhz * 1000000
  }

  function PowerBusMhzToHz(mhz) {
    // These seem to be the only steps it has.
    if (mhz <= 95) {
      return 95142860
    }
    if (mhz <= 111) {
      return 111000000
    }
    if (mhz <= 133) {
      return 133199997
    }
    if (mhz <= 166) {
      return 166500000
    }
    return mhz * 1000000
  }

  // Puts the locked clock into effect, or that of the game when there is none.
  function PowerApplyClocks() {
    power_appliedLockMhz = GetLockedCPUSpeedMhz()
    if (power_appliedLockMhz > 0) {
      power_pllFreq = PowerPllMhzToHz(power_appliedLockMhz)
      power_busFreq = PowerBusMhzToHz(Math.floor(power_pllFreq / 2000000))
      CoreTiming_SetClockFrequencyHz(
        PowerCpuMhzToHz(power_appliedLockMhz, power_pllFreq)
      )
    } else {
      power_pllFreq = power_realPllFreq
      power_busFreq = power_realBusFreq
      CoreTiming_SetClockFrequencyHz(power_realCpuFreq)
    }
  }

  function __PowerInit() {
    var i
    power_cbSlots = []
    for (i = 0; i < POWER_CB_SLOTS; i++) {
      power_cbSlots.push(0)
    }
    power_volatileMemLocked = false
    power_volatileWaitingThreads = []
    power_realPllFreq = PowerPllMhzToHz(222)
    power_realBusFreq = PowerBusMhzToHz(111)
    power_realCpuFreq = PowerCpuMhzToHz(222, power_realPllFreq)
    PowerApplyClocks()
  }

  // Called every vblank.
  function __PowerCheckLockedClock() {
    if (GetLockedCPUSpeedMhz() !== power_appliedLockMhz) {
      PowerApplyClocks()
    }
  }

  // What is always so, or needs nothing done: no request, no suspend, the
  // charger plugged in and the battery full. A changing value would make the
  // games behave differently between runs, and some refuse to save when it is low.
  function power_return0() {
    return 0
  }

  function power_return1() {
    return 1
  }

  function scePowerGetBatteryLifePercent() {
    return POWER_BATTERY_PERCENT
  }

  function scePowerRegisterCallback(slot, cbId) {
    var retval = -1
    if (slot < -1 || slot >= POWER_CB_SLOTS_PRIVATE) {
      return PSP_POWER_ERROR_INVALID_SLOT
    }
    if (slot >= POWER_CB_SLOTS) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    if (cbId === 0) {
      return PSP_POWER_ERROR_INVALID_CB
    }
    if (slot === POWER_CB_AUTO) {
      retval = power_cbSlots.indexOf(0)
      if (retval < 0) {
        return PSP_POWER_ERROR_SLOTS_FULL
      }
      power_cbSlots[retval] = cbId
    } else {
      if (power_cbSlots[slot] !== 0) {
        return PSP_POWER_ERROR_TAKEN_SLOT
      }
      power_cbSlots[slot] = cbId
      retval = 0
    }
    __KernelNotifyCallback(
      cbId,
      PSP_POWER_CB_AC_POWER |
        PSP_POWER_CB_BATTERY_EXIST |
        (POWER_BATTERY_PERCENT & PSP_POWER_CB_BATTERY_PERCENT)
    )
    return retval
  }

  function scePowerUnregisterCallback(slotId) {
    if (slotId < 0 || slotId >= POWER_CB_SLOTS_PRIVATE) {
      return PSP_POWER_ERROR_INVALID_SLOT
    }
    if (slotId >= POWER_CB_SLOTS) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    if (power_cbSlots[slotId] === 0) {
      return PSP_POWER_ERROR_EMPTY_SLOT
    }
    power_cbSlots[slotId] = 0
    return 0
  }

  function sceKernelPowerLock(lockType) {
    return lockType === 0 ? 0 : SCE_KERNEL_ERROR_INVALID_MODE
  }

  function sceKernelPowerUnlock(lockType) {
    return lockType === 0 ? 0 : SCE_KERNEL_ERROR_INVALID_MODE
  }

  // ------------------------------------------------------ volatile memory

  // Not a system function.
  function KernelVolatileMemLock(type, paddr, psize) {
    if (type !== 0) {
      return SCE_KERNEL_ERROR_INVALID_MODE
    }
    if (power_volatileMemLocked) {
      return SCE_KERNEL_ERROR_POWER_VMEM_IN_USE
    }
    if (Memory_IsValidAddress(paddr)) {
      Memory_Write_U32(VOLATILE_MEMORY_START, paddr)
    }
    if (Memory_IsValidAddress(psize)) {
      Memory_Write_U32(VOLATILE_MEMORY_SIZE, psize)
    }
    power_volatileMemLocked = true
    return 0
  }

  function sceKernelVolatileMemTryLock(type, paddr, psize) {
    var error = KernelVolatileMemLock(type, paddr, psize)
    if (error === 0) {
      hleEatCycles(1200)
    }
    return error
  }

  function KernelVolatileMemUnlock(type) {
    var wokeThreads = false
    var waitInfo
    if (type !== 0) {
      return SCE_KERNEL_ERROR_INVALID_MODE
    }
    if (!power_volatileMemLocked) {
      // It must use a semaphore.
      return SCE_KERNEL_ERROR_SEMA_OVF
    }
    power_volatileMemLocked = false

    // Wakes someone, always the first that came.
    while (power_volatileWaitingThreads.length && !power_volatileMemLocked) {
      waitInfo = power_volatileWaitingThreads.shift()
      // One that was released by something else is skipped.
      if (
        __KernelGetWaitID(waitInfo.threadID, WAITTYPE_VMEM) === 1 &&
        KernelVolatileMemLock(0, waitInfo.addrPtr, waitInfo.sizePtr) === 0
      ) {
        __KernelResumeThreadFromWait(waitInfo.threadID, 0)
        wokeThreads = true
      }
    }
    if (wokeThreads) {
      hleReSchedule("volatile mem unlocked")
    }
    return 0
  }

  function sceKernelVolatileMemUnlock(type) {
    return KernelVolatileMemUnlock(type)
  }

  function sceKernelVolatileMemLock(type, paddr, psize) {
    var error
    if (!__KernelIsDispatchEnabled()) {
      error = SCE_KERNEL_ERROR_CAN_NOT_WAIT
    } else if (__IsInInterrupt()) {
      error = SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    } else {
      error = KernelVolatileMemLock(type, paddr, psize)
      if (error === 0) {
        hleEatCycles(1200)
      } else if (error === SCE_KERNEL_ERROR_POWER_VMEM_IN_USE) {
        power_volatileWaitingThreads.push({
          threadID: __KernelGetCurThread(),
          addrPtr: paddr,
          sizePtr: psize,
        })
        __KernelWaitCurThread(
          WAITTYPE_VMEM,
          1,
          0,
          0,
          false,
          "volatile mem waited"
        )
      }
      return error
    }
    // It can not wait, but still writes the address and the size, which some
    // games need.
    if (Memory_IsValid4AlignedAddress(paddr)) {
      Memory_Write_U32(VOLATILE_MEMORY_START, paddr)
    }
    if (Memory_IsValid4AlignedAddress(psize)) {
      Memory_Write_U32(VOLATILE_MEMORY_SIZE, psize)
    }
    return error
  }

  // --------------------------------------------------------------- clocks

  function scePowerSetClockFrequency(pllfreq, cpufreq, busfreq) {
    var oldPll
    var newPll
    var usec = 150000
    // 190 might be a typo for 19, but 19 is what the PSP checks.
    if (pllfreq < 19 || pllfreq < cpufreq || pllfreq > 333) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    if (cpufreq === 0 || cpufreq > 333) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    if (busfreq === 0 || busfreq > 166) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    // It only reschedules when the step of the PLL changes. The bus frequency
    // seems to have no effect, but can cause errors.
    if (power_realPllFreq !== PowerPllMhzToHz(pllfreq)) {
      oldPll = Math.floor(power_realPllFreq / 1000000)
      power_realPllFreq = PowerPllMhzToHz(pllfreq)
      power_realBusFreq = PowerBusMhzToHz(
        Math.floor(power_realPllFreq / 2000000)
      )
      power_realCpuFreq = PowerCpuMhzToHz(cpufreq, power_realPllFreq)
      if (GetLockedCPUSpeedMhz() <= 0) {
        PowerApplyClocks()
      }
      // The delay depends on both frequencies: most take 150 ms.
      newPll = Math.floor(power_realPllFreq / 1000000)
      if (
        (newPll === 190 && oldPll === 222) ||
        (newPll === 222 && oldPll === 190)
      ) {
        usec = 15700
      } else if (
        (newPll === 266 && oldPll === 333) ||
        (newPll === 333 && oldPll === 266)
      ) {
        usec = 16600
      }
      return hleDelayResult(0, "scepower set clockFrequency", usec)
    }
    power_realCpuFreq = PowerCpuMhzToHz(cpufreq, power_realPllFreq)
    if (GetLockedCPUSpeedMhz() <= 0) {
      CoreTiming_SetClockFrequencyHz(power_realCpuFreq)
    }
    return 0
  }

  function scePowerSetCpuClockFrequency(cpufreq) {
    if (cpufreq === 0 || cpufreq > 333) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    // The CPU can not run faster than the PLL it is divided from.
    if (cpufreq * 1000000 > power_pllFreq) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    // With a lock, power_pllFreq is the locked one, and that of the game may be
    // lower.
    power_realCpuFreq = PowerCpuMhzToHz(
      Math.min(cpufreq, Math.floor(power_realPllFreq / 1000000)),
      power_realPllFreq
    )
    if (GetLockedCPUSpeedMhz() <= 0) {
      CoreTiming_SetClockFrequencyHz(power_realCpuFreq)
    }
    return 0
  }

  function scePowerSetBusClockFrequency(busfreq) {
    if (busfreq === 0 || busfreq > 111) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    // The value is checked, but then does not seem to matter for the result.
    // JS: PPSSPP compares the PLL, in Hz, with 190, 222, 266 and 333, and so
    // always ends here.
    power_realBusFreq = Math.floor(power_realPllFreq / 2)
    if (GetLockedCPUSpeedMhz() <= 0) {
      power_busFreq = power_realBusFreq
    }
    return 0
  }

  function scePowerGetCpuClockFrequencyInt() {
    return Math.floor(CoreTiming_GetClockFrequencyHz() / 1000000)
  }

  function scePowerGetPllClockFrequencyInt() {
    return Math.floor(power_pllFreq / 1000000)
  }

  function scePowerGetBusClockFrequencyInt() {
    return Math.floor(power_busFreq / 1000000)
  }

  function scePowerGetCpuClockFrequencyFloat() {
    // The firmware works it out in single precision, as pll * n / 511.
    var step = power_pllFreq / 511
    var steps = Math.round(CoreTiming_GetClockFrequencyHz() / step)
    var pllMhz = fround(power_pllFreq / 1000000)
    return fround(fround(pllMhz * steps) / 511)
  }

  function scePowerGetPllClockFrequencyFloat() {
    return fround(fround(power_pllFreq) / 1000000)
  }

  function scePowerGetBusClockFrequencyFloat() {
    return fround(fround(power_busFreq) / 1000000)
  }

  function scePowerCheckWlanCoexistenceClock() {
    // PSP-1000 or PSP-2000 and 3000
    return g_Config.iPSPModel
  }

  function Register_scePower() {
    RegisterHLEModule("scePower", [
      [0x04b7766e, scePowerRegisterCallback, "scePowerRegisterCallback", "i", "ii"],
      [0x2b51fe2f, null, "scePower_2B51FE2F", "", ""],
      [0x442bfbac, null, "scePowerGetBacklightMaximum", "", ""],
      [0xefd3c963, power_return0, "scePowerTick", "i", ""],
      [0xedc13fe5, null, "scePowerGetIdleTimer", "", ""],
      [0x7f30b3b1, null, "scePowerIdleTimerEnable", "", ""],
      [0x972ce941, null, "scePowerIdleTimerDisable", "", ""],
      [0x27f3292c, null, "scePowerBatteryUpdateInfo", "", ""],
      [0xe8e4e204, null, "scePowerGetForceSuspendCapacity", "", ""],
      [0xb999184c, null, "scePowerGetLowBatteryCapacity", "", ""],
      [0x87440f5e, power_return1, "scePowerIsPowerOnline", "i", ""],
      [0x0afd0d8b, power_return1, "scePowerIsBatteryExist", "i", ""],
      [0x1e490401, power_return0, "scePowerIsBatteryCharging", "i", ""],
      [0xb4432bc8, power_return0, "scePowerGetBatteryChargingStatus", "i", ""],
      [0xd3075926, power_return0, "scePowerIsLowBattery", "i", ""],
      [0x78a1a796, power_return0, "scePowerIsSuspendRequired", "i", ""],
      [0x94f5a53f, null, "scePowerGetBatteryRemainCapacity", "", ""],
      [0xfd18a0ff, null, "scePowerGetBatteryFullCapacity", "", ""],
      [0x2085d15d, scePowerGetBatteryLifePercent, "scePowerGetBatteryLifePercent", "i", ""],
      [0x8efb3fa2, power_return0, "scePowerGetBatteryLifeTime", "i", ""],
      [0x28e12023, power_return0, "scePowerGetBatteryTemp", "i", ""],
      [0x862ae1a6, null, "scePowerGetBatteryElec", "", ""],
      [0x483ce86b, null, "scePowerGetBatteryVolt", "", ""],
      [0xcb49f5ce, null, "scePowerGetBatteryChargeCycle", "", ""],
      [0x23436a4a, null, "scePowerGetInnerTemp", "", ""],
      [0x0cd21b1f, null, "scePowerSetPowerSwMode", "", ""],
      [0x165ce085, null, "scePowerGetPowerSwMode", "", ""],
      [0xd6d016ef, power_return0, "scePowerLock", "i", "i"],
      [0xca3d34c1, power_return0, "scePowerUnlock", "i", "i"],
      [0xdb62c9cf, power_return0, "scePowerCancelRequest", "i", ""],
      [0x7fa406dd, power_return0, "scePowerIsRequest", "i", ""],
      [0x2b7c7cf4, power_return0, "scePowerRequestStandby", "i", ""],
      [0xac32c9cc, power_return0, "scePowerRequestSuspend", "i", ""],
      [0x2875994b, null, "scePower_2875994B", "", ""],
      [0x0074ef9b, null, "scePowerGetResumeCount", "", ""],
      [0xdfa8baf8, scePowerUnregisterCallback, "scePowerUnregisterCallback", "i", "i"],
      [0xdb9d28dd, scePowerUnregisterCallback, "scePowerUnregitserCallback", "i", "i"],
      [0x843fbf43, scePowerSetCpuClockFrequency, "scePowerSetCpuClockFrequency", "x", "x"],
      [0xb8d7b3fb, scePowerSetBusClockFrequency, "scePowerSetBusClockFrequency", "x", "x"],
      [0xfee03a2f, scePowerGetCpuClockFrequencyInt, "scePowerGetCpuClockFrequency", "x", ""],
      [0x478fe6f5, scePowerGetBusClockFrequencyInt, "scePowerGetBusClockFrequency", "x", ""],
      [0xfdb5bfe9, scePowerGetCpuClockFrequencyInt, "scePowerGetCpuClockFrequencyInt", "x", ""],
      [0xbd681969, scePowerGetBusClockFrequencyInt, "scePowerGetBusClockFrequencyInt", "x", ""],
      [0xb1a52c83, scePowerGetCpuClockFrequencyFloat, "scePowerGetCpuClockFrequencyFloat", "f", ""],
      [0x9badb3eb, scePowerGetBusClockFrequencyFloat, "scePowerGetBusClockFrequencyFloat", "f", ""],
      [0x737486f2, scePowerSetClockFrequency, "scePowerSetClockFrequency", "x", "xxx"],
      [0x34f9c463, scePowerGetPllClockFrequencyInt, "scePowerGetPllClockFrequencyInt", "x", ""],
      [0xea382a27, scePowerGetPllClockFrequencyFloat, "scePowerGetPllClockFrequencyFloat", "f", ""],
      [0xebd177d6, scePowerSetClockFrequency, "scePowerSetClockFrequency350", "x", "xxx"],
      [0x469989ad, scePowerSetClockFrequency, "scePowerSetClockFrequency630", "x", "xxx"],
      [0x545a7f3c, null, "scePower_545A7F3C", "", ""],
      [0xa4e93389, null, "scePower_A4E93389", "", ""],
      [0xa85880d0, scePowerCheckWlanCoexistenceClock, "scePowerCheckWlanCoexistenceClock", "x", ""],
      [0x3951af53, null, "scePowerWaitRequestCompletion", "", ""],
      [0x0442d852, null, "scePowerRequestColdReset", "", ""],
      [0xbafa3df0, null, "scePowerGetCallbackMode", "", ""],
      [0xa9d22232, null, "scePowerSetCallbackMode", "", ""],
      // Other names of the ones of sceSuspendForUser.
      [0x23c31ffe, sceKernelVolatileMemLock, "scePowerVolatileMemLock", "i", "ixx"],
      [0xfa97a599, sceKernelVolatileMemTryLock, "scePowerVolatileMemTryLock", "i", "ixx"],
      [0xb3edd801, sceKernelVolatileMemUnlock, "scePowerVolatileMemUnlock", "i", "i"],
    ])
  }

  function Register_scePower_driver() {
    RegisterHLEModule("scePower_driver", [
      [0x5f5006d2, power_return0, "scePower_driver_5F5006D2", "i", ""],
      [0xba566cd0, power_return0, "scePowerSetWakeupCondition", "i", "x"],
      [0x469989ad, scePowerSetClockFrequency, "scePowerSetClockFrequency630", "x", "xxx"],
    ])
  }

  function Register_sceMePower_driver() {
    RegisterHLEModule("sceMePower_driver", [
      [0x05b2c420, power_return0, "sceMePowerControlAvcPower", "i", "i", HLE_KERNEL_SYSCALL],
      [0xb37562aa, power_return0, "sceMePowerControlAvcPower", "i", "i", HLE_KERNEL_SYSCALL],
    ])
  }

  function power_suspendTable() {
    return [
      [0xeadb1bd7, sceKernelPowerLock, "sceKernelPowerLock", "i", "i"],
      [0x3aee7261, sceKernelPowerUnlock, "sceKernelPowerUnlock", "i", "i"],
      [0x090ccb3f, power_return0, "sceKernelPowerTick", "i", "i"],
      // The 4 MB more that can be taken for a while.
      [0xa14f40b2, sceKernelVolatileMemTryLock, "sceKernelVolatileMemTryLock", "i", "ixx"],
      [0xa569e425, sceKernelVolatileMemUnlock, "sceKernelVolatileMemUnlock", "i", "i"],
      [0x3e0271d3, sceKernelVolatileMemLock, "sceKernelVolatileMemLock", "i", "ixx"],
    ]
  }

  function Register_sceSuspendForUser() {
    RegisterHLEModule("sceSuspendForUser", power_suspendTable())
  }

  function Register_sceSuspendForKernel() {
    RegisterHLEModule("sceSuspendForKernel", power_suspendTable())
  }

  // ------------------------------------------------ Core/HLE/sceImpose.cpp

  var PSP_UMD_POPUP_DISABLE = 0

  // The settings of sceImposeGetParam and sceImposeSetParam, as bits.
  // sceImposeChanges tells which of them changed since it was last asked.
  var PSP_IMPOSE_MAIN_VOLUME = 0x1
  var PSP_IMPOSE_BACKLIGHT_BRIGHTNESS = 0x2
  var PSP_IMPOSE_EQUALIZER_MODE = 0x4
  var PSP_IMPOSE_MUTE = 0x8
  var PSP_IMPOSE_AVLS = 0x10
  var PSP_IMPOSE_TIME_FORMAT = 0x20
  var PSP_IMPOSE_DATE_FORMAT = 0x40
  var PSP_IMPOSE_LANGUAGE = 0x80
  var PSP_IMPOSE_00000100 = 0x100
  var PSP_IMPOSE_BACKLIGHT_OFF_INTERVAL = 0x200
  var PSP_IMPOSE_SOUND_REDUCTION = 0x400
  var PSP_IMPOSE_20000000 = 0x20000000
  var PSP_IMPOSE_40000000 = 0x40000000
  // From 0x80000001 to 0x8000000B there are others, of unknown meaning.
  var PSP_IMPOSE_80000001 = 0x80000001
  var PSP_IMPOSE_80000006 = 0x80000006
  var PSP_IMPOSE_80000007 = 0x80000007
  var PSP_IMPOSE_8000000B = 0x8000000b

  var impose_language = 1
  var impose_buttonValue = 0
  var impose_umdPopup = PSP_UMD_POPUP_DISABLE
  var impose_backlightOffTime = 0
  var impose_changes = 0
  var impose_avls = 0
  var impose_80000006 = 0
  var impose_80000007 = 0

  function __ImposeInit() {
    impose_language = GetPSPLanguage()
    if (
      g_CompatFlags.EnglishOrJapaneseOnly &&
      impose_language !== PSP_SYSTEMPARAM_LANGUAGE_ENGLISH &&
      impose_language !== PSP_SYSTEMPARAM_LANGUAGE_JAPANESE
    ) {
      impose_language = PSP_SYSTEMPARAM_LANGUAGE_ENGLISH
    }
    impose_buttonValue = g_CompatFlags.ForceCircleButtonConfirm
      ? PSP_SYSTEMPARAM_BUTTON_CIRCLE
      : g_Config.iButtonPreference
    impose_umdPopup = PSP_UMD_POPUP_DISABLE
    impose_backlightOffTime = 0
    impose_changes = 0
    impose_avls = 0
    impose_80000006 = 0
    impose_80000007 = 0
  }

  function sceImposeGetBatteryIconStatus(chargingPtr, iconStatusPtr) {
    // Whether it is charging, and the level in four steps.
    if (Memory_IsValidAddress(chargingPtr)) {
      Memory_Write_U32(0, chargingPtr)
    }
    if (Memory_IsValidAddress(iconStatusPtr)) {
      Memory_Write_U32(3, iconStatusPtr)
    }
    return 0
  }

  function sceImposeSetLanguageMode(languageVal, buttonVal) {
    impose_language = languageVal
    impose_buttonValue = buttonVal
    return 0
  }

  function sceImposeGetLanguageMode(languagePtr, btnPtr) {
    if (Memory_IsValidAddress(languagePtr)) {
      Memory_Write_U32(impose_language, languagePtr)
    }
    if (Memory_IsValidAddress(btnPtr)) {
      Memory_Write_U32(impose_buttonValue, btnPtr)
    }
    return 0
  }

  function sceImposeSetUMDPopup(mode) {
    impose_umdPopup = mode
    return 0
  }

  function sceImposeGetUMDPopup() {
    return impose_umdPopup
  }

  function sceImposeSetBacklightOffTime(time) {
    impose_backlightOffTime = time
    return 0
  }

  function sceImposeGetBacklightOffTime() {
    return impose_backlightOffTime
  }

  function sceImpose_driver_B497314D(param, resultAddr) {
    if (Memory_IsValidRange(resultAddr, 8)) {
      Memory_Write_U64(0, resultAddr)
    }
    return 0
  }

  // One that exists but is not modelled reads as 0; one that does not exist is
  // an error: a game that probes for a feature must see the difference.
  function sceImposeGetParam(param) {
    param = param >>> 0
    switch (param) {
      case PSP_IMPOSE_MAIN_VOLUME:
        return 30 // the most, of 0 to 30
      case PSP_IMPOSE_BACKLIGHT_BRIGHTNESS:
        return 3
      case PSP_IMPOSE_AVLS:
        return impose_avls
      case PSP_IMPOSE_80000006:
        return impose_80000006
      case PSP_IMPOSE_80000007:
        return impose_80000007
      case PSP_IMPOSE_MUTE:
      case PSP_IMPOSE_SOUND_REDUCTION:
      case PSP_IMPOSE_BACKLIGHT_OFF_INTERVAL:
      case PSP_IMPOSE_EQUALIZER_MODE:
      case PSP_IMPOSE_TIME_FORMAT:
      case PSP_IMPOSE_DATE_FORMAT:
      case PSP_IMPOSE_LANGUAGE:
      case PSP_IMPOSE_00000100:
      case PSP_IMPOSE_40000000:
      case PSP_IMPOSE_20000000:
        return 0
    }
    if (param >= PSP_IMPOSE_80000001 && param <= PSP_IMPOSE_8000000B) {
      return 0
    }
    return SCE_KERNEL_ERROR_INVALID_MODE
  }

  function sceImposeSetParam(param, value) {
    switch (param >>> 0) {
      case PSP_IMPOSE_80000006:
        if (value < 0 || value > 1) {
          return SCE_KERNEL_ERROR_INVALID_VALUE
        }
        impose_80000006 = value
        break
      case PSP_IMPOSE_80000007:
        impose_80000007 = value
        break
      case PSP_IMPOSE_AVLS:
        if (value < 0 || value > 1) {
          return SCE_KERNEL_ERROR_INVALID_VALUE
        }
        impose_avls = value
        impose_changes |= PSP_IMPOSE_AVLS | PSP_IMPOSE_MAIN_VOLUME
        break
      case PSP_IMPOSE_MAIN_VOLUME:
        if (value < 0 || value >= 31) {
          return SCE_KERNEL_ERROR_INVALID_VALUE
        }
        impose_changes |= PSP_IMPOSE_MAIN_VOLUME
        break
      default:
        impose_changes |= param
    }
    return 0
  }

  // Reading them clears them.
  function sceImposeChanges() {
    var changes = impose_changes
    impose_changes = 0
    return changes
  }

  function Register_sceImpose() {
    RegisterHLEModule("sceImpose", [
      [0x36aa6e91, sceImposeSetLanguageMode, "sceImposeSetLanguageMode", "i", "ii"],
      [0x381bd9e7, null, "sceImposeHomeButton", "", ""],
      [0x0f341be4, null, "sceImposeGetHomePopup", "", ""],
      [0x5595a71a, null, "sceImposeSetHomePopup", "", ""],
      [0x24fd7bcf, sceImposeGetLanguageMode, "sceImposeGetLanguageMode", "x", "xx"],
      [0x8c943191, sceImposeGetBatteryIconStatus, "sceImposeGetBatteryIconStatus", "x", "xx"],
      [0x72189c48, sceImposeSetUMDPopup, "sceImposeSetUMDPopup", "x", "i"],
      [0xe0887bc8, sceImposeGetUMDPopup, "sceImposeGetUMDPopup", "x", ""],
      [0x8f6e3518, sceImposeGetBacklightOffTime, "sceImposeGetBacklightOffTime", "x", ""],
      [0x967f6d4a, sceImposeSetBacklightOffTime, "sceImposeSetBacklightOffTime", "x", "i"],
      [0xfcd44963, null, "sceImpose_FCD44963", "", ""],
      [0xa9884b00, null, "sceImpose_A9884B00", "", ""],
      [0xbb3f5dec, null, "sceImpose_BB3F5DEC", "", ""],
      // Whether HOME is held, but only for the PS1 emulator.
      [0x9ba61b49, power_return0, "sceImpose_9BA61B49", "x", ""],
      [0xff1a2f07, null, "sceImpose_FF1A2F07", "", ""],
    ])
  }

  function Register_sceImpose_driver() {
    RegisterHLEModule("sceImpose_driver", [
      [0xb497314d, sceImpose_driver_B497314D, "sceImpose_driver_B497314D", "i", "ix"],
      [0xdc3becff, sceImposeGetParam, "sceImposeGetParam", "i", "i"],
      [0x3c318569, sceImposeSetParam, "sceImposeSetParam", "i", "ii"],
      [0x0f067e16, sceImposeChanges, "sceImposeChanges", "i", ""],
      [0xbb12f974, power_return0, "sceImposeSetStatus", "i", "i"],
      // The same ones under the ids of other firmwares.
      [0x5557f4e2, sceImposeGetBatteryIconStatus, "sceImposeGetBatteryIconStatus", "x", "xx"],
      [0x531c9778, sceImposeGetParam, "sceImposeGetParam", "i", "i"],
      [0xb415fc59, sceImposeChanges, "sceImposeChanges", "i", ""],
      [0xc860db52, power_return0, "sceImposeSetStatus", "i", "i"],
      [0x4b02f047, sceImposeGetParam, "sceImposeGetParam", "i", "i"],
      [0xd1e9019f, sceImposeSetParam, "sceImposeSetParam", "i", "ii"],
      [0x0bbca0bf, sceImposeChanges, "sceImposeChanges", "i", ""],
      [0x8434b075, power_return0, "sceImposeSetStatus", "i", "i"],
      [0x01ef0650, power_return0, "sceImposeSetStatus", "i", "i"],
      [0x2462efe4, power_return0, "sceImposeSetStatus", "i", "i"],
      [0xc10c3d39, power_return0, "sceImposeSetStatus", "i", "i"],
      [0x21d3ea22, null, "sceImpose_21D3EA22", "", ""],
      [0xd4fda428, null, "sceImpose_d4fda428", "", ""],
    ])
  }

  // -------------------------------------------------- Core/HLE/sceHprm.cpp
  // The headphones with a remote, a microphone or neither: neither.

  function sceHprmPeekCurrentKey(keyAddress) {
    Memory_Write_U32(0, keyAddress)
    return 0
  }

  // The latch is 4 words: make, break, press, release.
  function sceHprmReadLatch(latchAddr) {
    var i
    if ((latchAddr & 3) === 0 && Memory_IsValidRange(latchAddr, 16)) {
      for (i = 0; i < 16; i += 4) {
        Memory_Write_U32(0, latchAddr + i)
      }
    }
    return 0
  }

  function Register_sceHprm() {
    RegisterHLEModule("sceHprm", [
      [0x089fdfa4, null, "sceHprm_089fdfa4", "", ""],
      [0x1910b327, sceHprmPeekCurrentKey, "sceHprmPeekCurrentKey", "x", "x"],
      [0x208db1bd, power_return0, "sceHprmIsRemoteExist", "x", ""],
      [0x7e69eda4, power_return0, "sceHprmIsHeadphoneExist", "x", ""],
      [0x219c58f1, power_return0, "sceHprmIsMicrophoneExist", "x", ""],
      [0xc7154136, power_return0, "sceHprmRegisterCallback", "x", ""],
      [0xfd7de6cd, power_return0, "sceHprmUnregisterCallback", "x", ""],
      [0x444ed0b7, null, "sceHprmUnregitserCallback", "", ""],
      [0x2bcec83e, sceHprmReadLatch, "sceHprmPeekLatch", "x", "x"],
      [0x40d2f9f0, sceHprmReadLatch, "sceHprmReadLatch", "x", "x"],
    ])
  }

  function Register_sceHprm_driver() {
    RegisterHLEModule("sceHprm_driver", [
      [0xe9b776be, sceHprmReadLatch, "sceHprmReadLatch", "x", "x"],
      [0xdc895b2b, power_return0, "sceHprm_driver_DC895B2B", "x", ""],
      [0xa3a87975, sceHprmReadLatch, "sceHprmReadLatch", "x", "x"], // 6.31 - 6.39
      [0x5fc5e53b, sceHprmReadLatch, "sceHprmReadLatch", "x", "x"], // 6.00 - 6.20
      [0x748fc3c8, power_return0, "sceHprm_driver_DC895B2B", "x", ""], // 6.31 - 6.39
      [0x605dea7a, sceHprmReadLatch, "sceHprmReadLatch", "x", "x"], // 5.03 - 5.55
      [0xa6e8d4f0, sceHprmReadLatch, "sceHprmReadLatch", "x", "x"], // 3.95 - 4.05
      [0x8c728076, sceHprmReadLatch, "sceHprmReadLatch", "x", "x"], // 3.72 - 3.90
      [0xf0aa1fb9, sceHprmReadLatch, "sceHprmReadLatch", "x", "x"], // 3.71
      [0x40d2f9f0, sceHprmReadLatch, "sceHprmReadLatch", "x", "x"], // 1.50 - 3.51
    ])
  }

  // ---------------------------------------------- Core/HLE/sceOpenPSID.cpp

  // The number of the console. It starts with its MAC address, as in PPSSPP, to
  // be unique.
  var dummyOpenPSID = [
    0x10, 0x02, 0xa3, 0x44, 0x13, 0xf5, 0x93, 0xb0, 0xcc, 0x6e, 0xd1, 0x32,
    0x27, 0x85, 0x0f, 0x9d,
  ]

  function __OpenPSIDInit() {
    var mac = String(g_Config.sMACAddress).split(":")
    var i
    for (i = 0; i < 6 && mac.length === 6; i++) {
      dummyOpenPSID[i] = parseInt(mac[i], 16) & 0xff
    }
  }

  // PPSSPP has nothing to do here either.
  function __OpenPSIDShutdown() {}

  function sceOpenPSIDGetOpenPSID(openPSIDPtr) {
    var i
    if (Memory_IsValidRange(openPSIDPtr, 16)) {
      for (i = 0; i < 16; i++) {
        Memory_Write_U8(dummyOpenPSID[i], openPSIDPtr + i)
      }
    }
    return 0
  }

  function Register_sceOpenPSID() {
    RegisterHLEModule("sceOpenPSID", [
      [0xc69bebce, sceOpenPSIDGetOpenPSID, "sceOpenPSIDGetOpenPSID", "i", "x"],
      [0xb29330de, power_return0, "sceOpenPSIDGetProductCode", "i", "x"],
    ])
  }

  function Register_sceOpenPSID_driver() {
    RegisterHLEModule("sceOpenPSID_driver", [
      [0x19d579f0, sceOpenPSIDGetOpenPSID, "sceOpenPSIDGetPSID", "i", "xx"],
      [0xc69bebce, sceOpenPSIDGetOpenPSID, "sceOpenPSIDGetOpenPSID", "i", "x"],
    ])
  }

  // Checks a signature with the public key of the system. PPSSPP does not
  // either: it says that it is right.
  function Register_sceDdrdb() {
    RegisterHLEModule("sceDdrdb", [
      [0xf013f8bf, power_return0, "sceDdrdb_F013F8BF", "i", "xx"],
    ])
  }

  // -------------------------------------------------- Core/HLE/sceDmac.cpp

  var dmac_memcpyDeadline = 0

  function __DmacInit() {
    dmac_memcpyDeadline = 0
  }

  // Returns how long it takes, in microseconds.
  function __DmacMemcpy(dst, src, size) {
    var skip = false
    var delayUs
    if (Memory_IsVRAMAddress(src) || Memory_IsVRAMAddress(dst)) {
      // The GPU deals with a range that is not valid.
      skip = gpu_PerformMemoryCopy(dst, src, size)
    }
    gpu_NotifyVideoCopy(dst, src, size)
    if (!skip) {
      if (Memory_IsValidRange(dst, size) && Memory_IsValidRange(src, size)) {
        Memory_Memcpy(dst, src, size)
      }
      mips_InvalidateICacheRange(dst, size)
    }
    // This number seems strangely reproducible.
    if (size < 272) {
      return 0
    }
    // About 225 MB/s: 236 bytes per microsecond.
    delayUs = Math.floor(size / 236)
    dmac_memcpyDeadline = CoreTiming_GetTicks() + usToCycles(delayUs)
    return delayUs
  }

  function dmac_check(dst, src, size) {
    if (size === 0) {
      return SCE_KERNEL_ERROR_INVALID_SIZE
    }
    if (!Memory_IsValidAddress(dst) || !Memory_IsValidAddress(src)) {
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }
    if (
      (dst + size) >>> 0 >= 0x80000000 ||
      (src + size) >>> 0 >= 0x80000000 ||
      size >= 0x80000000
    ) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    return 0
  }

  function sceDmacMemcpy(dst, src, size) {
    var error = dmac_check(dst, src, size)
    var delay
    if (error !== 0) {
      return error
    }
    delay = __DmacMemcpy(dst, src, size)
    return delay ? hleDelayResult(0, "dmac-memcpy", delay) : 0
  }

  function sceDmacTryMemcpy(dst, src, size) {
    var error = dmac_check(dst, src, size)
    if (error !== 0) {
      return error
    }
    if (dmac_memcpyDeadline > CoreTiming_GetTicks()) {
      return SCE_KERNEL_ERROR_BUSY
    }
    return sceDmacMemcpy(dst, src, size)
  }

  function Register_sceDmac() {
    RegisterHLEModule("sceDmac", [
      [0x617f3fe6, sceDmacMemcpy, "sceDmacMemcpy", "x", "xxx"],
      [0xd97f94d8, sceDmacTryMemcpy, "sceDmacTryMemcpy", "x", "xxx"],
    ])
  }

  // --------------------------------------------------- Core/HLE/sceUsb.cpp

  var USB_STATUS_STARTED = 0x002
  var USB_STATUS_DISCONNECTED = 0x010
  var USB_STATUS_CONNECTED = 0x020
  var USB_STATUS_DEACTIVATED = 0x100
  var USB_STATUS_ACTIVATED = 0x200

  var usb_started = false
  var usb_connected = true
  var usb_activated = false
  var usb_waitTimer = -1
  var usb_waitingThreads = []

  function UsbCurrentState() {
    if (!usb_started) {
      return 0
    }
    return (
      USB_STATUS_STARTED |
      (usb_connected ? USB_STATUS_CONNECTED : USB_STATUS_DISCONNECTED) |
      (usb_activated ? USB_STATUS_ACTIVATED : USB_STATUS_DEACTIVATED)
    )
  }

  function UsbMatchState(state, mode) {
    var match = state & UsbCurrentState()
    return mode === 0 ? match === state : match !== 0
  }

  function usb_removeWaitingThread(threadID) {
    var i = usb_waitingThreads.indexOf(threadID)
    if (i >= 0) {
      usb_waitingThreads.splice(i, 1)
    }
  }

  function UsbSetTimeout(timeoutPtr) {
    if (Memory_IsValidRange(timeoutPtr, 4)) {
      // UsbWaitExecTimeout runs later, unless it is cancelled.
      CoreTiming_ScheduleEvent(
        usToCycles(Memory_Read_U32(timeoutPtr)),
        usb_waitTimer,
        __KernelGetCurThread()
      )
    }
  }

  function UsbWaitExecTimeout(threadID) {
    var timeoutPtr
    usb_removeWaitingThread(threadID)
    // The thread may have been released since, and the event stays.
    if (!__KernelGetWaitID(threadID, WAITTYPE_USB)) {
      return
    }
    timeoutPtr = __KernelGetWaitTimeoutPtr(threadID)
    if (Memory_IsValidRange(timeoutPtr, 4)) {
      Memory_Write_U32(0, timeoutPtr)
    }
    __KernelResumeThreadFromWait(threadID, SCE_ERROR_USB_WAIT_TIMEOUT)
    __KernelReSchedule("wait timed out")
  }

  function UsbUpdateState() {
    var wokeThreads = false
    var i
    var threadID
    var state
    var timeoutPtr
    for (i = 0; i < usb_waitingThreads.length; i++) {
      threadID = usb_waitingThreads[i]
      state = __KernelGetWaitID(threadID, WAITTYPE_USB)
      // 0 is one that does not wait for USB any more.
      if (state && UsbMatchState(state, __KernelGetWaitValue(threadID))) {
        usb_waitingThreads.splice(i--, 1)
        timeoutPtr = __KernelGetWaitTimeoutPtr(threadID)
        if (Memory_IsValidRange(timeoutPtr, 4)) {
          Memory_Write_U32(
            cyclesToUs(
              Math.max(CoreTiming_UnscheduleEvent(usb_waitTimer, threadID), 0)
            ),
            timeoutPtr
          )
        }
        __KernelResumeThreadFromWait(threadID, UsbCurrentState())
        wokeThreads = true
      }
    }
    if (wokeThreads) {
      hleReSchedule("usb state change")
    }
  }

  function __UsbInit() {
    usb_started = false
    usb_connected = true
    usb_activated = false
    usb_waitingThreads = []
    usb_waitTimer = CoreTiming_RegisterEvent(
      "UsbWaitTimeout",
      UsbWaitExecTimeout
    )
  }

  function sceUsbStart() {
    usb_started = true
    UsbUpdateState()
    return 0
  }

  function sceUsbStop() {
    usb_started = false
    UsbUpdateState()
    return 0
  }

  function sceUsbGetState() {
    return usb_started ? UsbCurrentState() : 0x80243007
  }

  function sceUsbActivate() {
    usb_activated = true
    UsbUpdateState()
    return 0
  }

  function sceUsbDeactivate() {
    usb_activated = false
    UsbUpdateState()
    return 0
  }

  function sceUsbWaitState(state, waitMode, timeoutPtr) {
    var threadID
    hleEatCycles(10000)
    if (waitMode >= 2) {
      return SCE_KERNEL_ERROR_ILLEGAL_MODE
    }
    if (state === 0) {
      return SCE_KERNEL_ERROR_EVF_ILPAT
    }
    if (UsbMatchState(state, waitMode)) {
      return UsbCurrentState()
    }
    // It has to wait as long as it takes.
    threadID = __KernelGetCurThread()
    usb_removeWaitingThread(threadID)
    usb_waitingThreads.push(threadID)
    UsbSetTimeout(timeoutPtr)
    __KernelWaitCurThread(
      WAITTYPE_USB,
      state,
      waitMode,
      timeoutPtr,
      false,
      "usb state waited"
    )
    return 0
  }

  function Register_sceUsb() {
    RegisterHLEModule("sceUsbstor", [
      [0x60066cfe, null, "sceUsbstorGetStatus", "", ""],
    ])
    RegisterHLEModule("sceUsbstorBoot", [
      [0xe58818a8, power_return0, "sceUsbstorBootSetCapacity", "i", "x"],
      [0x594bbf95, null, "sceUsbstorBootSetLoadAddr", "", ""],
      [0x6d865ecd, null, "sceUsbstorBootGetDataSize", "", ""],
      [0xa1119f0d, null, "sceUsbstorBootSetStatus", "", ""],
      [0x1f080078, null, "sceUsbstorBootRegisterNotify", "", ""],
      [0xa55c9e16, null, "sceUsbstorBootUnregisterNotify", "", ""],
    ])
    RegisterHLEModule("sceUsb", [
      [0x8bfc3de8, power_return0, "sceUsb_8BFC3DE8", "i", "x"],
      [0xae5de6af, sceUsbStart, "sceUsbStart", "i", "sxx"],
      [0xc2464fa0, sceUsbStop, "sceUsbStop", "i", "sxx"],
      [0xc21645a4, sceUsbGetState, "sceUsbGetState", "i", ""],
      [0x4e537366, null, "sceUsbGetDrvList", "", ""],
      [0x112cc951, null, "sceUsbGetDrvState", "", ""],
      [0x586db82c, sceUsbActivate, "sceUsbActivate", "i", "x"],
      [0xc572a9c8, sceUsbDeactivate, "sceUsbDeactivate", "i", "x"],
      [0x5be0e002, sceUsbWaitState, "sceUsbWaitState", "x", "xip"],
      [0x616f2b61, power_return0, "sceUsbWaitStateCB", "x", "xip"],
      [0x1c360735, null, "sceUsbWaitCancel", "", ""],
    ])
  }

  // ------------------------------------------------ Core/HLE/sceUsbAcc.cpp
  // There is no real accessory, so its checks always pass.

  function Register_sceUsbAcc() {
    RegisterHLEModule("sceUsbAcc", [
      [0x79a1c743, power_return0, "sceUsbAccGetAuthStat", "i", ""],
      [0x0cd7d4aa, power_return0, "sceUsbAccGetInfo", "i", "x"],
    ])
  }

  // ------------------------------------------------ Core/HLE/sceUsbGps.cpp
  // JS: no location is asked to the browser. It says what PPSSPP says until
  // there is a real one: that it is in London, with 12 satellites.

  var GPS_STATE_OFF = 0
  var GPS_STATE_ON = 3
  var GPS_SATELLITES = 12
  var usbgps_status = GPS_STATE_OFF

  function __UsbGpsInit() {
    usbgps_status = GPS_STATE_OFF
  }

  function __UsbGpsShutdown() {
    usbgps_status = GPS_STATE_OFF
  }

  function sceUsbGpsGetState(stateAddr) {
    if (Memory_IsValidRange(stateAddr, 4)) {
      Memory_Write_U32(usbgps_status, stateAddr)
    }
    return 0
  }

  function sceUsbGpsOpen() {
    usbgps_status = GPS_STATE_ON
    return 0
  }

  function sceUsbGpsClose() {
    usbgps_status = GPS_STATE_OFF
    return 0
  }

  function sceUsbGpsGetData(gpsDataAddr, satDataAddr) {
    var now = new Date()
    var i
    var a
    if (Memory_IsValidRange(gpsDataAddr, 48)) {
      Memory_Write_U16(now.getUTCFullYear(), gpsDataAddr)
      Memory_Write_U16(now.getUTCMonth() + 1, gpsDataAddr + 2)
      Memory_Write_U16(now.getUTCDate(), gpsDataAddr + 4)
      Memory_Write_U16(now.getUTCHours(), gpsDataAddr + 6)
      Memory_Write_U16(now.getUTCMinutes(), gpsDataAddr + 8)
      Memory_Write_U16(now.getUTCSeconds(), gpsDataAddr + 10)
      Memory_Write_Float(0, gpsDataAddr + 12)
      Memory_Write_Float(1, gpsDataAddr + 16) // hdop
      Memory_Write_U32(513, gpsDataAddr + 20)
      Memory_Write_Float(51.510357, gpsDataAddr + 24) // latitude
      Memory_Write_Float(-0.116773, gpsDataAddr + 28) // longitude
      Memory_Write_Float(19, gpsDataAddr + 32) // altitude, m
      Memory_Write_Float(0, gpsDataAddr + 36)
      Memory_Write_Float(3, gpsDataAddr + 40) // speed, km/h
      Memory_Write_Float(35, gpsDataAddr + 44) // bearing
    }
    if (Memory_IsValidRange(satDataAddr, 196)) {
      Memory_Memset(satDataAddr, 0, 196)
      Memory_Write_U16(GPS_SATELLITES, satDataAddr)
      for (i = 0; i < GPS_SATELLITES; i++) {
        a = satDataAddr + 4 + i * 8
        Memory_Write_U8(i + 1, a) // id
        Memory_Write_U8(20, a + 1) // elevation
        Memory_Write_U16(i * 30, a + 2) // azimuth
        Memory_Write_U8(45, a + 4) // signal to noise
        Memory_Write_U8(i % 3 ? 1 : 0, a + 5) // good
      }
    }
    return 0
  }

  function Register_sceUsbGps() {
    RegisterHLEModule("sceUsbGps", [
      [0x268f95ca, null, "sceUsbGpsSetInitDataLocation", "", ""],
      [0x31f95cde, null, "sceUsbGpsGetPowerSaveMode", "", ""],
      [0x54d26aa4, power_return0, "sceUsbGpsGetInitDataLocation", "i", "x"],
      [0x5881c826, null, "sceUsbGpsGetStaticNavMode", "", ""],
      [0x63d1f89d, null, "sceUsbGpsResetInitialPosition", "", ""],
      [0x69e4aaa8, null, "sceUsbGpsSaveInitData", "", ""],
      [0x6eed4811, sceUsbGpsClose, "sceUsbGpsClose", "i", ""],
      [0x7c16ac3a, sceUsbGpsGetState, "sceUsbGpsGetState", "i", "x"],
      [0x934ec2b2, sceUsbGpsGetData, "sceUsbGpsGetData", "i", "xx"],
      [0x9d8f99e8, null, "sceUsbGpsSetPowerSaveMode", "", ""],
      [0x9f267d34, sceUsbGpsOpen, "sceUsbGpsOpen", "i", ""],
      [0xa259cd67, null, "sceUsbGpsReset", "", ""],
      [0xa8ed0bc2, null, "sceUsbGpsSetStaticNavMode", "", ""],
    ])
  }

  // ------------------------------------------------ Core/HLE/sceUsbMic.cpp
  // JS: as PPSSPP without a microphone: a read takes its time and then gives a
  // pattern, and one that does not block never fills its buffer.

  var AUDIOINPUT = 0
  var USBMIC = 1
  var CAMERAMIC = 2

  var usbmic_blockingResumeEvent = -1
  var usbmic_waitingThreads = [] // { threadID, addr, needSize }
  var usbmic_readDataLength = 0

  function __MicBlockingResume(threadID) {
    var i
    var j
    var info
    for (i = 0; i < usbmic_waitingThreads.length; i++) {
      info = usbmic_waitingThreads[i]
      if (
        info.threadID === threadID &&
        __KernelGetWaitID(threadID, WAITTYPE_MICINPUT)
      ) {
        for (j = 0; j < info.needSize; j++) {
          if (Memory_IsValidAddress(info.addr + j)) {
            Memory_Write_U8(j & 0xff, info.addr + j)
          }
        }
        __KernelResumeThreadFromWait(threadID, __KernelGetWaitValue(threadID))
        usbmic_readDataLength += info.needSize
        usbmic_waitingThreads.splice(i--, 1)
      }
    }
  }

  function __UsbMicInit() {
    usbmic_waitingThreads = []
    usbmic_readDataLength = 0
    usbmic_blockingResumeEvent = CoreTiming_RegisterEvent(
      "MicBlockingResume",
      __MicBlockingResume
    )
  }

  // In bytes. sceAudioGetInputLength asks for it too.
  function Microphone_getReadMicDataLength() {
    return usbmic_readDataLength
  }

  function __UsbMicShutdown() {
    usbmic_waitingThreads = []
  }

  // Also of sceAudioInput and the camera. block is true when left out.
  function __MicInput(maxSamples, sampleRate, bufAddr, type, block) {
    var size = maxSamples * 2
    var result = type === CAMERAMIC ? size : maxSamples
    if (sampleRate === 0) {
      return SCE_ERROR_USBMIC_INVALID_SAMPLERATE
    }
    if (maxSamples === 0 || maxSamples > 0x100000) {
      return SCE_ERROR_USBMIC_INVALID_MAX_SAMPLES
    }
    usbmic_readDataLength = 0
    if (block === false) {
      return result
    }
    CoreTiming_ScheduleEvent(
      usToCycles(Math.floor((maxSamples * 1000000) / sampleRate)),
      usbmic_blockingResumeEvent,
      __KernelGetCurThread()
    )
    usbmic_waitingThreads.push({
      threadID: __KernelGetCurThread(),
      addr: bufAddr,
      needSize: size,
    })
    // The wait value is what the thread gets back when it is woken.
    __KernelWaitCurThread(
      WAITTYPE_MICINPUT,
      1,
      result,
      0,
      false,
      "blocking microphone"
    )
    return result
  }

  // Whether the thread had to wait for the end of a read that does not block.
  function __MicWaitInputEnd() {
    return false
  }

  function __MicPollInputEnd() {
    return 0
  }

  function usbmic_input(maxSamples, sampleRate, bufAddr, block) {
    if (!Memory_IsValidAddress(bufAddr)) {
      return -1
    }
    if (maxSamples === 0 || (maxSamples & 0x3f) !== 0) {
      return SCE_ERROR_USBMIC_INVALID_MAX_SAMPLES
    }
    if (sampleRate !== 44100 && sampleRate !== 22050 && sampleRate !== 11025) {
      return SCE_ERROR_USBMIC_INVALID_SAMPLERATE
    }
    return __MicInput(maxSamples, sampleRate, bufAddr, USBMIC, block)
  }

  function sceUsbMicInputBlocking(maxSamples, sampleRate, bufAddr) {
    return usbmic_input(maxSamples, sampleRate, bufAddr, true)
  }

  function sceUsbMicInput(maxSamples, sampleRate, bufAddr) {
    return usbmic_input(maxSamples, sampleRate, bufAddr, false)
  }

  function sceUsbMicGetInputLength() {
    return Math.floor(usbmic_readDataLength / 2)
  }

  function sceUsbMicWaitInputEnd() {
    // It switches threads, so that the others get to work: Beaterator needs it.
    return hleDelayResult(0, "MicWait", 100)
  }

  function Register_sceUsbMic() {
    RegisterHLEModule("sceUsbMic", [
      [0x06128e42, __MicPollInputEnd, "sceUsbMicPollInputEnd", "i", ""],
      [0x2e6dcdcd, sceUsbMicInputBlocking, "sceUsbMicInputBlocking", "i", "xxx"],
      [0x45310f07, power_return0, "sceUsbMicInputInitEx", "i", "x"],
      [0x5f7f368d, sceUsbMicInput, "sceUsbMicInput", "i", "xxx"],
      [0x63400e20, sceUsbMicGetInputLength, "sceUsbMicGetInputLength", "i", ""],
      [0xb8e536eb, power_return0, "sceUsbMicInputInit", "i", "iii"],
      [0xf899001c, sceUsbMicWaitInputEnd, "sceUsbMicWaitInputEnd", "i", ""],
    ])
  }

  // ------------------------------------------------ Core/HLE/sceUsbCam.cpp
  // JS: as PPSSPP without a camera: every frame and every picture is solid red,
  // which is what lets the games know that there is none (Invizimals).

  var USBCAM_NONE = 0
  var USBCAM_STILL = 1
  var USBCAM_STILL_EX = 2
  var USBCAM_VIDEO = 3
  var USBCAM_VIDEO_EX = 4

  // The controls of the image, by the ids of the driver.
  var USBCAM_CONTROL_BRIGHTNESS = 1
  var USBCAM_CONTROL_CONTRAST = 2
  var USBCAM_CONTROL_SATURATION = 3
  var USBCAM_CONTROL_SHARPNESS = 4
  var USBCAM_CONTROL_ZOOM = 5
  var USBCAM_CONTROL_REVERSE = 6
  var USBCAM_CONTROL_EFFECT = 7
  var USBCAM_CONTROL_RESOLUTION = 9
  var USBCAM_CONTROL_ANTIFLICKER = 0x10
  var USBCAM_CONTROL_EVLEVEL = 0x14

  // [width, height] by the resolution of the parameters.
  var USBCAM_SIZES = [
    [160, 120], [176, 144], [320, 240], [352, 288], [640, 480], [1024, 768],
    [1280, 960], [480, 272], [360, 272],
  ]
  var USBCAM_SIZES_EX = [
    [160, 120], [176, 144], [320, 240], [352, 288], [360, 272], [480, 272],
    [640, 480], [1024, 768], [1280, 960],
  ]

  // Microseconds between frames, by the framerate of the parameters.
  var USBCAM_INTERVALS = [
    266667, 200000, 133333, 100000, 66667, 50000, 33333, 16667,
  ]

  var usbcam_isVideo = false
  var usbcam_type = USBCAM_NONE
  var usbcam_micFrequency = 0
  // The parameters of the last setup: the four kinds share their place.
  var usbcam_param = new Int32Array(25)
  var usbcam_controls = {}
  var usbcam_lensCallback = -1
  var usbcam_frame = new Uint8Array(0) // JPEG
  var usbcam_nextFrame = 0 // the result of the read
  var usbcam_videoStartUs = 0
  var usbcam_readPending = false
  var usbcam_lastMicReadSize = 0
  var usbcam_micReadStartUs = 0
  var usbcam_stillPending = false
  var usbcam_stillSize = 0
  var usbcam_stillLength = 0

  function __UsbCamInit() {
    usbcam_isVideo = false
    usbcam_type = USBCAM_NONE
    usbcam_micFrequency = 0
    fillArray(usbcam_param, 0)
    // What the driver sets when the camera is plugged in.
    usbcam_controls = {}
    usbcam_controls[USBCAM_CONTROL_BRIGHTNESS] = 128
    usbcam_controls[USBCAM_CONTROL_CONTRAST] = 64
    usbcam_controls[USBCAM_CONTROL_SATURATION] = 125
    usbcam_controls[USBCAM_CONTROL_SHARPNESS] = 0
    usbcam_controls[USBCAM_CONTROL_ZOOM] = 10
    usbcam_controls[USBCAM_CONTROL_REVERSE] = 0
    usbcam_controls[USBCAM_CONTROL_EFFECT] = 0
    usbcam_controls[USBCAM_CONTROL_ANTIFLICKER] = 0
    usbcam_controls[USBCAM_CONTROL_EVLEVEL] = 0
    usbcam_lensCallback = -1
    usbcam_frame = new Uint8Array(0)
    usbcam_nextFrame = 0
    usbcam_readPending = false
    usbcam_lastMicReadSize = 0
    usbcam_micReadStartUs = 0
    usbcam_stillPending = false
    usbcam_stillSize = 0
    usbcam_stillLength = 0
  }

  function __UsbCamShutdown() {
    usbcam_isVideo = false
    usbcam_frame = new Uint8Array(0)
  }

  // A JPEG of solid red (Core/HW/Camera.cpp). JS: written by hand: only the
  // first block of each component says a colour, and the rest say "the same".
  function __cameraDummyImage(width, height) {
    // The quantized colour of red in Y, Cb and Cr: 8 * (value - 128) / 13 or 14.
    var dc = [-32, -25, 73]
    var head = [
      0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1,
      0, 1, 0, 0, 0xff, 0xdb, 0, 132,
    ]
    var out
    var mcus = Math.ceil(width / 16) * Math.ceil(height / 16)
    var bits = ""
    var i
    var j
    var n
    if (!mcus) {
      return new Uint8Array(0)
    }
    for (i = 0; i < 2; i++) {
      head.push(i)
      for (j = 0; j < 64; j++) {
        head.push(13 + i)
      }
    }
    head.push(
      0xff, 0xc0, 0, 17, 8, height >> 8, height & 0xff, width >> 8,
      width & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1
    )
    // Huffman: the sizes 0 to 7 of a DC are the codes of 4 bits 0000 to 0111,
    // and the only AC is the end of the block, 0.
    head.push(0xff, 0xc4, 0, 27, 0x00, 0, 0, 0, 8)
    for (i = 0; i < 12; i++) {
      head.push(0)
    }
    for (i = 0; i < 8; i++) {
      head.push(i)
    }
    head.push(0xff, 0xc4, 0, 20, 0x10, 1)
    for (i = 0; i < 16; i++) {
      head.push(0)
    }
    head.push(0xff, 0xda, 0, 12, 3, 1, 0, 2, 0, 3, 0, 0, 63, 0)

    // The first MCU: Y with its colour, three more Y, Cb and Cr.
    for (i = 0; i < 3; i++) {
      n = Math.abs(dc[i]).toString(2).length
      bits += ("000" + n.toString(2)).slice(-4)
      bits += (
        "0000000" + (dc[i] > 0 ? dc[i] : dc[i] + (1 << n) - 1).toString(2)
      ).slice(-n)
      bits += i === 0 ? "0000000000000000" : "0"
    }
    n = Math.ceil((bits.length + (mcus - 1) * 30) / 8)
    out = new Uint8Array(head.length + n + 2)
    out.set(head)
    for (i = 0; i < bits.length; i += 8) {
      out[head.length + (i >> 3)] = parseInt((bits + "0000000").substr(i, 8), 2)
    }
    // The last bits are ones.
    i = n * 8 - bits.length - (mcus - 1) * 30
    out[head.length + n - 1] |= (1 << i) - 1
    out[head.length + n] = 0xff
    out[head.length + n + 1] = 0xd9
    return out
  }

  function usbcam_isEx() {
    return usbcam_type === USBCAM_STILL_EX || usbcam_type === USBCAM_VIDEO_EX
  }

  function usbcam_redImage() {
    var size = usbcam_isEx()
      ? USBCAM_SIZES_EX[usbcam_param[2]]
      : USBCAM_SIZES[usbcam_param[1]]
    return size ? __cameraDummyImage(size[0], size[1]) : new Uint8Array(0)
  }

  function usbcam_setup(type, paramAddr, words) {
    var i
    if (Memory_IsValidRange(paramAddr, words * 4)) {
      for (i = 0; i < words; i++) {
        usbcam_param[i] = Memory_Read_U32(paramAddr + i * 4)
      }
    }
    usbcam_type = type
    return 0
  }

  // Copies what fits of the picture.
  function usbcam_copy(image, bufAddr, size) {
    Memory_MemcpyFrom(
      bufAddr,
      image.subarray(0, Math.min(image.length, size))
    )
  }

  function sceUsbCamSetupMic(paramAddr) {
    if (Memory_IsValidRange(paramAddr, 20)) {
      usbcam_micFrequency = Memory_Read_U32(paramAddr + 16)
    }
    return 0
  }

  function sceUsbCamSetupMicEx(paramAddr, workareaAddr, wasize) {
    var frequency
    if (wasize < 0x108) {
      return SCE_ERROR_USBCAM_BUFFER_TOO_SMALL
    }
    if (
      !Memory_IsValidRange(paramAddr, 0x24) ||
      !Memory_IsValidAddress(workareaAddr)
    ) {
      return SCE_ERROR_USBCAM_INVALID_ADDRESS
    }
    // Unlike the other one, it also takes 48 kHz.
    frequency = Memory_Read_U32(paramAddr + 0x1c)
    if (
      frequency !== 44100 &&
      frequency !== 22050 &&
      frequency !== 11025 &&
      frequency !== 48000
    ) {
      return SCE_ERROR_USBCAM_INVALID_FREQUENCY
    }
    usbcam_micFrequency = frequency
    return 0
  }

  function sceUsbCamReadMicBlocking(bufAddr, size) {
    if (!Memory_IsValidAddress(bufAddr)) {
      return -1
    }
    return __MicInput(size >>> 1, usbcam_micFrequency, bufAddr, CAMERAMIC, true)
  }

  function sceUsbCamReadMic(bufAddr, size) {
    if (!Memory_IsValidAddress(bufAddr)) {
      return -1
    }
    usbcam_lastMicReadSize = size
    usbcam_micReadStartUs = CoreTiming_GetGlobalTimeUs()
    return __MicInput(
      size >>> 1,
      usbcam_micFrequency,
      bufAddr,
      CAMERAMIC,
      false
    )
  }

  // The bytes of the last read, also when there is none pending.
  function sceUsbCamWaitReadMicEnd() {
    // Waits until the samples would have come, so that the thread that reads
    // does not spin.
    var frequency = usbcam_micFrequency || 44100
    var dueUs =
      usbcam_micReadStartUs +
      Math.floor((usbcam_lastMicReadSize * 1000000) / 2 / frequency)
    var nowUs = CoreTiming_GetGlobalTimeUs()
    if (dueUs > nowUs) {
      return hleDelayResult(usbcam_lastMicReadSize, "camera mic", dueUs - nowUs)
    }
    return usbcam_lastMicReadSize
  }

  function sceUsbCamGetMicDataLength() {
    return usbmic_readDataLength
  }

  function sceUsbCamSetupVideo(paramAddr) {
    return usbcam_setup(USBCAM_VIDEO, paramAddr, 12)
  }

  function sceUsbCamSetupVideoEx(paramAddr) {
    return usbcam_setup(USBCAM_VIDEO_EX, paramAddr, 25)
  }

  function sceUsbCamStartVideo() {
    usbcam_videoStartUs = CoreTiming_GetGlobalTimeUs()
    usbcam_frame = usbcam_redImage()
    usbcam_isVideo = true
    return 0
  }

  function sceUsbCamStopVideo() {
    usbcam_isVideo = false
    // A read pending across the stop ends with 0.
    if (usbcam_readPending) {
      usbcam_nextFrame = 0
    }
    return 0
  }

  // How long until the next frame of the camera.
  function usbcam_nextFrameWaitUs() {
    var interval =
      USBCAM_INTERVALS[
        usbcam_type === USBCAM_VIDEO_EX ? usbcam_param[3] : usbcam_param[2]
      ] || USBCAM_INTERVALS[6]
    return (
      interval -
      ((CoreTiming_GetGlobalTimeUs() - usbcam_videoStartUs) % interval)
    )
  }

  function sceUsbCamReadVideoFrameBlocking(bufAddr, size) {
    if (Memory_IsValidRange(bufAddr, size)) {
      usbcam_copy(usbcam_frame, bufAddr, size)
    }
    return hleDelayResult(
      Math.min(usbcam_frame.length, size),
      "camera frame",
      usbcam_nextFrameWaitUs()
    )
  }

  // Starts a read, which one of the two that follow ends. The frame is copied
  // now, and the wait supplies the delay until the next one.
  function sceUsbCamReadVideoFrame(bufAddr, size) {
    if (bufAddr === 0) {
      return SCE_ERROR_USBCAM_INVALID_POINTER
    }
    if (!usbcam_isVideo) {
      return SCE_ERROR_USBCAM_NOT_PENDING
    }
    if (usbcam_readPending) {
      return SCE_ERROR_USBCAM_BUSY
    }
    if (Memory_IsValidRange(bufAddr, size)) {
      usbcam_copy(usbcam_frame, bufAddr, size)
    }
    // One bigger than the buffer copies what fits, and the read says the error.
    usbcam_nextFrame =
      usbcam_frame.length > size
        ? SCE_ERROR_USBCAM_BUFFER_TOO_SMALL
        : usbcam_frame.length
    usbcam_readPending = true
    return 0
  }

  function sceUsbCamPollReadVideoFrameEnd() {
    if (!usbcam_readPending) {
      return SCE_ERROR_USBCAM_NOT_PENDING
    }
    usbcam_readPending = false
    return usbcam_nextFrame
  }

  function sceUsbCamWaitReadVideoFrameEnd() {
    if (!usbcam_readPending) {
      return SCE_ERROR_USBCAM_NOT_PENDING
    }
    usbcam_readPending = false
    return hleDelayResult(
      usbcam_nextFrame,
      "camera frame",
      usbcam_nextFrameWaitUs()
    )
  }

  function sceUsbCamGetReadVideoFrameSize() {
    return Math.max(usbcam_nextFrame, 0)
  }

  function sceUsbCamSetupStill(paramAddr) {
    return usbcam_setup(USBCAM_STILL, paramAddr, 6)
  }

  function sceUsbCamSetupStillEx(paramAddr) {
    return usbcam_setup(USBCAM_STILL_EX, paramAddr, 15)
  }

  function usbcam_isStillSetUp() {
    return usbcam_type === USBCAM_STILL || usbcam_type === USBCAM_STILL_EX
  }

  // Takes the picture. Returns 0 or the error.
  function usbcam_takeStill(bufAddr, size) {
    var image
    if (size < 0x40) {
      return SCE_ERROR_USBCAM_INVALID_SIZE
    }
    if (!Memory_IsValidRange(bufAddr, size)) {
      return SCE_ERROR_USBCAM_INVALID_ADDRESS
    }
    if (!usbcam_isStillSetUp()) {
      return SCE_ERROR_USBCAM_NOT_SET_UP
    }
    // Not while there is video.
    if (usbcam_isVideo || usbcam_stillPending) {
      return SCE_ERROR_USBCAM_BUSY
    }
    image = usbcam_redImage()
    usbcam_copy(image, bufAddr, size)
    usbcam_stillSize = size
    usbcam_stillLength = image.length
    return 0
  }

  function usbcam_stillResult() {
    return usbcam_stillLength > usbcam_stillSize
      ? SCE_ERROR_USBCAM_BUFFER_TOO_SMALL
      : usbcam_stillLength
  }

  function sceUsbCamStillInput(bufAddr, size) {
    var error = usbcam_takeStill(bufAddr, size)
    if (error === 0) {
      usbcam_stillPending = true
    }
    return error
  }

  function sceUsbCamStillInputBlocking(bufAddr, size) {
    return usbcam_takeStill(bufAddr, size) || usbcam_stillResult()
  }

  function sceUsbCamStillWaitInputEnd() {
    if (!usbcam_stillPending) {
      return SCE_ERROR_USBCAM_NOT_PENDING
    }
    usbcam_stillPending = false
    return usbcam_stillResult()
  }

  function sceUsbCamStillCancelInput() {
    if (!usbcam_stillPending) {
      return SCE_ERROR_USBCAM_NOT_PENDING
    }
    usbcam_stillPending = false
    return 0
  }

  function sceUsbCamStillGetInputLength() {
    if (!usbcam_isStillSetUp()) {
      return SCE_ERROR_USBCAM_NOT_SET_UP
    }
    return Math.min(usbcam_stillSize, usbcam_stillLength)
  }

  function usbcam_setControl(id, value) {
    value = value >>> 0
    switch (id) {
      case USBCAM_CONTROL_BRIGHTNESS:
      case USBCAM_CONTROL_CONTRAST:
      case USBCAM_CONTROL_SATURATION:
      case USBCAM_CONTROL_SHARPNESS:
        if (value >= 256) {
          return SCE_ERROR_USBCAM_INVALID_ADJUSTMENT
        }
        break
      case USBCAM_CONTROL_ZOOM:
        if (value !== 0 && (value < 10 || value > 80)) {
          return SCE_ERROR_USBCAM_OUT_OF_RANGE
        }
        break
      case USBCAM_CONTROL_REVERSE:
        value &= 0xffff
        break
      case USBCAM_CONTROL_EFFECT:
        break
      case USBCAM_CONTROL_RESOLUTION:
        return value < 9 ? 0 : SCE_ERROR_USBCAM_OUT_OF_RANGE
      case USBCAM_CONTROL_ANTIFLICKER:
        if (value >= 3) {
          return SCE_ERROR_USBCAM_OUT_OF_RANGE
        }
        break
      case USBCAM_CONTROL_EVLEVEL:
        if (value >= 17) {
          return SCE_ERROR_USBCAM_OUT_OF_RANGE
        }
        break
      default:
        return SCE_ERROR_USBCAM_UNKNOWN_CONTROL
    }
    usbcam_controls[id] = value
    return 0
  }

  // null for an id that is not known.
  function usbcam_getControl(id) {
    if (!usbcam_controls.hasOwnProperty(id)) {
      return null
    }
    if (id === USBCAM_CONTROL_REVERSE) {
      // Bit 16 is the opposite of the direction of the lens, which is 0.
      return usbcam_controls[id] | 0x10000
    }
    return id === USBCAM_CONTROL_EFFECT
      ? Math.min(usbcam_controls[id], 6)
      : usbcam_controls[id]
  }

  // The system functions of one control.
  function usbcam_setter(id) {
    return function (value) {
      return usbcam_setControl(id, value)
    }
  }

  function usbcam_getter(id) {
    return function (outAddr) {
      if (Memory_IsValidRange(outAddr, 4)) {
        Memory_Write_U32(usbcam_getControl(id), outAddr)
      }
      return 0
    }
  }

  // The bytes that the general call reads or writes for an id, 0 for an unknown
  // one.
  function usbcam_controlSize(id) {
    var index = (id & 0x7fffffff) >>> 0
    switch (id) {
      case 0xa:
      case 0x8000000a:
        return 12
      case 0xb:
      case 0xc:
      case 0x11:
      case 0x40000001:
      case 0x40000002:
      case 0x8000000b:
      case 0x8000000c:
      case 0x80000011:
      case 0xc0000001:
      case 0xc0000002:
        return 8
      case 0x8001:
        return 0x90
      case 0xc0000003:
        return 4
      case 0x80000009:
        return 0 // it is only set
    }
    return (index >= 1 && index <= 7) ||
      index === 9 ||
      (index >= 0xd && index <= 0x10) ||
      (index >= 0x12 && index <= 0x14)
      ? 4
      : 0
  }

  // The general call of the driver: bit 31 of the id is to get.
  function sceUsbCam_1E958148(id, ptr) {
    var size = usbcam_controlSize(id)
    var value
    if (ptr === 0) {
      return SCE_ERROR_USBCAM_INVALID_POINTER
    }
    if (size === 0) {
      return SCE_ERROR_USBCAM_UNKNOWN_CONTROL
    }
    if (!Memory_IsValidRange(ptr, size)) {
      return SCE_ERROR_USBCAM_INVALID_ADDRESS
    }
    if (id >= 0x80000000) {
      value = usbcam_getControl(id - 0x80000000)
      if (value === null) {
        // The ones without a name read as zero, and setting them does nothing.
        Memory_Memset(ptr, 0, size)
      } else {
        Memory_Write_U32(value, ptr)
      }
      return 0
    }
    value = usbcam_setControl(id, Memory_Read_U32(ptr))
    return value === SCE_ERROR_USBCAM_UNKNOWN_CONTROL ? 0 : value
  }

  function sceUsbCamRegisterLensRotationCallback(cbId) {
    if (!kernelObjects.Get(cbId, SCE_KERNEL_TMID_Callback)) {
      return SCE_ERROR_USBCAM_OUT_OF_RANGE
    }
    // A second one fails, and drops the first one too.
    if (usbcam_lensCallback > 0) {
      usbcam_lensCallback = -1
      return SCE_ERROR_USBCAM_CALLBACK_ALREADY_REGISTERED
    }
    // The lens never turns, so it is never called.
    usbcam_lensCallback = cbId
    return 0
  }

  function sceUsbCamUnregisterLensRotationCallback() {
    var old = usbcam_lensCallback
    if (old < 0) {
      return SCE_ERROR_USBCAM_NO_CALLBACK
    }
    usbcam_lensCallback = -1
    return old
  }

  function Register_sceUsbCam() {
    RegisterHLEModule("sceUsbCam", [
      [0x03ed7a82, sceUsbCamSetupMic, "sceUsbCamSetupMic", "i", "xxi"],
      [0x2e930264, sceUsbCamSetupMicEx, "sceUsbCamSetupMicEx", "i", "xxi"],
      [0x82a64030, power_return0, "sceUsbCamStartMic", "i", ""],
      [0x5145868a, power_return0, "sceUsbCamStopMic", "i", ""],
      [0x36636925, sceUsbCamReadMicBlocking, "sceUsbCamReadMicBlocking", "i", "xx"],
      [0x3dc0088e, sceUsbCamReadMic, "sceUsbCamReadMic", "i", "xx"],
      [0xb048a67d, sceUsbCamWaitReadMicEnd, "sceUsbCamWaitReadMicEnd", "i", ""],
      [0xf8847f60, null, "sceUsbCamPollReadMicEnd", "", ""],
      [0x5778b452, sceUsbCamGetMicDataLength, "sceUsbCamGetMicDataLength", "i", ""],
      [0x08aee98a, null, "sceUsbCamSetMicGain", "", ""],
      [0x17f7b2fb, sceUsbCamSetupVideo, "sceUsbCamSetupVideo", "i", "xxi"],
      [0xcfe9e999, sceUsbCamSetupVideoEx, "sceUsbCamSetupVideoEx", "i", "xxi"],
      [0x574a8c3f, sceUsbCamStartVideo, "sceUsbCamStartVideo", "i", ""],
      [0x6cf32cb9, sceUsbCamStopVideo, "sceUsbCamStopVideo", "i", ""],
      [0x7dac0c71, sceUsbCamReadVideoFrameBlocking, "sceUsbCamReadVideoFrameBlocking", "i", "xx"],
      [0x99d86281, sceUsbCamReadVideoFrame, "sceUsbCamReadVideoFrame", "i", "xx"],
      [0xf90b2293, sceUsbCamWaitReadVideoFrameEnd, "sceUsbCamWaitReadVideoFrameEnd", "i", ""],
      [0x41e73e95, sceUsbCamPollReadVideoFrameEnd, "sceUsbCamPollReadVideoFrameEnd", "i", ""],
      [0xdf9d0c92, sceUsbCamGetReadVideoFrameSize, "sceUsbCamGetReadVideoFrameSize", "i", ""],
      [0x3f0cf289, sceUsbCamSetupStill, "sceUsbCamSetupStill", "i", "x"],
      [0x0a41a298, sceUsbCamSetupStillEx, "sceUsbCamSetupStillEx", "i", "x"],
      [0x61be5cac, sceUsbCamStillInputBlocking, "sceUsbCamStillInputBlocking", "i", "xx"],
      [0xfb0a6c5d, sceUsbCamStillInput, "sceUsbCamStillInput", "i", "xx"],
      [0x7563afa1, sceUsbCamStillWaitInputEnd, "sceUsbCamStillWaitInputEnd", "i", ""],
      [0x1a46cfe7, sceUsbCamStillWaitInputEnd, "sceUsbCamStillPollInputEnd", "i", ""],
      [0xa720937c, sceUsbCamStillCancelInput, "sceUsbCamStillCancelInput", "i", ""],
      [0xe5959c36, sceUsbCamStillGetInputLength, "sceUsbCamStillGetInputLength", "i", ""],
      [0xf93c4669, power_return0, "sceUsbCamAutoImageReverseSW", "i", "i"],
      [0x11a1f128, null, "sceUsbCamGetAutoImageReverseState", "", ""],
      [0x4c34f553, power_return0, "sceUsbCamGetLensDirection", "i", ""],
      [0x383e9fa8, usbcam_getter(USBCAM_CONTROL_SATURATION), "sceUsbCamGetSaturation", "i", "p"],
      [0x6e205974, usbcam_setter(USBCAM_CONTROL_SATURATION), "sceUsbCamSetSaturation", "i", "i"],
      [0x70f522c5, usbcam_getter(USBCAM_CONTROL_BRIGHTNESS), "sceUsbCamGetBrightness", "i", "p"],
      [0x4f3d84d5, usbcam_setter(USBCAM_CONTROL_BRIGHTNESS), "sceUsbCamSetBrightness", "i", "i"],
      [0xa063a957, usbcam_getter(USBCAM_CONTROL_CONTRAST), "sceUsbCamGetContrast", "i", "p"],
      [0x09c26c7e, usbcam_setter(USBCAM_CONTROL_CONTRAST), "sceUsbCamSetContrast", "i", "i"],
      [0xfdb68c23, usbcam_getter(USBCAM_CONTROL_SHARPNESS), "sceUsbCamGetSharpness", "i", "p"],
      [0x622f83cc, usbcam_setter(USBCAM_CONTROL_SHARPNESS), "sceUsbCamSetSharpness", "i", "i"],
      [0x994471e0, usbcam_getter(USBCAM_CONTROL_EFFECT), "sceUsbCamGetImageEffectMode", "i", "p"],
      [0xd4876173, usbcam_setter(USBCAM_CONTROL_EFFECT), "sceUsbCamSetImageEffectMode", "i", "i"],
      [0x2bcd50c0, usbcam_getter(USBCAM_CONTROL_EVLEVEL), "sceUsbCamGetEvLevel", "i", "p"],
      [0x1d686870, usbcam_setter(USBCAM_CONTROL_EVLEVEL), "sceUsbCamSetEvLevel", "i", "i"],
      [0xd5279339, usbcam_getter(USBCAM_CONTROL_REVERSE), "sceUsbCamGetReverseMode", "i", "p"],
      [0x951bedf5, usbcam_setter(USBCAM_CONTROL_REVERSE), "sceUsbCamSetReverseMode", "i", "i"],
      [0x9e8aaf8d, usbcam_getter(USBCAM_CONTROL_ZOOM), "sceUsbCamGetZoom", "i", "p"],
      [0xc484901f, usbcam_setter(USBCAM_CONTROL_ZOOM), "sceUsbCamSetZoom", "i", "i"],
      [0xaa7d94ba, usbcam_getter(USBCAM_CONTROL_ANTIFLICKER), "sceUsbCamGetAntiFlicker", "i", "p"],
      [0x6784e6a8, usbcam_setter(USBCAM_CONTROL_ANTIFLICKER), "sceUsbCamSetAntiFlicker", "i", "i"],
      [0xd293a100, sceUsbCamRegisterLensRotationCallback, "sceUsbCamRegisterLensRotationCallback", "i", "x"],
      [0x41ee8797, sceUsbCamUnregisterLensRotationCallback, "sceUsbCamUnregisterLensRotationCallback", "i", ""],
      [0x1e958148, sceUsbCam_1E958148, "sceUsbCam_1E958148", "i", "xx"],
      // The version of the camera: 1 for one before 0x500.
      [0x00631d06, power_return1, "sceUsbCam_00631D06", "i", ""],
    ])
  }
