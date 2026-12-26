  // Core/HLE/sceKernelSemaphore.cpp, Core/HLE/sceKernelEventFlag.cpp,
  // Core/HLE/sceKernelMutex.cpp: semaphores, event flags, mutexes and light
  // mutexes.
  //
  // The fields of the native structs (NativeSemaphore...) are properties of the
  // objects, written in the layout of the PSP by the Refer functions.
  // waitingThreads is a list of thread ids (event flags: of objects with a
  // threadID). The bool &wokeThreads of the C++ is an object, { value }.
  var PSP_SEMA_ATTR_FIFO = 0
  var PSP_SEMA_ATTR_PRIORITY = 0x100

  // size, name[32] and the rest of the words: what every Refer*Status writes.
  function sync_writeInfo(infoPtr, name, words) {
    var i
    Memory_Write_U32(36 + words.length * 4, infoPtr)
    Memory_WriteString(infoPtr + 4, name, KERNELOBJECT_MAX_NAME_LENGTH + 1)
    for (i = 0; i < words.length; i++) {
      Memory_Write_U32(words[i], infoPtr + 36 + i * 4)
    }
  }

  function PSPSemaphore(name, attr, initVal, maxVal) {
    this.type = SCE_KERNEL_TMID_Semaphore
    this.name = name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
    this.attr = attr
    this.initCount = initVal
    this.currentCount = initVal
    this.maxCount = maxVal
    this.numWaitThreads = 0
    this.waitingThreads = []
    // Key is the callback id it was for, or if no callback, the thread id.
    this.pausedWaits = {}
  }

  function __KernelSemaInit() {
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_SEMA,
      __KernelSemaBeginCallback,
      __KernelSemaEndCallback,
      __KernelSemaTimeout
    )
  }

  // Returns whether the thread should be removed.
  function __KernelUnlockSemaForThread(s, threadID, result, woke) {
    var wVal
    if (!HLEKernel_VerifyWait(threadID, WAITTYPE_SEMA, s.uid)) {
      return true
    }

    // If result is an error code, we're just letting it go.
    if (result === 0) {
      wVal = __KernelGetWaitValue(threadID) | 0
      if (wVal > s.currentCount) {
        return false
      }
      s.currentCount = (s.currentCount - wVal) | 0
    }

    HLEKernel_WriteRemainingTimeout(threadID, __KernelGetWaitTimeoutPtr(threadID))

    __KernelResumeThreadFromWait(threadID, result)
    woke.value = true
    return true
  }

  function __KernelSemaBeginCallback(threadID, prevCallbackId) {
    var result = HLEKernel_WaitBeginCallback(
      SCE_KERNEL_TMID_Semaphore,
      WAITTYPE_SEMA,
      threadID,
      prevCallbackId
    )
    if (result !== HLEKernel_WAIT_CB_SUCCESS) {
      WARN_LOG("sceKernel", "sceKernelWaitSemaCB: beginning callback with bad wait id?")
    }
  }

  function __KernelSemaEndCallback(threadID, prevCallbackId) {
    HLEKernel_WaitEndCallback(
      SCE_KERNEL_TMID_Semaphore,
      WAITTYPE_SEMA,
      threadID,
      prevCallbackId,
      __KernelUnlockSemaForThread
    )
  }

  // Resume all waiting threads (for delete / cancel.)
  function sceKernelCancelSema(id, newCount, numWaitThreadsPtr) {
    var s = kernelObjects.Get(id, SCE_KERNEL_TMID_Semaphore)
    if (!s) {
      return SCE_KERNEL_ERROR_UNKNOWN_SEMID
    }
    if (newCount > s.maxCount) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }

    s.numWaitThreads = s.waitingThreads.length
    if (Memory_IsValidAddress(numWaitThreadsPtr)) {
      Memory_Write_U32(s.numWaitThreads, numWaitThreadsPtr)
    }

    s.currentCount = newCount < 0 ? s.initCount : newCount

    if (
      HLEKernel_ClearWaitingThreads(
        s,
        SCE_KERNEL_ERROR_WAIT_CANCEL,
        __KernelUnlockSemaForThread
      )
    ) {
      hleReSchedule("semaphore canceled")
    }
    return 0
  }

  function sceKernelCreateSema(name, attr, initVal, maxVal, optionPtr) {
    if (name === null) {
      return SCE_KERNEL_ERROR_ERROR
    }
    if (attr >>> 0 >= 0x200) {
      WARN_LOG("sceKernel", "sceKernelCreateSema: invalid attr %08x", attr)
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }
    // Many games pass garbage in optionPtr. threadman.prx never reads it.
    return kernelObjects.Create(new PSPSemaphore(name, attr, initVal, maxVal))
  }

  function sceKernelDeleteSema(id) {
    var s = kernelObjects.Get(id, SCE_KERNEL_TMID_Semaphore)
    if (!s) {
      return SCE_KERNEL_ERROR_UNKNOWN_SEMID
    }
    if (
      HLEKernel_ClearWaitingThreads(
        s,
        SCE_KERNEL_ERROR_WAIT_DELETE,
        __KernelUnlockSemaForThread
      )
    ) {
      hleReSchedule("semaphore deleted")
    }
    kernelObjects.Destroy(id, SCE_KERNEL_TMID_Semaphore)
    return 0
  }

  function sceKernelReferSemaStatus(id, infoPtr) {
    var s = kernelObjects.Get(id, SCE_KERNEL_TMID_Semaphore)
    if (!s) {
      return SCE_KERNEL_ERROR_UNKNOWN_SEMID
    }
    if (!Memory_IsValidRange(infoPtr, 56)) {
      return -1
    }
    HLEKernel_CleanupWaitingThreads(WAITTYPE_SEMA, id, s.waitingThreads)
    s.numWaitThreads = s.waitingThreads.length
    if (Memory_Read_U32(infoPtr) !== 0) {
      sync_writeInfo(infoPtr, s.name, [
        s.attr,
        s.initCount,
        s.currentCount,
        s.maxCount,
        s.numWaitThreads,
      ])
    }
    return 0
  }

  function sceKernelSignalSema(id, signal) {
    var s = kernelObjects.Get(id, SCE_KERNEL_TMID_Semaphore)
    var woke
    var i
    if (!s) {
      return SCE_KERNEL_ERROR_UNKNOWN_SEMID
    }
    if (s.currentCount + signal - s.waitingThreads.length > s.maxCount) {
      return SCE_KERNEL_ERROR_SEMA_OVF
    }

    s.currentCount = (s.currentCount + signal) | 0

    if (s.waitingThreads.length) {
      if ((s.attr & PSP_SEMA_ATTR_PRIORITY) !== 0) {
        HLEKernel_SortWaitingThreadsByPriority(s.waitingThreads)
      }

      woke = { value: false }
      i = 0
      while (i < s.waitingThreads.length) {
        if (__KernelUnlockSemaForThread(s, s.waitingThreads[i], 0, woke)) {
          s.waitingThreads.splice(i, 1)
          // From the start again.
          i = 0
        } else {
          i++
        }
      }

      if (woke.value) {
        hleReSchedule("semaphore signaled")
      }
    }

    hleEatCycles(900)
    return 0
  }

  function __KernelSemaTimeout(threadID, cyclesLate) {
    var uid = __KernelGetWaitID(threadID, WAITTYPE_SEMA)
    var woke
    var s

    HLEKernel_WaitExecTimeout(SCE_KERNEL_TMID_Semaphore, WAITTYPE_SEMA, threadID)

    // If in FIFO mode, that may have cleared another thread to wake up.
    s = kernelObjects.Get(uid, SCE_KERNEL_TMID_Semaphore)
    if (s && (s.attr & PSP_SEMA_ATTR_PRIORITY) === PSP_SEMA_ATTR_FIFO) {
      woke = { value: false }
      // Unlock every waiting thread until the first that must still wait.
      while (
        s.waitingThreads.length &&
        __KernelUnlockSemaForThread(s, s.waitingThreads[0], 0, woke)
      ) {
        s.waitingThreads.shift()
      }
    }
  }

  function __KernelWaitSema(id, wantedCount, timeoutPtr, processCallbacks) {
    var s
    var hasCallbacks
    var threadID

    hleEatCycles(900)
    if (wantedCount <= 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }
    hleEatCycles(500)

    s = kernelObjects.Get(id, SCE_KERNEL_TMID_Semaphore)
    if (!s) {
      return SCE_KERNEL_ERROR_UNKNOWN_SEMID
    }
    if (wantedCount > s.maxCount) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }

    // If there are any callbacks, we always wait, and wake after the callbacks.
    hasCallbacks = processCallbacks && __KernelCurHasReadyCallbacks()
    if (
      s.currentCount >= wantedCount &&
      s.waitingThreads.length === 0 &&
      !hasCallbacks
    ) {
      s.currentCount -= wantedCount
    } else {
      if (!hasCallbacks && __KernelWaitTimesOutAtOnce(timeoutPtr)) {
        return SCE_KERNEL_ERROR_WAIT_TIMEOUT
      }
      threadID = __KernelGetCurThread()
      // May be in a tight loop timing out (where we don't remove from
      // waitingThreads yet), don't want to add duplicates.
      if (s.waitingThreads.indexOf(threadID) < 0) {
        s.waitingThreads.push(threadID)
      }
      __KernelWaitCurThreadWithTimeout(
        WAITTYPE_SEMA,
        id,
        wantedCount,
        timeoutPtr,
        processCallbacks,
        "sema waited"
      )
    }
    return 0
  }

  function sceKernelWaitSema(id, wantedCount, timeoutPtr) {
    return __KernelWaitSema(id, wantedCount, timeoutPtr, false)
  }

  function sceKernelWaitSemaCB(id, wantedCount, timeoutPtr) {
    return __KernelWaitSema(id, wantedCount, timeoutPtr, true)
  }

  // Should be same as WaitSema but without the wait, instead returning
  // SCE_KERNEL_ERROR_SEMA_ZERO
  function sceKernelPollSema(id, wantedCount) {
    var s
    if (wantedCount <= 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }
    s = kernelObjects.Get(id, SCE_KERNEL_TMID_Semaphore)
    if (!s) {
      return SCE_KERNEL_ERROR_UNKNOWN_SEMID
    }
    if (s.currentCount >= wantedCount && s.waitingThreads.length === 0) {
      s.currentCount -= wantedCount
      return 0
    }
    return SCE_KERNEL_ERROR_SEMA_ZERO
  }

  // ---------------------------------------------------------- event flags

  // Allow the event flag to be waited upon by multiple threads.
  var PSP_EVENT_WAITMULTIPLE = 0x200

  // Wait for all bits in the pattern to be set.
  var PSP_EVENT_WAITAND = 0x00
  // Wait for one or more bits in the pattern to be set.
  var PSP_EVENT_WAITOR = 0x01
  // Clear the entire pattern when it matches.
  var PSP_EVENT_WAITCLEARALL = 0x10
  // Clear the wait pattern when it matches.
  var PSP_EVENT_WAITCLEAR = 0x20
  var PSP_EVENT_WAITKNOWN =
    PSP_EVENT_WAITCLEAR | PSP_EVENT_WAITCLEARALL | PSP_EVENT_WAITOR

  function EventFlag(name, attr, initPattern) {
    this.type = SCE_KERNEL_TMID_EventFlag
    this.name = name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
    this.attr = attr
    this.initPattern = initPattern | 0
    this.currentPattern = initPattern | 0
    this.numWaitThreads = 0
    this.waitingThreads = [] // of EventFlagTh
    this.pausedWaits = {}
  }

  function EventFlagTh(threadID, bits, wait, outAddr) {
    this.threadID = threadID
    this.bits = bits
    this.wait = wait
    this.outAddr = outAddr
    this.pausedTimeout = 0
  }

  function __KernelEventFlagInit() {
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_EVENTFLAG,
      __KernelEventFlagBeginCallback,
      __KernelEventFlagEndCallback,
      __KernelEventFlagTimeout
    )
  }

  function __KernelCheckEventFlagMatches(pattern, bits, wait) {
    // Is this in OR (any bit can match) or AND (all bits must match) mode?
    if (wait & PSP_EVENT_WAITOR) {
      return (bits & pattern) !== 0
    }
    return (bits & pattern) === (bits | 0)
  }

  function __KernelApplyEventFlagMatch(e, bits, wait, outAddr) {
    if (__KernelCheckEventFlagMatches(e.currentPattern, bits, wait)) {
      if (Memory_IsValid4AlignedAddress(outAddr)) {
        Memory_Write_U32(e.currentPattern, outAddr)
      }
      if (wait & PSP_EVENT_WAITCLEAR) {
        e.currentPattern &= ~bits
      }
      if (wait & PSP_EVENT_WAITCLEARALL) {
        e.currentPattern = 0
      }
      return true
    }
    return false
  }

  function __KernelUnlockEventFlagForThread(e, th, result, woke) {
    if (!HLEKernel_VerifyWait(th, WAITTYPE_EVENTFLAG, e.uid)) {
      return true
    }

    // If result is an error code, we're just letting it go.
    if (result === 0) {
      if (!__KernelApplyEventFlagMatch(e, th.bits, th.wait, th.outAddr)) {
        return false
      }
    } else if (Memory_IsValidAddress(th.outAddr)) {
      // Otherwise, we set the current result since we're bailing.
      Memory_Write_U32(e.currentPattern, th.outAddr)
    }

    HLEKernel_WriteRemainingTimeout(
      th.threadID,
      __KernelGetWaitTimeoutPtr(th.threadID)
    )

    __KernelResumeThreadFromWait(th.threadID, result)
    woke.value = true
    return true
  }

  function __KernelEventFlagBeginCallback(threadID, prevCallbackId) {
    var result = HLEKernel_WaitBeginCallback(
      SCE_KERNEL_TMID_EventFlag,
      WAITTYPE_EVENTFLAG,
      threadID,
      prevCallbackId
    )
    if (result === HLEKernel_WAIT_CB_BAD_WAIT_DATA) {
      ERROR_LOG("sceKernel", "sceKernelWaitEventFlagCB: wait not found to pause for callback")
    } else if (result !== HLEKernel_WAIT_CB_SUCCESS) {
      WARN_LOG("sceKernel", "sceKernelWaitEventFlagCB: beginning callback with bad wait id?")
    }
  }

  function __KernelEventFlagEndCallback(threadID, prevCallbackId) {
    HLEKernel_WaitEndCallback(
      SCE_KERNEL_TMID_EventFlag,
      WAITTYPE_EVENTFLAG,
      threadID,
      prevCallbackId,
      __KernelUnlockEventFlagForThread
    )
  }

  function sceKernelCreateEventFlag(name, flag_attr, flag_initPattern, optPtr) {
    if (name === null) {
      return SCE_KERNEL_ERROR_ERROR
    }
    // These attributes aren't valid.
    if ((flag_attr & 0x100) !== 0 || flag_attr >>> 0 >= 0x300) {
      WARN_LOG("sceKernel", "sceKernelCreateEventFlag: invalid attr %08x", flag_attr)
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }
    // threadman.prx never reads through optPtr.
    return kernelObjects.Create(new EventFlag(name, flag_attr, flag_initPattern))
  }

  function sceKernelCancelEventFlag(uid, pattern, numWaitThreadsPtr) {
    var e = kernelObjects.Get(uid, SCE_KERNEL_TMID_EventFlag)
    if (!e) {
      return SCE_KERNEL_ERROR_UNKNOWN_EVFID
    }
    e.numWaitThreads = e.waitingThreads.length
    if (Memory_IsValid4AlignedAddress(numWaitThreadsPtr)) {
      Memory_Write_U32(e.numWaitThreads, numWaitThreadsPtr)
    }

    e.currentPattern = pattern | 0

    if (
      HLEKernel_ClearWaitingThreads(
        e,
        SCE_KERNEL_ERROR_WAIT_CANCEL,
        __KernelUnlockEventFlagForThread
      )
    ) {
      hleReSchedule("event flag canceled")
    }

    hleEatCycles(580)
    return 0
  }

  function sceKernelClearEventFlag(id, bits) {
    var e = kernelObjects.Get(id, SCE_KERNEL_TMID_EventFlag)
    if (!e) {
      return SCE_KERNEL_ERROR_UNKNOWN_EVFID
    }
    e.currentPattern &= bits
    // Note that it's not possible for threads to get woken up by this action.
    hleEatCycles(430)
    return 0
  }

  function sceKernelDeleteEventFlag(uid) {
    var e = kernelObjects.Get(uid, SCE_KERNEL_TMID_EventFlag)
    if (!e) {
      return SCE_KERNEL_ERROR_UNKNOWN_EVFID
    }
    if (
      HLEKernel_ClearWaitingThreads(
        e,
        SCE_KERNEL_ERROR_WAIT_DELETE,
        __KernelUnlockEventFlagForThread
      )
    ) {
      hleReSchedule("event flag deleted")
    }
    kernelObjects.Destroy(uid, SCE_KERNEL_TMID_EventFlag)
    return 0
  }

  function sceKernelSetEventFlag(id, bitsToSet) {
    var e = kernelObjects.Get(id, SCE_KERNEL_TMID_EventFlag)
    var woke
    var i
    if (!e) {
      return SCE_KERNEL_ERROR_UNKNOWN_EVFID
    }

    e.currentPattern |= bitsToSet

    if (e.waitingThreads.length) {
      woke = { value: false }
      i = 0
      while (i < e.waitingThreads.length) {
        if (__KernelUnlockEventFlagForThread(e, e.waitingThreads[i], 0, woke)) {
          // Try the one that used to be in this place next.
          e.waitingThreads.splice(i, 1)
        } else {
          i++
        }
      }
      if (woke.value) {
        hleReSchedule("event flag set")
      }
    }

    hleEatCycles(430)
    return 0
  }

  function __KernelEventFlagTimeout(threadID, cyclesLate) {
    // This still needs to set the result pointer from the wait.
    var flagID = __KernelGetWaitID(threadID, WAITTYPE_EVENTFLAG)
    var timeoutPtr = __KernelGetWaitTimeoutPtr(threadID)
    var e = kernelObjects.Get(flagID, SCE_KERNEL_TMID_EventFlag)
    var i
    if (!e) {
      return
    }
    if (timeoutPtr !== 0) {
      Memory_Write_U32(0, timeoutPtr)
    }
    for (i = 0; i < e.waitingThreads.length; i++) {
      if (e.waitingThreads[i].threadID === threadID) {
        // This thread isn't waiting anymore, but we'll remove it from
        // waitingThreads later. The reason is, if it times out, but what it was
        // waiting on is DELETED prior to it actually running, it will get a
        // DELETE result instead of a TIMEOUT. So, we need to remember it or we
        // won't be able to mark it DELETE instead later.
        __KernelUnlockEventFlagForThread(
          e,
          e.waitingThreads[i],
          SCE_KERNEL_ERROR_WAIT_TIMEOUT,
          { value: false }
        )
        break
      }
    }
  }

  // The checks and the wait shared by sceKernelWaitEventFlag and its CB twin.
  // Returns 0 when the thread was put in the list.
  function __KernelAddEventFlagWait(
    e,
    bits,
    wait,
    outBitsPtr,
    timeoutPtr,
    doCallbackWait
  ) {
    var threadID = __KernelGetCurThread()
    var timeout = -1

    // If this thread was left in waitingThreads after a timeout, remove it.
    // Otherwise we might write the outBitsPtr in the wrong place.
    HLEKernel_RemoveWaitingThread(e.waitingThreads, threadID)

    if (Memory_IsValidAddress(timeoutPtr)) {
      timeout = Memory_Read_U32(timeoutPtr)
    }

    // Do we allow more than one thread to wait?
    if (
      e.waitingThreads.length > 0 &&
      (e.attr & PSP_EVENT_WAITMULTIPLE) === 0
    ) {
      return SCE_KERNEL_ERROR_EVF_MULTI
    }

    if (!doCallbackWait && __KernelWaitTimesOutAtOnce(timeoutPtr)) {
      return SCE_KERNEL_ERROR_WAIT_TIMEOUT
    }

    // No match - must wait.
    // If < 5ms, sometimes hardware doesn't write this, but it's unpredictable.
    e.waitingThreads.push(
      new EventFlagTh(threadID, bits, wait, timeout === 0 ? 0 : outBitsPtr)
    )
    return 0
  }

  function sceKernelWaitEventFlag(id, bits, wait, outBitsPtr, timeoutPtr) {
    var e
    var error
    if ((wait & ~PSP_EVENT_WAITKNOWN) !== 0) {
      WARN_LOG("sceKernel", "sceKernelWaitEventFlag: invalid mode %08x", wait)
      return SCE_KERNEL_ERROR_ILLEGAL_MODE
    }
    // Can't wait on 0, that's guaranteed to wait forever.
    if (bits === 0) {
      return SCE_KERNEL_ERROR_EVF_ILPAT
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }

    e = kernelObjects.Get(id, SCE_KERNEL_TMID_EventFlag)
    if (!e) {
      return SCE_KERNEL_ERROR_UNKNOWN_EVFID
    }
    if (!__KernelApplyEventFlagMatch(e, bits, wait, outBitsPtr)) {
      error = __KernelAddEventFlagWait(e, bits, wait, outBitsPtr, timeoutPtr, false)
      if (error) {
        return error
      }
      __KernelWaitCurThreadWithTimeout(
        WAITTYPE_EVENTFLAG,
        id,
        0,
        timeoutPtr,
        false,
        "event flag waited"
      )
    }

    hleEatCycles(500)
    return 0
  }

  function sceKernelWaitEventFlagCB(id, bits, wait, outBitsPtr, timeoutPtr) {
    var e
    var error
    var doWait
    var doCallbackWait = false
    if ((wait & ~PSP_EVENT_WAITKNOWN) !== 0) {
      WARN_LOG("sceKernel", "sceKernelWaitEventFlagCB: invalid mode %08x", wait)
      return SCE_KERNEL_ERROR_ILLEGAL_MODE
    }
    // Can't wait on 0, that's guaranteed to wait forever.
    if (bits === 0) {
      return SCE_KERNEL_ERROR_EVF_ILPAT
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }

    e = kernelObjects.Get(id, SCE_KERNEL_TMID_EventFlag)
    if (!e) {
      return SCE_KERNEL_ERROR_UNKNOWN_EVFID
    }

    // We only check, not apply here.  This way the CLEAR/etc. options don't
    // apply yet. If we run callbacks, we will check again after the callbacks
    // complete.
    doWait = !__KernelCheckEventFlagMatches(e.currentPattern, bits, wait)
    if (__KernelCurHasReadyCallbacks()) {
      doWait = true
      doCallbackWait = true
    }

    if (doWait) {
      error = __KernelAddEventFlagWait(
        e,
        bits,
        wait,
        outBitsPtr,
        timeoutPtr,
        doCallbackWait
      )
      if (error) {
        return error
      }
      __KernelScheduleWaitTimeout(__KernelGetCurThread(), timeoutPtr)
      if (doCallbackWait) {
        __KernelWaitCallbacksCurThread(WAITTYPE_EVENTFLAG, id, 0, timeoutPtr)
      } else {
        __KernelWaitCurThread(
          WAITTYPE_EVENTFLAG,
          id,
          0,
          timeoutPtr,
          true,
          "event flag waited"
        )
      }
    } else {
      __KernelApplyEventFlagMatch(e, bits, wait, outBitsPtr)
      hleCheckCurrentCallbacks()
    }

    hleEatCycles(500)
    return 0
  }

  function sceKernelPollEventFlag(id, bits, wait, outBitsPtr) {
    var e
    if ((wait & ~PSP_EVENT_WAITKNOWN) !== 0) {
      WARN_LOG("sceKernel", "sceKernelPollEventFlag: invalid mode %08x", wait)
      return SCE_KERNEL_ERROR_ILLEGAL_MODE
    }
    // Poll seems to also fail when CLEAR and CLEARALL are used together, but
    // not wait.
    if (
      (wait & PSP_EVENT_WAITCLEAR) !== 0 &&
      (wait & PSP_EVENT_WAITCLEARALL) !== 0
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_MODE
    }
    // Can't wait on 0, it never matches.
    if (bits === 0) {
      return SCE_KERNEL_ERROR_EVF_ILPAT
    }

    hleEatCycles(360)

    e = kernelObjects.Get(id, SCE_KERNEL_TMID_EventFlag)
    if (!e) {
      return SCE_KERNEL_ERROR_UNKNOWN_EVFID
    }
    if (!__KernelApplyEventFlagMatch(e, bits, wait, outBitsPtr)) {
      if (Memory_IsValid4AlignedAddress(outBitsPtr)) {
        Memory_Write_U32(e.currentPattern, outBitsPtr)
      }
      if (
        e.waitingThreads.length > 0 &&
        (e.attr & PSP_EVENT_WAITMULTIPLE) === 0
      ) {
        return SCE_KERNEL_ERROR_EVF_MULTI
      }
      // No match - return that, this is polling, not waiting.
      return SCE_KERNEL_ERROR_EVF_COND
    }
    return 0
  }

  function sceKernelReferEventFlagStatus(id, statusPtr) {
    var e = kernelObjects.Get(id, SCE_KERNEL_TMID_EventFlag)
    if (!e) {
      return SCE_KERNEL_ERROR_UNKNOWN_EVFID
    }
    if (!Memory_IsValidRange(statusPtr, 52)) {
      return -1
    }
    HLEKernel_CleanupWaitingThreads(WAITTYPE_EVENTFLAG, id, e.waitingThreads)
    e.numWaitThreads = e.waitingThreads.length
    if (Memory_Read_U32(statusPtr) !== 0) {
      sync_writeInfo(statusPtr, e.name, [
        e.attr,
        e.initPattern,
        e.currentPattern,
        e.numWaitThreads,
      ])
    }
    return 0
  }

  // -------------------------------------------------------------- mutexes

  var PSP_MUTEX_ATTR_FIFO = 0
  var PSP_MUTEX_ATTR_PRIORITY = 0x100
  var PSP_MUTEX_ATTR_ALLOW_RECURSIVE = 0x200
  var PSP_MUTEX_ATTR_KNOWN =
    PSP_MUTEX_ATTR_PRIORITY | PSP_MUTEX_ATTR_ALLOW_RECURSIVE

  function PSPMutex(name, attr, initialCount) {
    this.type = SCE_KERNEL_TMID_Mutex
    this.name = name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
    this.attr = attr
    this.initialCount = initialCount
    this.lockLevel = 0
    this.lockThread = -1
    this.numWaitThreads = 0
    this.waitingThreads = []
    this.pausedWaits = {}
  }

  // NativeLwMutexWorkarea, in the memory of the game. It changes the fields
  // too (the library of the PSP locks without a system call).
  var LWMUTEX_WORKAREA_SIZE = 32
  var LWMUTEX_LOCKLEVEL = 0
  var LWMUTEX_LOCKTHREAD = 4
  var LWMUTEX_ATTR = 8
  var LWMUTEX_NUMWAITTHREADS = 12
  var LWMUTEX_UID = 16

  function LwMutex(name, attr, workarea, initialCount) {
    this.type = SCE_KERNEL_TMID_LwMutex
    this.name = name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
    this.attr = attr
    this.workarea = workarea
    this.initialCount = initialCount
    // Not kept up to date.
    this.currentCount = 0
    this.lockThread = 0
    this.numWaitThreads = 0
    this.waitingThreads = []
    this.pausedWaits = {}
  }

  // Thread -> Mutex locks for thread end: a list of mutex ids for each thread.
  var mutexHeldLocks = {}

  function __KernelMutexInit() {
    mutexHeldLocks = {}
    __KernelListenThreadEnd(__KernelMutexThreadEnd)
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_MUTEX,
      __KernelMutexBeginCallback,
      __KernelMutexEndCallback,
      __KernelMutexTimeout
    )
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_LWMUTEX,
      __KernelLwMutexBeginCallback,
      __KernelLwMutexEndCallback,
      __KernelLwMutexTimeout
    )
  }

  function __KernelMutexShutdown() {
    mutexHeldLocks = {}
  }

  function __KernelMutexAcquireLock(mutex, count, thread) {
    if (!mutexHeldLocks[thread]) {
      mutexHeldLocks[thread] = []
    }
    mutexHeldLocks[thread].push(mutex.uid)

    mutex.lockLevel = count
    mutex.lockThread = thread
  }

  function __KernelMutexEraseLock(mutex) {
    var locked
    var i
    if (mutex.lockThread !== -1) {
      locked = mutexHeldLocks[mutex.lockThread]
      i = locked ? locked.indexOf(mutex.uid) : -1
      if (i >= 0) {
        locked.splice(i, 1)
        if (locked.length === 0) {
          delete mutexHeldLocks[mutex.lockThread]
        }
      }
    }
    mutex.lockThread = -1
  }

  function __KernelUnlockMutexForThread(mutex, threadID, result) {
    if (!HLEKernel_VerifyWait(threadID, WAITTYPE_MUTEX, mutex.uid)) {
      return false
    }

    // If result is an error code, we're just letting it go.
    if (result === 0) {
      __KernelMutexAcquireLock(
        mutex,
        __KernelGetWaitValue(threadID) | 0,
        threadID
      )
    }

    HLEKernel_WriteRemainingTimeout(threadID, __KernelGetWaitTimeoutPtr(threadID))

    __KernelResumeThreadFromWait(threadID, result)
    return true
  }

  function __KernelUnlockMutexForThreadCheck(mutex, threadID, result, woke) {
    return (
      mutex.lockThread === -1 && __KernelUnlockMutexForThread(mutex, threadID, 0)
    )
  }

  function __KernelMutexBeginCallback(threadID, prevCallbackId) {
    var result = HLEKernel_WaitBeginCallback(
      SCE_KERNEL_TMID_Mutex,
      WAITTYPE_MUTEX,
      threadID,
      prevCallbackId
    )
    if (result !== HLEKernel_WAIT_CB_SUCCESS) {
      WARN_LOG("sceKernel", "sceKernelLockMutexCB: beginning callback with bad wait id?")
    }
  }

  function __KernelMutexEndCallback(threadID, prevCallbackId) {
    HLEKernel_WaitEndCallback(
      SCE_KERNEL_TMID_Mutex,
      WAITTYPE_MUTEX,
      threadID,
      prevCallbackId,
      __KernelUnlockMutexForThreadCheck
    )
  }

  function sceKernelCreateMutex(name, attr, initialCount, optionsPtr) {
    var mutex
    var id
    if (name === null) {
      return SCE_KERNEL_ERROR_ERROR
    }
    if (attr & ~0xbff) {
      WARN_LOG("sceKernel", "sceKernelCreateMutex: invalid attr %08x", attr)
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }
    if (initialCount < 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }
    if ((attr & PSP_MUTEX_ATTR_ALLOW_RECURSIVE) === 0 && initialCount > 1) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }

    mutex = new PSPMutex(name, attr, initialCount)
    id = kernelObjects.Create(mutex)
    if (initialCount !== 0) {
      __KernelMutexAcquireLock(mutex, initialCount, __KernelGetCurThread())
    }
    return id
  }

  function sceKernelDeleteMutex(id) {
    var mutex = kernelObjects.Get(id, SCE_KERNEL_TMID_Mutex)
    var wokeThreads = false
    var i
    if (!mutex) {
      return SCE_MUTEX_ERROR_NO_SUCH_MUTEX
    }
    for (i = 0; i < mutex.waitingThreads.length; i++) {
      if (
        __KernelUnlockMutexForThread(
          mutex,
          mutex.waitingThreads[i],
          SCE_KERNEL_ERROR_WAIT_DELETE
        )
      ) {
        wokeThreads = true
      }
    }

    if (mutex.lockThread !== -1) {
      __KernelMutexEraseLock(mutex)
    }
    mutex.waitingThreads.length = 0

    if (wokeThreads) {
      hleReSchedule("mutex deleted")
    }
    kernelObjects.Destroy(id, SCE_KERNEL_TMID_Mutex)
    return 0
  }

  // Returns 1 when it can lock, 0 when it would wait, or an error.
  function __KernelLockMutexCheck(mutex, count) {
    var mutexIsRecursive
    if (!mutex) {
      return SCE_MUTEX_ERROR_NO_SUCH_MUTEX
    }
    mutexIsRecursive = (mutex.attr & PSP_MUTEX_ATTR_ALLOW_RECURSIVE) !== 0

    if (count <= 0 || (count > 1 && !mutexIsRecursive)) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }
    // Two positive ints will always overflow to negative.
    if (((count + mutex.lockLevel) | 0) < 0) {
      return SCE_MUTEX_ERROR_LOCK_OVERFLOW
    }
    // Only a recursive mutex can re-lock.
    if (mutex.lockThread === __KernelGetCurThread()) {
      return mutexIsRecursive ? 1 : SCE_MUTEX_ERROR_ALREADY_LOCKED
    }
    // Otherwise it would lock or wait.
    return mutex.lockLevel === 0 ? 1 : 0
  }

  // The same results as __KernelLockMutexCheck, but it locks.
  function __KernelLockMutex(mutex, count) {
    var check = __KernelLockMutexCheck(mutex, count)
    if (check !== 1) {
      return check
    }

    if (mutex.lockLevel === 0) {
      // Nobody had it locked - no need to block
      __KernelMutexAcquireLock(mutex, count, __KernelGetCurThread())
      return 1
    }

    if (mutex.lockThread === __KernelGetCurThread()) {
      // __KernelLockMutexCheck() would've returned an error, so this must be
      // recursive.
      mutex.lockLevel += count
      return 1
    }
    return 0
  }

  function __KernelUnlockMutex(mutex) {
    var wokeThreads = false
    var i
    __KernelMutexEraseLock(mutex)

    while (!wokeThreads && mutex.waitingThreads.length) {
      i =
        (mutex.attr & PSP_MUTEX_ATTR_PRIORITY) !== 0
          ? HLEKernel_FindBestPriorityWaiter(mutex.waitingThreads)
          : 0
      wokeThreads = __KernelUnlockMutexForThread(
        mutex,
        mutex.waitingThreads[i],
        0
      )
      mutex.waitingThreads.splice(i, 1)
    }

    if (!wokeThreads) {
      mutex.lockThread = -1
    }
    return wokeThreads
  }

  function __KernelMutexTimeout(threadID, cyclesLate) {
    HLEKernel_WaitExecTimeout(SCE_KERNEL_TMID_Mutex, WAITTYPE_MUTEX, threadID)
  }

  function __KernelMutexThreadEnd(threadID) {
    var locked
    var mutex
    var i

    // If it was waiting on the mutex, it should finish now.
    var waitingMutexID = __KernelGetWaitID(threadID, WAITTYPE_MUTEX)
    if (waitingMutexID) {
      mutex = kernelObjects.Get(waitingMutexID, SCE_KERNEL_TMID_Mutex)
      if (mutex) {
        HLEKernel_RemoveWaitingThread(mutex.waitingThreads, threadID)
      }
    }

    // Unlock all mutexes the thread had locked.
    if (mutexHeldLocks[threadID]) {
      locked = mutexHeldLocks[threadID].slice(0)
      for (i = 0; i < locked.length; i++) {
        mutex = kernelObjects.Get(locked[i], SCE_KERNEL_TMID_Mutex)
        if (mutex) {
          mutex.lockLevel = 0
          __KernelUnlockMutex(mutex)
        }
      }
    }
  }

  function sceKernelCancelMutex(uid, count, numWaitThreadsPtr) {
    var mutex = kernelObjects.Get(uid, SCE_KERNEL_TMID_Mutex)
    var wokeThreads = false
    var error
    var i
    if (!mutex) {
      return SCE_MUTEX_ERROR_NO_SUCH_MUTEX
    }
    error = count <= 0 ? 0 : __KernelLockMutexCheck(mutex, count)
    // May still be okay.  As long as the count/etc. are valid.
    if (
      error < 0 &&
      error !== SCE_MUTEX_ERROR_LOCK_OVERFLOW &&
      error !== SCE_MUTEX_ERROR_ALREADY_LOCKED
    ) {
      return error
    }

    // Remove threads no longer waiting on this first (so the numWaitThreads
    // value is correct.)
    HLEKernel_CleanupWaitingThreads(WAITTYPE_MUTEX, uid, mutex.waitingThreads)

    if (Memory_IsValid4AlignedAddress(numWaitThreadsPtr)) {
      Memory_Write_U32(mutex.waitingThreads.length, numWaitThreadsPtr)
    }

    for (i = 0; i < mutex.waitingThreads.length; i++) {
      if (
        __KernelUnlockMutexForThread(
          mutex,
          mutex.waitingThreads[i],
          SCE_KERNEL_ERROR_WAIT_CANCEL
        )
      ) {
        wokeThreads = true
      }
    }

    if (mutex.lockThread !== -1) {
      __KernelMutexEraseLock(mutex)
    }
    mutex.waitingThreads.length = 0

    if (count <= 0) {
      mutex.lockLevel = 0
      mutex.lockThread = -1
    } else {
      __KernelMutexAcquireLock(mutex, count, __KernelGetCurThread())
    }

    if (wokeThreads) {
      hleReSchedule("mutex canceled")
    }
    return 0
  }

  // The end of the lock functions, when they have to wait.
  function __KernelWaitMutex(mutex, id, count, timeoutPtr, processCallbacks) {
    var threadID
    if (__KernelWaitTimesOutAtOnce(timeoutPtr)) {
      return SCE_KERNEL_ERROR_WAIT_TIMEOUT
    }
    threadID = __KernelGetCurThread()
    // May be in a tight loop timing out (where we don't remove from
    // waitingThreads yet), don't want to add duplicates.
    if (mutex.waitingThreads.indexOf(threadID) < 0) {
      mutex.waitingThreads.push(threadID)
    }
    __KernelWaitCurThreadWithTimeout(
      WAITTYPE_MUTEX,
      id,
      count,
      timeoutPtr,
      processCallbacks,
      "mutex waited"
    )
    // Return value will be overwritten by wait.
    return 0
  }

  function sceKernelLockMutex(id, count, timeoutPtr) {
    var mutex
    var locked
    // Tekken 6 does this, and it does it on hardware too. This ID is always
    // invalid.
    if (id >>> 0 === 0x80020001 && timeoutPtr === 0) {
      return 0
    }

    mutex = kernelObjects.Get(id, SCE_KERNEL_TMID_Mutex)
    locked = __KernelLockMutex(mutex, count)
    if (locked === 1) {
      return 0
    }
    if (locked < 0) {
      return locked
    }
    return __KernelWaitMutex(mutex, id, count, timeoutPtr, false)
  }

  function sceKernelLockMutexCB(id, count, timeoutPtr) {
    var mutex = kernelObjects.Get(id, SCE_KERNEL_TMID_Mutex)
    var check = __KernelLockMutexCheck(mutex, count)
    if (check < 0) {
      return check
    }
    if (check === 0) {
      return __KernelWaitMutex(mutex, id, count, timeoutPtr, true)
    }

    if (__KernelCurHasReadyCallbacks()) {
      // Might actually end up having to wait, so set the timeout.
      __KernelScheduleWaitTimeout(__KernelGetCurThread(), timeoutPtr)
      __KernelWaitCallbacksCurThread(WAITTYPE_MUTEX, id, count, timeoutPtr)
      // Return value will be written to callback's v0, but... that's probably
      // fine?
    } else {
      __KernelLockMutex(mutex, count)
    }
    return 0
  }

  function sceKernelTryLockMutex(id, count) {
    var locked = __KernelLockMutex(
      kernelObjects.Get(id, SCE_KERNEL_TMID_Mutex),
      count
    )
    if (locked === 1) {
      return 0
    }
    return locked < 0 ? locked : SCE_MUTEX_ERROR_TRYLOCK_FAILED
  }

  function sceKernelUnlockMutex(id, count) {
    var mutex
    // See sceKernelLockMutex.
    if (id >>> 0 === 0x80020001) {
      return 0
    }

    mutex = kernelObjects.Get(id, SCE_KERNEL_TMID_Mutex)
    if (!mutex) {
      return SCE_MUTEX_ERROR_NO_SUCH_MUTEX
    }
    if (count <= 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }
    if ((mutex.attr & PSP_MUTEX_ATTR_ALLOW_RECURSIVE) === 0 && count > 1) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }
    if (mutex.lockLevel === 0 || mutex.lockThread !== __KernelGetCurThread()) {
      return SCE_MUTEX_ERROR_NOT_LOCKED
    }
    if (mutex.lockLevel < count) {
      return SCE_MUTEX_ERROR_UNLOCK_UNDERFLOW
    }

    mutex.lockLevel -= count

    if (mutex.lockLevel === 0) {
      if (__KernelUnlockMutex(mutex)) {
        hleReSchedule("mutex unlocked")
      }
    }
    return 0
  }

  function sceKernelReferMutexStatus(id, infoAddr) {
    var m = kernelObjects.Get(id, SCE_KERNEL_TMID_Mutex)
    if (!m) {
      return SCE_MUTEX_ERROR_NO_SUCH_MUTEX
    }
    // Should we crash the thread somehow?
    if (!Memory_IsValidRange(infoAddr, 56)) {
      return -1
    }
    // Don't write if the size is 0.  Anything else is A-OK, though, apparently.
    if (Memory_Read_U32(infoAddr) !== 0) {
      HLEKernel_CleanupWaitingThreads(WAITTYPE_MUTEX, id, m.waitingThreads)
      m.numWaitThreads = m.waitingThreads.length
      sync_writeInfo(infoAddr, m.name, [
        m.attr,
        m.initialCount,
        m.lockLevel,
        m.lockThread,
        m.numWaitThreads,
      ])
    }
    return 0
  }

  // -------------------------------------------------------- light mutexes

  function sceKernelCreateLwMutex(
    workareaPtr,
    name,
    attr,
    initialCount,
    optionsPtr
  ) {
    var id
    if (name === null) {
      return SCE_KERNEL_ERROR_ERROR
    }
    if (attr >>> 0 >= 0x400) {
      WARN_LOG("sceKernel", "sceKernelCreateLwMutex: invalid attr %08x", attr)
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }
    if (initialCount < 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }
    if ((attr & PSP_MUTEX_ATTR_ALLOW_RECURSIVE) === 0 && initialCount > 1) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }

    // A PSP rejects a misaligned work area. One it can't access hangs it
    // instead, so for those the error is our choice.
    if (
      (workareaPtr & 3) !== 0 ||
      !Memory_IsValidRange(workareaPtr, LWMUTEX_WORKAREA_SIZE)
    ) {
      ERROR_LOG("sceKernel", "sceKernelCreateLwMutex: bad workarea %08x", workareaPtr)
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }

    id = kernelObjects.Create(new LwMutex(name, attr, workareaPtr, initialCount))
    Memory_Memset(workareaPtr, 0, LWMUTEX_WORKAREA_SIZE)
    Memory_Write_U32(initialCount, workareaPtr + LWMUTEX_LOCKLEVEL)
    Memory_Write_U32(
      initialCount === 0 ? 0 : __KernelGetCurThread(),
      workareaPtr + LWMUTEX_LOCKTHREAD
    )
    Memory_Write_U32(attr, workareaPtr + LWMUTEX_ATTR)
    Memory_Write_U32(id, workareaPtr + LWMUTEX_UID)
    return 0
  }

  function __KernelUnlockLwMutexForThread(mutex, workarea, threadID, result) {
    if (!HLEKernel_VerifyWait(threadID, WAITTYPE_LWMUTEX, mutex.uid)) {
      return false
    }

    // If result is an error code, we're just letting it go.
    if (result === 0) {
      Memory_Write_U32(
        __KernelGetWaitValue(threadID),
        workarea + LWMUTEX_LOCKLEVEL
      )
      Memory_Write_U32(threadID, workarea + LWMUTEX_LOCKTHREAD)
    }

    HLEKernel_WriteRemainingTimeout(threadID, __KernelGetWaitTimeoutPtr(threadID))

    __KernelResumeThreadFromWait(threadID, result)
    return true
  }

  function sceKernelDeleteLwMutex(workareaPtr) {
    var mutex
    var wokeThreads = false
    var i
    if (
      !workareaPtr ||
      !Memory_IsValidRange(workareaPtr, LWMUTEX_WORKAREA_SIZE)
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }

    mutex = kernelObjects.Get(
      Memory_Read_U32(workareaPtr + LWMUTEX_UID),
      SCE_KERNEL_TMID_LwMutex
    )
    if (!mutex) {
      return SCE_LWMUTEX_ERROR_NO_SUCH_LWMUTEX
    }
    for (i = 0; i < mutex.waitingThreads.length; i++) {
      if (
        __KernelUnlockLwMutexForThread(
          mutex,
          workareaPtr,
          mutex.waitingThreads[i],
          SCE_KERNEL_ERROR_WAIT_DELETE
        )
      ) {
        wokeThreads = true
      }
    }
    mutex.waitingThreads.length = 0

    Memory_Write_U32(0, workareaPtr + LWMUTEX_LOCKLEVEL)
    Memory_Write_U32(-1, workareaPtr + LWMUTEX_LOCKTHREAD)
    Memory_Write_U32(-1, workareaPtr + LWMUTEX_UID)

    if (wokeThreads) {
      hleReSchedule("lwmutex deleted")
    }
    kernelObjects.Destroy(mutex.uid, SCE_KERNEL_TMID_LwMutex)
    return 0
  }

  // Returns 1 when it locked, 0 when it has to wait, or an error.
  function __KernelLockLwMutex(workarea, count) {
    var lockLevel = Memory_Read_U32(workarea + LWMUTEX_LOCKLEVEL)
    var attr = Memory_Read_U32(workarea + LWMUTEX_ATTR)
    var uid = Memory_Read_U32(workarea + LWMUTEX_UID)
    var lockThread = Memory_Read_U32(workarea + LWMUTEX_LOCKTHREAD)

    if (
      count <= 0 ||
      (count > 1 && !(attr & PSP_MUTEX_ATTR_ALLOW_RECURSIVE))
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }
    // Two positive ints will always overflow to negative.
    if (((count + lockLevel) | 0) < 0) {
      return SCE_LWMUTEX_ERROR_LOCK_OVERFLOW
    }
    if (uid === -1) {
      return SCE_LWMUTEX_ERROR_NO_SUCH_LWMUTEX
    }

    if (lockLevel === 0) {
      // Validate that it actually exists so we can return an error if not.
      if (lockThread !== 0 && !kernelObjects.Get(uid, SCE_KERNEL_TMID_LwMutex)) {
        return SCE_LWMUTEX_ERROR_NO_SUCH_LWMUTEX
      }
      Memory_Write_U32(count, workarea + LWMUTEX_LOCKLEVEL)
      Memory_Write_U32(__KernelGetCurThread(), workarea + LWMUTEX_LOCKTHREAD)
      return 1
    }

    if (lockThread === __KernelGetCurThread()) {
      // Recursive mutex, let's just increase the lock count and keep going
      if (attr & PSP_MUTEX_ATTR_ALLOW_RECURSIVE) {
        Memory_Write_U32(lockLevel + count, workarea + LWMUTEX_LOCKLEVEL)
        return 1
      }
      return SCE_LWMUTEX_ERROR_ALREADY_LOCKED
    }
    return 0
  }

  function __KernelUnlockLwMutex(workarea) {
    var mutex = kernelObjects.Get(
      Memory_Read_U32(workarea + LWMUTEX_UID),
      SCE_KERNEL_TMID_LwMutex
    )
    var wokeThreads = false
    var i
    if (!mutex) {
      Memory_Write_U32(0, workarea + LWMUTEX_LOCKTHREAD)
      return false
    }

    while (!wokeThreads && mutex.waitingThreads.length) {
      i =
        (mutex.attr & PSP_MUTEX_ATTR_PRIORITY) !== 0
          ? HLEKernel_FindBestPriorityWaiter(mutex.waitingThreads)
          : 0
      wokeThreads = __KernelUnlockLwMutexForThread(
        mutex,
        workarea,
        mutex.waitingThreads[i],
        0
      )
      mutex.waitingThreads.splice(i, 1)
    }

    if (!wokeThreads) {
      Memory_Write_U32(0, workarea + LWMUTEX_LOCKTHREAD)
    }
    return wokeThreads
  }

  function __KernelLwMutexTimeout(threadID, cyclesLate) {
    HLEKernel_WaitExecTimeout(
      SCE_KERNEL_TMID_LwMutex,
      WAITTYPE_LWMUTEX,
      threadID
    )
  }

  function __KernelUnlockLwMutexForThreadCheck(mutex, threadID, result, woke) {
    // The lock state lives in the workarea, lockThread is only refreshed when
    // referred.
    return (
      Memory_Read_U32(mutex.workarea + LWMUTEX_LOCKLEVEL) === 0 &&
      __KernelUnlockLwMutexForThread(mutex, mutex.workarea, threadID, 0)
    )
  }

  function __KernelLwMutexBeginCallback(threadID, prevCallbackId) {
    var result = HLEKernel_WaitBeginCallback(
      SCE_KERNEL_TMID_LwMutex,
      WAITTYPE_LWMUTEX,
      threadID,
      prevCallbackId
    )
    if (result !== HLEKernel_WAIT_CB_SUCCESS) {
      WARN_LOG("sceKernel", "sceKernelLockLwMutexCB: beginning callback with bad wait id?")
    }
  }

  function __KernelLwMutexEndCallback(threadID, prevCallbackId) {
    HLEKernel_WaitEndCallback(
      SCE_KERNEL_TMID_LwMutex,
      WAITTYPE_LWMUTEX,
      threadID,
      prevCallbackId,
      __KernelUnlockLwMutexForThreadCheck
    )
  }

  function sceKernelTryLockLwMutex(workareaPtr, count) {
    if (!Memory_IsValidRange(workareaPtr, LWMUTEX_WORKAREA_SIZE)) {
      return SCE_KERNEL_ERROR_ACCESS_ERROR
    }
    hleEatCycles(24)
    // Unlike sceKernelTryLockLwMutex_600, this always returns the same error.
    return __KernelLockLwMutex(workareaPtr, count) === 1
      ? 0
      : SCE_MUTEX_ERROR_TRYLOCK_FAILED
  }

  function sceKernelTryLockLwMutex_600(workareaPtr, count) {
    var locked
    if (!Memory_IsValidRange(workareaPtr, LWMUTEX_WORKAREA_SIZE)) {
      return SCE_KERNEL_ERROR_ACCESS_ERROR
    }
    hleEatCycles(24)
    locked = __KernelLockLwMutex(workareaPtr, count)
    if (locked === 1) {
      return 0
    }
    return locked < 0 ? locked : SCE_LWMUTEX_ERROR_TRYLOCK_FAILED
  }

  function __KernelWaitLwMutex(workareaPtr, count, timeoutPtr, processCallbacks) {
    var locked
    var mutex
    var threadID
    if (!Memory_IsValidRange(workareaPtr, LWMUTEX_WORKAREA_SIZE)) {
      return SCE_KERNEL_ERROR_ACCESS_ERROR
    }
    hleEatCycles(48)

    locked = __KernelLockLwMutex(workareaPtr, count)
    if (locked === 1) {
      return 0
    }
    if (locked < 0) {
      return locked
    }

    mutex = kernelObjects.Get(
      Memory_Read_U32(workareaPtr + LWMUTEX_UID),
      SCE_KERNEL_TMID_LwMutex
    )
    if (!mutex) {
      return SCE_LWMUTEX_ERROR_NO_SUCH_LWMUTEX
    }
    if (__KernelWaitTimesOutAtOnce(timeoutPtr)) {
      return SCE_KERNEL_ERROR_WAIT_TIMEOUT
    }
    threadID = __KernelGetCurThread()
    // May be in a tight loop timing out (where we don't remove from
    // waitingThreads yet), don't want to add duplicates.
    if (mutex.waitingThreads.indexOf(threadID) < 0) {
      mutex.waitingThreads.push(threadID)
    }
    __KernelWaitCurThreadWithTimeout(
      WAITTYPE_LWMUTEX,
      mutex.uid,
      count,
      timeoutPtr,
      processCallbacks,
      processCallbacks ? "lwmutex cb waited" : "lwmutex waited"
    )
    // Return value will be overwritten by wait.
    return 0
  }

  function sceKernelLockLwMutex(workareaPtr, count, timeoutPtr) {
    return __KernelWaitLwMutex(workareaPtr, count, timeoutPtr, false)
  }

  function sceKernelLockLwMutexCB(workareaPtr, count, timeoutPtr) {
    return __KernelWaitLwMutex(workareaPtr, count, timeoutPtr, true)
  }

  function sceKernelUnlockLwMutex(workareaPtr, count) {
    var lockLevel
    if (!Memory_IsValidRange(workareaPtr, LWMUTEX_WORKAREA_SIZE)) {
      return SCE_KERNEL_ERROR_ACCESS_ERROR
    }
    hleEatCycles(28)

    if (Memory_Read_U32(workareaPtr + LWMUTEX_UID) === -1) {
      return SCE_LWMUTEX_ERROR_NO_SUCH_LWMUTEX
    }
    if (
      count <= 0 ||
      ((Memory_Read_U32(workareaPtr + LWMUTEX_ATTR) &
        PSP_MUTEX_ATTR_ALLOW_RECURSIVE) ===
        0 &&
        count > 1)
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_COUNT
    }
    lockLevel = Memory_Read_U32(workareaPtr + LWMUTEX_LOCKLEVEL)
    if (
      lockLevel === 0 ||
      Memory_Read_U32(workareaPtr + LWMUTEX_LOCKTHREAD) !==
        __KernelGetCurThread()
    ) {
      return SCE_LWMUTEX_ERROR_NOT_LOCKED
    }
    if (lockLevel < count) {
      return SCE_LWMUTEX_ERROR_UNLOCK_UNDERFLOW
    }

    lockLevel -= count
    Memory_Write_U32(lockLevel, workareaPtr + LWMUTEX_LOCKLEVEL)

    if (lockLevel === 0) {
      if (__KernelUnlockLwMutex(workareaPtr)) {
        hleReSchedule("lwmutex unlocked")
      }
    }
    return 0
  }

  function __KernelReferLwMutexStatus(uid, infoPtr) {
    var m = kernelObjects.Get(uid, SCE_KERNEL_TMID_LwMutex)
    if (!m) {
      return SCE_LWMUTEX_ERROR_NO_SUCH_LWMUTEX
    }
    // Should we crash the thread somehow?
    if (!Memory_IsValidRange(infoPtr, 64)) {
      return -1
    }
    if (Memory_Read_U32(infoPtr) !== 0) {
      HLEKernel_CleanupWaitingThreads(WAITTYPE_LWMUTEX, m.uid, m.waitingThreads)

      // Refresh and write
      m.currentCount = Memory_Read_U32(m.workarea + LWMUTEX_LOCKLEVEL)
      m.lockThread = Memory_Read_U32(m.workarea + LWMUTEX_LOCKTHREAD) || -1
      m.numWaitThreads = m.waitingThreads.length
      sync_writeInfo(infoPtr, m.name, [
        m.attr,
        m.uid,
        m.workarea,
        m.initialCount,
        m.currentCount,
        m.lockThread,
        m.numWaitThreads,
      ])
    }
    return 0
  }

  function sceKernelReferLwMutexStatusByID(uid, infoPtr) {
    return __KernelReferLwMutexStatus(uid, infoPtr)
  }

  function sceKernelReferLwMutexStatus(workareaPtr, infoPtr) {
    if (!Memory_IsValidRange(workareaPtr, LWMUTEX_WORKAREA_SIZE)) {
      return SCE_KERNEL_ERROR_ACCESS_ERROR
    }
    return __KernelReferLwMutexStatus(
      Memory_Read_U32(workareaPtr + LWMUTEX_UID),
      infoPtr
    )
  }
