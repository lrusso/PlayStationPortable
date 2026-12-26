  // Core/HLE/sceKernelThread.cpp, Core/HLE/sceKernelThread.h,
  // Core/HLE/ThreadQueueList.h, Core/HLE/KernelWaitHelpers.h,
  // Core/HLE/HLEHelperThread.cpp: threads, their scheduler and callbacks.

  var WAITTYPE_NONE = 0
  var WAITTYPE_SLEEP = 1
  var WAITTYPE_DELAY = 2
  var WAITTYPE_SEMA = 3
  var WAITTYPE_EVENTFLAG = 4
  var WAITTYPE_MBX = 5
  var WAITTYPE_VPL = 6
  var WAITTYPE_FPL = 7
  var WAITTYPE_MSGPIPE = 8 // fake
  var WAITTYPE_THREADEND = 9
  var WAITTYPE_AUDIOCHANNEL = 10 // fake
  var WAITTYPE_UMD = 11 // fake
  var WAITTYPE_VBLANK = 12 // fake
  var WAITTYPE_MUTEX = 13
  var WAITTYPE_LWMUTEX = 14
  var WAITTYPE_CTRL = 15
  var WAITTYPE_IO = 16
  var WAITTYPE_GEDRAWSYNC = 17
  var WAITTYPE_GELISTSYNC = 18
  var WAITTYPE_MODULE = 19
  var WAITTYPE_HLEDELAY = 20
  var WAITTYPE_TLSPL = 21
  var WAITTYPE_VMEM = 22
  var WAITTYPE_ASYNCIO = 23
  var WAITTYPE_MICINPUT = 24 // fake
  var WAITTYPE_NET = 25 // fake
  var WAITTYPE_USB = 26 // fake
  var WAITTYPE_PLUGIN = 27 // fake
  var NUM_WAITTYPES = 28

  var waitTypeNames = [
    "None", "Sleep", "Delay", "Semaphore", "Event flag", "MBX", "VPL", "FPL",
    "Message pipe", "Thread end", "Audio channel", "UMD", "VBlank", "Mutex",
    "LwMutex", "Control", "IO", "GeDrawSync", "GeListSync", "Module",
    "HleDelay", "TLS", "Volatile Mem", "AsyncIO", "Microphone input",
    "Network", "USB", "Initial plugin load",
  ]

  var PSP_THREAD_ATTR_KERNEL = 0x00001000
  var PSP_THREAD_ATTR_VFPU = 0x00004000
  var PSP_THREAD_ATTR_SCRATCH_SRAM = 0x00008000
  var PSP_THREAD_ATTR_NO_FILLSTACK = 0x00100000 // No filling of 0xff.
  var PSP_THREAD_ATTR_CLEAR_STACK = 0x00200000 // Clear the stack when deleted.
  var PSP_THREAD_ATTR_LOW_STACK = 0x00400000 // Stack from the bottom, not the top.
  var PSP_THREAD_ATTR_USER = 0x80000000
  var PSP_THREAD_ATTR_USBWLAN = 0xa0000000
  var PSP_THREAD_ATTR_VSH = 0xc0000000
  var PSP_THREAD_ATTR_USER_MASK = 0xf8f060ff
  var PSP_THREAD_ATTR_USER_ERASE = 0x78800000
  var PSP_THREAD_ATTR_SUPPORTED = 0x80705000

  var THREADSTATUS_RUNNING = 1
  var THREADSTATUS_READY = 2
  var THREADSTATUS_WAIT = 4
  var THREADSTATUS_SUSPEND = 8
  var THREADSTATUS_DORMANT = 16
  var THREADSTATUS_DEAD = 32
  var THREADSTATUS_WAITSUSPEND = 12

  var THREADEVENT_CREATE = 1
  var THREADEVENT_START = 2
  var THREADEVENT_EXIT = 4
  var THREADEVENT_DELETE = 8
  var THREADEVENT_SUPPORTED = 15

  // How long after its deadline a wait's timeout goes off. Not part of the time
  // left written back.
  var WAIT_TIMEOUT_LATENCY_US = 18
  // The deadline is taken this far into the call, after what we already charge
  // before scheduling.
  var WAIT_TIMEOUT_DEADLINE_US = 12

  // The one CoreTiming event every kernel object wait's timeout runs on.
  var eventWaitTimeout = -1

  // Core/HLE/KernelWaitHelpers.h: the waits on kernel objects.
  //
  // The templates take the TMID of the object and the wait type first. A list
  // of waiting threads is an array of uids, or of objects with a threadID;
  // pausedWaits is a plain object. The function that tries to end a wait is
  //   TryUnlock(ko, waitInfo, result, woke)
  // returns whether the wait is over, and sets woke.value = true if it woke a
  // thread (wokeThreads in the C++).
  var HLEKernel_WAIT_CB_BAD_WAIT_DATA = -2
  var HLEKernel_WAIT_CB_BAD_WAIT_ID = -1
  var HLEKernel_WAIT_CB_SUCCESS = 0
  var HLEKernel_WAIT_CB_RESUMED_WAIT = 1
  var HLEKernel_WAIT_CB_TIMED_OUT = 2

  // (threadID, timeoutPtr), or (waitTimer, threadID, timeoutPtr)
  function HLEKernel_WriteRemainingTimeout(waitTimer, threadID, timeoutPtr) {
    var cyclesLeft
    if (timeoutPtr === undefined) {
      timeoutPtr = threadID
      threadID = waitTimer
      waitTimer = eventWaitTimeout
    }
    if (timeoutPtr === 0 || waitTimer === -1) {
      return
    }
    cyclesLeft =
      CoreTiming_UnscheduleEvent(waitTimer, threadID) -
      usToCycles(WAIT_TIMEOUT_LATENCY_US)
    if (cyclesLeft < 0) {
      cyclesLeft = 0
    }
    Memory_Write_U32(cyclesToUs(cyclesLeft), timeoutPtr)
  }

  // Should be called from the CoreTiming handler for the wait func.
  function HLEKernel_WaitExecTimeout(tmid, waitType, threadID) {
    var uid = __KernelGetWaitID(threadID, waitType)
    var timeoutPtr = __KernelGetWaitTimeoutPtr(threadID)
    var ko = uid === 0 ? null : kernelObjects.Get(uid, tmid)
    if (ko) {
      if (timeoutPtr !== 0) {
        Memory_Write_U32(0, timeoutPtr)
      }
      // This thread isn't waiting anymore, but it is removed from
      // waitingThreads later: if the object is deleted before the thread runs,
      // it gets a DELETE result instead of a TIMEOUT.
      __KernelResumeThreadFromWait(threadID, SCE_KERNEL_ERROR_WAIT_TIMEOUT)
      __KernelReSchedule("wait timed out")
    }
  }

  function HLEKernel_WaitingThreadID(waitInfo) {
    return typeof waitInfo === "number" ? waitInfo : waitInfo.threadID
  }

  // Moves a thread from the waiting list to the paused list. structs: whether
  // the list holds objects and not uids.
  function hlek_pauseUpdate(
    key,
    threadID,
    waitingThreads,
    pausedWaits,
    timeout,
    structs
  ) {
    var i
    if (!structs) {
      HLEKernel_RemoveWaitingThread(waitingThreads, threadID)
      pausedWaits[key] = timeout
      return true
    }
    for (i = 0; i < waitingThreads.length; i++) {
      if (waitingThreads[i].threadID === threadID) {
        waitingThreads[i].pausedTimeout = timeout
        pausedWaits[key] = waitingThreads[i]
        waitingThreads.splice(i, 1)
        return true
      }
    }
    return false
  }

  // The kinds of object whose waitingThreads are uids.
  function hlek_hasStructs(tmid) {
    return (
      tmid !== SCE_KERNEL_TMID_Thread &&
      tmid !== SCE_KERNEL_TMID_Semaphore &&
      tmid !== SCE_KERNEL_TMID_Mutex &&
      tmid !== SCE_KERNEL_TMID_LwMutex
    )
  }

  // Meant to be called in a registered begin callback function for a wait type:
  // it pauses the wait, since inside a callback waits are released. This is the
  // version for a specific pair of lists (message pipes have two).
  // structs is false when the lists hold uids.
  function HLEKernel_WaitBeginCallbackList(
    threadID,
    prevCallbackId,
    waitTimer,
    waitingThreads,
    pausedWaits,
    doTimeout,
    structs
  ) {
    var pauseKey = prevCallbackId === 0 ? threadID : prevCallbackId
    var pausedTimeout = 0
    // Shouldn't happen: each nesting level pauses under its own key.
    if (pausedWaits[pauseKey] !== undefined) {
      return HLEKernel_WAIT_CB_SUCCESS
    }
    if (doTimeout !== false && waitTimer !== -1) {
      pausedTimeout =
        CoreTiming_UnscheduleEvent(waitTimer, threadID) + CoreTiming_GetTicks()
    }
    if (
      !hlek_pauseUpdate(
        pauseKey,
        threadID,
        waitingThreads,
        pausedWaits,
        pausedTimeout,
        structs !== false
      )
    ) {
      return HLEKernel_WAIT_CB_BAD_WAIT_DATA
    }
    return HLEKernel_WAIT_CB_SUCCESS
  }

  // The same for an object with waitingThreads and pausedWaits. waitTimer is
  // the shared timeout event unless given.
  function HLEKernel_WaitBeginCallback(
    tmid,
    waitType,
    threadID,
    prevCallbackId,
    waitTimer
  ) {
    var uid = __KernelGetWaitID(threadID, waitType)
    var timeoutPtr = __KernelGetWaitTimeoutPtr(threadID)
    var ko = uid === 0 ? null : kernelObjects.Get(uid, tmid)
    if (!ko) {
      return HLEKernel_WAIT_CB_BAD_WAIT_ID
    }
    return HLEKernel_WaitBeginCallbackList(
      threadID,
      prevCallbackId,
      waitTimer === undefined ? eventWaitTimeout : waitTimer,
      ko.waitingThreads,
      ko.pausedWaits,
      timeoutPtr !== 0,
      hlek_hasStructs(tmid)
    )
  }

  // Meant to be called in a registered end callback function for a wait type:
  // it resumes the wait, or completes it if it is no longer needed. When it
  // returns WAIT_CB_RESUMED_WAIT, the caller has to add back out.waitData to
  // the list, as the C++ does with its waitData parameter.
  function HLEKernel_WaitEndCallbackList(
    tmid,
    waitType,
    threadID,
    prevCallbackId,
    waitTimer,
    TryUnlock,
    out,
    waitingThreads,
    pausedWaits
  ) {
    var pauseKey = prevCallbackId === 0 ? threadID : prevCallbackId
    // Cancel does not affect suspended semaphore waits, probably same for others.
    var uid = __KernelGetWaitID(threadID, waitType)
    var timeoutPtr = __KernelGetWaitTimeoutPtr(threadID)
    var ko = uid === 0 ? null : kernelObjects.Get(uid, tmid)
    var waitData
    var waitDeadline
    var cyclesLeft
    var hasTimer
    if (!ko || pausedWaits[pauseKey] === undefined) {
      // It was deleted: say the full time was taken.
      if (timeoutPtr !== 0 && waitTimer !== -1) {
        Memory_Write_U32(0, timeoutPtr)
      }
      __KernelResumeThreadFromWait(threadID, SCE_KERNEL_ERROR_WAIT_DELETE)
      return HLEKernel_WAIT_CB_SUCCESS
    }
    waitData = pausedWaits[pauseKey]
    delete pausedWaits[pauseKey]
    if (typeof waitData === "number") {
      waitDeadline = waitData
      waitData = threadID
    } else {
      waitDeadline = waitData.pausedTimeout
    }
    out.waitData = waitData

    // The timeout kept running during the callback. Put the timer back first,
    // so that an unlock reports the time that's left.
    cyclesLeft = waitDeadline - CoreTiming_GetTicks()
    hasTimer = timeoutPtr !== 0 && waitTimer !== -1 && waitDeadline !== 0
    if (hasTimer) {
      CoreTiming_ScheduleEvent(
        cyclesLeft < 0 ? 0 : cyclesLeft,
        waitTimer,
        threadID
      )
    }
    if (TryUnlock(ko, waitData, 0, { value: false })) {
      return HLEKernel_WAIT_CB_SUCCESS
    }
    // We only check if it timed out if it couldn't unlock.
    if (cyclesLeft < 0 && waitDeadline !== 0) {
      if (hasTimer) {
        CoreTiming_UnscheduleEvent(waitTimer, threadID)
      }
      if (timeoutPtr !== 0 && waitTimer !== -1) {
        Memory_Write_U32(0, timeoutPtr)
      }
      __KernelResumeThreadFromWait(threadID, SCE_KERNEL_ERROR_WAIT_TIMEOUT)
      return HLEKernel_WAIT_CB_TIMED_OUT
    }
    return HLEKernel_WAIT_CB_RESUMED_WAIT
  }

  // The same for an object with waitingThreads and pausedWaits: the thread is
  // already back in the list when it returns WAIT_CB_RESUMED_WAIT.
  function HLEKernel_WaitEndCallback(
    tmid,
    waitType,
    threadID,
    prevCallbackId,
    TryUnlock,
    waitTimer
  ) {
    var timer = waitTimer === undefined ? eventWaitTimeout : waitTimer
    var uid = __KernelGetWaitID(threadID, waitType)
    var timeoutPtr = __KernelGetWaitTimeoutPtr(threadID)
    var ko = uid === 0 ? null : kernelObjects.Get(uid, tmid)
    var out = { waitData: null }
    var result
    if (!ko) {
      if (timeoutPtr !== 0 && timer !== -1) {
        Memory_Write_U32(0, timeoutPtr)
      }
      __KernelResumeThreadFromWait(threadID, SCE_KERNEL_ERROR_WAIT_DELETE)
      return HLEKernel_WAIT_CB_SUCCESS
    }
    result = HLEKernel_WaitEndCallbackList(
      tmid,
      waitType,
      threadID,
      prevCallbackId,
      timer,
      TryUnlock,
      out,
      ko.waitingThreads,
      ko.pausedWaits
    )
    if (result === HLEKernel_WAIT_CB_RESUMED_WAIT) {
      ko.waitingThreads.push(out.waitData)
    }
    return result
  }

  // Verify that a thread has not been released from waiting, e.g. by
  // sceKernelReleaseWaitThread(). waitInfo: a uid or an object with a threadID.
  function HLEKernel_VerifyWait(waitInfo, waitType, uid) {
    var t = kernelObjects.Get(
      HLEKernel_WaitingThreadID(waitInfo),
      SCE_KERNEL_TMID_Thread
    )
    return t !== null && t.getWaitID(waitType) === uid
  }

  // Resume a thread from waiting for a particular object.
  function HLEKernel_ResumeFromWait(threadID, waitType, uid, result) {
    if (HLEKernel_VerifyWait(threadID, waitType, uid)) {
      __KernelResumeThreadFromWait(threadID, result)
      return true
    }
    return false
  }

  // Removes threads that are not waiting anymore from a waitingThreads list.
  function HLEKernel_CleanupWaitingThreads(waitType, uid, waitingThreads) {
    var size = waitingThreads.length
    var i
    for (i = 0; i < size; i++) {
      if (!HLEKernel_VerifyWait(waitingThreads[i], waitType, uid)) {
        // Decrement size and move what was there to i, to check it too.
        size--
        waitingThreads[i] = waitingThreads[size]
        i--
      }
    }
    waitingThreads.length = size
  }

  // Ends every wait on an object with the given result (for cancel and delete):
  // Unlock(ko, waitInfo, result, woke). Returns whether it woke any thread.
  function HLEKernel_ClearWaitingThreads(ko, result, Unlock) {
    var woke = { value: false }
    var i
    for (i = 0; i < ko.waitingThreads.length; i++) {
      Unlock(ko, ko.waitingThreads[i], result, woke)
    }
    ko.waitingThreads.length = 0
    return woke.value
  }

  // For objects created with the priority attribute: best priority first, and
  // among equals the order they started waiting in (an insertion sort, since
  // the sort of an old browser is not stable).
  function HLEKernel_SortWaitingThreadsByPriority(waitingThreads) {
    var i
    var j
    var t
    var prio
    for (i = 1; i < waitingThreads.length; i++) {
      t = waitingThreads[i]
      prio = __KernelGetThreadPrio(HLEKernel_WaitingThreadID(t))
      j = i - 1
      while (
        j >= 0 &&
        __KernelGetThreadPrio(HLEKernel_WaitingThreadID(waitingThreads[j])) >
          prio
      ) {
        waitingThreads[j + 1] = waitingThreads[j]
        j--
      }
      waitingThreads[j + 1] = t
    }
  }

  // The index of the first waiter with the best priority, -1 if there is none.
  function HLEKernel_FindBestPriorityWaiter(waitingThreads) {
    var best = -1
    var bestPriority = 0xffffffff
    var priority
    var i
    for (i = 0; i < waitingThreads.length; i++) {
      priority = __KernelGetThreadPrio(
        HLEKernel_WaitingThreadID(waitingThreads[i])
      )
      if (priority < bestPriority) {
        best = i
        bestPriority = priority
      }
    }
    return best
  }

  function HLEKernel_RemoveWaitingThread(waitingThreads, threadID) {
    var i
    for (i = waitingThreads.length - 1; i >= 0; i--) {
      if (HLEKernel_WaitingThreadID(waitingThreads[i]) === threadID) {
        waitingThreads.splice(i, 1)
      }
    }
  }

  // Core/MIPS/MIPSCodeUtils.h: what makes instructions.
  function MIPS_MAKE_B(offs) {
    return 0x10000000 | (offs & 0xffff)
  }

  function MIPS_MAKE_J(addr) {
    return 0x08000000 | ((addr & 0x0fffffff) >>> 2)
  }

  function MIPS_MAKE_JR_RA() {
    return 0x03e00008
  }

  function MIPS_MAKE_NOP() {
    return 0
  }

  function MIPS_MAKE_ADDIU(dreg, sreg, immval) {
    return (9 << 26) | (dreg << 16) | (sreg << 21) | (immval & 0xffff)
  }

  function MIPS_MAKE_LUI(reg, immval) {
    return 0x3c000000 | (reg << 16) | (immval & 0xffff)
  }

  function MIPS_MAKE_ORI(rt, rs, immval) {
    return 0x34000000 | (rs << 21) | (rt << 16) | (immval & 0xffff)
  }

  function MIPS_MAKE_LW(rt, rs, immval) {
    return 0x8c000000 | (rs << 21) | (rt << 16) | (immval & 0xffff)
  }

  function MIPS_MAKE_SW(rt, rs, immval) {
    return 0xac000000 | (rs << 21) | (rt << 16) | (immval & 0xffff)
  }

  function MIPS_MAKE_SYSCALL(module, func) {
    return GetSyscallOp(module, GetNibByName(module, func))
  }

  function MIPS_MAKE_BREAK(n) {
    return (n << 6) | 13
  }

  function WaitTypeToString(type) {
    return waitTypeNames[type] || "Unknown"
  }

  // Owns outstanding MIPS calls and provides a way to get them by ID.
  var mipsCalls = {
    calls: {},
    types: [],
    idGen: 0,

    add: function (call) {
      this.idGen++
      this.calls[this.idGen] = call
      return this.idGen
    },

    get: function (id) {
      return this.calls[id] || null
    },

    pop: function (id) {
      var temp = this.calls[id] || null
      delete this.calls[id]
      return temp
    },

    clear: function () {
      this.calls = {}
      this.types = []
      this.idGen = 0
    },
  }

  // A call into game code. These can be pending on a thread. It is also what
  // the run(mc) of an action gets: savedV0 and savedV1 are the result that the
  // interrupted code will see.
  function MipsCall() {
    this.entryPoint = 0
    this.cbId = 0
    this.args = null
    this.numArgs = 0
    this.doAfter = null
    this.savedPc = 0
    this.savedV0 = 0
    this.savedV1 = 0
    this.tag = ""
    this.savedId = 0
    this.reschedAfter = false
  }

  MipsCall.prototype.setReturnValue = function (value) {
    if (value > 0xffffffff || value < -0x80000000) {
      this.savedV0 = lo32(value) | 0
      this.savedV1 = hi32(value) | 0
    } else {
      this.savedV0 = value | 0
    }
  }

  // An action is any object with run(mc). The types are for the sections that
  // follow the C++ and register a function that creates theirs.
  function __KernelRegisterActionType(creator) {
    mipsCalls.types.push(creator)
    return mipsCalls.types.length - 1
  }

  function __KernelCreateAction(actionType) {
    var creator = mipsCalls.types[actionType]
    return creator ? creator() : null
  }

  // Core/HLE/ThreadQueueList.h: the ready threads, a queue for each priority.
  var NUM_THREAD_QUEUES = 128
  var threadReadyQueue = {
    queues: [],
    used: [], // the priorities ever used, best first

    clear: function () {
      this.queues = []
      this.used = []
    },

    prepare: function (priority) {
      var i
      if (this.queues[priority]) {
        return
      }
      this.queues[priority] = []
      i = this.used.length
      this.used.push(priority)
      while (i > 0 && this.used[i - 1] > priority) {
        this.used[i] = this.used[i - 1]
        i--
      }
      this.used[i] = priority
    },

    // They return 0 when there is none.
    pop_first: function () {
      var i
      var q
      for (i = 0; i < this.used.length; i++) {
        q = this.queues[this.used[i]]
        if (q.length > 0) {
          return q.shift()
        }
      }
      return 0
    },

    pop_first_better: function (priority) {
      var i
      var q
      for (i = 0; i < this.used.length && this.used[i] < priority; i++) {
        q = this.queues[this.used[i]]
        if (q.length > 0) {
          return q.shift()
        }
      }
      return 0
    },

    peek_first: function () {
      var i
      var q
      for (i = 0; i < this.used.length; i++) {
        q = this.queues[this.used[i]]
        if (q.length > 0) {
          return q[0]
        }
      }
      return 0
    },

    push_front: function (priority, threadID) {
      this.queues[priority].unshift(threadID)
    },

    push_back: function (priority, threadID) {
      this.queues[priority].push(threadID)
    },

    remove: function (priority, threadID) {
      var q = this.queues[priority]
      var i
      var n
      if (!q) {
        return
      }
      n = q.length
      for (i = 0; i < n; i++) {
        if (q[i] === threadID) {
          for (; i < n - 1; i++) {
            q[i] = q[i + 1]
          }
          q.pop()
          return
        }
      }
    },

    rotate: function (priority) {
      var q = this.queues[priority]
      if (q && q.length > 1) {
        q.push(q.shift())
      }
    },

    empty: function (priority) {
      return !this.queues[priority] || this.queues[priority].length === 0
    },
  }

  // Core/HLE/PSPThreadContext.h. r holds the whole R (with pc, lo, hi, fcr31
  // and fpcond); f and v are copied as integers, to keep the bits of the NaNs.
  function PSPThreadContext() {
    this.r = new Int32Array(R.length)
    this.f = new Int32Array(32)
    this.v = new Int32Array(128)
    this.vfpuCtrl = new Int32Array(16)
  }

  PSPThreadContext.prototype.reset = function () {
    var i
    for (i = 0; i < 32; i++) {
      this.r[i] = 0xdeadbeef
      this.f[i] = 0x7f800001
    }
    this.r[0] = 0
    for (i = 0; i < 128; i++) {
      this.v[i] = 0x7f800001
    }
    for (i = 0; i < 15; i++) {
      this.vfpuCtrl[i] = 0
    }
    this.vfpuCtrl[VFPU_CTRL_SPREFIX] = 0xe4 // neutral
    this.vfpuCtrl[VFPU_CTRL_TPREFIX] = 0xe4 // neutral
    this.vfpuCtrl[VFPU_CTRL_DPREFIX] = 0 // neutral
    this.vfpuCtrl[VFPU_CTRL_CC] = 0x3f
    this.vfpuCtrl[VFPU_CTRL_INF4] = 0
    this.vfpuCtrl[VFPU_CTRL_REV] = 0x7772ceab
    this.vfpuCtrl[VFPU_CTRL_RCX0] = 0x3f800001
    this.vfpuCtrl[VFPU_CTRL_RCX0 + 1] = 0x3f800002
    this.vfpuCtrl[VFPU_CTRL_RCX0 + 2] = 0x3f800004
    this.vfpuCtrl[VFPU_CTRL_RCX0 + 3] = 0x3f800008
    for (i = 4; i < 8; i++) {
      this.vfpuCtrl[VFPU_CTRL_RCX0 + i] = 0x3f800000
    }
    for (i = 32; i < this.r.length; i++) {
      this.r[i] = 0
    }
    this.r[REG_FCR31] = 0x00000e00
    this.r[REG_HI] = 0xdeadbeef
    this.r[REG_LO] = 0xdeadbeef
  }

  // NativeCallback, a struct of the PSP: 56 bytes.
  var NATIVECALLBACK_SIZE = 56

  function PSPCallback(name) {
    this.type = SCE_KERNEL_TMID_Callback
    this.uid = 0
    this.name = name
    this.nc = {
      size: NATIVECALLBACK_SIZE,
      name: name,
      threadId: 0,
      entrypoint: 0,
      commonArgument: 0,
      notifyCount: 0,
      notifyArg: 0,
    }
  }

  // NativeThread, a struct of the PSP: 104 bytes. runForClocks is a Number.
  var NATIVETHREAD_SIZE = 104

  function PSPThread(name) {
    this.type = SCE_KERNEL_TMID_Thread
    this.uid = 0
    this.name = name
    this.nt = {
      nativeSize: NATIVETHREAD_SIZE,
      name: name,
      attr: 0,
      status: 0,
      entrypoint: 0,
      initialStack: 0,
      stackSize: 0,
      gpreg: 0,
      initialPriority: 0,
      currentPriority: 0,
      waitType: WAITTYPE_NONE,
      waitID: 0,
      wakeupCount: 0,
      exitStatus: 0,
      runForClocks: 0,
      numInterruptPreempts: 0,
      numThreadPreempts: 0,
      numReleases: 0,
    }
    this.waitInfo = { waitValue: 0, timeoutPtr: 0 }
    this.moduleId = -1
    this.isProcessingCallbacks = false
    // False until the thread first waits after being started (see
    // __KernelDelayReturnsAtOnce).
    this.hasWaited = true
    // A callback was notified while this thread was in a CB wait, which pauses
    // the wait right away (see __KernelNotifyCallback). The thread is still
    // waiting until its callbacks run.
    this.waitPausedForCallback = false
    this.currentMipscallId = -1
    this.currentCallbackId = -1
    this.context = new PSPThreadContext()
    this.callbacks = []
    this.pendingMipsCalls = []
    // This is a stack of... stacks, since sceKernelExtendThreadStack() can
    // recurse: the ones that aren't active right now.
    this.pushedStacks = []
    this.currentStack = { start: 0, end: 0 }
    // For thread end. The key of pausedWaits is the callback id it was for, or
    // if no callback, the thread id.
    this.waitingThreads = []
    this.pausedWaits = {}
  }

  PSPThread.prototype.GetUID = function () {
    return this.uid
  }

  PSPThread.prototype.GetName = function () {
    return this.name
  }

  PSPThread.prototype.StackAllocator = function () {
    return this.nt.attr & PSP_THREAD_ATTR_KERNEL ? kernelMemory : userMemory
  }

  // Leaves the size it got, rounded up, in nt.stackSize.
  PSPThread.prototype.AllocateStack = function (stackSize, allocator) {
    var fromTop
    var start
    this.FreeStack()
    fromTop = (this.nt.attr & PSP_THREAD_ATTR_LOW_STACK) === 0
    allocator = allocator || this.StackAllocator()
    start = allocator.Alloc(stackSize, fromTop, "stack/" + this.nt.name)
    if ((start | 0) === -1) {
      this.currentStack.start = 0
      this.nt.initialStack = 0
      ERROR_LOG("sceKernel", "Failed to allocate stack for thread")
      return false
    }
    this.currentStack.start = start
    this.nt.initialStack = start
    this.nt.stackSize = allocator.allocSize
    return true
  }

  PSPThread.prototype.FillStack = function () {
    var r = this.context.r
    var k0
    if ((this.nt.attr & PSP_THREAD_ATTR_NO_FILLSTACK) === 0) {
      Memory_Memset(this.currentStack.start, 0xff, this.nt.stackSize)
    }
    this.currentStack.end = this.currentStack.start + this.nt.stackSize
    // The k0 section is 256 bytes at the top of the stack.
    k0 = this.currentStack.end - 256
    r[MIPS_REG_SP] = k0
    r[MIPS_REG_K0] = k0
    Memory_Memset(k0, 0, 0x100)
    Memory_Write_U32(this.uid, k0 + 0xc0)
    Memory_Write_U32(this.nt.initialStack, k0 + 0xc8)
    Memory_Write_U32(-1, k0 + 0xf8)
    Memory_Write_U32(-1, k0 + 0xfc)
    // After k0 comes the arguments, which is done by sceKernelStartThread().

    Memory_Write_U32(this.uid, this.nt.initialStack)
    return true
  }

  PSPThread.prototype.FreeStack = function () {
    var allocator
    if (this.currentStack.start !== 0) {
      if (
        (this.nt.attr & PSP_THREAD_ATTR_CLEAR_STACK) !== 0 &&
        this.nt.initialStack !== 0
      ) {
        Memory_Memset(this.nt.initialStack, 0, this.nt.stackSize)
      }
      // The stack may be in a partition other than the one the attr implies.
      allocator = BlockAllocatorFromAddr(this.currentStack.start)
      ;(allocator || this.StackAllocator()).Free(this.currentStack.start)
      this.currentStack.start = 0
    }
  }

  PSPThread.prototype.PushExtendedStack = function (size) {
    var stack = userMemory.Alloc(size, true, "extended/" + this.nt.name)
    if ((stack | 0) === -1) {
      return false
    }
    size = userMemory.allocSize
    this.pushedStacks.push(this.currentStack)
    this.currentStack = { start: stack, end: stack + size }
    this.nt.initialStack = stack
    this.nt.stackSize = size

    // We still drop the threadID at the bottom and fill it, but there's no k0.
    Memory_Memset(stack, 0xff, size)
    Memory_Write_U32(this.uid, stack)
    return true
  }

  PSPThread.prototype.PopExtendedStack = function () {
    if (this.pushedStacks.length === 0) {
      return false
    }
    userMemory.Free(this.currentStack.start)
    this.currentStack = this.pushedStacks.pop()
    this.nt.initialStack = this.currentStack.start
    this.nt.stackSize = this.currentStack.end - this.currentStack.start
    return true
  }

  PSPThread.prototype.Cleanup = function () {
    var i
    // Callbacks are automatically deleted when their owning thread is deleted.
    for (i = 0; i < this.callbacks.length; i++) {
      kernelObjects.Destroy(this.callbacks[i], SCE_KERNEL_TMID_Callback)
    }
    if (this.pushedStacks.length !== 0) {
      WARN_LOG("sceKernel", "Thread ended within an extended stack")
      for (i = 0; i < this.pushedStacks.length; i++) {
        userMemory.Free(this.pushedStacks[i].start)
      }
    }
    this.FreeStack()
  }

  // retval may need 64 bits: then it goes in v0 and v1.
  PSPThread.prototype.setReturnValue = function (retval) {
    var r = this.uid === currentThread ? R : this.context.r
    if (retval > 0xffffffff || retval < -0x80000000) {
      r[MIPS_REG_V0] = lo32(retval)
      r[MIPS_REG_V1] = hi32(retval)
    } else {
      r[MIPS_REG_V0] = retval
    }
  }

  PSPThread.prototype.resumeFromWait = function () {
    this.nt.status &= ~THREADSTATUS_WAIT
    this.waitPausedForCallback = false
    if (
      !(
        this.nt.status &
        (THREADSTATUS_WAITSUSPEND | THREADSTATUS_DORMANT | THREADSTATUS_DEAD)
      )
    ) {
      __KernelChangeReadyState(this, this.uid, true)
    }
    // Non-waiting threads do not process callbacks.
    this.isProcessingCallbacks = false
  }

  PSPThread.prototype.isWaitingFor = function (type, id) {
    return (
      (this.nt.status & THREADSTATUS_WAIT) !== 0 &&
      this.nt.waitType === type &&
      this.nt.waitID === id
    )
  }

  PSPThread.prototype.getWaitID = function (type) {
    return this.nt.waitType === type ? this.nt.waitID : 0
  }

  PSPThread.prototype.getWaitInfo = function () {
    return this.waitInfo
  }

  PSPThread.prototype.isRunning = function () {
    return (this.nt.status & THREADSTATUS_RUNNING) !== 0
  }

  PSPThread.prototype.isStopped = function () {
    return (this.nt.status & THREADSTATUS_DORMANT) !== 0
  }

  PSPThread.prototype.isReady = function () {
    return (this.nt.status & THREADSTATUS_READY) !== 0
  }

  PSPThread.prototype.isWaiting = function () {
    return (this.nt.status & THREADSTATUS_WAIT) !== 0
  }

  PSPThread.prototype.isSuspended = function () {
    return (this.nt.status & THREADSTATUS_SUSPEND) !== 0
  }

  //////////////////////////////////////////////////////////////////////////
  // STATE BEGIN
  //////////////////////////////////////////////////////////////////////////
  var readyCallbacksCount = 0
  // Syscalls keeping the CPU busy, see __KernelBusyDelayResult().
  var busySyscalls = [] // { threadID, remainingCycles, counting }
  // See __KernelChance().
  var g_chanceAccumulator = 50
  var eventBusySyscallDone = -1
  var currentThread = 0
  var currentThreadPtr = null
  // When the running thread last changed, so each thread can be billed for the
  // time it actually ran (nt.runForClocks).
  var lastContextSwitchUs = 0
  var idleThreadHackAddr = 0
  var threadReturnHackAddr = 0
  var hleReturnHackAddr = 0
  var cbReturnHackAddr = 0
  var intReturnHackAddr = 0
  var extendReturnHackAddr = 0
  var moduleReturnHackAddr = 0
  var threadEndListeners = []
  var threadEventHandlers = {} // thread id: [uid of the handlers]
  var pendingDeleteThreads = []
  // Lists all thread ids that aren't deleted/etc.
  var threadqueue = []
  var threadIdleID = [0, 0]
  var eventScheduledWakeup = -1
  var dispatchEnabled = true
  // When inside a callback, delays are "paused", and rechecked after the
  // callback returns.
  var pausedDelays = {}
  // { beginFunc, endFunc, timeoutFunc } for each wait type. It isn't cleared:
  // __KernelMemoryInit() registers VPL and FPL before __KernelThreadingInit().
  var waitTypeFuncs = []
  // Set when an exit callback dispatch is in flight, cleared when it returns.
  var g_exitCallbackPending = false
  // Set by sceKernelStartThread when the new thread outranks the caller, for
  // the reschedule right after it. The firmware hands the CPU straight to the
  // new thread, even when a thread of better priority is ready but hasn't been
  // dispatched (see tests/threads/threads/termsuspended).
  var g_startThreadHandoff = 0
  // Set while a returning mipscall's after-action runs, which may queue the
  // next callback.
  var g_inMipsCallReturn = false
  //////////////////////////////////////////////////////////////////////////
  // STATE END
  //////////////////////////////////////////////////////////////////////////

  function kthread_get(uid) {
    return kernelObjects.Get(uid, SCE_KERNEL_TMID_Thread)
  }

  function kthread_getCallback(uid) {
    return kernelObjects.Get(uid, SCE_KERNEL_TMID_Callback)
  }

  function __GetCurrentThread() {
    return currentThreadPtr
  }

  function __SetCurrentThread(thread, threadID) {
    currentThread = threadID
    currentThreadPtr = thread
  }

  function __KernelForgetCurrentThread() {
    __SetCurrentThread(null, 0)
  }

  function __KernelCallbackReturnAddress() {
    return cbReturnHackAddr
  }

  function __KernelInterruptReturnAddress() {
    return intReturnHackAddr
  }

  function HLEMipsCallReturnAddress() {
    return hleReturnHackAddr
  }

  function __KernelMipsCallReturnAddress() {
    return hleReturnHackAddr
  }

  function __KernelDelayBeginCallback(threadID, prevCallbackId) {
    var waitID = __KernelGetWaitID(threadID, WAITTYPE_DELAY)
    if (waitID === threadID) {
      // Most waits need to keep track of waiting threads, delays don't. Use a
      // fake list.
      HLEKernel_WaitBeginCallbackList(
        threadID,
        prevCallbackId,
        eventScheduledWakeup,
        [],
        pausedDelays,
        true,
        false
      )
    } else {
      WARN_LOG(
        "sceKernel",
        "sceKernelDelayThreadCB: beginning callback with bad wait?"
      )
    }
  }

  function __KernelDelayEndCallback(threadID, prevCallbackId) {
    var pauseKey = prevCallbackId === 0 ? threadID : prevCallbackId
    var delayDeadline = pausedDelays[pauseKey]
    var cyclesLeft
    if (delayDeadline === undefined) {
      // This probably should not happen.
      WARN_LOG("sceKernel", "sceKernelDelayThreadCB: cannot find delay deadline")
      __KernelResumeThreadFromWait(threadID, 0)
      return
    }
    delete pausedDelays[pauseKey]

    cyclesLeft = delayDeadline - CoreTiming_GetTicks()
    if (cyclesLeft < 0) {
      __KernelResumeThreadFromWait(threadID, 0)
    } else {
      CoreTiming_ScheduleEvent(
        cyclesLeft,
        eventScheduledWakeup,
        __KernelGetCurThread()
      )
    }
  }

  function __KernelSleepBeginCallback() {
    DEBUG_LOG(
      "sceKernel",
      "sceKernelSleepThreadCB: Suspending sleep for callback"
    )
  }

  function __KernelSleepEndCallback(threadID) {
    var thread = kthread_get(threadID)
    if (!thread) {
      // This probably should not happen.
      WARN_LOG("sceKernel", "sceKernelSleepThreadCB: thread deleted?")
      return
    }
    if (thread.nt.wakeupCount > 0) {
      thread.nt.wakeupCount--
      __KernelResumeThreadFromWait(threadID, 0)
    }
  }

  function __KernelThreadEndBeginCallback(threadID, prevCallbackId) {
    var result = HLEKernel_WaitBeginCallback(
      SCE_KERNEL_TMID_Thread,
      WAITTYPE_THREADEND,
      threadID,
      prevCallbackId
    )
    if (result === HLEKernel_WAIT_CB_BAD_WAIT_ID) {
      WARN_LOG(
        "sceKernel",
        "sceKernelWaitThreadEndCB: beginning callback with bad wait id?"
      )
    }
  }

  function __KernelCheckResumeThreadEnd(t, waitingThreadID) {
    var timeoutPtr
    var cyclesLeft
    if (!HLEKernel_VerifyWait(waitingThreadID, WAITTYPE_THREADEND, t.uid)) {
      return true
    }
    if (t.nt.status === THREADSTATUS_DORMANT) {
      timeoutPtr = __KernelGetWaitTimeoutPtr(waitingThreadID)
      kthread_endTimeout(waitingThreadID, timeoutPtr)
      cyclesLeft = t.nt.exitStatus
      __KernelResumeThreadFromWait(waitingThreadID, cyclesLeft)
      return true
    }
    return false
  }

  // Unlike HLEKernel_WriteRemainingTimeout, it unschedules even without a
  // timeout ptr.
  function kthread_endTimeout(threadID, timeoutPtr) {
    var cyclesLeft =
      CoreTiming_UnscheduleEvent(eventWaitTimeout, threadID) -
      usToCycles(WAIT_TIMEOUT_LATENCY_US)
    if (timeoutPtr !== 0) {
      Memory_Write_U32(cyclesToUs(cyclesLeft < 0 ? 0 : cyclesLeft), timeoutPtr)
    }
  }

  function __KernelThreadEndEndCallback(threadID, prevCallbackId) {
    HLEKernel_WaitEndCallback(
      SCE_KERNEL_TMID_Thread,
      WAITTYPE_THREADEND,
      threadID,
      prevCallbackId,
      __KernelCheckResumeThreadEnd
    )
  }

  function __KernelSetThreadRA(threadID, nid) {
    var thread
    if (nid >>> 0 !== NID_MODULERETURN >>> 0) {
      ERROR_LOG("sceKernel", "__KernelSetThreadRA(): invalid RA address")
      return -1
    }
    if (threadID === currentThread) {
      R[MIPS_REG_RA] = moduleReturnHackAddr
    } else {
      thread = kthread_get(threadID)
      if (!thread) {
        return SCE_KERNEL_ERROR_UNKNOWN_THID
      }
      thread.context.r[MIPS_REG_RA] = moduleReturnHackAddr
    }
    return 0
  }

  function __KernelThreadingInit() {
    var blockSize = 4 * 4 + 6 * 8
    var pos
    var t

    g_chanceAccumulator = 50
    dispatchEnabled = true
    // Don't clear waitTypeFuncs here: __KernelMemoryInit() registers VPL and
    // FPL before this runs.
    __SetCurrentThread(null, 0)
    readyCallbacksCount = 0
    lastContextSwitchUs = 0
    g_startThreadHandoff = 0
    g_inMipsCallReturn = false
    idleThreadHackAddr = kernelMemory.Alloc(blockSize, false, "threadrethack")

    // Yeah, this is straight out of JPCSP, I should be ashamed.
    pos = idleThreadHackAddr
    Memory_Write_U32(MIPS_MAKE_LUI(MIPS_REG_RA, 0x0800), pos)
    Memory_Write_U32(MIPS_MAKE_JR_RA(), pos + 4)
    Memory_Write_U32(GetSyscallOp("FakeSysCalls", NID_IDLE), pos + 8)
    Memory_Write_U32(MIPS_MAKE_BREAK(0), pos + 12)
    pos += 16
    threadReturnHackAddr = pos
    WriteHLESyscall("FakeSysCalls", NID_THREADRETURN, pos)
    cbReturnHackAddr = pos + 8
    WriteHLESyscall("FakeSysCalls", NID_CALLBACKRETURN, pos + 8)
    intReturnHackAddr = pos + 16
    WriteHLESyscall("FakeSysCalls", NID_INTERRUPTRETURN, pos + 16)
    extendReturnHackAddr = pos + 24
    WriteHLESyscall("FakeSysCalls", NID_EXTENDRETURN, pos + 24)
    moduleReturnHackAddr = pos + 32
    WriteHLESyscall("FakeSysCalls", NID_MODULERETURN, pos + 32)
    hleReturnHackAddr = pos + 40
    WriteHLESyscall("FakeSysCalls", NID_HLECALLRETURN, pos + 40)
    // The memory may have held code that's already compiled.
    mips_InvalidateICacheRange(idleThreadHackAddr, blockSize)

    eventScheduledWakeup = CoreTiming_RegisterEvent(
      "ScheduledWakeup",
      hleScheduledWakeup
    )
    eventWaitTimeout = CoreTiming_RegisterEvent(
      "WaitTimeout",
      __KernelWaitTimeoutFired
    )
    eventBusySyscallDone = CoreTiming_RegisterEvent(
      "BusySyscallDone",
      __KernelBusySyscallDone
    )
    busySyscalls = []
    g_exitCallbackPending = false
    registeredExitCbId = 0

    // Create the two idle threads, as well. With the absolute minimal possible
    // priority. 4096 stack size - don't know what the right value is.
    t = __KernelCreateThreadObject(
      0,
      "idle0",
      idleThreadHackAddr,
      0x7f,
      4096,
      PSP_THREAD_ATTR_KERNEL
    )
    threadIdleID[0] = t.uid
    __KernelResetThread(t, 0)
    t = __KernelCreateThreadObject(
      0,
      "idle1",
      idleThreadHackAddr,
      0x7f,
      4096,
      PSP_THREAD_ATTR_KERNEL
    )
    threadIdleID[1] = t.uid
    __KernelResetThread(t, 0)
    // These idle threads are later started in LoadExec, which calls
    // __KernelStartIdleThreads below.

    __KernelListenThreadEnd(__KernelCancelWakeup)
    __KernelListenThreadEnd(__KernelCancelThreadEndTimeout)

    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_DELAY,
      __KernelDelayBeginCallback,
      __KernelDelayEndCallback
    )
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_SLEEP,
      __KernelSleepBeginCallback,
      __KernelSleepEndCallback
    )
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_THREADEND,
      __KernelThreadEndBeginCallback,
      __KernelThreadEndEndCallback,
      hleThreadEndTimeout
    )
  }

  // callback(threadID)
  function __KernelListenThreadEnd(callback) {
    threadEndListeners.push(callback)
  }

  function __KernelFireThreadEnd(threadID) {
    var i
    for (i = 0; i < threadEndListeners.length; i++) {
      threadEndListeners[i](threadID)
    }
  }

  function __KernelChangeReadyState(thread, threadID, ready) {
    var prio = thread.nt.currentPriority
    if (thread.nt.status & THREADSTATUS_READY) {
      if (!ready) {
        threadReadyQueue.remove(prio, threadID)
      }
    } else if (ready) {
      if (thread.nt.status & THREADSTATUS_RUNNING) {
        threadReadyQueue.push_front(prio, threadID)
      } else {
        threadReadyQueue.push_back(prio, threadID)
      }
      thread.nt.status = THREADSTATUS_READY
    }
  }

  function __KernelStartIdleThreads(moduleId) {
    var i
    var t
    for (i = 0; i < 2; i++) {
      t = kthread_get(threadIdleID[i])
      t.nt.gpreg = __KernelGetModuleGP(moduleId)
      t.context.r[MIPS_REG_GP] = t.nt.gpreg
      threadReadyQueue.prepare(t.nt.currentPriority)
      __KernelChangeReadyState(t, threadIdleID[i], true)
    }
  }

  function KernelValidateThreadTarget(pc) {
    if (!Memory_IsValidAddress(pc) || (pc & 3) !== 0) {
      Core_HLEError(
        "Jump to an invalid address: " + hex8(pc) + " from " + hex8(R[REG_PC])
      )
    }
  }

  // Switch to an idle / non-user thread, if not already on one.
  // Returns whether a switch occurred.
  function __KernelSwitchOffThread(reason) {
    var threadID = currentThread
    var current
    var t
    if (threadID !== threadIdleID[0] && threadID !== threadIdleID[1]) {
      current = currentThreadPtr
      if (current && current.isRunning()) {
        __KernelChangeReadyState(current, threadID, true)
      }
      // Idle 0 chosen entirely arbitrarily.
      t = kthread_get(threadIdleID[0])
      if (t) {
        hleSkipDeadbeef()
        __KernelSwitchContext(t, reason || "switch off thread")
        return true
      }
      ERROR_LOG("sceKernel", "Unable to switch to idle thread.")
    }
    return false
  }

  function __KernelSwitchToThread(threadID, reason) {
    var t
    var current
    if (currentThread !== threadIdleID[0] && currentThread !== threadIdleID[1]) {
      ERROR_LOG(
        "sceKernel",
        "__KernelSwitchToThread used when already on a thread."
      )
      return false
    }
    if (currentThread === threadID) {
      return false
    }
    t = kthread_get(threadID)
    if (!t) {
      // 0 means there was no current thread when the interrupt was taken.
      if (threadID !== 0) {
        ERROR_LOG(
          "sceKernel",
          "__KernelSwitchToThread: %x doesn't exist",
          threadID
        )
      }
      hleReSchedule("switch to deleted thread")
    } else if (t.isReady() || t.isRunning()) {
      current = currentThreadPtr
      if (current && current.isRunning()) {
        __KernelChangeReadyState(current, currentThread, true)
      }
      KernelValidateThreadTarget(t.context.r[REG_PC])
      __KernelSwitchContext(t, reason || "switch to thread")
      return true
    } else {
      hleReSchedule("switch to waiting thread")
    }
    return false
  }

  function __KernelIdle() {
    // Don't skip 0xDEADBEEF here, this is called directly bypassing
    // CallSyscall(). That means the hle flag would stick around until the next
    // call.
    CoreTiming_Idle()
    // We Advance within __KernelReSchedule(), so anything that has now happened
    // after idle will be triggered properly upon reschedule.
    __KernelReSchedule("idle")
  }

  function __KernelThreadingShutdown() {
    kernelMemory.Free(idleThreadHackAddr)
    threadqueue = []
    threadReadyQueue.clear()
    threadEndListeners = []
    mipsCalls.clear()
    threadReturnHackAddr = 0
    cbReturnHackAddr = 0
    hleReturnHackAddr = 0
    __SetCurrentThread(null, 0)
    intReturnHackAddr = 0
    pausedDelays = {}
    threadEventHandlers = {}
    pendingDeleteThreads = []
    busySyscalls = []
    g_exitCallbackPending = false
  }

  function __KernelThreadingSummary() {
    var t = currentThreadPtr
    return (
      "Cur thread: " +
      (t ? t.name : "(null)") +
      " (attr " +
      hex8(t ? t.nt.attr : 0) +
      ")"
    )
  }

  function __KernelGetThreadName(threadID) {
    var t = kthread_get(threadID)
    return t ? t.nt.name : "ERROR"
  }

  function KernelIsThreadDormant(threadID) {
    var t = kthread_get(threadID)
    return (
      t !== null &&
      (t.nt.status & (THREADSTATUS_DEAD | THREADSTATUS_DORMANT)) !== 0
    )
  }

  function KernelIsThreadWaiting(threadID) {
    var t = kthread_get(threadID)
    return t !== null && (t.nt.status & THREADSTATUS_WAITSUSPEND) !== 0
  }

  // The next four return 0 when the thread does not exist.
  function __KernelGetWaitValue(threadID) {
    var t = kthread_get(threadID)
    return t ? t.waitInfo.waitValue : 0
  }

  function __KernelGetWaitTimeoutPtr(threadID) {
    var t = kthread_get(threadID)
    return t ? t.waitInfo.timeoutPtr : 0
  }

  // 0 when it is not waiting on that type.
  function __KernelGetWaitID(threadID, type) {
    var t = kthread_get(threadID)
    return t && t.nt.waitType === type ? t.nt.waitID : 0
  }

  function __KernelGetCurrentCallbackID(threadID) {
    var t = kthread_get(threadID)
    return t ? t.currentCallbackId : 0
  }

  var kthread_struct = new Uint8Array(NATIVETHREAD_SIZE)
  var kthread_struct32 = new Int32Array(kthread_struct.buffer)

  // Puts the bytes of NativeThread in kthread_struct.
  function kthread_packNativeThread(nt) {
    var name = utf8Encode(nt.name)
    var w = kthread_struct32
    var i
    w[0] = nt.nativeSize
    for (i = 0; i < 32; i++) {
      kthread_struct[4 + i] = i < 31 && i < name.length ? name[i] : 0
    }
    w[9] = nt.attr
    w[10] = nt.status
    w[11] = nt.entrypoint
    w[12] = nt.initialStack
    w[13] = nt.stackSize
    w[14] = nt.gpreg
    w[15] = nt.initialPriority
    w[16] = nt.currentPriority
    w[17] = nt.waitType
    w[18] = nt.waitID
    w[19] = nt.wakeupCount
    w[20] = nt.exitStatus
    w[21] = lo32(nt.runForClocks)
    w[22] = hi32(nt.runForClocks)
    w[23] = nt.numInterruptPreempts
    w[24] = nt.numThreadPreempts
    w[25] = nt.numReleases
  }

  function sceKernelReferThreadStatus(threadID, statusPtr) {
    var THREADINFO_SIZE = 104
    var THREADINFO_SIZE_AFTER_260 = 108
    var t
    var wantedSize
    var sz

    if (threadID === 0) {
      threadID = __KernelGetCurThread()
    }
    t = kthread_get(threadID)
    if (!t) {
      hleEatCycles(700)
      hleReSchedule("refer thread status")
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (!Memory_IsValid4AlignedAddress(statusPtr)) {
      Core_HLEError(
        "sceKernelReferThreadStatus: bad address " + hex8(statusPtr)
      )
      return 0
    }
    wantedSize = Memory_Read_U32(statusPtr) >>> 0

    if (sceKernelGetCompiledSdkVersion() > 0x02060010) {
      if (wantedSize > THREADINFO_SIZE_AFTER_260) {
        hleEatCycles(1200)
        hleReSchedule("refer thread status")
        return SCE_KERNEL_ERROR_ILLEGAL_SIZE
      }
      t.nt.nativeSize = THREADINFO_SIZE_AFTER_260
    } else {
      t.nt.nativeSize = THREADINFO_SIZE
    }
    sz = Math.min(wantedSize, NATIVETHREAD_SIZE)
    if (sz !== 0) {
      kthread_packNativeThread(t.nt)
      Memory_MemcpyFrom(statusPtr, kthread_struct.subarray(0, sz))
    }
    if (
      wantedSize > NATIVETHREAD_SIZE &&
      t.nt.nativeSize === THREADINFO_SIZE_AFTER_260
    ) {
      Memory_Memset(
        statusPtr + NATIVETHREAD_SIZE,
        0,
        wantedSize - NATIVETHREAD_SIZE
      )
    }

    hleEatCycles(1400)
    hleReSchedule("refer thread status")
    return 0
  }

  // Thanks JPCSP
  function sceKernelReferThreadRunStatus(threadID, statusPtr) {
    var t
    if (threadID === 0) {
      threadID = __KernelGetCurThread()
    }
    t = kthread_get(threadID)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (!Memory_IsValidRange(statusPtr, 44)) {
      return -1
    }
    Memory_Write_U32(44, statusPtr)
    Memory_Write_U32(t.nt.status, statusPtr + 4)
    Memory_Write_U32(t.nt.currentPriority, statusPtr + 8)
    Memory_Write_U32(t.nt.waitType, statusPtr + 12)
    Memory_Write_U32(t.nt.waitID, statusPtr + 16)
    Memory_Write_U32(t.nt.wakeupCount, statusPtr + 20)
    Memory_Write_U64(t.nt.runForClocks, statusPtr + 24)
    Memory_Write_U32(t.nt.numInterruptPreempts, statusPtr + 32)
    Memory_Write_U32(t.nt.numThreadPreempts, statusPtr + 36)
    Memory_Write_U32(t.nt.numReleases, statusPtr + 40)
    return 0
  }

  function __KernelGetThreadExitStatus(threadID) {
    var t = kthread_get(threadID)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    // __KernelResetThread and __KernelCreateThread set exitStatus in case it's
    // DORMANT.
    if (t.nt.status === THREADSTATUS_DORMANT) {
      return t.nt.exitStatus
    }
    return SCE_KERNEL_ERROR_NOT_DORMANT
  }

  function sceKernelGetThreadExitStatus(threadID) {
    var status = __KernelGetThreadExitStatus(threadID)
    // Seems this is called in a tight-ish loop, maybe awaiting an interrupt.
    hleEatCycles(330)
    return status
  }

  function sceKernelGetThreadmanIdType(uid) {
    var obj = kernelObjects.GetAny(uid)
    if (obj && obj.type < 0x1000) {
      return obj.type
    }
    // This means a partition memory block or module, etc.
    return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
  }

  function __ThreadmanIdListIsSleeping(t) {
    return t.isWaitingFor(WAITTYPE_SLEEP, 0)
  }

  function __ThreadmanIdListIsDelayed(t) {
    return t.isWaitingFor(WAITTYPE_DELAY, t.uid)
  }

  function __ThreadmanIdListIsSuspended(t) {
    return t.isSuspended()
  }

  function __ThreadmanIdListIsDormant(t) {
    return t.isStopped()
  }

  function sceKernelGetThreadmanIdList(type, readBufPtr, readBufSize, idCountPtr) {
    var total = 0
    var checkFunc
    var i
    var t
    if (readBufSize >= 0x8000000) {
      // Not exact, it's probably if the sum ends up negative or something.
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    if (!Memory_IsValidAddress(readBufPtr) && readBufSize > 0) {
      // Crashes on a PSP.
      return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }

    if (type > 0 && type <= SCE_KERNEL_TMID_Tlspl) {
      kernelObjects.Iterate(type, function (obj) {
        if (total < readBufSize) {
          Memory_Write_U32(obj.uid, readBufPtr + total * 4)
        }
        total++
      })
    } else if (
      type >= SCE_KERNEL_TMID_SleepThread &&
      type <= SCE_KERNEL_TMID_DormantThread
    ) {
      checkFunc =
        type === SCE_KERNEL_TMID_SleepThread
          ? __ThreadmanIdListIsSleeping
          : type === SCE_KERNEL_TMID_DelayThread
          ? __ThreadmanIdListIsDelayed
          : type === SCE_KERNEL_TMID_SuspendThread
          ? __ThreadmanIdListIsSuspended
          : __ThreadmanIdListIsDormant
      for (i = 0; i < threadqueue.length; i++) {
        t = kthread_get(threadqueue[i])
        if (t && checkFunc(t)) {
          if (total < readBufSize) {
            Memory_Write_U32(threadqueue[i], readBufPtr + total * 4)
          }
          total++
        }
      }
    } else {
      return SCE_KERNEL_ERROR_ILLEGAL_TYPE
    }

    if (Memory_IsValidAddress(idCountPtr)) {
      Memory_Write_U32(total, idCountPtr)
    }
    return total > readBufSize ? readBufSize : total
  }

  // Saves the current CPU context
  function __KernelSaveContext(ctx, vfpuEnabled) {
    ctx.r.set(R)
    ctx.f.set(FI)
    if (vfpuEnabled) {
      ctx.v.set(VI)
      ctx.vfpuCtrl.set(VFPU_CTRL)
    }
  }

  // Loads a CPU context
  function __KernelLoadContext(ctx, vfpuEnabled) {
    var pc = ctx.r[REG_PC]
    R.set(ctx.r)
    FI.set(ctx.f)
    if (vfpuEnabled) {
      VI.set(ctx.v)
      VFPU_CTRL.set(ctx.vfpuCtrl)
    }
    KernelValidateThreadTarget(pc)
    // Reset the llBit, the other thread may have touched memory.
    R[REG_LLBIT] = 0
  }

  // retval may be a Number above 32 bits: then it sets v0 and v1.
  function __KernelResumeThreadFromWait(threadID, retval) {
    var t = kthread_get(threadID)
    if (t) {
      t.resumeFromWait()
      t.setReturnValue(retval)
      return 0
    }
    ERROR_LOG(
      "sceKernel",
      "__KernelResumeThreadFromWait(%d): bad thread",
      threadID
    )
    return SCE_KERNEL_ERROR_UNKNOWN_THID
  }

  // makes the current thread wait for an event
  function __KernelWaitCurThread(
    type,
    waitID,
    waitValue,
    timeoutPtr,
    processCallbacks,
    reason
  ) {
    var thread = currentThreadPtr
    if (!dispatchEnabled) {
      WARN_LOG("sceKernel", "Ignoring wait, dispatching disabled...")
      return
    }
    thread.nt.waitID = waitID
    thread.nt.waitType = type
    thread.hasWaited = true
    __KernelChangeThreadState(
      thread,
      THREADSTATUS_WAIT | (thread.nt.status & THREADSTATUS_SUSPEND)
    )
    thread.nt.numReleases++
    thread.waitInfo.waitValue = waitValue
    thread.waitInfo.timeoutPtr = timeoutPtr
    hleReSchedule(processCallbacks, reason || "started wait")
  }

  function __KernelWaitCallbacksCurThread(type, waitID, waitValue, timeoutPtr) {
    var thread = currentThreadPtr
    if (!dispatchEnabled) {
      WARN_LOG("sceKernel", "Ignoring wait, dispatching disabled...")
      return
    }
    thread.nt.waitID = waitID
    thread.nt.waitType = type
    __KernelChangeThreadState(
      thread,
      THREADSTATUS_WAIT | (thread.nt.status & THREADSTATUS_SUSPEND)
    )
    thread.nt.numReleases++
    thread.waitInfo.waitValue = waitValue
    thread.waitInfo.timeoutPtr = timeoutPtr

    __KernelForceCallbacks()
  }

  function hleScheduledWakeup(threadID) {
    if (__KernelGetWaitID(threadID, WAITTYPE_DELAY) === threadID) {
      __KernelResumeThreadFromWait(threadID, 0)
      __KernelReSchedule("thread delay finished")
    }
  }

  function __KernelScheduleWakeup(threadID, usFromNow) {
    CoreTiming_ScheduleEvent(
      usToCycles(usFromNow),
      eventScheduledWakeup,
      threadID
    )
  }

  function __KernelCancelWakeup(threadID) {
    CoreTiming_UnscheduleEvent(eventScheduledWakeup, threadID)
  }

  // On hardware these outcomes depend on the phase of the clock. We go with the
  // likelier one, except that always taking a likely-but-not-certain one could
  // lock a polling loop into never yielding. Those are true for the given share
  // of calls, spread evenly: 60 is true three times in five.
  function __KernelChance(percent) {
    if (percent < 50) {
      return false
    } else if (percent >= 100) {
      return true
    }
    g_chanceAccumulator += percent
    if (g_chanceAccumulator >= 100) {
      g_chanceAccumulator -= 100
      return true
    }
    return false
  }

  // How a wait's timeout plays out on hardware (pspautotests
  // threads/scheduling/waittimeouts). The deadline is taken, and the alarm set
  // up a moment later. If the deadline has passed by then, the wait fails with
  // SCE_KERNEL_ERROR_WAIT_TIMEOUT at once, without giving up the CPU or writing
  // the timeout back. For most calls that happens about 85% of the time for
  // 0us, half the time for 1us, 15% for 2us and never from 3us on (the
  // defaults of the parameters, 85 and 35). Longer ones end
  // max(timeout, 205us) plus about 35us after the call.
  function __KernelWaitTimesOutAtOnce(timeoutPtr, basePercent, stepPercent) {
    var micro
    if (!Memory_IsValid4AlignedAddress(timeoutPtr)) {
      return false
    }
    micro = Math.min(Memory_Read_U32(timeoutPtr) >>> 0, 100)
    return __KernelChance(
      (basePercent === undefined ? 85 : basePercent) -
        micro * (stepPercent === undefined ? 35 : stepPercent)
    )
  }

  function __KernelWaitTimeoutUs(micro) {
    return (
      Math.max(micro, 205) + WAIT_TIMEOUT_DEADLINE_US + WAIT_TIMEOUT_LATENCY_US
    )
  }

  function hleThreadEndTimeout(threadID) {
    HLEKernel_WaitExecTimeout(
      SCE_KERNEL_TMID_Thread,
      WAITTYPE_THREADEND,
      threadID
    )
  }

  // One event times out every kernel object wait (the thread only has one wait
  // at a time), and hands over to the timeout function registered for the
  // thread's wait type.
  function __KernelWaitTimeoutFired(threadID, cyclesLate) {
    var thread = kthread_get(threadID)
    var funcs
    if (!thread) {
      return
    }
    funcs = waitTypeFuncs[thread.nt.waitType]
    if (funcs && funcs.timeoutFunc) {
      funcs.timeoutFunc(threadID, cyclesLate)
    }
  }

  function __KernelWaitTimeoutEvent() {
    return eventWaitTimeout
  }

  // Schedules the timeout for a wait about to start, if timeoutPtr (0 or valid)
  // gives one.
  function __KernelScheduleWaitTimeout(threadID, timeoutPtr) {
    var micro
    if (timeoutPtr === 0) {
      return
    }
    micro = Memory_Read_U32(timeoutPtr) >>> 0
    CoreTiming_ScheduleEvent(
      usToCycles(__KernelWaitTimeoutUs(micro)),
      eventWaitTimeout,
      threadID
    )
  }

  // Starts a wait on a kernel object, with the timeout the hardware would use.
  function __KernelWaitCurThreadWithTimeout(
    type,
    waitID,
    waitValue,
    timeoutPtr,
    processCallbacks,
    reason
  ) {
    __KernelScheduleWaitTimeout(__KernelGetCurThread(), timeoutPtr)
    __KernelWaitCurThread(
      type,
      waitID,
      waitValue,
      timeoutPtr,
      processCallbacks,
      reason
    )
  }

  function __KernelCancelThreadEndTimeout(threadID) {
    CoreTiming_UnscheduleEvent(eventWaitTimeout, threadID)
  }

  function __KernelRemoveFromThreadQueue(threadID) {
    var prio = __KernelGetThreadPrio(threadID)
    if (prio !== 0) {
      threadReadyQueue.remove(prio, threadID)
    }
    HLEKernel_RemoveWaitingThread(threadqueue, threadID)
  }

  function __KernelStopThread(threadID, exitStatus, reason) {
    var t = kthread_get(threadID)
    var waiting
    var timeoutPtr
    var i
    if (!t) {
      ERROR_LOG(
        "sceKernel",
        "__KernelStopThread: thread %d does not exist (%s)",
        threadID,
        reason
      )
      return
    }
    __KernelChangeReadyState(t, threadID, false)
    t.nt.exitStatus = exitStatus | 0
    t.nt.status = THREADSTATUS_DORMANT
    __KernelFireThreadEnd(threadID)
    for (i = 0; i < t.waitingThreads.length; i++) {
      waiting = t.waitingThreads[i]
      timeoutPtr = __KernelGetWaitTimeoutPtr(waiting)
      if (HLEKernel_VerifyWait(waiting, WAITTYPE_THREADEND, threadID)) {
        kthread_endTimeout(waiting, timeoutPtr)
        HLEKernel_ResumeFromWait(
          waiting,
          WAITTYPE_THREADEND,
          threadID,
          exitStatus | 0
        )
      }
    }
    t.waitingThreads = []

    // Stopped threads are never waiting.
    t.nt.waitType = WAITTYPE_NONE
    t.nt.waitID = 0
  }

  function __KernelDeleteThread(threadID, exitStatus, reason) {
    var t
    var i
    var callback
    __KernelStopThread(threadID, exitStatus, reason)
    __KernelRemoveFromThreadQueue(threadID)

    if (currentThread === threadID) {
      __SetCurrentThread(null, 0)
    }

    t = kthread_get(threadID)
    if (!t) {
      R[MIPS_REG_V0] = SCE_KERNEL_ERROR_UNKNOWN_THID
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    for (i = 0; i < t.callbacks.length; i++) {
      callback = kthread_getCallback(t.callbacks[i])
      if (callback && callback.nc.notifyCount !== 0) {
        readyCallbacksCount--
      }
    }
    t.Cleanup()

    // Before triggering, set v0.  It'll be restored if one is called.
    R[MIPS_REG_V0] = 0
    t.nt.status = THREADSTATUS_DEAD

    if (
      __KernelThreadTriggerEvent(
        (t.nt.attr & PSP_THREAD_ATTR_KERNEL) !== 0,
        threadID,
        THREADEVENT_DELETE
      )
    ) {
      // Don't delete it yet.  We'll delete later.
      pendingDeleteThreads.push(threadID)
    } else {
      kernelObjects.Destroy(threadID, SCE_KERNEL_TMID_Thread)
    }
    return 0
  }

  // A syscall that keeps the CPU busy for a long time, like
  // sceKernelCreateThread filling a big stack. The kernel runs it with
  // interrupts on, so a better thread that wakes meanwhile preempts it, and the
  // time that thread takes doesn't count towards the syscall. Worse threads
  // don't get a look in (tests/threads/scheduling/preemptsyscall). Modelled as
  // a wait that only an idle thread may stand in for, whose countdown only runs
  // while one does. hleDelayResult waits with id 1.
  var BUSY_SYSCALL_WAIT_ID = 2

  function __KernelIsIdleThread(threadID) {
    return threadID === threadIdleID[0] || threadID === threadIdleID[1]
  }

  // Also drops entries for threads that stopped waiting (terminated, say.)
  function __KernelBestBusyThread() {
    var best = null
    var i = 0
    var t
    while (i < busySyscalls.length) {
      t = kthread_get(busySyscalls[i].threadID)
      if (!t || !t.isWaitingFor(WAITTYPE_HLEDELAY, BUSY_SYSCALL_WAIT_ID)) {
        if (busySyscalls[i].counting) {
          CoreTiming_UnscheduleEvent(
            eventBusySyscallDone,
            busySyscalls[i].threadID
          )
        }
        busySyscalls.splice(i, 1)
        continue
      }
      if (!best || t.nt.currentPriority < best.nt.currentPriority) {
        best = t
      }
      i++
    }
    return best
  }

  // The best busy syscall makes progress only while an idle thread stands in
  // for it.
  function __KernelUpdateBusySyscalls(target) {
    var best
    var idleStandsIn
    var shouldCount
    var busy
    var left
    var i
    if (busySyscalls.length === 0) {
      return
    }
    best = __KernelBestBusyThread()
    idleStandsIn = target !== null && __KernelIsIdleThread(target.uid)
    for (i = 0; i < busySyscalls.length; i++) {
      busy = busySyscalls[i]
      shouldCount = idleStandsIn && best !== null && busy.threadID === best.uid
      if (shouldCount && !busy.counting) {
        CoreTiming_ScheduleEvent(
          busy.remainingCycles,
          eventBusySyscallDone,
          busy.threadID
        )
        busy.counting = true
      } else if (!shouldCount && busy.counting) {
        left = CoreTiming_UnscheduleEvent(eventBusySyscallDone, busy.threadID)
        busy.remainingCycles = left > 0 ? left : 0
        busy.counting = false
      }
    }
  }

  function __KernelBusySyscallDone(threadID) {
    var i
    var t
    for (i = 0; i < busySyscalls.length; i++) {
      if (busySyscalls[i].threadID === threadID) {
        busySyscalls.splice(i, 1)
        break
      }
    }
    t = kthread_get(threadID)
    if (t && t.isWaitingFor(WAITTYPE_HLEDELAY, BUSY_SYSCALL_WAIT_ID)) {
      __KernelResumeThreadFromWait(threadID, t.waitInfo.waitValue)
      // It never gave up the CPU, so it goes back ahead of threads of the same
      // priority.
      if (t.nt.status === THREADSTATUS_READY) {
        threadReadyQueue.remove(t.nt.currentPriority, threadID)
        threadReadyQueue.push_front(t.nt.currentPriority, threadID)
      }
      __KernelReSchedule("busy syscall done")
    }
  }

  // For a syscall that keeps the CPU busy for a long time. The caller gets the
  // result after the given cycles, but better threads that wake meanwhile run
  // first, and worse ones don't run.
  function __KernelBusyDelayResult(result, cycles, reason) {
    if (cycles <= 0 || !__KernelIsDispatchEnabled() || __IsInInterrupt()) {
      hleEatCycles(cycles)
      return result
    }
    busySyscalls.push({
      threadID: __KernelGetCurThread(),
      remainingCycles: cycles,
      counting: false,
    })
    __KernelWaitCurThread(
      WAITTYPE_HLEDELAY,
      BUSY_SYSCALL_WAIT_ID,
      result,
      0,
      false,
      reason
    )
    return result
  }

  // Returns null if the current thread is fine.
  function __KernelNextThread() {
    var bestThread
    // If the current thread is running, it's a valid candidate.
    var cur = currentThreadPtr
    var curRunning =
      cur !== null && (cur.nt.status & THREADSTATUS_RUNNING) !== 0
    // A busy syscall keeps the CPU unless something better wants it. An idle
    // thread stands in.
    var busy = busySyscalls.length === 0 ? null : __KernelBestBusyThread()
    var busyPriority
    var bestReadyThread
    var readyOutranks
    var curOutranks
    var idle
    var i
    if (busy) {
      busyPriority = busy.nt.currentPriority
      bestThread = threadReadyQueue.peek_first()
      bestReadyThread = bestThread !== 0 ? kthread_get(bestThread) : null
      readyOutranks =
        bestReadyThread !== null &&
        bestReadyThread.nt.currentPriority < busyPriority
      curOutranks =
        curRunning &&
        !__KernelIsIdleThread(currentThread) &&
        cur.nt.currentPriority < busyPriority
      if (!readyOutranks && !curOutranks) {
        if (curRunning && __KernelIsIdleThread(currentThread)) {
          return null
        }
        for (i = 0; i < 2; i++) {
          idle = kthread_get(threadIdleID[i])
          if (idle && idle.nt.status === THREADSTATUS_READY) {
            threadReadyQueue.remove(idle.nt.currentPriority, threadIdleID[i])
            if (curRunning) {
              __KernelChangeReadyState(cur, currentThread, true)
            }
            return idle
          }
        }
      }
    }

    if (curRunning) {
      bestThread = threadReadyQueue.pop_first_better(cur.nt.currentPriority)
      if (bestThread !== 0) {
        __KernelChangeReadyState(cur, currentThread, true)
      }
    } else {
      bestThread = threadReadyQueue.pop_first()
      if (bestThread === 0) {
        // Zoinks.  No thread?  Let's try to get back on track, if possible.
        ERROR_LOG(
          "sceKernel",
          "Failed to reschedule: out of threads on queue"
        )
        bestThread = threadIdleID[1]
      }
    }
    return bestThread !== 0 ? kthread_get(bestThread) : null
  }

  function kthread_reSchedule(reason) {
    var handoff = g_startThreadHandoff
    var started
    var nextThread
    g_startThreadHandoff = 0

    // First, let's check if there are any pending callbacks to trigger.
    if (readyCallbacksCount !== 0) {
      __KernelCheckCallbacks()
    }

    // Execute any pending events while we're doing scheduling.
    CoreTiming_Advance()
    if (__IsInInterrupt() || !__KernelIsDispatchEnabled()) {
      // Threads don't get changed within interrupts or while dispatch is
      // disabled.
      return
    }

    if (handoff !== 0) {
      started = kthread_get(handoff)
      if (started && started.nt.status === THREADSTATUS_READY) {
        threadReadyQueue.remove(started.nt.currentPriority, handoff)
        __KernelSwitchContext(started, reason)
        return
      }
    }

    nextThread = __KernelNextThread()
    if (nextThread) {
      __KernelSwitchContext(nextThread, reason)
    }
    // Otherwise, no need to switch.
  }

  // __KernelReSchedule(reason) or __KernelReSchedule(doCallbacks, reason)
  function __KernelReSchedule(doCallbacks, reason) {
    var thread
    if (reason === undefined) {
      kthread_reSchedule(doCallbacks)
      return
    }
    thread = currentThreadPtr
    if (doCallbacks && thread !== null) {
      thread.isProcessingCallbacks = true
    }
    kthread_reSchedule(reason)
    if (
      doCallbacks &&
      thread !== null &&
      thread.uid === currentThread &&
      thread.isRunning()
    ) {
      thread.isProcessingCallbacks = false
    }
  }

  function sceKernelCheckThreadStack() {
    var t = kthread_get(__KernelGetCurThread())
    if (t) {
      return Math.abs((R[MIPS_REG_SP] >>> 0) - t.currentStack.start)
    }
    ERROR_LOG("sceKernel", "sceKernelCheckThreadStack() - not on thread")
    return -1
  }

  function __KernelResetThread(t, lowestPriority) {
    t.context.reset()
    t.context.r[REG_PC] = t.nt.entrypoint

    // If the thread would be better than lowestPriority, reset to its initial.
    // Yes, kinda odd...
    if (t.nt.currentPriority < lowestPriority) {
      t.nt.currentPriority = t.nt.initialPriority
    }

    t.nt.waitType = WAITTYPE_NONE
    t.nt.waitID = 0
    t.waitInfo.waitValue = 0
    t.waitInfo.timeoutPtr = 0

    t.nt.exitStatus = SCE_KERNEL_ERROR_NOT_DORMANT
    t.isProcessingCallbacks = false
    t.hasWaited = false
    t.currentCallbackId = 0
    t.currentMipscallId = 0
    t.pendingMipsCalls = []

    // This will be overwritten when starting the thread, but let's point it
    // somewhere useful.
    t.context.r[MIPS_REG_RA] = threadReturnHackAddr
    // TODO: Not sure if it's reset here, but this makes sense.
    t.context.r[MIPS_REG_GP] = t.nt.gpreg
    t.FillStack()

    if (t.waitingThreads.length !== 0) {
      ERROR_LOG("sceKernel", "Resetting thread with threads waiting on end?")
    }
  }

  // Returns the thread: its uid is the id the C++ one gives back.
  function __KernelCreateThreadObject(
    moduleId,
    name,
    entryPoint,
    priority,
    stacksize,
    attr,
    stackAllocator
  ) {
    var t = new PSPThread(name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH))
    var id = kernelObjects.Create(t)

    threadqueue.push(id)
    threadReadyQueue.prepare(priority)

    t.nt.entrypoint = entryPoint
    // TODO: I have no idea what this value is but the PSP firmware seems to add
    // it on create.
    t.nt.attr = attr | 0xff
    t.nt.initialPriority = priority
    t.nt.currentPriority = priority
    t.nt.stackSize = stacksize
    t.nt.status = THREADSTATUS_DORMANT
    t.nt.exitStatus = SCE_KERNEL_ERROR_DORMANT
    // sceKernelStartThread will take care of this when there is no module.
    t.nt.gpreg = moduleId ? __KernelGetModuleGP(moduleId) : 0
    t.moduleId = moduleId

    t.AllocateStack(stacksize, stackAllocator) // can change the stacksize!
    return t
  }

  // argp is the bytes of the arguments (a Uint8Array), a string, or null.
  function __KernelSetupRootThread(moduleID, args, argp, prio, stacksize, attr) {
    var thread = __KernelCreateThreadObject(
      moduleID,
      "root",
      R[REG_PC],
      prio,
      stacksize,
      attr
    )
    var prevThread
    var location
    if (thread.currentStack.start === 0) {
      ERROR_LOG("sceKernel", "Unable to allocate stack for root thread.")
    }
    __KernelResetThread(thread, 0)

    prevThread = currentThreadPtr
    if (prevThread && prevThread.isRunning()) {
      __KernelChangeReadyState(prevThread, currentThread, true)
    }
    __SetCurrentThread(thread, thread.uid)
    thread.nt.status = THREADSTATUS_RUNNING // do not schedule

    KernelValidateThreadTarget(thread.context.r[REG_PC])

    __KernelLoadContext(thread.context, (attr & PSP_THREAD_ATTR_VFPU) !== 0)
    R[MIPS_REG_A0] = args
    R[MIPS_REG_SP] -= (args + 0xf) & ~0xf
    location = R[MIPS_REG_SP]
    R[MIPS_REG_A1] = location
    if (argp) {
      if (typeof argp === "string") {
        argp = utf8Encode(argp)
      }
      Memory_Memset(location, 0, args)
      Memory_MemcpyFrom(location, argp.subarray(0, args))
    }
    // Let's assume same as starting a new thread, 64 bytes for safety/kernel.
    R[MIPS_REG_SP] -= 64

    return thread.uid
  }

  function __KernelCreateThreadInternal(
    threadName,
    moduleID,
    entry,
    prio,
    stacksize,
    attr,
    stackAllocator
  ) {
    var newThread = __KernelCreateThreadObject(
      moduleID,
      threadName,
      entry,
      prio,
      stacksize,
      attr,
      stackAllocator
    )
    if (newThread.currentStack.start === 0) {
      return SCE_KERNEL_ERROR_NO_MEMORY
    }
    return newThread.uid
  }

  // busyCyclesOut, optional, is an object: the cost of filling the stack is
  // left in its value for the caller to take (see __KernelBusyDelayResult)
  // instead of being eaten here. stackAllocator, optional, picks the partition
  // for the stack; by default it follows the thread's attr.
  function __KernelCreateThread(
    threadName,
    moduleID,
    entry,
    prio,
    stacksize,
    attr,
    optionAddr,
    allowKernel,
    busyCyclesOut,
    stackAllocator
  ) {
    var minPrio
    var maxPrio
    var fillCycles
    var handled
    var id
    var i
    if (threadName === null || threadName === undefined) {
      ERROR_LOG("sceKernel", "__KernelCreateThread: NULL thread name")
      return SCE_KERNEL_ERROR_ERROR
    }
    for (i = 0; i < 4 && i < threadName.length; i++) {
      // JS: the surrogates come from a byte >= 0xf0, which is what it looks for.
      if (threadName.charCodeAt(i) >= 0xd800 && threadName.charCodeAt(i) < 0xe000) {
        // Smash Court Tennis gives us an unprintable thread name.
        threadName = "badThreadName"
        break
      }
    }

    if (stacksize >>> 0 < 0x200) {
      WARN_LOG("sceKernel", "bogus thread stack size %08x", stacksize)
      return SCE_KERNEL_ERROR_ILLEGAL_STACK_SIZE
    }
    // A kernel caller may also use 0x01-0x07 and 0x78-0x7E
    // (threads/threads/kernel/priority).
    minPrio = allowKernel ? 0x01 : 0x08
    maxPrio = allowKernel ? 0x7e : 0x77
    if (prio < minPrio || prio > maxPrio) {
      WARN_LOG("sceKernel", "bogus thread priority %08x", prio)
      return SCE_KERNEL_ERROR_ILLEGAL_PRIORITY
    }
    // The PSP firmware seems to allow NULL...?
    if (!Memory_IsValidAddress(entry) && entry !== 0) {
      ERROR_LOG("sceKernel", "invalid thread entry %08x", entry)
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }

    if ((attr & ~PSP_THREAD_ATTR_USER_MASK) !== 0 && !allowKernel) {
      WARN_LOG("sceKernel", "illegal thread attributes %08x", attr)
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }

    // TODO: Not sure what these values are, but they are removed from the attr
    // silently.
    attr &= ~PSP_THREAD_ATTR_USER_ERASE

    if ((attr & PSP_THREAD_ATTR_KERNEL) === 0) {
      if (allowKernel && (attr & PSP_THREAD_ATTR_USER) === 0) {
        attr |= PSP_THREAD_ATTR_KERNEL
      } else {
        attr |= PSP_THREAD_ATTR_USER
      }
    }

    id = __KernelCreateThreadInternal(
      threadName,
      moduleID,
      entry,
      prio,
      stacksize,
      attr,
      stackAllocator
    )
    if (id === SCE_KERNEL_ERROR_NO_MEMORY) {
      ERROR_LOG("sceKernel", "out of memory, %08x stack requested", stacksize)
      return SCE_KERNEL_ERROR_NO_MEMORY
    }

    // Creating a thread resumes dispatch automatically.  Probably can't create
    // without it.
    dispatchEnabled = true

    // Measured by tests/threads/scheduling/costs: about 150us, plus filling the
    // stack with 0xFF at around a cycle per byte - 1.3ms for a 256KB stack.
    fillCycles = 0
    if ((attr & PSP_THREAD_ATTR_NO_FILLSTACK) === 0 && stacksize > 0) {
      fillCycles = stacksize - Math.floor(stacksize / 64)
    }
    hleEatCycles(32000)
    // This won't schedule to the new thread, but it may to one woken from
    // eating cycles.
    hleReSchedule("thread created")

    // Before triggering, set v0, since we restore on return.
    R[MIPS_REG_V0] = id
    handled = __KernelThreadTriggerEvent(
      (attr & PSP_THREAD_ATTR_KERNEL) !== 0,
      id,
      THREADEVENT_CREATE
    )
    if (busyCyclesOut && !handled) {
      busyCyclesOut.value = fillCycles
    } else {
      // A handler is about to run as a call on this thread, so no busy wait
      // around it.
      hleEatCycles(fillCycles)
      if (busyCyclesOut) {
        busyCyclesOut.value = 0
      }
    }
    return id
  }

  function sceKernelCreateThread(
    threadName,
    entry,
    prio,
    stacksize,
    attr,
    optionAddr
  ) {
    var module = __KernelGetCurThreadModuleId()
    var allowKernel =
      KernelModuleIsKernelMode(module) ||
      hleIsKernelMode() ||
      (currentThreadPtr !== null &&
        (currentThreadPtr.nt.attr & PSP_THREAD_ATTR_KERNEL) !== 0)
    var busyCycles = { value: 0 }
    var retval = __KernelCreateThread(
      threadName,
      module,
      entry,
      prio,
      stacksize,
      attr,
      optionAddr,
      allowKernel,
      busyCycles
    )
    if (retval < 0) {
      return retval
    }
    return __KernelBusyDelayResult(
      retval,
      busyCycles.value,
      "thread stack filled"
    )
  }

  // Warning: will alter v0 in current MIPS state.
  function __KernelStartThread(threadToStartID, argSize, argBlockPtr, forceArgs) {
    var startThread = kthread_get(threadToStartID)
    var cur = currentThreadPtr
    var r
    var sp
    if (!startThread) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }

    __KernelResetThread(startThread, cur ? cur.nt.currentPriority : 0)

    r = startThread.context.r
    sp = r[MIPS_REG_SP]
    // Force args means just use those as a0/a1 without any special treatment.
    // This is a hack to avoid allocating memory for helper threads which take
    // args.
    if (forceArgs) {
      r[MIPS_REG_A0] = argSize
      r[MIPS_REG_A1] = argBlockPtr
    } else if (argBlockPtr && argSize > 0) {
      // Make room for the arguments, always 0x10 aligned.
      sp -= (argSize + 0xf) & ~0xf
      r[MIPS_REG_A0] = argSize
      r[MIPS_REG_A1] = sp

      // Now copy argument to stack.
      if (Memory_IsValidAddress(argBlockPtr)) {
        Memory_Memcpy(sp, argBlockPtr, argSize)
      }
    } else {
      r[MIPS_REG_A0] = 0
      r[MIPS_REG_A1] = 0
    }

    // On the PSP, there's an extra 64 bytes of stack eaten after the args.
    // This could be stack overflow safety, or just stack eaten by the kernel
    // entry func.
    sp -= 64
    r[MIPS_REG_SP] = sp

    // At the bottom of those 64 bytes, the return syscall and ra is written.
    // Test Drive Unlimited actually depends on it being in the correct place.
    WriteHLESyscall("FakeSysCalls", NID_THREADRETURN, sp)
    Memory_Write_U32(MIPS_MAKE_B(-1), sp + 8)
    Memory_Write_U32(MIPS_MAKE_NOP(), sp + 12)
    // JS: the JIT of PPSSPP sees by itself that the code changed.
    mips_InvalidateICacheRange(sp, 16)

    // Point ra at our return stub, and start fp off matching sp.
    r[MIPS_REG_RA] = sp
    r[MIPS_REG_FP] = sp

    // Smaller is better for priority.  Only switch if the new thread is better.
    if (cur && cur.nt.currentPriority > startThread.nt.currentPriority) {
      KernelValidateThreadTarget(r[REG_PC])
      __KernelChangeReadyState(cur, currentThread, true)
      if (__InterruptsEnabled()) {
        // Handing over costs more: about 30us from the call to the new thread's
        // entry on hardware, where starting a worse one takes 10-25us.
        hleEatCycles(2000)
        g_startThreadHandoff = threadToStartID
        hleReSchedule("thread started")
      }
    }

    // Starting a thread automatically resumes the dispatch thread if the new
    // thread has worse priority. Seems strange but also seems reproducible.
    if (cur && cur.nt.currentPriority <= startThread.nt.currentPriority) {
      dispatchEnabled = true
    }

    __KernelChangeReadyState(startThread, threadToStartID, true)

    // Need to write out v0 before triggering event.
    // TODO: Technically the wrong place.  This should trigger when the thread
    // actually starts (e.g. if suspended.)
    R[MIPS_REG_V0] = 0
    __KernelThreadTriggerEvent(
      (startThread.nt.attr & PSP_THREAD_ATTR_KERNEL) !== 0,
      threadToStartID,
      THREADEVENT_START
    )
    return 0
  }

  function __KernelStartThreadValidate(
    threadToStartID,
    argSize,
    argBlockPtr,
    forceArgs
  ) {
    var startThread
    if (threadToStartID === 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_THID
    }
    if (argSize < 0 || (argBlockPtr & 0x80000000) !== 0) {
      ERROR_LOG(
        "sceKernel",
        "bad thread argument pointer/length %08x / %08x",
        argSize,
        argBlockPtr
      )
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    startThread = kthread_get(threadToStartID)
    if (!startThread) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (startThread.nt.status !== THREADSTATUS_DORMANT) {
      return SCE_KERNEL_ERROR_NOT_DORMANT
    }

    hleEatCycles(3400)
    return __KernelStartThread(
      threadToStartID,
      argSize,
      argBlockPtr,
      forceArgs || false
    )
  }

  function sceKernelStartThread(threadToStartID, argSize, argBlockPtr) {
    return __KernelStartThreadValidate(threadToStartID, argSize, argBlockPtr)
  }

  function sceKernelGetThreadStackFreeSize(threadID) {
    var thread
    var start
    var sz = 0
    var offset
    if (threadID === 0) {
      threadID = __KernelGetCurThread()
    }
    thread = kthread_get(threadID)
    if (!thread) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }

    // Scan the stack for 0xFF, starting after 0x10 (the thread id is written
    // there.) Obviously this doesn't work great if PSP_THREAD_ATTR_NO_FILLSTACK
    // is used.
    start = Memory_Offset(thread.currentStack.start)
    if (
      Memory_IsValidRange(
        thread.currentStack.start + 0x10,
        thread.nt.stackSize - 0x10
      )
    ) {
      for (offset = 0x10; offset < thread.nt.stackSize; offset++) {
        if (HEAPU8[start + offset] !== 0xff) {
          break
        }
        sz++
      }
    }
    return sz & ~3
  }

  // What a thread ending costs, besides the switch away from it.
  var THREAD_EXIT_CYCLES = 3300

  function __KernelReturnFromThread() {
    var exitStatus = R[MIPS_REG_V0]
    var thread = currentThreadPtr
    hleSkipDeadbeef()

    // Returning a negative value works like passing it to sceKernelExitThread
    // (threads/returnstatus).
    if (exitStatus < 0) {
      exitStatus = SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }
    // About 20us from a thread ending to a thread waiting on it running, on
    // hardware.
    hleEatCycles(THREAD_EXIT_CYCLES)
    __KernelStopThread(currentThread, exitStatus, "thread returned")

    hleReSchedule("thread returned")

    // TODO: This should trigger ON the thread when it exits.
    __KernelThreadTriggerEvent(
      (thread.nt.attr & PSP_THREAD_ATTR_KERNEL) !== 0,
      thread.uid,
      THREADEVENT_EXIT
    )
    // The stack will be deallocated when the thread is deleted.
  }

  function sceKernelExitThread(exitStatus) {
    var thread = currentThreadPtr
    if (
      !__KernelIsDispatchEnabled() &&
      sceKernelGetCompiledSdkVersion() >= 0x03080000
    ) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    INFO_LOG("sceKernel", "sceKernelExitThread(%d)", exitStatus)
    if (exitStatus < 0) {
      exitStatus = SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }
    hleEatCycles(THREAD_EXIT_CYCLES)
    __KernelStopThread(currentThread, exitStatus, "thread exited")

    hleReSchedule("thread exited")

    // TODO: This should trigger ON the thread when it exits.
    __KernelThreadTriggerEvent(
      (thread.nt.attr & PSP_THREAD_ATTR_KERNEL) !== 0,
      thread.uid,
      THREADEVENT_EXIT
    )
    // The stack will be deallocated when the thread is deleted.
    return 0
  }

  function _sceKernelExitThread(exitStatus) {
    var thread = currentThreadPtr
    ERROR_LOG(
      "sceKernel",
      "_sceKernelExitThread(%d): should not be called directly",
      exitStatus
    )
    __KernelStopThread(currentThread, exitStatus, "thread _exited")

    hleReSchedule("thread _exited")

    __KernelThreadTriggerEvent(
      (thread.nt.attr & PSP_THREAD_ATTR_KERNEL) !== 0,
      thread.uid,
      THREADEVENT_EXIT
    )
  }

  function sceKernelExitDeleteThread(exitStatus) {
    var thread = currentThreadPtr
    var attr
    var uid
    if (
      !__KernelIsDispatchEnabled() &&
      sceKernelGetCompiledSdkVersion() >= 0x03080000
    ) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    if (thread) {
      INFO_LOG("sceKernel", "sceKernelExitDeleteThread(%d)", exitStatus)
      attr = thread.nt.attr
      uid = thread.uid
      hleEatCycles(THREAD_EXIT_CYCLES)
      __KernelDeleteThread(
        currentThread,
        exitStatus,
        "thread exited with delete"
      )

      hleReSchedule("thread exited with delete")

      // TODO: This should trigger ON the thread when it exits.
      __KernelThreadTriggerEvent(
        (attr & PSP_THREAD_ATTR_KERNEL) !== 0,
        uid,
        THREADEVENT_EXIT
      )
    }
    return 0
  }

  function sceKernelSuspendDispatchThread() {
    var oldDispatchEnabled = dispatchEnabled
    if (!__InterruptsEnabled()) {
      return SCE_KERNEL_ERROR_CPUDI
    }
    dispatchEnabled = false
    hleEatCycles(940)
    return oldDispatchEnabled ? 1 : 0
  }

  function sceKernelResumeDispatchThread(enabled) {
    if (!__InterruptsEnabled()) {
      return SCE_KERNEL_ERROR_CPUDI
    }
    dispatchEnabled = enabled !== 0
    hleReSchedule("dispatch resumed")
    hleEatCycles(940)
    return 0
  }

  function __KernelIsDispatchEnabled() {
    // Dispatch can never be enabled when interrupts are disabled.
    return dispatchEnabled && __InterruptsEnabled()
  }

  // PPSSPP doesn't track a real per-module "user level": approximate it from
  // the calling thread's kernel/user attr instead.
  function sceKernelGetUserLevel() {
    var t = currentThreadPtr
    return t && (t.nt.attr & PSP_THREAD_ATTR_KERNEL) !== 0 ? 0 : 4
  }

  function sceKernelIsUserModeThread() {
    var t = currentThreadPtr
    return t && (t.nt.attr & PSP_THREAD_ATTR_KERNEL) !== 0 ? 0 : 1
  }

  function KernelRotateThreadReadyQueue(priority) {
    var cur = currentThreadPtr
    // 0 is special, it means "my current priority."
    if (priority === 0) {
      priority = cur.nt.currentPriority
    }
    if (priority <= 0x07 || priority > 0x77) {
      return SCE_KERNEL_ERROR_ILLEGAL_PRIORITY
    }
    if (!threadReadyQueue.empty(priority)) {
      // In other words, yield to everyone else.
      if (cur.nt.currentPriority === priority) {
        threadReadyQueue.push_back(priority, currentThread)
        cur.nt.status =
          (cur.nt.status & ~THREADSTATUS_RUNNING) | THREADSTATUS_READY
      } else {
        // Yield the next thread of this priority to all other threads of same
        // priority.
        threadReadyQueue.rotate(priority)
      }
    }
    return 0
  }

  function sceKernelRotateThreadReadyQueue(priority) {
    var result = KernelRotateThreadReadyQueue(priority)
    if (result === 0) {
      hleReSchedule("rotatethreadreadyqueue")
      hleEatCycles(250)
    }
    return result
  }

  function sceKernelDeleteThread(threadID) {
    var t
    if (threadID === 0 || threadID === currentThread) {
      return SCE_KERNEL_ERROR_NOT_DORMANT
    }
    t = kthread_get(threadID)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (!t.isStopped()) {
      return SCE_KERNEL_ERROR_NOT_DORMANT
    }
    // 50-100us whatever the stack size, per tests/threads/scheduling/costs.
    hleEatCycles(15000)
    return __KernelDeleteThread(
      threadID,
      SCE_KERNEL_ERROR_THREAD_TERMINATED,
      "thread deleted"
    )
  }

  function sceKernelTerminateDeleteThread(threadID) {
    var t
    var wasStopped
    var attr
    var error
    if (threadID === 0 || threadID === currentThread) {
      return SCE_KERNEL_ERROR_ILLEGAL_THID
    }
    if (
      !__KernelIsDispatchEnabled() &&
      sceKernelGetCompiledSdkVersion() >= 0x03080000
    ) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    t = kthread_get(threadID)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    wasStopped = t.isStopped()
    attr = t.nt.attr
    INFO_LOG("sceKernel", "sceKernelTerminateDeleteThread(%i)", threadID)
    error = __KernelDeleteThread(
      threadID,
      SCE_KERNEL_ERROR_THREAD_TERMINATED,
      "thread terminated with delete"
    )
    if (!wasStopped) {
      // Set v0 before calling the handler, or it'll get lost.
      R[MIPS_REG_V0] = error
      __KernelThreadTriggerEvent(
        (attr & PSP_THREAD_ATTR_KERNEL) !== 0,
        threadID,
        THREADEVENT_EXIT
      )
    }
    return error
  }

  function sceKernelTerminateThread(threadID) {
    var t
    if (
      __IsInInterrupt() &&
      sceKernelGetCompiledSdkVersion() >= 0x03080000
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    if (
      !__KernelIsDispatchEnabled() &&
      sceKernelGetCompiledSdkVersion() >= 0x03080000
    ) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    if (threadID === 0 || threadID === currentThread) {
      return SCE_KERNEL_ERROR_ILLEGAL_THID
    }
    t = kthread_get(threadID)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (t.isStopped()) {
      return SCE_KERNEL_ERROR_DORMANT
    }

    // TODO: Should this reschedule?  Seems like not.
    __KernelStopThread(
      threadID,
      SCE_KERNEL_ERROR_THREAD_TERMINATED,
      "thread terminated"
    )

    // On terminate, we reset the thread priority.  On exit, we don't always
    // (see __KernelResetThread.)
    t.nt.currentPriority = t.nt.initialPriority

    // Need to set v0 since it'll be restored.
    R[MIPS_REG_V0] = 0
    __KernelThreadTriggerEvent(
      (t.nt.attr & PSP_THREAD_ATTR_KERNEL) !== 0,
      t.uid,
      THREADEVENT_EXIT
    )
    return 0
  }

  function __KernelGetCurThread() {
    return currentThread
  }

  function KernelCurThreadPriority() {
    return currentThreadPtr ? currentThreadPtr.nt.currentPriority : 0
  }

  function __KernelGetCurThreadModuleId() {
    return currentThreadPtr ? currentThreadPtr.moduleId : 0
  }

  // Whether the running thread belongs to a kernel module.
  function __KernelCurThreadIsKernelMode() {
    var thread = currentThreadPtr
    if (thread && (thread.nt.attr & PSP_THREAD_ATTR_KERNEL) !== 0) {
      return true
    }
    // A kernel module's own main thread isn't necessarily flagged kernel, so
    // fall back to what module the thread belongs to.
    return KernelModuleIsKernelMode(__KernelGetCurThreadModuleId())
  }

  function __KernelGetCurThreadStack() {
    return currentThreadPtr ? currentThreadPtr.currentStack.end : 0
  }

  function __KernelGetCurThreadStackStart() {
    return currentThreadPtr ? currentThreadPtr.currentStack.start : 0
  }

  function sceKernelGetThreadId() {
    hleEatCycles(180)
    return currentThread
  }

  function sceKernelGetThreadCurrentPriority() {
    return currentThreadPtr.nt.currentPriority
  }

  function sceKernelChangeCurrentThreadAttr(clearAttr, setAttr) {
    var t = currentThreadPtr
    // Seems like this is the only allowed attribute?
    if (
      (clearAttr & ~PSP_THREAD_ATTR_VFPU) !== 0 ||
      (setAttr & ~PSP_THREAD_ATTR_VFPU) !== 0
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }
    if (!t) {
      return -1
    }
    t.nt.attr = (t.nt.attr & ~clearAttr) | setAttr
    return 0
  }

  // Assumes validated parameters.
  function KernelChangeThreadPriority(threadID, priority) {
    var thread = kthread_get(threadID)
    if (!thread) {
      return false
    }
    threadReadyQueue.remove(thread.nt.currentPriority, threadID)

    thread.nt.currentPriority = priority
    threadReadyQueue.prepare(priority)
    if (thread.isRunning()) {
      thread.nt.status =
        (thread.nt.status & ~THREADSTATUS_RUNNING) | THREADSTATUS_READY
    }
    if (thread.isReady()) {
      threadReadyQueue.push_back(priority, threadID)
    }
    return true
  }

  function sceKernelChangeThreadPriority(threadID, priority) {
    var thread
    if (threadID === 0) {
      threadID = __KernelGetCurThread()
    }
    // 0 means the current (running) thread's priority, not target's.
    if (priority === 0 && currentThreadPtr) {
      priority = currentThreadPtr.nt.currentPriority
    }
    thread = kthread_get(threadID)
    if (!thread) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (thread.isStopped()) {
      return SCE_KERNEL_ERROR_DORMANT
    }
    if (priority < 0x08 || priority > 0x77) {
      return SCE_KERNEL_ERROR_ILLEGAL_PRIORITY
    }
    KernelChangeThreadPriority(threadID, priority)
    hleEatCycles(450)
    hleReSchedule("change thread priority")
    return 0
  }

  // The microseconds are 64 bits, in two words.
  function __KernelDelayThreadUs(lo, hi) {
    var usec
    if (hi === 0 && lo >>> 0 < 200) {
      return 210
    }
    if (hi < 0 && (lo !== 0 || hi !== -0x80000000)) {
      // Wrap around (behavior seen on firmware) and potentially wake up soon.
      hi &= 0x7fffffff
    }
    usec = u64(lo, hi)
    if (usec > 0x10000000000000) {
      // This will probably overflow when we convert to cycles.
      // Note: converting millenia to hundreds of years.  Should be safe,
      // basically perma-delay.
      usec = Math.floor(usec / 4096)
    }
    // It never wakes up right away.  It usually takes at least 15 extra us, but
    // let's be nicer.
    return usec + 10
  }

  // A delay's deadline is now + usec, and the clock is read again when the
  // alarm is set. If the deadline has passed by then, the call returns 0 at
  // once without giving up the CPU. The two reads are about 0.6us apart, so a
  // delay of 0 returns at once about 60% of the time, and 1 almost never. On a
  // thread's first wait after it starts, when the code is presumably out of the
  // cache, they're about 1.65us apart: a delay of 1 returns at once about two
  // times in three, and 2 never (pspautotests threads/scheduling/delayzero).
  function __KernelDelayReturnsAtOnce(usec) {
    var thread = currentThreadPtr
    var gapPercent = thread && !thread.hasWaited ? 165 : 60
    return __KernelChance(gapPercent - Math.min(usec, 2) * 100)
  }

  function kthread_delay(lo, hi, processCallbacks) {
    __KernelScheduleWakeup(currentThread, __KernelDelayThreadUs(lo, hi))
    __KernelWaitCurThread(
      WAITTYPE_DELAY,
      currentThread,
      0,
      0,
      processCallbacks,
      "thread delayed"
    )
    return 0
  }

  function sceKernelDelayThreadCB(usec) {
    hleEatCycles(2000)
    usec = usec >>> 0
    if (__KernelDelayReturnsAtOnce(usec) && !__KernelCurHasReadyCallbacks()) {
      return 0
    }
    return kthread_delay(usec, 0, true)
  }

  function sceKernelDelayThread(usec) {
    hleEatCycles(2000)
    usec = usec >>> 0
    if (__KernelDelayReturnsAtOnce(usec)) {
      return 0
    }
    return kthread_delay(usec, 0, false)
  }

  function sceKernelDelaySysClockThreadCB(sysclockAddr) {
    if (!Memory_IsValidRange(sysclockAddr, 8)) {
      // Note: crashes on real firmware.
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }
    // This is just a u64 of usecs.  All bits are respected, but overflow can
    // happen for very large values.
    return kthread_delay(
      Memory_Read_U32(sysclockAddr),
      Memory_Read_U32(sysclockAddr + 4),
      true
    )
  }

  function sceKernelDelaySysClockThread(sysclockAddr) {
    if (!Memory_IsValidRange(sysclockAddr, 8)) {
      // Note: crashes on real firmware.
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }
    return kthread_delay(
      Memory_Read_U32(sysclockAddr),
      Memory_Read_U32(sysclockAddr + 4),
      false
    )
  }

  function __KernelGetThreadPrio(id) {
    var thread = kthread_get(id)
    return thread ? thread.nt.currentPriority : 0
  }

  function __KernelThreadSortPriority(thread1, thread2) {
    return __KernelGetThreadPrio(thread1) < __KernelGetThreadPrio(thread2)
  }

  //////////////////////////////////////////////////////////////////////////
  // WAIT/SLEEP ETC
  //////////////////////////////////////////////////////////////////////////
  function sceKernelWakeupThread(uid) {
    var t
    if (uid === currentThread) {
      return SCE_KERNEL_ERROR_ILLEGAL_THID
    }
    t = kthread_get(uid)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (!t.isWaitingFor(WAITTYPE_SLEEP, 0)) {
      t.nt.wakeupCount++
      return 0
    }
    __KernelResumeThreadFromWait(uid, 0)
    hleReSchedule("thread woken up")
    return 0
  }

  function sceKernelCancelWakeupThread(uid) {
    var t
    var wCount
    if (uid === 0) {
      uid = __KernelGetCurThread()
    }
    t = kthread_get(uid)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    wCount = t.nt.wakeupCount
    t.nt.wakeupCount = 0
    return wCount
  }

  function __KernelSleepThread(doCallbacks) {
    var thread = currentThreadPtr
    if (!thread) {
      ERROR_LOG("sceKernel", "sceKernelSleepThread*(): bad current thread")
      return -1
    }
    if (
      doCallbacks &&
      thread.nt.wakeupCount > 0 &&
      __KernelCurHasReadyCallbacks()
    ) {
      // Pending callbacks run first, then the sleep end callback consumes the
      // wakeup.
      __KernelWaitCallbacksCurThread(WAITTYPE_SLEEP, 0, 0, 0)
      return 0
    } else if (thread.nt.wakeupCount > 0) {
      thread.nt.wakeupCount--
      return 0
    }
    __KernelWaitCurThread(WAITTYPE_SLEEP, 0, 0, 0, doCallbacks, "thread slept")
    return 0
  }

  function sceKernelSleepThread() {
    return __KernelSleepThread(false)
  }

  // the homebrew PollCallbacks
  function sceKernelSleepThreadCB() {
    return __KernelSleepThread(true)
  }

  function kthread_waitThreadEnd(threadID, timeoutPtr, processCallbacks) {
    var t
    if (threadID === 0 || threadID === currentThread) {
      return SCE_KERNEL_ERROR_ILLEGAL_THID
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    if (__IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    t = kthread_get(threadID)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (t.nt.status !== THREADSTATUS_DORMANT) {
      if (__KernelWaitTimesOutAtOnce(timeoutPtr)) {
        return SCE_KERNEL_ERROR_WAIT_TIMEOUT
      }
      __KernelScheduleWaitTimeout(
        currentThread,
        Memory_IsValidAddress(timeoutPtr) ? timeoutPtr : 0
      )
      if (t.waitingThreads.indexOf(currentThread) < 0) {
        t.waitingThreads.push(currentThread)
      }
      __KernelWaitCurThread(
        WAITTYPE_THREADEND,
        threadID,
        0,
        timeoutPtr,
        processCallbacks,
        "thread wait end"
      )
    } else if (processCallbacks) {
      hleCheckCurrentCallbacks()
    }
    return t.nt.exitStatus
  }

  function sceKernelWaitThreadEnd(threadID, timeoutPtr) {
    return kthread_waitThreadEnd(threadID, timeoutPtr, false)
  }

  function sceKernelWaitThreadEndCB(threadID, timeoutPtr) {
    return kthread_waitThreadEnd(threadID, timeoutPtr, true)
  }

  // The same from inside a callback, and releasing a thread whose callback is
  // waiting ends only the callback's wait (pspautotests
  // threads/callbacks/releasewait).
  function sceKernelReleaseWaitThread(threadID) {
    var t
    if (threadID === 0 || threadID === currentThread) {
      return SCE_KERNEL_ERROR_ILLEGAL_THID
    }
    t = kthread_get(threadID)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (
      !t.isWaiting() ||
      t.nt.waitType === WAITTYPE_HLEDELAY ||
      t.nt.waitType === WAITTYPE_MODULE
    ) {
      return SCE_KERNEL_ERROR_NOT_WAIT
    }
    __KernelResumeThreadFromWait(threadID, SCE_KERNEL_ERROR_RELEASE_WAIT)
    hleReSchedule("thread released from wait")
    return 0
  }

  function sceKernelSuspendThread(threadID) {
    var t
    if (threadID === 0 || threadID === currentThread) {
      return SCE_KERNEL_ERROR_ILLEGAL_THID
    }
    t = kthread_get(threadID)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (t.isStopped()) {
      return SCE_KERNEL_ERROR_DORMANT
    }
    if (t.isSuspended()) {
      return SCE_KERNEL_ERROR_SUSPEND
    }
    if (t.isReady()) {
      __KernelChangeReadyState(t, threadID, false)
    }
    t.nt.status = (t.nt.status & ~THREADSTATUS_READY) | THREADSTATUS_SUSPEND
    return 0
  }

  function sceKernelResumeThread(threadID) {
    var t
    if (threadID === 0 || threadID === currentThread) {
      return SCE_KERNEL_ERROR_ILLEGAL_THID
    }
    t = kthread_get(threadID)
    if (!t) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if (!t.isSuspended()) {
      return SCE_KERNEL_ERROR_NOT_SUSPEND
    }
    t.nt.status &= ~THREADSTATUS_SUSPEND

    // If it was dormant, waiting, etc. before we don't flip its ready state.
    if (t.nt.status === 0) {
      __KernelChangeReadyState(t, threadID, true)
    }
    hleReSchedule("resume thread from suspend")
    return 0
  }

  //////////////////////////////////////////////////////////////////////////
  // CALLBACKS
  //////////////////////////////////////////////////////////////////////////

  function sceKernelCreateCallback(name, entrypoint, signalArg) {
    var cb
    var id
    if (name === null || name === undefined) {
      return SCE_KERNEL_ERROR_ERROR
    }
    if ((entrypoint & 0xf0000000) !== 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    cb = new PSPCallback(name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH))
    id = kernelObjects.Create(cb)
    cb.nc.entrypoint = entrypoint
    cb.nc.threadId = __KernelGetCurThread()
    cb.nc.commonArgument = signalArg

    if (currentThreadPtr) {
      currentThreadPtr.callbacks.push(id)
    }
    return id
  }

  function sceKernelDeleteCallback(cbId) {
    var cb = kthread_getCallback(cbId)
    var thread
    if (!cb) {
      return SCE_KERNEL_ERROR_UNKNOWN_CBID
    }
    thread = kthread_get(cb.nc.threadId)
    if (thread) {
      HLEKernel_RemoveWaitingThread(thread.callbacks, cbId)
    }
    if (cb.nc.notifyCount !== 0) {
      readyCallbacksCount--
    }
    kernelObjects.Destroy(cbId, SCE_KERNEL_TMID_Callback)
    return 0
  }

  // Generally very rarely used, but Numblast uses it like candy.
  function sceKernelNotifyCallback(cbId, notifyArg) {
    var cb = kthread_getCallback(cbId)
    var t
    if (!cb) {
      return SCE_KERNEL_ERROR_UNKNOWN_CBID
    }
    __KernelNotifyCallback(cbId, notifyArg)
    // A better priority thread in a CB wait runs the callback right away.
    t = kthread_get(cb.nc.threadId)
    if (
      t &&
      t.uid !== currentThread &&
      t.isWaiting() &&
      t.isProcessingCallbacks
    ) {
      hleReSchedule("callback notified")
    }
    return 0
  }

  function sceKernelCancelCallback(cbId) {
    var cb = kthread_getCallback(cbId)
    if (!cb) {
      return SCE_KERNEL_ERROR_UNKNOWN_CBID
    }
    // This just resets the notify count.
    if (cb.nc.notifyCount !== 0) {
      readyCallbacksCount--
    }
    cb.nc.notifyCount = 0
    cb.nc.notifyArg = 0
    return 0
  }

  function sceKernelGetCallbackCount(cbId) {
    var cb = kthread_getCallback(cbId)
    return cb ? cb.nc.notifyCount : SCE_KERNEL_ERROR_UNKNOWN_CBID
  }

  function sceKernelReferCallbackStatus(cbId, statusAddr) {
    var c = kthread_getCallback(cbId)
    if (!c) {
      return SCE_KERNEL_ERROR_UNKNOWN_CBID
    }
    if (
      Memory_IsValidRange(statusAddr, NATIVECALLBACK_SIZE) &&
      Memory_Read_U32(statusAddr) !== 0
    ) {
      Memory_Write_U32(NATIVECALLBACK_SIZE, statusAddr)
      Memory_WriteString(statusAddr + 4, c.nc.name, 32)
      Memory_Write_U32(c.nc.threadId, statusAddr + 36)
      Memory_Write_U32(c.nc.entrypoint, statusAddr + 40)
      Memory_Write_U32(c.nc.commonArgument, statusAddr + 44)
      Memory_Write_U32(c.nc.notifyCount, statusAddr + 48)
      Memory_Write_U32(c.nc.notifyArg, statusAddr + 52)
    }
    return 0
  }

  function sceKernelExtendThreadStack(size, entryAddr, entryParameter) {
    var thread = currentThreadPtr
    var end
    if (size < 512) {
      return SCE_KERNEL_ERROR_ILLEGAL_STACK_SIZE
    }
    if (!thread) {
      return -1
    }
    if (!thread.PushExtendedStack(size)) {
      return SCE_KERNEL_ERROR_NO_MEMORY
    }

    // The stack has been changed now, so it's do or die time.

    // Push the old SP, RA, and PC onto the stack (so we can restore them later.)
    end = thread.currentStack.end
    Memory_Write_U32(R[MIPS_REG_RA], end - 4)
    Memory_Write_U32(R[MIPS_REG_SP], end - 8)
    Memory_Write_U32(R[REG_PC], end - 12)

    KernelValidateThreadTarget(entryAddr)

    R[REG_PC] = entryAddr
    R[MIPS_REG_A0] = entryParameter
    R[MIPS_REG_RA] = extendReturnHackAddr
    // Stack should stay aligned even though we saved only 3 regs.
    R[MIPS_REG_SP] = end - 0x10

    hleSkipDeadbeef()
    return 0
  }

  function __KernelReturnFromExtendStack() {
    var thread = currentThreadPtr
    var end
    var restoreRA
    var restoreSP
    var restorePC
    hleSkipDeadbeef()

    if (!thread) {
      ERROR_LOG(
        "sceKernel",
        "__KernelReturnFromExtendStack() - not on a thread?"
      )
      return
    }
    end = thread.currentStack.end
    if (!Memory_IsValidRange(end - 12, 12)) {
      Core_HLEError("Bad extended stack " + hex8(end))
      return
    }

    // Grab the saved regs at the top of the stack.
    restoreRA = Memory_Read_U32(end - 4)
    restoreSP = Memory_Read_U32(end - 8)
    restorePC = Memory_Read_U32(end - 12)

    if (!thread.PopExtendedStack()) {
      ERROR_LOG(
        "sceKernel",
        "__KernelReturnFromExtendStack() - no stack to restore?"
      )
      return
    }

    KernelValidateThreadTarget(restorePC)

    R[MIPS_REG_RA] = restoreRA
    R[MIPS_REG_SP] = restoreSP
    R[REG_PC] = restorePC
    // We retain whatever is in v0/v1, it gets passed on to the caller of
    // sceKernelExtendThreadStack().
  }

  // Saves the state of the thread, to go back to it after a mips call.
  function ActionAfterMipsCall(thread, chainedAction) {
    this.chainedAction = chainedAction
    this.threadID = thread.uid
    this.status = thread.nt.status
    this.waitType = thread.nt.waitType
    this.waitID = thread.nt.waitID
    this.waitValue = thread.waitInfo.waitValue
    this.timeoutPtr = thread.waitInfo.timeoutPtr
    this.isProcessingCallbacks = thread.isProcessingCallbacks
    this.currentCallbackId = thread.currentCallbackId
  }

  ActionAfterMipsCall.prototype.run = function (call) {
    var thread = kthread_get(this.threadID)
    if (thread) {
      // Resume waiting after a callback, but not from terminate/delete.
      if (
        (thread.nt.status & (THREADSTATUS_DEAD | THREADSTATUS_DORMANT)) ===
        0
      ) {
        __KernelChangeReadyState(
          thread,
          this.threadID,
          (this.status & THREADSTATUS_READY) !== 0
        )
        thread.nt.status = this.status
      }
      thread.nt.waitType = this.waitType
      thread.nt.waitID = this.waitID
      thread.waitInfo.waitValue = this.waitValue
      thread.waitInfo.timeoutPtr = this.timeoutPtr
      thread.isProcessingCallbacks = this.isProcessingCallbacks
      thread.currentCallbackId = this.currentCallbackId
    }
    if (this.chainedAction) {
      this.chainedAction.run(call)
    }
  }

  function __KernelSwitchContext(target, reason) {
    var nowUs = CoreTiming_GetGlobalTimeUs()
    var cur = currentThreadPtr
    var oldUID = 0
    var fromIdle
    var toIdle

    // Everything since the previous switch was spent running the outgoing
    // thread, so bill it to that thread's runForClocks before we change over:
    // Crazy Taxi: Fare Wars samples its mp3 thread's run time to tell whether
    // the playback is wedged.
    if (cur && nowUs > lastContextSwitchUs) {
      cur.nt.runForClocks += nowUs - lastContextSwitchUs
    }
    lastContextSwitchUs = nowUs

    if (cur) {
      // It might just have been deleted.
      __KernelSaveContext(
        cur.context,
        (cur.nt.attr & PSP_THREAD_ATTR_VFPU) !== 0
      )
      oldUID = cur.uid

      // Normally this is taken care of in __KernelNextThread().
      if (cur.nt.status & THREADSTATUS_RUNNING) {
        __KernelChangeReadyState(cur, oldUID, true)
      }
    }

    if (target) {
      __SetCurrentThread(target, target.uid)
      __KernelChangeReadyState(target, currentThread, false)
      target.nt.status =
        (target.nt.status | THREADSTATUS_RUNNING) & ~THREADSTATUS_READY

      __KernelLoadContext(
        target.context,
        (target.nt.attr & PSP_THREAD_ATTR_VFPU) !== 0
      )
    } else {
      __SetCurrentThread(null, 0)
    }

    fromIdle = oldUID === threadIdleID[0] || oldUID === threadIdleID[1]
    toIdle =
      currentThread === threadIdleID[0] || currentThread === threadIdleID[1]
    if (g_logLevel >= LOG_DEBUG && !(fromIdle && toIdle)) {
      DEBUG_LOG(
        "sceKernel",
        "Context switch: %s -> %s (%i->%i, pc: %08x, %s)",
        cur ? cur.name : "(none)",
        target ? target.name : "(none)",
        oldUID,
        currentThread,
        R[REG_PC],
        reason
      )
    }

    // Switching threads eats some cycles. Between two threads it's about 5us:
    // rotating the ready queue to an equal thread, or waking a better one and
    // having it block again, each take 7-10us on hardware including the calls
    // themselves (pspautotests threads/scheduling/handoff).
    if (fromIdle && toIdle) {
      // Don't eat any cycles going between idle.
    } else if (fromIdle || toIdle) {
      downcount[0] -= 1200
    } else {
      downcount[0] -= 1150
    }

    __KernelUpdateBusySyscalls(target)

    if (target) {
      // No longer waiting.
      target.nt.waitType = WAITTYPE_NONE
      target.nt.waitID = 0

      __KernelExecutePendingMipsCalls(target, true)
    }
  }

  // thread may be a thread or its id.
  function __KernelChangeThreadState(thread, newStatus) {
    if (typeof thread === "number") {
      thread = kthread_get(thread)
    }
    if (!thread || thread.nt.status === newStatus) {
      return
    }
    if (
      !dispatchEnabled &&
      thread === currentThreadPtr &&
      newStatus !== THREADSTATUS_RUNNING
    ) {
      ERROR_LOG(
        "sceKernel",
        "Dispatching suspended, not changing thread state"
      )
      return
    }
    __KernelChangeReadyState(
      thread,
      thread.uid,
      (newStatus & THREADSTATUS_READY) !== 0
    )
    thread.nt.status = newStatus
  }

  // How many callbacks the thread is running, nested in each other (on
  // hardware, at most two.)
  function __KernelCallbackDepth(thread) {
    var depth = 0
    var id = thread ? thread.currentMipscallId : 0
    var call
    while (id !== 0 && id !== -1) {
      call = mipsCalls.get(id)
      if (!call) {
        break
      }
      if (call.cbId > 0) {
        depth++
      }
      id = call.savedId
    }
    return depth
  }

  function __KernelIsInCallbackOnThread(thread) {
    return __KernelCallbackDepth(thread) > 0
  }

  function __CanExecuteCallbackNow(thread) {
    var depth
    if (g_inMipsCallReturn) {
      return false
    }
    thread = thread || currentThreadPtr
    if (!thread) {
      return true
    }
    depth = __KernelCallbackDepth(thread)
    // Not in the middle of some other mipscall.
    if (depth === 0) {
      return thread.currentMipscallId === 0 || thread.currentMipscallId === -1
    }
    // A thread inside a callback runs its own pending callbacks nested, from a
    // CB wait, but only one level deep: going deeper hangs the thread on
    // hardware.
    return depth === 1
  }

  // afterAction, optional: { run: function (mc) }, called when it returns.
  function __KernelCallAddress(
    thread,
    entryPoint,
    afterAction,
    args,
    numargs,
    reschedAfter,
    cbId
  ) {
    var funcs
    var call
    var callId
    var called = false

    if (!thread || thread.isStopped()) {
      WARN_LOG("sceKernel", "Running mipscall on dormant thread")
    }

    if (thread) {
      afterAction = new ActionAfterMipsCall(thread, afterAction)

      if (thread.nt.waitType !== WAITTYPE_NONE) {
        // If it's a callback, tell the wait to stop.  A thread that already
        // returned from its wait keeps a stale waitType until it's switched
        // out, so check that it's waiting.
        if (
          cbId > 0 &&
          (thread.nt.status & THREADSTATUS_WAIT) !== 0 &&
          thread.waitPausedForCallback
        ) {
          // Already paused when the callback was notified.
          thread.waitPausedForCallback = false
        } else if (cbId > 0 && (thread.nt.status & THREADSTATUS_WAIT) !== 0) {
          funcs = waitTypeFuncs[thread.nt.waitType]
          if (funcs && funcs.beginFunc) {
            funcs.beginFunc(thread.uid, thread.currentCallbackId)
          } else {
            ERROR_LOG(
              "HLE",
              "Missing begin/restore funcs for wait type %d (%s)",
              thread.nt.waitType,
              WaitTypeToString(thread.nt.waitType)
            )
          }
        }

        // Release thread from waiting
        thread.nt.waitType = WAITTYPE_NONE
      }

      if (cbId > 0) {
        // A wait paused by a callback nested in this one is keyed by this
        // callback's id.
        thread.currentCallbackId = cbId
        // Only a CB wait inside the callback processes callbacks, not the one
        // it interrupted.
        thread.isProcessingCallbacks = false
      }

      __KernelChangeThreadState(thread, THREADSTATUS_READY)
    }

    call = new MipsCall()
    call.entryPoint = entryPoint
    call.args = args.slice(0, numargs)
    call.numArgs = numargs
    call.doAfter = afterAction || null
    call.tag = "callAddress"
    call.cbId = cbId || 0

    callId = mipsCalls.add(call)

    if (!thread || thread === currentThreadPtr) {
      if (__CanExecuteCallbackNow(thread)) {
        thread = currentThreadPtr
        __KernelChangeThreadState(thread, THREADSTATUS_RUNNING)
        called = __KernelExecuteMipsCallOnCurrentThread(callId, reschedAfter)
      }
    }

    if (!called) {
      if (thread) {
        thread.pendingMipsCalls.push(callId)
      } else {
        WARN_LOG("sceKernel", "Ignoring mispcall on NULL/deleted thread")
      }
    }
  }

  // Not an official Callback object, just calls a mips function on the current
  // thread.
  function __KernelDirectMipsCall(
    entryPoint,
    afterAction,
    args,
    numargs,
    reschedAfter
  ) {
    __KernelCallAddress(
      currentThreadPtr,
      entryPoint,
      afterAction,
      args,
      numargs,
      reschedAfter,
      0
    )
  }

  function __KernelExecuteMipsCallOnCurrentThread(callId, reschedAfter) {
    var cur = currentThreadPtr
    var call
    var sp
    var o
    var i
    hleSkipDeadbeef()

    if (cur === null) {
      ERROR_LOG(
        "sceKernel",
        "__KernelExecuteMipsCallOnCurrentThread(): Bad current thread"
      )
      return false
    }
    if (__KernelCallbackDepth(cur) > 1) {
      WARN_LOG(
        "sceKernel",
        "__KernelExecuteMipsCallOnCurrentThread(): Already two callbacks deep!"
      )
    }
    call = mipsCalls.get(callId)

    // Grab some MIPS stack space.
    sp = (R[MIPS_REG_SP] - 32 * 4) | 0
    if (!Memory_IsValidAddress(sp)) {
      ERROR_LOG(
        "sceKernel",
        "__KernelExecuteMipsCallOnCurrentThread(): Not enough free stack"
      )
      return false
    }

    // Let's just save regs generously.  Better to be safe.
    R[MIPS_REG_SP] = sp
    o = Memory_Offset(sp) >> 2
    for (i = MIPS_REG_A0; i <= 15; i++) {
      HEAP32[o + i] = R[i]
    }
    HEAP32[o + MIPS_REG_T8] = R[MIPS_REG_T8]
    HEAP32[o + MIPS_REG_T9] = R[MIPS_REG_T9]
    HEAP32[o + MIPS_REG_RA] = R[MIPS_REG_RA]

    // Save the few regs that need saving
    call.savedPc = R[REG_PC]
    call.savedV0 = R[MIPS_REG_V0]
    call.savedV1 = R[MIPS_REG_V1]
    call.savedId = cur.currentMipscallId
    call.reschedAfter = reschedAfter

    KernelValidateThreadTarget(call.entryPoint)

    // Set up the new state
    R[REG_PC] = call.entryPoint
    R[MIPS_REG_RA] = cbReturnHackAddr
    cur.currentMipscallId = callId
    for (i = 0; i < call.numArgs; i++) {
      R[MIPS_REG_A0 + i] = call.args[i]
    }
    return true
  }

  function __KernelReturnFromMipsCall() {
    var cur = currentThreadPtr
    var call
    var funcs
    var sp
    var o
    var i
    hleSkipDeadbeef()

    if (!cur) {
      ERROR_LOG("sceKernel", "__KernelReturnFromMipsCall(): Bad current thread")
      return
    }

    call = mipsCalls.pop(cur.currentMipscallId)
    if (!call) {
      ERROR_LOG("sceKernel", "__KernelReturnFromMipsCall(): No call")
      return
    }

    // The value returned by the callback function is in v0.
    // TODO: Should also save/restore wait state here?
    if (call.doAfter) {
      g_inMipsCallReturn = true
      call.doAfter.run(call)
      g_inMipsCallReturn = false
      call.doAfter = null
    }

    sp = R[MIPS_REG_SP]
    if (!Memory_IsValidRange(sp, 32 * 4)) {
      // We're really screwed.
      Core_HLEError("Bad stack returning from a call: " + hex8(sp))
      return
    }

    o = Memory_Offset(sp) >> 2
    for (i = MIPS_REG_A0; i <= 15; i++) {
      R[i] = HEAP32[o + i]
    }
    R[MIPS_REG_T8] = HEAP32[o + MIPS_REG_T8]
    R[MIPS_REG_T9] = HEAP32[o + MIPS_REG_T9]
    R[MIPS_REG_RA] = HEAP32[o + MIPS_REG_RA]
    // Increment SP.
    R[MIPS_REG_SP] += 32 * 4

    KernelValidateThreadTarget(call.savedPc)

    R[REG_PC] = call.savedPc
    // This is how we set the return value.
    R[MIPS_REG_V0] = call.savedV0
    R[MIPS_REG_V1] = call.savedV1
    cur.currentMipscallId = call.savedId

    if (
      cur.nt.waitType !== WAITTYPE_NONE &&
      (cur.nt.status & THREADSTATUS_WAIT) !== 0 &&
      call.cbId > 0
    ) {
      funcs = waitTypeFuncs[cur.nt.waitType]
      if (funcs && funcs.endFunc) {
        funcs.endFunc(cur.uid, cur.currentCallbackId)
      } else {
        ERROR_LOG(
          "HLE",
          "Missing begin/restore funcs for wait type %d (%s)",
          cur.nt.waitType,
          WaitTypeToString(cur.nt.waitType)
        )
      }
    }

    // If the wait ended (or there was none), the thread never gave up the CPU,
    // so it shouldn't queue behind threads of the same priority.
    if (cur.isReady()) {
      __KernelChangeThreadState(cur, THREADSTATUS_RUNNING)
    }

    // yeah! back in the real world, let's keep going. Should we process more
    // callbacks?
    if (!__KernelExecutePendingMipsCalls(cur, call.reschedAfter)) {
      // Sometimes, we want to stay on the thread.
      if (
        call.reschedAfter ||
        (cur.nt.status & (THREADSTATUS_READY | THREADSTATUS_RUNNING)) === 0
      ) {
        __KernelReSchedule("return from callback")
      }

      // Now seems like a good time to clear out any pending deletes.
      for (i = 0; i < pendingDeleteThreads.length; i++) {
        kernelObjects.Destroy(pendingDeleteThreads[i], SCE_KERNEL_TMID_Thread)
      }
      pendingDeleteThreads = []
    }
  }

  // The argument must be the current thread.
  function __KernelExecutePendingMipsCalls(thread, reschedAfter) {
    if (thread.pendingMipsCalls.length === 0) {
      // Nothing to do
      return false
    }
    if (__CanExecuteCallbackNow(thread)) {
      // Pop off the first pending mips call
      return __KernelExecuteMipsCallOnCurrentThread(
        thread.pendingMipsCalls.shift(),
        reschedAfter
      )
    }
    return false
  }

  // Executes the callback, when it next is context switched to.
  function __KernelRunCallbackOnThread(cbId, thread, reschedAfter) {
    var cb = kthread_getCallback(cbId)
    var args
    if (!cb) {
      ERROR_LOG("sceKernel", "__KernelRunCallbackOnThread: Bad cbId %i", cbId)
      return
    }
    args = [cb.nc.notifyCount, cb.nc.notifyArg, cb.nc.commonArgument]

    // Clear the notify count / arg
    cb.nc.notifyCount = 0
    cb.nc.notifyArg = 0

    // Setting up the call costs about 8us on top of the switch: 14us from a
    // notify to a better thread's callback running on hardware (pspautotests
    // threads/callbacks/combos).
    downcount[0] -= 1800

    __KernelCallAddress(
      thread,
      cb.nc.entrypoint,
      new ActionAfterCallback(cbId),
      args,
      3,
      reschedAfter,
      cbId
    )
  }

  function ActionAfterCallback(cbId) {
    this.cbId = cbId
  }

  ActionAfterCallback.prototype.run = function () {
    var cb
    var t
    if (this.cbId === -1) {
      return
    }
    cb = kthread_getCallback(this.cbId)
    if (cb) {
      t = kthread_get(cb.nc.threadId)
      if (t) {
        // Check for other callbacks to run (including ones this callback
        // scheduled.)
        __KernelCheckThreadCallbacks(t, true)
      }
      // Callbacks that don't return 0 are deleted. But should this be done here?
      if (R[MIPS_REG_V0] !== 0) {
        kernelObjects.Destroy(this.cbId, SCE_KERNEL_TMID_Callback)
      }
    }
  }

  function kthread_readyCallback(thread) {
    var i
    var callback
    for (i = 0; i < thread.callbacks.length; i++) {
      callback = kthread_getCallback(thread.callbacks[i])
      if (callback && callback.nc.notifyCount !== 0) {
        return callback
      }
    }
    return null
  }

  function __KernelCurHasReadyCallbacks() {
    if (readyCallbacksCount === 0) {
      return false
    }
    return kthread_readyCallback(currentThreadPtr) !== null
  }

  // Check callbacks on the current thread only.
  // Returns true if any callbacks were processed on the current thread.
  function __KernelCheckThreadCallbacks(thread, force) {
    var funcs
    var callback
    if (!thread || (!thread.isProcessingCallbacks && !force)) {
      return false
    }

    // A thread in a wait that doesn't take callbacks (a GE sync, a ctrl read,
    // an HLE delay) keeps them pending until it processes callbacks again
    // (pspautotests threads/callbacks/noncbwait). Running them here would also
    // lose the wait, which has no functions to pause it.
    funcs = waitTypeFuncs[thread.nt.waitType]
    if (
      thread.isWaiting() &&
      thread.nt.waitType !== WAITTYPE_NONE &&
      !(funcs && funcs.beginFunc)
    ) {
      return false
    }

    callback = kthread_readyCallback(thread)
    if (callback) {
      __KernelRunCallbackOnThread(callback.uid, thread, !force)
      readyCallbacksCount--
      return true
    }
    return false
  }

  // Checks for callbacks on all threads
  function __KernelCheckCallbacks() {
    var processed = false
    var cur
    var bestPriority
    var bestReadyThread
    var thread
    var funcs
    var i
    // Let's not check every thread all the time, callbacks are fairly uncommon.
    if (readyCallbacksCount === 0) {
      return false
    }
    if (__IsInInterrupt() || !__KernelIsDispatchEnabled()) {
      return false
    }

    // A waiting thread takes its callbacks when it would get to run: only if
    // its priority beats the running thread and every ready one. The rest stay
    // pending (and can still be counted or canceled.)
    cur = currentThreadPtr
    bestPriority = 0x7fffffff
    if (cur && cur.isRunning()) {
      bestPriority = cur.nt.currentPriority
    }
    i = threadReadyQueue.peek_first()
    bestReadyThread = i !== 0 ? kthread_get(i) : null
    if (bestReadyThread && bestReadyThread.nt.currentPriority < bestPriority) {
      bestPriority = bestReadyThread.nt.currentPriority
    }

    for (i = 0; i < threadqueue.length; i++) {
      thread = kthread_get(threadqueue[i])
      if (!thread || !thread.isWaiting()) {
        continue
      }
      if (thread !== cur && thread.nt.currentPriority >= bestPriority) {
        continue
      }
      if (!__CanExecuteCallbackNow(thread)) {
        continue
      }
      if (__KernelCheckThreadCallbacks(thread, false)) {
        processed = true
      } else if (thread.waitPausedForCallback) {
        // Its turn came, but the callbacks were canceled meanwhile: back to the
        // wait, which may well be satisfied by now.
        thread.waitPausedForCallback = false
        funcs = waitTypeFuncs[thread.nt.waitType]
        if (funcs && funcs.endFunc) {
          funcs.endFunc(thread.uid, thread.currentCallbackId)
        }
      }
    }

    if (processed) {
      if (currentThreadPtr) {
        return __KernelExecutePendingMipsCalls(currentThreadPtr, true)
      }
      ERROR_LOG("sceKernel", "No current thread in __KernelCheckCallbacks!")
      return true
    }
    return false
  }

  function __KernelForceCallbacks() {
    var curThread = currentThreadPtr
    var callbacksProcessed
    // Let's not check every thread all the time, callbacks are fairly uncommon.
    if (readyCallbacksCount === 0) {
      return false
    }
    callbacksProcessed = __KernelCheckThreadCallbacks(curThread, true)
    if (callbacksProcessed) {
      __KernelExecutePendingMipsCalls(curThread, false)
    }
    return callbacksProcessed
  }

  // It sets the registers by itself: the callback runs before it returns.
  function sceKernelCheckCallback() {
    // Unlike CB waits, this refuses to run callbacks from inside one.
    if (__KernelIsInCallbackOnThread(currentThreadPtr)) {
      R[MIPS_REG_V0] = SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
      hleEatCycles(230)
      return
    }

    // Start with yes.
    R[MIPS_REG_V0] = 1
    if (!__KernelForceCallbacks()) {
      R[MIPS_REG_V0] = 0
    }
    hleEatCycles(230)
  }

  function __KernelInCallback() {
    return __KernelIsInCallbackOnThread(currentThreadPtr)
  }

  function __KernelNotifyCallback(cbId, notifyArg) {
    var cb = kthread_getCallback(cbId)
    var funcs
    var t
    if (!cb) {
      // Yeah, we're screwed, this shouldn't happen.
      ERROR_LOG(
        "sceKernel",
        "__KernelNotifyCallback - invalid callback %08x",
        cbId
      )
      return
    }
    if (cb.nc.notifyCount === 0) {
      readyCallbacksCount++
    }
    cb.nc.notifyCount++
    cb.nc.notifyArg = notifyArg

    // A thread in a CB wait is taken out of the wait as soon as one of its
    // callbacks is notified, even though the callback only runs when the thread
    // would get to run. Whatever happens to the object in between is seen when
    // the wait resumes after the callbacks: releasing it doesn't end the wait,
    // and doesn't stop the callbacks running (threads/callbacks/combos).
    t = kthread_get(cb.nc.threadId)
    if (
      t &&
      t.isWaiting() &&
      t.isProcessingCallbacks &&
      !t.waitPausedForCallback &&
      t.nt.waitType !== WAITTYPE_NONE
    ) {
      funcs = waitTypeFuncs[t.nt.waitType]
      if (funcs && funcs.beginFunc) {
        funcs.beginFunc(t.uid, t.currentCallbackId)
        t.waitPausedForCallback = true
      }
    }
  }

  // beginFunc(threadID, prevCallbackId) suspends the wait and its timeout while
  // a thread enters a callback, endFunc(threadID, prevCallbackId) resumes them
  // as it exits, and timeoutFunc(threadID), optional, runs when a wait of this
  // type, started with __KernelWaitCurThreadWithTimeout(), times out.
  function __KernelRegisterWaitTypeFuncs(type, beginFunc, endFunc, timeoutFunc) {
    waitTypeFuncs[type] = {
      beginFunc: beginFunc || null,
      endFunc: endFunc || null,
      timeoutFunc: timeoutFunc || null,
    }
  }

  // JS: it is in sceKernel.cpp there.
  var registeredExitCbId = 0

  function sceKernelRegisterExitCallback(cbId) {
    if (!kthread_getCallback(cbId)) {
      WARN_LOG(
        "sceKernel",
        "sceKernelRegisterExitCallback(%i): invalid callback id",
        cbId
      )
      if (sceKernelGetCompiledSdkVersion() >= 0x3090500) {
        return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
      }
      return 0
    }
    registeredExitCbId = cbId
    return 0
  }

  function ActionAfterExitCallback() {
    // nothing to keep
  }

  ActionAfterExitCallback.prototype.run = function () {
    INFO_LOG("sceKernel", "Exit callback returned. Powering down.")
    g_exitCallbackPending = false
    // The callback may have already powered down by calling sceKernelExitGame -
    // that's fine, Core_Stop is idempotent.
    Core_Stop()
  }

  // Dispatch the exit callback registered via sceKernelRegisterExitCallback on
  // the thread that registered it, so the game has a chance to run its cleanup
  // before we shut down. Returns false if no callback can be dispatched: the
  // caller should then power down immediately. While true is returned,
  // __KernelIsExitCallbackPending() will report true until the callback returns.
  function __KernelInvokeRegisteredExitCallback() {
    var cb
    var thread
    if (g_exitCallbackPending) {
      return true
    }
    cb = kthread_getCallback(registeredExitCbId)
    if (!cb) {
      return false
    }
    thread = kthread_get(cb.nc.threadId)
    if (!thread || thread.isStopped()) {
      return false
    }

    g_exitCallbackPending = true
    // Exit callbacks on real PSP receive (arg1, arg2, common) where arg1/arg2
    // are zero for HOME-button exit.
    __KernelCallAddress(
      thread,
      cb.nc.entrypoint,
      new ActionAfterExitCallback(),
      [0, 0, cb.nc.commonArgument],
      3,
      true,
      registeredExitCbId
    )
    return true
  }

  function __KernelIsExitCallbackPending() {
    return g_exitCallbackPending
  }

  // Update the exit callback status?
  function LoadExecForUser_362A956B() {
    var cb = kthread_getCallback(registeredExitCbId)
    var cbArg
    var parameterArea
    if (!cb) {
      return SCE_KERNEL_ERROR_UNKNOWN_CBID
    }
    cbArg = cb.nc.commonArgument
    if (!Memory_IsValidRange(cbArg - 8, 8)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    if (Memory_Read_U32(cbArg - 8) >>> 0 >= 4) {
      return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }
    parameterArea = Memory_Read_U32(cbArg - 4)
    if ((parameterArea & 3) !== 0 || !Memory_IsValidRange(parameterArea, 12)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    if (Memory_Read_U32(parameterArea) >>> 0 < 12) {
      return SCE_KERNEL_ERROR_ILLEGAL_SIZE
    }
    Memory_Write_U32(0, parameterArea + 4)
    Memory_Write_U32(-1, parameterArea + 8)
    return 0
  }

  var SCE_TE_THREADID_ALL_USER = -16 // 0xFFFFFFF0

  // NativeThreadEventHandler, a struct of the PSP: size, name[32], threadID,
  // mask, handlerPtr, commonArg.
  var NATIVETHREADEVENTHANDLER_SIZE = 52

  function ThreadEventHandler(name) {
    this.type = SCE_KERNEL_TMID_ThreadEventHandler
    this.uid = 0
    this.name = name
    this.threadID = 0
    this.mask = 0
    this.handlerPtr = 0
    this.commonArg = 0
  }

  function kthread_triggerHandlers(handlers, threadID, type) {
    var thread = currentThreadPtr
    var hadHandlers = false
    var teh
    var i
    if (!handlers) {
      return false
    }
    if (!thread || thread.isStopped()) {
      thread = kthread_get(threadReadyQueue.peek_first())
    }
    for (i = 0; i < handlers.length; i++) {
      teh = kernelObjects.Get(handlers[i], SCE_KERNEL_TMID_ThreadEventHandler)
      if (!teh || (teh.mask & type) === 0) {
        continue
      }
      __KernelCallAddress(
        thread,
        teh.handlerPtr,
        null,
        [type, threadID, teh.commonArg],
        3,
        true,
        0
      )
      hadHandlers = true
    }
    return hadHandlers
  }

  // isKernel is not used: PPSSPP looks at the handlers of the user threads in
  // both cases.
  function __KernelThreadTriggerEvent(isKernel, threadID, type) {
    var hadExactHandlers = kthread_triggerHandlers(
      threadEventHandlers[threadID],
      threadID,
      type
    )
    var hadKindHandlers = kthread_triggerHandlers(
      threadEventHandlers[SCE_TE_THREADID_ALL_USER],
      threadID,
      type
    )
    return hadKindHandlers || hadExactHandlers
  }

  function sceKernelRegisterThreadEventHandler(
    name,
    threadID,
    mask,
    handlerPtr,
    commonArg
  ) {
    var teh
    var uid
    threadID = threadID | 0
    if (name === null || name === undefined) {
      return SCE_KERNEL_ERROR_ERROR
    }
    // "atexit"?
    if (threadID === 0 && mask !== THREADEVENT_EXIT) {
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }
    if (!kthread_get(threadID) && threadID !== SCE_TE_THREADID_ALL_USER) {
      return SCE_KERNEL_ERROR_UNKNOWN_THID
    }
    if ((mask & ~THREADEVENT_SUPPORTED) !== 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_MASK
    }

    teh = new ThreadEventHandler(name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH))
    teh.threadID = threadID
    teh.mask = mask
    teh.handlerPtr = handlerPtr
    teh.commonArg = commonArg

    uid = kernelObjects.Create(teh)
    if (!threadEventHandlers[threadID]) {
      threadEventHandlers[threadID] = []
    }
    threadEventHandlers[threadID].push(uid)
    return uid
  }

  function sceKernelReleaseThreadEventHandler(uid) {
    var teh = kernelObjects.Get(uid, SCE_KERNEL_TMID_ThreadEventHandler)
    if (!teh) {
      return SCE_KERNEL_ERROR_UNKNOWN_TEID
    }
    HLEKernel_RemoveWaitingThread(threadEventHandlers[teh.threadID], uid)
    kernelObjects.Destroy(uid, SCE_KERNEL_TMID_ThreadEventHandler)
    return 0
  }

  function sceKernelReferThreadEventHandlerStatus(uid, infoPtr) {
    var teh = kernelObjects.Get(uid, SCE_KERNEL_TMID_ThreadEventHandler)
    if (!teh) {
      return SCE_KERNEL_ERROR_UNKNOWN_TEID
    }
    if (
      Memory_IsValidRange(infoPtr, NATIVETHREADEVENTHANDLER_SIZE) &&
      Memory_Read_U32(infoPtr) !== 0
    ) {
      Memory_Write_U32(NATIVETHREADEVENTHANDLER_SIZE, infoPtr)
      Memory_WriteString(infoPtr + 4, teh.name, 32)
      Memory_Write_U32(teh.threadID, infoPtr + 36)
      Memory_Write_U32(teh.mask, infoPtr + 40)
      Memory_Write_U32(teh.handlerPtr, infoPtr + 44)
      Memory_Write_U32(teh.commonArg, infoPtr + 48)
    }
    return 0
  }

  // Core/HLE/HLEHelperThread.cpp: a kernel thread that runs our code.
  //   new HLEHelperThread(name, instructions, instrCount, prio, stacksize)
  //   new HLEHelperThread(name, module, func, prio, stacksize)
  // Where the C++ deletes it, call its Delete().
  function HLEHelperThread(threadName, code, count, prio, stacksize) {
    var instructions = code
    var bytes
    var i
    this.id_ = 0
    this.entry_ = 0
    if (typeof code === "string") {
      // jr ra, with the syscall in its delay slot.
      bytes = 8
      this.AllocEntry(bytes)
      Memory_Write_U32(MIPS_MAKE_JR_RA(), this.entry_)
      Memory_Write_U32(MIPS_MAKE_SYSCALL(code, count), this.entry_ + 4)
    } else {
      bytes = count * 4 + 8
      this.AllocEntry(bytes)
      for (i = 0; i < count; i++) {
        Memory_Write_U32(instructions[i], this.entry_ + i * 4)
      }
      // Just to simplify things, we add the return here.
      Memory_Write_U32(MIPS_MAKE_JR_RA(), this.entry_ + count * 4)
      Memory_Write_U32(MIPS_MAKE_NOP(), this.entry_ + count * 4 + 4)
    }
    // The memory may have held another helper's code, already compiled.
    mips_InvalidateICacheRange(this.entry_, bytes)
    this.Create(threadName, prio, stacksize)
  }

  HLEHelperThread.prototype.Delete = function () {
    if (this.id_ > 0) {
      __KernelDeleteThread(
        this.id_,
        SCE_KERNEL_ERROR_THREAD_TERMINATED,
        "helper deleted"
      )
    }
    if (this.entry_) {
      kernelMemory.Free(this.entry_)
    }
    this.Forget()
  }

  HLEHelperThread.prototype.AllocEntry = function (size) {
    this.entry_ = kernelMemory.Alloc(size, false, "HLEHelper")
    Memory_Memset(this.entry_, 0, size)
  }

  HLEHelperThread.prototype.Create = function (threadName, prio, stacksize) {
    this.id_ = __KernelCreateThreadInternal(
      threadName,
      __KernelGetCurThreadModuleId(),
      this.entry_,
      prio,
      stacksize,
      0x00001000
    )
  }

  HLEHelperThread.prototype.Start = function (a0, a1) {
    __KernelStartThread(this.id_, a0, a1, true)
  }

  HLEHelperThread.prototype.Terminate = function () {
    __KernelStopThread(
      this.id_,
      SCE_KERNEL_ERROR_THREAD_TERMINATED,
      "helper terminated"
    )
  }

  HLEHelperThread.prototype.Stopped = function () {
    return KernelIsThreadDormant(this.id_)
  }

  HLEHelperThread.prototype.ChangePriority = function (prio) {
    KernelChangeThreadPriority(this.id_, prio)
  }

  HLEHelperThread.prototype.Resume = function (waitType, uid, result) {
    if (!HLEKernel_ResumeFromWait(this.id_, waitType, uid, result)) {
      ERROR_LOG("HLE", "Failed to wake helper thread from wait")
    }
  }

  HLEHelperThread.prototype.Forget = function () {
    this.id_ = 0
    this.entry_ = 0
  }

  HLEHelperThread.prototype.Entry = function () {
    return this.entry_
  }

  HLEHelperThread.prototype.Id = function () {
    return this.id_
  }
