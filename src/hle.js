  // Core/HLE/HLE.cpp: the table of the system functions and the syscalls.
  //
  // A module registers its functions as in the tables of PPSSPP:
  //
  //   RegisterHLEModule("sceCtrl", [
  //     [0x1f4011e6, sceCtrlSetSamplingMode, "sceCtrlSetSamplingMode", "x", "i"],
  //     [0x6a2774f3, sceCtrlSetSamplingCycle, "...", "x", "i", HLE_NOT_IN_INTERRUPT],
  //   ])
  //
  // [nid, function or null, name, return type, argument types, flags, stack
  // bytes to clear]. The function takes one parameter for each argument type:
  //   x  unsigned 32 bits (>>> 0)      i  signed 32 bits (| 0)
  //   p  an address (>>> 0)            s  a string (null if not valid)
  //   f  a float                       X, I  64 bits, a Number
  // and returns a Number: x, i, p go to v0; X, I to v0 and v1; f to f0; v, or
  // an undefined result, leaves the registers alone.
  var HLE_NOT_IN_INTERRUPT = 1 << 8
  var HLE_NOT_DISPATCH_SUSPENDED = 1 << 9
  var HLE_CLEAR_STACK_BYTES = 1 << 10
  var HLE_KERNEL_SYSCALL = 1 << 11

  var HLE_AFTER_NOTHING = 0x00
  var HLE_AFTER_RESCHED = 0x01
  var HLE_AFTER_CURRENT_CALLBACKS = 0x02
  var HLE_AFTER_RESCHED_CALLBACKS = 0x08
  var HLE_AFTER_RUN_INTERRUPTS = 0x10
  var HLE_AFTER_SKIP_DEADBEEF = 0x40
  var HLE_AFTER_QUEUED_CALLS = 0x80
  var HLE_AFTER_CORETIMING_FORCE_CHECK = 0x100
  var HLE_SPLIT_SYSCALL_OVER_GE = 0x200
  var HLE_SPLIT_SYSCALL_PART2 = 0x400

  var hle_moduleDB = [] // { name, funcs: [{ID, func, name, ret, args, flags}] }
  var hle_moduleIndex = {}
  var hle_afterSyscall = HLE_AFTER_NOTHING
  var hle_reschedReason = ""
  var hle_enqueuedCalls = [] // { func, args, action }
  var hle_callActions = []
  var hle_delayedResultEvent = -1
  var hle_currentFunc = null
  var hle_splitEatCycles = 0
  var hle_unimplemented = {} // name: calls, for the tools

  function RegisterHLEModule(name, table) {
    var funcs = []
    var byNid = {}
    var i
    var t
    var places
    for (i = 0; i < table.length; i++) {
      t = table[i]
      places = hle_argPlaces(t[4] || "")
      funcs.push({
        ID: t[0] >>> 0,
        func: t[1],
        name: t[2],
        ret: t[3],
        args: t[4] || "",
        flags: t[5] || 0,
        stackBytesToClear: t[6] || 0,
        kinds: places.kinds,
        regs: places.regs,
      })
      if (byNid[t[0] >>> 0] === undefined) {
        byNid[t[0] >>> 0] = i
      }
    }
    if (!hle_moduleIndex.hasOwnProperty(name)) {
      hle_moduleIndex[name] = hle_moduleDB.length
    }
    hle_moduleDB.push({ name: name, funcs: funcs, byNid: byNid })
  }

  // Where each argument comes from: general registers a0..t3, then the stack.
  // 64-bit pairs start at an even register. Floats have their own registers.
  function hle_argPlaces(types) {
    var kinds = []
    var regs = []
    var r = 0
    var f = 0
    var i
    var kind
    for (i = 0; i < types.length; i++) {
      kind = "ixpsfXI".indexOf(types.charAt(i))
      kinds.push(kind === 2 ? 1 : kind)
      if (kind === 4) {
        regs.push(f++)
      } else {
        if (kind > 4) {
          r = (r + 1) & ~1
        }
        regs.push(r)
        r += kind > 4 ? 2 : 1
      }
    }
    return { kinds: kinds, regs: regs }
  }

  function GetHLEModuleByName(name) {
    var i = GetHLEModuleIndex(name)
    return i < 0 ? null : hle_moduleDB[i]
  }

  function GetHLEModuleIndex(name) {
    return hle_moduleIndex.hasOwnProperty(name) ? hle_moduleIndex[name] : -1
  }

  // The place of a function in its module, or -1.
  function GetHLEFuncIndexByNib(moduleIndex, nid) {
    var module = hle_moduleDB[moduleIndex]
    var f = module.byNid[nid >>> 0]
    if (f === undefined) {
      f = module.byNid[GetHLENidAlias(module.name, nid >>> 0)]
    }
    return f === undefined ? -1 : f
  }

  function GetHLEFunc(moduleName, nid) {
    var m = GetHLEModuleIndex(moduleName)
    var f = m < 0 ? -1 : GetHLEFuncIndexByNib(m, nid)
    return f < 0 ? null : hle_moduleDB[m].funcs[f]
  }

  function GetHLEFuncName(moduleName, nid) {
    var f = GetHLEFunc(moduleName, nid)
    return f ? f.name : null
  }

  function GetNibByName(moduleName, name) {
    var m = GetHLEModuleIndex(moduleName)
    var i
    for (i = 0; m >= 0 && i < hle_moduleDB[m].funcs.length; i++) {
      if (hle_moduleDB[m].funcs[i].name === name) {
        return hle_moduleDB[m].funcs[i].ID
      }
    }
    return -1
  }

  function GetSyscallOp(moduleName, nid) {
    var m = GetHLEModuleIndex(moduleName)
    var f
    if (m < 0) {
      return 0x03ffffcc
    }
    f = GetHLEFuncIndexByNib(m, nid)
    return f < 0 ? 0x0003ffcc | (m << 18) : 0xc | (m << 18) | (f << 6)
  }

  function WriteFuncStub(stubAddr, symAddr) {
    Memory_Write_U32(0x08000000 | ((symAddr & 0x0fffffff) >>> 2), stubAddr)
    Memory_Write_U32(0, stubAddr + 4)
  }

  function WriteFuncMissingStub(stubAddr) {
    Memory_Write_U32(0x03e00008, stubAddr)
    Memory_Write_U32(GetSyscallOp("", 0), stubAddr + 4)
  }

  function WriteHLESyscall(moduleName, nid, address) {
    if (nid === 0) {
      Memory_Write_U32(0x03e00008, address)
      Memory_Write_U32(0, address + 4)
      return true
    }
    if (GetHLEModuleIndex(moduleName) < 0) {
      return false
    }
    Memory_Write_U32(0x03e00008, address)
    Memory_Write_U32(GetSyscallOp(moduleName, nid), address + 4)
    return true
  }

  function hleCheckCurrentCallbacks() {
    hle_afterSyscall |= HLE_AFTER_CURRENT_CALLBACKS
  }

  // hleReSchedule(reason) or hleReSchedule(callbacks, reason)
  function hleReSchedule(callbacks, reason) {
    hle_afterSyscall |= HLE_AFTER_RESCHED
    if (reason === undefined) {
      hle_reschedReason = callbacks
      return
    }
    hle_reschedReason = reason
    if (callbacks) {
      hle_afterSyscall |= HLE_AFTER_RESCHED_CALLBACKS
    }
  }

  function hleRunInterrupts() {
    hle_afterSyscall |= HLE_AFTER_RUN_INTERRUPTS
  }

  function hleSkipDeadbeef() {
    hle_afterSyscall |= HLE_AFTER_SKIP_DEADBEEF
  }

  function hleCoreTimingForceCheck() {
    hle_afterSyscall |= HLE_AFTER_CORETIMING_FORCE_CHECK
  }

  // The rest of the syscall runs after the GE lists (Core_SwitchToGe).
  function hleSplitSyscallOverGe() {
    hle_afterSyscall |= HLE_SPLIT_SYSCALL_OVER_GE
  }

  function hleIsKernelMode() {
    return !!hle_currentFunc && (hle_currentFunc.flags & HLE_KERNEL_SYSCALL) !== 0
  }

  function hleEatCycles(cycles) {
    if (hle_afterSyscall & HLE_SPLIT_SYSCALL_OVER_GE) {
      hle_splitEatCycles = cycles
    } else {
      downcount[0] -= cycles
    }
  }

  function hleEatMicro(us) {
    hleEatCycles(usToCycles(us))
  }

  // Runs a function of the game after this syscall. args is an array of words;
  // action, optional, an object with run(mc), called when it returns: mc.savedV0
  // and mc.savedV1 are the result of the syscall, which it may change.
  function hleEnqueueCall(func, args, action) {
    hle_enqueuedCalls.push({
      func: func,
      args: args.slice(0),
      action: action || null,
    })
    hle_afterSyscall |= HLE_AFTER_QUEUED_CALLS
  }

  // return hleDelayResult(result, "reason", us): the thread gets the result
  // after us microseconds, and the others run meanwhile. result may be 64 bits.
  function hleDelayResult(result, reason, us) {
    var thread
    if (__KernelIsDispatchEnabled() && !__IsInInterrupt()) {
      thread = __KernelGetCurThread()
      hle_delayed[thread] = result
      CoreTiming_ScheduleEvent(usToCycles(us), hle_delayedResultEvent, thread)
      __KernelWaitCurThread(WAITTYPE_HLEDELAY, 1, result | 0, 0, false, reason)
    }
    return result
  }

  var hle_delayed = {}

  function hle_delayResultFinish(threadID) {
    var result = hle_delayed[threadID]
    delete hle_delayed[threadID]
    if (__KernelGetWaitID(threadID, WAITTYPE_HLEDELAY) === 1) {
      __KernelResumeThreadFromWait(threadID, result)
      __KernelReSchedule("woke from hle delay")
    }
  }

  // Ends the hleDelayResult of a thread early. Returns whether it was in one.
  function hleWakeDelayedThread(threadID) {
    var result = hle_delayed[threadID]
    if (__KernelGetWaitID(threadID, WAITTYPE_HLEDELAY) !== 1) {
      return false
    }
    delete hle_delayed[threadID]
    CoreTiming_UnscheduleEvent(hle_delayedResultEvent, threadID)
    __KernelResumeThreadFromWait(threadID, result)
    return true
  }

  function HLEInit() {
    HLEShutdown()
    RegisterAllModules()
    hle_delayedResultEvent = CoreTiming_RegisterEvent(
      "HLEDelayedResult",
      hle_delayResultFinish
    )
  }

  function HLEShutdown() {
    hle_moduleDB = []
    hle_moduleIndex = {}
    hle_afterSyscall = HLE_AFTER_NOTHING
    hle_enqueuedCalls = []
    hle_callActions = []
    hle_delayed = {}
    hle_currentFunc = null
    hle_splitEatCycles = 0
    hle_unimplemented = {}
  }

  // The stack of the calls to the game: HLEMipsCallStack, 4 words
  // (nextOff, then func, actionIndex, argc or ra, v0, v1).
  var HLECALLSTACK_SIZE = 16

  function hle_flushCalls() {
    var sp = (R[29] - HLECALLSTACK_SIZE) | 0
    var calls = hle_enqueuedCalls
    var ra = HLEMipsCallReturnAddress()
    var size
    var i
    var j
    Memory_Write_U32(-1, sp)
    Memory_Write_U32(R[REG_PC], sp + 4)
    Memory_Write_U32(R[2], sp + 8)
    Memory_Write_U32(R[3], sp + 12)
    R[REG_PC] = calls[0].func
    R[31] = ra
    for (i = 0; i < calls[0].args.length; i++) {
      R[4 + i] = calls[0].args[i]
    }
    for (i = calls.length - 1; i >= 0; i--) {
      size = (calls[i].args.length * 4 + HLECALLSTACK_SIZE + 15) & ~15
      sp = (sp - size) | 0
      Memory_Write_U32(size, sp)
      Memory_Write_U32(calls[i].func, sp + 4)
      Memory_Write_U32(calls[i].args.length, sp + 12)
      if (calls[i].action) {
        Memory_Write_U32(hle_callActions.length, sp + 8)
        hle_callActions.push(calls[i].action)
      } else {
        Memory_Write_U32(-1, sp + 8)
      }
      for (j = 0; j < calls[i].args.length; j++) {
        Memory_Write_U32(calls[i].args[j], sp + HLECALLSTACK_SIZE + j * 4)
      }
    }
    R[29] = sp
    hle_enqueuedCalls = []
  }

  // The system function that the calls above return to.
  function HLEReturnFromMipsCall() {
    var sp = R[29]
    var nextOff = Memory_Read_U32(sp)
    var actionIndex = Memory_Read_U32(sp + 8)
    var action = actionIndex >= 0 ? hle_callActions[actionIndex] : null
    var marker
    var mc
    var i
    var argc
    if ((nextOff & 15) !== 0 || !Memory_IsValidAddress(sp + nextOff)) {
      Core_HLEError("Corrupt stack on HLE mips call return")
      return undefined
    }
    if (action) {
      marker = sp
      while (Memory_Read_U32(marker) !== -1) {
        marker = (marker + Memory_Read_U32(marker)) | 0
      }
      mc = new MipsCall()
      mc.savedV0 = Memory_Read_U32(marker + 8)
      mc.savedV1 = Memory_Read_U32(marker + 12)
      hle_callActions[actionIndex] = null
      action.run(mc)
      Memory_Write_U32(mc.savedV0, marker + 8)
      Memory_Write_U32(mc.savedV1, marker + 12)
    }
    sp = (sp + nextOff) | 0
    if (Memory_Read_U32(sp) === -1) {
      R[REG_PC] = Memory_Read_U32(sp + 4)
      R[2] = Memory_Read_U32(sp + 8)
      R[3] = Memory_Read_U32(sp + 12)
      R[29] = sp + HLECALLSTACK_SIZE
      for (i = 0; i < hle_callActions.length && !hle_callActions[i]; i++) {
        // nothing: looks for one still to run
      }
      if (i === hle_callActions.length) {
        hle_callActions = []
      }
      return undefined
    }
    hleSkipDeadbeef()
    R[29] = sp
    R[REG_PC] = Memory_Read_U32(sp + 4)
    R[31] = HLEMipsCallReturnAddress()
    argc = Memory_Read_U32(sp + 12)
    for (i = 0; i < argc; i++) {
      R[4 + i] = Memory_Read_U32(sp + HLECALLSTACK_SIZE + i * 4)
    }
    return undefined
  }

  function hle_setDeadbeefRegs() {
    var i
    R[REG_LLBIT] = 0
    if (g_Config.bSkipDeadbeefFilling) {
      return
    }
    R[1] = 0xdeadbeef
    for (i = 4; i < 16; i++) {
      R[i] = 0xdeadbeef
    }
    R[24] = 0xdeadbeef
    R[25] = 0xdeadbeef
    R[REG_LO] = 0xdeadbeef
    R[REG_HI] = 0xdeadbeef
  }

  function hle_finishSyscall() {
    if (hle_afterSyscall & HLE_SPLIT_SYSCALL_OVER_GE) {
      hle_afterSyscall &= ~HLE_SPLIT_SYSCALL_OVER_GE
      hle_afterSyscall |= HLE_SPLIT_SYSCALL_PART2
      Core_SwitchToGe()
      return
    }
    if (hle_afterSyscall & HLE_SPLIT_SYSCALL_PART2) {
      downcount[0] -= hle_splitEatCycles + 1
      hle_splitEatCycles = 0
    }
    if (hle_afterSyscall & HLE_AFTER_CORETIMING_FORCE_CHECK) {
      CoreTiming_ForceCheck()
    }
    if (!(hle_afterSyscall & HLE_AFTER_SKIP_DEADBEEF)) {
      hle_setDeadbeefRegs()
    }
    if (hle_afterSyscall & HLE_AFTER_QUEUED_CALLS) {
      hle_flushCalls()
    }
    // Read again each time: these may ask for the next ones.
    if (
      hle_afterSyscall & HLE_AFTER_CURRENT_CALLBACKS &&
      !(hle_afterSyscall & HLE_AFTER_RESCHED_CALLBACKS)
    ) {
      __KernelForceCallbacks()
    }
    if (hle_afterSyscall & HLE_AFTER_RUN_INTERRUPTS) {
      __RunOnePendingInterrupt()
    }
    if (hle_afterSyscall & HLE_AFTER_RESCHED_CALLBACKS) {
      __KernelReSchedule(true, hle_reschedReason)
    } else if (hle_afterSyscall & HLE_AFTER_RESCHED) {
      __KernelReSchedule(hle_reschedReason)
    }
    hle_afterSyscall = HLE_AFTER_NOTHING
    hle_reschedReason = ""
  }

  function hleFinishSyscallAfterGe() {
    hle_finishSyscall()
  }

  function hle_arg(kind, r) {
    var v
    if (kind === 4) {
      return F[12 + r]
    }
    v = r < 8 ? R[4 + r] : Memory_Read_U32(R[29] + (r - 8) * 4)
    switch (kind) {
      case 0:
        return v
      case 3:
        return v === 0 ? null : Memory_GetString(v)
      case 5:
      case 6:
        r = r < 8 ? R[5 + r] : Memory_Read_U32(R[29] + (r - 7) * 4)
        return kind === 5 ? u64(v, r) : s64(v, r)
    }
    return v >>> 0
  }

  // Without a list for the arguments: this runs thousands of times a frame.
  function hle_callFunc(info) {
    var k = info.kinds
    var r = info.regs
    var args
    var i
    switch (k.length) {
      case 0:
        return info.func()
      case 1:
        return info.func(hle_arg(k[0], r[0]))
      case 2:
        return info.func(hle_arg(k[0], r[0]), hle_arg(k[1], r[1]))
      case 3:
        return info.func(
          hle_arg(k[0], r[0]),
          hle_arg(k[1], r[1]),
          hle_arg(k[2], r[2])
        )
      case 4:
        return info.func(
          hle_arg(k[0], r[0]),
          hle_arg(k[1], r[1]),
          hle_arg(k[2], r[2]),
          hle_arg(k[3], r[3])
        )
    }
    args = []
    for (i = 0; i < k.length; i++) {
      args.push(hle_arg(k[i], r[i]))
    }
    return info.func.apply(null, args)
  }

  function hle_setReturn(type, v) {
    if (v === undefined || type === "v") {
      return
    }
    if (type === "f") {
      F[0] = v
    } else if (type === "X" || type === "I") {
      R[2] = lo32(v)
      R[3] = hi32(v)
    } else {
      R[2] = v
    }
  }

  // The row of the function of a syscall instruction, or null.
  function GetSyscallFunctionData(op) {
    var callno = (op >>> 6) & 0xfffff
    var module = hle_moduleDB[callno >>> 12]
    return (module && module.funcs[callno & 0xfff]) || null
  }

  // The name of the import without a function that was called: it is known by its
  // stub, where the jal before the return address goes.
  function hle_unresolvedName() {
    var pc = (R[MIPS_REG_RA] - 8) | 0
    var op = Memory_IsValidAddress(pc) ? Memory_Read_U32(pc) : 0
    var found =
      op >>> 26 === 3
        ? KernelFindImportByStubAddr((pc & 0xf0000000) | ((op & 0x3ffffff) << 2))
        : null
    return found ? found.library + "::" + hex8(found.nid) : "?::unresolved"
  }

  function hle_badSyscall(op, info) {
    var module = hle_moduleDB[(op >>> 18) & 0xff]
    var name = info
      ? (module ? module.name : "?") + "::" + info.name
      : hle_unresolvedName()
    if (!hle_unimplemented[name]) {
      ERROR_LOG(
        "HLE",
        "Unimplemented function %s, called at %08x",
        name,
        R[MIPS_REG_RA]
      )
    }
    hle_unimplemented[name] = (hle_unimplemented[name] || 0) + 1
    R[2] = SCE_KERNEL_ERROR_LIBRARY_NOT_YET_LINKED
  }

  // Runs the syscall of an instruction. The pc must already be the one to go on
  // from (the CPU sets it): a function that switches threads changes it.
  function CallSyscall(op) {
    var info = GetSyscallFunctionData(op)
    var bytes
    if (info === null || !info.func) {
      hle_badSyscall(op, info)
      return
    }
    hle_currentFunc = info
    if (info.func === __KernelIdle) {
      __KernelIdle()
      hle_currentFunc = null
      return
    }
    if (info.flags & HLE_CLEAR_STACK_BYTES) {
      bytes = info.stackBytesToClear
      if (R[29] - bytes >= __KernelGetCurThreadStackStart()) {
        Memory_Memset(R[29] - bytes, 0, bytes)
      }
    }
    if (
      info.flags & HLE_NOT_DISPATCH_SUSPENDED &&
      !__KernelIsDispatchEnabled()
    ) {
      R[2] = SCE_KERNEL_ERROR_CAN_NOT_WAIT
    } else if (info.flags & HLE_NOT_IN_INTERRUPT && __IsInInterrupt()) {
      R[2] = SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    } else {
      hle_setReturn(info.ret, hle_callFunc(info))
    }
    if (hle_afterSyscall !== HLE_AFTER_NOTHING) {
      hle_finishSyscall()
    } else {
      hle_setDeadbeefRegs()
    }
    hle_currentFunc = null
  }

  // One word of the variable arguments of a printf: eight in registers, the
  // rest on the stack.
  function hle_varArgWord(index) {
    return index < 8 ? R[4 + index] : Memory_Read_U32(R[29] + (index - 8) * 4)
  }

  // A printf of the emulated program. firstVarArg is the place of the first
  // variable argument, counting a0 as 0. Returns the text, or null.
  function HLEFormatPrintf(fmtAddr, firstVarArg) {
    var fmt = Memory_IsValidAddress(fmtAddr) ? Memory_GetString(fmtAddr) : null
    var index = firstVarArg
    var bad = false
    var text
    if (fmt === null) {
      return null
    }
    text = fmt.replace(
      /%([-+ #0]*)(\*|\d*)(?:\.(\*|\d*))?(hh|h|ll|l|L|j|z|t)?(.)/g,
      function (all, flags, width, prec, size, conv) {
        var lo
        var hi
        var v
        if (conv === "%") {
          return "%"
        }
        if (width === "*") {
          width = String(hle_varArgWord(index++))
        }
        if (prec === "*") {
          prec = String(hle_varArgWord(index++))
        }
        if (conv === "s") {
          lo = hle_varArgWord(index++)
          v = Memory_IsValidAddress(lo) ? Memory_GetString(lo) : null
          bad = bad || v === null
          v = prec === undefined ? String(v) : String(v).slice(0, Number(prec))
          return formatString("%" + flags + width + "s", [v], 0)
        }
        if ("eEfFgG".indexOf(conv) >= 0) {
          // A double, in an even pair.
          index = (index + 1) & ~1
          i_u32[0] = hle_varArgWord(index)
          i_u32[1] = hle_varArgWord(index + 1)
          index += 2
          v = new Float64Array(i_u32.buffer)[0]
          if (conv === "e" || conv === "E") {
            v = v.toExponential(prec === undefined ? 6 : Number(prec))
            return formatString("%" + flags + width + "s", [v], 0)
          }
          return formatString(
            "%" + flags + width + (prec === undefined ? "" : "." + prec) + "f",
            [v],
            0
          )
        }
        if (size === "ll" || size === "j") {
          index = (index + 1) & ~1
          lo = hle_varArgWord(index)
          hi = hle_varArgWord(index + 1)
          index += 2
          v = conv === "d" || conv === "i" ? s64(lo, hi) : u64(lo, hi)
        } else {
          v = hle_varArgWord(index++)
          v = conv === "d" || conv === "i" ? v : v >>> 0
        }
        if (conv === "o") {
          return formatString("%" + flags + width + "s", [v.toString(8)], 0)
        }
        return formatString("%" + flags + width + conv, [v], 0)
      }
    )
    return bad ? null : text
  }
