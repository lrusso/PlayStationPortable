  // Core/HLE/sceGe.cpp: the system functions of the GE, the threads that wait for
  // it and the callbacks of its interrupts. The lists run in gpucommon.js.
  //
  // JS: a list always runs inside of the syscall, never split over the GE
  // (hleSplitSyscallOverGe), which was only for the debugger.
  var LIST_ID_MAGIC = 0x35000000
  var GE_CALLBACKS = 16

  var ge_callback_data = [] // { signal_func, signal_arg, finish_func, finish_arg }
  var ge_used_callbacks = []
  var ge_listWaitingThreads = {} // list id: thread ids
  var ge_drawWaitingThreads = []
  var ge_pending_cb = [] // { listid, pc, cmd }
  var ge_syncEvent = -1
  var ge_interruptEvent = -1
  var ge_intrHandler = null

  // GeIntrHandler::run
  function ge_RunInterrupt(pend) {
    var intrdata
    var dl
    var cmd
    var subintr = -1
    var handler
    var oldSdk = sceKernelGetCompiledSdkVersion() >>> 0 <= 0x02000010
    if (ge_pending_cb.length === 0) {
      // sceGeBreak(1) got there first. If interrupts were off, this one had
      // already been raised.
      return false
    }
    intrdata = ge_pending_cb[0]
    dl = gpu_getList(intrdata.listid)
    if (!dl) {
      WARN_LOG("sceGe", "GE interrupt: no such list: %d", intrdata.listid)
      return false
    }
    if (!dl.interruptsEnabled) {
      ERROR_LOG("sceGe", "GE interrupt: list has interrupts disabled")
      return false
    }
    gpu_InterruptStart(intrdata.listid)

    cmd = intrdata.cmd
    if (dl.subIntrBase >= 0) {
      switch (dl.signal) {
        case PSP_GE_SIGNAL_SYNC:
        case PSP_GE_SIGNAL_JUMP:
        case PSP_GE_SIGNAL_CALL:
        case PSP_GE_SIGNAL_RET:
          // Do nothing.
          break
        case PSP_GE_SIGNAL_HANDLER_PAUSE:
          if (cmd === GE_CMD_FINISH) {
            subintr = dl.subIntrBase | PSP_GE_SUBINTR_SIGNAL
          }
          break
        default:
          if (cmd === GE_CMD_SIGNAL) {
            subintr = dl.subIntrBase | PSP_GE_SUBINTR_SIGNAL
          } else {
            subintr = dl.subIntrBase | PSP_GE_SUBINTR_FINISH
          }
          break
      }
    }

    if (cmd === GE_CMD_FINISH) {
      if (dl.signal === PSP_GE_SIGNAL_HANDLER_PAUSE) {
        // The pause has been delivered now. It's marked the same way as sceGeBreak
        // does, which is what lets sceGeContinue through again.
        dl.signal = PSP_GE_SIGNAL_HANDLER_SUSPEND
      } else if (dl.state !== PSP_GE_DL_STATE_NONE) {
        // Set the list as complete once the interrupt starts. In other words, not
        // before another interrupt finishes. A list that sceGeBreak(1) reset in
        // the meantime stays that way.
        dl.state = PSP_GE_DL_STATE_COMPLETED
      }
    }

    handler = this.get(subintr)
    if (handler) {
      R[REG_PC] = handler.handlerAddress
      R[MIPS_REG_A0] = dl.subIntrToken & 0xffff
      R[MIPS_REG_A1] = handler.handlerArg
      R[MIPS_REG_A2] = oldSdk ? 0 : intrdata.pc + 4
      // RA is already taken care of in __RunOnePendingInterrupt
      return true
    }

    if (
      dl.signal === PSP_GE_SIGNAL_HANDLER_SUSPEND &&
      cmd === GE_CMD_SIGNAL &&
      oldSdk
    ) {
      ge_QueueAgain(dl)
    }
    ge_pending_cb.shift()
    gpu_InterruptEnd(intrdata.listid)
    // JS: a subintr whose handler has been released comes here too. Seen in GoW.
    gpu_ProcessDLQueue()
    return false
  }

  // After the handler of a SUSPEND signal, before sdkver 0x02000010.
  function ge_QueueAgain(dl) {
    if (
      dl.state !== PSP_GE_DL_STATE_NONE &&
      dl.state !== PSP_GE_DL_STATE_COMPLETED
    ) {
      dl.state = PSP_GE_DL_STATE_QUEUED
    }
  }

  // GeIntrHandler::handleResult
  function ge_HandleResult(pend) {
    var intrdata
    var dl
    if (ge_pending_cb.length === 0) {
      ERROR_LOG("sceGe", "GE interrupt finished with nothing pending")
      return
    }
    intrdata = ge_pending_cb.shift()
    dl = gpu_getList(intrdata.listid)
    if (!dl || !dl.interruptsEnabled) {
      ERROR_LOG("sceGe", "GE interrupt finished for a bad list")
      return
    }
    if (
      intrdata.cmd === GE_CMD_SIGNAL &&
      dl.signal === PSP_GE_SIGNAL_HANDLER_SUSPEND &&
      sceKernelGetCompiledSdkVersion() >>> 0 <= 0x02000010
    ) {
      ge_QueueAgain(dl)
    }
    gpu_InterruptEnd(intrdata.listid)
    gpu_ProcessDLQueue()
  }

  // userdata: the id of the list * 2 + the type of the sync
  function __GeExecuteSync(userdata, cyclesLate) {
    var type = userdata & 1
    var listid = userdata >> 1
    gpu_SyncEnd(type, listid, __GeTriggerWait(type, listid))
  }

  function __GeExecuteInterrupt(userdata, cyclesLate) {
    __TriggerInterrupt(PSP_INTR_IMMEDIATE, PSP_GE_INTR, PSP_INTR_SUB_NONE)
  }

  function __GeInit() {
    var i
    ge_callback_data = []
    ge_used_callbacks = []
    for (i = 0; i < GE_CALLBACKS; i++) {
      ge_callback_data.push(null)
      ge_used_callbacks.push(false)
    }
    ge_pending_cb = []
    ge_listWaitingThreads = {}
    ge_drawWaitingThreads = []
    ge_intrHandler = new IntrHandler(PSP_GE_INTR)
    ge_intrHandler.run = ge_RunInterrupt
    ge_intrHandler.handleResult = ge_HandleResult
    __RegisterIntrHandler(PSP_GE_INTR, ge_intrHandler)
    ge_syncEvent = CoreTiming_RegisterEvent("GeSyncEvent", __GeExecuteSync)
    ge_interruptEvent = CoreTiming_RegisterEvent(
      "GeInterruptEvent",
      __GeExecuteInterrupt
    )
  }

  function __GeShutdown() {
    ge_pending_cb = []
    ge_listWaitingThreads = {}
    ge_drawWaitingThreads = []
  }

  // Ends the waits for a list, or for all the drawing, at a time.
  function __GeTriggerSync(type, id, atTicks) {
    var userdata = id * 2 + type
    var future = atTicks - CoreTiming_GetTicks()
    var left
    if (type === GPU_SYNC_DRAW) {
      left = CoreTiming_UnscheduleEvent(ge_syncEvent, userdata)
      if (left > future) {
        future = left
      }
    }
    CoreTiming_ScheduleEvent(future, ge_syncEvent, userdata)
    return true
  }

  function __GeCancelRaisedInterrupts(interruptRunning) {
    var count = __CancelRaisedInterrupts(PSP_GE_INTR)
    // They're raised in the order they were triggered. Hence these are the oldest
    // ones - after the one being handled right now (if any) which is still needed
    // when its handler returns.
    var i = interruptRunning ? 1 : 0
    var dl
    for (; count > 0 && i < ge_pending_cb.length; --count) {
      dl = gpu_getList(ge_pending_cb[i].listid)
      if (dl) {
        dl.pendingInterrupt = false
      }
      ge_pending_cb.splice(i, 1)
    }
  }

  function __GeTriggerInterrupt(listid, pc, atTicks) {
    ge_pending_cb.push({
      listid: listid,
      pc: pc,
      cmd: Memory_Read_U32(pc - 4) >>> 24,
    })
    CoreTiming_ScheduleEvent(
      atTicks - CoreTiming_GetTicks(),
      ge_interruptEvent,
      listid
    )
    return true
  }

  function __GeWaitCurrentThread(type, waitId, reason) {
    var waitType
    if (type === GPU_SYNC_DRAW) {
      ge_drawWaitingThreads.push(__KernelGetCurThread())
      waitType = WAITTYPE_GEDRAWSYNC
    } else {
      if (!ge_listWaitingThreads[waitId]) {
        ge_listWaitingThreads[waitId] = []
      }
      ge_listWaitingThreads[waitId].push(__KernelGetCurThread())
      waitType = WAITTYPE_GELISTSYNC
    }
    __KernelWaitCurThread(waitType, waitId, 0, 0, false, reason)
  }

  // Returns whether it woke a thread.
  function __GeTriggerWait(type, waitId) {
    var isDraw = type === GPU_SYNC_DRAW
    var threads = isDraw
      ? ge_drawWaitingThreads
      : ge_listWaitingThreads[waitId] || []
    var waitType = isDraw ? WAITTYPE_GEDRAWSYNC : WAITTYPE_GELISTSYNC
    var woke = false
    var i
    if (isDraw) {
      ge_drawWaitingThreads = []
    } else {
      ge_listWaitingThreads[waitId] = []
    }
    for (i = 0; i < threads.length; i++) {
      if (HLEKernel_ResumeFromWait(threads[i], waitType, waitId, 0)) {
        woke = true
      }
    }
    gstate_c.textureSyncTimeDomain++
    gpuStats.perFrame.numGEInterrupts++
    return woke
  }

  // Some games spam this, like MediEvil.
  function sceGeEdramGetAddr() {
    hleEatCycles(150)
    return 0x04000000
  }

  function sceGeEdramGetSize() {
    return 0x00200000
  }

  // The calls a PSP-2000 and later switch to their 4MB of VRAM with. We have the
  // PSP-1000's 2MB, and answer as it does (gpu/ge/kernel/edramsize).
  function sceGeEdramGetHwSize() {
    return 0x00200000
  }

  function sceGeEdramSetSize(size) {
    return size === 0x00200000 ? 0 : SCE_KERNEL_ERROR_INVALID_SIZE
  }

  // The id for the game of what gpu_EnqueueList returned.
  function ge_EnQueue(listAddress, stallAddress, callbackId, params, head) {
    var listID = gpu_EnqueueList(
      listAddress,
      stallAddress,
      callbackId * 2,
      params,
      head
    )
    var runList = gpu_runList
    // The errors are negative.
    if ((listID | 0) >= 0) {
      listID = LIST_ID_MAGIC ^ listID
    }
    if (runList) {
      gpu_ProcessDLQueue()
    }
    return listID
  }

  function sceGeListEnQueue(listAddress, stallAddress, callbackId, params) {
    var listID = ge_EnQueue(
      listAddress,
      stallAddress,
      callbackId,
      params,
      false
    )
    hleEatCycles(490)
    hleCoreTimingForceCheck()
    return listID
  }

  function sceGeListEnQueueHead(listAddress, stallAddress, callbackId, params) {
    var listID = ge_EnQueue(listAddress, stallAddress, callbackId, params, true)
    hleEatCycles(480)
    hleCoreTimingForceCheck()
    return listID
  }

  function sceGeListDeQueue(listID) {
    var result = gpu_DequeueList(LIST_ID_MAGIC ^ listID)
    hleReSchedule("dlist dequeued")
    return result
  }

  function sceGeListUpdateStallAddr(listID, stallAddress) {
    var result
    // Advance() might cause an interrupt, so defer the Advance but do it ASAP.
    // Final Fantasy Type-0 has a graphical artifact without this (timing issue.)
    hleEatCycles(190)
    hleCoreTimingForceCheck()
    result = gpu_UpdateStall(LIST_ID_MAGIC ^ listID, stallAddress)
    if (gpu_runList) {
      gpu_ProcessDLQueue()
    }
    return result
  }

  // 0 : wait for completion. 1:check and return
  function sceGeListSync(listID, mode) {
    hleEatCycles(220) // Fudged without measuring, copying sceGeContinue.
    gstate_c.textureSyncTimeDomain++
    return gpu_ListSync(LIST_ID_MAGIC ^ listID, mode)
  }

  function sceGeDrawSync(mode) {
    var result
    var fb
    // wait/check entire drawing state
    if (g_CompatFlags.DrawSyncEatCycles) {
      // Crash Tag Team Racing and a few Gundam games
      hleEatCycles(500000)
    } else if (!g_CompatFlags.DrawSyncInstant) {
      hleEatCycles(1240)
    }
    gstate_c.textureSyncTimeDomain++
    result = gpu_DrawSync(mode)
    if (mode === 0 && g_CompatFlags.ColorPickingDrawSyncReadback) {
      // The game waits for its picking pass here and then reads it from VRAM. It
      // renders to one of two buffers, so read back the one the last list drew to.
      fb = 0x04000000 | gstate_getFrameBufRawAddress()
      if (fb === 0x04000000 || fb === 0x04080000) {
        gpu_PerformReadbackToMemory(fb, 0x00044000)
      }
    }
    return result
  }

  function sceGeContinue() {
    var ret = gpu_Continue()
    if (gpu_runList) {
      gpu_ProcessDLQueue()
    }
    hleEatCycles(220)
    hleReSchedule("ge continue")
    return ret
  }

  // mode 0: current dlist. 1: all drawing
  function sceGeBreak(mode, unknownPtr) {
    var result
    if (mode > 1) {
      return SCE_KERNEL_ERROR_INVALID_MODE
    }
    // Not sure what this is supposed to be for...
    if ((unknownPtr | 0) < 0 || ((unknownPtr + 16) | 0) < 0) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    result = gpu_Break(mode) | 0
    if (result >= 0 && mode === 0) {
      return LIST_ID_MAGIC ^ result
    }
    return result
  }

  function ge_SetSubIntr(subintr, func, arg) {
    if (func !== 0) {
      sceKernelRegisterSubIntrHandler(PSP_GE_INTR, subintr, func, arg)
      sceKernelEnableSubIntr(PSP_GE_INTR, subintr)
    }
  }

  // structAddr: a PspGeCallbackData.
  function sceGeSetCallback(structAddr) {
    var cbID = ge_used_callbacks.indexOf(false)
    var data
    if (cbID === -1) {
      return SCE_KERNEL_ERROR_OUT_OF_MEMORY
    }
    ge_used_callbacks[cbID] = true
    data = {
      signal_func: Memory_Read_U32(structAddr) >>> 0,
      signal_arg: Memory_Read_U32(structAddr + 4) >>> 0,
      finish_func: Memory_Read_U32(structAddr + 8) >>> 0,
      finish_arg: Memory_Read_U32(structAddr + 12) >>> 0,
    }
    ge_callback_data[cbID] = data
    ge_SetSubIntr(
      (cbID * 2) | PSP_GE_SUBINTR_FINISH,
      data.finish_func,
      data.finish_arg
    )
    ge_SetSubIntr(
      (cbID * 2) | PSP_GE_SUBINTR_SIGNAL,
      data.signal_func,
      data.signal_arg
    )
    return cbID
  }

  function sceGeUnsetCallback(cbID) {
    if (cbID >= GE_CALLBACKS) {
      return SCE_KERNEL_ERROR_INVALID_ID
    }
    if (ge_used_callbacks[cbID]) {
      sceKernelReleaseSubIntrHandler(
        PSP_GE_INTR,
        (cbID * 2) | PSP_GE_SUBINTR_FINISH
      )
      sceKernelReleaseSubIntrHandler(
        PSP_GE_INTR,
        (cbID * 2) | PSP_GE_SUBINTR_SIGNAL
      )
    }
    ge_used_callbacks[cbID] = false
    return 0
  }

  // Points to 512 32-bit words, where we can probably layout the context however
  // we want unless some insane game pokes it and relies on it...
  function sceGeSaveContext(ctxAddr) {
    if (gpu_BusyDrawing()) {
      // Real error code.
      return -1
    }
    if (Memory_IsValidRange(ctxAddr, 512 * 4)) {
      gstate_Save(ctxAddr)
    }
    return 0
  }

  function sceGeRestoreContext(ctxAddr) {
    if (gpu_BusyDrawing()) {
      return SCE_KERNEL_ERROR_BUSY
    }
    if (Memory_IsValidRange(ctxAddr, 512 * 4)) {
      gstate_Restore(ctxAddr)
    }
    gpu_ReapplyGfxState()
    return 0
  }

  function sceGeGetMtx(type, matrixPtr) {
    var size = type === GE_MTX_PROJECTION ? 16 : 12
    if (!Memory_IsValidRange(matrixPtr, size * 4)) {
      return -1
    }
    if (!gpu_GetMatrix24(type, matrixPtr, 0)) {
      return SCE_KERNEL_ERROR_INVALID_INDEX
    }
    return 0
  }

  // Does not mask away the high bits. But matrix regs don't read back.
  function sceGeGetCmd(cmd) {
    if (cmd < 0 || cmd >= 256) {
      return SCE_KERNEL_ERROR_INVALID_INDEX
    }
    switch (cmd) {
      case GE_CMD_BONEMATRIXDATA:
      case GE_CMD_WORLDMATRIXDATA:
      case GE_CMD_VIEWMATRIXDATA:
      case GE_CMD_PROJMATRIXDATA:
      case GE_CMD_TGENMATRIXDATA:
        return gstate[cmd] & 0xff000000
      case GE_CMD_BONEMATRIXNUMBER:
        return gstate[cmd] & 0xff00007f
      case GE_CMD_WORLDMATRIXNUMBER:
      case GE_CMD_VIEWMATRIXNUMBER:
      case GE_CMD_PROJMATRIXNUMBER:
      case GE_CMD_TGENMATRIXNUMBER:
        return gstate[cmd] & 0xff00000f
    }
    return gstate[cmd]
  }

  function sceGeGetStack(index, stackPtr) {
    return gpu_GetStack(index, stackPtr)
  }

  function sceGeEdramSetAddrTranslation(size) {
    if (
      (size !== 0 && (size < 0x200 || size > 0x1000)) ||
      (size & (size - 1)) !== 0
    ) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    return gpu_SetAddrTranslation(size)
  }

  var ge_functions = [
    [0xe47e40e4, sceGeEdramGetAddr, "sceGeEdramGetAddr", "x", ""],
    [0xab49e76a, sceGeListEnQueue, "sceGeListEnQueue", "x", "xxip"],
    [0x1c0d95a6, sceGeListEnQueueHead, "sceGeListEnQueueHead", "x", "xxip"],
    [
      0xe0d68148,
      sceGeListUpdateStallAddr,
      "sceGeListUpdateStallAddr",
      "i",
      "xx",
    ],
    [0x03444eb4, sceGeListSync, "sceGeListSync", "x", "xx"],
    [0xb287bd61, sceGeDrawSync, "sceGeDrawSync", "x", "x"],
    [0xb448ec0d, sceGeBreak, "sceGeBreak", "i", "xx"],
    [0x4c06e472, sceGeContinue, "sceGeContinue", "i", ""],
    [0xa4fc06a4, sceGeSetCallback, "sceGeSetCallback", "i", "p"],
    [0x05db22ce, sceGeUnsetCallback, "sceGeUnsetCallback", "i", "x"],
    [0x1f6752ad, sceGeEdramGetSize, "sceGeEdramGetSize", "x", ""],
    [
      0xb77905ea,
      sceGeEdramSetAddrTranslation,
      "sceGeEdramSetAddrTranslation",
      "x",
      "x",
    ],
    [0xdc93cfef, sceGeGetCmd, "sceGeGetCmd", "x", "i"],
    [0x57c8945b, sceGeGetMtx, "sceGeGetMtx", "i", "ip"],
    [0x438a385a, sceGeSaveContext, "sceGeSaveContext", "x", "x"],
    [0x0bf608fb, sceGeRestoreContext, "sceGeRestoreContext", "x", "x"],
    [0x5fb86ab0, sceGeListDeQueue, "sceGeListDeQueue", "i", "x"],
    [0xe66cb92e, sceGeGetStack, "sceGeGetStack", "i", "ix"],
    // Driver only.
    [0x547ec5f0, sceGeEdramGetHwSize, "sceGeEdramGetHwSize", "x", ""],
    [0xd8633888, sceGeEdramSetSize, "sceGeEdramSetSize", "i", "x"],
  ]

  function Register_sceGe_user() {
    RegisterHLEModule("sceGe_user", ge_functions)
  }

  // Same function set as sceGe_user; imported by kernel modules like chfont.prx
  // using the driver NIDs (e.g. 0xE47E40E4 = sceGeEdramGetAddr).
  function Register_sceGe_driver() {
    RegisterHLEModule("sceGe_driver", ge_functions)
  }
