  // Core/HLE/sceKernelInterrupt.cpp, Core/HLE/sceKernelInterrupt.h: the
  // interrupts and their handlers, and the functions of the C library that the
  // kernel gives (SysclibForKernel).
  var PSP_GPIO_INTR = 4
  var PSP_ATA_INTR = 5
  var PSP_UMD_INTR = 6
  var PSP_MSCM0_INTR = 7
  var PSP_WLAN_INTR = 8
  var PSP_AUDIO_INTR = 10
  var PSP_I2C_INTR = 12
  var PSP_SIRS_INTR = 14
  var PSP_SYSTIMER0_INTR = 15
  var PSP_SYSTIMER1_INTR = 16
  var PSP_SYSTIMER2_INTR = 17
  var PSP_SYSTIMER3_INTR = 18
  var PSP_THREAD0_INTR = 19
  var PSP_NAND_INTR = 20
  var PSP_DMACPLUS_INTR = 21
  var PSP_DMA0_INTR = 22
  var PSP_DMA1_INTR = 23
  var PSP_MEMLMD_INTR = 24
  var PSP_GE_INTR = 25
  var PSP_VBLANK_INTR = 30
  var PSP_MECODEC_INTR = 31
  var PSP_HPREMOTE_INTR = 36
  var PSP_MSCM1_INTR = 60
  var PSP_MSCM2_INTR = 61
  var PSP_THREAD1_INTR = 65
  var PSP_INTERRUPT_INTR = 66
  var PSP_NUMBER_INTERRUPTS = 67

  // Seems like some > 16 are taken but not available.  Probably kernel only?
  var PSP_NUMBER_SUBINTERRUPTS = 32

  // These are invented for PPSSPP:
  var PSP_GE_SUBINTR_SIGNAL = 0
  var PSP_GE_SUBINTR_FINISH = 1

  // Trigger immediately, for CoreTiming events.
  var PSP_INTR_IMMEDIATE = 0x0
  // Trigger after the HLE syscall finishes.
  var PSP_INTR_HLE = 0x1
  // Only trigger (as above) if interrupts are not suspended.
  var PSP_INTR_ONLY_IF_ENABLED = 0x2
  // Always reschedule, even if there's no handler registered.
  var PSP_INTR_ALWAYS_RESCHED = 0x4

  // Trigger all sub intr
  var PSP_INTR_SUB_ALL = -2
  // Trigger code at the interrupt handler level
  var PSP_INTR_SUB_NONE = -1
  // Trigger specific sub interrupt
  var PSP_INTR_SUB_NUMBER = 0

  // InterruptState: the context of what was interrupted.
  var intState = new PSPThreadContext()
  var intrHandlers = []
  var pendingInterrupts = [] // { intr, subintr }

  // Yeah, this bit is a bit silly.
  var interruptsEnabled = true
  var inInterrupt = false
  var threadBeforeInterrupt = 0

  function sceKernelCpuSuspendIntr() {
    var returnValue = 0
    if (interruptsEnabled) {
      returnValue = 1
      __DisableInterrupts()
    }
    hleEatCycles(15)
    return returnValue
  }

  function sceKernelCpuResumeIntr(enable) {
    // This is mtic a0, $0, which only looks at bit 0 (tests/intr/mfic).
    if (enable & 1) {
      __EnableInterrupts()
      hleRunInterrupts()
      hleReSchedule("interrupts resumed")
    } else {
      __DisableInterrupts()
    }
    hleEatCycles(15)
  }

  function sceKernelIsCpuIntrEnable() {
    return interruptsEnabled ? 1 : 0
  }

  function sceKernelIsCpuIntrSuspended(flag) {
    return flag === 0 ? 1 : 0
  }

  function sceKernelCpuResumeIntrWithSync(enable) {
    sceKernelCpuResumeIntr(enable)
  }

  // A handler of one interrupt. Others derive from it (GeIntrHandler,
  // AlarmIntrHandler, VTimerIntrHandler): they call it as a function in their
  // constructor and change run(pend) and handleResult(pend) in their prototype.
  function IntrHandler(intrNumber) {
    this.intrNumber = intrNumber
    // By number: { enabled, intrNumber, subIntrNumber, handlerAddress,
    // handlerArg } or null.
    this.subIntrHandlers = []
    this.baseHandler_ = 0
    this.baseArg_ = 0
    this.baseEnabled_ = false
    this.entryCycles_ = 0
    this.exitCycles_ = 0
  }

  // Stands in for a firmware driver's handler, which homebrew releases to
  // register its own.
  var IntrHandler_FIRMWARE_HANDLER = 1

  // pend is { intr, subintr }. Returns whether there is something to run.
  IntrHandler.prototype.run = function (pend) {
    var handler
    if (pend.subintr === PSP_INTR_SUB_NONE) {
      if (
        !this.baseEnabled_ ||
        this.baseHandler_ === 0 ||
        this.baseHandler_ === IntrHandler_FIRMWARE_HANDLER
      ) {
        return false
      }
      // As interruptman calls it (6.61): the interrupt, the arg, the
      // interrupted pc.
      R[REG_PC] = this.baseHandler_
      R[MIPS_REG_A0] = this.intrNumber
      R[MIPS_REG_A1] = this.baseArg_
      R[MIPS_REG_A2] = intState.r[REG_PC]
      return true
    }

    handler = this.get(pend.subintr)
    if (!handler) {
      WARN_LOG("sceIntc", "Ignoring interrupt, already been released.")
      return false
    }
    // Disabled by a handler that ran before it, for the same interrupt
    // (intr/disablepending).
    if (!handler.enabled || handler.handlerAddress === 0) {
      return false
    }
    this.copyArgsToCPU(pend)
    return true
  }

  IntrHandler.prototype.copyArgsToCPU = function (pend) {
    var handler = this.get(pend.subintr)
    R[REG_PC] = handler.handlerAddress
    R[MIPS_REG_A0] = handler.subIntrNumber
    R[MIPS_REG_A1] = handler.handlerArg
    // RA is already taken care of
  }

  IntrHandler.prototype.handleResult = function (pend) {
    if (pend.subintr !== PSP_INTR_SUB_NONE) {
      return
    }
    // From interruptman (6.61): -1 is done, -2 disables the interrupt, and
    // n >= 0 runs the handler's own sub-interrupt n, which nothing here
    // registers.
    if (R[MIPS_REG_V0] === -2) {
      this.enableBase(false)
    }
  }

  // What the kernel spends around a handler: before it runs, and after the last
  // one queued for this interrupt returns.
  IntrHandler.prototype.entryCycles = function () {
    return this.entryCycles_
  }

  IntrHandler.prototype.exitCycles = function () {
    return this.exitCycles_
  }

  IntrHandler.prototype.setCosts = function (entryCycles, exitCycles) {
    this.entryCycles_ = entryCycles
    this.exitCycles_ = exitCycles
  }

  IntrHandler.prototype.add = function (subIntrNum) {
    var handler = {
      enabled: false,
      intrNumber: this.intrNumber,
      subIntrNumber: subIntrNum,
      handlerAddress: 0,
      handlerArg: 0,
    }
    this.subIntrHandlers[subIntrNum] = handler
    return handler
  }

  IntrHandler.prototype.remove = function (subIntrNum) {
    this.subIntrHandlers[subIntrNum] = null
  }

  IntrHandler.prototype.has = function (subIntrNum) {
    return !!this.subIntrHandlers[subIntrNum]
  }

  IntrHandler.prototype.enable = function (subIntrNum) {
    this.subIntrHandlers[subIntrNum].enabled = true
  }

  IntrHandler.prototype.disable = function (subIntrNum) {
    this.subIntrHandlers[subIntrNum].enabled = false
  }

  IntrHandler.prototype.get = function (subIntrNum) {
    return this.subIntrHandlers[subIntrNum] || null
  }

  IntrHandler.prototype.clear = function () {
    this.subIntrHandlers = []
    this.setBaseHandler(0, 0)
  }

  // The handler a kernel driver registered for the whole interrupt
  // (sceKernelRegisterIntrHandler), raised with PSP_INTR_SUB_NONE.
  IntrHandler.prototype.hasBaseHandler = function () {
    return this.baseHandler_ !== 0
  }

  IntrHandler.prototype.setBaseHandler = function (handler, arg) {
    this.baseHandler_ = handler
    this.baseArg_ = arg
    this.baseEnabled_ = false
  }

  IntrHandler.prototype.enableBase = function (enable) {
    this.baseEnabled_ = enable
  }

  // Returns how many handlers were queued.
  IntrHandler.prototype.queueUp = function (subintr) {
    var count = 0
    var handler
    var i
    if (subintr === PSP_INTR_SUB_NONE) {
      pendingInterrupts.push({ intr: this.intrNumber, subintr: subintr })
      return 1
    }
    // Just call execute on all the subintr handlers for this interrupt.
    // They will get queued up.
    for (i = 0; i < this.subIntrHandlers.length; i++) {
      handler = this.subIntrHandlers[i]
      if (
        handler &&
        (subintr === PSP_INTR_SUB_ALL || i === subintr) &&
        handler.enabled &&
        handler.handlerAddress !== 0
      ) {
        pendingInterrupts.push({ intr: this.intrNumber, subintr: i })
        count++
      }
    }
    return count
  }

  function __InterruptsInit() {
    var i
    interruptsEnabled = true
    inInterrupt = false
    pendingInterrupts = []
    intrHandlers = []
    for (i = 0; i < PSP_NUMBER_INTERRUPTS; i++) {
      intrHandlers.push(new IntrHandler(i))
    }
    // JS: the handler of the Media Engine is not here, since it isn't emulated.
    intState.reset()
    threadBeforeInterrupt = 0
  }

  function __InterruptsShutdown() {
    var i
    for (i = 0; i < intrHandlers.length; i++) {
      intrHandlers[i].clear()
    }
    intrHandlers = []
    pendingInterrupts = []
  }

  function __DisableInterrupts() {
    interruptsEnabled = false
  }

  function __EnableInterrupts() {
    interruptsEnabled = true
  }

  function __InterruptsEnabled() {
    return interruptsEnabled
  }

  function __IsInInterrupt() {
    return inInterrupt
  }

  // http://forums.ps2dev.org/viewtopic.php?t=5687

  // Returns true if anything was executed.
  function __RunOnePendingInterrupt() {
    var needsThreadReturn = false
    var pend
    var handler
    var savedThread

    if (inInterrupt || !interruptsEnabled) {
      // Already in an interrupt! We'll keep going when it's done.
      return false
    }
    // Can easily prioritize between different kinds of interrupts if necessary.
    while (pendingInterrupts.length > 0) {
      pend = pendingInterrupts[0]
      handler = intrHandlers[pend.intr]
      if (!handler) {
        WARN_LOG("sceIntc", "Ignoring interrupt")
        pendingInterrupts.shift()
        continue
      }

      // If we came from CoreTiming_Advance(), we might've come from a waiting
      // thread's callback. To avoid "injecting" return values into our saved
      // state, we context switch here.
      savedThread = __KernelGetCurThread()
      if (__KernelSwitchOffThread("interrupt")) {
        threadBeforeInterrupt = savedThread
        needsThreadReturn = true
      }

      __KernelSaveContext(intState, true)
      inInterrupt = true

      if (!handler.run(pend)) {
        pendingInterrupts.shift()
        inInterrupt = false
        continue
      }
      downcount[0] -= handler.entryCycles_

      R[MIPS_REG_RA] = __KernelInterruptReturnAddress()
      return true
    }
    if (needsThreadReturn) {
      __KernelSwitchToThread(threadBeforeInterrupt, "left interrupt")
    }
    return false
  }

  function __TriggerRunInterrupts(type) {
    // If interrupts aren't enabled, we run them later.
    if (interruptsEnabled && !inInterrupt) {
      if ((type & PSP_INTR_HLE) !== 0) {
        hleRunInterrupts()
      } else if ((type & PSP_INTR_ALWAYS_RESCHED) !== 0) {
        // "Always" only means if dispatch is enabled.
        if (!__RunOnePendingInterrupt() && __KernelIsDispatchEnabled()) {
          // With no handler to run and return from, just pick a thread again.
          __KernelReSchedule("interrupt")
        }
      } else {
        __RunOnePendingInterrupt()
      }
    }
  }

  // Returns how many handlers were queued. subintr is PSP_INTR_SUB_NONE unless
  // given.
  function __TriggerInterrupt(type, intno, subintr) {
    var queued
    if (interruptsEnabled || (type & PSP_INTR_ONLY_IF_ENABLED) === 0) {
      // Returning from an interrupt clears the ll bit, handler or not
      // (pspautotests cpu/lsu/llsc).
      R[REG_LLBIT] = 0
      queued = intrHandlers[intno].queueUp(
        subintr === undefined ? PSP_INTR_SUB_NONE : subintr
      )
      __TriggerRunInterrupts(type)
      return queued
    }
    return 0
  }

  // Takes out the pending interrupts of that number, or only those of a
  // sub-interrupt. The one at the front is what's running, if anything is, and
  // gets popped when it returns: it stays. Returns how many.
  function intr_removePending(intno, subintr) {
    var count = 0
    var i = inInterrupt ? 1 : 0
    while (i < pendingInterrupts.length) {
      if (
        pendingInterrupts[i].intr === intno &&
        (subintr === undefined || pendingInterrupts[i].subintr === subintr)
      ) {
        pendingInterrupts.splice(i, 1)
        count++
      } else {
        i++
      }
    }
    return count
  }

  // Forgets interrupts that have been raised but not taken, except for one
  // that's being handled. Returns how many.
  function __CancelRaisedInterrupts(intno) {
    return intr_removePending(intno)
  }

  function __KernelReturnFromInterrupt() {
    var pend
    var moreOfThis = false
    var i
    hleSkipDeadbeef()

    // This is what we just ran.
    pend = pendingInterrupts.shift()
    if (!pend) {
      ERROR_LOG("sceIntc", "Left an interrupt handler that was not running")
      return
    }
    intrHandlers[pend.intr].handleResult(pend)
    // Charged once the last queued handler for this interrupt is done.
    for (i = 0; i < pendingInterrupts.length; i++) {
      moreOfThis = moreOfThis || pendingInterrupts[i].intr === pend.intr
    }
    if (!moreOfThis) {
      downcount[0] -= intrHandlers[pend.intr].exitCycles_
    }
    inInterrupt = false

    // Restore context after running the interrupt.
    __KernelLoadContext(intState, true)
    // All should now be back to normal, including PC.

    // Alright, let's see if there's any more interrupts queued...
    if (!__RunOnePendingInterrupt()) {
      // Otherwise, we reschedule when dispatch was enabled, or switch back
      // otherwise.
      if (__KernelIsDispatchEnabled()) {
        __KernelReSchedule("left interrupt")
      } else {
        __KernelSwitchToThread(threadBeforeInterrupt, "left interrupt")
      }
    }
  }

  function __SetIntrHandlerCosts(intno, entryCycles, exitCycles) {
    intrHandlers[intno].setCosts(entryCycles, exitCycles)
  }

  function __RegisterIntrHandler(intrNumber, handler) {
    intrHandlers[intrNumber] = handler
  }

  // Returns SCE_KERNEL_ERROR_OK or the error. JS: the C++ returns the
  // SubIntrHandler too: here it is intrHandlers[intrNumber].get(subIntrNumber).
  function __RegisterSubIntrHandler(
    intrNumber,
    subIntrNumber,
    handler,
    handlerArg
  ) {
    var intr
    var sub
    if (intrNumber >= PSP_NUMBER_INTERRUPTS) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    intr = intrHandlers[intrNumber]
    sub = intr.get(subIntrNumber)
    if (sub && sub.handlerAddress !== 0) {
      return SCE_KERNEL_ERROR_FOUND_HANDLER
    }
    sub = sub || intr.add(subIntrNumber)
    sub.handlerAddress = handler
    sub.handlerArg = handlerArg
    return SCE_KERNEL_ERROR_OK
  }

  function __ReleaseSubIntrHandler(intrNumber, subIntrNumber) {
    var intr
    if (intrNumber >= PSP_NUMBER_INTERRUPTS) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    intr = intrHandlers[intrNumber]
    if (
      !intr.has(subIntrNumber) ||
      intr.get(subIntrNumber).handlerAddress === 0
    ) {
      return SCE_KERNEL_ERROR_NOTFOUND_HANDLER
    }
    intr_removePending(intrNumber, subIntrNumber)

    // This also implicitly disables it, which is correct.
    intr.remove(subIntrNumber)
    return 0
  }

  // The firmware walks the sub-interrupts in order as it calls them, so one
  // that an earlier handler enables runs in the same interrupt
  // (intr/disablepending), behind the ones queued when it fired.
  function __QueueLateSubIntr(intrNumber, subIntrNumber) {
    var running = pendingInterrupts[0]
    var handler
    var i
    if (!inInterrupt || !running) {
      return
    }
    if (
      running.intr !== intrNumber ||
      running.subintr === PSP_INTR_SUB_NONE ||
      running.subintr >= subIntrNumber
    ) {
      return
    }
    handler = intrHandlers[intrNumber].get(subIntrNumber)
    if (!handler || handler.handlerAddress === 0) {
      return
    }
    i = 1
    while (
      i < pendingInterrupts.length &&
      pendingInterrupts[i].intr === intrNumber &&
      pendingInterrupts[i].subintr < subIntrNumber
    ) {
      i++
    }
    if (
      i < pendingInterrupts.length &&
      pendingInterrupts[i].intr === intrNumber &&
      pendingInterrupts[i].subintr === subIntrNumber
    ) {
      return
    }
    pendingInterrupts.splice(i, 0, { intr: intrNumber, subintr: subIntrNumber })
  }

  // What a user mode caller finds on each interrupt, as interruptman.prx checks
  // it: whether a driver has installed a handler for the interrupt at all,
  // whether it has sub-interrupt slots, and whether user handlers are allowed
  // in them. This is system state rather than a rule, read back from
  // intr/registersub and intr/releasesub on a 6.61 PSP: approximate.
  var INTRUSERACCESS_NO_HANDLER = 0 // SCE_KERNEL_ERROR_NOTFOUND_HANDLER
  var INTRUSERACCESS_NO_SUBS = 1 // the sub number is always out of range
  var INTRUSERACCESS_KERNEL_SUBS = 2 // empty slots to release
  var INTRUSERACCESS_USER = 3

  function GetIntrUserAccess(intrNumber) {
    switch (intrNumber) {
      case PSP_GE_INTR:
      case PSP_VBLANK_INTR:
        return INTRUSERACCESS_USER
      case 4:
      case 6:
      case 21:
        return INTRUSERACCESS_KERNEL_SUBS
      case 7:
      case 10:
      case 12:
      case 15:
      case 16:
      case 17:
      case 18:
      case 19:
      case 20:
      case 22:
      case 23:
      case 24:
      case 26:
      case 31:
      case 36:
      case 50:
      case 56:
      case 57:
      case 58:
      case 59:
      case 60:
      case 61:
      case 65:
        return INTRUSERACCESS_NO_SUBS
      default:
        return INTRUSERACCESS_NO_HANDLER
    }
  }

  // The vblank slots a user handler may take (the rest are the kernel's), and
  // those the display driver already holds.
  function IsUserVblankSubIntr(subIntrNumber) {
    return subIntrNumber < 16
  }

  function IsKernelHeldVblankSubIntr(subIntrNumber) {
    return (
      (subIntrNumber >= 18 && subIntrNumber <= 20) ||
      (subIntrNumber >= 24 && subIntrNumber <= 26)
    )
  }

  function sceKernelRegisterSubIntrHandler(
    intrNumber,
    subIntrNumber,
    handler,
    handlerArg
  ) {
    var access
    if (intrNumber >= PSP_NUMBER_INTERRUPTS) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    access = GetIntrUserAccess(intrNumber)
    if (access === INTRUSERACCESS_NO_HANDLER) {
      return SCE_KERNEL_ERROR_NOTFOUND_HANDLER
    }
    if (
      access !== INTRUSERACCESS_USER ||
      subIntrNumber >= PSP_NUMBER_SUBINTERRUPTS
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    if (intrNumber === PSP_VBLANK_INTR) {
      if (IsKernelHeldVblankSubIntr(subIntrNumber)) {
        return SCE_KERNEL_ERROR_FOUND_HANDLER
      }
      if (!IsUserVblankSubIntr(subIntrNumber)) {
        return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
      }
    }
    return __RegisterSubIntrHandler(
      intrNumber,
      subIntrNumber,
      handler,
      handlerArg
    )
  }

  function sceKernelReleaseSubIntrHandler(intrNumber, subIntrNumber) {
    var access
    if (intrNumber >= PSP_NUMBER_INTERRUPTS) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    access = GetIntrUserAccess(intrNumber)
    if (access === INTRUSERACCESS_NO_HANDLER) {
      return SCE_KERNEL_ERROR_NOTFOUND_HANDLER
    }
    if (
      access === INTRUSERACCESS_NO_SUBS ||
      subIntrNumber >= PSP_NUMBER_SUBINTERRUPTS
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    // User code can't have put anything in the kernel's slots, and can't
    // release what's there.
    if (
      access === INTRUSERACCESS_KERNEL_SUBS ||
      (intrNumber === PSP_VBLANK_INTR && !IsUserVblankSubIntr(subIntrNumber))
    ) {
      return SCE_KERNEL_ERROR_NOTFOUND_HANDLER
    }
    return __ReleaseSubIntrHandler(intrNumber, subIntrNumber)
  }

  function sceKernelEnableSubIntr(intrNumber, subIntrNumber) {
    var sub
    var wasEnabled
    if (
      intrNumber >= PSP_NUMBER_INTERRUPTS ||
      subIntrNumber >= PSP_NUMBER_SUBINTERRUPTS
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    if (!intrHandlers[intrNumber].has(subIntrNumber)) {
      // Enabling a handler before registering it works fine.
      __RegisterSubIntrHandler(intrNumber, subIntrNumber, 0, 0)
    }
    sub = intrHandlers[intrNumber].get(subIntrNumber)
    wasEnabled = sub.enabled
    sub.enabled = true
    if (!wasEnabled) {
      __QueueLateSubIntr(intrNumber, subIntrNumber)
    }
    return 0
  }

  function sceKernelDisableSubIntr(intrNumber, subIntrNumber) {
    if (
      intrNumber >= PSP_NUMBER_INTERRUPTS ||
      subIntrNumber >= PSP_NUMBER_SUBINTERRUPTS
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    // Disabling when not registered is not an error.
    if (intrHandlers[intrNumber].has(subIntrNumber)) {
      intrHandlers[intrNumber].disable(subIntrNumber)
    }
    return 0
  }

  function QueryIntrHandlerInfo() {
    return 0
  }

  function sceKernelMemset(addr, fillc, n) {
    var skip = false
    if (n !== 0) {
      if (Memory_IsVRAMAddress(addr)) {
        skip = gpu_PerformMemorySet(addr, fillc, n)
      }
      if (!skip) {
        Memory_Memset(addr, fillc & 0xff, n)
      }
    }
    return addr
  }

  function sceKernelMemcpy(dst, src, size) {
    var skip = false
    var d
    var s
    var i
    var j
    if (Memory_IsVRAMAddress(src) || Memory_IsVRAMAddress(dst)) {
      skip = gpu_PerformMemoryCopy(dst, src, size)
    }
    gpu_NotifyVideoCopy(dst, src, size)

    // Technically should crash if these are invalid and size > 0...
    if (
      !skip &&
      size !== 0 &&
      Memory_IsValidRange(dst, size) &&
      Memory_IsValidRange(src, size)
    ) {
      d = Memory_Offset(dst)
      s = Memory_Offset(src)
      // If it's non-overlapping, just do it in one go.
      if (d + size < s || s + size < d) {
        HEAPU8.set(HEAPU8.subarray(s, s + size), d)
      } else {
        // Try to handle overlapped copies with similar properties to hardware,
        // just in case: 8 bytes at a time, each read before it is written.
        for (i = 0; i + 8 <= size; i += 8) {
          for (j = 0; j < 8; j++) {
            intr_copy8[j] = HEAPU8[s + i + j]
          }
          for (j = 0; j < 8; j++) {
            HEAPU8[d + i + j] = intr_copy8[j]
          }
        }
        for (; i < size; i++) {
          HEAPU8[d + i] = HEAPU8[s + i]
        }
      }
    }
    return dst
  }

  var intr_copy8 = new Uint8Array(8)

  // JS: PPSSPP also copies to and from the hardware registers (MMIO), which
  // are not here.
  function sysclib_memcpy(dst, src, size) {
    if (Memory_IsValidRange(dst, size) && Memory_IsValidRange(src, size)) {
      Memory_Memcpy(dst, src, size)
    }
    return dst
  }

  // The length of the string at an address, or -1 if it is not a valid one.
  function sysclib_length(a) {
    var size = Memory_ValidSize(a, 0x7fffffff)
    var o = Memory_Offset(a)
    var i
    for (i = 0; i < size; i++) {
      if (HEAPU8[o + i] === 0) {
        return i
      }
    }
    return -1
  }

  function sysclib_strcat(dst, src) {
    var dstLen = sysclib_length(dst)
    var srcLen = sysclib_length(src)
    if (dstLen >= 0 && srcLen >= 0) {
      if (Memory_IsValidRange(dst, dstLen + srcLen + 1)) {
        Memory_Memcpy(dst + dstLen, src, srcLen + 1)
      }
    }
    return dst
  }

  // Compares up to size bytes. If strings, stops after a 0 in both.
  function sysclib_compare(a, b, size, strings) {
    var oa = Memory_Offset(a)
    var ob = Memory_Offset(b)
    var i
    for (i = 0; i < size; i++) {
      if (HEAPU8[oa + i] !== HEAPU8[ob + i]) {
        return HEAPU8[oa + i] < HEAPU8[ob + i] ? -1 : 1
      }
      if (strings && HEAPU8[oa + i] === 0) {
        return 0
      }
    }
    return 0
  }

  function sysclib_strcmp(dst, src) {
    var dstLen = sysclib_length(dst)
    if (dstLen >= 0 && sysclib_length(src) >= 0) {
      return sysclib_compare(dst, src, dstLen + 1, true)
    }
    // What to do? Crash, probably.
    return 0
  }

  function sysclib_strcpy(dst, src) {
    var srcLen = sysclib_length(src)
    if (srcLen >= 0 && Memory_IsValidRange(dst, srcLen + 1)) {
      Memory_Memcpy(dst, src, srcLen + 1)
    }
    return dst
  }

  function sysclib_strlen(src) {
    // What to do? Crash, probably.
    return Math.max(sysclib_length(src), 0)
  }

  function sysclib_strnlen(src, maxLen) {
    var len = 0
    while (
      len < maxLen &&
      Memory_IsValidAddress(src + len) &&
      Memory_Read_U8(src + len) !== 0
    ) {
      len++
    }
    return len
  }

  function sysclib_memcmp(dst, src, size) {
    if (Memory_IsValidRange(dst, size) && Memory_IsValidRange(src, size)) {
      return sysclib_compare(dst, src, size, false)
    }
    // What to do? Crash, probably.
    return 0
  }

  function sysclib_sprintf_impl(dst, limit, fmt, firstVarArg) {
    var result = HLEFormatPrintf(fmt, firstVarArg)
    var bytes
    var retval
    if (result === null) {
      return 0
    }
    bytes = utf8Encode(result)
    retval = bytes.length
    // Implement the snprintf length check.
    if (limit > 0 && bytes.length >= limit) {
      bytes = bytes.subarray(0, limit - 1)
    }
    if (!Memory_IsValidRange(dst, bytes.length + 1)) {
      return 0
    }
    Memory_MemcpyFrom(dst, bytes)
    Memory_Write_U8(0, dst + bytes.length)
    return retval
  }

  function sysclib_sprintf(dst, fmt) {
    // dst is a0 and fmt a1, so the varargs start at a2.
    return sysclib_sprintf_impl(dst, 0, fmt, 2)
  }

  function sysclib_snprintf(dst, size, fmt) {
    return sysclib_sprintf_impl(dst, size, fmt, 3)
  }

  function sysclib_memset(destAddr, data, size) {
    if (Memory_IsValidRange(destAddr, size)) {
      Memory_Memset(destAddr, data & 0xff, size)
    }
    return destAddr
  }

  function sysclib_strstr(s1, s2) {
    var len1 = sysclib_length(s1)
    var len2 = sysclib_length(s2)
    var i
    if (len1 >= 0 && len2 >= 0) {
      for (i = 0; i + len2 <= len1; i++) {
        if (sysclib_compare(s1 + i, s2, len2, false) === 0) {
          return s1 + i
        }
      }
    }
    return 0
  }

  function sysclib_strncmp(s1, s2, size) {
    if (Memory_IsValidRange(s1, size) && Memory_IsValidRange(s2, size)) {
      return sysclib_compare(s1, s2, size, true)
    }
    return 0
  }

  function sysclib_memmove(dst, src, size) {
    if (Memory_IsValidRange(dst, size) && Memory_IsValidRange(src, size)) {
      Memory_Memcpy(dst, src, size)
    }
    return 0
  }

  function sysclib_strncpy(dest, src, size) {
    var destSize
    var srcSize
    var d
    var s
    var i
    if (!Memory_IsValidAddress(dest) || !Memory_IsValidAddress(src)) {
      return 0
    }
    // This is just regular strncpy: it may leave no 0 at the end.
    destSize = Memory_ValidSize(dest, size)
    srcSize = Math.min(Memory_ValidSize(src, size), destSize)
    d = Memory_Offset(dest)
    s = Memory_Offset(src)
    for (i = 0; i < srcSize && HEAPU8[s + i] !== 0; i++) {
      HEAPU8[d + i] = HEAPU8[s + i]
    }
    for (; i < destSize; i++) {
      HEAPU8[d + i] = 0
    }
    return dest
  }

  function sysclib_strtol(strPtr, endPtrPtr, base) {
    var len = sysclib_length(strPtr)
    var o = Memory_Offset(strPtr)
    var pos = 0
    var start
    var negative = false
    var value = 0
    var c
    var digit
    if (len < 0) {
      return 0
    }
    while (
      HEAPU8[o + pos] === 32 ||
      (HEAPU8[o + pos] >= 9 && HEAPU8[o + pos] <= 13)
    ) {
      pos++
    }
    if (HEAPU8[o + pos] === 45 || HEAPU8[o + pos] === 43) {
      negative = HEAPU8[o + pos] === 45
      pos++
    }
    if (
      (base === 0 || base === 16) &&
      HEAPU8[o + pos] === 48 &&
      (HEAPU8[o + pos + 1] | 32) === 120 &&
      sysclib_digit(HEAPU8[o + pos + 2]) < 16
    ) {
      base = 16
      pos += 2
    } else if (base === 0) {
      base = HEAPU8[o + pos] === 48 ? 8 : 10
    }
    start = pos
    for (;;) {
      c = HEAPU8[o + pos]
      digit = sysclib_digit(c)
      if (digit >= base) {
        break
      }
      value = value * base + digit
      pos++
    }
    if (pos === start) {
      pos = 0
      value = 0
    }
    // JS: PPSSPP uses the strtol of the host, with 64 bits, and keeps the low
    // half of the result.
    value = Math.min(value, negative ? 9223372036854775808 : 9223372036854775807)
    value = negative ? -value : value
    if (Memory_IsValidRange(endPtrPtr, 4)) {
      Memory_Write_U32(strPtr + pos, endPtrPtr)
    }
    return lo32(value)
  }

  // The value of a digit in any base up to 36, 99 if it is not one.
  function sysclib_digit(c) {
    if (c >= 48 && c <= 57) {
      return c - 48
    }
    c |= 32
    return c >= 97 && c <= 122 ? c - 87 : 99
  }

  function sysclib_strchr(src, c) {
    var len = sysclib_length(src)
    var o = Memory_Offset(src)
    var i
    c &= 0xff
    // The 0 at the end counts.
    for (i = 0; i <= len; i++) {
      if (HEAPU8[o + i] === c) {
        return src + i
      }
    }
    return 0
  }

  function sysclib_strrchr(src, c) {
    var o = Memory_Offset(src)
    var i
    c &= 0xff
    for (i = sysclib_length(src); i >= 0; i--) {
      if (HEAPU8[o + i] === c) {
        return src + i
      }
    }
    return 0
  }

  function sysclib_toupper(c) {
    return c >= 97 && c <= 122 ? c - 32 : c
  }

  function sysclib_tolower(c) {
    return c >= 65 && c <= 90 ? c + 32 : c
  }

  // What these return is from tests/intr/kernel/intrhandler, recorded on a PSP.
  function sceKernelRegisterIntrHandler(
    intrNumber,
    unknown,
    handler,
    handlerArg
  ) {
    if (
      intrNumber < 0 ||
      intrNumber >= PSP_NUMBER_INTERRUPTS ||
      handler === 0
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    if (intrHandlers[intrNumber].hasBaseHandler()) {
      return SCE_KERNEL_ERROR_FOUND_HANDLER
    }
    intrHandlers[intrNumber].setBaseHandler(handler, handlerArg)
    return 0
  }

  function sceKernelReleaseIntrHandler(intrNumber) {
    if (intrNumber < 0 || intrNumber >= PSP_NUMBER_INTERRUPTS) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    if (!intrHandlers[intrNumber].hasBaseHandler()) {
      return SCE_KERNEL_ERROR_NOTFOUND_HANDLER
    }
    intrHandlers[intrNumber].setBaseHandler(0, 0)
    return 0
  }

  function SetIntrEnabled(intrNumber, enable) {
    if (intrNumber < 0 || intrNumber >= PSP_NUMBER_INTERRUPTS) {
      return SCE_KERNEL_ERROR_ILLEGAL_INTRCODE
    }
    if (!intrHandlers[intrNumber].hasBaseHandler()) {
      return SCE_KERNEL_ERROR_NOTFOUND_HANDLER
    }
    intrHandlers[intrNumber].enableBase(enable)
    return 0
  }

  function sceKernelEnableIntr(intrNumber) {
    return SetIntrEnabled(intrNumber, true)
  }

  function sceKernelDisableIntr(intrNumber) {
    return SetIntrEnabled(intrNumber, false)
  }

  function sceKernelIsIntrContext() {
    return inInterrupt ? 1 : 0
  }

  // The functions of Kernel_Library, with the flags of the lwmutex ones apart:
  // InterruptManagerForKernel has them too, as kernel syscalls.
  function intr_kernelLibrary(flags) {
    var LOCK = flags | HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED
    return [
      [0x092968f4, sceKernelCpuSuspendIntr, "sceKernelCpuSuspendIntr", "i", "", flags],
      [0x5f10d406, sceKernelCpuResumeIntr, "sceKernelCpuResumeIntr", "v", "x", flags],
      [0x3b84732d, sceKernelCpuResumeIntrWithSync, "sceKernelCpuResumeIntrWithSync", "v", "x", flags],
      [0x47a0b729, sceKernelIsCpuIntrSuspended, "sceKernelIsCpuIntrSuspended", "i", "i", flags],
      [0xb55249d2, sceKernelIsCpuIntrEnable, "sceKernelIsCpuIntrEnable", "i", "", flags],
      [0xa089eca4, sceKernelMemset, "sceKernelMemset", "x", "xxx", flags],
      [0xdc692ee3, sceKernelTryLockLwMutex, "sceKernelTryLockLwMutex", "i", "xi", flags],
      [0x37431849, sceKernelTryLockLwMutex_600, "sceKernelTryLockLwMutex_600", "i", "xi", flags],
      [0xbea46419, sceKernelLockLwMutex, "sceKernelLockLwMutex", "i", "xix", LOCK],
      [0x1fc64e09, sceKernelLockLwMutexCB, "sceKernelLockLwMutexCB", "i", "xix", LOCK],
      [0x15b6446b, sceKernelUnlockLwMutex, "sceKernelUnlockLwMutex", "i", "xi", flags],
      [0xc1734599, sceKernelReferLwMutexStatus, "sceKernelReferLwMutexStatus", "i", "xp", flags],
      [0x293b45b8, sceKernelGetThreadId, "sceKernelGetThreadId", "i", "", flags],
      [0xd13bde95, sceKernelCheckThreadStack, "sceKernelCheckThreadStack", "i", "", flags],
      [0x1839852a, sceKernelMemcpy, "sceKernelMemcpy", "x", "xxx", flags],
      [0xfa835cde, sceKernelGetTlsAddr, "sceKernelGetTlsAddr", "i", "i", flags],
      [0x05572a5f, sceKernelExitGame, "sceKernelExitGame", "v", "", flags],
      [0x4ac57943, sceKernelRegisterExitCallback, "sceKernelRegisterExitCallback", "i", "i", flags],
    ]
  }

  function Register_Kernel_Library() {
    RegisterHLEModule("Kernel_Library", intr_kernelLibrary(0))
  }

  function Register_SysclibForKernel() {
    var KERNEL = HLE_KERNEL_SYSCALL
    RegisterHLEModule("SysclibForKernel", [
      [0xab7592ff, sysclib_memcpy, "memcpy", "x", "xxx", KERNEL],
      [0x476fd94a, sysclib_strcat, "strcat", "x", "xx", KERNEL],
      [0xc0ab8932, sysclib_strcmp, "strcmp", "i", "xx", KERNEL],
      [0xec6f1cf2, sysclib_strcpy, "strcpy", "x", "xx", KERNEL],
      [0x52df196c, sysclib_strlen, "strlen", "x", "x", KERNEL],
      [0x81d0d1f7, sysclib_memcmp, "memcmp", "i", "xxx", KERNEL],
      [0x7661e728, sysclib_sprintf, "sprintf", "i", "xx", KERNEL],
      [0x10f3bb61, sysclib_memset, "memset", "x", "xii", KERNEL],
      [0x0d188658, sysclib_strstr, "strstr", "i", "xx", KERNEL],
      [0x7ab35214, sysclib_strncmp, "strncmp", "i", "xxx", KERNEL],
      [0xa48d2592, sysclib_memmove, "memmove", "x", "xxx", KERNEL],
      [0xb49a7697, sysclib_strncpy, "strncpy", "x", "xxx", KERNEL],
      [0x47dd934d, sysclib_strtol, "strtol", "x", "xxi", KERNEL],
      [0xb1dc2ae8, sysclib_strchr, "strchr", "x", "xx", KERNEL],
      [0x4c0e0274, sysclib_strrchr, "strrchr", "x", "xx", KERNEL],
      [0xce2f7487, sysclib_toupper, "toupper", "x", "x", KERNEL],
      [0xc2145e80, sysclib_snprintf, "snprintf", "i", "xix", KERNEL],
      [0x90c5573d, sysclib_strnlen, "strnlen", "x", "xx", KERNEL],
      [0x3ec5bbf6, sysclib_tolower, "tolower", "x", "x", KERNEL],
    ])
  }

  function Register_InterruptManager() {
    RegisterHLEModule("InterruptManager", [
      [0xca04a2b9, sceKernelRegisterSubIntrHandler, "sceKernelRegisterSubIntrHandler", "x", "xxxx"],
      [0xd61e6961, sceKernelReleaseSubIntrHandler, "sceKernelReleaseSubIntrHandler", "x", "xx"],
      [0xfb8e22ec, sceKernelEnableSubIntr, "sceKernelEnableSubIntr", "x", "xx"],
      [0x8a389411, sceKernelDisableSubIntr, "sceKernelDisableSubIntr", "x", "xx"],
      [0x5cb5a78b, null, "sceKernelSuspendSubIntr", "x", ""],
      [0x7860e0dc, null, "sceKernelResumeSubIntr", "x", ""],
      [0xfc4374b8, null, "sceKernelIsSubInterruptOccurred", "x", ""],
      [0xd2e8363f, QueryIntrHandlerInfo, "QueryIntrHandlerInfo", "i", ""],
      [0xeee43f47, null, "sceKernelRegisterUserSpaceIntrStack", "x", ""],
    ])
  }

  function Register_InterruptManagerForKernel() {
    var KERNEL = HLE_KERNEL_SYSCALL
    RegisterHLEModule(
      "InterruptManagerForKernel",
      intr_kernelLibrary(KERNEL).concat([
        [0xfe28c6d9, sceKernelIsIntrContext, "sceKernelIsIntrContext", "i", "", KERNEL],
        [0x58dd8978, sceKernelRegisterIntrHandler, "sceKernelRegisterIntrHandler", "i", "ixxxx", KERNEL],
        [0xf987b1f0, sceKernelReleaseIntrHandler, "sceKernelReleaseIntrHandler", "i", "i", KERNEL],
        [0x4d6e7305, sceKernelEnableIntr, "sceKernelEnableIntr", "i", "i", KERNEL],
        [0xd774ba45, sceKernelDisableIntr, "sceKernelDisableIntr", "i", "i", KERNEL],
      ])
    )
  }
