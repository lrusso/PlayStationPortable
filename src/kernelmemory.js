  // Core/Util/BlockAllocator.cpp, Core/HLE/sceKernelMemory.cpp,
  // Core/HLE/sceKernelHeap.cpp, Core/HLE/sceHeap.cpp: the memory of the kernel
  // and of the game, by partitions, pools and heaps.

  // --- Core/Util/BlockAllocator.cpp ---

  // Alloc and AllocAligned return the address, or -1. The C++ ones also round
  // up the size of the caller: here it is left in allocSize.
  function BlockAllocator(grain) {
    this.grain_ = grain || 16
    this.bottom_ = null
    this.top_ = null
    this.rangeStart_ = 0
    this.rangeSize_ = 0
    this.suballoc_ = false
    this.allocSize = 0
  }

  function BlockAllocator_Block(start, size, taken, prev, next) {
    this.start = start
    this.size = size
    this.taken = taken
    this.tag = "(untitled)"
    this.prev = prev
    this.next = next
  }

  BlockAllocator_Block.prototype.SetAllocated = function (tag) {
    this.tag = tag ? tag.slice(0, 31) : "---"
  }

  BlockAllocator.prototype.Init = function (rangeStart, rangeSize, suballoc) {
    this.Shutdown()
    this.rangeStart_ = rangeStart >>> 0
    this.rangeSize_ = rangeSize >>> 0
    // Initial block, covering everything
    this.top_ = new BlockAllocator_Block(
      this.rangeStart_,
      this.rangeSize_,
      false,
      null,
      null
    )
    this.bottom_ = this.top_
    this.suballoc_ = !!suballoc
  }

  BlockAllocator.prototype.Shutdown = function () {
    this.bottom_ = null
    this.top_ = null
  }

  // The first multiple of the grain (a power of two, or not) from size on, as
  // 32 bits do it.
  function BlockAllocator_alignSize(size, grain) {
    return ((size + grain - 1) & ~(grain - 1)) >>> 0
  }

  BlockAllocator.prototype.AllocAligned = function (
    size,
    sizeGrain,
    grain,
    fromTop,
    tag
  ) {
    var b
    var offset
    var needed
    size = size >>> 0
    sizeGrain = sizeGrain >>> 0
    grain = grain >>> 0
    this.allocSize = size

    // Sanity check
    if (size === 0 || size > this.rangeSize_) {
      ERROR_LOG(
        "sceKernel",
        "Clearly bogus size: %08x - failing allocation",
        size
      )
      return -1
    }

    // It could be off step, but the grain should generally be a power of 2.
    if (grain < this.grain_) {
      grain = this.grain_
    }
    if (sizeGrain < this.grain_) {
      sizeGrain = this.grain_
    }

    // upalign size to grain
    size = BlockAllocator_alignSize(size, sizeGrain)
    this.allocSize = size

    if (!fromTop) {
      // Allocate from bottom of mem
      for (b = this.bottom_; b !== null; b = b.next) {
        if (b.taken || b.size < size) {
          continue
        }
        offset = b.start % grain
        if (offset !== 0) {
          offset = grain - offset
        }
        needed = offset + size
        if (b.size >= needed) {
          if (b.size !== needed) {
            this.InsertFreeAfter(b, b.size - needed)
          }
          if (offset >= this.grain_) {
            this.InsertFreeBefore(b, offset)
          }
          b.taken = true
          b.SetAllocated(tag)
          return b.start
        }
      }
    } else {
      // Allocate from top of mem.
      for (b = this.top_; b !== null; b = b.prev) {
        if (b.taken || b.size < size) {
          continue
        }
        offset = (b.start + b.size - size) % grain
        needed = offset + size
        if (b.size >= needed) {
          if (b.size !== needed) {
            this.InsertFreeBefore(b, b.size - needed)
          }
          if (offset >= this.grain_) {
            this.InsertFreeAfter(b, offset)
          }
          b.taken = true
          b.SetAllocated(tag)
          return b.start
        }
      }
    }

    // Out of memory :(
    this.ListBlocks()
    ERROR_LOG(
      "sceKernel",
      "Block Allocator (%08x-%08x) failed to allocate %i (%08x) bytes of contiguous memory",
      this.rangeStart_,
      this.rangeStart_ + this.rangeSize_,
      size,
      size
    )
    return -1
  }

  BlockAllocator.prototype.Alloc = function (size, fromTop, tag) {
    // We want to make sure it's aligned in case AllocAt() was used.
    return this.AllocAligned(size, this.grain_, this.grain_, fromTop, tag)
  }

  BlockAllocator.prototype.AllocAt = function (position, size, tag) {
    var alignedPosition
    var alignedSize
    var b
    position = position >>> 0
    size = size >>> 0
    if (size > this.rangeSize_) {
      ERROR_LOG(
        "sceKernel",
        "Clearly bogus size: %08x - failing allocation",
        size
      )
      return -1
    }

    // Downalign the position so we're allocating full blocks.
    alignedPosition = position
    alignedSize = size
    if (position & (this.grain_ - 1)) {
      alignedPosition = (position & ~(this.grain_ - 1)) >>> 0
      // Since the position was decreased, size must increase.
      alignedSize += position - alignedPosition
    }

    // Upalign size to grain.
    alignedSize = BlockAllocator_alignSize(alignedSize, this.grain_)
    // Tell the caller the allocated size from their requested starting position.
    this.allocSize = alignedSize - (position - alignedPosition)

    b = this.GetBlockFromAddress(alignedPosition)
    if (b === null) {
      ERROR_LOG(
        "sceKernel",
        "Block allocator AllocAt failed :( %08x, %i",
        position,
        size
      )
      this.ListBlocks()
      return -1
    }
    if (b.taken) {
      ERROR_LOG(
        "sceKernel",
        "Block allocator AllocAt failed, block taken! %08x, %i",
        position,
        size
      )
      return -1
    }
    // Make sure the block is big enough to split.
    if (b.start + b.size < alignedPosition + alignedSize) {
      ERROR_LOG(
        "sceKernel",
        "Block allocator AllocAt failed, not enough contiguous space %08x, %i",
        position,
        size
      )
      return -1
    }
    // good to go
    if (b.start !== alignedPosition) {
      this.InsertFreeBefore(b, alignedPosition - b.start)
    }
    if (b.size > alignedSize) {
      this.InsertFreeAfter(b, b.size - alignedSize)
    }
    b.taken = true
    b.SetAllocated(tag)
    return position
  }

  BlockAllocator.prototype.MergeFreeBlocks = function (fromBlock) {
    var prev = fromBlock.prev
    var next
    while (prev !== null && !prev.taken) {
      prev.size += fromBlock.size
      if (fromBlock.next === null) {
        this.top_ = prev
      } else {
        fromBlock.next.prev = prev
      }
      prev.next = fromBlock.next
      fromBlock = prev
      prev = fromBlock.prev
    }

    if (prev === null) {
      this.bottom_ = fromBlock
    } else {
      prev.next = fromBlock
    }

    next = fromBlock.next
    while (next !== null && !next.taken) {
      fromBlock.size += next.size
      fromBlock.next = next.next
      next = fromBlock.next
    }

    if (next === null) {
      this.top_ = fromBlock
    } else {
      next.prev = fromBlock
    }
  }

  BlockAllocator.prototype.Free = function (position) {
    var b = this.GetBlockFromAddress(position)
    if (b && b.taken) {
      b.taken = false
      this.MergeFreeBlocks(b)
      return true
    }
    ERROR_LOG("sceKernel", "BlockAllocator : invalid free %08x", position)
    return false
  }

  BlockAllocator.prototype.FreeExact = function (position) {
    var b = this.GetBlockFromAddress(position)
    if (b && b.taken && b.start === position >>> 0) {
      b.taken = false
      this.MergeFreeBlocks(b)
      return true
    }
    ERROR_LOG("sceKernel", "BlockAllocator : invalid free %08x", position)
    return false
  }

  BlockAllocator.prototype.IsBlockFree = function (position) {
    var b = this.GetBlockFromAddress(position)
    return b !== null && !b.taken
  }

  BlockAllocator.prototype.InsertFreeBefore = function (b, size) {
    var inserted = new BlockAllocator_Block(b.start, size, false, b.prev, b)
    b.prev = inserted
    if (inserted.prev === null) {
      this.bottom_ = inserted
    } else {
      inserted.prev.next = inserted
    }
    b.start += size
    b.size -= size
    return inserted
  }

  BlockAllocator.prototype.InsertFreeAfter = function (b, size) {
    var inserted = new BlockAllocator_Block(
      b.start + b.size - size,
      size,
      false,
      b,
      b.next
    )
    b.next = inserted
    if (inserted.next === null) {
      this.top_ = inserted
    } else {
      inserted.next.prev = inserted
    }
    b.size -= size
    return inserted
  }

  BlockAllocator.prototype.GetBlockTag = function (addr) {
    var b = this.GetBlockFromAddress(addr)
    return b ? b.tag : ""
  }

  BlockAllocator.prototype.GetBlockFromAddress = function (addr) {
    var b
    addr = addr >>> 0
    for (b = this.bottom_; b !== null; b = b.next) {
      if (b.start <= addr && b.start + b.size > addr) {
        return b
      }
    }
    return null
  }

  BlockAllocator.prototype.GetBlockStartFromAddress = function (addr) {
    var b = this.GetBlockFromAddress(addr)
    return b ? b.start : -1
  }

  BlockAllocator.prototype.GetBlockSizeFromAddress = function (addr) {
    var b = this.GetBlockFromAddress(addr)
    return b ? b.size : -1
  }

  BlockAllocator.prototype.ListBlocks = function () {
    var b
    if (g_logLevel < LOG_INFO) {
      return
    }
    for (b = this.bottom_; b !== null; b = b.next) {
      INFO_LOG(
        "sceKernel",
        "Block: %08x - %08x size %08x taken=%i tag=%s",
        b.start,
        b.start + b.size,
        b.size,
        b.taken ? 1 : 0,
        b.tag
      )
    }
  }

  BlockAllocator.prototype.GetLargestFreeBlockSize = function () {
    var maxFreeBlock = 0
    var b
    for (b = this.bottom_; b !== null; b = b.next) {
      if (!b.taken && b.size > maxFreeBlock) {
        maxFreeBlock = b.size
      }
    }
    return maxFreeBlock
  }

  BlockAllocator.prototype.GetTotalFreeBytes = function () {
    var sum = 0
    var b
    for (b = this.bottom_; b !== null; b = b.next) {
      if (!b.taken) {
        sum += b.size
      }
    }
    return sum
  }

  BlockAllocator.prototype.GetRangeSize = function () {
    return this.rangeSize_
  }

  var userMemory = new BlockAllocator(256)
  var kernelMemory = new BlockAllocator(256)
  var volatileMemory = new BlockAllocator(256)

  // --- Core/HLE/sceKernelMemory.cpp ---

  var PSP_SMEM_Low = 0
  var PSP_SMEM_High = 1
  var PSP_SMEM_Addr = 2
  var PSP_SMEM_LowAligned = 3
  var PSP_SMEM_HighAligned = 4

  // Memory partition IDs. Per TyRaNiD: 1 = kernel, 2 = user, 3 = me, 4 = kernel
  // mirror. 5 is the "volatile" partition of sceKernelVolatileMemLock().
  var KERNEL_PARTITION_ID = 1
  var USER_PARTITION_ID = 2
  var VSHELL_PARTITION_ID = 5

  var TLSPL_NUM_INDEXES = 16
  // Wait value of a thread waiting in sceKernelGetTlsAddr. In
  // _sceKernelAllocateTlspl it's the address pointer instead.
  var TLSPL_WAITVALUE_RETURN_ADDR = 1

  var tlsplUsedIndexes = new Uint8Array(TLSPL_NUM_INDEXES)
  // Thread -> TLSPL uids (an array) for thread end.
  var tlsplThreadEndChecks = {}

  var SCE_KERNEL_HASCOMPILEDSDKVERSION = 0x1000
  var SCE_KERNEL_HASCOMPILERVERSION = 0x2000

  var kernelmemory_flags = 0
  var kernelmemory_sdkVersion = 0
  var kernelmemory_compilerVersion = 0
  // The error output of __KernelAllocateVpl.
  var kernelmemory_error = 0

  // FPL - Fixed Length Dynamic Memory Pool - every item has the same length
  function FPL(name, attr, blocksize, numBlocks) {
    this.type = SCE_KERNEL_TMID_Fpl
    this.name = name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
    this.attr = attr
    this.blocksize = blocksize
    this.numBlocks = numBlocks
    this.numFreeBlocks = numBlocks
    this.numWaitThreads = 0
    this.blocks = new Uint8Array(numBlocks)
    this.address = 0
    this.alignedSize = 0
    this.nextBlock = 0
    this.waitingThreads = [] // { threadID, addrPtr, pausedTimeout }
    // Key is the callback id it was for, or if no callback, the thread id.
    this.pausedWaits = {}
  }

  FPL.prototype.FindFreeBlock = function () {
    var i
    var b
    for (i = 0; i < this.numBlocks; i++) {
      b = this.nextBlock % this.numBlocks
      this.nextBlock = b + 1
      if (!this.blocks[b]) {
        return b
      }
    }
    return -1
  }

  FPL.prototype.AllocateBlock = function () {
    var block = this.FindFreeBlock()
    if (block >= 0) {
      this.blocks[block] = 1
    }
    return block
  }

  FPL.prototype.FreeBlock = function (b) {
    if (this.blocks[b]) {
      this.blocks[b] = 0
      return true
    }
    return false
  }

  // SceKernelVplHeader, at the start of the pool in the memory of the PSP:
  //   0x00 startPtr           0x04 startPtr2      0x08 sentinel
  //   0x0c sizeMinus8         0x10 allocatedInBlocks
  //   0x14 nextFreeBlock      0x18 the first block
  // and SceKernelVplBlock: 0 next, 4 sizeInBlocks (of 8 bytes, with the header).
  // h is the address of the header; b, prev and next, those of the blocks.
  var VPL_SIZE_MINUS_8 = 0x0c
  var VPL_ALLOCATED_IN_BLOCKS = 0x10
  var VPL_NEXT_FREE_BLOCK = 0x14

  function SceKernelVplHeader_FirstBlockPtr(h) {
    return (Memory_Read_U32(h) + 0x18) >>> 0
  }

  function SceKernelVplHeader_LastBlockPtr(h) {
    return (Memory_Read_U32(h) + Memory_Read_U32(h + VPL_SIZE_MINUS_8)) >>> 0
  }

  function SceKernelVplHeader_SentinelPtr(h) {
    return (Memory_Read_U32(h) + 8) >>> 0
  }

  function SceKernelVplBlock_next(b) {
    return Memory_Read_U32(b) >>> 0
  }

  function SceKernelVplBlock_size(b) {
    return Memory_Read_U32(b + 4) >>> 0
  }

  // b + b->sizeInBlocks
  function SceKernelVplBlock_after(b) {
    return (b + Memory_Read_U32(b + 4) * 8) >>> 0
  }

  function SceKernelVplHeader_Init(h, size) {
    var first = h + 0x18
    var last = h + size - 8
    Memory_Write_U32(h, h)
    Memory_Write_U32(h, h + 4)
    Memory_Write_U32(h + 7, h + 8)
    Memory_Write_U32(size - 8, h + VPL_SIZE_MINUS_8)
    Memory_Write_U32(0, h + VPL_ALLOCATED_IN_BLOCKS)
    Memory_Write_U32(first, h + VPL_NEXT_FREE_BLOCK)

    Memory_Write_U32(last, first)
    // Includes its own header, which is one block.
    Memory_Write_U32(Math.floor((size - 0x28) / 8) + 1, first + 4)

    Memory_Write_U32(first, last)
    Memory_Write_U32(0, last + 4)
  }

  // Returns the address, or -1.
  function SceKernelVplHeader_Allocate(h, size) {
    var allocBlocks = Math.floor((size + 7) / 8) + 1
    var start = Memory_Read_U32(h + VPL_NEXT_FREE_BLOCK) >>> 0
    var prev = start
    var b
    var blockSize
    if (!Memory_IsValidAddress(start)) {
      ERROR_LOG("sceKernel", "VPL: nextFreeBlock invalid.")
      return -1
    }
    do {
      b = SceKernelVplBlock_next(prev)
      blockSize = SceKernelVplBlock_size(b)
      if (blockSize > allocBlocks) {
        b = SceKernelVplHeader_SplitBlock(b, allocBlocks)
        blockSize = allocBlocks
      }
      if (blockSize === allocBlocks) {
        SceKernelVplHeader_UnlinkFreeBlock(h, b, prev)
        return b + 8
      }
      prev = b
    } while (Memory_IsValidAddress(prev) && prev !== start)
    return -1
  }

  function SceKernelVplHeader_Free(h, ptr) {
    var b = (ptr - 8) >>> 0
    var last = SceKernelVplHeader_LastBlockPtr(h)
    var prev
    var next
    // Is it even in the right range?  Can't be the last block, which is always 0.
    if (
      !Memory_IsValidAddress(b) ||
      ptr < SceKernelVplHeader_FirstBlockPtr(h) ||
      ptr >= last
    ) {
      return false
    }
    // Great, let's check if it matches our magic.
    if (
      SceKernelVplBlock_next(b) !== SceKernelVplHeader_SentinelPtr(h) ||
      SceKernelVplBlock_size(b) >
        Memory_Read_U32(h + VPL_ALLOCATED_IN_BLOCKS) >>> 0
    ) {
      return false
    }

    prev = last
    do {
      next = SceKernelVplBlock_next(prev)
      // Already free.
      if (next === b) {
        return false
      } else if (next > b) {
        SceKernelVplHeader_LinkFreeBlock(h, b, prev, next)
        return true
      }
      prev = next
    } while (Memory_IsValidAddress(prev) && prev !== last)
    return false
  }

  function SceKernelVplHeader_LinkFreeBlock(h, b, prev, next) {
    Memory_Write_U32(
      Memory_Read_U32(h + VPL_ALLOCATED_IN_BLOCKS) - Memory_Read_U32(b + 4),
      h + VPL_ALLOCATED_IN_BLOCKS
    )
    Memory_Write_U32(prev, h + VPL_NEXT_FREE_BLOCK)

    // Make sure we don't consider it free later by erasing the magic.
    Memory_Write_U32(next, b)
    if (
      SceKernelVplBlock_after(b) === next &&
      SceKernelVplBlock_size(next) !== 0
    ) {
      SceKernelVplHeader_MergeBlocks(b, next)
    }

    if (SceKernelVplBlock_after(prev) === b) {
      SceKernelVplHeader_MergeBlocks(prev, b)
    } else {
      Memory_Write_U32(b, prev)
    }
  }

  function SceKernelVplHeader_UnlinkFreeBlock(h, b, prev) {
    Memory_Write_U32(
      Memory_Read_U32(h + VPL_ALLOCATED_IN_BLOCKS) + Memory_Read_U32(b + 4),
      h + VPL_ALLOCATED_IN_BLOCKS
    )
    Memory_Write_U32(Memory_Read_U32(b), prev)
    Memory_Write_U32(prev, h + VPL_NEXT_FREE_BLOCK)
    Memory_Write_U32(SceKernelVplHeader_SentinelPtr(h), b)
  }

  function SceKernelVplHeader_SplitBlock(b, allocBlocks) {
    var prev = b
    Memory_Write_U32(Memory_Read_U32(b + 4) - allocBlocks, b + 4)
    b = SceKernelVplBlock_after(b)
    Memory_Write_U32(allocBlocks, b + 4)
    Memory_Write_U32(prev, b)
    return b
  }

  function SceKernelVplHeader_MergeBlocks(first, second) {
    Memory_Write_U32(
      Memory_Read_U32(first + 4) + Memory_Read_U32(second + 4),
      first + 4
    )
    Memory_Write_U32(Memory_Read_U32(second), first)
  }

  // Size less the header and number of allocated bytes.
  function SceKernelVplHeader_FreeSize(h) {
    return (
      (Memory_Read_U32(h + VPL_SIZE_MINUS_8) +
        8 -
        0x20 -
        Memory_Read_U32(h + VPL_ALLOCATED_IN_BLOCKS) * 8) |
      0
    )
  }

  // JS: the C++ one also has a BlockAllocator, for old savestates only.
  function VPL(name, attr, poolSize) {
    this.type = SCE_KERNEL_TMID_Vpl
    this.name = name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
    this.attr = attr
    this.poolSize = poolSize
    this.freeSize = poolSize
    this.numWaitThreads = 0
    this.address = 0
    this.header = 0
    this.waitingThreads = [] // { threadID, addrPtr, pausedTimeout }
    // Key is the callback id it was for, or if no callback, the thread id.
    this.pausedWaits = {}
  }

  function kernelmemory_zero(start, end) {
    var i
    end = end >>> 2
    for (i = start >>> 2; i < end; i++) {
      HEAP32[i] = 0
    }
  }

  function __KernelMemoryInit() {
    kernelMemory.Init(
      PSP_GetKernelMemoryBase(),
      PSP_GetKernelMemoryEnd() - PSP_GetKernelMemoryBase(),
      false
    )
    userMemory.Init(
      PSP_GetUserMemoryBase(),
      PSP_GetUserPartitionEnd() - PSP_GetUserMemoryBase(),
      false
    )
    volatileMemory.Init(
      PSP_GetVolatileMemoryStart(),
      PSP_GetVolatileMemoryEnd() - PSP_GetVolatileMemoryStart(),
      false
    )

    kernelmemory_zero(PSP_GetKernelMemoryBase(), PSP_GetKernelMemoryEnd())
    kernelmemory_zero(PSP_GetUserMemoryBase(), PSP_GetUserMemoryEnd())
    INFO_LOG("sceKernel", "Kernel and user memory pools initialized")

    kernelmemory_flags = 0
    kernelmemory_sdkVersion = 0
    kernelmemory_compilerVersion = 0
    kernelmemory_gameInfoAddr = 0
    fillArray(tlsplUsedIndexes, 0)
    tlsplThreadEndChecks = {}

    __KernelListenThreadEnd(__KernelTlsplThreadEnd)

    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_VPL,
      __KernelVplBeginCallback,
      __KernelVplEndCallback,
      __KernelVplTimeout
    )
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_FPL,
      __KernelFplBeginCallback,
      __KernelFplEndCallback,
      __KernelFplTimeout
    )
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_TLSPL,
      null,
      null,
      __KernelTlsplTimeout
    )

    // The kernel statically allocates this memory, which has some code in it.
    // It appears this is used for some common funcs in Kernel_Library (memcpy,
    // lwmutex, suspend intr, etc.) Allocating this block is necessary to have
    // the same memory semantics as real firmware.
    userMemory.AllocAt(PSP_GetUserMemoryBase(), 0x4000, "usersystemlib")
  }

  function __KernelMemoryShutdown() {
    volatileMemory.Shutdown()
    userMemory.Shutdown()
    kernelMemory.Shutdown()
    tlsplThreadEndChecks = {}
  }

  // The allocator of a partition, or null.
  function BlockAllocatorFromID(id) {
    // A kernel module gets the privileged partitions whichever entry point it
    // came in through. hleIsKernelMode() alone only catches the case where the
    // export itself is kernel-only.
    var kernelMode = hleIsKernelMode() || __KernelCurThreadIsKernelMode()
    switch (id) {
      case KERNEL_PARTITION_ID:
      case 3:
      case 4:
        return kernelMode ? kernelMemory : null
      case USER_PARTITION_ID:
      case 6:
        return userMemory
      case 8:
      case 10:
        return kernelMode ? userMemory : null
      case VSHELL_PARTITION_ID:
        return volatileMemory
      default:
        return null
    }
  }

  function BlockAllocatorToID(alloc) {
    if (alloc === kernelMemory) {
      return KERNEL_PARTITION_ID
    }
    if (alloc === userMemory) {
      return USER_PARTITION_ID
    }
    if (alloc === volatileMemory) {
      return VSHELL_PARTITION_ID
    }
    return 0
  }

  function BlockAllocatorFromAddr(addr) {
    addr &= 0x3fffffff
    if (Memory_IsKernelAndNotVolatileAddress(addr)) {
      return kernelMemory
    }
    if (Memory_IsKernelAddress(addr)) {
      return volatileMemory
    }
    if (Memory_IsRAMAddress(addr)) {
      return userMemory
    }
    return null
  }

  // Whether blocks of that size and count are refused, for FPL and TLSPL.
  // There's probably a simpler way to get this same basic formula...
  // This is based on results from a PSP.
  function kernelmemory_illegalMemSize(blockSize, count) {
    return (
      blockSize === 0 ||
      count === 0 ||
      blockSize > Math.floor(4294967296 / count) - 4 ||
      count >= Math.floor(4294967296 / (Math.floor((blockSize + 3) / 4) * 4))
    )
  }

  // Takes a wait (by threadID) off the list and puts it again at the end.
  function kernelmemory_addWaiting(ko, threadID, addrPtr) {
    HLEKernel_RemoveWaitingThread(ko.waitingThreads, threadID)
    ko.waitingThreads.push({
      threadID: threadID,
      addrPtr: addrPtr,
      pausedTimeout: 0,
    })
  }

  var PSP_FPL_ATTR_FIFO = 0x0000
  var PSP_FPL_ATTR_PRIORITY = 0x0100
  var PSP_FPL_ATTR_HIGHMEM = 0x4000
  var PSP_FPL_ATTR_KNOWN = 0x4100

  // Allocates a block and writes its address. Returns whether there was one.
  function __KernelAllocateFplBlock(fpl, blockPtrAddr) {
    var blockNum = fpl.AllocateBlock()
    if (blockNum < 0) {
      return false
    }
    Memory_Write_U32(fpl.address + fpl.alignedSize * blockNum, blockPtrAddr)
    return true
  }

  // Returns whether the wait is over, and sets woke.value if it woke the thread.
  function __KernelUnlockFplForThread(fpl, threadInfo, result, woke) {
    var threadID = threadInfo.threadID
    if (!HLEKernel_VerifyWait(threadID, WAITTYPE_FPL, fpl.uid)) {
      return true
    }

    // If result is an error code, we're just letting it go.
    if (result === 0 && !__KernelAllocateFplBlock(fpl, threadInfo.addrPtr)) {
      return false
    }

    HLEKernel_WriteRemainingTimeout(
      threadID,
      __KernelGetWaitTimeoutPtr(threadID)
    )
    __KernelResumeThreadFromWait(threadID, result)
    woke.value = true
    return true
  }

  function __KernelFplBeginCallback(threadID, prevCallbackId) {
    HLEKernel_WaitBeginCallback(
      SCE_KERNEL_TMID_Fpl,
      WAITTYPE_FPL,
      threadID,
      prevCallbackId
    )
  }

  function __KernelFplEndCallback(threadID, prevCallbackId) {
    HLEKernel_WaitEndCallback(
      SCE_KERNEL_TMID_Fpl,
      WAITTYPE_FPL,
      threadID,
      prevCallbackId,
      __KernelUnlockFplForThread
    )
  }

  function __KernelSortFplThreads(fpl) {
    // Remove any that are no longer waiting.
    HLEKernel_CleanupWaitingThreads(WAITTYPE_FPL, fpl.uid, fpl.waitingThreads)

    if ((fpl.attr & PSP_FPL_ATTR_PRIORITY) !== 0) {
      HLEKernel_SortWaitingThreadsByPriority(fpl.waitingThreads)
    }
  }

  function sceKernelCreateFpl(name, mpid, attr, blockSize, numBlocks, optPtr) {
    var allocator
    var alignment = 4
    var alignedSize
    var address
    var fpl
    if (name === null) {
      return SCE_KERNEL_ERROR_NO_MEMORY
    }
    // Only partitions 1-6 exist, for both privilege levels.
    if (mpid < 1 || mpid > 6) {
      return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }
    allocator = BlockAllocatorFromID(mpid)
    if (allocator === null) {
      return SCE_KERNEL_ERROR_ILLEGAL_PERM
    }
    if ((attr & ~PSP_FPL_ATTR_KNOWN & ~0xff) !== 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }
    if (kernelmemory_illegalMemSize(blockSize, numBlocks)) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMSIZE
    }

    if (Memory_IsValidRange(optPtr, 8)) {
      if (Memory_Read_U32(optPtr) >>> 0 >= 4) {
        alignment = Memory_Read_U32(optPtr + 4)
      }
      // Must be a power of 2 to be valid.
      if ((alignment & (alignment - 1)) !== 0) {
        return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
      }
    }
    if (alignment < 4) {
      alignment = 4
    }

    alignedSize = ((blockSize + alignment - 1) & ~(alignment - 1)) >>> 0
    // The size check above uses 4 byte alignment, but the caller can ask for
    // much more than that, so the aligned total can still overflow.
    if (alignedSize * numBlocks > 0xffffffff) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMSIZE
    }

    address = allocator.Alloc(
      alignedSize * numBlocks,
      (attr & PSP_FPL_ATTR_HIGHMEM) !== 0,
      "FPL/" + name
    )
    if (address === -1) {
      DEBUG_LOG("sceKernel", "sceKernelCreateFpl(%s): out of ram", name)
      return SCE_KERNEL_ERROR_NO_MEMORY
    }

    fpl = new FPL(name, attr, blockSize, numBlocks)
    fpl.address = address
    fpl.alignedSize = alignedSize
    return kernelObjects.Create(fpl)
  }

  function sceKernelDeleteFpl(uid) {
    var fpl
    var alloc
    hleEatCycles(600)
    fpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Fpl)
    if (!fpl) {
      return SCE_KERNEL_ERROR_UNKNOWN_FPLID
    }

    if (
      HLEKernel_ClearWaitingThreads(
        fpl,
        SCE_KERNEL_ERROR_WAIT_DELETE,
        __KernelUnlockFplForThread
      )
    ) {
      hleReSchedule("fpl deleted")
    }

    alloc = BlockAllocatorFromAddr(fpl.address)
    if (alloc) {
      alloc.Free(fpl.address)
    }
    kernelObjects.Destroy(uid, SCE_KERNEL_TMID_Fpl)
    return 0
  }

  function __KernelFplTimeout(threadID) {
    HLEKernel_WaitExecTimeout(SCE_KERNEL_TMID_Fpl, WAITTYPE_FPL, threadID)
  }

  function kernelmemory_allocateFpl(uid, blockPtrAddr, timeoutPtr, callbacks) {
    var fpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Fpl)
    var threadID
    if (!fpl) {
      return SCE_KERNEL_ERROR_UNKNOWN_FPLID
    }

    if (!__KernelAllocateFplBlock(fpl, blockPtrAddr)) {
      threadID = __KernelGetCurThread()
      HLEKernel_RemoveWaitingThread(fpl.waitingThreads, threadID)
      if (__KernelWaitTimesOutAtOnce(timeoutPtr)) {
        return SCE_KERNEL_ERROR_WAIT_TIMEOUT
      }
      kernelmemory_addWaiting(fpl, threadID, blockPtrAddr)
      __KernelWaitCurThreadWithTimeout(
        WAITTYPE_FPL,
        uid,
        0,
        timeoutPtr,
        callbacks,
        "fpl waited"
      )
    }
    return 0
  }

  function sceKernelAllocateFpl(uid, blockPtrAddr, timeoutPtr) {
    return kernelmemory_allocateFpl(uid, blockPtrAddr, timeoutPtr, false)
  }

  function sceKernelAllocateFplCB(uid, blockPtrAddr, timeoutPtr) {
    return kernelmemory_allocateFpl(uid, blockPtrAddr, timeoutPtr, true)
  }

  function sceKernelTryAllocateFpl(uid, blockPtrAddr) {
    var fpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Fpl)
    if (!fpl) {
      return SCE_KERNEL_ERROR_UNKNOWN_FPLID
    }
    return __KernelAllocateFplBlock(fpl, blockPtrAddr)
      ? 0
      : SCE_KERNEL_ERROR_NO_MEMORY
  }

  function sceKernelFreeFpl(uid, blockPtr) {
    var fpl
    var blockNum
    var woke = { value: false }
    var i
    if (blockPtr > PSP_GetUserMemoryEnd()) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    fpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Fpl)
    if (!fpl) {
      return SCE_KERNEL_ERROR_UNKNOWN_FPLID
    }
    blockNum = Math.floor(((blockPtr - fpl.address) >>> 0) / fpl.alignedSize)
    if (blockNum >= fpl.numBlocks) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMBLOCK
    }
    if (!fpl.FreeBlock(blockNum)) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMBLOCK
    }

    __KernelSortFplThreads(fpl)
    i = 0
    while (i < fpl.waitingThreads.length) {
      if (__KernelUnlockFplForThread(fpl, fpl.waitingThreads[i], 0, woke)) {
        fpl.waitingThreads.splice(i, 1)
        i = 0
      } else {
        i++
      }
    }
    if (woke.value) {
      hleReSchedule("fpl freed")
    }
    return 0
  }

  function sceKernelCancelFpl(uid, numWaitThreadsPtr) {
    var fpl
    hleEatCycles(600)
    fpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Fpl)
    if (!fpl) {
      return SCE_KERNEL_ERROR_UNKNOWN_FPLID
    }

    fpl.numWaitThreads = fpl.waitingThreads.length
    if (Memory_IsValid4AlignedAddress(numWaitThreadsPtr)) {
      Memory_Write_U32(fpl.numWaitThreads, numWaitThreadsPtr)
    }
    if (
      HLEKernel_ClearWaitingThreads(
        fpl,
        SCE_KERNEL_ERROR_WAIT_CANCEL,
        __KernelUnlockFplForThread
      )
    ) {
      hleReSchedule("fpl canceled")
    }
    return 0
  }

  function sceKernelReferFplStatus(uid, statusPtr) {
    var fpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Fpl)
    var i
    if (!fpl) {
      return SCE_KERNEL_ERROR_UNKNOWN_FPLID
    }
    // Refresh waiting threads and free block count.
    __KernelSortFplThreads(fpl)
    fpl.numWaitThreads = fpl.waitingThreads.length
    fpl.numFreeBlocks = 0
    for (i = 0; i < fpl.numBlocks; i++) {
      if (!fpl.blocks[i]) {
        fpl.numFreeBlocks++
      }
    }
    if (Memory_IsValidAddress(statusPtr) && Memory_Read_U32(statusPtr) !== 0) {
      // NativeFPL
      Memory_Write_U32(56, statusPtr)
      Memory_WriteString(statusPtr + 4, fpl.name, 32)
      Memory_Write_U32(fpl.attr, statusPtr + 36)
      Memory_Write_U32(fpl.blocksize, statusPtr + 40)
      Memory_Write_U32(fpl.numBlocks, statusPtr + 44)
      Memory_Write_U32(fpl.numFreeBlocks, statusPtr + 48)
      Memory_Write_U32(fpl.numWaitThreads, statusPtr + 52)
    }
    return 0
  }

  // ALLOCATIONS

  // Its address is -1 when it could not be allocated.
  function PartitionMemoryBlock(alloc, name, size, type, alignment) {
    this.type = PPSSPP_KERNEL_TMID_PMB
    this.name = name.slice(0, 31)
    this.alloc = alloc
    if (type === PSP_SMEM_Addr) {
      this.address = alloc.AllocAt(alignment & ~0xff, size, this.name)
    } else if (type === PSP_SMEM_LowAligned || type === PSP_SMEM_HighAligned) {
      this.address = alloc.AllocAligned(
        size,
        0x100,
        alignment,
        type === PSP_SMEM_HighAligned,
        this.name
      )
    } else {
      this.address = alloc.Alloc(size, type === PSP_SMEM_High, this.name)
    }
  }

  function kernelmemory_destroyBlock(uid) {
    var block = kernelObjects.Get(uid, PPSSPP_KERNEL_TMID_PMB)
    if (!block) {
      return SCE_KERNEL_ERROR_UNKNOWN_UID
    }
    block.alloc.Free(block.address)
    kernelObjects.Destroy(uid, PPSSPP_KERNEL_TMID_PMB)
    return 0
  }

  function sceKernelMaxFreeMemSize() {
    return userMemory.GetLargestFreeBlockSize()
  }

  function sceKernelTotalFreeMemSize() {
    return userMemory.GetTotalFreeBytes()
  }

  function sceKernelAllocPartitionMemory(partition, name, type, size, addr) {
    var allocator
    var block
    if (type < PSP_SMEM_Low || type > PSP_SMEM_HighAligned) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMBLOCKTYPE
    }
    // Alignment is only allowed for powers of 2.
    if (type === PSP_SMEM_LowAligned || type === PSP_SMEM_HighAligned) {
      if ((addr & (addr - 1)) !== 0 || addr === 0) {
        return SCE_KERNEL_ERROR_ILLEGAL_ALIGNMENT_SIZE
      }
    }
    // SysMemUserForUser and SysMemForKernel both land here, and
    // sysmem/partitions shows they report an out-of-range partition differently.
    if (partition < 1 || partition > 6) {
      return hleIsKernelMode()
        ? SCE_KERNEL_ERROR_ILLEGAL_PARTITION
        : SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }

    allocator = BlockAllocatorFromID(partition)
    if (allocator === null) {
      return SCE_KERNEL_ERROR_ILLEGAL_PARTITION
    }
    if (name === null) {
      return SCE_KERNEL_ERROR_ERROR
    }
    if (size === 0) {
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }

    block = new PartitionMemoryBlock(allocator, name, size, type, addr)
    if (block.address === -1) {
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }
    return kernelObjects.Create(block)
  }

  function sceKernelFreePartitionMemory(id) {
    return kernelmemory_destroyBlock(id)
  }

  function sceKernelGetBlockHeadAddr(id) {
    var block = kernelObjects.Get(id, PPSSPP_KERNEL_TMID_PMB)
    if (!block) {
      ERROR_LOG("sceKernel", "sceKernelGetBlockHeadAddr failed(%i)", id)
      return 0
    }
    return block.address
  }

  // Only for the log.
  function sceKernelPrintf(format) {
    var param = 1
    var supported = true
    var result = ""
    var i = 0
    var c
    var n
    if (format === null) {
      return -1
    }
    if (g_logLevel < LOG_INFO) {
      return 0
    }
    while (supported && i < format.length) {
      c = format.charAt(i++)
      if (c !== "%") {
        result += c
        continue
      }
      c = format.charAt(i++)
      n = R[MIPS_REG_A0 + param]
      if (c === "%") {
        result += "%"
        continue
      }
      param++
      if (c === "s") {
        c = Memory_GetString(n)
        result += c === null ? "(null)" : c
      } else if (c === "d" || c === "i") {
        result += n
      } else if (c === "u") {
        result += n >>> 0
      } else if (c === "x") {
        result += (n >>> 0).toString(16)
      } else if (c === "X") {
        result += (n >>> 0).toString(16).toUpperCase()
      } else if (c === "p") {
        result += hex8(n)
      } else if (c === "f") {
        result += Number(floatFromBits(n).toPrecision(6))
      } else if (c === "0" && /^8[xX]/.test(format.slice(i, i + 2))) {
        c = hex8(n)
        result += format.charAt(i + 1) === "X" ? c.toUpperCase() : c
        i += 2
      } else {
        supported = false
      }
      if (param > 6) {
        supported = false
      }
    }
    if (supported) {
      INFO_LOG(
        "Printf",
        "%s",
        result.replace(/[\x07\x08]/g, " ").replace(/\n{1,2}$/, "")
      )
    } else {
      ERROR_LOG("Printf", "UNIMPL fmt (%s)", format)
    }
    return 0
  }

  // The setters of the SDK version. On a version outside its list, each hangs
  // the PSP instead of returning, so a game that does that has been modified:
  // PPSSPP logs it and carries on.
  function kernelmemory_setSdkVersion(sdkVersion, known, name) {
    if (!known) {
      WARN_LOG("sceKernel", "%s unknown SDK: %x", name, sdkVersion)
    }
    kernelmemory_sdkVersion = sdkVersion
    kernelmemory_flags |= SCE_KERNEL_HASCOMPILEDSDKVERSION
    return 0
  }

  function sceKernelSetCompiledSdkVersion(sdkVersion) {
    var main = sdkVersion >>> 16
    return kernelmemory_setSdkVersion(
      sdkVersion,
      main === 0x0100 ||
        main === 0x0105 ||
        main === 0x0200 ||
        (main >= 0x0205 && main <= 0x0208) ||
        main === 0x0300 ||
        main === 0x0301 ||
        (main >= 0x0303 && main <= 0x0306),
      "sceKernelSetCompiledSdkVersion"
    )
  }

  function sceKernelSetCompiledSdkVersion370(sdkVersion) {
    return kernelmemory_setSdkVersion(
      sdkVersion,
      sdkVersion >>> 16 === 0x0307,
      "sceKernelSetCompiledSdkVersion370"
    )
  }

  function sceKernelSetCompiledSdkVersion380_390(sdkVersion) {
    // 3.09 only without a minor version; 3.09.05 and 3.09.06 belong to 395.
    return kernelmemory_setSdkVersion(
      sdkVersion,
      sdkVersion >>> 16 === 0x0308 || sdkVersion >>> 8 === 0x030900,
      "sceKernelSetCompiledSdkVersion380_390"
    )
  }

  function sceKernelSetCompiledSdkVersion395(sdkVersion) {
    var main = sdkVersion >>> 8
    return kernelmemory_setSdkVersion(
      sdkVersion,
      main === 0x040000 ||
        main === 0x040001 ||
        main === 0x040005 ||
        main === 0x030905 ||
        main === 0x030906,
      "sceKernelSetCompiledSdkVersion395"
    )
  }

  function sceKernelSetCompiledSdkVersion600_602(sdkVersion) {
    var main = sdkVersion >>> 16
    return kernelmemory_setSdkVersion(
      sdkVersion,
      main >= 0x0600 && main <= 0x0602,
      "sceKernelSetCompiledSdkVersion600_602"
    )
  }

  function sceKernelSetCompiledSdkVersion500_505(sdkVersion) {
    var main = sdkVersion >>> 16
    return kernelmemory_setSdkVersion(
      sdkVersion,
      main === 0x0500 || main === 0x0505,
      "sceKernelSetCompiledSdkVersion500_505"
    )
  }

  function sceKernelSetCompiledSdkVersion401_402(sdkVersion) {
    var main = sdkVersion >>> 16
    return kernelmemory_setSdkVersion(
      sdkVersion,
      main === 0x0401 || main === 0x0402,
      "sceKernelSetCompiledSdkVersion401_402"
    )
  }

  function sceKernelSetCompiledSdkVersion507(sdkVersion) {
    return kernelmemory_setSdkVersion(
      sdkVersion,
      sdkVersion >>> 16 === 0x0507,
      "sceKernelSetCompiledSdkVersion507"
    )
  }

  function sceKernelSetCompiledSdkVersion603_605(sdkVersion) {
    var main = sdkVersion >>> 16
    return kernelmemory_setSdkVersion(
      sdkVersion,
      main >= 0x0603 && main <= 0x0605,
      "sceKernelSetCompiledSdkVersion603_605"
    )
  }

  function sceKernelSetCompiledSdkVersion606(sdkVersion) {
    return kernelmemory_setSdkVersion(
      sdkVersion,
      sdkVersion >>> 16 === 0x0606,
      "sceKernelSetCompiledSdkVersion606"
    )
  }

  function sceKernelGetCompiledSdkVersion() {
    if (!(kernelmemory_flags & SCE_KERNEL_HASCOMPILEDSDKVERSION)) {
      return 0
    }
    return kernelmemory_sdkVersion
  }

  function sceKernelSetCompilerVersion(version) {
    kernelmemory_compilerVersion = version
    kernelmemory_flags |= SCE_KERNEL_HASCOMPILERVERSION
    return 0
  }

  // VPL = variable length memory pool

  var PSP_VPL_ATTR_FIFO = 0x0000
  var PSP_VPL_ATTR_PRIORITY = 0x0100
  var PSP_VPL_ATTR_SMALLEST = 0x0200
  var PSP_VPL_ATTR_MASK_ORDER = 0x0300
  var PSP_VPL_ATTR_HIGHMEM = 0x4000
  var PSP_VPL_ATTR_KNOWN = 0x4300

  function __KernelUnlockVplForThread(vpl, threadInfo, result, woke) {
    var threadID = threadInfo.threadID
    var addr
    if (!HLEKernel_VerifyWait(threadID, WAITTYPE_VPL, vpl.uid)) {
      return true
    }

    // If result is an error code, we're just letting it go.
    if (result === 0) {
      addr = SceKernelVplHeader_Allocate(
        vpl.header,
        __KernelGetWaitValue(threadID) >>> 0
      )
      if (addr === -1) {
        return false
      }
      Memory_Write_U32(addr, threadInfo.addrPtr)
    }

    HLEKernel_WriteRemainingTimeout(
      threadID,
      __KernelGetWaitTimeoutPtr(threadID)
    )
    __KernelResumeThreadFromWait(threadID, result)
    woke.value = true
    return true
  }

  function __KernelVplBeginCallback(threadID, prevCallbackId) {
    HLEKernel_WaitBeginCallback(
      SCE_KERNEL_TMID_Vpl,
      WAITTYPE_VPL,
      threadID,
      prevCallbackId
    )
  }

  function __KernelVplEndCallback(threadID, prevCallbackId) {
    HLEKernel_WaitEndCallback(
      SCE_KERNEL_TMID_Vpl,
      WAITTYPE_VPL,
      threadID,
      prevCallbackId,
      __KernelUnlockVplForThread
    )
  }

  function __KernelSortVplThreads(vpl) {
    // Remove any that are no longer waiting.
    HLEKernel_CleanupWaitingThreads(WAITTYPE_VPL, vpl.uid, vpl.waitingThreads)

    if ((vpl.attr & PSP_VPL_ATTR_PRIORITY) !== 0) {
      HLEKernel_SortWaitingThreadsByPriority(vpl.waitingThreads)
    }
  }

  function sceKernelCreateVpl(name, partition, attr, vplSize, optPtr) {
    var allocator
    var memBlockPtr
    var vpl
    if (name === null) {
      return SCE_KERNEL_ERROR_ERROR
    }
    // Only partitions 1-6 exist, for both privilege levels.
    if (partition < 1 || partition > 6) {
      return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }
    allocator = BlockAllocatorFromID(partition)
    if (allocator === null) {
      return SCE_KERNEL_ERROR_ILLEGAL_PERM
    }
    if ((attr & ~PSP_VPL_ATTR_KNOWN & ~0xff) !== 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }
    if (vplSize === 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMSIZE
    }
    // Block Allocator seems to A-OK this, let's stop it here.
    if (vplSize >= 0x80000000) {
      return SCE_KERNEL_ERROR_NO_MEMORY
    }

    // Can't have that little space in a Vpl, sorry.
    if (vplSize <= 0x30) {
      vplSize = 0x1000
    }
    vplSize = ((vplSize + 7) & ~7) >>> 0

    // We ignore the upalign to 256 and do it ourselves by 8.
    memBlockPtr = allocator.Alloc(
      vplSize,
      (attr & PSP_VPL_ATTR_HIGHMEM) !== 0,
      "VPL/" + name
    )
    if (memBlockPtr === -1) {
      ERROR_LOG(
        "sceKernel",
        "sceKernelCreateVpl: failed to allocate %i bytes of pool data",
        vplSize
      )
      return SCE_KERNEL_ERROR_NO_MEMORY
    }

    // A vpl normally has accounting stuff in the first 32 bytes.
    vpl = new VPL(name, attr, vplSize - 0x20)
    vpl.address = memBlockPtr + 0x20
    vpl.header = memBlockPtr
    SceKernelVplHeader_Init(memBlockPtr, vplSize)

    if (
      optPtr !== 0 &&
      Memory_IsValid4AlignedAddress(optPtr) &&
      Memory_Read_U32(optPtr) >>> 0 > 4
    ) {
      WARN_LOG("sceKernel", "sceKernelCreateVpl: unsupported options parameter")
    }
    return kernelObjects.Create(vpl)
  }

  function sceKernelDeleteVpl(uid) {
    var vpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Vpl)
    var alloc
    if (!vpl) {
      return SCE_KERNEL_ERROR_UNKNOWN_VPLID
    }
    if (
      HLEKernel_ClearWaitingThreads(
        vpl,
        SCE_KERNEL_ERROR_WAIT_DELETE,
        __KernelUnlockVplForThread
      )
    ) {
      hleReSchedule("vpl deleted")
    }

    alloc = BlockAllocatorFromAddr(vpl.address)
    if (alloc) {
      alloc.Free(vpl.address)
    }
    kernelObjects.Destroy(uid, SCE_KERNEL_TMID_Vpl)
    return 0
  }

  // Returns false for invalid parameters (e.g. don't check callbacks, etc.)
  // Successful allocation is indicated by kernelmemory_error === 0.
  function __KernelAllocateVpl(uid, size, addrPtr, trying) {
    var vpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Vpl)
    var addr
    if (!vpl) {
      kernelmemory_error = SCE_KERNEL_ERROR_UNKNOWN_VPLID
      return false
    }
    if (size === 0 || size > vpl.poolSize) {
      kernelmemory_error = SCE_KERNEL_ERROR_ILLEGAL_MEMSIZE
      return false
    }

    // For some reason, try doesn't follow the same rules...
    if (!trying && (vpl.attr & PSP_VPL_ATTR_MASK_ORDER) === PSP_VPL_ATTR_FIFO) {
      __KernelSortVplThreads(vpl)
      if (vpl.waitingThreads.length !== 0) {
        // Can't allocate, blocked by FIFO queue.
        kernelmemory_error = SCE_KERNEL_ERROR_NO_MEMORY
        return true
      }
    }

    addr = SceKernelVplHeader_Allocate(vpl.header, size)
    if (addr !== -1) {
      Memory_Write_U32(addr, addrPtr)
      kernelmemory_error = 0
    } else {
      kernelmemory_error = SCE_KERNEL_ERROR_NO_MEMORY
    }
    return true
  }

  function __KernelVplTimeout(threadID) {
    var uid = __KernelGetWaitID(threadID, WAITTYPE_VPL)
    var vpl

    HLEKernel_WaitExecTimeout(SCE_KERNEL_TMID_Vpl, WAITTYPE_VPL, threadID)

    // If in FIFO mode, that may have cleared another thread to wake up.
    vpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Vpl)
    if (vpl && (vpl.attr & PSP_VPL_ATTR_MASK_ORDER) === PSP_VPL_ATTR_FIFO) {
      // Unlock every waiting thread until the first that must still wait.
      while (
        vpl.waitingThreads.length !== 0 &&
        __KernelUnlockVplForThread(vpl, vpl.waitingThreads[0], 0, {})
      ) {
        vpl.waitingThreads.shift()
      }
    }
  }

  function kernelmemory_allocateVpl(uid, size, addrPtr, timeoutPtr, callbacks) {
    var vpl
    var error
    if (!__KernelAllocateVpl(uid, size, addrPtr, false)) {
      return kernelmemory_error
    }
    error = kernelmemory_error
    if (callbacks) {
      hleCheckCurrentCallbacks()
    }

    vpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Vpl)
    if (error === SCE_KERNEL_ERROR_NO_MEMORY) {
      // Allocating does more before setting up the timeout, so short ones time
      // out at once more often.
      if (__KernelWaitTimesOutAtOnce(timeoutPtr, 117, 17)) {
        return SCE_KERNEL_ERROR_WAIT_TIMEOUT
      }
      kernelmemory_addWaiting(vpl, __KernelGetCurThread(), addrPtr)
      __KernelWaitCurThreadWithTimeout(
        WAITTYPE_VPL,
        uid,
        size,
        timeoutPtr,
        callbacks,
        "vpl waited"
      )
    } else if (error === 0 && vpl.waitingThreads.length !== 0) {
      // If anyone else was waiting, the allocation causes a delay.
      return hleDelayResult(error, "vpl allocated", 50)
    }
    return error
  }

  function sceKernelAllocateVpl(uid, size, addrPtr, timeoutPtr) {
    return kernelmemory_allocateVpl(uid, size, addrPtr, timeoutPtr, false)
  }

  function sceKernelAllocateVplCB(uid, size, addrPtr, timeoutPtr) {
    return kernelmemory_allocateVpl(uid, size, addrPtr, timeoutPtr, true)
  }

  function sceKernelTryAllocateVpl(uid, size, addrPtr) {
    __KernelAllocateVpl(uid, size, addrPtr, true)
    return kernelmemory_error
  }

  function sceKernelFreeVpl(uid, addr) {
    var vpl
    var woke = { value: false }
    var i
    if (addr !== 0 && !Memory_IsValidAddress(addr)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    vpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Vpl)
    if (!vpl) {
      return SCE_KERNEL_ERROR_UNKNOWN_VPLID
    }
    if (!SceKernelVplHeader_Free(vpl.header, addr)) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMBLOCK
    }

    __KernelSortVplThreads(vpl)
    i = 0
    while (i < vpl.waitingThreads.length) {
      if (__KernelUnlockVplForThread(vpl, vpl.waitingThreads[i], 0, woke)) {
        vpl.waitingThreads.splice(i, 1)
        i = 0
      } else if ((vpl.attr & PSP_VPL_ATTR_MASK_ORDER) === PSP_VPL_ATTR_FIFO) {
        // In FIFO, we stop at the first one that can't wake.
        break
      } else {
        i++
      }
    }
    if (woke.value) {
      hleReSchedule("vpl freed")
    }
    return 0
  }

  function sceKernelCancelVpl(uid, numWaitThreadsPtr) {
    var vpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Vpl)
    if (!vpl) {
      return SCE_KERNEL_ERROR_UNKNOWN_VPLID
    }
    vpl.numWaitThreads = vpl.waitingThreads.length
    if (Memory_IsValid4AlignedAddress(numWaitThreadsPtr)) {
      Memory_Write_U32(vpl.numWaitThreads, numWaitThreadsPtr)
    }
    if (
      HLEKernel_ClearWaitingThreads(
        vpl,
        SCE_KERNEL_ERROR_WAIT_CANCEL,
        __KernelUnlockVplForThread
      )
    ) {
      hleReSchedule("vpl canceled")
    }
    return 0
  }

  function sceKernelReferVplStatus(uid, infoPtr) {
    var vpl = kernelObjects.Get(uid, SCE_KERNEL_TMID_Vpl)
    if (!vpl) {
      return SCE_KERNEL_ERROR_UNKNOWN_VPLID
    }
    __KernelSortVplThreads(vpl)
    vpl.numWaitThreads = vpl.waitingThreads.length
    vpl.freeSize = SceKernelVplHeader_FreeSize(vpl.header)
    if (Memory_IsValidAddress(infoPtr) && Memory_Read_U32(infoPtr) !== 0) {
      // SceKernelVplInfo
      Memory_Write_U32(52, infoPtr)
      Memory_WriteString(infoPtr + 4, vpl.name, 32)
      Memory_Write_U32(vpl.attr, infoPtr + 36)
      Memory_Write_U32(vpl.poolSize, infoPtr + 40)
      Memory_Write_U32(vpl.freeSize, infoPtr + 44)
      Memory_Write_U32(vpl.numWaitThreads, infoPtr + 48)
    }
    return 0
  }

  function sceKernelAllocMemoryBlock(pname, type, size, paramsAddr) {
    var block
    if (
      Memory_IsValid4AlignedAddress(paramsAddr) &&
      Memory_Read_U32(paramsAddr) !== 4
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }
    if (type !== PSP_SMEM_High && type !== PSP_SMEM_Low) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMBLOCKTYPE
    }
    if (size === 0) {
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }
    if (pname === null) {
      return SCE_KERNEL_ERROR_ERROR
    }

    block = new PartitionMemoryBlock(userMemory, pname, size, type, 0)
    if (block.address === -1) {
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }
    return kernelObjects.Create(block)
  }

  function sceKernelFreeMemoryBlock(uid) {
    return kernelmemory_destroyBlock(uid)
  }

  function sceKernelGetMemoryBlockAddr(uid, addr) {
    var block = kernelObjects.Get(uid, PPSSPP_KERNEL_TMID_PMB)
    if (block) {
      Memory_Write_U32(block.address, addr)
    } else {
      ERROR_LOG("sceKernel", "sceKernelGetMemoryBlockAddr failed")
    }
    return 0
  }

  // this is an unnamed hle function
  function SysMemUserForUser_D8DE5C1E() {
    // Called by Evangelion Jo and return 0 here to go in-game.
    return 0
  }

  // The total size (not free size) of the user memory partition.
  function sceKernelTotalMemSize() {
    return userMemory.GetRangeSize()
  }

  function SysMemUserForUser_945E45DA() {
    // Called by Evangelion Jo and expected return 0 here.
    return 0
  }

  // TLSPL: thread local storage pools

  // TODO of PPSSPP: Complete untested guesses.
  var PSP_TLSPL_ATTR_FIFO = 0
  var PSP_TLSPL_ATTR_PRIORITY = 0x100
  var PSP_TLSPL_ATTR_HIGHMEM = 0x4000
  var PSP_TLSPL_ATTR_KNOWN = 0x4100

  function TLSPL(name, attr, index, blockSize, count) {
    this.type = SCE_KERNEL_TMID_Tlspl
    this.name = name.slice(0, KERNELOBJECT_MAX_NAME_LENGTH)
    this.attr = attr
    this.index = index
    this.blockSize = blockSize
    this.totalBlocks = count
    this.freeBlocks = count
    this.numWaitThreads = 0
    this.address = 0
    this.alignment = 4
    this.waitingThreads = [] // thread ids
    this.next = 0
    this.usage = new Int32Array(count)
  }

  TLSPL.prototype.blockAddress = function (block) {
    var alignedSize =
      ((this.blockSize + this.alignment - 1) & ~(this.alignment - 1)) >>> 0
    return this.address + block * alignedSize
  }

  function __KernelSortTlsplThreads(tls) {
    // Remove any that are no longer waiting.
    HLEKernel_CleanupWaitingThreads(WAITTYPE_TLSPL, tls.uid, tls.waitingThreads)

    if ((tls.attr & PSP_FPL_ATTR_PRIORITY) !== 0) {
      HLEKernel_SortWaitingThreadsByPriority(tls.waitingThreads)
    }
  }

  function kernelmemory_addThreadEndCheck(threadID, uid) {
    if (!tlsplThreadEndChecks[threadID]) {
      tlsplThreadEndChecks[threadID] = []
    }
    tlsplThreadEndChecks[threadID].push(uid)
  }

  function __KernelFreeTls(tls, threadID) {
    var freeBlock = -1
    var freedAddress
    var checks
    var waitingThreadID
    var addrPtr
    var i

    // Find the current thread's block.
    for (i = 0; i < tls.totalBlocks; i++) {
      if (tls.usage[i] === threadID) {
        freeBlock = i
        break
      }
    }
    if (freeBlock === -1) {
      // We say "okay" even though nothing was freed.
      return 0
    }

    // Whenever freeing a block, clear it (even if it's not going to wake anyone.)
    freedAddress = tls.blockAddress(freeBlock)
    Memory_Memset(freedAddress, 0, tls.blockSize)

    // First, let's remove the end check for the freeing thread.
    checks = tlsplThreadEndChecks[threadID]
    i = checks ? checks.indexOf(tls.uid) : -1
    if (i >= 0) {
      checks.splice(i, 1)
    }

    __KernelSortTlsplThreads(tls)
    while (tls.waitingThreads.length !== 0) {
      waitingThreadID = tls.waitingThreads.shift()

      // This thread must've been woken up.
      if (!HLEKernel_VerifyWait(waitingThreadID, WAITTYPE_TLSPL, tls.uid)) {
        continue
      }

      // Otherwise, if there was a thread waiting, we were full, so this newly
      // freed one is theirs.
      tls.usage[freeBlock] = waitingThreadID
      // _sceKernelAllocateTlspl waits with its address pointer as the wait
      // value, sceKernelGetTlsAddr with 1.
      HLEKernel_WriteRemainingTimeout(
        waitingThreadID,
        __KernelGetWaitTimeoutPtr(waitingThreadID)
      )
      addrPtr = __KernelGetWaitValue(waitingThreadID)
      if (addrPtr !== TLSPL_WAITVALUE_RETURN_ADDR) {
        Memory_Write_U32(freedAddress, addrPtr)
        __KernelResumeThreadFromWait(waitingThreadID, 0)
      } else {
        __KernelResumeThreadFromWait(waitingThreadID, freedAddress)
      }

      // Gotta watch the thread to quit as well, since they've allocated now.
      kernelmemory_addThreadEndCheck(waitingThreadID, tls.uid)

      // No need to continue or free it, we're done.
      return 0
    }

    // No one was waiting, so now we can really free it.
    tls.usage[freeBlock] = 0
    tls.freeBlocks++
    return 0
  }

  function __KernelTlsplThreadEnd(threadID) {
    var waitingTlsID = __KernelGetWaitID(threadID, WAITTYPE_TLSPL)
    var lockedIDs
    var tls
    var i

    // It wasn't waiting, was it?
    if (waitingTlsID) {
      tls = kernelObjects.Get(waitingTlsID, SCE_KERNEL_TMID_Tlspl)
      if (tls) {
        for (i = tls.waitingThreads.length - 1; i >= 0; i--) {
          if (tls.waitingThreads[i] === threadID) {
            tls.waitingThreads.splice(i, 1)
          }
        }
      }
    }

    // Unlock all pools the thread had locked. Freeing changes the list, so take
    // it away first.
    lockedIDs = tlsplThreadEndChecks[threadID]
    if (!lockedIDs) {
      return
    }
    delete tlsplThreadEndChecks[threadID]
    for (i = 0; i < lockedIDs.length; i++) {
      tls = kernelObjects.Get(lockedIDs[i], SCE_KERNEL_TMID_Tlspl)
      if (tls) {
        __KernelFreeTls(tls, threadID)
      }
    }
  }

  function sceKernelCreateTlspl(
    name,
    partition,
    attr,
    blockSize,
    count,
    optionsPtr
  ) {
    var allocator
    var index = 0
    // Unless otherwise specified, we align to 4 bytes (a mips word.)
    var alignment = 4
    var alignedSize
    var blockPtr
    var tls
    if (name === null) {
      return SCE_KERNEL_ERROR_NO_MEMORY
    }
    if ((attr & ~PSP_TLSPL_ATTR_KNOWN) >>> 0 >= 0x100) {
      return SCE_KERNEL_ERROR_ILLEGAL_ATTR
    }
    // Only 1-6 exist, in either privilege level.
    if (partition < 1 || partition > 6) {
      return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
    }
    allocator = BlockAllocatorFromID(partition)
    if (allocator === null) {
      return SCE_KERNEL_ERROR_ILLEGAL_PERM
    }
    if (kernelmemory_illegalMemSize(blockSize, count)) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMSIZE
    }

    while (index < TLSPL_NUM_INDEXES && tlsplUsedIndexes[index]) {
      index++
    }
    if (index === TLSPL_NUM_INDEXES) {
      return SCE_KERNEL_ERROR_TOO_MANY_TLSPL
    }

    if (Memory_IsValidRange(optionsPtr, 8)) {
      if (Memory_Read_U32(optionsPtr) >>> 0 >= 8) {
        alignment = Memory_Read_U32(optionsPtr + 4) >>> 0
      }
      // Note that 0 intentionally is allowed.
      if ((alignment & (alignment - 1)) !== 0) {
        return SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
      }
      // This goes for 0, 1, and 2.  Can't have less than 4 byte alignment.
      if (alignment < 4) {
        alignment = 4
      }
    }

    // Upalign.  Strangely, the sceKernelReferTlsplStatus value is the original.
    alignedSize = ((blockSize + alignment - 1) & ~(alignment - 1)) >>> 0
    // The size check above uses 4 byte alignment, but the caller can ask for
    // much more than that, so the aligned total can still overflow.
    if (alignedSize * count > 0xffffffff) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMSIZE
    }

    blockPtr = allocator.Alloc(
      alignedSize * count,
      (attr & PSP_TLSPL_ATTR_HIGHMEM) !== 0,
      "TLS/" + name
    )
    if (blockPtr === -1) {
      return SCE_KERNEL_ERROR_NO_MEMORY
    }

    tls = new TLSPL(name, attr, index, blockSize, count)
    tls.address = blockPtr
    tls.alignment = alignment
    tlsplUsedIndexes[index] = 1
    return kernelObjects.Create(tls)
  }

  function sceKernelDeleteTlspl(uid) {
    var tls = kernelObjects.Get(uid, SCE_KERNEL_TMID_Tlspl)
    var threadID
    var allocator
    var i
    if (!tls) {
      return SCE_KERNEL_ERROR_UNKNOWN_TLSPL_ID
    }

    threadID = __KernelGetCurThread()
    for (i = 0; i < tls.totalBlocks; i++) {
      if (tls.usage[i] !== 0 && tls.usage[i] !== threadID) {
        return SCE_KERNEL_ERROR_TLSPL_IN_USE
      }
    }

    for (i = 0; i < tls.waitingThreads.length; i++) {
      // sceKernelGetTlsAddr returns a null address, _sceKernelAllocateTlspl an
      // error.
      threadID = tls.waitingThreads[i]
      HLEKernel_WriteRemainingTimeout(
        threadID,
        __KernelGetWaitTimeoutPtr(threadID)
      )
      HLEKernel_ResumeFromWait(
        threadID,
        WAITTYPE_TLSPL,
        uid,
        __KernelGetWaitValue(threadID) !== TLSPL_WAITVALUE_RETURN_ADDR
          ? SCE_KERNEL_ERROR_WAIT_DELETE
          : 0
      )
    }
    hleReSchedule("deleted tlspl")

    allocator = BlockAllocatorFromAddr(tls.address)
    if (allocator) {
      allocator.Free(tls.address)
    }
    tlsplUsedIndexes[tls.index] = 0
    kernelObjects.Destroy(uid, SCE_KERNEL_TMID_Tlspl)
    return 0
  }

  function __KernelFindTlspl(uid) {
    var tls = kernelObjects.Get(uid, SCE_KERNEL_TMID_Tlspl)
    var index = (uid >> 3) & 15
    if (tls || uid < 0) {
      return tls
    }

    // There's this weird behavior where it looks up by index.
    if (!tlsplUsedIndexes[index]) {
      return null
    }
    kernelObjects.Iterate(SCE_KERNEL_TMID_Tlspl, function (possible) {
      if (possible.index === index) {
        tls = possible
        return false
      }
      return true
    })
    return tls
  }

  // Returns the current thread's block in the pool, allocating it if needed, or
  // 0 if the pool is full.
  function __KernelAllocateTls(tls) {
    var threadID = __KernelGetCurThread()
    var allocBlock = -1
    var allocAddress
    var i

    // If the thread already has one, return it.
    for (i = 0; i < tls.totalBlocks; i++) {
      if (tls.usage[i] === threadID) {
        return tls.blockAddress(i)
      }
    }

    for (i = 0; i < tls.totalBlocks && allocBlock === -1; i++) {
      // The PSP doesn't give the same block out twice in a row, even if freed.
      if (tls.usage[tls.next] === 0) {
        allocBlock = tls.next
      }
      tls.next = (tls.next + 1) % tls.totalBlocks
    }
    if (allocBlock === -1) {
      return 0
    }

    tls.usage[allocBlock] = threadID
    kernelmemory_addThreadEndCheck(threadID, tls.uid)
    tls.freeBlocks--
    // We clear the blocks upon first allocation (and also when they are freed,
    // both are necessary.)
    allocAddress = tls.blockAddress(allocBlock)
    Memory_Memset(allocAddress, 0, tls.blockSize)
    return allocAddress
  }

  function sceKernelGetTlsAddr(uid) {
    var tls
    var allocAddress
    if (!__KernelIsDispatchEnabled() || __IsInInterrupt()) {
      return 0
    }
    tls = __KernelFindTlspl(uid)
    if (!tls) {
      ERROR_LOG("sceKernel", "sceKernelGetTlsAddr: tlspl not found")
      return 0
    }

    allocAddress = __KernelAllocateTls(tls)
    if (allocAddress === 0) {
      tls.waitingThreads.push(__KernelGetCurThread())
      __KernelWaitCurThread(
        WAITTYPE_TLSPL,
        tls.uid,
        TLSPL_WAITVALUE_RETURN_ADDR,
        0,
        false,
        "allocate tls"
      )
      return 0
    }
    return allocAddress
  }

  function __KernelTlsplTimeout(threadID) {
    HLEKernel_WaitExecTimeout(SCE_KERNEL_TMID_Tlspl, WAITTYPE_TLSPL, threadID)
  }

  // The kernel's check on a pointer from user mode: neither end may be a kernel
  // address.
  function __KernelIsBadUserPtr(ptr, size) {
    if (!__KernelCurThreadIsKernelMode() && (ptr | (ptr + size)) < 0) {
      return true
    }
    return ptr !== 0 && !Memory_IsValidRange(ptr, size)
  }

  // The syscall behind usersystemlib's sceKernelGetTlsAddr, which calls it as
  // (uid, &addr, NULL) when the thread's cached address is null. We don't fill
  // in the per-thread cache at $k0+0x40, so callers always take this path.
  function _sceKernelAllocateTlspl(uid, addrPtr, timeoutPtr) {
    var tls
    var allocAddress
    if (
      __KernelIsBadUserPtr(addrPtr, 4) ||
      addrPtr === 0 ||
      __KernelIsBadUserPtr(timeoutPtr, 4)
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    if (__IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }

    // Unlike sceKernelGetTlsAddr, no lookup by index.
    tls = kernelObjects.Get(uid, SCE_KERNEL_TMID_Tlspl)
    if (!tls) {
      return SCE_KERNEL_ERROR_UNKNOWN_TLSPL_ID
    }

    allocAddress = __KernelAllocateTls(tls)
    if (allocAddress === 0) {
      if (__KernelWaitTimesOutAtOnce(timeoutPtr)) {
        return SCE_KERNEL_ERROR_WAIT_TIMEOUT
      }
      tls.waitingThreads.push(__KernelGetCurThread())
      __KernelWaitCurThreadWithTimeout(
        WAITTYPE_TLSPL,
        uid,
        addrPtr,
        timeoutPtr,
        false,
        "allocate tls"
      )
      return 0
    }

    Memory_Write_U32(allocAddress, addrPtr)
    return 0
  }

  // Parameters are an educated guess.
  function sceKernelFreeTlspl(uid) {
    var tls = kernelObjects.Get(uid, SCE_KERNEL_TMID_Tlspl)
    if (!tls) {
      return SCE_KERNEL_ERROR_UNKNOWN_TLSPL_ID
    }
    return __KernelFreeTls(tls, __KernelGetCurThread())
  }

  function sceKernelReferTlsplStatus(uid, infoPtr) {
    var tls = kernelObjects.Get(uid, SCE_KERNEL_TMID_Tlspl)
    if (!tls) {
      return SCE_KERNEL_ERROR_UNKNOWN_TLSPL_ID
    }
    // Update the waiting threads in case of deletions, etc.
    __KernelSortTlsplThreads(tls)
    tls.numWaitThreads = tls.waitingThreads.length
    if (Memory_IsValidAddress(infoPtr) && Memory_Read_U32(infoPtr) !== 0) {
      // NativeTlspl
      Memory_Write_U32(60, infoPtr)
      Memory_WriteString(infoPtr + 4, tls.name, 32)
      Memory_Write_U32(tls.attr, infoPtr + 36)
      Memory_Write_U32(tls.index, infoPtr + 40)
      Memory_Write_U32(tls.blockSize, infoPtr + 44)
      Memory_Write_U32(tls.totalBlocks, infoPtr + 48)
      Memory_Write_U32(tls.freeBlocks, infoPtr + 52)
      Memory_Write_U32(tls.numWaitThreads, infoPtr + 56)
    }
    return 0
  }

  function Register_SysMemUserForUser() {
    // prettier-ignore
    RegisterHLEModule("SysMemUserForUser", [
      [0xa291f107, sceKernelMaxFreeMemSize, "sceKernelMaxFreeMemSize", "x", ""],
      [0xf919f628, sceKernelTotalFreeMemSize, "sceKernelTotalFreeMemSize", "x", ""],
      [0x3fc9ae6a, sceKernelDevkitVersion, "sceKernelDevkitVersion", "x", ""],
      [0x237dbd4f, sceKernelAllocPartitionMemory, "sceKernelAllocPartitionMemory", "i", "isixx"],
      [0xb6d61d02, sceKernelFreePartitionMemory, "sceKernelFreePartitionMemory", "i", "i"],
      [0x9d9a5ba1, sceKernelGetBlockHeadAddr, "sceKernelGetBlockHeadAddr", "x", "i"],
      [0x13a5abef, sceKernelPrintf, "sceKernelPrintf", "i", "s"],
      [0x7591c7db, sceKernelSetCompiledSdkVersion, "sceKernelSetCompiledSdkVersion", "i", "i"],
      [0x342061e5, sceKernelSetCompiledSdkVersion370, "sceKernelSetCompiledSdkVersion370", "i", "i"],
      [0x315ad3a0, sceKernelSetCompiledSdkVersion380_390, "sceKernelSetCompiledSdkVersion380_390", "i", "i"],
      [0xebd5c3e6, sceKernelSetCompiledSdkVersion395, "sceKernelSetCompiledSdkVersion395", "i", "i"],
      [0x057e7380, sceKernelSetCompiledSdkVersion401_402, "sceKernelSetCompiledSdkVersion401_402", "i", "i"],
      [0xf77d77cb, sceKernelSetCompilerVersion, "sceKernelSetCompilerVersion", "i", "i"],
      [0x91de343c, sceKernelSetCompiledSdkVersion500_505, "sceKernelSetCompiledSdkVersion500_505", "i", "i"],
      [0x7893f79a, sceKernelSetCompiledSdkVersion507, "sceKernelSetCompiledSdkVersion507", "i", "i"],
      [0x35669d4c, sceKernelSetCompiledSdkVersion600_602, "sceKernelSetCompiledSdkVersion600_602", "i", "i"],
      [0x1b4217bc, sceKernelSetCompiledSdkVersion603_605, "sceKernelSetCompiledSdkVersion603_605", "i", "i"],
      [0x358ca1bb, sceKernelSetCompiledSdkVersion606, "sceKernelSetCompiledSdkVersion606", "i", "i"],
      [0xfc114573, sceKernelGetCompiledSdkVersion, "sceKernelGetCompiledSdkVersion", "i", ""],
      [0x2a3e5280, null, "sceKernelQueryMemoryInfo", "i", ""],
      [0xacbd88ca, sceKernelTotalMemSize, "sceKernelTotalMemSize", "x", ""],
      [0x945e45da, SysMemUserForUser_945E45DA, "SysMemUserForUser_945E45DA", "x", ""],
      [0xa6848df8, null, "sceKernelSetUsersystemLibWork", "i", ""],
      [0x6231a71d, null, "sceKernelSetPTRIG", "i", ""],
      [0x39f49610, null, "sceKernelGetPTRIG", "i", ""],
      // Obscure raw block API
      [0xdb83a952, sceKernelGetMemoryBlockAddr, "sceKernelGetMemoryBlockAddr", "x", "xx"],
      [0x50f61d8a, sceKernelFreeMemoryBlock, "sceKernelFreeMemoryBlock", "x", "x"],
      [0xfe707fdf, sceKernelAllocMemoryBlock, "sceKernelAllocMemoryBlock", "x", "sxxx"],
      [0xd8de5c1e, SysMemUserForUser_D8DE5C1E, "SysMemUserForUser_D8DE5C1E", "x", ""],
    ])
  }

  // --- Core/HLE/sceKernelHeap.cpp ---

  // These are available for kernel code only, not game code. They exist mainly
  // because certain game patches use these kernel modules.

  var KERNEL_HEAP_BLOCK_HEADER_SIZE = 8

  function KernelHeap(name, partitionId, flags, size, address) {
    this.type = PPSSPP_KERNEL_TMID_Heap
    this.name = name
    this.partitionId = partitionId
    this.flags = flags
    this.size = size
    this.address = address
    this.alloc = new BlockAllocator()
    this.alloc.Init(address + 128, size - 128, true)
  }

  function sceKernelCreateHeap(partitionId, size, flags, name) {
    var allocator
    var allocSize
    var addr
    // Everything below is recorded by pspautotests sysmem/kernel/heap.
    if (partitionId < 1 || partitionId > 6) {
      return SCE_KERNEL_ERROR_ILLEGAL_PARTITION
    }
    allocator = BlockAllocatorFromID(partitionId)
    if (!allocator) {
      return SCE_KERNEL_ERROR_ILLEGAL_PARTITION
    }
    // A zero or negative size is refused outright, before anything is allocated.
    if (size <= 0) {
      return SCE_KERNEL_ERROR_HEAPBLOCK_ALLOC_FAILED
    }
    // A name is required, unlike most of the kernel object constructors.
    if (name === null) {
      return SCE_KERNEL_ERROR_ERROR
    }

    // flags really is ignored.
    allocSize = ((size + 3) & ~3) >>> 0
    addr = allocator.Alloc(allocSize, false, "KernelHeap/" + name)
    if (addr === -1) {
      return SCE_KERNEL_ERROR_NO_MEMORY
    }
    return kernelObjects.Create(
      new KernelHeap(name, partitionId, flags, allocator.allocSize, addr)
    )
  }

  // Returns a pointer, so every failure is a null pointer rather than an error.
  function sceKernelAllocHeapMemory(heapId, size) {
    var heap = kernelObjects.Get(heapId, PPSSPP_KERNEL_TMID_Heap)
    var addr
    // There's 8 bytes at the end of every block, reserved. Don't let that wrap.
    if (!heap || size >>> 0 > 0xffffff00) {
      return 0
    }
    addr = heap.alloc.Alloc(
      KERNEL_HEAP_BLOCK_HEADER_SIZE + (size >>> 0),
      true
    )
    return addr === -1 ? 0 : addr
  }

  function sceKernelDeleteHeap(heapId) {
    var heap = kernelObjects.Get(heapId, PPSSPP_KERNEL_TMID_Heap)
    var allocator
    if (!heap) {
      return SCE_KERNEL_ERROR_UNKNOWN_UID
    }
    allocator = BlockAllocatorFromAddr(heap.address)
    if (allocator) {
      allocator.Free(heap.address)
    }
    kernelObjects.Destroy(heapId, PPSSPP_KERNEL_TMID_Heap)
    return 0
  }

  function sceKernelPartitionTotalFreeMemSize(partitionId) {
    var allocator = BlockAllocatorFromID(partitionId)
    return allocator
      ? allocator.GetTotalFreeBytes()
      : SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
  }

  function sceKernelPartitionMaxFreeMemSize(partitionId) {
    var allocator = BlockAllocatorFromID(partitionId)
    return allocator
      ? allocator.GetLargestFreeBlockSize()
      : SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT
  }

  // As PPSSPP's.
  function sceKernelGetUidmanCB() {
    ERROR_LOG("sceKernel", "UNIMP sceKernelGetUidmanCB")
    return 0
  }

  function sceKernelFreeHeapMemory(heapId, block) {
    var heap = kernelObjects.Get(heapId, PPSSPP_KERNEL_TMID_Heap)
    if (!heap) {
      return SCE_KERNEL_ERROR_UNKNOWN_UID
    }
    if (block === 0) {
      return 0
    }
    return heap.alloc.FreeExact(block) ? 0 : SCE_KERNEL_ERROR_INVALID_POINTER
  }

  // Returns a pointer, so every failure is a null pointer rather than an error.
  function sceKernelAllocHeapMemoryWithOption(heapId, memSize, paramsPtr) {
    var heap = kernelObjects.Get(heapId, PPSSPP_KERNEL_TMID_Heap)
    var grain = 4
    var addr
    if (!heap) {
      return 0
    }
    // 0 is ignored.
    if (paramsPtr !== 0) {
      if ((paramsPtr & 3) !== 0 || !Memory_IsValidRange(paramsPtr, 8)) {
        return 0
      }
      // The size field is not validated at all. Only the alignment matters, and
      // it has to be a power of two from 4 to 0x80. 0 means "no preference".
      grain = Memory_Read_U32(paramsPtr + 4) >>> 0
      if (grain === 0) {
        grain = 4
      } else if (grain < 4 || grain > 0x80 || (grain & (grain - 1)) !== 0) {
        return 0
      }
    }
    // There's 8 bytes at the end of every block, reserved.
    if (memSize > 0xffffff00) {
      return 0
    }
    addr = heap.alloc.AllocAligned(memSize + 8, grain, grain, true)
    return addr === -1 ? 0 : addr
  }

  // 0 for a PSP-1000, 1 for a PSP-2000, the same numbering as PSP_MODEL_*.
  function sceKernelGetModel() {
    return g_PSPModel
  }

  function sceKernelSetParamSfo() {
    return 0
  }

  // Both configure things PPSSPP has no equivalent of. Accepted and ignored.
  function sceKernelSetRebootKernel() {
    return 0
  }

  function sceKernelSetUmdCacheOn() {
    return 0
  }

  // Kernel_Library has another sceKernelMemset (kernelinterrupt.js).
  function SysMemForKernel_sceKernelMemset(addr, value, size) {
    if (Memory_IsValidRange(addr, size)) {
      Memory_Memset(addr, value & 0xff, size)
    }
    return addr
  }

  // Ours aren't access-checked, so report no such UID.
  function sceKernelGetUIDcontrolBlock() {
    return SCE_KERNEL_ERROR_UNKNOWN_UID
  }

  // Fills size bytes at buf with a 32-bit word. An unaligned buf does nothing
  // and returns 0.
  function sceKernelMemset32(buf, word, size) {
    var i
    if (buf & 3) {
      return 0
    }
    size = (size & ~3) >>> 0
    if (!Memory_IsValidRange(buf, size)) {
      return 0
    }
    for (i = 0; i < size; i += 4) {
      Memory_Write_U32(word, buf + i)
    }
    return buf
  }

  // sceKernelGetGameInfo of Core/HLE/SystemCtrl.cpp, only what it fills.
  var kernelmemory_gameInfoAddr = 0

  function SysMemForKernel_sceKernelGetGameInfo() {
    var addr
    if (!kernelmemory_gameInfoAddr) {
      addr = kernelMemory.Alloc(0x220, false, "SceKernelGameInfo")
      if (addr !== -1) {
        Memory_Memset(addr, 0, 0x220)
        Memory_WriteString(addr + 0x44, g_paramSFO.GetDiscID(), 14)
        kernelmemory_gameInfoAddr = addr
      }
    }
    return kernelmemory_gameInfoAddr
  }

  function Register_SysMemForKernel() {
    var K = HLE_KERNEL_SYSCALL
    // prettier-ignore
    RegisterHLEModule("SysMemForKernel", [
      [0x96a3ce2c, sceKernelSetRebootKernel, "sceKernelSetRebootKernel", "i", "x", K],
      [0x1404c1aa, sceKernelSetUmdCacheOn, "sceKernelSetUmdCacheOn", "i", "i", K],
      [0x636c953b, sceKernelAllocHeapMemory, "sceKernelAllocHeapMemory", "x", "ii", K],
      [0xc9805775, sceKernelDeleteHeap, "sceKernelDeleteHeap", "i", "i", K],
      [0x1c1fbfe7, sceKernelCreateHeap, "sceKernelCreateHeap", "i", "iixs", K],
      [0x7158ce7e, sceKernelAllocPartitionMemory, "sceKernelAllocPartitionMemory", "i", "isixx", K],
      [0xb6d61d02, sceKernelFreePartitionMemory, "sceKernelFreePartitionMemory", "i", "i", K],
      [0xf12a62f7, sceKernelGetBlockHeadAddr, "sceKernelGetBlockHeadAddr", "x", "i", K],
      [0x9697cd32, sceKernelPartitionTotalFreeMemSize, "sceKernelPartitionTotalFreeMemSize", "x", "i", K],
      [0xe6581468, sceKernelPartitionMaxFreeMemSize, "sceKernelPartitionMaxFreeMemSize", "x", "i", K],
      [0x3fc9ae6a, sceKernelDevkitVersion, "sceKernelDevkitVersion", "x", "", K],
      [0x536ad5e1, sceKernelGetUidmanCB, "sceKernelGetUidmanCB", "i", "i", K],
      [0x7b749390, sceKernelFreeHeapMemory, "sceKernelFreeHeapMemory", "i", "ix", K],
      [0xeb7a74db, sceKernelAllocHeapMemoryWithOption, "sceKernelAllocHeapMemoryWithOption", "i", "ixp", K],
      [0x6373995d, sceKernelGetModel, "sceKernelGetModel", "i", "", K],
      [0x07c586a1, sceKernelGetModel, "sceKernelGetModel", "i", "", K],
      // The 5.xx NID for the same call.
      [0xda07dc6e, sceKernelGetModel, "sceKernelGetModel", "i", "", K],
      // 3.95/4.05, 6.00/6.20 and 6.31/6.39 each use another NID again.
      [0x4823b9d9, sceKernelGetModel, "sceKernelGetModel", "i", "", K],
      [0x864ebfd7, sceKernelGetModel, "sceKernelGetModel", "i", "", K],
      [0x458a70b5, sceKernelGetModel, "sceKernelGetModel", "i", "", K],
      [0xa3b0b6bc, sceKernelGetModel, "sceKernelGetModel", "i", "", K],
      // The old NID (up to 3.xx), 5.xx's, and 6.60's.
      [0xf91fe6aa, sceKernelSetParamSfo, "sceKernelSetParamSfo", "i", "", K],
      [0xc2460dd5, sceKernelSetParamSfo, "sceKernelSetParamSfo", "i", "", K],
      [0x807179e7, sceKernelSetParamSfo, "sceKernelSetParamSfo", "i", "", K],
      // 6.60's NID. JS: without the version PPSSPP makes up for the PSX.
      [0xb4f00cb5, sceKernelGetCompiledSdkVersion, "sceKernelGetCompiledSdkVersion", "x", "", K],
      [0x8ae776af, SysMemForKernel_sceKernelMemset, "sceKernelMemset", "x", "xix", K],
      [0xc90b0992, sceKernelGetUIDcontrolBlock, "sceKernelGetUIDcontrolBlock", "i", "ix", K],
      // JS: only the PSX emulator of the PSP uses it.
      [0x310802a9, null, "SysMemForKernel_310802A9", "i", "x", K],
      [0xef29061c, SysMemForKernel_sceKernelGetGameInfo, "sceKernelGetGameInfo", "x", "", K],
      [0x22a114dc, sceKernelMemset32, "sceKernelMemset32", "x", "xxx", K],
    ])
  }

  // --- Core/HLE/sceHeap.cpp ---

  // Games ship the module of sceHeap themselves and run that one: this is only
  // for the rare game that imports it without carrying it.

  var PSP_HEAP_ATTR_HIGHMEM = 0x4000

  var sceHeap_list = {} // address: { size, address, fromtop, alloc }

  function sceHeap_get(addr) {
    return sceHeap_list[addr] || null
  }

  function __HeapInit() {
    sceHeap_list = {}
  }

  function __HeapShutdown() {
    sceHeap_list = {}
  }

  // The two that reallocate and Mallinfo are as in PPSSPP: not implemented.
  function sceHeapReallocHeapMemory() {
    ERROR_LOG("HLE", "UNIMPL sceHeapReallocHeapMemory")
    return 0
  }

  function sceHeapReallocHeapMemoryWithOption() {
    ERROR_LOG("HLE", "UNIMPL sceHeapReallocHeapMemoryWithOption")
    return 0
  }

  function sceHeapFreeHeapMemory(heapAddr, memAddr) {
    var heap = sceHeap_get(heapAddr)
    if (!heap) {
      return SCE_KERNEL_ERROR_INVALID_ID
    }
    // An invalid address will crash the PSP, but 0 is always returns success.
    if (memAddr === 0) {
      return 0
    }
    return heap.alloc.FreeExact(memAddr) ? 0 : SCE_KERNEL_ERROR_INVALID_POINTER
  }

  function sceHeapGetMallinfo() {
    ERROR_LOG("HLE", "UNIMPL sceHeapGetMallinfo")
    return 0
  }

  function sceHeapAllocHeapMemoryWithOption(heapAddr, memSize, paramsPtr) {
    var heap = sceHeap_get(heapAddr)
    var grain = 4
    var addr
    if (!heap) {
      return 0
    }
    // 0 is ignored.
    if (
      paramsPtr !== 0 &&
      (paramsPtr & 3) === 0 &&
      Memory_IsValidRange(paramsPtr, 8)
    ) {
      if (Memory_Read_U32(paramsPtr) >>> 0 < 8) {
        return 0
      }
      grain = Memory_Read_U32(paramsPtr + 4) >>> 0
    }

    // There's 8 bytes at the end of every block, reserved.
    if (memSize > 0xffffff00) {
      return 0
    }
    addr = heap.alloc.AllocAligned(memSize + 8, grain, grain, true)
    // This returns a pointer, so failure is null.
    return addr === -1 ? 0 : addr
  }

  function sceHeapGetTotalFreeSize(heapAddr) {
    var heap = sceHeap_get(heapAddr)
    var free
    if (!heap) {
      return SCE_KERNEL_ERROR_INVALID_ID
    }
    free = heap.alloc.GetTotalFreeBytes()
    // Every allocation requires an extra 8 bytes.
    return free >= 8 ? free - 8 : free
  }

  function sceHeapIsAllocatedHeapMemory(heapPtr, memPtr) {
    var heap
    if (!Memory_IsValidAddress(memPtr)) {
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }
    heap = sceHeap_get(heapPtr)
    // An invalid heap is fine, it's not a member of this heap one way or another.
    // Only an exact address matches.  Off by one crashes, and off by 4 says no.
    return heap && heap.alloc.GetBlockStartFromAddress(memPtr) === memPtr ? 1 : 0
  }

  function sceHeapDeleteHeap(heapAddr) {
    var heap = sceHeap_get(heapAddr)
    if (!heap) {
      return SCE_KERNEL_ERROR_INVALID_ID
    }
    delete sceHeap_list[heapAddr]
    userMemory.Free(heap.address)
    return 0
  }

  function sceHeapCreateHeap(name, heapSize, attr) {
    var fromtop = (attr & PSP_HEAP_ATTR_HIGHMEM) !== 0
    var addr
    var alloc
    if (name === null) {
      return 0
    }
    addr = userMemory.Alloc(
      ((heapSize + 3) & ~3) >>> 0,
      fromtop,
      "Heap/" + name
    )
    if (addr === -1) {
      return 0
    }

    // Some of the heap is reserved by the implementation (the first 128 bytes,
    // and 8 after each block.)
    alloc = new BlockAllocator(4)
    alloc.Init(addr + 128, userMemory.allocSize - 128, true)
    sceHeap_list[addr] = {
      size: userMemory.allocSize,
      address: addr,
      fromtop: fromtop,
      alloc: alloc,
    }
    return addr
  }

  function sceHeapAllocHeapMemory(heapAddr, memSize) {
    var heap = sceHeap_get(heapAddr)
    var addr
    if (!heap) {
      // Yes, not 0 (returns a pointer), but an error code.  Strange.
      return SCE_KERNEL_ERROR_INVALID_ID
    }
    // There's 8 bytes at the end of every block, reserved.
    if (memSize > 0xffffff00) {
      return 0
    }
    // Always goes down, regardless of whether the heap is high or low.
    addr = heap.alloc.Alloc(memSize + 8, true)
    return addr === -1 ? 0 : addr
  }

  function Register_sceHeap() {
    // prettier-ignore
    RegisterHLEModule("sceHeap", [
      [0x0e875980, sceHeapReallocHeapMemory, "sceHeapReallocHeapMemory", "i", "xxi"],
      [0x1c84b58d, sceHeapReallocHeapMemoryWithOption, "sceHeapReallocHeapMemoryWithOption", "i", "xxix"],
      [0x2abadc63, sceHeapFreeHeapMemory, "sceHeapFreeHeapMemory", "i", "xx"],
      [0x2a0c2009, sceHeapGetMallinfo, "sceHeapGetMallinfo", "i", "xx"],
      [0x2b7299d8, sceHeapAllocHeapMemoryWithOption, "sceHeapAllocHeapMemoryWithOption", "x", "xxx"],
      [0x4929b40d, sceHeapGetTotalFreeSize, "sceHeapGetTotalFreeSize", "i", "x"],
      [0x7012bbdd, sceHeapIsAllocatedHeapMemory, "sceHeapIsAllocatedHeapMemory", "i", "xx"],
      [0x70210b73, sceHeapDeleteHeap, "sceHeapDeleteHeap", "i", "x"],
      [0x7de281c2, sceHeapCreateHeap, "sceHeapCreateHeap", "i", "sxix"],
      [0xa8e102a0, sceHeapAllocHeapMemory, "sceHeapAllocHeapMemory", "x", "xx"],
    ])
  }
