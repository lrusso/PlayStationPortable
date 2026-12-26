  // Core/HLE/sceIo.cpp and Core/HW/AsyncIOManager.cpp: the files as the games
  // see them (IoFileMgrForUser and StdioForUser).

  // TODO of PPSSPP: report the real free space like the savedata code does.
  var FAKE_FREE_SPACE = (1024 + 512) * 1024 * 1024

  var PSP_O_RDONLY = 0x0001
  var PSP_O_WRONLY = 0x0002
  var PSP_O_RDWR = 0x0003
  var PSP_O_NBLOCK = 0x0010
  var PSP_O_APPEND = 0x0100
  var PSP_O_CREAT = 0x0200
  var PSP_O_TRUNC = 0x0400
  var PSP_O_EXCL = 0x0800
  var PSP_O_NOWAIT = 0x8000
  var PSP_O_NPDRM = 0x40000000

  // chstat
  var SCE_CST_MODE = 0x0001
  var SCE_CST_ATTR = 0x0002
  var SCE_CST_SIZE = 0x0004
  var SCE_CST_CT = 0x0008
  var SCE_CST_AT = 0x0010
  var SCE_CST_MT = 0x0020
  var SCE_CST_PRVT = 0x0040

  var PSP_COUNT_FDS = 64
  var PSP_MIN_FD = 3
  var PSP_STDOUT = 1
  var PSP_STDERR = 2
  var PSP_STDIN = 0

  var SCE_STM_FDIR = 0x1000
  var SCE_STM_FREG = 0x2000
  var SCE_STM_FLNK = 0x4000
  var IO_TYPE_DIR = 0x10
  var IO_TYPE_FILE = 0x20

  // struct SceIoStat: mode, attr, size (64 bits), three ScePspDateTime of 16
  // bytes (creation, access, modification), private[6].
  var SCEIOSTAT_SIZE = 88
  // struct SceIoDirEnt: a SceIoStat, name[256], a pointer (d_private).
  var SCEIODIRENT_NAME = 88
  var SCEIODIRENT_PRIVATE = 344
  var SCEIODIRENT_SIZE = 348

  // IoAsyncOp
  var IOASYNC_NONE = 0
  var IOASYNC_OPEN = 1
  var IOASYNC_CLOSE = 2
  var IOASYNC_READ = 3
  var IOASYNC_WRITE = 4
  var IOASYNC_SEEK = 5
  var IOASYNC_IOCTL = 6

  var asyncNotifyEvent = -1
  var syncNotifyEvent = -1
  var io_fds = [] // uids of the FileNodes, 0 when free
  var memStickCallbacks = []
  var memStickFatCallbacks = []
  var lastMemStickState = 0
  var lastMemStickFatState = 0
  // { op, priority, and the parameters of the call }
  var io_asyncParams = []
  var io_asyncThreads = [] // HLEHelperThread or null
  var asyncDefaultPriority = -1
  // See sceIoDevctl("fatmsOem0:").
  var g_fatmsOemValue = 0
  // See sceIoDevctl("mscmhc0:", 0x0201580B / 0x0202580A).
  var g_mscmhcCounters = [0, 0, 0, 0]
  // See sceIoDevctl("usbpspcm:").
  var g_usbPspcmThread = -1

  // --- AsyncIOManager ---

  // JS: there is no thread. A read or a write is done when it is scheduled, and
  // its result waits here until the time that it takes in the C++ has passed.
  var ioManager = {
    results: {}, // by handle: { result, finishTicks, invalidateAddr }

    HasOperation: function (handle) {
      return this.results[handle] !== undefined
    },

    HasResult: function (handle) {
      return this.results[handle] !== undefined
    },

    ScheduleOperation: function (isRead, handle, addr, bytes) {
      var result = isRead
        ? pspFileSystem_ReadFile(handle, addr, bytes)
        : pspFileSystem_WriteFile(handle, addr, bytes)
      this.results[handle] = {
        result: result,
        finishTicks: CoreTiming_GetTicks() + usToCycles(pspFileSystem_usec),
        invalidateAddr: isRead ? addr : 0,
      }
    },

    // The result, that is then forgotten, or null.
    WaitResult: function (handle) {
      var r = this.results[handle]
      if (r === undefined) {
        return null
      }
      delete this.results[handle]
      if (r.invalidateAddr && r.result > 0) {
        mips_InvalidateICacheRange(r.invalidateAddr, r.result)
      }
      return r
    },

    ResultFinishTicks: function (handle) {
      var r = this.results[handle]
      return r === undefined ? 0 : r.finishTicks
    },

    Shutdown: function () {
      this.results = {}
    },
  }

  // --- Objects ---

  function FileNode() {
    this.type = PPSSPP_KERNEL_TMID_File
    this.uid = 0
    this.fullpath = ""
    this.handle = -1
    this.callbackID = 0
    this.callbackArg = 0
    this.asyncResult = 0
    this.hasAsyncResult = false
    this.pendingAsyncResult = false
    this.closePending = false
    // A thread blocked in sceIoClose until the running async op finishes (old
    // SDKs only).
    this.closingThread = 0
    // Whether a thread was already waiting for the result when that close began.
    this.closingHadWaiter = false
    this.info = null
    this.openMode = 0
    this.npdrm = false
    this.pgd_offset = 0
    this.pgdInfo = null
    this.waitingThreads = []
    this.waitingSyncThreads = []
    // Key is the callback id it was for, or if no callback, the thread id.
    this.pausedWaits = {}
    this.isTTY = false
  }

  FileNode.prototype.GetName = function () {
    return this.fullpath
  }

  FileNode.prototype.asyncBusy = function () {
    return this.pendingAsyncResult || this.hasAsyncResult
  }

  FileNode.prototype.FileInfo = function () {
    if (!this.info) {
      this.info = pspFileSystem_GetFileInfo(this.fullpath)
      if (!this.info.exists) {
        ERROR_LOG(
          "IO",
          "File %s no longer exists when reading info",
          this.fullpath
        )
      }
    }
    return this.info
  }

  // kernelObjects.Destroy<FileNode> with its destructor. Returns 0 or an error.
  function io_destroyFile(uid) {
    var f = kernelObjects.Get(uid, PPSSPP_KERNEL_TMID_File)
    if (!f) {
      return SCE_KERNEL_ERROR_BADF
    }
    if (f.handle !== -1) {
      pspFileSystem_CloseFile(f.handle)
    }
    if (f.pgdInfo) {
      pgd_close(f.pgdInfo)
      f.pgdInfo = null
    }
    kernelObjects.Destroy(uid, PPSSPP_KERNEL_TMID_File)
    return 0
  }

  function DirListing() {
    this.type = PPSSPP_KERNEL_TMID_DirList
    this.uid = 0
    this.name = ""
    this.listing = []
    this.index = 0
    this.shortNames = null
  }

  DirListing.prototype.GetName = function () {
    return this.name
  }

  // The FAT short name for an entry, which games read out of d_private.
  DirListing.prototype.ShortName = function (i) {
    if (!this.shortNames) {
      this.shortNames = GenerateFatShortNames(this.listing)
    }
    return this.shortNames[i]
  }

  // --- Memory that may not be aligned ---

  function io_read32(a) {
    return a & 3
      ? Memory_Read_U8(a) |
          (Memory_Read_U8(a + 1) << 8) |
          (Memory_Read_U8(a + 2) << 16) |
          (Memory_Read_U8(a + 3) << 24)
      : Memory_Read_U32(a)
  }

  function io_write16(v, a) {
    Memory_Write_U8(v & 255, a)
    Memory_Write_U8((v >> 8) & 255, a + 1)
  }

  function io_write32(v, a) {
    if (a & 3) {
      io_write16(v & 0xffff, a)
      io_write16(v >>> 16, a + 2)
    } else {
      Memory_Write_U32(v, a)
    }
  }

  // Writes a string and its 0 in at most limit bytes, and leaves the rest.
  function io_strcpyLimit(dest, bytes, limit) {
    var i
    for (i = 0; i < limit - 1 && i < bytes.length; i++) {
      Memory_Write_U8(bytes[i], dest + i)
    }
    Memory_Write_U8(0, dest + i)
  }

  // Where the 64 bits of an async result go, if there is a place.
  function io_writeAsyncResult(f, address) {
    if (
      Memory_IsValid4AlignedAddress(address) &&
      Memory_IsValidRange(address, 8)
    ) {
      Memory_Write_U64(f.asyncResult, address)
    }
  }

  // --- File descriptors ---

  function IoAsyncCleanupThread(fd) {
    if (io_asyncThreads[fd]) {
      if (!io_asyncThreads[fd].Stopped()) {
        io_asyncThreads[fd].Terminate()
      }
      io_asyncThreads[fd].Delete()
      io_asyncThreads[fd] = null
    }
  }

  function GetIOTimingMethod() {
    return g_CompatFlags.ForceUMDDelay
      ? IOTIMING_REALISTIC
      : g_Config.iIOTimingMethod
  }

  function TellFsThreadEnded(threadID) {
    pspFileSystem_ThreadEnded(threadID)
  }

  // null: the error is always SCE_KERNEL_ERROR_BADF.
  function __IoGetFd(fd) {
    if (fd < 0 || fd >= PSP_COUNT_FDS) {
      return null
    }
    return kernelObjects.Get(io_fds[fd], PPSSPP_KERNEL_TMID_File)
  }

  function __IoAllocFd(f) {
    var possible
    // The PSP takes the lowest available id after stderr/etc.
    for (possible = PSP_MIN_FD; possible < PSP_COUNT_FDS; ++possible) {
      if (io_fds[possible] === 0) {
        io_fds[possible] = f.uid
        return possible
      }
    }
    // Bugger, out of fds...
    return SCE_KERNEL_ERROR_MFILE
  }

  function io_syncEventParam(threadID, fd) {
    return threadID * 4294967296 + fd
  }

  // Returns 0 or an error.
  function __IoFreeFd(fd) {
    var f
    var i
    var error
    if (fd === PSP_STDIN || fd === PSP_STDERR || fd === PSP_STDOUT) {
      return SCE_KERNEL_ERROR_ILLEGAL_PERM
    }
    if (fd < PSP_MIN_FD || fd >= PSP_COUNT_FDS) {
      return SCE_KERNEL_ERROR_BADF
    }
    f = __IoGetFd(fd)
    if (f) {
      // If there are pending results, don't allow closing.
      if (ioManager.HasOperation(f.handle)) {
        return SCE_KERNEL_ERROR_ASYNC_BUSY
      }
      if (f.closingThread) {
        HLEKernel_ResumeFromWait(f.closingThread, WAITTYPE_IO, fd, 0)
        f.closingThread = 0
      }
      // Wake anyone waiting on the file before closing it.
      for (i = 0; i < f.waitingThreads.length; ++i) {
        HLEKernel_ResumeFromWait(
          f.waitingThreads[i],
          WAITTYPE_ASYNCIO,
          f.uid,
          SCE_KERNEL_ERROR_WAIT_DELETE
        )
      }
      CoreTiming_UnscheduleEvent(asyncNotifyEvent, fd)
      for (i = 0; i < f.waitingSyncThreads.length; ++i) {
        CoreTiming_UnscheduleEvent(
          syncNotifyEvent,
          io_syncEventParam(f.waitingSyncThreads[i], fd)
        )
      }
      // Discard any pending results.
      ioManager.WaitResult(f.handle)
      IoAsyncCleanupThread(fd)
    }
    error = io_destroyFile(io_fds[fd])
    io_fds[fd] = 0
    return error
  }

  // Async IO seems to work roughly like this:
  // 1. Game calls SceIo*Async() to start the process.
  // 2. This runs a thread with a customizable priority.
  // 3. The operation runs, which takes an inconsistent amount of time from UMD.
  // 4. Once done (regardless of other syscalls), the fd-registered callback is
  //    notified.
  // 5. The game can find out via *CB() or sceKernelCheckCallback().
  // 6. At this point, the fd is STILL not usable.
  // 7. One must call sceIoWaitAsync / sceIoWaitAsyncCB / sceIoPollAsync /
  //    possibly sceIoGetAsyncStat.
  // 8. Finally, the fd is usable (or closed via sceIoCloseAsync.)

  function __IoAsyncNotify(userdata) {
    var fd = userdata
    var f = __IoGetFd(fd)
    var finishTicks
    var lateCallback
    var lateCallbackArg
    var closingThread
    var woke = false
    var threadID
    var address
    if (!f) {
      ERROR_LOG("sceIo", "__IoAsyncNotify: file no longer exists?")
      return
    }

    finishTicks = __IoCompleteAsyncIO(f)
    if (
      GetIOTimingMethod() === IOTIMING_REALISTIC &&
      finishTicks > CoreTiming_GetTicks()
    ) {
      // Reschedule for later, since we now know how long it ought to take.
      CoreTiming_ScheduleEvent(
        finishTicks - CoreTiming_GetTicks(),
        asyncNotifyEvent,
        userdata
      )
      return
    }

    // The callback for a CloseAsync isn't run by the sceIoWaitAsyncCB that
    // collects it, only by a later wait (pspautotests io/async/async).
    lateCallback = f.closePending ? f.callbackID : 0
    lateCallbackArg = f.callbackArg
    closingThread = f.closingThread
    if (!f.waitingThreads.length && !closingThread) {
      if (lateCallback) {
        __KernelNotifyCallback(lateCallback, lateCallbackArg)
      }
      return
    }

    // Skip threads that stopped waiting (released, or deleted) since they
    // started.
    while (!woke && f.waitingThreads.length) {
      threadID = f.waitingThreads.shift()
      address = __KernelGetWaitValue(threadID)
      if (HLEKernel_VerifyWait(threadID, WAITTYPE_ASYNCIO, f.uid)) {
        // A thread that started waiting while sceIoClose was blocked gets the
        // result, but fails since the close already deleted the semaphore.
        HLEKernel_ResumeFromWait(
          threadID,
          WAITTYPE_ASYNCIO,
          f.uid,
          closingThread && !f.closingHadWaiter
            ? SCE_KERNEL_ERROR_UNKNOWN_SEMID
            : 0
        )
        // Someone woke up, so it's no longer got one.
        f.hasAsyncResult = false
        io_writeAsyncResult(f, address)
        woke = true
      }
    }

    if (closingThread) {
      // The op sceIoClose was waiting for is done, so the close finishes now.
      f.closingThread = 0
      HLEKernel_ResumeFromWait(closingThread, WAITTYPE_IO, fd, 0)
      __IoFreeFd(fd)
    } else if (woke && f.closePending) {
      // If this was a sceIoCloseAsync, we should close it at this point.
      __IoFreeFd(fd)
    }
    if (lateCallback) {
      __KernelNotifyCallback(lateCallback, lateCallbackArg)
    }
    if (woke || closingThread) {
      // Like any interrupt that wakes a thread, this dispatches right away.
      __KernelReSchedule("async io completed")
    }
  }

  function __IoSyncNotify(userdata) {
    var threadID = Math.floor(userdata / 4294967296)
    var fd = userdata % 4294967296
    var f = __IoGetFd(fd)
    var result = -1
    var finishTicks
    var managerResult
    if (!f) {
      ERROR_LOG("sceIo", "__IoSyncNotify: file no longer exists?")
      return
    }

    if (GetIOTimingMethod() === IOTIMING_REALISTIC) {
      finishTicks = ioManager.ResultFinishTicks(f.handle)
      if (finishTicks > CoreTiming_GetTicks()) {
        // Reschedule for later when the result should finish.
        CoreTiming_ScheduleEvent(
          finishTicks - CoreTiming_GetTicks(),
          syncNotifyEvent,
          userdata
        )
        return
      }
    }

    managerResult = ioManager.WaitResult(f.handle)
    if (managerResult) {
      result = managerResult.result
    } else {
      ERROR_LOG("sceIo", "Unable to complete IO operation on %s", f.fullpath)
    }
    f.pendingAsyncResult = false
    f.hasAsyncResult = false

    HLEKernel_ResumeFromWait(threadID, WAITTYPE_IO, fd, result)
    HLEKernel_RemoveWaitingThread(f.waitingSyncThreads, threadID)
    __KernelReSchedule("io completed")
  }

  // JS: the waiting lists of KernelWaitHelpers.h, for the lists of uids here.
  function __IoAsyncBeginCallback(threadID, prevCallbackId) {
    var f = kernelObjects.Get(
      __KernelGetWaitID(threadID, WAITTYPE_ASYNCIO),
      PPSSPP_KERNEL_TMID_File
    )
    if (!f) {
      WARN_LOG(
        "sceIo",
        "sceIoWaitAsync: beginning callback with bad wait id?"
      )
      return
    }
    HLEKernel_WaitBeginCallbackList(
      threadID,
      prevCallbackId,
      -1,
      f.waitingThreads,
      f.pausedWaits,
      false,
      false
    )
  }

  function __IoCheckAsyncWait(f, threadID, result, woke) {
    var fd = io_fds.indexOf(f.uid)
    if (fd < 0) {
      ERROR_LOG("sceIo", "__IoCheckAsyncWait: could not find io handle")
      return true
    }
    if (!HLEKernel_VerifyWait(threadID, WAITTYPE_ASYNCIO, f.uid)) {
      return true
    }
    // If result is an error code, we're just letting it go.
    if (result === 0) {
      if (f.pendingAsyncResult || !f.hasAsyncResult) {
        return false
      }
      io_writeAsyncResult(f, __KernelGetWaitValue(threadID))
      f.hasAsyncResult = false
      if (f.closePending) {
        __IoFreeFd(fd)
      }
    }
    __KernelResumeThreadFromWait(threadID, result)
    woke.value = true
    return true
  }

  function __IoAsyncEndCallback(threadID, prevCallbackId) {
    HLEKernel_WaitEndCallback(
      PPSSPP_KERNEL_TMID_File,
      WAITTYPE_ASYNCIO,
      threadID,
      prevCallbackId,
      __IoCheckAsyncWait,
      -1
    )
  }

  function __IoVblank() {
    var newState
    var newFatState
    var notifyMsg
    var i
    // This will only change status if g_Config was changed.
    MemoryStick_SetState(
      g_Config.bMemStickInserted
        ? PSP_MEMORYSTICK_STATE_INSERTED
        : PSP_MEMORYSTICK_STATE_NOT_INSERTED
    )
    newState = MemoryStick_State()
    newFatState = MemoryStick_FatState()

    // First, the fat callbacks, these are easy.
    if (lastMemStickFatState !== newFatState) {
      notifyMsg = 0
      if (newFatState === PSP_FAT_MEMORYSTICK_STATE_ASSIGNED) {
        notifyMsg = 1
      } else if (newFatState === PSP_FAT_MEMORYSTICK_STATE_UNASSIGNED) {
        notifyMsg = 2
      }
      if (notifyMsg !== 0) {
        for (i = 0; i < memStickFatCallbacks.length; i++) {
          __KernelNotifyCallback(memStickFatCallbacks[i], notifyMsg)
        }
      }
    }

    // Next, the controller notifies mounting (fat) too.
    if (
      lastMemStickState !== newState ||
      lastMemStickFatState !== newFatState
    ) {
      notifyMsg = 0
      if (newState === PSP_MEMORYSTICK_STATE_NOT_INSERTED) {
        notifyMsg = 2
      } else if (newFatState === PSP_FAT_MEMORYSTICK_STATE_ASSIGNED) {
        notifyMsg = 1
      } else if (newFatState === PSP_FAT_MEMORYSTICK_STATE_UNASSIGNED) {
        // Still mounting (1 will come later.)
        notifyMsg = 4
      }
      if (notifyMsg !== 0) {
        for (i = 0; i < memStickCallbacks.length; i++) {
          __KernelNotifyCallback(memStickCallbacks[i], notifyMsg)
        }
      }
    }

    lastMemStickState = newState
    lastMemStickFatState = newFatState
  }

  function io_newAsyncParams() {
    return {
      op: IOASYNC_NONE,
      priority: -1,
      addr: 0,
      size: 0,
      pos: 0,
      whence: 0,
      delayUs: 0,
      cmd: 0,
      outAddr: 0,
      outSize: 0,
    }
  }

  function __IoInit() {
    var i
    asyncNotifyEvent = CoreTiming_RegisterEvent(
      "IoAsyncNotify",
      __IoAsyncNotify
    )
    syncNotifyEvent = CoreTiming_RegisterEvent("IoSyncNotify", __IoSyncNotify)

    __KernelListenThreadEnd(TellFsThreadEnded)

    for (i = 0; i < PSP_COUNT_FDS; ++i) {
      io_fds[i] = 0
      io_asyncParams[i] = io_newAsyncParams()
      io_asyncThreads[i] = null
    }
    asyncDefaultPriority = -1
    g_fatmsOemValue = 0
    g_mscmhcCounters = [0, 0, 0, 0]
    g_usbPspcmThread = -1
    io_sentOutput = false
    ioManager.Shutdown()

    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_ASYNCIO,
      __IoAsyncBeginCallback,
      __IoAsyncEndCallback
    )

    MemoryStick_Init()
    lastMemStickState = MemoryStick_State()
    lastMemStickFatState = MemoryStick_FatState()
  }

  function __IoShutdown() {
    var i
    ioManager.Shutdown()
    for (i = 0; i < PSP_COUNT_FDS; ++i) {
      io_asyncParams[i] = io_newAsyncParams()
      if (io_asyncThreads[i]) {
        io_asyncThreads[i].Forget()
      }
      io_asyncThreads[i] = null
    }
    asyncDefaultPriority = -1
    MemoryStick_Shutdown()
    memStickCallbacks = []
    memStickFatCallbacks = []
  }

  // The handle of pspFileSystem of a file of the game, or null.
  function __IoGetFileHandleFromId(id) {
    var f = __IoGetFd(id | 0)
    return f ? f.handle : null
  }

  function IoStartAsyncThread(id, f) {
    var thread = io_asyncThreads[id]
    var params = io_asyncParams[id]
    var priority
    // Starting an async op turns dispatch back on (pspautotests io/async/async).
    if (!__KernelIsDispatchEnabled()) {
      sceKernelResumeDispatchThread(1)
    }
    if (thread && !thread.Stopped()) {
      // Wake the thread up.
      if (
        params.priority === -1 &&
        sceKernelGetCompiledSdkVersion() >>> 0 >= 0x04020000
      ) {
        thread.ChangePriority(KernelCurThreadPriority())
      }
      thread.Resume(WAITTYPE_ASYNCIO, id, 0)
    } else {
      IoAsyncCleanupThread(id)
      priority = params.priority
      if (priority === -1) {
        priority = KernelCurThreadPriority()
      }
      io_asyncThreads[id] = new HLEHelperThread(
        "SceIoAsync",
        "IoFileMgrForUser",
        "__IoAsyncFinish",
        priority,
        0x200
      )
      io_asyncThreads[id].Start(id, 0)
    }
    f.pendingAsyncResult = true
  }

  function sceIoAssign(alias, physicalDev, filesystemDev) {
    if (alias === null || physicalDev === null || filesystemDev === null) {
      return -1
    }
    // We don't actually assign. This seems to assign device names to other
    // devices.
    INFO_LOG(
      "sceIo",
      "sceIoAssign(%s, %s, %s): Ignored",
      alias,
      physicalDev,
      filesystemDev
    )
    return 0
  }

  function sceIoUnassign() {
    return 0
  }

  function sceKernelStdin() {
    return PSP_STDIN
  }

  function sceKernelStdout() {
    return PSP_STDOUT
  }

  function sceKernelStderr() {
    return PSP_STDERR
  }

  function __IoCompleteAsyncIO(f) {
    var finishTicks
    var managerResult
    if (GetIOTimingMethod() === IOTIMING_REALISTIC) {
      finishTicks = ioManager.ResultFinishTicks(f.handle)
      if (finishTicks > CoreTiming_GetTicks()) {
        return finishTicks
      }
    }
    managerResult = ioManager.WaitResult(f.handle)
    if (managerResult) {
      f.asyncResult = managerResult.result
    }
    // A CloseAsync notifies only once its waiter is woken, see __IoAsyncNotify.
    if (f.callbackID && !f.closePending) {
      __KernelNotifyCallback(f.callbackID, f.callbackArg)
    }
    f.pendingAsyncResult = false
    f.hasAsyncResult = true
    return 0
  }

  // --- Stat ---

  // Writes a ScePspDateTime (16 bytes) from a tm as those of PSPFileInfo.
  function ConvertTmToPspDateTime(dateOut, dateIn, microSeconds) {
    io_write16(dateIn.tm_year + 1900, dateOut)
    io_write16(dateIn.tm_mon + 1, dateOut + 2)
    io_write16(dateIn.tm_mday, dateOut + 4)
    io_write16(dateIn.tm_hour, dateOut + 6)
    io_write16(dateIn.tm_min, dateOut + 8)
    io_write16(dateIn.tm_sec, dateOut + 10)
    io_write32(microSeconds, dateOut + 12)
  }

  // The addresses of three ScePspDateTime. A real memory stick reports no
  // microseconds, the modification time to two seconds, and the last access as a
  // date only (pspautotests utility/savedata/listtimes).
  function RoundToFATDateTimes(ctime, atime, mtime) {
    io_write32(0, ctime + 12)
    io_write16(0, atime + 6)
    io_write16(0, atime + 8)
    io_write16(0, atime + 10)
    io_write32(0, atime + 12)
    Memory_Write_U8(Memory_Read_U8(mtime + 10) & ~1, mtime + 10)
    io_write32(0, mtime + 12)
  }

  // isFAT is whether the file lives on a FAT volume (the memory stick), which
  // changes both the permissions reported and whether st_private means anything.
  // A real PSP leaves the six words of st_private as they were (io/stat).
  function __IoGetStat(stat, info, isFAT) {
    var isDirectory = info.type & FILETYPE_DIRECTORY
    var type = isDirectory ? SCE_STM_FDIR : SCE_STM_FREG
    var attr = isDirectory ? IO_TYPE_DIR : IO_TYPE_FILE
    var readOnly
    if (isFAT) {
      // FAT has no permissions of its own, so everything reads back as 0777.
      // Clearing the write bits (0222) is the read-only attribute, and that
      // shows up in st_attr too.
      readOnly = (info.access & 146) === 0
      io_write32(type | (readOnly ? 365 : 511), stat)
      io_write32(attr | (readOnly ? 0x01 : 0x00), stat + 4)
    } else {
      io_write32(type | info.access, stat)
      io_write32(attr, stat + 4)
    }
    io_write32(lo32(info.size) | 0, stat + 8)
    io_write32(hi32(info.size) | 0, stat + 12)
    ConvertTmToPspDateTime(stat + 16, info.ctime, info.ctimeUs)
    ConvertTmToPspDateTime(stat + 32, info.atime, info.atimeUs)
    ConvertTmToPspDateTime(stat + 48, info.mtime, info.mtimeUs)
    if (isFAT) {
      RoundToFATDateTimes(stat + 16, stat + 32, stat + 48)
    } else {
      // st_private[0] carries the LBN on a UMD, which games read to build
      // disc0:/sce_lbn paths - see umd/raw_access.
      io_write32(info.startSector | 0, stat + 64)
    }
  }

  function __IoSchedAsync(f, fd, usec) {
    CoreTiming_ScheduleEvent(usToCycles(usec), asyncNotifyEvent, fd)
    f.pendingAsyncResult = true
    f.hasAsyncResult = false
  }

  function __IoSchedSync(f, fd, usec) {
    CoreTiming_ScheduleEvent(
      usToCycles(usec),
      syncNotifyEvent,
      io_syncEventParam(__KernelGetCurThread(), fd)
    )
    f.pendingAsyncResult = false
    f.hasAsyncResult = false
  }

  // With the memory stick out, there's no device behind ms0: (pspautotests
  // utility/savedata/nomemstick).
  function IsRemovedMemstickPath(path) {
    return (
      MemoryStick_State() !== PSP_MEMORYSTICK_STATE_INSERTED &&
      /^(ms0|fatms0|msoem0):/i.test(path)
    )
  }

  function sceIoGetstat(filename, addr) {
    // TODO of PPSSPP: improve timing (although this seems normally slow..)
    var usec = 1000
    var isFAT
    var info
    filename = filename || ""
    if (IsRemovedMemstickPath(filename)) {
      return hleDelayResult(SCE_KERNEL_ERROR_NODEV, "io getstat", usec)
    }
    // A real PSP refuses to stat the root of a volume (io/stat).
    if (/^[^:]*:\/*$/.test(filename)) {
      return hleDelayResult(
        SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT,
        "io getstat",
        usec
      )
    }
    isFAT =
      (pspFileSystem_FlagsFromFilename(filename) &
        FileSystemFlags_SIMULATE_FAT32) !==
      0
    info = pspFileSystem_GetFileInfo(filename)
    if (!info.exists) {
      return hleDelayResult(
        SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND,
        "io getstat",
        usec
      )
    }
    if (!Memory_IsValidRange(addr, SCEIOSTAT_SIZE)) {
      return hleDelayResult(-1, "io getstat", usec)
    }
    __IoGetStat(addr, info, isFAT)
    return hleDelayResult(0, "io getstat", usec)
  }

  function sceIoChstat(filename, iostat, changebits) {
    var haveWritable = false
    var writable = false
    if (!Memory_IsValidRange(iostat, SCEIOSTAT_SIZE)) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    // On a FAT volume the write bits in st_mode and the 0x01 bit in st_attr are
    // two views of the same read-only flag (io/stat/readonly). Anything else in
    // the struct is still ignored.
    if (changebits & SCE_CST_MODE) {
      writable = (io_read32(iostat) & 146) !== 0
      haveWritable = true
    }
    if (changebits & SCE_CST_ATTR) {
      // The attribute wins if both were asked for, since it names the flag.
      writable = (io_read32(iostat + 4) & 0x01) === 0
      haveWritable = true
    }
    if (haveWritable) {
      pspFileSystem_SetFileWritable(filename || "", writable)
    }
    if (
      changebits &
      (SCE_CST_SIZE | SCE_CST_CT | SCE_CST_AT | SCE_CST_MT | SCE_CST_PRVT)
    ) {
      ERROR_LOG("sceIo", "sceIoChstat: change of %02x requested", changebits)
    }
    return 0
  }

  function npdrmRead(f, data, size) {
    var pgd = f.pgdInfo
    var block
    var offset
    var remain
    var copySize
    if (!pgd) {
      // When pgdInfo is null, fall back to reading the file in non-encrypted
      // mode
      return pspFileSystem_ReadFile(f.handle, data, size)
    }
    block = Math.floor((pgd.file_offset >>> 0) / pgd.block_size)
    offset = (pgd.file_offset >>> 0) % pgd.block_size
    // data_size comes from the (forgeable) header. Only what's left of the file
    // can be read.
    size = Math.min(
      Math.max(size, 0),
      Math.max((pgd.data_size >>> 0) - (pgd.file_offset >>> 0), 0)
    )
    remain = size
    while (remain > 0) {
      if (pgd.current_block !== block) {
        pspFileSystem_SeekFile(
          f.handle,
          (pgd.data_offset | 0) + block * pgd.block_size,
          FILEMOVE_BEGIN
        )
        pspFileSystem_ReadFile(f.handle, pgd.block_buf, pgd.block_size)
        pgd_decrypt_block(__ChnnlsvKirkState(), pgd, block)
        pgd.current_block = block
      }
      copySize = Math.min(remain, pgd.block_size - offset)
      Memory_MemcpyFrom(
        data,
        pgd.block_buf.subarray(offset, offset + copySize)
      )
      if (offset + remain > pgd.block_size) {
        block += 1
        offset = 0
      }
      data += copySize
      remain -= copySize
      pgd.file_offset += copySize
    }
    return size
  }

  // With dispatch suspended, a call fails in the driver when it tries to wait.
  // The memory stick driver returns SCE_KERNEL_ERROR_CAN_NOT_WAIT, while
  // usbhostfs (host0: under PSPLink) returns -1, which is what host0: does here.
  function IoDispatchDisabledError(filename) {
    var host = pspFileSystem_GetSystem("host0:")
    var map
    if (host) {
      map = pspFileSystem_MapFilePath(filename)
      if (map.error === 0 && map.system === host) {
        return -1
      }
    }
    return SCE_KERNEL_ERROR_CAN_NOT_WAIT
  }

  function __IoOpenDelayUs(filename) {
    // UMD: Speed varies from 1-6ms.
    // Card: Path depth matters, but typically between 10-13ms on a standard Pro
    // Duo.
    return pspFileSystem_FlagsFromFilename(filename) & FileSystemFlags_UMD
      ? 4000
      : 10000
  }

  function __IoReadDelayUs(size) {
    if (
      g_CompatFlags.ForceUMDReadSpeed ||
      g_Config.iIOTimingMethod === IOTIMING_UMDSLOWREALISTIC
    ) {
      return Math.max(Math.floor(size / 4.2), 100)
    }
    return Math.max(Math.floor(size / 100), 100)
  }

  // --- Read and write ---

  // __IoRead and __IoWrite return whether the operation is complete, with its
  // result here, and the time that it takes.
  var io_result = 0
  var io_us = 0

  function __IoRead(id, dataAddr, size) {
    var f
    var validSize
    // Low estimate, may be improved later from the ReadFile result.
    io_us = __IoReadDelayUs(size)
    io_result = 0
    if (id === PSP_STDIN) {
      return true
    }
    f = __IoGetFd(id)
    if (!f) {
      io_result = SCE_KERNEL_ERROR_BADF
      return true
    }
    if (f.asyncBusy()) {
      io_result = SCE_KERNEL_ERROR_ASYNC_BUSY
      return true
    }
    if (!(f.openMode & FILEACCESS_READ)) {
      io_result = SCE_KERNEL_ERROR_BADF
      return true
    }
    if (size < 0) {
      io_result = SCE_KERNEL_ERROR_ILLEGAL_ADDR
      return true
    }
    if (dataAddr === 0) {
      // Even for 0 bytes, on ms0: (pspautotests io/file/file).
      io_result = SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
      return true
    }
    if (!Memory_IsValidAddress(dataAddr)) {
      // TODO of PPSSPP: for some combinations of bad pointer + size,
      // SCE_KERNEL_ERROR_ILLEGAL_ADDR. For most cases, it really is -1.
      io_result = size !== 0 ? -1 : 0
      return true
    }
    if (pspFileSystem_DevType(f.handle) & PSPDevType_BLOCK) {
      // Block devices count the size in sectors, so clamp what that many sectors
      // cover.
      validSize = Math.floor(
        Memory_ValidSize(dataAddr, Math.min(size * 2048, 0xffffffff)) / 2048
      )
    } else {
      validSize = Memory_ValidSize(dataAddr, size)
    }
    if (f.npdrm) {
      io_result = npdrmRead(f, dataAddr, validSize)
      mips_InvalidateICacheRange(dataAddr, validSize)
      return true
    }
    if (
      __KernelIsDispatchEnabled() &&
      size > 0 &&
      !ioManager.HasOperation(f.handle)
    ) {
      ioManager.ScheduleOperation(true, f.handle, dataAddr, validSize)
      return false
    }
    io_result = pspFileSystem_ReadFile(f.handle, dataAddr, validSize)
    if (
      GetIOTimingMethod() === IOTIMING_REALISTIC &&
      pspFileSystem_usec !== 0
    ) {
      io_us = pspFileSystem_usec
    }
    mips_InvalidateICacheRange(dataAddr, validSize)
    return true
  }

  function sceIoRead(id, dataAddr, size) {
    var f = __IoGetFd(id)
    if (!f) {
      return SCE_KERNEL_ERROR_BADF
    }
    if (id > 2) {
      if (f.asyncBusy()) {
        return SCE_KERNEL_ERROR_ASYNC_BUSY
      }
      if (!__KernelIsDispatchEnabled()) {
        return IoDispatchDisabledError(f.fullpath)
      }
      if (__IsInInterrupt()) {
        return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
      }
    }
    if (!__IoRead(id, dataAddr, size)) {
      __IoSchedSync(f, id, io_us)
      __KernelWaitCurThread(WAITTYPE_IO, id, 0, 0, false, "io read")
      f.waitingSyncThreads.push(__KernelGetCurThread())
      return 0
    }
    if (
      io_result >= 0 ||
      io_result === SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    ) {
      // The driver refuses a NULL buffer, after the call got as far as
      // rescheduling (pspautotests audio/mp3/notifyadd).
      return hleDelayResult(io_result, "io read", io_us)
    }
    return io_result
  }

  // The start of a call to an async function: the file, or null with the error
  // in io_result.
  function io_beginAsync(id) {
    var f = __IoGetFd(id)
    if (!f) {
      io_result = SCE_KERNEL_ERROR_BADF
      return null
    }
    if (f.asyncBusy()) {
      io_result = SCE_KERNEL_ERROR_ASYNC_BUSY
      return null
    }
    return f
  }

  function sceIoReadAsync(id, dataAddr, size) {
    var f = io_beginAsync(id)
    var params
    if (!f) {
      return io_result
    }
    // Checked before queueing, so it's returned here, not as the async result.
    if (!(f.openMode & FILEACCESS_READ)) {
      return SCE_KERNEL_ERROR_BADF
    }
    params = io_asyncParams[id]
    params.op = IOASYNC_READ
    params.addr = dataAddr
    params.size = size
    IoStartAsyncThread(id, f)
    return 0
  }

  // Whether the program wrote through the "emulator:" device.
  var io_sentOutput = false

  // Output the emulated program wrote to stdout, stderr or a tty.
  // JS: the tests write everything twice, so what goes to stdout is left out for
  // a program that uses the device of the emulator.
  function __IoWriteToHostOutput(addr, size) {
    var start = Memory_Offset(addr)
    if (size > 0 && !io_sentOutput) {
      Core_SendDebugOutput(utf8Decode(HEAPU8, start, start + size))
    }
  }

  function __IoWrite(id, dataAddr, size) {
    var validSize = size > 0 ? Memory_ValidSize(dataAddr, size) : 0
    var f
    // Low estimate, may be improved later from the WriteFile result.
    io_us = Math.max(Math.floor(size / 100), 100)
    // Let's handle stdout/stderr specially.
    if (id === PSP_STDOUT || id === PSP_STDERR) {
      __IoWriteToHostOutput(dataAddr, validSize)
      io_result = validSize
      return true
    }
    f = __IoGetFd(id)
    if (!f) {
      io_result = SCE_KERNEL_ERROR_BADF
      return true
    }
    if (f.asyncBusy()) {
      io_result = SCE_KERNEL_ERROR_ASYNC_BUSY
      return true
    }
    if (!(f.openMode & FILEACCESS_WRITE)) {
      io_result = SCE_KERNEL_ERROR_BADF
      return true
    }
    // Checked in this order on ms0: (pspautotests io/file/file).
    if (size < 0 || dataAddr >>> 31) {
      io_result = SCE_KERNEL_ERROR_ILLEGAL_ADDR
      return true
    }
    if (dataAddr === 0) {
      io_result = SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
      return true
    }
    if (f.isTTY) {
      __IoWriteToHostOutput(dataAddr, validSize)
      io_result = validSize
      return true
    }
    if (
      __KernelIsDispatchEnabled() &&
      size > 0 &&
      !ioManager.HasOperation(f.handle)
    ) {
      ioManager.ScheduleOperation(false, f.handle, dataAddr, validSize)
      return false
    }
    io_result = pspFileSystem_WriteFile(f.handle, dataAddr, validSize)
    return true
  }

  function sceIoWrite(id, dataAddr, size) {
    var f = __IoGetFd(id)
    if (id > 2 && f) {
      if (!__KernelIsDispatchEnabled()) {
        return IoDispatchDisabledError(f.fullpath)
      }
      if (__IsInInterrupt()) {
        return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
      }
    }
    if (!__IoWrite(id, dataAddr, size)) {
      __IoSchedSync(f, id, io_us)
      __KernelWaitCurThread(WAITTYPE_IO, id, 0, 0, false, "io write")
      f.waitingSyncThreads.push(__KernelGetCurThread())
      return 0
    }
    if (io_result >= 0 && __KernelIsDispatchEnabled()) {
      // If we wrote to stdout, return an error (even though we did log it)
      // rather than delaying.
      if (__IsInInterrupt()) {
        return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
      }
      if (id <= 2) {
        // A write to stdout or stderr doesn't give up the CPU (pspautotests
        // threads/scheduling/dispatch).
        return io_result
      }
      return hleDelayResult(io_result, "io write", io_us)
    }
    return io_result
  }

  function sceIoWriteAsync(id, dataAddr, size) {
    var f = io_beginAsync(id)
    var params
    if (!f) {
      return io_result
    }
    // Checked before queueing, so it's returned here, not as the async result.
    if (!(f.openMode & FILEACCESS_WRITE)) {
      return SCE_KERNEL_ERROR_BADF
    }
    params = io_asyncParams[id]
    params.op = IOASYNC_WRITE
    params.addr = dataAddr
    params.size = size
    IoStartAsyncThread(id, f)
    return 0
  }

  function sceIoGetDevType(id) {
    var f
    if (id === PSP_STDOUT || id === PSP_STDERR || id === PSP_STDIN) {
      return PSPDevType_FILE
    }
    f = __IoGetFd(id)
    if (!f) {
      return SCE_KERNEL_ERROR_BADF
    }
    // TODO of PPSSPP: when would this return PSP_DEV_TYPE_ALIAS?
    return f.isTTY
      ? PSPDevType_FILE
      : pspFileSystem_DevType(f.handle) & PSPDevType_EMU_MASK
  }

  function sceIoCancel(id) {
    // It seems like this is unsupported for UMDs and memory sticks, based on
    // tests.
    return __IoGetFd(id) ? SCE_KERNEL_ERROR_UNSUP : SCE_KERNEL_ERROR_BADF
  }

  // --- Seek ---

  function npdrmLseek(f, where, whence) {
    var pgd = f.pgdInfo
    var newPos
    if (!pgd) {
      return pspFileSystem_SeekFile(f.handle, where, whence)
    }
    if (whence === FILEMOVE_BEGIN) {
      newPos = where
    } else if (whence === FILEMOVE_CURRENT) {
      newPos = (pgd.file_offset >>> 0) + where
    } else {
      newPos = (pgd.data_size >>> 0) + where
    }
    if (newPos < 0 || newPos > pgd.data_size >>> 0) {
      return -22 // -EINVAL
    }
    pgd.file_offset = newPos
    pspFileSystem_SeekFile(
      f.handle,
      (pgd.data_offset >>> 0) + newPos - (newPos % pgd.block_size),
      FILEMOVE_BEGIN
    )
    return newPos
  }

  // whence is 0, 1 or 2, as those of FILEMOVE. Returns the position or an error.
  function __IoLseekDest(f, offset, whence) {
    var newPos
    if (whence === FILEMOVE_BEGIN) {
      newPos = offset
    } else if (whence === FILEMOVE_CURRENT) {
      newPos = pspFileSystem_GetSeekPos(f.handle) + offset
    } else if (whence === FILEMOVE_END) {
      newPos = f.FileInfo().size + offset
    } else {
      return SCE_KERNEL_ERROR_INVAL
    }
    // On ms0:, a position before the start or past what a u32 holds
    // (pspautotests io/file/file). PSPLink's host0: returns -1 instead.
    if (newPos < 0 || newPos > 0xffffffff) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    return newPos
  }

  function __IoLseek(id, offset, whence) {
    var f = __IoGetFd(id)
    var newPos
    if (!f) {
      return SCE_KERNEL_ERROR_BADF
    }
    if (f.asyncBusy()) {
      // Not signed in the C++: the upper word of the result is 0.
      return SCE_KERNEL_ERROR_ASYNC_BUSY >>> 0
    }
    newPos = __IoLseekDest(f, offset, whence)
    if (newPos < 0) {
      return newPos
    }
    if (f.npdrm) {
      return npdrmLseek(f, offset, whence)
    }
    return pspFileSystem_SeekFile(f.handle, offset, whence)
  }

  function io_finishSeek(result) {
    if (result >= 0 || result === SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT) {
      // Educated guess at timing.
      hleEatCycles(1400)
      hleReSchedule("io seek")
    }
    return result
  }

  function sceIoLseek(id, offset, whence) {
    return io_finishSeek(__IoLseek(id, offset, whence))
  }

  function sceIoLseek32(id, offset, whence) {
    return io_finishSeek(__IoLseek(id, offset, whence) | 0)
  }

  function sceIoLseekAsync(id, offset, whence) {
    var f = __IoGetFd(id)
    var params
    if (!f) {
      return SCE_KERNEL_ERROR_BADF
    }
    if (whence < 0 || whence > 2) {
      return SCE_KERNEL_ERROR_INVAL
    }
    if (f.asyncBusy()) {
      return SCE_KERNEL_ERROR_ASYNC_BUSY
    }
    params = io_asyncParams[id]
    params.op = IOASYNC_SEEK
    params.pos = offset
    params.whence = whence
    IoStartAsyncThread(id, f)
    return 0
  }

  // --- Open and close ---

  // Returns the FileNode, or null with the error in io_result.
  function __IoOpen(filename, flags) {
    var access = FILEACCESS_NONE
    var info = null
    var h = -1
    var isTTY
    var colon
    var f
    if (filename === null) {
      io_result = SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
      return null
    }
    if (IsRemovedMemstickPath(filename)) {
      io_result = SCE_KERNEL_ERROR_NODEV
      return null
    }
    if (flags & PSP_O_RDONLY) {
      access |= FILEACCESS_READ
    }
    if (flags & PSP_O_WRONLY) {
      access |= FILEACCESS_WRITE
    }
    if (flags & PSP_O_APPEND) {
      access |= FILEACCESS_APPEND
    }
    if (flags & PSP_O_CREAT) {
      access |= FILEACCESS_CREATE
    }
    if (flags & PSP_O_TRUNC) {
      access |= FILEACCESS_TRUNCATE
    }
    if (flags & PSP_O_EXCL) {
      access |= FILEACCESS_EXCL
    }

    // Characters FAT can't store make the memory stick driver reject the path
    // outright rather than report a missing file (utility/savedata/idlist).
    colon = filename.indexOf(":")
    if (
      colon >= 0 &&
      /[?*<>|"]/.test(filename.substr(colon + 1)) &&
      pspFileSystem_FlagsFromFilename(filename) & FileSystemFlags_SIMULATE_FAT32
    ) {
      io_result = SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
      return null
    }

    // msstor is the memory stick's raw block device. The VSH opens it only to
    // ask (sceIoIoctl 0x02125008/9), so a node with nothing behind it does, as
    // for tty0:.
    isTTY =
      startsWithNoCase(filename, "tty0:") || startsWithNoCase(filename, "msstor")
    if (isTTY) {
      info = new PSPFileInfo()
      info.name = filename
      info.access = 511 // 0777
      info.exists = true
    } else {
      h = pspFileSystem_OpenFile(filename, access | FILEACCESS_PPSSPP_QUIET)
      if (h < 0) {
        io_result = h
        return null
      }
    }
    io_result = 0

    f = new FileNode()
    kernelObjects.Create(f)
    f.handle = h
    f.fullpath = filename
    f.asyncResult = h
    f.info = info
    f.openMode = access
    f.isTTY = isTTY
    f.npdrm = (flags & PSP_O_NPDRM) !== 0
    return f
  }

  function sceIoOpen(filename, flags) {
    var f
    var error
    var id
    var sys
    hleEatCycles(18000)
    if (filename === null) {
      // Not tested on the PSP.
      return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    }
    if (!__KernelIsDispatchEnabled()) {
      hleEatCycles(48000)
      return IoDispatchDisabledError(filename)
    }
    f = __IoOpen(filename, flags)
    if (!f) {
      error = io_result
      DEBUG_LOG("sceIo", "%08x=sceIoOpen(%s, %08x)", error, filename, flags)
      if (error === SCE_KERNEL_ERROR_NODEV) {
        return error
      }
      if (error === SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND) {
        // UMD: Varies between 5-10ms, could take longer if disc spins up.
        // Card: Path depth matters, but typically between 10-13ms on a standard
        // Pro Duo.
        return hleDelayResult(
          error,
          "file opened",
          pspFileSystem_FlagsFromFilename(filename) & FileSystemFlags_UMD
            ? 6000
            : 10000
        )
      }
      return hleDelayResult(error, "file opened", 10000)
    }

    id = __IoAllocFd(f)
    if (id < 0) {
      io_destroyFile(f.uid)
      return hleDelayResult(id, "file opened", 1000)
    }
    DEBUG_LOG("sceIo", "%d=sceIoOpen(%s, %08x)", id, filename, flags)
    io_asyncParams[id].priority = asyncDefaultPriority
    sys = pspFileSystem_GetSystemFromFilename(filename)
    if (
      sys &&
      !f.isTTY &&
      sys.DevType(f.handle) & (PSPDevType_BLOCK | PSPDevType_EMU_LBN)
    ) {
      // These are fast to open, no delay or even rescheduling happens.
      return id
    }
    if (startsWithNoCase(filename, "msstor")) {
      // Nor does the memory stick's raw device (pspautotests io/msstor/msstor).
      return id
    }
    return hleDelayResult(id, "file opened", __IoOpenDelayUs(filename))
  }

  function sceIoClose(id) {
    var f
    var rawMemstick
    var error
    // Even with no async op (pspautotests io/async/async).
    if (__IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    f = __IoGetFd(id)
    if (f && f.asyncBusy()) {
      // Past SDK 2.06, an async op that's pending or not yet collected keeps the
      // fd open. Misshitsu no Sacrifice closes right after sceIoReadAsync and
      // collects the read later.
      if (sceKernelGetCompiledSdkVersion() > 0x02060010) {
        return SCE_KERNEL_ERROR_ASYNC_BUSY
      }
      // Before that, the close waits for the op, whether it's queued, running or
      // done.
      if (!__KernelIsDispatchEnabled()) {
        return SCE_KERNEL_ERROR_CAN_NOT_WAIT
      }
      // A queued op is cancelled, but one already running is waited for, and the
      // thread waiting on it gets its result.
      if (
        f.pendingAsyncResult &&
        io_asyncParams[id].op === IOASYNC_NONE &&
        !f.closingThread
      ) {
        HLEKernel_CleanupWaitingThreads(
          WAITTYPE_ASYNCIO,
          f.uid,
          f.waitingThreads
        )
        f.closingThread = __KernelGetCurThread()
        f.closingHadWaiter = f.waitingThreads.length > 0
        __KernelWaitCurThread(WAITTYPE_IO, id, 0, 0, false, "io close")
        return 0
      }
    }
    // Closing the memory stick's raw device doesn't reschedule (pspautotests
    // io/msstor/msstor).
    rawMemstick = f !== null && startsWithNoCase(f.fullpath, "msstor")
    error = __IoFreeFd(id)
    if (rawMemstick) {
      return error
    }
    // Timing is not accurate, aiming low for now.
    return hleDelayResult(error, "file closed", 100)
  }

  // --- Files and folders by name ---

  function IoIsFileOpen(sys, path) {
    var i
    var f
    var map
    for (i = PSP_MIN_FD; i < PSP_COUNT_FDS; ++i) {
      f = io_fds[i] ? __IoGetFd(i) : null
      if (f && f.handle !== -1) {
        map = pspFileSystem_MapFilePath(f.fullpath)
        if (
          map.error === 0 &&
          map.system === sys &&
          equalsNoCase(map.path, path)
        ) {
          return true
        }
      }
    }
    return false
  }

  // The error codes for Remove, Mkdir and Rmdir are from ms0: (pspautotests
  // io/file/file).
  function sceIoRemove(filename) {
    var map = pspFileSystem_MapFilePath(filename || "")
    var info
    if (map.error !== 0) {
      return SCE_KERNEL_ERROR_NODEV
    }
    info = map.system.GetFileInfo(map.path)
    if (!info.exists) {
      return hleDelayResult(
        SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND,
        "file removed",
        100
      )
    }
    if (
      info.type === FILETYPE_DIRECTORY ||
      IoIsFileOpen(map.system, map.path) ||
      !pspFileSystem_RemoveFile(filename)
    ) {
      return hleDelayResult(
        SCE_KERNEL_ERROR_ERRNO_NO_PERM,
        "file removed",
        100
      )
    }
    return hleDelayResult(0, "file removed", 100)
  }

  function sceIoMkdir(dirname) {
    var map = pspFileSystem_MapFilePath(dirname || "")
    var result = SCE_KERNEL_ERROR_ERRNO_FILE_ALREADY_EXISTS
    var slash
    var parent
    if (map.error !== 0) {
      return SCE_KERNEL_ERROR_NODEV
    }
    if (map.path === "" || map.path === "/") {
      result = SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    } else if (!map.system.GetFileInfo(map.path).exists) {
      slash = map.path.lastIndexOf("/")
      parent =
        slash > 0 ? map.system.GetFileInfo(map.path.substr(0, slash)) : null
      if (parent && (!parent.exists || parent.type !== FILETYPE_DIRECTORY)) {
        result = SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
      } else if (pspFileSystem_MkDir(dirname)) {
        result = 0
      }
    }
    return hleDelayResult(result, "mkdir", 1000)
  }

  function sceIoRmdir(dirname) {
    var map = pspFileSystem_MapFilePath(dirname || "")
    var info
    var listing
    var canRemove
    var result
    var i
    if (map.error !== 0) {
      return SCE_KERNEL_ERROR_NODEV
    }
    info = map.system.GetFileInfo(map.path)
    if (!info.exists) {
      result = SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    } else {
      canRemove = info.type === FILETYPE_DIRECTORY
      if (canRemove) {
        listing = map.system.GetDirListing(map.path)
        for (i = 0; i < listing.length; i++) {
          if (listing[i].name !== "." && listing[i].name !== "..") {
            canRemove = false
            break
          }
        }
      }
      if (!canRemove) {
        // A file and a directory that isn't empty fail the same way.
        result = SCE_KERNEL_ERROR_ERRNO_NO_PERM
      } else {
        result = pspFileSystem_RmDir(dirname)
          ? 0
          : SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
      }
    }
    return hleDelayResult(result, "rmdir", 1000)
  }

  function sceIoSync() {
    return 0
  }

  // --- Devctl ---

  // Devctl 0x02425856: sets the code page for 8.3 names. We keep the names, so
  // there's nothing to do.
  function IoSetFatCodepage(argAddr, argLen) {
    if (!Memory_IsValid4AlignedAddress(argAddr) || argLen !== 4) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    return 0
  }

  // iofilemgr.prx's sceIoDevctl (6.61, 08001a18) refuses a command with bit 15
  // set from user mode, with ILLEGAL_PERM (pspautotests io/fatmsdevctl).
  function IoDevctlNeedsKernel(cmd) {
    return (
      (cmd & 0x8000) !== 0 &&
      !hleIsKernelMode() &&
      !__KernelCurThreadIsKernelMode()
    )
  }

  // usbpspcm.prx (6.61), devctl handler at 08002d5c: 0x03415001 registers a
  // thread with the PS3 connectivity driver and 0x03415002 unregisters it.
  function IoUsbPspcmRegisterThread(doRegister, argAddr, argLen) {
    var threadID
    if (argLen < 4 || !Memory_IsValid4AlignedAddress(argAddr)) {
      return SCE_ERROR_USBPSPCM_INVALID_PARAMS
    }
    threadID = Memory_Read_U32(argAddr)
    if (!kernelObjects.Get(threadID, SCE_KERNEL_TMID_Thread)) {
      return SCE_ERROR_USBPSPCM_INVALID_PARAMS
    }
    if (doRegister) {
      if (g_usbPspcmThread > 0) {
        return SCE_ERROR_USBPSPCM_ALREADY_REGISTERED
      }
      g_usbPspcmThread = threadID
      return 0
    }
    if (g_usbPspcmThread < 0) {
      return SCE_ERROR_USBPSPCM_NOT_REGISTERED
    }
    if (g_usbPspcmThread !== threadID) {
      return SCE_ERROR_USBPSPCM_INVALID_PARAMS
    }
    g_usbPspcmThread = -1
    return 0
  }

  // The commands of the UMD drive. undefined: it is not one of them.
  function io_umdDevctl(cmd, argAddr, argLen, outPtr, outLen) {
    var hasArg = Memory_IsValidAddress(argAddr) && argLen >= 4
    switch (cmd) {
      case 0x01e18030:
        // Check whether the disc's region matches the console's. Unusually, the
        // answer is the return value: 1 matches, 0 doesn't. This always matches.
        return argLen >= 16 ? 1 : -1
      case 0x01f20001:
        // Get UMD disc type
        if (
          Memory_IsValid4AlignedAddress(outPtr) &&
          Memory_IsValidRange(outPtr, 8) &&
          outLen >= 8
        ) {
          Memory_Write_U32(__UmdDiscType(), outPtr + 4)
          return 0
        }
        return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
      case 0x01f20002:
        // Get UMD current LBA
        if (Memory_IsValid4AlignedAddress(outPtr) && outLen >= 4) {
          Memory_Write_U32(0x10, outPtr) // Assume first sector
          return 0
        }
        return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
      case 0x01f20003:
        if (
          Memory_IsValid4AlignedAddress(argAddr) &&
          argLen >= 4 &&
          Memory_IsValid4AlignedAddress(outPtr) &&
          outLen >= 4
        ) {
          Memory_Write_U32(
            (pspFileSystem_GetFileInfo("umd1:").size - 1) | 0,
            outPtr
          )
          return 0
        }
        return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
      case 0x01f100a3:
        // Seek UMD disc (raw)
        return hasArg
          ? hleDelayResult(0, "dev seek", 100)
          : SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
      case 0x01f300a5:
        // Prepare UMD data into cache and get status
        if (hasArg && Memory_IsValid4AlignedAddress(outPtr)) {
          // Status (unitary index of the requested read, greater or equal to 1)
          Memory_Write_U32(1, outPtr)
          return 0
        }
        return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
      case 0x01f100a4: // Prepare UMD data into cache.
      case 0x01f300a7: // Wait for the UMD data cache thread
      case 0x01f300a8: // Poll the UMD data cache thread: it has finished
      case 0x01f300a9: // Cancel the UMD data cache thread
        return hasArg ? 0 : SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
      case 0x01f100a6:
      case 0x01f100a8:
      case 0x01f100a9:
        // The UMD file seek ioctl (see sceIoIoctl), sent to the device. LocoRoco
        // does this on umd1: with a 4-byte argument and runs fine with a 0.
        WARN_LOG("sceIo", "UNIMPL sceIoDevctl(%08x)", cmd)
        return 0
    }
    return undefined
  }

  // Registers a callback of the memory stick in a list.
  function io_addMemStickCallback(list, cbId, state) {
    var obj = kernelObjects.GetAny(cbId)
    if (list.length >= 32 || !obj || obj.type !== SCE_KERNEL_TMID_Callback) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    list.push(cbId)
    if (MemoryStick_State() === PSP_MEMORYSTICK_STATE_INSERTED) {
      // Only fired immediately if the card is currently inserted.
      // Values observed:
      //  * 1 = Memory stick inserted
      //  * 2 = Memory stick removed
      //  * 4 = Memory stick mounting? (followed by a 1 about 500ms later)
      __KernelNotifyCallback(cbId, state)
    }
    return 0
  }

  function io_removeMemStickCallback(list, cbId) {
    // We want to only remove one at a time.
    var slot = list.indexOf(cbId)
    if (slot < 0) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    list.splice(slot, 1)
    return 0
  }

  // The commands that ms0: and fatms0: share: 0x02425818 (capacity) and
  // 0x02425824 (write protection).
  function io_memStickInfo(cmd, argAddr, argLen, outPtr, outLen) {
    var pointer
    var clusters
    if (MemoryStick_State() !== PSP_MEMORYSTICK_STATE_INSERTED) {
      return SCE_KERNEL_ERROR_ERRNO_DEVICE_NOT_FOUND
    }
    if (cmd === 0x02425824) {
      if (Memory_IsValidRange(outPtr, 4) && outLen === 4) {
        io_write32(0, outPtr)
        return 0
      }
      return -1
    }
    // NOTE: not outPtr
    if (!Memory_IsValidRange(argAddr, 4) || argLen < 4) {
      return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
    }
    pointer = io_read32(argAddr)
    if (Memory_IsValidRange(pointer, 20)) {
      // Pretend we have a 2GB memory stick, with clusters of 32 KB.
      clusters = Math.floor(Math.floor((FAKE_FREE_SPACE * 95) / 100) / 32768)
      io_write32(clusters, pointer) // maxClusters
      io_write32(clusters, pointer + 4) // freeClusters
      io_write32(clusters, pointer + 8) // maxSectors
      io_write32(0x200, pointer + 12) // sectorSize
      io_write32(64, pointer + 16) // sectorCount
    }
    return 0
  }

  function io_mscmDevctl(name, cmd, argAddr, argLen, outPtr, outLen) {
    var mask
    var i
    switch (cmd) {
      case 0x02025801:
        // Check the MemoryStick's driver status (mscmhc0: only.)
        if (Memory_IsValidRange(outPtr, 4) && outLen >= 4) {
          // 1 = not inserted (ready), 4 = inserted
          io_write32(
            MemoryStick_State() === PSP_MEMORYSTICK_STATE_INSERTED
              ? PSP_MEMORYSTICK_STATE_DEVICE_INSERTED
              : PSP_MEMORYSTICK_STATE_DRIVER_READY,
            outPtr
          )
          return 0
        }
        return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
      case 0x02015804:
        // Register MemoryStick's insert/eject callback (mscmhc0)
        if (
          Memory_IsValid4AlignedAddress(argAddr) &&
          outPtr === 0 &&
          argLen >= 4
        ) {
          return io_addMemStickCallback(
            memStickCallbacks,
            Memory_Read_U32(argAddr),
            MemoryStick_State()
          )
        }
        return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
      case 0x02015805:
        // Unregister MemoryStick's insert/eject callback (mscmhc0)
        if (Memory_IsValid4AlignedAddress(argAddr) && argLen >= 4) {
          return io_removeMemStickCallback(
            memStickCallbacks,
            Memory_Read_U32(argAddr)
          )
        }
        return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
      case 0x02025806:
        // Check if the device is inserted (mscmhc0)
        if (Memory_IsValid4AlignedAddress(outPtr) && outLen >= 4) {
          // 1 = Inserted.
          // 2 = Not inserted.
          Memory_Write_U32(MemoryStick_State(), outPtr)
          return 0
        }
        return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
      case 0x02425818:
      case 0x02425824:
        return io_memStickInfo(cmd, argAddr, argLen, outPtr, outLen)
      case 0x02425856:
        return IoSetFatCodepage(argAddr, argLen)
      case 0x02415864:
        // Directory search, used by the VSH media browsers before 3.80.
        return IoOpenFatSearch(argAddr, argLen)
      case 0x02435865:
        // Getstat, with the path given the same way as 0x02415864.
        return IoGetstatFatComponentPath(argAddr, argLen)
      case 0x02435860:
        return IoOpenFatComponentPath(argAddr, argLen)
      case 0x02415862:
        return IoMkdirFatComponentPath(argAddr, argLen)
      case 0x02435861:
        return IoRemoveFatComponentPath(argAddr, argLen)
      case 0x02435867:
        return IoChstatFatComponentPath(argAddr, argLen)
      case 0x02415830:
        return IoRenameFullPaths(argAddr, argLen)
      case 0x0201580b:
        // mscmhc0: only. { u32 values[4], u32 mask }, where mask bit i stores
        // values[i] in the driver (a negative mask stores all four). They're
        // counters, probably errors or retries.
        if (name !== "mscmhc0:") {
          return undefined
        }
        if (!Memory_IsValidRange(argAddr, 20) || argLen < 20) {
          return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
        }
        mask = io_read32(argAddr + 16)
        for (i = 0; i < 4; i++) {
          if (mask < 0 || mask & (1 << i)) {
            g_mscmhcCounters[i] = io_read32(argAddr + i * 4)
          }
        }
        return 0
      case 0x0202580a:
        // mscmhc0: only. Reads back the four counters 0x0201580B sets.
        if (name !== "mscmhc0:") {
          return undefined
        }
        if (!Memory_IsValidRange(outPtr, 16) || outLen < 16) {
          return SCE_ERROR_MEMSTICK_DEVCTL_BAD_PARAMS
        }
        for (i = 0; i < 4; i++) {
          io_write32(g_mscmhcCounters[i], outPtr + i * 4)
        }
        return 0
    }
    return undefined
  }

  function io_fatmsDevctl(cmd, argAddr, argLen, outPtr, outLen) {
    switch (cmd) {
      case 0x02425856:
        return IoSetFatCodepage(argAddr, argLen)
      case 0x0240d81e:
        // Invalidate the driver's file table cache. We have none.
        return IoDevctlNeedsKernel(cmd) ? SCE_KERNEL_ERROR_ILLEGAL_PERM : 0
      case 0x0241d813:
        // sysconf_plugin and update_plugin (6.61) send it through vshbridge, with
        // a pointer to an empty string. Kernel only (pspautotests io/xmbdevctl).
        if (IoDevctlNeedsKernel(cmd)) {
          return SCE_KERNEL_ERROR_ILLEGAL_PERM
        }
        if (
          argLen < 4 ||
          !Memory_IsValid4AlignedAddress(argAddr) ||
          !Memory_Read_U32(argAddr)
        ) {
          return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
        }
        return 0
      case 0x02415830:
        return IoRenameFullPaths(argAddr, argLen)
      case 0x02415821:
        // MScmRegisterMSInsertEjectCallback
        if (Memory_IsValidRange(argAddr, argLen) && argLen >= 4) {
          return io_addMemStickCallback(
            memStickFatCallbacks,
            io_read32(argAddr),
            MemoryStick_FatState()
          )
        }
        return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
      case 0x02415822:
        // MScmUnregisterMSInsertEjectCallback
        if (Memory_IsValidRange(argAddr, 4) && argLen >= 4) {
          return io_removeMemStickCallback(
            memStickFatCallbacks,
            io_read32(argAddr)
          )
        }
        return undefined
      case 0x02415823:
        // Set FAT as enabled
        if (Memory_IsValidRange(argAddr, 4) && argLen === 4) {
          MemoryStick_SetFatState(io_read32(argAddr))
          return 0
        }
        return -1
      case 0x02425823:
        // Check if FAT enabled
        // If the values added together are >= 0x80000000, or less than outPtr,
        // invalid address.
        if (((outPtr + outLen) | 0) < (outPtr | 0)) {
          return SCE_KERNEL_ERROR_ILLEGAL_ADDR
        }
        if (!Memory_IsValidRange(outPtr, 4)) {
          // Technically, only checks for NULL, crashes for many bad addresses.
          return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
        }
        // Does not care about outLen, even if it's 0.
        // Note: writes 1 when inserted, 0 when not inserted.
        io_write32(MemoryStick_FatState(), outPtr)
        return hleDelayResult(0, "check fat state", cyclesToUs(23500))
      case 0x02425818:
      case 0x02425824:
        return io_memStickInfo(cmd, argAddr, argLen, outPtr, outLen)
    }
    return undefined
  }

  var EMULATOR_DEVCTL__GET_HAS_DISPLAY = 1
  var EMULATOR_DEVCTL__SEND_OUTPUT = 2
  var EMULATOR_DEVCTL__IS_EMULATOR = 3
  var EMULATOR_DEVCTL__VERIFY_STATE = 4
  var EMULATOR_DEVCTL__EMIT_SCREENSHOT = 0x20
  var EMULATOR_DEVCTL__TOGGLE_FASTFORWARD = 0x30
  var EMULATOR_DEVCTL__GET_ASPECT_RATIO = 0x31
  var EMULATOR_DEVCTL__GET_SCALE = 0x32
  var EMULATOR_DEVCTL__GET_AXIS = 0x33
  var EMULATOR_DEVCTL__GET_VKEY = 0x34

  // Emulator special tricks! JS: save states, screenshots and plugins (axes and
  // keys) do not exist here: those commands do nothing.
  function io_emulatorDevctl(cmd, argAddr, argLen, outPtr) {
    var start
    var hasOut = Memory_IsValidRange(outPtr, 4)
    switch (cmd) {
      case EMULATOR_DEVCTL__GET_HAS_DISPLAY:
        if (hasOut) {
          io_write32(PSP_CoreParameter().headLess ? 0 : 1, outPtr)
        }
        break
      case EMULATOR_DEVCTL__SEND_OUTPUT:
        if (argLen > 0 && Memory_IsValidRange(argAddr, argLen)) {
          io_sentOutput = true
          start = Memory_Offset(argAddr)
          Core_SendDebugOutput(utf8Decode(HEAPU8, start, start + argLen))
        }
        break
      case EMULATOR_DEVCTL__IS_EMULATOR:
        if (hasOut) {
          io_write32(1, outPtr)
        }
        break
      case EMULATOR_DEVCTL__TOGGLE_FASTFORWARD:
        PSP_CoreParameter().fastForward = argAddr !== 0
        break
      case EMULATOR_DEVCTL__GET_ASPECT_RATIO:
        if (hasOut) {
          io_write32(bitsFromFloat(480 / 272), outPtr)
        }
        break
      case EMULATOR_DEVCTL__GET_SCALE:
        if (hasOut) {
          io_write32(bitsFromFloat(1), outPtr)
        }
        break
    }
    return 0
  }

  function sceIoDevctl(name, cmd, argAddr, argLen, outPtr, outLen) {
    var result
    name = name || ""

    if (name === "kemulator:" || name === "emulator:") {
      return io_emulatorDevctl(cmd, argAddr, argLen, outPtr)
    }
    DEBUG_LOG(
      "sceIo",
      'sceIoDevctl("%s", %08x, %08x, %d, %08x, %d)',
      name,
      cmd,
      argAddr,
      argLen,
      outPtr,
      outLen
    )

    // The memory stick's raw device (see sceIoIoctl). 0x02125802 is the stick's
    // type code: a PSP with its stick answers 0x40 (pspautotests
    // io/msstor/msstor). 0x02125801 copies 5 bytes of the stick's state, which we
    // don't know; only its size check is here.
    if (startsWithNoCase(name, "msstor")) {
      if (
        cmd === 0x02125801 &&
        (!Memory_IsValidRange(outPtr, 5) || outLen < 5)
      ) {
        return SCE_ERROR_MSSTOR_BAD_PARAMS
      }
      if (cmd === 0x02125802) {
        if (!Memory_IsValidRange(outPtr, 4) || outLen < 4) {
          return SCE_ERROR_MSSTOR_BAD_PARAMS
        }
        io_write32(0x40, outPtr)
        return 0
      }
    }

    // UMD checks
    result = io_umdDevctl(cmd, argAddr, argLen, outPtr, outLen)
    if (result !== undefined) {
      return result
    }

    // loadexec asks the boot device whether LoadExec may run from it: 0x00208811
    // for a UMD boot, 0x00208813 from the memory stick.
    if (name === "disc0:" && (cmd === 0x00208810 || cmd === 0x00208811)) {
      return IoDevctlNeedsKernel(cmd) ? SCE_KERNEL_ERROR_ILLEGAL_PERM : 0
    }

    // lfatfs.prx (6.61, 08003178) flushes the flash FAT.
    if (startsWithNoCase(name, "flashfat") && cmd === 0x00005802) {
      return 0
    }

    // The PSP Go's internal storage. A PSP that isn't a Go has no such device
    // (pspautotests io/xmbdevctl).
    if (name === "ef0:") {
      return SCE_KERNEL_ERROR_NODEV
    }

    if (
      name === "usbpspcm:" &&
      (cmd === 0x03415001 || cmd === 0x03415002)
    ) {
      return IoUsbPspcmRegisterThread(cmd === 0x03415001, argAddr, argLen)
    }

    // This should really send it on to a FileSystem implementation instead.
    if (name === "mscmhc0:" || name === "ms0:" || name === "memstick:") {
      result = io_mscmDevctl(name, cmd, argAddr, argLen, outPtr, outLen)
    } else if (name === "fatms0:") {
      result = io_fatmsDevctl(cmd, argAddr, argLen, outPtr, outLen)
    } else if (
      name === "fatmsOem0:" &&
      (cmd === 0x02405852 || cmd === 0x02405853)
    ) {
      // From fatmsmod.prx (1.50): 0x02405852 stores a word in the driver and
      // 0x02405853 reads it back into the argument.
      if (!Memory_IsValid4AlignedAddress(argAddr) || argLen < 4) {
        return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
      }
      if (cmd === 0x02405852) {
        g_fatmsOemValue = Memory_Read_U32(argAddr)
      } else {
        Memory_Write_U32(g_fatmsOemValue, argAddr)
      }
      return 0
    }
    if (result !== undefined) {
      return result
    }

    ERROR_LOG("sceIo", 'UNIMPL sceIoDevctl("%s", %08x)', name, cmd)
    return SCE_KERNEL_ERROR_UNSUP
  }

  // --- Rename ---

  // move: 'to' is a full path, which may be in another directory. Otherwise, only
  // its last component counts, and the file stays in its directory.
  function IoRename(from, to, move) {
    var dest
    var fromColon
    var toColon
    var fromSlash
    var result
    // sceIoRename doesn't expand wildcards, it refuses them - in either path, and
    // before it looks at whether anything is actually there.
    if (/[*?]/.test(from) || /[*?]/.test(to)) {
      return hleDelayResult(
        SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT,
        "file renamed",
        1000
      )
    }
    if (!pspFileSystem_GetFileInfo(from).exists) {
      return hleDelayResult(
        SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND,
        "file renamed",
        1000
      )
    }

    // The PSP won't rename onto something that already exists, and renaming a
    // file onto itself counts. For a plain rename that's the new name in the old
    // file's directory, wherever 'to' points (pspautotests io/fatmsdevctl).
    // Another device is refused further down, as XDEV.
    dest = to
    fromColon = from.indexOf(":")
    toColon = to.indexOf(":")
    if (
      !move &&
      (toColon < 0 ||
        (toColon === fromColon &&
          from.substr(0, fromColon) === to.substr(0, toColon)))
    ) {
      fromSlash = from.lastIndexOf("/")
      if (fromSlash >= 0) {
        dest =
          from.substr(0, fromSlash + 1) + to.substr(to.lastIndexOf("/") + 1)
      }
    }
    if (pspFileSystem_GetFileInfo(dest).exists) {
      return hleDelayResult(
        SCE_KERNEL_ERROR_ERRNO_FILE_ALREADY_EXISTS,
        "file renamed",
        1000
      )
    }

    result = move
      ? pspFileSystem_MoveFileToPath(from, to)
      : pspFileSystem_RenameFile(from, to)
    if (result === SCE_KERNEL_ERROR_XDEV) {
      // Renaming across devices is refused up front, without the wait the other
      // errors take.
      return result
    }
    return hleDelayResult(result, "file renamed", 1000)
  }

  function sceIoRename(from, to) {
    return IoRename(from || "", to || "", false)
  }

  // sceIoDevctl("ms0:", 0x02415830): a rename that takes the new name as a full
  // path, so it can move the file to another directory. The argument is { const
  // char *oldPath, const char *newPath }, both on the device.
  function IoRenameFullPaths(argAddr, argLen) {
    var oldPath
    var newPath
    if (
      argLen < 8 ||
      !Memory_IsValid4AlignedAddress(argAddr) ||
      !Memory_IsValidRange(argAddr, 8)
    ) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    oldPath = Memory_GetString(Memory_Read_U32(argAddr))
    newPath = Memory_GetString(Memory_Read_U32(argAddr + 4))
    // The paths are on the device: "ms0:/PSP/..." is refused (pspautotests
    // io/fatmsdevctl).
    if (
      oldPath === null ||
      newPath === null ||
      oldPath.indexOf(":") >= 0 ||
      newPath.indexOf(":") >= 0
    ) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    return IoRename("ms0:" + oldPath, "ms0:" + newPath, true)
  }

  function sceIoChdir(dirname) {
    return pspFileSystem_ChDir(dirname || "")
  }

  // --- Async ---

  function sceIoChangeAsyncPriority(id, priority) {
    var f
    var inherit
    // priority = -1 is valid,means the current thread'priority
    if (priority !== -1 && (priority < 0x08 || priority > 0x77)) {
      return SCE_KERNEL_ERROR_ILLEGAL_PRIORITY
    }
    if (id === -1) {
      asyncDefaultPriority = priority
      return 0
    }
    f = __IoGetFd(id)
    if (!f) {
      return SCE_KERNEL_ERROR_BADF
    }
    // From SDK 4.02, -1 stays -1 and the thread takes on each submitter's
    // priority (pspautotests io/async/async).
    inherit =
      priority === -1 && sceKernelGetCompiledSdkVersion() >>> 0 >= 0x04020000
    if (io_asyncThreads[id] && !io_asyncThreads[id].Stopped() && !inherit) {
      if (priority === -1) {
        priority = KernelCurThreadPriority()
      }
      io_asyncThreads[id].ChangePriority(priority)
    }
    io_asyncParams[id].priority = priority
    return 0
  }

  function sceIoCloseAsync(id) {
    var f = io_beginAsync(id)
    if (!f) {
      return io_result
    }
    f.closePending = true
    io_asyncParams[id].op = IOASYNC_CLOSE
    IoStartAsyncThread(id, f)
    return 0
  }

  function sceIoSetAsyncCallback(id, clbckId, clbckArg) {
    var f = __IoGetFd(id)
    if (!f) {
      return SCE_KERNEL_ERROR_BADF
    }
    // 0 doesn't clear it (pspautotests io/async/async).
    if (!kernelObjects.Get(clbckId, SCE_KERNEL_TMID_Callback)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }
    f.callbackID = clbckId
    f.callbackArg = clbckArg
    return 0
  }

  // See notes on timing in sceIoOpen.
  function IoAsyncOpenDelayUs(f, filename, error) {
    var sys = pspFileSystem_GetSystemFromFilename(filename)
    if (!sys) {
      return 80
    }
    if (error === SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND) {
      return sys.Flags() & FileSystemFlags_UMD ? 6000 : 10000
    }
    if (sys.DevType(f.handle) & (PSPDevType_BLOCK | PSPDevType_EMU_LBN)) {
      // These are fast to open, no delay or even rescheduling happens.
      return 80
    }
    return sys.Flags() & FileSystemFlags_UMD ? 4000 : 10000
  }

  function sceIoOpenAsync(filename, flags) {
    var f
    var error
    var fd
    var params
    hleEatCycles(18000)
    if (filename === null) {
      // Not tested on the PSP.
      return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    }
    // Intentionally does not work when interrupts disabled.
    if (!__KernelIsDispatchEnabled()) {
      sceKernelResumeDispatchThread(1)
    }

    f = __IoOpen(filename, flags)
    error = io_result
    // We have to return an fd here, which may have been destroyed when we reach
    // Wait if it failed.
    if (!f) {
      if (error === SCE_KERNEL_ERROR_NODEV) {
        return error
      }
      f = new FileNode()
      kernelObjects.Create(f)
      f.handle = -1
      f.fullpath = filename
      f.closePending = true
    }

    // We need an fd even for errors, since it's async.
    fd = __IoAllocFd(f)
    if (fd < 0) {
      io_destroyFile(f.uid)
      return hleDelayResult(fd, "file opened", 1000)
    }

    params = io_asyncParams[fd]
    params.op = IOASYNC_OPEN
    params.priority = asyncDefaultPriority
    params.delayUs = IoAsyncOpenDelayUs(f, filename, error)
    IoStartAsyncThread(fd, f)

    // A lot of games check for the presence of files and are fine with no.
    f.asyncResult = error !== 0 ? error : fd
    return fd
  }

  // Later SDKs refuse a NULL result pointer before looking at the fd's state
  // (pspautotests io/async/async).
  function IsMissingAsyncResultAddr(address) {
    return (
      address === 0 && sceKernelGetCompiledSdkVersion() >>> 0 > 0x0506ffff
    )
  }

  // Gives the result that is ready.
  function io_collectAsyncResult(f, id, address) {
    io_writeAsyncResult(f, address)
    f.hasAsyncResult = false
    if (f.closePending) {
      __IoFreeFd(id)
    }
  }

  function io_waitAsyncResult(f, address, processCallbacks) {
    f.waitingThreads.push(__KernelGetCurThread())
    __KernelWaitCurThread(
      WAITTYPE_ASYNCIO,
      f.uid,
      address,
      0,
      processCallbacks,
      "io waited"
    )
  }

  // What the functions below start with: the error, or 0.
  function io_checkAsyncWait(f, address) {
    if (!f) {
      return SCE_KERNEL_ERROR_BADF
    }
    if (__IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    if (IsMissingAsyncResultAddr(address)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    return 0
  }

  function sceIoGetAsyncStat(id, poll, address) {
    return poll ? sceIoPollAsync(id, address) : sceIoWaitAsync(id, address)
  }

  function sceIoWaitAsync(id, address) {
    var f = __IoGetFd(id)
    var error = io_checkAsyncWait(f, address)
    if (error !== 0) {
      return error
    }
    if (f.pendingAsyncResult) {
      if (!__KernelIsDispatchEnabled()) {
        return SCE_KERNEL_ERROR_CAN_NOT_WAIT
      }
      io_waitAsyncResult(f, address, false)
      return 0
    }
    if (f.hasAsyncResult) {
      // A ready result is collected even with dispatch disabled.
      io_collectAsyncResult(f, id, address)
      return 0
    }
    // This is normal.
    return SCE_KERNEL_ERROR_NOASYNC
  }

  function sceIoWaitAsyncCB(id, address) {
    var f = __IoGetFd(id)
    var error = io_checkAsyncWait(f, address)
    if (error !== 0) {
      return error
    }
    if (f.pendingAsyncResult && !__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    hleCheckCurrentCallbacks()
    if (f.pendingAsyncResult) {
      io_waitAsyncResult(f, address, true)
      return 0
    }
    if (f.hasAsyncResult) {
      io_collectAsyncResult(f, id, address)
      return 0
    }
    return SCE_KERNEL_ERROR_NOASYNC
  }

  function sceIoPollAsync(id, address) {
    var f = __IoGetFd(id)
    var error = io_checkAsyncWait(f, address)
    if (error !== 0) {
      return error
    }
    if (f.pendingAsyncResult) {
      return 1
    }
    if (f.hasAsyncResult) {
      io_collectAsyncResult(f, id, address)
      return 0
    }
    return SCE_KERNEL_ERROR_NOASYNC
  }

  // --- Directories ---

  // Some directories that games should not be able to find out about.
  var io_pspFolderBlacklist =
    /^(CHEATS|PPSSPP_STATE|PLUGINS|SYSTEM|SCREENSHOT|TEXTURES|DUMP|SHADERS|DRIVERS)$/i

  function sceIoDopen(path) {
    var listing
    var filtered
    var discID
    var dir
    var name
    var i
    if (path === null) {
      // Not tested on the PSP. Matches sceIoOpen.
      return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    }
    if (IsRemovedMemstickPath(path)) {
      return SCE_KERNEL_ERROR_NODEV
    }
    listing = pspFileSystem_GetDirListing(path)
    if (!listing.exists) {
      return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    }

    if (path === "ms0:/PSP" || path === "ms0:") {
      filtered = []
      for (i = 0; i < listing.length; i++) {
        name = listing[i].name
        // Also don't let games see a GAME directory in the root. This confuses
        // Wipeout...
        if (
          !io_pspFolderBlacklist.test(name) &&
          !(path === "ms0:" && equalsNoCase(name, "GAME"))
        ) {
          filtered.push(listing[i])
        }
      }
      listing = filtered
    }

    // NHL 07 reads one SAVEDATA entry every other frame, three times over, before
    // going online.
    if (
      g_CompatFlags.HideOtherGamesSaveData &&
      /^ms0:\/*PSP\/SAVEDATA\/*$/i.test(path)
    ) {
      discID = g_paramSFO.GetDiscID()
      filtered = []
      for (i = 0; i < listing.length; i++) {
        name = listing[i].name
        if (name === "." || name === ".." || startsWithNoCase(name, discID)) {
          filtered.push(listing[i])
        }
      }
      listing = filtered
    }

    dir = new DirListing()
    dir.listing = listing
    dir.name = path
    // TODO of PPSSPP: the result is delayed only from the memstick, it seems.
    return kernelObjects.Create(dir)
  }

  function sceIoDread(id, dirent) {
    var dir = kernelObjects.Get(id, PPSSPP_KERNEL_TMID_DirList)
    var info
    var isFATDir
    var name
    var shortName
    var priv
    if (!dir) {
      return SCE_KERNEL_ERROR_BADF
    }
    if (!Memory_IsValidRange(dirent, SCEIODIRENT_SIZE)) {
      Core_MemoryException(dirent, SCEIODIRENT_SIZE, R[REG_PC])
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    if (dir.index === dir.listing.length) {
      Memory_Write_U8(0, dirent + SCEIODIRENT_NAME)
      return 0
    }

    info = dir.listing[dir.index]
    isFATDir =
      (pspFileSystem_FlagsFromFilename(dir.name) &
        FileSystemFlags_SIMULATE_FAT32) !==
      0
    __IoGetStat(dirent, info, isFATDir)
    Memory_WriteString(dirent + SCEIODIRENT_NAME, info.name, 256)

    // Only write d_private for memory stick, for supporting Custom BGM
    // ref JPCSP https://code.google.com/p/jpcsp/source/detail?r=3468
    priv = isFATDir ? io_read32(dirent + SCEIODIRENT_PRIVATE) >>> 0 : 0
    if (Memory_IsValidAddress(priv)) {
      name = utf8Encode(info.name)
      shortName = utf8Encode(dir.ShortName(dir.index))
      if (sceKernelGetCompiledSdkVersion() >>> 0 <= 0x0307ffff) {
        // d_private is pointing to an area of unknown size
        // - [0..12] "8.3" file name (null-terminated), could be empty.
        // - [13..???] long file name (null-terminated)
        if (Memory_IsValidRange(priv, 13 + 256)) {
          io_strcpyLimit(priv, shortName, 13)
          io_strcpyLimit(priv + 13, name, 256)
        }
      } else if (
        // d_private is pointing to an area of total size 1044
        // - [0..3] size of area
        // - [4..19] "8.3" file name (null-terminated), could be empty.
        // - [20..???] long file name (null-terminated)
        Memory_IsValidRange(priv, 1044) &&
        io_read32(priv) >>> 0 >= 1044
      ) {
        io_strcpyLimit(priv + 4, shortName, 16)
        io_strcpyLimit(priv + 20, name, 256)
      }
    }
    // TODO of PPSSPP: improve timing. Only happens on the *first* entry read, ms
    // and umd.
    if (dir.index++ === 0) {
      return hleDelayResult(1, "readdir", 1000)
    }
    return 1
  }

  function sceIoDclose(id) {
    return kernelObjects.Destroy(id, PPSSPP_KERNEL_TMID_DirList)
      ? 0
      : SCE_KERNEL_ERROR_BADF
  }

  // --- The memory stick FAT driver, with names in UTF-16 ---

  // Reads a null-terminated UTF-16 string from guest memory. null if not valid.
  function ReadGuestUTF16(addr) {
    var str = ""
    var c
    var i
    for (i = 0; i < 256; i++) {
      if (!Memory_IsValidRange(addr + i * 2, 2)) {
        return null
      }
      c = Memory_Read_U8(addr + i * 2) | (Memory_Read_U8(addr + i * 2 + 1) << 8)
      if (c === 0) {
        return str
      }
      str += String.fromCharCode(c)
    }
    return null
  }

  // Reads a null-terminated list of pointers to UTF-16 strings.
  function ReadGuestUTF16List(addr) {
    var out = []
    var ptr
    var str
    var i
    for (i = 0; i < 64; i++) {
      if (!Memory_IsValid4AlignedAddress(addr + i * 4)) {
        return null
      }
      ptr = Memory_Read_U32(addr + i * 4) >>> 0
      if (ptr === 0) {
        return out
      }
      str = ReadGuestUTF16(ptr)
      if (str === null) {
        return null
      }
      out.push(str)
    }
    return null
  }

  // A path given as a list of UTF-16 components, like "/", "PSP", "MUSIC". null
  // if not valid.
  function ReadFatComponentPath(addr) {
    var components = addr ? ReadGuestUTF16List(addr) : null
    var path = "ms0:"
    var i
    if (!components) {
      return null
    }
    for (i = 0; i < components.length; i++) {
      if (components[i] !== "/") {
        path += "/" + components[i]
      }
    }
    return path === "ms0:" ? "ms0:/" : path
  }

  // The words of the argument of a command, or null if it is shorter.
  function io_fatArguments(argAddr, argLen, count) {
    var words = []
    var i
    if (
      argLen < count * 4 ||
      !Memory_IsValid4AlignedAddress(argAddr) ||
      !Memory_IsValidRange(argAddr, count * 4)
    ) {
      return null
    }
    for (i = 0; i < count; i++) {
      words.push(Memory_Read_U32(argAddr + i * 4) >>> 0)
    }
    return words
  }

  // sceIoDevctl("ms0:", 0x02435865): sceIoGetstat with the path given as UTF-16
  // components. The argument is { path list, SceIoStat *, options }.
  function IoGetstatFatComponentPath(argAddr, argLen) {
    var args = io_fatArguments(argAddr, argLen, 3)
    var path = args ? ReadFatComponentPath(args[0]) : null
    var info
    if (
      path === null ||
      !args[2] ||
      !Memory_IsValidRange(args[1], SCEIOSTAT_SIZE)
    ) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    info = pspFileSystem_GetFileInfo(path)
    if (!info.exists) {
      return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    }
    __IoGetStat(args[1], info, true)
    return 0
  }

  // sceIoDevctl("ms0:", 0x02435860): sceIoOpen with the path given as UTF-16
  // components. The argument is { path list, flags, mode, options }.
  function IoOpenFatComponentPath(argAddr, argLen) {
    var args = io_fatArguments(argAddr, argLen, 4)
    var path = args ? ReadFatComponentPath(args[0]) : null
    var f
    var id
    if (path === null || !args[3]) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    f = __IoOpen(path, args[1] | 0)
    if (!f) {
      return io_result
    }
    id = __IoAllocFd(f)
    if (id < 0) {
      io_destroyFile(f.uid)
      return id
    }
    io_asyncParams[id].priority = asyncDefaultPriority
    return id
  }

  // sceIoDevctl("ms0:", 0x02415862): sceIoMkdir with the path given as UTF-16
  // components. The argument is { path list, mode, options }.
  function IoMkdirFatComponentPath(argAddr, argLen) {
    var args = io_fatArguments(argAddr, argLen, 3)
    var path = args ? ReadFatComponentPath(args[0]) : null
    if (path === null) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    return hleDelayResult(
      pspFileSystem_MkDir(path)
        ? 0
        : SCE_KERNEL_ERROR_ERRNO_FILE_ALREADY_EXISTS,
      "mkdir",
      1000
    )
  }

  // sceIoDevctl("ms0:", 0x02435861): sceIoRemove with the path given as UTF-16
  // components. The argument is { path list, options }.
  function IoRemoveFatComponentPath(argAddr, argLen) {
    var args = io_fatArguments(argAddr, argLen, 2)
    var path = args ? ReadFatComponentPath(args[0]) : null
    return path === null
      ? SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
      : sceIoRemove(path)
  }

  // sceIoDevctl("ms0:", 0x02435867): sceIoChstat with the path given as UTF-16
  // components. The argument is { path list, SceIoStat *, bits }.
  function IoChstatFatComponentPath(argAddr, argLen) {
    var args = io_fatArguments(argAddr, argLen, 3)
    var path = args ? ReadFatComponentPath(args[0]) : null
    if (path === null) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    if (!pspFileSystem_GetFileInfo(path).exists) {
      return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    }
    return sceIoChstat(path, args[1], args[2])
  }

  // Case-insensitive, like FAT. Only * and ?.
  function FatPatternMatch(pattern, name) {
    var source = pattern
      .replace(/[\\\^$.|+()\[\]{}]/g, "\\$&")
      .replace(/\*+/g, "[\\s\\S]*")
      .replace(/\?/g, "[\\s\\S]")
    return new RegExp("^" + source + "$", "i").test(name)
  }

  // The memory stick FAT driver's directory search, which the VSH's media
  // browsers used before 3.80. sceIoDevctl("ms0:", 0x02415864) takes three
  // pointers: a null-terminated list of UTF-16 path components, a list of UTF-16
  // name patterns, and an options struct. It returns a directory fd, read with
  // sceIoIoctl(0x02425069) and closed with sceIoDclose.
  function IoOpenFatSearch(argAddr, argLen) {
    var args = io_fatArguments(argAddr, argLen, 3)
    var path = args ? ReadFatComponentPath(args[0]) : null
    var patterns = args && args[1] ? ReadGuestUTF16List(args[1]) : null
    var listing
    var dir
    var i
    var j
    if (path === null || patterns === null || !args[2]) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    listing = pspFileSystem_GetDirListing(path)
    if (!listing.exists) {
      return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    }
    dir = new DirListing()
    for (i = 0; i < listing.length; i++) {
      if (listing[i].name === "." || listing[i].name === "..") {
        continue
      }
      for (j = 0; j < patterns.length; j++) {
        if (FatPatternMatch(patterns[j], listing[i].name)) {
          dir.listing.push(listing[i])
          break
        }
      }
    }
    dir.name = path
    return kernelObjects.Create(dir)
  }

  function WriteGuestUTF16(addr, str, maxChars) {
    var i
    for (i = 0; i < str.length && i < maxChars - 1; i++) {
      io_write16(str.charCodeAt(i), addr + i * 2)
    }
    io_write16(0, addr + i * 2)
  }

  // Fills a SceIoDirent with the next entry of dir, like sceIoDread, but with
  // d_private always in the old layout (8.3 name at +0, long name at +13).
  // Returns the entry's index, or -1 at the end.
  function IoReadFatDirent(dir, dirent) {
    var index = dir.index
    var name
    var priv
    if (index >= dir.listing.length) {
      return -1
    }
    dir.index++
    name = utf8Encode(dir.listing[index].name)
    __IoGetStat(dirent, dir.listing[index], true)
    io_strcpyLimit(dirent + SCEIODIRENT_NAME, name, 256)
    priv = io_read32(dirent + SCEIODIRENT_PRIVATE) >>> 0
    if (Memory_IsValidRange(priv, 13 + 256)) {
      io_strcpyLimit(priv, utf8Encode(dir.ShortName(index)), 13)
      io_strcpyLimit(priv + 13, name, 256)
    }
    return index
  }

  // On FAT, a name that's already a valid 8.3 name has no long name entry.
  function FatLongName(dir, index) {
    var name = dir.listing[index].name
    return name === dir.ShortName(index) ? "" : name
  }

  // Reads the next entry of a search started by IoOpenFatSearch. The 0x224 byte
  // argument holds:
  //   +0x000  SceIoDirent *, filled as by sceIoDread
  //   +0x004  the 8.3 name in UTF-16, 13 chars
  //   +0x01E  the long name in UTF-16, 256 chars, empty if the entry has none
  //   +0x220  int *, gets the status of converting the 8.3 name to UTF-16
  // Returns 1 per entry, 0 at the end.
  function IoReadFatSearchEntry(dir, argAddr, argLen) {
    var dirent
    var index
    var statusAddr
    if (argLen !== 0x224 || !Memory_IsValidRange(argAddr, 0x224)) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    dirent = io_read32(argAddr) >>> 0
    if (!Memory_IsValidRange(dirent, SCEIODIRENT_SIZE)) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    index = IoReadFatDirent(dir, dirent)
    if (index < 0) {
      return 0
    }
    WriteGuestUTF16(argAddr + 0x4, dir.ShortName(index), 13)
    WriteGuestUTF16(argAddr + 0x1e, FatLongName(dir, index), 256)
    statusAddr = io_read32(argAddr + 0x220) >>> 0
    if (Memory_IsValid4AlignedAddress(statusAddr)) {
      Memory_Write_U32(0, statusAddr)
    }
    return 1
  }

  // ioctl 0x02425051 on a memory stick directory fd: sceIoDread plus the name in
  // UTF-16. The 0x208 byte argument:
  //   +0x000  SceIoDirent *, filled as by sceIoDread
  //   +0x004  the long name in UTF-16, 256 chars. If the entry has none: the 8.3
  //           name if the flag at +0x204 is 1, else empty.
  //   +0x204  int flag, see above
  // Returns 1 per entry, 0 at the end.
  function IoReadFatDirentUTF16(dir, argAddr, argLen) {
    var dirent
    var index
    var name
    if (argLen < 0x208 || !Memory_IsValidRange(argAddr, 0x208)) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    dirent = io_read32(argAddr) >>> 0
    if (!Memory_IsValidRange(dirent, SCEIODIRENT_SIZE)) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    index = IoReadFatDirent(dir, dirent)
    if (index < 0) {
      return 0
    }
    name = FatLongName(dir, index)
    if (name === "" && io_read32(argAddr + 0x204) === 1) {
      name = dir.ShortName(index)
    }
    WriteGuestUTF16(argAddr + 0x4, name, 256)
    return 1
  }

  // --- Ioctl ---

  // 0x01010005 and 0x01f100a6: { u64 offset, u32 unk, u32 whence }.
  function io_ioctlSeek(f, indataPtr, inlen, error) {
    var offset
    var whence
    var newPos
    // The whole struct is read, whatever inlen says.
    if (!Memory_IsValidRange(indataPtr, 16) || inlen < 4) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    offset = s64(io_read32(indataPtr), io_read32(indataPtr + 4))
    whence = io_read32(indataPtr + 12)
    newPos = __IoLseekDest(f, offset, whence)
    if (newPos < 0 || newPos > f.FileInfo().size) {
      // Not allowed to seek past the end of the file with this API.
      return error
    }
    pspFileSystem_SeekFile(f.handle, lo32(offset) | 0, whence)
    return 0
  }

  function io_ioctlOut32(value, outdataPtr, outlen) {
    if (!Memory_IsValidRange(outdataPtr, 4) || outlen < 4) {
      return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
    }
    io_write32(value, outdataPtr)
    return 0
  }

  // Define decryption key (amctrl.prx DRM)
  function io_ioctlOpenPGD(f, indataPtr, inlen) {
    var key = null
    // Zeroed in case the file is shorter.
    var header = new Uint8Array(0x90)
    var plainOffset
    if (Memory_IsValidRange(indataPtr, 16) && inlen === 16) {
      key = new Uint8Array(Memory_GetBytes(indataPtr, 16))
    }
    INFO_LOG("sceIo", "ioctl: Decrypting PGD DRM files from '%s'", f.fullpath)
    pspFileSystem_SeekFile(f.handle, f.pgd_offset | 0, FILEMOVE_BEGIN)
    pspFileSystem_ReadFile(f.handle, header, 0x90)
    if (f.pgdInfo) {
      pgd_close(f.pgdInfo)
    }
    f.pgdInfo = pgd_open(__ChnnlsvKirkState(), header, 2, key) || null
    if (f.pgdInfo) {
      // Everything OK.
      f.npdrm = true
      f.pgdInfo.data_offset += f.pgd_offset
      return 0
    }
    f.npdrm = false
    plainOffset = f.pgd_offset
    // Reset PGD offset so file can be read as regular file
    f.pgd_offset = 0
    if (iso_u32(header, 0) === 0x44475000) {
      // File is PGD file, but key mismatch
      pspFileSystem_SeekFile(f.handle, 0, FILEMOVE_BEGIN)
      ERROR_LOG("sceIo", "%s is PGD file, but its key is not right", f.fullpath)
      return SCE_ERROR_PGD_INVALID_HEADER
    }
    // File is not encrypted. Read from where the PGD would start (0 for an
    // ordinary file).
    pspFileSystem_SeekFile(f.handle, plainOffset | 0, FILEMOVE_BEGIN)
    return 0
  }

  // The 0x60-byte system information block the driver read from the stick. Laid
  // out like an MS Pro's system information, values made up.
  function io_msstorSystemInfo(outdataPtr) {
    var info = new Uint8Array(0x60)
    info[0x00] = 0x02 // Class: MS Pro.
    info[0x09] = 0x02 // Page size, big endian: 0x200.
    // Assembly date: time zone, then 2012-01-01 00:00:00 (year big endian).
    info.set([0x00, 0x07, 0xdc, 0x01, 0x01, 0x00, 0x00, 0x00], 0x0c)
    // Serial number, big endian.
    info.set([0x50, 0x50, 0x53, 0x50], 0x14)
    Memory_MemcpyFrom(outdataPtr, info)
  }

  // usec: an object whose value gets the delay added, or nothing.
  function __IoIoctl(id, cmd, indataPtr, inlen, outdataPtr, outlen, usec) {
    var f = __IoGetFd(id | 0)
    var size
    var result
    if (!f) {
      return SCE_KERNEL_ERROR_BADF
    }
    if (f.asyncBusy()) {
      return SCE_KERNEL_ERROR_ASYNC_BUSY
    }
    usec = usec || { value: 0 }
    usec.value += 100
    inlen = inlen >>> 0
    outlen = outlen >>> 0

    switch (cmd) {
      case 0x04100001:
        return io_ioctlOpenPGD(f, indataPtr, inlen)

      // Set PGD offset. Called from sceNpDrmEdataSetupKey
      case 0x04100002:
        // The POPS manager passes a pointer to the offset, with inlen 4. Our
        // sceNpDrmEdataSetupKey passes the offset itself.
        f.pgd_offset =
          inlen === 4 && Memory_IsValidRange(indataPtr, 4)
            ? io_read32(indataPtr) >>> 0
            : indataPtr >>> 0
        return 0

      // Get PGD data size. Called from sceNpDrmEdataGetDataSize
      case 0x04100010:
        return (f.pgdInfo ? f.pgdInfo.data_size : f.FileInfo().size) | 0

      // Get UMD sector size: ISOs always use 2048 sized sectors.
      case 0x01020003:
        return io_ioctlOut32(2048, outdataPtr, outlen)

      // Get UMD file offset
      case 0x01020004:
        return io_ioctlOut32(
          pspFileSystem_GetSeekPos(f.handle) | 0,
          outdataPtr,
          outlen
        )

      case 0x01010005:
        return io_ioctlSeek(f, indataPtr, inlen, SCE_KERNEL_ERROR_ERRNO_IO_ERROR)

      // Get UMD file start sector.
      case 0x01020006:
        return io_ioctlOut32(f.FileInfo().startSector | 0, outdataPtr, outlen)

      // Get UMD file size in bytes.
      case 0x01020007:
        if (
          !Memory_IsValid4AlignedAddress(outdataPtr) ||
          !Memory_IsValidRange(outdataPtr, 8)
        ) {
          return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
        }
        Memory_Write_U64(f.FileInfo().size, outdataPtr)
        return 0

      // Read from UMD file.
      case 0x01030008:
      // Read raw sectors from UMD device file: the size is in sectors.
      case 0x01f30003:
        if (!Memory_IsValidRange(indataPtr, 4) || inlen < 4) {
          return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
        }
        size = io_read32(indataPtr)
        if (
          (cmd === 0x01f30003 && size === 0) ||
          !Memory_IsValidRange(outdataPtr, size) ||
          size >>> 0 > outlen
        ) {
          return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
        }
        // sceIoRead does its own delaying (and deferring.)
        usec.value = 0
        return sceIoRead(id | 0, outdataPtr, size)

      // Get current sector seek pos from UMD device file.
      case 0x01d20001:
        return io_ioctlOut32(
          pspFileSystem_GetSeekPos(f.handle) | 0,
          outdataPtr,
          outlen
        )

      // Seek by sector in UMD device file.
      case 0x01f100a6:
        // Fantasy Golf Pangya Portable(KS) needs a delay over 15000us.
        usec.value += 15000
        return io_ioctlSeek(
          f,
          indataPtr,
          inlen,
          SCE_KERNEL_ERROR_ERRNO_INVALID_FILE_SIZE
        )

      // The memory stick's raw device, from msstor.prx's ioctl handler (6.61,
      // 08001620). 0x02125008 gives 1 when a medium is in, and 0x02125009 when it
      // is write protected. 0x02125803 is its system information.
      case 0x02125008:
      case 0x02125009:
      case 0x02125803:
        // It only reads the driver's state, without rescheduling (pspautotests
        // io/msstor/msstor).
        usec.value = 0
        size = cmd === 0x02125803 ? 0x60 : 4
        if (!startsWithNoCase(f.fullpath, "msstor")) {
          return SCE_KERNEL_ERROR_ERRNO_FUNCTION_NOT_SUPPORTED
        }
        if (!Memory_IsValidRange(outdataPtr, size) || outlen < size) {
          return SCE_ERROR_MSSTOR_BAD_PARAMS
        }
        if (cmd === 0x02125803) {
          io_msstorSystemInfo(outdataPtr)
        } else {
          io_write32(cmd === 0x02125008 ? 1 : 0, outdataPtr)
        }
        return 0
    }

    result = pspFileSystem_Ioctl(
      f.handle,
      cmd,
      indataPtr,
      inlen,
      outdataPtr,
      outlen
    )
    usec.value += pspFileSystem_usec
    if (result === SCE_KERNEL_ERROR_ERRNO_FUNCTION_NOT_SUPPORTED) {
      ERROR_LOG("sceIo", "UNIMPL sceIoIoctl(%s, %08x)", f.fullpath, cmd)
    }
    return result
  }

  function sceIoIoctl(id, cmd, indataPtr, inlen, outdataPtr, outlen) {
    var dir
    var usec
    var result
    if (cmd === 0x02425069 || cmd === 0x02425051) {
      // Reading a memory stick directory, so these work on a directory fd.
      dir = kernelObjects.Get(id, PPSSPP_KERNEL_TMID_DirList)
      if (dir) {
        return cmd === 0x02425069
          ? IoReadFatSearchEntry(dir, indataPtr, inlen)
          : IoReadFatDirentUTF16(dir, indataPtr, inlen)
      }
    }
    usec = { value: 0 }
    result = __IoIoctl(
      id,
      cmd,
      indataPtr,
      inlen,
      outdataPtr,
      outlen,
      usec
    )
    if (usec.value !== 0) {
      return hleDelayResult(result, "io ctrl command", usec.value)
    }
    return result
  }

  function sceIoIoctlAsync(id, cmd, indataPtr, inlen, outdataPtr, outlen) {
    var f = io_beginAsync(id)
    var params
    if (!f) {
      return io_result
    }
    params = io_asyncParams[id]
    params.op = IOASYNC_IOCTL
    params.cmd = cmd
    params.addr = indataPtr
    params.size = inlen
    params.outAddr = outdataPtr
    params.outSize = outlen
    IoStartAsyncThread(id, f)
    return 0
  }

  function sceIoGetFdList(outAddr, outSize, fdNumAddr) {
    var count = 0
    var i
    // Always have the first three.
    for (i = 0; i < PSP_COUNT_FDS; ++i) {
      if (i < PSP_MIN_FD || io_fds[i] !== 0) {
        if (count < outSize && Memory_IsValidRange(outAddr + count * 4, 4)) {
          io_write32(i, outAddr + count * 4)
        }
        ++count
      }
    }
    if (Memory_IsValidRange(fdNumAddr, 4)) {
      io_write32(count, fdNumAddr)
    }
    return Math.min(count, outSize)
  }

  // Presumably lets you hook up stderr to a MsgPipe.
  function sceKernelRegisterStderrPipe() {
    ERROR_LOG("sceIo", "UNIMPL sceKernelRegisterStderrPipe")
    return 0
  }

  function sceKernelRegisterStdoutPipe() {
    ERROR_LOG("sceIo", "UNIMPL sceKernelRegisterStdoutPipe")
    return 0
  }

  // What the thread of an async operation runs.
  function IoAsyncFinish(id) {
    var f = __IoGetFd(id)
    var params
    var usec
    var us = 0
    if (!f) {
      return SCE_KERNEL_ERROR_BADF
    }
    // Reset this so the Io funcs don't reject the request.
    f.pendingAsyncResult = false
    // Reset the PC back so we will run again on resume.
    R[REG_PC] = io_asyncThreads[id].Entry()

    params = io_asyncParams[id]
    switch (params.op) {
      case IOASYNC_READ:
        if (__IoRead(id, params.addr, params.size)) {
          f.asyncResult = io_result
        }
        us = io_us
        break
      case IOASYNC_WRITE:
        if (__IoWrite(id, params.addr, params.size)) {
          f.asyncResult = io_result
        }
        us = io_us
        break
      case IOASYNC_SEEK:
        f.asyncResult = __IoLseek(id, params.pos, params.whence)
        // Educated guess at timing.
        us = 100
        break
      case IOASYNC_OPEN:
        us = params.delayUs
        break
      case IOASYNC_CLOSE:
        // CLOSE shouldn't have a delay. See #12549.
        f.asyncResult = 0
        break
      case IOASYNC_IOCTL:
        usec = { value: 0 } // __IoIoctl will add 100.
        f.asyncResult = __IoIoctl(
          id,
          params.cmd,
          params.addr,
          params.size,
          params.outAddr,
          params.outSize,
          usec
        )
        us = usec.value
        break
      default:
        ERROR_LOG("sceIo", "Unknown async op %d", params.op)
        break
    }

    __IoSchedAsync(f, id, us)
    __KernelWaitCurThread(WAITTYPE_ASYNCIO, id, 0, 0, false, "async io")
    hleSkipDeadbeef()

    params.op = IOASYNC_NONE
    return 0
  }

  // --- Tables ---

  function Register_IoFileMgrForUser() {
    RegisterHLEModule("IoFileMgrForUser", [
      [0xb29ddf9c, sceIoDopen, "sceIoDopen", "i", "s"],
      [0xe3eb004c, sceIoDread, "sceIoDread", "i", "ix"],
      [0xeb092469, sceIoDclose, "sceIoDclose", "i", "i"],
      [0xe95a012b, sceIoIoctlAsync, "sceIoIoctlAsync", "i", "ixpipi"],
      [0x63632449, sceIoIoctl, "sceIoIoctl", "i", "ixpipi"],
      [0xace946e8, sceIoGetstat, "sceIoGetstat", "i", "sx"],
      [0xb8a740f4, sceIoChstat, "sceIoChstat", "i", "sxx"],
      [0x55f4717d, sceIoChdir, "sceIoChdir", "i", "s"],
      [0x08bd7374, sceIoGetDevType, "sceIoGetDevType", "x", "i"],
      [0xb2a628c1, sceIoAssign, "sceIoAssign", "i", "sssixi"],
      [0xe8bc6571, sceIoCancel, "sceIoCancel", "i", "i"],
      [0xb293727f, sceIoChangeAsyncPriority, "sceIoChangeAsyncPriority", "i", "ii"],
      [0x810c4bc3, sceIoClose, "sceIoClose", "i", "i"],
      [0xff5940b6, sceIoCloseAsync, "sceIoCloseAsync", "i", "i"],
      [0x54f5fb11, sceIoDevctl, "sceIoDevctl", "i", "sxpipi"],
      [0xcb05f8d6, sceIoGetAsyncStat, "sceIoGetAsyncStat", "i", "iip"],
      [0x27eb27b8, sceIoLseek, "sceIoLseek", "I", "iIi"],
      [0x68963324, sceIoLseek32, "sceIoLseek32", "i", "iii"],
      [0x1b385d8f, sceIoLseekAsync, "sceIoLseek32Async", "i", "iii"],
      [0x71b19e77, sceIoLseekAsync, "sceIoLseekAsync", "i", "iIi"],
      [0x109f50bc, sceIoOpen, "sceIoOpen", "i", "sii", HLE_NOT_IN_INTERRUPT],
      [0x89aa9906, sceIoOpenAsync, "sceIoOpenAsync", "i", "sii"],
      [0x06a70004, sceIoMkdir, "sceIoMkdir", "i", "si"],
      [0x3251ea56, sceIoPollAsync, "sceIoPollAsync", "i", "ip"],
      [0x6a638d83, sceIoRead, "sceIoRead", "i", "ixi"],
      [0xa0b5a7c2, sceIoReadAsync, "sceIoReadAsync", "i", "ixi"],
      [0xf27a9c51, sceIoRemove, "sceIoRemove", "i", "s"],
      [0x779103a0, sceIoRename, "sceIoRename", "i", "ss"],
      [0x1117c65f, sceIoRmdir, "sceIoRmdir", "i", "s"],
      [0xa12a0514, sceIoSetAsyncCallback, "sceIoSetAsyncCallback", "i", "ixx"],
      [0xab96437f, sceIoSync, "sceIoSync", "i", "si"],
      [0x6d08a871, sceIoUnassign, "sceIoUnassign", "i", "s"],
      [0x42ec03ac, sceIoWrite, "sceIoWrite", "i", "ixi"],
      [0x0facab19, sceIoWriteAsync, "sceIoWriteAsync", "i", "ixi"],
      [0x35dbd746, sceIoWaitAsyncCB, "sceIoWaitAsyncCB", "i", "ip"],
      [0xe23eec33, sceIoWaitAsync, "sceIoWaitAsync", "i", "ip"],
      [0x5c2be2cc, sceIoGetFdList, "sceIoGetFdList", "i", "xip"],
      [0x13370001, IoAsyncFinish, "__IoAsyncFinish", "i", "i"],
    ])
  }

  function Register_IoFileMgrForKernel() {
    var K = HLE_KERNEL_SYSCALL
    RegisterHLEModule("IoFileMgrForKernel", [
      [0xa905b705, null, "sceIoCloseAll", "i", ""],
      [0x411106ba, null, "sceIoGetThreadCwd", "i", ""],
      [0xcb0a151f, null, "sceIoChangeThreadCwd", "i", ""],
      [0x8e982a74, null, "sceIoAddDrv", "i", ""],
      [0xc7f35804, null, "sceIoDelDrv", "i", ""],
      [0x3c54e908, null, "sceIoReopen", "i", ""],
      [0xb29ddf9c, sceIoDopen, "sceIoDopen", "i", "s", K],
      [0xe3eb004c, sceIoDread, "sceIoDread", "i", "ix", K],
      [0xeb092469, sceIoDclose, "sceIoDclose", "i", "i", K],
      [0x109f50bc, sceIoOpen, "sceIoOpen", "i", "sii", K],
      [0x6a638d83, sceIoRead, "sceIoRead", "i", "ixi", K],
      [0x42ec03ac, sceIoWrite, "sceIoWrite", "i", "ixi", K],
      [0x68963324, sceIoLseek32, "sceIoLseek32", "i", "iii", K],
      [0x27eb27b8, sceIoLseek, "sceIoLseek", "I", "iIi", K],
      [0x810c4bc3, sceIoClose, "sceIoClose", "i", "i", K],
      [0x779103a0, sceIoRename, "sceIoRename", "i", "ss", K],
      [0xf27a9c51, sceIoRemove, "sceIoRemove", "i", "s", K],
      [0x55f4717d, sceIoChdir, "sceIoChdir", "i", "s", K],
      [0x06a70004, sceIoMkdir, "sceIoMkdir", "i", "si", K],
      [0x1117c65f, sceIoRmdir, "sceIoRmdir", "i", "s", K],
      [0x54f5fb11, sceIoDevctl, "sceIoDevctl", "i", "sxpipi", K],
      [0x63632449, sceIoIoctl, "sceIoIoctl", "i", "ixpipi", K],
      [0xab96437f, sceIoSync, "sceIoSync", "i", "si", K],
      [0xb2a628c1, sceIoAssign, "sceIoAssign", "i", "sssixi", K],
      [0x6d08a871, sceIoUnassign, "sceIoUnassign", "i", "s", K],
      [0xace946e8, sceIoGetstat, "sceIoGetstat", "i", "sx", K],
      [0xb8a740f4, sceIoChstat, "sceIoChstat", "i", "sxx", K],
      [0xa0b5a7c2, sceIoReadAsync, "sceIoReadAsync", "i", "ixi", K],
      [0x3251ea56, sceIoPollAsync, "sceIoPollAsync", "i", "ip", K],
      [0xe23eec33, sceIoWaitAsync, "sceIoWaitAsync", "i", "ip", K],
      [0x35dbd746, sceIoWaitAsyncCB, "sceIoWaitAsyncCB", "i", "ip", K],
      [0xbd17474f, null, "sceIoGetIobUserLevel", "i", ""],
      [0x76da16e3, null, "sceIoTerminateFd", "i", ""],
    ])
  }

  function Register_StdioForUser() {
    RegisterHLEModule("StdioForUser", [
      [0x172d316e, sceKernelStdin, "sceKernelStdin", "i", ""],
      [0xa6bab2e9, sceKernelStdout, "sceKernelStdout", "i", ""],
      [0xf78ba90a, sceKernelStderr, "sceKernelStderr", "i", ""],
      [0x432d8f5c, sceKernelRegisterStdoutPipe, "sceKernelRegisterStdoutPipe", "i", "x"],
      [0x6f797e03, sceKernelRegisterStderrPipe, "sceKernelRegisterStderrPipe", "i", "x"],
      [0xa46785c9, null, "sceKernelStdioSendChar", "i", ""],
      [0x0cbb0571, null, "sceKernelStdioLseek", "i", ""],
      [0x3054d478, null, "sceKernelStdioRead", "i", ""],
      [0xa3b931db, null, "sceKernelStdioWrite", "i", ""],
      [0x924aba61, null, "sceKernelStdioOpen", "i", ""],
      [0x9d061c19, null, "sceKernelStdioClose", "i", ""],
    ])
  }

  function Register_StdioForKernel() {
    RegisterHLEModule("StdioForKernel", [
      [0x98220f3e, null, "sceKernelStdoutReopen", "i", ""],
      [0xfb5380c5, null, "sceKernelStderrReopen", "i", ""],
      [0xcab439df, null, "printf", "i", ""],
      [0x2ccf071a, null, "fdprintf", "i", ""],
      [0xd97c8cb9, null, "puts", "i", ""],
      [0x172d316e, null, "sceKernelStdin", "i", ""],
      [0xa6bab2e9, sceKernelStdout, "sceKernelStdout", "i", "", HLE_KERNEL_SYSCALL],
      [0xf78ba90a, null, "sceKernelStderr", "i", ""],
    ])
  }
