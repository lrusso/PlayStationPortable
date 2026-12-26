  // Core/HLE/sceKernelTime.cpp, Core/HLE/sceKernelAlarm.cpp,
  // Core/HLE/sceKernelVTimer.cpp: the system time, alarms and virtual timers.

  // The time when the game started, in seconds of UNIX.
  var kerneltime_start = 0

  function __KernelTimeInit() {
    var date = new Date()
    if (PSP_CoreParameter_compat.flags.DateLimited) {
      // Car Jack Streets(NPUZ00043) requires that the date cannot exceed a
      // certain time. 2011 year makes it work fine.
      date.setFullYear(2011)
    }
    kerneltime_start = Math.floor(date.getTime() / 1000)
  }

  function sceKernelGetSystemTime(sysclockPtr) {
    var t = CoreTiming_GetGlobalTimeUs()
    if (Memory_IsValid4AlignedRange(sysclockPtr, 8)) {
      Memory_Write_U64(t, sysclockPtr)
    }
    hleEatCycles(265)
    return 0
  }

  function sceKernelGetSystemTimeLow() {
    // This clock should tick at 1 Mhz.
    var t = CoreTiming_GetGlobalTimeUs()
    hleEatCycles(165)
    if (PSP_CoreParameter_compat.flags.KernelGetSystemTimeLowEatMoreCycles) {
      hleEatCycles(70000)
    }
    return lo32(t)
  }

  function sceKernelGetSystemTimeWide() {
    var t = CoreTiming_GetGlobalTimeUsScaled()
    hleEatCycles(250)
    return t
  }

  function sceKernelUSec2SysClock(usec, clockPtr) {
    if (Memory_IsValid4AlignedRange(clockPtr, 8)) {
      Memory_Write_U32(usec, clockPtr)
      Memory_Write_U32(0, clockPtr + 4)
    }
    hleEatCycles(165)
    return 0
  }

  function sceKernelUSec2SysClockWide(usec) {
    hleEatCycles(150)
    return usec >>> 0
  }

  // The low words of hi:lo / 1000000 and hi:lo % 1000000, exact for all the 64
  // bits: the high word leaves a remainder below 1000000, and that times 2^32
  // fits in a Number.
  function kerneltime_divMillion(lo, hi) {
    return Math.floor((((hi >>> 0) % 1000000) * 4294967296 + (lo >>> 0)) / 1000000)
  }

  function kerneltime_modMillion(lo, hi) {
    return (((hi >>> 0) % 1000000) * 4294967296 + (lo >>> 0)) % 1000000
  }

  function sceKernelSysClock2USec(sysclockPtr, highPtr, lowPtr) {
    var lo
    var hi
    if (!Memory_IsValidRange(sysclockPtr, 8)) {
      ERROR_LOG("sceKernel", "sceKernelSysClock2USec: Invalid sysclockPtr %08x", sysclockPtr)
      return -1
    }
    lo = Memory_Read_U32(sysclockPtr)
    hi = Memory_Read_U32(sysclockPtr + 4)
    if (Memory_IsValid4AlignedAddress(highPtr)) {
      Memory_Write_U32(kerneltime_divMillion(lo, hi), highPtr)
    }
    if (Memory_IsValid4AlignedAddress(lowPtr)) {
      // Without a pointer for the seconds, they stay in the microseconds
      // (pspautotests misc/timeconv).
      Memory_Write_U32(
        highPtr !== 0 ? kerneltime_modMillion(lo, hi) : lo,
        lowPtr
      )
    }
    hleEatCycles(415)
    return 0
  }

  function sceKernelSysClock2USecWide(lowClock, highClock, lowPtr, highPtr) {
    if (Memory_IsValid4AlignedAddress(lowPtr)) {
      Memory_Write_U32(kerneltime_divMillion(lowClock, highClock), lowPtr)
      if (Memory_IsValid4AlignedAddress(highPtr)) {
        Memory_Write_U32(kerneltime_modMillion(lowClock, highClock), highPtr)
      }
    } else if (Memory_IsValid4AlignedAddress(highPtr)) {
      Memory_Write_U32(lowClock, highPtr)
    }
    hleEatCycles(385)
    return 0
  }

  function sceKernelLibcClock() {
    var retVal = lo32(CoreTiming_GetGlobalTimeUs())
    hleEatCycles(330)
    return retVal
  }

  function sceKernelLibcTime(outPtr) {
    var t =
      kerneltime_start + Math.floor(CoreTiming_GetGlobalTimeUs() / 1000000)

    // The PSP sure takes its sweet time on this function.
    hleEatCycles(3385)

    if (Memory_IsValidAddress(outPtr)) {
      Memory_Write_U32(t, outPtr)
    } else if (outPtr !== 0) {
      return 0
    }
    return t
  }

  function sceKernelLibcGettimeofday(timeAddr, tzAddr) {
    var tv
    if (Memory_IsValidAddress(timeAddr)) {
      tv = __RtcTimeOfDay()
      Memory_Write_U32(tv.tv_sec, timeAddr)
      Memory_Write_U32(tv.tv_usec, timeAddr + 4)
    }
    hleEatCycles(1885)
    return 0
  }

  // -------------------------------------------------------------- alarms

  var NATIVEALARM_SIZE = 20

  var triggeredAlarm = []
  var alarmTimer = -1

  // JS: schedule is a Number, not exact above 2^53, and its two words go apart
  // for the status (threads/alarm/set asks for LONG_LONG_MAX).
  function PSPAlarm(handlerPtr, commonPtr) {
    this.type = SCE_KERNEL_TMID_Alarm
    this.name = "[Alarm]"
    this.size = NATIVEALARM_SIZE
    this.schedule = 0
    this.scheduleLo = 0
    this.scheduleHi = 0
    this.handlerPtr = handlerPtr
    this.commonPtr = commonPtr
  }

  // AlarmIntrHandler::run
  function __KernelAlarmIntrRun(pend) {
    var alarm
    if (triggeredAlarm.length === 0) {
      return false
    }
    alarm = kernelObjects.Get(triggeredAlarm[0], SCE_KERNEL_TMID_Alarm)
    if (!alarm) {
      // handleResult won't run, so the alarm is popped here, or every later
      // alarm runs this one's entry.
      triggeredAlarm.shift()
      return false
    }

    R[REG_PC] = alarm.handlerPtr
    R[MIPS_REG_A0] = alarm.commonPtr
    return true
  }

  // AlarmIntrHandler::handleResult
  function __KernelAlarmIntrHandleResult(pend) {
    var result = R[MIPS_REG_V0]
    var alarmID = triggeredAlarm.shift()
    var alarm

    // A non-zero result means to reschedule.
    if (result > 0) {
      alarm = kernelObjects.Get(alarmID, SCE_KERNEL_TMID_Alarm)
      // The handler can have deleted its own alarm, in which case there's
      // nothing to reschedule.
      if (alarm) {
        __KernelScheduleAlarm(alarm, result)
      }
    } else {
      if (result < 0) {
        WARN_LOG("sceKernel", "Alarm requested reschedule for negative value %u, ignoring", result)
      }
      // Delete the alarm if it's not rescheduled.
      kernelObjects.Destroy(alarmID, SCE_KERNEL_TMID_Alarm)
    }
  }

  function __KernelTriggerAlarm(uid, cyclesLate) {
    if (kernelObjects.Get(uid, SCE_KERNEL_TMID_Alarm)) {
      triggeredAlarm.push(uid)
      __TriggerInterrupt(
        PSP_INTR_IMMEDIATE,
        PSP_SYSTIMER0_INTR,
        PSP_INTR_SUB_NONE
      )
    }
  }

  function __KernelAlarmInit() {
    var handler = new IntrHandler(PSP_SYSTIMER0_INTR)
    handler.run = __KernelAlarmIntrRun
    handler.handleResult = __KernelAlarmIntrHandleResult
    triggeredAlarm = []
    __RegisterIntrHandler(PSP_SYSTIMER0_INTR, handler)
    // On hardware a thread that keeps running loses ~70us to an alarm handler,
    // and one the handler wakes runs ~50us after it (pspautotests
    // threads/scheduling/alarmcosts).
    __SetIntrHandlerCosts(PSP_SYSTIMER0_INTR, usToCycles(17), usToCycles(40))
    alarmTimer = CoreTiming_RegisterEvent("Alarm", __KernelTriggerAlarm)
  }

  // Re-arms an alarm from its handler's return value. That counts from the
  // previous deadline, so a repeating alarm doesn't drift by the time it takes
  // to get into and out of the handler (pspautotests threads/alarm/set) -
  // unless that's already gone by, say with interrupts suspended for a while,
  // when it counts from now instead of firing to catch up
  // (threads/alarm/alarm).
  function __KernelScheduleAlarm(alarm, micro) {
    var now = CoreTiming_GetGlobalTimeUs()
    alarm.schedule =
      alarm.schedule + micro > now ? alarm.schedule + micro : now + micro
    alarm.scheduleLo = lo32(alarm.schedule)
    alarm.scheduleHi = hi32(alarm.schedule)
    CoreTiming_ScheduleEvent(
      usToCycles(alarm.schedule - now),
      alarmTimer,
      alarm.uid
    )
  }

  function __KernelSetAlarm(microLo, microHi, handlerPtr, commonPtr) {
    var micro = u64(microLo, microHi)
    var alarm
    var now
    var lo
    if (!Memory_IsValidAddress(handlerPtr)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }

    alarm = new PSPAlarm(handlerPtr, commonPtr)
    kernelObjects.Create(alarm)

    // On hardware the call takes about 40us, and the alarm doesn't go off
    // sooner than about 215us after the deadline is taken however short it's
    // asked to be (pspautotests threads/scheduling/alarmcosts). The status
    // still shows the time asked for.
    hleEatCycles(usToCycles(20))
    now = CoreTiming_GetGlobalTimeUs()
    lo = lo32(now) + (microLo >>> 0)
    alarm.schedule = now + micro
    alarm.scheduleLo = lo32(lo)
    alarm.scheduleHi = (hi32(now) + microHi + hi32(lo)) | 0
    // Clamped to a few thousand years, so the conversion to cycles doesn't
    // overflow.
    CoreTiming_ScheduleEvent(
      usToCycles(Math.min(Math.max(micro, 215), 4503599627370496)),
      alarmTimer,
      alarm.uid
    )
    hleEatCycles(usToCycles(20))
    return alarm.uid
  }

  function sceKernelSetAlarm(micro, handlerPtr, commonPtr) {
    return __KernelSetAlarm(micro, 0, handlerPtr, commonPtr)
  }

  function sceKernelSetSysClockAlarm(microPtr, handlerPtr, commonPtr) {
    if (!Memory_IsValid4AlignedRange(microPtr, 8)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    return __KernelSetAlarm(
      Memory_Read_U32(microPtr),
      Memory_Read_U32(microPtr + 4),
      handlerPtr,
      commonPtr
    )
  }

  function sceKernelCancelAlarm(uid) {
    CoreTiming_UnscheduleEvent(alarmTimer, uid)
    return kernelObjects.Destroy(uid, SCE_KERNEL_TMID_Alarm)
      ? 0
      : SCE_KERNEL_ERROR_UNKNOWN_ALMID
  }

  function sceKernelReferAlarmStatus(uid, infoPtr) {
    var alarm = kernelObjects.Get(uid, SCE_KERNEL_TMID_Alarm)
    var size
    if (!alarm) {
      return SCE_KERNEL_ERROR_UNKNOWN_ALMID
    }
    if (!Memory_IsValidRange(infoPtr, 20)) {
      return -1
    }

    size = Memory_Read_U32(infoPtr) >>> 0

    // Alarms actually respect size and write (kinda) what it can hold.
    if (size > 0) {
      Memory_Write_U32(alarm.size, infoPtr)
    }
    if (size > 4) {
      Memory_Write_U32(alarm.scheduleLo, infoPtr + 4)
      Memory_Write_U32(alarm.scheduleHi, infoPtr + 8)
    }
    if (size > 12) {
      Memory_Write_U32(alarm.handlerPtr, infoPtr + 12)
    }
    if (size > 16) {
      Memory_Write_U32(alarm.commonPtr, infoPtr + 16)
    }
    return 0
  }

  // ------------------------------------------------------- virtual timers

  var vtimerTimer = -1
  var runningVTimer = 0
  var vtimers = []

  var NATIVEVTIMER_SIZE = 72
  var VTIMER_HANDLER_STACK_SPACE = 48

  // The 64-bit times are Numbers taken as signed: -1 is the highest u64.
  function VTimer(name) {
    this.type = SCE_KERNEL_TMID_VTimer
    this.name = name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
    this.active = 0
    this.base = 0
    this.current = 0
    this.schedule = 0
    this.handlerAddr = 0
    this.commonAddr = 0
  }

  // JS: an argument of type X is a u64, not exact above 2^53. The two functions
  // with one have it in a2 and a3: a high value is read again, signed.
  function vtimer_wideArg(time) {
    return time >= 9007199254740992 ? s64(R[MIPS_REG_A2], R[MIPS_REG_A3]) : time
  }

  function __getVTimerRunningTime(vt) {
    return vt.active === 0 ? 0 : CoreTiming_GetGlobalTimeUs() - vt.base
  }

  function __getVTimerCurrentTime(vt) {
    return vt.current + __getVTimerRunningTime(vt)
  }

  // A timer that's cancelled, stopped or given a new handler while its interrupt
  // is pending doesn't run (threads/vtimers/pending/cancelpending). The entry
  // stays, as an id that's never valid, for the interrupt to pop: see
  // sceKernelDeleteVTimer.
  function __KernelForgetPendingVTimer(id) {
    var i
    for (i = 0; i < vtimers.length; i++) {
      if (vtimers[i] === id) {
        vtimers[i] = 0
      }
    }
  }

  function __KernelCancelVTimer(id) {
    var vt = kernelObjects.Get(id, SCE_KERNEL_TMID_VTimer)
    if (!vt) {
      return SCE_KERNEL_ERROR_UNKNOWN_VTID
    }
    CoreTiming_UnscheduleEvent(vtimerTimer, id)
    __KernelForgetPendingVTimer(id)
    vt.handlerAddr = 0
    return 0
  }

  function __KernelScheduleVTimer(vt, schedule) {
    var goalUs
    var now
    CoreTiming_UnscheduleEvent(vtimerTimer, vt.uid)

    vt.schedule = schedule

    if (vt.active === 1 && vt.handlerAddr !== 0) {
      // The "real" base is base + current.  But when setting the time, base is
      // important. The schedule is relative to those.
      if (schedule >= 0 && schedule < 250) {
        schedule = 250
      }
      goalUs = vt.base + schedule - vt.current
      now = CoreTiming_GetGlobalTimeUs()
      CoreTiming_ScheduleEvent(
        usToCycles(goalUs < now + 250 ? 250 : goalUs - now),
        vtimerTimer,
        vt.uid
      )
    }
  }

  function __rescheduleVTimer(id, delay) {
    var vt = kernelObjects.Get(id, SCE_KERNEL_TMID_VTimer)
    if (vt) {
      __KernelScheduleVTimer(vt, vt.schedule + delay)
    }
  }

  // VTimerIntrHandler::run
  function __KernelVTimerIntrRun(pend) {
    var vtimer
    var argArea
    if (vtimers.length === 0) {
      return false
    }
    vtimer = kernelObjects.Get(vtimers[0], SCE_KERNEL_TMID_VTimer)
    if (!vtimer) {
      // Deleted (or cancelled, stopped or given a new handler) while its
      // interrupt was pending. handleResult won't run, so it's popped here.
      vtimers.shift()
      return false
    }

    // Reserve some stack space for arguments.
    argArea = R[MIPS_REG_SP]
    R[MIPS_REG_SP] -= VTIMER_HANDLER_STACK_SPACE
    if (
      Memory_IsValidRange(
        argArea - VTIMER_HANDLER_STACK_SPACE,
        VTIMER_HANDLER_STACK_SPACE
      )
    ) {
      Memory_Write_U64(vtimer.schedule, argArea - 16)
      Memory_Write_U64(__getVTimerCurrentTime(vtimer), argArea - 8)
    }

    R[REG_PC] = vtimer.handlerAddr
    R[MIPS_REG_A0] = vtimer.uid
    R[MIPS_REG_A1] = argArea - 16
    R[MIPS_REG_A2] = argArea - 8
    R[MIPS_REG_A3] = vtimer.commonAddr

    runningVTimer = vtimer.uid
    return true
  }

  // VTimerIntrHandler::handleResult
  function __KernelVTimerIntrHandleResult(pend) {
    var result = R[MIPS_REG_V0] >>> 0
    var vtimerID = vtimers.shift()

    R[MIPS_REG_SP] += VTIMER_HANDLER_STACK_SPACE
    runningVTimer = 0

    if (result === 0) {
      __KernelCancelVTimer(vtimerID)
    } else {
      __rescheduleVTimer(vtimerID, result)
    }
  }

  function __KernelTriggerVTimer(uid, cyclesLate) {
    if (kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)) {
      vtimers.push(uid)
      __TriggerInterrupt(
        PSP_INTR_IMMEDIATE,
        PSP_SYSTIMER1_INTR,
        PSP_INTR_SUB_NONE
      )
    }
  }

  function __KernelVTimerInit() {
    var handler = new IntrHandler(PSP_SYSTIMER1_INTR)
    handler.run = __KernelVTimerIntrRun
    handler.handleResult = __KernelVTimerIntrHandleResult
    vtimers = []
    __RegisterIntrHandler(PSP_SYSTIMER1_INTR, handler)
    vtimerTimer = CoreTiming_RegisterEvent("VTimer", __KernelTriggerVTimer)

    // Intentionally starts at 0.  This explains the behavior where 0 is treated
    // differently outside a timer.
    runningVTimer = 0
  }

  function sceKernelCreateVTimer(name, optParamAddr) {
    if (name === null) {
      return SCE_KERNEL_ERROR_ERROR
    }
    return kernelObjects.Create(new VTimer(name))
  }

  function sceKernelDeleteVTimer(uid) {
    // Its entry in vtimers stays: each one belongs to a pending interrupt, which
    // pops it when it runs (or right away, finding the timer gone), so erasing
    // it here would hand that interrupt to the next timer's entry, or to an
    // empty list if the handler is deleting its own timer.
    return kernelObjects.Destroy(uid, SCE_KERNEL_TMID_VTimer)
      ? 0
      : SCE_KERNEL_ERROR_UNKNOWN_VTID
  }

  function sceKernelGetVTimerBase(uid, baseClockAddr) {
    var vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    if (!vt) {
      return SCE_KERNEL_ERROR_UNKNOWN_VTID
    }
    if (Memory_IsValid4AlignedRange(baseClockAddr, 8)) {
      Memory_Write_U64(vt.base, baseClockAddr)
    }
    return 0
  }

  function sceKernelGetVTimerBaseWide(uid) {
    var vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    return vt ? vt.base : -1
  }

  function sceKernelGetVTimerTime(uid, timeClockAddr) {
    var vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    if (!vt) {
      return SCE_KERNEL_ERROR_UNKNOWN_VTID
    }
    if (Memory_IsValid4AlignedRange(timeClockAddr, 8)) {
      Memory_Write_U64(__getVTimerCurrentTime(vt), timeClockAddr)
    }
    return 0
  }

  function sceKernelGetVTimerTimeWide(uid) {
    var vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    // Strange error code! But, it matches tests.
    return vt ? __getVTimerCurrentTime(vt) : -1
  }

  function __KernelSetVTimer(vt, time) {
    var current = __getVTimerCurrentTime(vt)
    vt.current = time - __getVTimerRunningTime(vt)

    // Run if we're now passed the schedule.
    __KernelScheduleVTimer(vt, vt.schedule)
    return current
  }

  function sceKernelSetVTimerTime(uid, timeClockAddr) {
    var vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    if (!vt) {
      return SCE_KERNEL_ERROR_UNKNOWN_VTID
    }
    if (Memory_IsValid4AlignedRange(timeClockAddr, 8)) {
      Memory_Write_U64(
        __KernelSetVTimer(vt, Memory_Read_S64(timeClockAddr)),
        timeClockAddr
      )
    }
    return 0
  }

  function sceKernelSetVTimerTimeWide(uid, timeClock) {
    var vt
    if (__IsInInterrupt()) {
      return -1
    }
    vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    // Strange error code! But, it matches tests.
    return vt ? __KernelSetVTimer(vt, vtimer_wideArg(timeClock)) : -1
  }

  function __startVTimer(vt) {
    vt.active = 1
    vt.base = CoreTiming_GetGlobalTimeUs()

    if (vt.handlerAddr !== 0) {
      __KernelScheduleVTimer(vt, vt.schedule)
    }
  }

  function sceKernelStartVTimer(uid) {
    var vt
    hleEatCycles(12200)
    if (uid === runningVTimer) {
      return SCE_KERNEL_ERROR_ILLEGAL_VTID
    }
    vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    if (!vt) {
      return SCE_KERNEL_ERROR_UNKNOWN_VTID
    }
    if (vt.active) {
      return 1
    }
    __startVTimer(vt)
    return 0
  }

  function __stopVTimer(vt) {
    // This increases (__getVTimerCurrentTime includes current.)
    vt.current = __getVTimerCurrentTime(vt)
    vt.active = 0
    vt.base = 0
    __KernelForgetPendingVTimer(vt.uid)
  }

  function sceKernelStopVTimer(uid) {
    var vt
    if (uid === runningVTimer) {
      return SCE_KERNEL_ERROR_ILLEGAL_VTID
    }
    vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    if (!vt) {
      return SCE_KERNEL_ERROR_UNKNOWN_VTID
    }
    if (vt.active === 0) {
      return 0
    }
    __stopVTimer(vt)
    return 1
  }

  function vtimer_setHandler(vt, schedule, handlerFuncAddr, commonAddr) {
    __KernelForgetPendingVTimer(vt.uid)
    vt.handlerAddr = handlerFuncAddr
    if (handlerFuncAddr) {
      vt.commonAddr = commonAddr
      __KernelScheduleVTimer(vt, schedule)
    } else {
      __KernelScheduleVTimer(vt, vt.schedule)
    }
  }

  function sceKernelSetVTimerHandler(
    uid,
    scheduleAddr,
    handlerFuncAddr,
    commonAddr
  ) {
    var vt
    var schedule = 0
    hleEatCycles(900)
    if (uid === runningVTimer) {
      return SCE_KERNEL_ERROR_ILLEGAL_VTID
    }
    vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    if (!vt) {
      return SCE_KERNEL_ERROR_UNKNOWN_VTID
    }

    hleEatCycles(2000)
    if (Memory_IsValidAddress(scheduleAddr)) {
      schedule = Memory_Read_S64(scheduleAddr)
    } else {
      ERROR_LOG("sceKernel", "sceKernelSetVTimerHandler: invalid schedule address %08x", scheduleAddr)
    }
    vtimer_setHandler(vt, schedule, handlerFuncAddr, commonAddr)
    return 0
  }

  function sceKernelSetVTimerHandlerWide(
    uid,
    schedule,
    handlerFuncAddr,
    commonAddr
  ) {
    var vt
    hleEatCycles(900)
    if (uid === runningVTimer) {
      return SCE_KERNEL_ERROR_ILLEGAL_VTID
    }
    vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    if (!vt) {
      return SCE_KERNEL_ERROR_UNKNOWN_VTID
    }
    vtimer_setHandler(
      vt,
      vtimer_wideArg(schedule),
      handlerFuncAddr,
      commonAddr
    )
    return 0
  }

  function sceKernelCancelVTimerHandler(uid) {
    if (uid === runningVTimer) {
      return SCE_KERNEL_ERROR_ILLEGAL_VTID
    }
    //__cancelVTimer checks if uid is valid
    return __KernelCancelVTimer(uid)
  }

  function sceKernelReferVTimerStatus(uid, statusAddr) {
    var vt = kernelObjects.Get(uid, SCE_KERNEL_TMID_VTimer)
    var status
    var size
    var tail
    if (!vt) {
      return SCE_KERNEL_ERROR_UNKNOWN_VTID
    }

    if (Memory_IsValid4AlignedAddress(statusAddr)) {
      size = Math.min(Memory_Read_U32(statusAddr) >>> 0, NATIVEVTIMER_SIZE)
      // Only size bytes change: what follows them is put back.
      status = Memory_GetBytes(statusAddr, NATIVEVTIMER_SIZE)
      tail = new Uint8Array(status.subarray(size))
      Memory_Write_U32(NATIVEVTIMER_SIZE, statusAddr)
      Memory_WriteString(
        statusAddr + 4,
        vt.name,
        KERNELOBJECT_MAX_NAME_LENGTH + 1
      )
      Memory_Write_U32(vt.active, statusAddr + 36)
      Memory_Write_U64(vt.base, statusAddr + 40)
      Memory_Write_U64(__getVTimerCurrentTime(vt), statusAddr + 48)
      Memory_Write_U64(vt.schedule, statusAddr + 56)
      Memory_Write_U32(vt.handlerAddr, statusAddr + 64)
      Memory_Write_U32(vt.commonAddr, statusAddr + 68)
      status.set(tail, size)
    }
    return 0
  }

  // Not sure why this is exposed...
  function _sceKernelReturnFromTimerHandler() {
    ERROR_LOG("sceKernel", "_sceKernelReturnFromTimerHandler - should not be called!")
  }
