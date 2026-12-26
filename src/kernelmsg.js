  // Core/HLE/sceKernelMbx.cpp, Core/HLE/sceKernelMsgPipe.cpp: message boxes and
  // message pipes.
  var SCE_KERNEL_MBA_THPRI = 0x100
  var SCE_KERNEL_MBA_MSPRI = 0x400
  var SCE_KERNEL_MBA_ATTR_KNOWN = SCE_KERNEL_MBA_THPRI | SCE_KERNEL_MBA_MSPRI

  var PSP_MBX_ERROR_DUPLICATE_MSG = SCE_KERNEL_ERROR_MESSAGEBOX_DUPLICATE_MESSAGE

  // NativeMbxPacket, in the memory of the game: next, then u8 priority.
  var MBXPACKET_SIZE = 8
  var MBXPACKET_PRIORITY = 4

  function MbxWaitingThread(threadID, packetAddr) {
    this.threadID = threadID
    this.packetAddr = packetAddr
    this.pausedTimeout = 0
  }

  function Mbx(name, attr) {
    this.type = SCE_KERNEL_TMID_Mbox
    this.name = name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
    this.attr = attr
    this.numWaitThreads = 0
    this.numMessages = 0
    this.packetListHead = 0
    this.waitingThreads = [] // of MbxWaitingThread
    // Key is the callback id it was for, or if no callback, the thread id.
    this.pausedWaits = {}
  }

  Mbx.prototype.AddWaitingThread = function (id, addr) {
    var waiting = new MbxWaitingThread(id, addr)
    var prio
    var i
    if (this.attr & SCE_KERNEL_MBA_THPRI) {
      prio = __KernelGetThreadPrio(id)
      for (i = 0; i < this.waitingThreads.length; i++) {
        if (prio < __KernelGetThreadPrio(this.waitingThreads[i].threadID)) {
          this.waitingThreads.splice(i, 0, waiting)
          return
        }
      }
    }
    this.waitingThreads.push(waiting)
  }

  Mbx.prototype.AddInitialMessage = function (ptr) {
    this.numMessages++
    Memory_Write_U32(ptr, ptr)
    this.packetListHead = ptr
  }

  Mbx.prototype.AddFirstMessage = function (endPtr, ptr) {
    this.numMessages++
    Memory_Write_U32(this.packetListHead, ptr)
    Memory_Write_U32(ptr, endPtr)
    this.packetListHead = ptr
  }

  Mbx.prototype.AddLastMessage = function (endPtr, ptr) {
    this.numMessages++
    Memory_Write_U32(ptr, endPtr)
    Memory_Write_U32(this.packetListHead, ptr)
  }

  Mbx.prototype.AddMessage = function (beforePtr, afterPtr, ptr) {
    this.numMessages++
    Memory_Write_U32(afterPtr, ptr)
    Memory_Write_U32(ptr, beforePtr)
  }

  // receivePtr must be valid.
  Mbx.prototype.ReceiveMessage = function (receivePtr) {
    var ptr = this.packetListHead
    var next
    var c = 0
    if (!Memory_IsValid4AlignedAddress(ptr)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }

    // Check over the linked list and reset the head.
    while (true) {
      next = Memory_Read_U32(this.packetListHead)
      if (!Memory_IsValid4AlignedAddress(next)) {
        return SCE_KERNEL_ERROR_ILLEGAL_ADDR
      }
      if (next === ptr) {
        if (this.packetListHead !== ptr) {
          next = Memory_Read_U32(next)
          Memory_Write_U32(next, this.packetListHead)
          this.packetListHead = next
          break
        }
        if (c < this.numMessages - 1) {
          return PSP_MBX_ERROR_DUPLICATE_MSG
        }
        this.packetListHead = 0
        break
      }

      this.packetListHead = next
      c++
      // The list is circular and should come back around to ptr within
      // numMessages steps. A corrupt list can contain a loop that doesn't
      // include ptr: every pointer in it is valid, so nothing else stops us.
      if (c > this.numMessages) {
        ERROR_LOG("sceKernel", "Mbx message list doesn't loop back to the head")
        return SCE_KERNEL_ERROR_ILLEGAL_ADDR
      }
    }

    // Tell the receiver about the message.
    Memory_Write_U32(ptr, receivePtr)
    this.numMessages--
    return 0
  }

  function __KernelMbxInit() {
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_MBX,
      __KernelMbxBeginCallback,
      __KernelMbxEndCallback,
      __KernelMbxTimeout
    )
  }

  function __KernelUnlockMbxForThread(m, th, result, woke) {
    if (!HLEKernel_VerifyWait(th, WAITTYPE_MBX, m.uid)) {
      return true
    }
    HLEKernel_WriteRemainingTimeout(
      th.threadID,
      __KernelGetWaitTimeoutPtr(th.threadID)
    )
    __KernelResumeThreadFromWait(th.threadID, result)
    woke.value = true
    return true
  }

  function __KernelUnlockMbxForThreadCheck(m, waitData, result, woke) {
    if (
      m.numMessages > 0 &&
      __KernelUnlockMbxForThread(m, waitData, 0, woke)
    ) {
      m.ReceiveMessage(waitData.packetAddr)
      return true
    }
    return false
  }

  function __KernelMbxBeginCallback(threadID, prevCallbackId) {
    var result = HLEKernel_WaitBeginCallback(
      SCE_KERNEL_TMID_Mbox,
      WAITTYPE_MBX,
      threadID,
      prevCallbackId
    )
    if (result === HLEKernel_WAIT_CB_BAD_WAIT_DATA) {
      ERROR_LOG("sceKernel", "sceKernelReceiveMbxCB: wait not found to pause for callback")
    } else if (result !== HLEKernel_WAIT_CB_SUCCESS) {
      WARN_LOG("sceKernel", "sceKernelReceiveMbxCB: beginning callback with bad wait id?")
    }
  }

  function __KernelMbxEndCallback(threadID, prevCallbackId) {
    HLEKernel_WaitEndCallback(
      SCE_KERNEL_TMID_Mbox,
      WAITTYPE_MBX,
      threadID,
      prevCallbackId,
      __KernelUnlockMbxForThreadCheck
    )
  }

  function __KernelMbxTimeout(threadID, cyclesLate) {
    HLEKernel_WaitExecTimeout(SCE_KERNEL_TMID_Mbox, WAITTYPE_MBX, threadID)
  }

  function sceKernelCreateMbx(name, attr, optAddr) {
    if (name === null) {
      return SCE_KERNEL_ERROR_ERROR
    }
    // Accepts 0x000 - 0x0FF, 0x100 - 0x1FF, and 0x400 - 0x4FF.
    if ((attr & ~SCE_KERNEL_MBA_ATTR_KNOWN & ~0xff) !== 0) {
      WARN_LOG("sceKernel", "sceKernelCreateMbx: invalid attr %08x", attr)
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }
    // threadman.prx never reads through optAddr.
    return kernelObjects.Create(new Mbx(name, attr))
  }

  function sceKernelDeleteMbx(id) {
    var m = kernelObjects.Get(id, SCE_KERNEL_TMID_Mbox)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MBXID
    }
    if (
      HLEKernel_ClearWaitingThreads(
        m,
        SCE_KERNEL_ERROR_WAIT_DELETE,
        __KernelUnlockMbxForThread
      )
    ) {
      hleReSchedule("mbx deleted")
    }
    kernelObjects.Destroy(id, SCE_KERNEL_TMID_Mbox)
    return 0
  }

  function sceKernelSendMbx(id, packetAddr) {
    var m = kernelObjects.Get(id, SCE_KERNEL_TMID_Mbox)
    var priority
    var inserted
    var woke
    var next
    var prev
    var i
    var n
    var t
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MBXID
    }
    if (!Memory_IsValidRange(packetAddr, MBXPACKET_SIZE)) {
      return -1
    }
    packetAddr = packetAddr | 0

    // If the queue is empty, maybe someone is waiting.
    // We have to check them first, they might've timed out.
    if (m.numMessages === 0) {
      woke = { value: false }
      while (m.waitingThreads.length) {
        i =
          (m.attr & SCE_KERNEL_MBA_THPRI) !== 0
            ? HLEKernel_FindBestPriorityWaiter(m.waitingThreads)
            : 0
        t = m.waitingThreads[i]
        __KernelUnlockMbxForThread(m, t, 0, woke)
        m.waitingThreads.splice(i, 1)

        if (woke.value) {
          Memory_Write_U32(packetAddr, t.packetAddr)
          hleReSchedule("mbx sent")
          // We don't need to do anything else, finish here.
          return 0
        }
      }
    }

    // No threads currently waiting, adding message to queue.
    if (m.numMessages === 0) {
      m.AddInitialMessage(packetAddr)
      return 0
    }

    next = m.packetListHead
    prev = 0
    n = m.numMessages
    for (i = 0; i < n; i++) {
      if (next === packetAddr) {
        return PSP_MBX_ERROR_DUPLICATE_MSG
      }
      if (!Memory_IsValid4AlignedAddress(next)) {
        return SCE_KERNEL_ERROR_ILLEGAL_ADDR
      }
      prev = next
      next = Memory_Read_U32(next)
    }

    inserted = false
    if (m.attr & SCE_KERNEL_MBA_MSPRI) {
      priority = Memory_Read_U8(packetAddr + MBXPACKET_PRIORITY)
      for (i = 0; i < n; i++) {
        if (priority < Memory_Read_U8(next + MBXPACKET_PRIORITY)) {
          if (i === 0) {
            m.AddFirstMessage(prev, packetAddr)
          } else {
            m.AddMessage(prev, next, packetAddr)
          }
          inserted = true
          break
        }
        prev = next
        next = Memory_Read_U32(next)
      }
    }
    if (!inserted) {
      m.AddLastMessage(prev, packetAddr)
    }
    return 0
  }

  function __KernelReceiveMbx(id, packetAddrPtr, timeoutPtr, processCallbacks) {
    var m = kernelObjects.Get(id, SCE_KERNEL_TMID_Mbox)
    var threadID
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MBXID
    }

    if (m.numMessages > 0) {
      if (processCallbacks) {
        hleCheckCurrentCallbacks()
      }
      return m.ReceiveMessage(packetAddrPtr)
    }

    threadID = __KernelGetCurThread()
    HLEKernel_RemoveWaitingThread(m.waitingThreads, threadID)
    if (__KernelWaitTimesOutAtOnce(timeoutPtr)) {
      return SCE_KERNEL_ERROR_WAIT_TIMEOUT
    }
    m.AddWaitingThread(threadID, packetAddrPtr)
    __KernelWaitCurThreadWithTimeout(
      WAITTYPE_MBX,
      id,
      0,
      timeoutPtr,
      processCallbacks,
      "mbx waited"
    )
    return 0
  }

  function sceKernelReceiveMbx(id, packetAddrPtr, timeoutPtr) {
    return __KernelReceiveMbx(id, packetAddrPtr, timeoutPtr, false)
  }

  function sceKernelReceiveMbxCB(id, packetAddrPtr, timeoutPtr) {
    return __KernelReceiveMbx(id, packetAddrPtr, timeoutPtr, true)
  }

  function sceKernelPollMbx(id, packetAddrPtr) {
    var m = kernelObjects.Get(id, SCE_KERNEL_TMID_Mbox)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MBXID
    }
    return m.numMessages > 0
      ? m.ReceiveMessage(packetAddrPtr)
      : SCE_KERNEL_ERROR_MBOX_NOMSG
  }

  function sceKernelCancelReceiveMbx(id, numWaitingThreadsAddr) {
    var m = kernelObjects.Get(id, SCE_KERNEL_TMID_Mbox)
    var count
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MBXID
    }

    count = m.waitingThreads.length
    if (
      HLEKernel_ClearWaitingThreads(
        m,
        SCE_KERNEL_ERROR_WAIT_CANCEL,
        __KernelUnlockMbxForThread
      )
    ) {
      hleReSchedule("mbx canceled")
    }

    if (numWaitingThreadsAddr) {
      Memory_Write_U32(count, numWaitingThreadsAddr)
    }
    return 0
  }

  function sceKernelReferMbxStatus(id, infoAddr) {
    var m = kernelObjects.Get(id, SCE_KERNEL_TMID_Mbox)
    var head
    var packet
    var next
    var n
    var i
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MBXID
    }
    // Should we crash the thread somehow?
    if (!Memory_IsValidRange(infoAddr, 52)) {
      return -1
    }

    // The PSP's ReferMbxStatus doesn't just read packetListHead: it goes
    // through the linked list and *updates* firstMessage when the game changed
    // the ->next pointers. Three cases (from the output of pspautotests):
    //
    // 1. NULL in the chain (msgK->next = 0): firstMessage = NULL, and the count
    //    stays unchanged.
    // 2. Self-pointer with count mismatch (msgK->next = msgK, N > 1):
    //    firstMessage = that message. ReceiveMessage then finds a self-pointer
    //    where count > 1 and returns PSP_MBX_ERROR_DUPLICATE_MSG.
    // 3. Extra nodes beyond count: it keeps walking until the node whose
    //    ->next is the original head, and firstMessage = that node.
    head = m.packetListHead
    packet = head
    n = m.numMessages
    for (i = 0; i < n; i++) {
      if (packet === 0 || !Memory_IsValidAddress(packet)) {
        m.packetListHead = 0
        packet = 0
        break
      }
      next = Memory_Read_U32(packet)
      if (next === 0) {
        m.packetListHead = 0
        packet = 0
        break
      }
      if (next === packet) {
        if (n > 1) {
          m.packetListHead = packet
        }
        break
      }
      packet = next
    }
    if (packet !== 0 && packet !== head) {
      // At most numMessages more steps to complete the circle back to head.
      for (i = 0; i < n; i++) {
        if (packet === 0 || !Memory_IsValidAddress(packet)) {
          break
        }
        next = Memory_Read_U32(packet)
        if (next === head) {
          m.packetListHead = packet
          break
        }
        if (next === 0 || next === packet) {
          break
        }
        packet = next
      }
    }

    HLEKernel_CleanupWaitingThreads(WAITTYPE_MBX, id, m.waitingThreads)

    // For whatever reason, it won't write if the size (first member) is 0.
    if (Memory_Read_U32(infoAddr) !== 0) {
      m.numWaitThreads = m.waitingThreads.length
      sync_writeInfo(infoAddr, m.name, [
        m.attr,
        m.numWaitThreads,
        m.numMessages,
        m.packetListHead,
      ])
    }
    return 0
  }

  // -------------------------------------------------------- message pipes

  var SCE_KERNEL_MPA_THFIFO_S = 0x0000
  var SCE_KERNEL_MPA_THPRI_S = 0x0100
  var SCE_KERNEL_MPA_THFIFO_R = 0x0000
  var SCE_KERNEL_MPA_THPRI_R = 0x1000
  var SCE_KERNEL_MPA_HIGHMEM = 0x4000
  var SCE_KERNEL_MPA_KNOWN =
    SCE_KERNEL_MPA_THPRI_S | SCE_KERNEL_MPA_THPRI_R | SCE_KERNEL_MPA_HIGHMEM

  var SCE_KERNEL_MPW_FULL = 0
  var SCE_KERNEL_MPW_ASAP = 1

  var MSGPIPE_WAIT_VALUE_SEND = 0
  var MSGPIPE_WAIT_VALUE_RECV = 1

  function MsgPipeWaitingThread(threadID, bufAddr, bufSize, waitMode, resultAddr) {
    this.threadID = threadID
    this.bufAddr = bufAddr
    this.bufSize = bufSize
    // Free space at the end for receive, valid/free to read bytes from end for
    // send.
    this.freeSize = bufSize
    this.waitMode = waitMode
    this.transferredBytes = resultAddr
    this.pausedTimeout = 0
  }

  MsgPipeWaitingThread.prototype.IsStillWaiting = function (waitID) {
    return HLEKernel_VerifyWait(this, WAITTYPE_MSGPIPE, waitID)
  }

  MsgPipeWaitingThread.prototype.Complete = function (waitID, result) {
    if (this.IsStillWaiting(waitID)) {
      HLEKernel_WriteRemainingTimeout(
        this.threadID,
        __KernelGetWaitTimeoutPtr(this.threadID)
      )
      __KernelResumeThreadFromWait(this.threadID, result)
    }
  }

  MsgPipeWaitingThread.prototype.Cancel = function (waitID, result) {
    this.Complete(waitID, result)
  }

  MsgPipeWaitingThread.prototype.addTransferred = function (len) {
    this.freeSize -= len
    if (Memory_IsValidRange(this.transferredBytes, 4)) {
      Memory_Write_U32(
        Memory_Read_U32(this.transferredBytes) + len,
        this.transferredBytes
      )
    }
  }

  MsgPipeWaitingThread.prototype.ReadBuffer = function (destPtr, len) {
    Memory_Memcpy(destPtr, this.bufAddr + this.bufSize - this.freeSize, len)
    this.addTransferred(len)
  }

  MsgPipeWaitingThread.prototype.WriteBuffer = function (srcPtr, len) {
    Memory_Memcpy(this.bufAddr + (this.bufSize - this.freeSize), srcPtr, len)
    this.addTransferred(len)
  }

  function MsgPipe(name, attr, size, buffer) {
    this.type = SCE_KERNEL_TMID_Mpipe
    this.name = name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
    this.attr = attr
    this.bufSize = size
    this.freeSize = size
    this.numSendWaitThreads = 0
    this.numReceiveWaitThreads = 0
    this.sendWaitingThreads = [] // of MsgPipeWaitingThread
    this.receiveWaitingThreads = []
    // Key is the callback id it was for, or if no callback, the thread id.
    this.pausedSendWaits = {}
    this.pausedReceiveWaits = {}
    this.buffer = buffer
  }

  MsgPipe.prototype.GetUsedSize = function () {
    return this.bufSize - this.freeSize
  }

  MsgPipe.prototype.AddWaitingThread = function (
    list,
    id,
    addr,
    size,
    waitMode,
    transferredBytesAddr
  ) {
    // Start out with 0 transferred bytes while waiting.
    if (Memory_IsValidRange(transferredBytesAddr, 4)) {
      Memory_Write_U32(0, transferredBytesAddr)
    }
    list.push(
      new MsgPipeWaitingThread(id, addr, size, waitMode, transferredBytesAddr)
    )
  }

  MsgPipe.prototype.CheckSendThreads = function () {
    var wokeThreads = false
    var filledSpace = false
    var thread
    var bytesToSend
    this.SortSendThreads()

    while (this.sendWaitingThreads.length && this.freeSize > 0) {
      thread = this.sendWaitingThreads[0]
      bytesToSend = Math.min(thread.freeSize, this.freeSize)

      thread.ReadBuffer(this.buffer + this.GetUsedSize(), bytesToSend)
      this.freeSize -= bytesToSend
      filledSpace = true

      if (thread.waitMode === SCE_KERNEL_MPW_ASAP || thread.freeSize === 0) {
        thread.Complete(this.uid, 0)
        this.sendWaitingThreads.shift()
        wokeThreads = true
      } else {
        // Unlike receives, we don't do partial sends.  Stop at first blocked
        // thread.
        break
      }
    }

    if (filledSpace && this.CheckReceiveThreads()) {
      wokeThreads = true
    }
    return wokeThreads
  }

  // This function should be only ran when the temporary buffer size is not 0
  // (otherwise, data is copied directly to the threads)
  MsgPipe.prototype.CheckReceiveThreads = function () {
    var wokeThreads = false
    var freedSpace = false
    var thread
    var bytesToSend
    this.SortReceiveThreads()

    while (this.receiveWaitingThreads.length && this.GetUsedSize() > 0) {
      thread = this.receiveWaitingThreads[0]
      // Receive as much as possible, even if it's not enough to wake up.
      bytesToSend = Math.min(thread.freeSize, this.GetUsedSize())

      thread.WriteBuffer(this.buffer, bytesToSend)
      this.dropBytes(bytesToSend)
      freedSpace = true

      if (thread.waitMode === SCE_KERNEL_MPW_ASAP || thread.freeSize === 0) {
        thread.Complete(this.uid, 0)
        this.receiveWaitingThreads.shift()
        wokeThreads = true
      } else {
        // Stop at the first that can't wake up.
        break
      }
    }

    if (freedSpace && this.CheckSendThreads()) {
      wokeThreads = true
    }
    return wokeThreads
  }

  // The first bytes were read: puts the unused data at the start of the buffer.
  MsgPipe.prototype.dropBytes = function (bytes) {
    this.freeSize += bytes
    Memory_Memcpy(this.buffer, this.buffer + bytes, this.GetUsedSize())
  }

  MsgPipe.prototype.SortThreads = function (waitingThreads, usePrio) {
    // Clean up any not waiting at the same time.
    HLEKernel_CleanupWaitingThreads(WAITTYPE_MSGPIPE, this.uid, waitingThreads)
    if (usePrio) {
      HLEKernel_SortWaitingThreadsByPriority(waitingThreads)
    }
  }

  MsgPipe.prototype.SortReceiveThreads = function () {
    this.SortThreads(
      this.receiveWaitingThreads,
      (this.attr & SCE_KERNEL_MPA_THPRI_R) !== 0
    )
  }

  MsgPipe.prototype.SortSendThreads = function () {
    this.SortThreads(
      this.sendWaitingThreads,
      (this.attr & SCE_KERNEL_MPA_THPRI_S) !== 0
    )
  }

  function __KernelMsgPipeTimeout(threadID, cyclesLate) {
    HLEKernel_WaitExecTimeout(SCE_KERNEL_TMID_Mpipe, WAITTYPE_MSGPIPE, threadID)
  }

  function __KernelSetMsgPipeTimeout(timeoutPtr) {
    if (timeoutPtr === 0) {
      return true
    }
    // Always at once up to 2us, never from 3us: what threads/msgpipe/send and
    // receive record, where each call comes straight after a checkpoint and the
    // code is presumably cold.
    if (__KernelWaitTimesOutAtOnce(timeoutPtr, 210, 55)) {
      // Don't wait or reschedule, just timeout immediately.
      return false
    }
    __KernelScheduleWaitTimeout(__KernelGetCurThread(), timeoutPtr)
    return true
  }

  // What the bool &needsResched and &needsWait of the C++ give back.
  var msgpipe_needsResched = false
  var msgpipe_needsWait = false

  // __KernelSendMsgPipe, the version with needsResched and needsWait.
  function __KernelSendMsgPipeData(
    m,
    sendBufAddr,
    sendSize,
    waitMode,
    resultAddr,
    poll
  ) {
    var curSendAddr = sendBufAddr
    var thread
    var bytesToSend
    msgpipe_needsResched = false
    msgpipe_needsWait = false

    // If the buffer size is 0, nothing is buffered and all operations wait.
    if (m.bufSize === 0) {
      m.SortReceiveThreads()

      while (m.receiveWaitingThreads.length && sendSize !== 0) {
        thread = m.receiveWaitingThreads[0]

        bytesToSend = Math.min(thread.freeSize, sendSize)
        if (bytesToSend > 0) {
          thread.WriteBuffer(curSendAddr, bytesToSend)
          sendSize -= bytesToSend
          curSendAddr += bytesToSend

          if (thread.freeSize === 0 || thread.waitMode === SCE_KERNEL_MPW_ASAP) {
            thread.Complete(m.uid, 0)
            m.receiveWaitingThreads.shift()
            msgpipe_needsResched = true
          }
        }
      }

      // If there is still data to send and (we want to send all of it or we
      // didn't send anything)
      if (
        sendSize !== 0 &&
        (waitMode !== SCE_KERNEL_MPW_ASAP || curSendAddr === sendBufAddr)
      ) {
        if (poll) {
          // Generally, result is not updated in this case.  But for a 0 size
          // buffer in ASAP mode, it is.
          if (
            Memory_IsValid4AlignedAddress(resultAddr) &&
            waitMode === SCE_KERNEL_MPW_ASAP
          ) {
            Memory_Write_U32(curSendAddr - sendBufAddr, resultAddr)
          }
          return SCE_KERNEL_ERROR_MPP_FULL
        }
        m.AddWaitingThread(
          m.sendWaitingThreads,
          __KernelGetCurThread(),
          curSendAddr,
          sendSize,
          waitMode,
          resultAddr
        )
        msgpipe_needsWait = true
        return 0
      }
    } else {
      if (sendSize > m.bufSize) {
        ERROR_LOG("sceKernel", "__KernelSendMsgPipe(%d): size %d too large for buffer", m.uid, sendSize)
        return SCE_KERNEL_ERROR_ILLEGAL_SIZE
      }

      bytesToSend = 0
      // If others are already waiting, space or not, we have to get in line.
      m.SortSendThreads()
      if (m.sendWaitingThreads.length === 0) {
        if (sendSize <= m.freeSize) {
          bytesToSend = sendSize
        } else if (waitMode === SCE_KERNEL_MPW_ASAP) {
          bytesToSend = m.freeSize
        }
      }

      if (bytesToSend !== 0) {
        Memory_Memcpy(m.buffer + m.GetUsedSize(), sendBufAddr, bytesToSend)
        m.freeSize -= bytesToSend
        curSendAddr += bytesToSend
        sendSize -= bytesToSend

        if (m.CheckReceiveThreads()) {
          msgpipe_needsResched = true
        }
      } else if (sendSize !== 0) {
        if (poll) {
          return SCE_KERNEL_ERROR_MPP_FULL
        }
        m.AddWaitingThread(
          m.sendWaitingThreads,
          __KernelGetCurThread(),
          curSendAddr,
          sendSize,
          waitMode,
          resultAddr
        )
        msgpipe_needsWait = true
        return 0
      }
    }

    // We didn't wait, so update the number of bytes transferred now.
    if (Memory_IsValid4AlignedAddress(resultAddr)) {
      Memory_Write_U32(curSendAddr - sendBufAddr, resultAddr)
    }
    return 0
  }

  // __KernelReceiveMsgPipe, the version with needsResched and needsWait.
  function __KernelReceiveMsgPipeData(
    m,
    receiveBufAddr,
    receiveSize,
    waitMode,
    resultAddr,
    poll
  ) {
    var curReceiveAddr = receiveBufAddr
    var thread
    var bytesToReceive
    msgpipe_needsResched = false
    msgpipe_needsWait = false

    // MsgPipe buffer size is 0, receiving directly from waiting send threads
    if (m.bufSize === 0) {
      m.SortSendThreads()

      // While they're still sending waiting threads (which can send data)
      while (m.sendWaitingThreads.length && receiveSize !== 0) {
        thread = m.sendWaitingThreads[0]

        // For send threads, "freeSize" is "free to be read".
        bytesToReceive = Math.min(thread.freeSize, receiveSize)
        if (bytesToReceive > 0) {
          thread.ReadBuffer(curReceiveAddr, bytesToReceive)
          receiveSize -= bytesToReceive
          curReceiveAddr += bytesToReceive

          if (thread.freeSize === 0 || thread.waitMode === SCE_KERNEL_MPW_ASAP) {
            thread.Complete(m.uid, 0)
            m.sendWaitingThreads.shift()
            msgpipe_needsResched = true
          }
        }
      }

      // All data hasn't been received and (mode isn't ASAP or nothing was
      // received)
      if (
        receiveSize !== 0 &&
        (waitMode !== SCE_KERNEL_MPW_ASAP || curReceiveAddr === receiveBufAddr)
      ) {
        if (poll) {
          // Generally, result is not updated in this case.  But for a 0 size
          // buffer in ASAP mode, it is.
          if (
            Memory_IsValid4AlignedAddress(resultAddr) &&
            waitMode === SCE_KERNEL_MPW_ASAP
          ) {
            Memory_Write_U32(curReceiveAddr - receiveBufAddr, resultAddr)
          }
          return SCE_KERNEL_ERROR_MPP_EMPTY
        }
        m.AddWaitingThread(
          m.receiveWaitingThreads,
          __KernelGetCurThread(),
          curReceiveAddr,
          receiveSize,
          waitMode,
          resultAddr
        )
        msgpipe_needsWait = true
        return 0
      }
    } else {
      // Getting data from the MsgPipe buffer
      if (receiveSize > m.bufSize) {
        ERROR_LOG("sceKernel", "__KernelReceiveMsgPipe(%d): size %d too large for buffer", m.uid, receiveSize)
        return SCE_KERNEL_ERROR_ILLEGAL_SIZE
      }

      while (m.GetUsedSize() > 0) {
        bytesToReceive = Math.min(receiveSize, m.GetUsedSize())
        if (bytesToReceive === 0) {
          break
        }
        Memory_Memcpy(curReceiveAddr, m.buffer, bytesToReceive)
        m.dropBytes(bytesToReceive)
        curReceiveAddr += bytesToReceive
        receiveSize -= bytesToReceive

        m.CheckSendThreads()
      }

      if (
        receiveSize !== 0 &&
        (waitMode !== SCE_KERNEL_MPW_ASAP || curReceiveAddr === receiveBufAddr)
      ) {
        if (poll) {
          return SCE_KERNEL_ERROR_MPP_EMPTY
        }
        m.AddWaitingThread(
          m.receiveWaitingThreads,
          __KernelGetCurThread(),
          curReceiveAddr,
          receiveSize,
          waitMode,
          resultAddr
        )
        msgpipe_needsWait = true
        return 0
      }
    }

    if (Memory_IsValid4AlignedAddress(resultAddr)) {
      Memory_Write_U32(curReceiveAddr - receiveBufAddr, resultAddr)
    }
    return 0
  }

  function __KernelMsgPipeBeginCallback(threadID, prevCallbackId) {
    var waitValue = __KernelGetWaitValue(threadID)
    var timeoutPtr = __KernelGetWaitTimeoutPtr(threadID)
    var uid = __KernelGetWaitID(threadID, WAITTYPE_MSGPIPE)
    var ko = uid === 0 ? null : kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    var send = waitValue === MSGPIPE_WAIT_VALUE_SEND
    if (!ko) {
      WARN_LOG("sceKernel", "msgpipe: beginning callback with bad wait id?")
      return
    }
    if (
      HLEKernel_WaitBeginCallbackList(
        threadID,
        prevCallbackId,
        __KernelWaitTimeoutEvent(),
        send ? ko.sendWaitingThreads : ko.receiveWaitingThreads,
        send ? ko.pausedSendWaits : ko.pausedReceiveWaits,
        timeoutPtr !== 0
      ) === HLEKernel_WAIT_CB_BAD_WAIT_DATA
    ) {
      ERROR_LOG("sceKernel", "msgpipe: wait not found to pause for callback")
    }
  }

  function __KernelCheckResumeMsgPipeSend(m, waitInfo, result, woke) {
    if (!waitInfo.IsStillWaiting(m.uid)) {
      return true
    }
    result = __KernelSendMsgPipeData(
      m,
      waitInfo.bufAddr,
      waitInfo.bufSize,
      waitInfo.waitMode,
      waitInfo.transferredBytes,
      false
    )
    if (msgpipe_needsResched) {
      hleReSchedule(true, "msgpipe data sent")
    }
    // Could not wake up.  May have sent some stuff.
    if (msgpipe_needsWait) {
      return false
    }
    waitInfo.Complete(m.uid, result)
    woke.value = true
    return true
  }

  function __KernelCheckResumeMsgPipeReceive(m, waitInfo, result, woke) {
    if (!waitInfo.IsStillWaiting(m.uid)) {
      return true
    }
    result = __KernelReceiveMsgPipeData(
      m,
      waitInfo.bufAddr,
      waitInfo.bufSize,
      waitInfo.waitMode,
      waitInfo.transferredBytes,
      false
    )
    if (msgpipe_needsResched) {
      hleReSchedule(true, "msgpipe data received")
    }
    if (msgpipe_needsWait) {
      return false
    }
    waitInfo.Complete(m.uid, result)
    woke.value = true
    return true
  }

  function __KernelMsgPipeEndCallback(threadID, prevCallbackId) {
    var waitValue = __KernelGetWaitValue(threadID)
    var uid = __KernelGetWaitID(threadID, WAITTYPE_MSGPIPE)
    var ko = uid === 0 ? null : kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    var send = waitValue === MSGPIPE_WAIT_VALUE_SEND
    var timeoutPtr
    var list
    if (!ko) {
      // Deleted during the callback.
      timeoutPtr = __KernelGetWaitTimeoutPtr(threadID)
      if (timeoutPtr !== 0) {
        Memory_Write_U32(0, timeoutPtr)
      }
      __KernelResumeThreadFromWait(threadID, SCE_KERNEL_ERROR_WAIT_DELETE)
      return
    }

    list = send ? ko.sendWaitingThreads : ko.receiveWaitingThreads
    // When the wait goes on, the function that sends or receives has already
    // added the thread to the list again.
    if (
      HLEKernel_WaitEndCallbackList(
        SCE_KERNEL_TMID_Mpipe,
        WAITTYPE_MSGPIPE,
        threadID,
        prevCallbackId,
        __KernelWaitTimeoutEvent(),
        send
          ? __KernelCheckResumeMsgPipeSend
          : __KernelCheckResumeMsgPipeReceive,
        {},
        list,
        send ? ko.pausedSendWaits : ko.pausedReceiveWaits
      ) === HLEKernel_WAIT_CB_TIMED_OUT
    ) {
      // It was re-added to the the waiting threads list, but it timed out.
      // Let's remove it.
      HLEKernel_RemoveWaitingThread(list, threadID)
    }
  }

  function __KernelMsgPipeInit() {
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_MSGPIPE,
      __KernelMsgPipeBeginCallback,
      __KernelMsgPipeEndCallback,
      __KernelMsgPipeTimeout
    )
  }

  function sceKernelCreateMsgPipe(name, partition, attr, size, optionsPtr) {
    var allocator
    var memBlockPtr = 0
    if (name === null) {
      return SCE_KERNEL_ERROR_NO_MEMORY
    }
    // Only partitions 1-6 exist.
    if (partition < 1 || partition > 6) {
      return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }
    allocator = BlockAllocatorFromID(partition)
    if (!allocator) {
      return SCE_KERNEL_ERROR_ILLEGAL_PERM
    }
    if ((attr & ~SCE_KERNEL_MPA_KNOWN) >>> 0 >= 0x100) {
      WARN_LOG("sceKernel", "sceKernelCreateMsgPipe: invalid attr %08x", attr)
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }

    if (size !== 0) {
      // We ignore the upalign to 256.
      memBlockPtr = allocator.Alloc(
        size,
        (attr & SCE_KERNEL_MPA_HIGHMEM) !== 0,
        "MsgPipe/" + name
      )
      if (memBlockPtr === -1) {
        ERROR_LOG("sceKernel", "sceKernelCreateMsgPipe: failed to allocate %d bytes", size)
        return SCE_KERNEL_ERROR_NO_MEMORY
      }
    }
    return kernelObjects.Create(new MsgPipe(name, attr, size, memBlockPtr))
  }

  function sceKernelDeleteMsgPipe(uid) {
    var m
    var allocator
    var i
    hleEatCycles(900)

    m = kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MPPID
    }

    hleEatCycles(3100)
    if (m.sendWaitingThreads.length || m.receiveWaitingThreads.length) {
      hleEatCycles(4000)
    }

    for (i = 0; i < m.sendWaitingThreads.length; i++) {
      m.sendWaitingThreads[i].Cancel(uid, SCE_KERNEL_ERROR_WAIT_DELETE)
    }
    for (i = 0; i < m.receiveWaitingThreads.length; i++) {
      m.receiveWaitingThreads[i].Cancel(uid, SCE_KERNEL_ERROR_WAIT_DELETE)
    }

    kernelObjects.Destroy(uid, SCE_KERNEL_TMID_Mpipe)
    // The destructor of the C++.
    if (m.buffer !== 0) {
      allocator = BlockAllocatorFromAddr(m.buffer)
      if (allocator) {
        allocator.Free(m.buffer)
      }
    }
    return 0
  }

  // The checks of __KernelValidateSendMsgPipe and __KernelValidateReceiveMsgPipe.
  function __KernelValidateMsgPipe(uid, bufAddr, size, waitMode, tryMode) {
    if (size & 0x80000000) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    if (size !== 0 && !Memory_IsValidAddress(bufAddr)) {
      ERROR_LOG("sceKernel", "msgpipe %d: bad buffer address %08x", uid, bufAddr)
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    if (waitMode !== SCE_KERNEL_MPW_ASAP && waitMode !== SCE_KERNEL_MPW_FULL) {
      ERROR_LOG("sceKernel", "msgpipe %d: invalid wait mode %d", uid, waitMode)
      return SCE_KERNEL_ERROR_ILLEGAL_MODE
    }
    if (!tryMode) {
      if (!__KernelIsDispatchEnabled()) {
        return SCE_KERNEL_ERROR_CAN_NOT_WAIT
      }
      if (__IsInInterrupt()) {
        return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
      }
    }
    return 0
  }

  function __KernelSendMsgPipe(
    m,
    sendBufAddr,
    sendSize,
    waitMode,
    resultAddr,
    timeoutPtr,
    cbEnabled,
    poll
  ) {
    var result
    hleEatCycles(2400)

    result = __KernelSendMsgPipeData(
      m,
      sendBufAddr,
      sendSize,
      waitMode,
      resultAddr,
      poll
    )

    if (msgpipe_needsResched) {
      hleReSchedule(cbEnabled, "msgpipe data sent")
    }

    if (msgpipe_needsWait) {
      if (!__KernelSetMsgPipeTimeout(timeoutPtr)) {
        return SCE_KERNEL_ERROR_WAIT_TIMEOUT
      }
      __KernelWaitCurThread(
        WAITTYPE_MSGPIPE,
        m.uid,
        MSGPIPE_WAIT_VALUE_SEND,
        timeoutPtr,
        cbEnabled,
        "msgpipe send waited"
      )
    }
    return result
  }

  function sceKernelSendMsgPipe(
    uid,
    sendBufAddr,
    sendSize,
    waitMode,
    resultAddr,
    timeoutPtr
  ) {
    var error = __KernelValidateMsgPipe(uid, sendBufAddr, sendSize, waitMode, false)
    var m
    if (error !== 0) {
      return error
    }
    m = kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MPPID
    }
    return __KernelSendMsgPipe(
      m,
      sendBufAddr,
      sendSize,
      waitMode,
      resultAddr,
      timeoutPtr,
      false,
      false
    )
  }

  function sceKernelSendMsgPipeCB(
    uid,
    sendBufAddr,
    sendSize,
    waitMode,
    resultAddr,
    timeoutPtr
  ) {
    var error = __KernelValidateMsgPipe(uid, sendBufAddr, sendSize, waitMode, false)
    var m
    if (error !== 0) {
      return error
    }
    m = kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MPPID
    }
    hleCheckCurrentCallbacks()
    return __KernelSendMsgPipe(
      m,
      sendBufAddr,
      sendSize,
      waitMode,
      resultAddr,
      timeoutPtr,
      true,
      false
    )
  }

  function sceKernelTrySendMsgPipe(
    uid,
    sendBufAddr,
    sendSize,
    waitMode,
    resultAddr
  ) {
    var error = __KernelValidateMsgPipe(uid, sendBufAddr, sendSize, waitMode, true)
    var m
    if (error !== 0) {
      return error
    }
    m = kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MPPID
    }
    return __KernelSendMsgPipe(
      m,
      sendBufAddr,
      sendSize,
      waitMode,
      resultAddr,
      0,
      false,
      true
    )
  }

  function __KernelReceiveMsgPipe(
    m,
    receiveBufAddr,
    receiveSize,
    waitMode,
    resultAddr,
    timeoutPtr,
    cbEnabled,
    poll
  ) {
    var result = __KernelReceiveMsgPipeData(
      m,
      receiveBufAddr,
      receiveSize,
      waitMode,
      resultAddr,
      poll
    )

    if (msgpipe_needsResched) {
      hleReSchedule(cbEnabled, "msgpipe data received")
    }

    if (msgpipe_needsWait) {
      if (!__KernelSetMsgPipeTimeout(timeoutPtr)) {
        return SCE_KERNEL_ERROR_WAIT_TIMEOUT
      }
      __KernelWaitCurThread(
        WAITTYPE_MSGPIPE,
        m.uid,
        MSGPIPE_WAIT_VALUE_RECV,
        timeoutPtr,
        cbEnabled,
        "msgpipe receive waited"
      )
    }
    return result
  }

  function sceKernelReceiveMsgPipe(
    uid,
    receiveBufAddr,
    receiveSize,
    waitMode,
    resultAddr,
    timeoutPtr
  ) {
    var error = __KernelValidateMsgPipe(
      uid,
      receiveBufAddr,
      receiveSize,
      waitMode,
      false
    )
    var m
    if (error !== 0) {
      return error
    }
    m = kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MPPID
    }
    return __KernelReceiveMsgPipe(
      m,
      receiveBufAddr,
      receiveSize,
      waitMode,
      resultAddr,
      timeoutPtr,
      false,
      false
    )
  }

  function sceKernelReceiveMsgPipeCB(
    uid,
    receiveBufAddr,
    receiveSize,
    waitMode,
    resultAddr,
    timeoutPtr
  ) {
    var error = __KernelValidateMsgPipe(
      uid,
      receiveBufAddr,
      receiveSize,
      waitMode,
      false
    )
    var m
    if (error !== 0) {
      return error
    }
    m = kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MPPID
    }
    hleCheckCurrentCallbacks()
    return __KernelReceiveMsgPipe(
      m,
      receiveBufAddr,
      receiveSize,
      waitMode,
      resultAddr,
      timeoutPtr,
      true,
      false
    )
  }

  function sceKernelTryReceiveMsgPipe(
    uid,
    receiveBufAddr,
    receiveSize,
    waitMode,
    resultAddr
  ) {
    var error = __KernelValidateMsgPipe(
      uid,
      receiveBufAddr,
      receiveSize,
      waitMode,
      true
    )
    var m
    if (error !== 0) {
      return error
    }
    m = kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MPPID
    }
    return __KernelReceiveMsgPipe(
      m,
      receiveBufAddr,
      receiveSize,
      waitMode,
      resultAddr,
      0,
      false,
      true
    )
  }

  function sceKernelCancelMsgPipe(uid, numSendThreadsAddr, numReceiveThreadsAddr) {
    var m
    var i
    hleEatCycles(900)

    m = kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MPPID
    }

    hleEatCycles(1100)
    if (m.sendWaitingThreads.length || m.receiveWaitingThreads.length) {
      hleEatCycles(4000)
    }

    if (Memory_IsValid4AlignedAddress(numSendThreadsAddr)) {
      Memory_Write_U32(m.sendWaitingThreads.length, numSendThreadsAddr)
    }
    if (Memory_IsValid4AlignedAddress(numReceiveThreadsAddr)) {
      Memory_Write_U32(m.receiveWaitingThreads.length, numReceiveThreadsAddr)
    }

    for (i = 0; i < m.sendWaitingThreads.length; i++) {
      m.sendWaitingThreads[i].Cancel(uid, SCE_KERNEL_ERROR_WAIT_CANCEL)
    }
    m.sendWaitingThreads.length = 0
    for (i = 0; i < m.receiveWaitingThreads.length; i++) {
      m.receiveWaitingThreads[i].Cancel(uid, SCE_KERNEL_ERROR_WAIT_CANCEL)
    }
    m.receiveWaitingThreads.length = 0

    // And now the entire buffer is free.
    m.freeSize = m.bufSize
    return 0
  }

  function sceKernelReferMsgPipeStatus(uid, statusPtr) {
    var m = kernelObjects.Get(uid, SCE_KERNEL_TMID_Mpipe)
    if (!m) {
      return SCE_KERNEL_ERROR_UNKNOWN_MPPID
    }
    if (!Memory_IsValidRange(statusPtr, 56)) {
      return -1
    }

    // Clean up any that have timed out.
    m.SortReceiveThreads()
    m.SortSendThreads()

    m.numSendWaitThreads = m.sendWaitingThreads.length
    m.numReceiveWaitThreads = m.receiveWaitingThreads.length
    if (Memory_Read_U32(statusPtr) !== 0) {
      sync_writeInfo(statusPtr, m.name, [
        m.attr,
        m.bufSize,
        m.freeSize,
        m.numSendWaitThreads,
        m.numReceiveWaitThreads,
      ])
    }
    return 0
  }
