  // Core/ELF/ElfReader.cpp, Core/ELF/PSPElfTypes.h and Core/Util/KL4E.cpp: the
  // programs and modules of the PSP, their relocations, and the compression of
  // some of them.
  var R_MIPS_NONE = 0
  var R_MIPS_16 = 1
  var R_MIPS_32 = 2
  var R_MIPS_REL32 = 3
  var R_MIPS_26 = 4
  var R_MIPS_HI16 = 5
  var R_MIPS_LO16 = 6
  var R_MIPS_GPREL16 = 7
  var R_MIPS_LITERAL = 8
  var R_MIPS_GOT16 = 9
  var R_MIPS_PC16 = 10
  var R_MIPS_CALL16 = 11
  var R_MIPS_GPREL32 = 12

  var ET_EXEC = 2
  var ET_PSP_PRX = 0xffa0

  var SHT_NULL = 0
  var SHT_NOBITS = 8
  var SHT_REL = 9
  var SHT_PSPREL = 0x700000a0
  var SHT_MIPS_ABIFLAGS = 0x7000002a

  var SHF_WRITE = 0x1
  var SHF_ALLOC = 0x2
  var SHF_EXECINSTR = 0x4
  var SHF_STRINGS = 0x20
  var SHF_MASKPROC = 0xf0000000

  var PT_LOAD = 1
  var PT_PSPREL1 = 0x700000a0
  var PT_PSPREL2 = 0x700000a1

  var PF_X = 1

  var ELF_EHDR_SIZE = 52
  var ELF_PHDR_SIZE = 32
  var ELF_SHDR_SIZE = 40
  var ELF_REL_SIZE = 8

  // In segmentVAddr, for a program header that is not PT_LOAD.
  var SEGMENT_NOT_LOADED = 0xffffffff

  // When set, LoadInto allocates from this partition.
  var g_elfAllocatorOverride = null

  // data is a Uint8Array with the whole file. The segments and sections are read
  // into objects, with the names of the C structs without their prefix.
  function ElfReader(data) {
    this.data = data
    this.view = new DataView(data.buffer, data.byteOffset, data.length)
    this.size = data.length
    this.header = null
    this.segments = []
    this.sections = []
    this.sectionAddrs = null
    this.segmentVAddr = []
    this.bRelocate = false
    this.entryPoint = 0
    this.totalSize = 0
    this.vaddr = 0
    this.firstSegAlign = 0
    this.relocBytesProcessed = 0
    this.loadError = ""
    if (this.size >= ELF_EHDR_SIZE) {
      this.header = {
        type: this.Read16(16),
        machine: this.Read16(18),
        entry: this.Read32(24),
        phoff: this.Read32(28),
        shoff: this.Read32(32),
        flags: this.Read32(36),
        phnum: this.Read16(44),
        shnum: this.Read16(48),
        shstrndx: this.Read16(50),
      }
    }
  }

  ElfReader.prototype.Read16 = function (offset) {
    return this.view.getUint16(offset, true)
  }

  ElfReader.prototype.Read32 = function (offset) {
    return this.view.getUint32(offset, true)
  }

  ElfReader.prototype.ReadHeaders = function () {
    var i
    var o
    for (i = 0; i < this.header.phnum; i++) {
      o = this.header.phoff + i * ELF_PHDR_SIZE
      this.segments.push({
        type: this.Read32(o),
        offset: this.Read32(o + 4),
        vaddr: this.Read32(o + 8),
        paddr: this.Read32(o + 12),
        filesz: this.Read32(o + 16),
        memsz: this.Read32(o + 20),
        flags: this.Read32(o + 24),
        align: this.Read32(o + 28),
      })
    }
    for (i = 0; i < this.header.shnum; i++) {
      o = this.header.shoff + i * ELF_SHDR_SIZE
      this.sections.push({
        name: this.Read32(o),
        type: this.Read32(o + 4),
        flags: this.Read32(o + 8),
        addr: this.Read32(o + 12),
        offset: this.Read32(o + 16),
        size: this.Read32(o + 20),
        info: this.Read32(o + 28),
      })
    }
  }

  ElfReader.prototype.GetEntryPoint = function () {
    return this.entryPoint
  }

  ElfReader.prototype.GetNumSegments = function () {
    return this.segments.length
  }

  ElfReader.prototype.GetNumSections = function () {
    return this.sections.length
  }

  ElfReader.prototype.GetSectionName = function (section) {
    var s = this.sections[section]
    var start
    var end
    if (s.type === SHT_NULL) {
      return null
    }
    start = this.GetSectionDataOffset(this.header.shstrndx)
    if (start === 0 || start >= this.size || start + s.name >= this.size) {
      return null
    }
    start += s.name
    end = start
    while (end < this.size && this.data[end]) {
      end++
    }
    // The name has to end before the file does.
    return end < this.size ? utf8Decode(this.data, start, end) : null
  }

  // 0 means that there is none.
  ElfReader.prototype.GetSectionDataOffset = function (section) {
    if (section < 0 || section >= this.sections.length) {
      return 0
    }
    if (this.sections[section].type === SHT_NOBITS) {
      return 0
    }
    return this.sections[section].offset
  }

  ElfReader.prototype.GetSectionAddr = function (section) {
    if (section < 0 || section >= this.sections.length || !this.sectionAddrs) {
      return 0
    }
    return this.sectionAddrs[section]
  }

  ElfReader.prototype.GetSectionSize = function (section) {
    if (section < 0 || section >= this.sections.length) {
      return 0
    }
    return this.sections[section].size
  }

  ElfReader.prototype.GetSegmentPaddr = function (segment) {
    return this.segments[segment].paddr
  }

  ElfReader.prototype.GetSegmentOffset = function (segment) {
    return this.segments[segment].offset
  }

  ElfReader.prototype.GetSegmentVaddr = function (segment) {
    return this.SegmentIsLoaded(segment) ? this.segmentVAddr[segment] : 0
  }

  // Whether it is one we loaded, so that relocations can refer to it.
  ElfReader.prototype.SegmentIsLoaded = function (segment) {
    return (
      segment >= 0 &&
      segment < this.segmentVAddr.length &&
      this.segmentVAddr[segment] !== SEGMENT_NOT_LOADED
    )
  }

  ElfReader.prototype.GetSegmentDataSize = function (segment) {
    return this.segments[segment].filesz
  }

  ElfReader.prototype.GetSegmentMemSize = function (segment) {
    return this.segments[segment].memsz
  }

  ElfReader.prototype.GetFirstSegmentAlign = function () {
    return this.firstSegAlign
  }

  ElfReader.prototype.DidRelocate = function () {
    return this.bRelocate
  }

  ElfReader.prototype.GetVaddr = function () {
    return this.vaddr
  }

  ElfReader.prototype.GetTotalSize = function () {
    return this.totalSize
  }

  ElfReader.prototype.LoadError = function () {
    return this.loadError
  }

  // Several relocation tables may point at the same data: capped at the size of
  // the file, to keep the work linear.
  ElfReader.prototype.ConsumeRelocBudget = function (bytes) {
    this.relocBytesProcessed += bytes
    if (this.relocBytesProcessed > this.size) {
      ERROR_LOG("Loader", "ELF: More relocation data than the file holds")
      return false
    }
    return true
  }

  // The relocations of 8 bytes, r_offset and r_info, at an offset of the file.
  ElfReader.prototype.LoadRelocations = function (relsOffset, numRelocs) {
    var offsets
    var infos
    var relocOps
    var valid
    var nextLo
    var vaddrs = this.segmentVAddr
    var numErrors = 0
    var r
    var t
    var info
    var addr
    var type
    var readwrite
    var relative
    var relocateTo
    var op
    var cur
    var hi
    if (numRelocs <= 0) {
      return true
    }
    if (!this.ConsumeRelocBudget(numRelocs * ELF_REL_SIZE)) {
      return false
    }
    offsets = new Uint32Array(numRelocs)
    infos = new Uint32Array(numRelocs)
    relocOps = new Int32Array(numRelocs)
    valid = new Uint8Array(numRelocs)
    for (r = 0; r < numRelocs; r++) {
      offsets[r] = this.Read32(relsOffset + r * ELF_REL_SIZE)
      infos[r] = this.Read32(relsOffset + r * ELF_REL_SIZE + 4)
    }

    // A HI16 pairs with the next relocation that can serve as its LO16, skipping
    // other HI16s: they are all found in one backward pass. The PSP seems to take
    // any that is not a HI16, but only R_MIPS_16 was seen (MotorStorm: Arctic
    // Edge).
    nextLo = new Int32Array(numRelocs + 1)
    nextLo[numRelocs] = -1
    for (t = numRelocs - 1; t >= 0; t--) {
      type = infos[t] & 0xf
      readwrite = (infos[t] >>> 8) & 0xff
      nextLo[t] = nextLo[t + 1]
      if (
        (type === R_MIPS_LO16 || type === R_MIPS_16) &&
        this.SegmentIsLoaded(readwrite) &&
        Memory_IsValidAddress(offsets[t] + vaddrs[readwrite])
      ) {
        nextLo[t] = t
      }
    }

    for (r = 0; r < numRelocs; r++) {
      type = infos[r] & 0xf
      // R_MIPS_NONE changes nothing, so its address does not matter (Ultraman
      // Fighting Evolution 0).
      if (type === R_MIPS_NONE) {
        continue
      }
      // Often: 0 = code, 1 = data.
      readwrite = (infos[r] >>> 8) & 0xff
      if (!this.SegmentIsLoaded(readwrite)) {
        if (numErrors < 10) {
          ERROR_LOG("Loader", "Relocation against bad segment %d", readwrite)
        }
        numErrors++
        continue
      }
      addr = (offsets[r] + vaddrs[readwrite]) >>> 0
      if (
        ((addr & 3) !== 0 && type !== R_MIPS_32) ||
        !Memory_IsValidRange(addr, 4)
      ) {
        if (numErrors < 10) {
          WARN_LOG("Loader", "Suspicious address %08x, type %d", addr, type)
        }
        numErrors++
        continue
      }
      offsets[r] = addr
      valid[r] = 1
      relocOps[r] = elf_read32(addr)
    }

    for (r = 0; r < numRelocs; r++) {
      if (!valid[r]) {
        continue
      }
      info = infos[r]
      addr = offsets[r]
      type = info & 0xf
      relative = (info >>> 16) & 0xff
      op = relocOps[r]
      relocateTo = this.SegmentIsLoaded(relative) ? vaddrs[relative] : 0
      switch (type) {
        case R_MIPS_32:
          op = (op + relocateTo) | 0
          break
        case R_MIPS_26: // j, jal
          op =
            (op & 0xfc000000) |
            (((op & 0x03ffffff) + (relocateTo >>> 2)) & 0x03ffffff)
          break
        case R_MIPS_HI16: // the lui of a lui and addiu
          t = nextLo[r + 1]
          if (t < 0) {
            // The instruction is left alone, better than a wrong guess.
            ERROR_LOG("Loader", "R_MIPS_HI16 without R_MIPS_LO16 at %08x", addr)
            break
          }
          cur =
            (((op & 0xffff) << 16) + ((relocOps[t] << 16) >> 16) + relocateTo) |
            0
          hi = (cur - ((cur << 16) >> 16)) >>> 16
          op = (op & 0xffff0000) | hi
          break
        case R_MIPS_LO16: // the addiu
        case R_MIPS_16:
          op = (op & 0xffff0000) | (((op & 0xffff) + relocateTo) & 0xffff)
          break
        case R_MIPS_GPREL16:
          break
        default:
          ERROR_LOG("Loader", "Unknown relocation %d at %08x", type, addr)
          break
      }
      elf_write32(op, addr)
    }
    if (numErrors) {
      WARN_LOG("Loader", "%d bad relocations found", numErrors)
    }
    return numErrors === 0
  }

  // Words that may be misaligned.
  function elf_read32(addr) {
    var o
    if ((addr & 3) === 0) {
      return Memory_Read_U32(addr)
    }
    o = Memory_Offset(addr)
    return (
      HEAPU8[o] |
      (HEAPU8[o + 1] << 8) |
      (HEAPU8[o + 2] << 16) |
      (HEAPU8[o + 3] << 24)
    )
  }

  function elf_write32(v, addr) {
    var o
    if ((addr & 3) === 0) {
      Memory_Write_U32(v, addr)
      return
    }
    o = Memory_Offset(addr)
    HEAPU8[o] = v
    HEAPU8[o + 1] = v >>> 8
    HEAPU8[o + 2] = v >>> 16
    HEAPU8[o + 3] = v >>> 24
  }

  // The compressed relocations of the segments of type 0x700000A1. Each command
  // has 16 bits: flag, segment and type, and may be followed by an offset and by
  // the low half of the address.
  //
  // flash0:/kd/loadcore.prx and sysmem.prx have another table of types: they are
  // not loaded here.
  ElfReader.prototype.LoadRelocations2 = function (relSeg) {
    var ph = this.segments[relSeg]
    var data = this.data
    var buf = ph.offset
    var end = buf + ph.filesz
    var flagBits
    var typeBits
    var segBits = 1
    var flagTable
    var flagTableSize
    var typeTable
    var typeTableSize
    var cmd
    var flag
    var seg
    var type
    var offSeg = 0
    var addrSeg
    var relBase = 0
    var relOffset
    var relocateTo
    var lastType = -1
    var lo16 = 0
    var op
    var addr
    var errors = 0
    if (buf >= this.size || end > this.size) {
      ERROR_LOG("Loader", "Rel2 segment extends past the end of the file")
      return
    }
    if (!this.ConsumeRelocBudget(ph.filesz) || end - buf < 5) {
      return
    }

    flagBits = data[buf + 2]
    typeBits = data[buf + 3]
    while (1 << segBits < relSeg) {
      segBits += 1
    }
    if (flagBits + segBits + typeBits > 16) {
      ERROR_LOG("Loader", "Rel2: bad field sizes")
      return
    }
    buf += 4

    // Both tables start with their own size.
    flagTable = buf
    flagTableSize = data[buf]
    buf += flagTableSize
    if (buf >= end) {
      return
    }
    typeTable = buf
    typeTableSize = data[buf]
    buf += typeTableSize

    while (buf < end) {
      if (end - buf < 2) {
        return
      }
      cmd = data[buf] | (data[buf + 1] << 8)
      buf += 2

      flag = cmd & ((1 << flagBits) - 1)
      seg = (cmd >> flagBits) & ((1 << segBits) - 1)
      type = (cmd >> (flagBits + segBits)) & ((1 << typeBits) - 1)
      if (flag >= flagTableSize || type >= typeTableSize) {
        ERROR_LOG("Loader", "Rel2: flag %d or type %d out of range", flag, type)
        return
      }
      flag = data[flagTable + flag]
      type = data[typeTable + type]

      if ((flag & 0x01) === 0) {
        // A new base.
        offSeg = seg
        if ((flag & 0x06) === 0) {
          relBase = cmd >> (segBits + flagBits)
        } else if ((flag & 0x06) === 4) {
          if (end - buf < 4) {
            return
          }
          relBase = this.view.getInt32(buf, true)
          buf += 4
        } else {
          ERROR_LOG("Loader", "Rel2: invalid size flag %x", flag)
          relBase = 0
        }
        continue
      }

      addrSeg = seg
      if (!this.SegmentIsLoaded(addrSeg)) {
        if (errors++ === 0) {
          ERROR_LOG("Loader", "Rel2: segment %d is not loaded", addrSeg)
        }
        continue
      }
      relocateTo = this.segmentVAddr[addrSeg]
      if (!Memory_IsValidAddress(relocateTo)) {
        ERROR_LOG("Loader", "Rel2: bad address to relocate to %08x", relocateTo)
        continue
      }

      if ((flag & 0x06) === 0x00) {
        relBase += ((cmd << 16) >> 16) >> (typeBits + segBits + flagBits)
      } else if ((flag & 0x06) === 0x02) {
        if (end - buf < 2) {
          return
        }
        relOffset = ((cmd << 16) >> 16) >> (typeBits + segBits + flagBits)
        relBase += (relOffset << 16) | data[buf] | (data[buf + 1] << 8)
        buf += 2
      } else if ((flag & 0x06) === 0x04) {
        if (end - buf < 4) {
          return
        }
        relBase = this.view.getInt32(buf, true)
        buf += 4
      } else {
        ERROR_LOG("Loader", "Rel2: invalid relocation size flag %x", flag)
      }
      relBase = relBase | 0

      if (!this.SegmentIsLoaded(offSeg)) {
        if (errors++ === 0) {
          ERROR_LOG("Loader", "Rel2: segment %d is not loaded", offSeg)
        }
        continue
      }
      relOffset = (relBase + this.segmentVAddr[offSeg]) >>> 0
      if (!Memory_IsValid4AlignedAddress(relOffset)) {
        ERROR_LOG("Loader", "Rel2: bad offset %08x", relOffset)
        continue
      }

      if ((flag & 0x38) === 0x00) {
        lo16 = 0
      } else if ((flag & 0x38) === 0x08) {
        // Uses again the lo16 of the previous command, if it was a HI16: a pair
        // of luis, on both sides of a branch, that share one addiu.
        if (lastType !== 0x04) {
          lo16 = 0
        }
      } else if ((flag & 0x38) === 0x10) {
        if (end - buf < 2) {
          return
        }
        lo16 = ((data[buf] | (data[buf + 1] << 8)) << 16) >> 16
        buf += 2
      } else {
        ERROR_LOG("Loader", "Rel2: invalid lo16 type %x", flag)
      }

      op = Memory_Read_U32(relOffset)
      switch (type) {
        case 0: // R_MIPS_NONE: only clears lastType
          break
        case 2: // R_MIPS_32
          op = (op + relocateTo) | 0
          break
        case 3: // R_MIPS_26
        case 6: // R_MIPS_J26
        case 7: // R_MIPS_JAL26
          op =
            (op & 0xfc000000) |
            (((op & 0x03ffffff) + (relocateTo >>> 2)) & 0x03ffffff)
          if (type === 6) {
            op = (op & 0x03ffffff) | 0x08000000
          } else if (type === 7) {
            op = (op & 0x03ffffff) | 0x0c000000
          }
          break
        case 4: // R_MIPS_HI16
          addr = ((op << 16) + lo16 + relocateTo) | 0
          if (addr & 0x8000) {
            addr = (addr + 0x00010000) | 0
          }
          op = (op & 0xffff0000) | (addr >>> 16)
          break
        case 1:
        case 5: // R_MIPS_LO16
          op = (op & 0xffff0000) | (((op & 0xffff) + relocateTo) & 0xffff)
          break
        default:
          ERROR_LOG("Loader", "Rel2: unexpected relocation type %x", type)
          break
      }
      Memory_Write_U32(op, relOffset)
      lastType = type
    }
  }

  // Puts the program in memory and does its relocations. Returns 0 or an error.
  ElfReader.prototype.LoadInto = function (loadAddress, fromTop) {
    var data = this.data
    var header = this.header
    var modInfo = -1
    var kernelModule
    var modName = "ELF"
    var totalStart = 0xffffffff
    var totalEnd = 0
    var numLoadSegments = 0
    var baseAddress
    var memblock
    var align
    var exportsLibraries
    var phdrEnd
    var shdrEnd
    var i
    var p
    var s
    var n
    if (!header) {
      ERROR_LOG("Loader", "Truncated ELF header, %d bytes", this.size)
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }
    if (this.Read32(0) !== 0x464c457f) {
      return SCE_KERNEL_ERROR_UNSUPPORTED_PRX_TYPE
    }
    // The class: 32 bits. 0 would hang a PSP, but it is let through.
    if (data[4] !== 1 && data[4] !== 0) {
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }
    // Little endian.
    if (data[5] !== 1) {
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }
    phdrEnd = header.phoff + ELF_PHDR_SIZE * header.phnum
    shdrEnd = header.shoff + ELF_SHDR_SIZE * header.shnum
    if (this.size < phdrEnd || this.size < shdrEnd) {
      this.loadError =
        "Truncated ELF: its headers end at " +
        Math.max(phdrEnd, shdrEnd) +
        " but only " +
        this.size +
        " bytes are available"
      ERROR_LOG("Loader", "%s", this.loadError)
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }
    this.ReadHeaders()
    for (i = 0; i < header.phnum; i++) {
      this.segmentVAddr.push(SEGMENT_NOT_LOADED)
    }

    this.bRelocate = header.type !== ET_EXEC

    // The module info tells whether it is of the kernel or of the user.
    for (i = 0; i < this.sections.length; i++) {
      if (
        this.GetSectionName(i) === ".rodata.sceModuleInfo" &&
        this.sections[i].offset + PSPMODULEINFO_SIZE <= this.size
      ) {
        modInfo = this.sections[i].offset
      }
    }
    if (modInfo < 0 && this.segments.length >= 1) {
      n = (this.segments[0].paddr & 0x7fffffff) >>> 0
      if (n + PSPMODULEINFO_SIZE <= this.size) {
        modInfo = n
      }
    }
    kernelModule = modInfo >= 0 && (this.Read16(modInfo) & 0x1000) !== 0

    // A PRX cut off where its relocation sections start (PMDVIS's kcall.prx). On
    // a PSP it loads unrelocated if syslib is its only export library, but with
    // another library the load never returns: that one is refused, with the
    // error PSPLink gave (modules/cutrel).
    exportsLibraries =
      modInfo >= 0 &&
      (this.Read32(modInfo + 40) - this.Read32(modInfo + 36)) >>> 0 > 16
    if (this.bRelocate && exportsLibraries) {
      for (i = 0; i < this.sections.length; i++) {
        s = this.sections[i]
        if (s.type === SHT_PSPREL && s.size !== 0 && s.offset >= this.size) {
          this.loadError = "A relocation section starts past the end of the file"
          ERROR_LOG("Loader", "%s", this.loadError)
          return SCE_KERNEL_ERROR_UNSUPPORTED_PRX_TYPE
        }
      }
    }
    if (modInfo >= 0) {
      n = modInfo + 4
      while (n < modInfo + 32 && data[n]) {
        n++
      }
      modName = "ELF/" + utf8Decode(data, modInfo + 4, n)
    }

    this.entryPoint = header.entry
    for (i = 0; i < this.segments.length; i++) {
      p = this.segments[i]
      if (p.type === PT_LOAD) {
        numLoadSegments++
        if (p.vaddr < totalStart) {
          totalStart = p.vaddr
          this.firstSegAlign = p.align
        }
        totalEnd = Math.max(totalEnd, (p.vaddr + p.memsz) >>> 0)
      }
    }
    if (numLoadSegments === 0) {
      ERROR_LOG("Loader", "ELF has no loadable segments")
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }
    this.totalSize = (totalEnd - totalStart) >>> 0

    // An address in the memory of the user wins over a kernel module.
    memblock =
      kernelModule && totalStart < PSP_GetUserMemoryBase()
        ? kernelMemory
        : userMemory
    memblock = g_elfAllocatorOverride || memblock

    if (!this.bRelocate) {
      // Already relocated: it goes where its first segment starts.
      this.vaddr = memblock.AllocAt(totalStart, this.totalSize, modName) >>> 0
    } else if (loadAddress) {
      this.vaddr =
        memblock.AllocAt(loadAddress + totalStart, this.totalSize, modName) >>> 0
    } else {
      // Where there is room, with the alignment that the first segment asks for:
      // CrossCraft Classic needs its 0x10000.
      align = this.firstSegAlign
      if (align > 1 && (align & (align - 1)) === 0) {
        this.vaddr =
          memblock.AllocAligned(this.totalSize, 1, align, fromTop, modName) >>> 0
      } else {
        this.vaddr = memblock.Alloc(this.totalSize, fromTop, modName) >>> 0
      }
      // The allocator rounds the size up.
      if (this.vaddr !== 0xffffffff) {
        this.totalSize = memblock.allocSize
      }
    }
    if (this.vaddr === 0xffffffff) {
      ERROR_LOG("Loader", "Failed to allocate memory for the ELF")
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }
    if (this.bRelocate && this.entryPoint !== 0xffffffff) {
      this.entryPoint = (this.entryPoint + this.vaddr) >>> 0
    }

    // First, the bytes.
    baseAddress = this.bRelocate ? this.vaddr : 0
    for (i = 0; i < this.segments.length; i++) {
      p = this.segments[i]
      if (p.type !== PT_LOAD) {
        continue
      }
      this.segmentVAddr[i] = (baseAddress + p.vaddr) >>> 0
      if (p.offset >= this.size || p.filesz + p.offset > this.size) {
        ERROR_LOG("Loader", "Segment %d reads outside of the file", i)
        continue
      }
      if (p.filesz > p.memsz) {
        ERROR_LOG("Loader", "Segment %d: more bytes in the file than memory", i)
        continue
      }
      if (!Memory_IsValidRange(this.segmentVAddr[i], p.memsz)) {
        ERROR_LOG("Loader", "Bad ELF segment at %08x", this.segmentVAddr[i])
        continue
      }
      Memory_Memset(this.segmentVAddr[i] + p.filesz, 0, p.memsz - p.filesz)
      Memory_MemcpyFrom(
        this.segmentVAddr[i],
        data.subarray(p.offset, p.offset + p.filesz)
      )
    }

    this.sectionAddrs = []
    for (i = 0; i < this.sections.length; i++) {
      this.sectionAddrs.push((this.sections[i].addr + baseAddress) >>> 0)
    }

    // Then, the relocations.
    for (i = 0; i < this.sections.length; i++) {
      s = this.sections[i]
      if (s.type !== SHT_PSPREL) {
        // SHT_REL is of what is not loaded, such as the debug sections.
        continue
      }
      if (s.info >= this.sections.length) {
        WARN_LOG("Loader", "Ignoring the relocation section %d", i)
        continue
      }
      if (!(this.sections[s.info].flags & SHF_ALLOC)) {
        continue
      }
      n = Math.floor(s.size / ELF_REL_SIZE)
      if (
        s.offset === 0 ||
        s.offset >= this.size ||
        s.offset + n * ELF_REL_SIZE > this.size ||
        !this.LoadRelocations(s.offset, n)
      ) {
        WARN_LOG("Loader", "LoadInto: relocations failed, trying anyway")
      }
    }

    // The relocations of the segments (a few games use them).
    if (this.sections.length === 0) {
      for (i = 0; i < this.segments.length; i++) {
        p = this.segments[i]
        if (p.type === PT_PSPREL1) {
          n = Math.floor(p.filesz / ELF_REL_SIZE)
          if (
            p.offset >= this.size ||
            p.offset + p.filesz > this.size ||
            !this.LoadRelocations(p.offset, n)
          ) {
            ERROR_LOG("Loader", "LoadInto: relocations failed, trying anyway")
          }
        } else if (p.type === PT_PSPREL2) {
          this.LoadRelocations2(i)
        }
      }
    }
    return SCE_KERNEL_ERROR_OK
  }

  // -1 when there is none.
  ElfReader.prototype.GetSectionByName = function (name) {
    var i
    for (i = 0; i < this.sections.length; i++) {
      if (this.GetSectionName(i) === name) {
        return i
      }
    }
    return -1
  }

  ElfReader.prototype.GetTotalTextSize = function () {
    var total = 0
    var i
    var s
    for (i = 0; i < this.sections.length; i++) {
      s = this.sections[i]
      // The firmware does not count the .MIPS.abiflags of the newer toolchains
      // (modules/selfunload).
      if (s.type === SHT_MIPS_ABIFLAGS) {
        continue
      }
      if (
        !(s.flags & SHF_WRITE) &&
        s.flags & SHF_ALLOC &&
        !(s.flags & SHF_STRINGS)
      ) {
        total += s.size
      }
    }
    return total
  }

  ElfReader.prototype.GetTotalTextSizeFromSeg = function () {
    var total = 0
    var i
    for (i = 0; i < this.segments.length; i++) {
      if (this.segments[i].flags & PF_X) {
        total += this.segments[i].filesz
      }
    }
    return total
  }

  ElfReader.prototype.GetTotalDataSize = function () {
    var total = 0
    var i
    var f
    for (i = 0; i < this.sections.length; i++) {
      f = this.sections[i].flags
      if (f & SHF_WRITE && f & SHF_ALLOC && !(f & SHF_MASKPROC)) {
        total += this.sections[i].size
      }
    }
    return total
  }

  ElfReader.prototype.GetTotalSectionSizeByPrefix = function (prefix) {
    var total = 0
    var i
    var name
    for (i = 0; i < this.sections.length; i++) {
      name = this.GetSectionName(i)
      if (name && name.slice(0, prefix.length) === prefix) {
        total += this.sections[i].size
      }
    }
    return total
  }

  ElfReader.prototype.GetCodeSections = function () {
    var ids = []
    var i
    for (i = 0; i < this.sections.length; i++) {
      if (
        (this.sections[i].flags & (SHF_ALLOC | SHF_EXECINSTR)) ===
        (SHF_ALLOC | SHF_EXECINSTR)
      ) {
        ids.push(i)
      }
    }
    return ids
  }

  // KL4E and KL3E: LZ77 with an adaptive binary arithmetic coder, the other
  // compression of a ~PSP module besides gzip. Both differ in one constant.
  var kl4e_in = null
  var kl4e_pos = 0
  var kl4e_end = 0
  var kl4e_range = 0
  var kl4e_code = 0
  var kl4e_overrun = false

  function IsKL4EMagic(data) {
    return (
      data.length >= 4 &&
      data[0] === 0x4b &&
      data[1] === 0x4c &&
      (data[2] === 0x34 || data[2] === 0x33) &&
      data[3] === 0x45
    )
  }

  function kl4e_nextByte() {
    if (kl4e_pos >= kl4e_end) {
      // The stream ends by itself: a file cut off would be read forever.
      kl4e_overrun = true
      return 0
    }
    return kl4e_in[kl4e_pos++]
  }

  // One bit with the probability probs[i], which adapts.
  function kl4e_readBit(probs, i, decay, bonus) {
    var bound
    var p = probs[i]
    var decayed = p - (p >> decay)
    if (kl4e_range >>> 24 === 0) {
      // The bound uses the range from before the shift.
      kl4e_code = ((kl4e_code << 8) + kl4e_nextByte()) >>> 0
      bound = (kl4e_range * p) >>> 0
      kl4e_range = (kl4e_range << 8) >>> 0
    } else {
      bound = ((kl4e_range >>> 8) * p) >>> 0
    }
    if (kl4e_code >= bound) {
      kl4e_code = (kl4e_code - bound) >>> 0
      kl4e_range = (kl4e_range - bound) >>> 0
      probs[i] = decayed
      return 0
    }
    kl4e_range = bound
    probs[i] = decayed + bonus
    return 1
  }

  function kl4e_uniform() {
    if (kl4e_code >= kl4e_range) {
      kl4e_code = (kl4e_code - kl4e_range) >>> 0
      return 0
    }
    return 1
  }

  function kl4e_readBitUniform() {
    if (kl4e_range >>> 24 === 0) {
      kl4e_code = ((kl4e_code << 8) + kl4e_nextByte()) >>> 0
      kl4e_range = (kl4e_range << 7) >>> 0
    } else {
      kl4e_range = kl4e_range >>> 1
    }
    return kl4e_uniform()
  }

  // Without looking whether it needs a byte: right after a read that did.
  function kl4e_readBitUniformNoNorm() {
    kl4e_range = kl4e_range >>> 1
    return kl4e_uniform()
  }

  function kl4e_readLiteral(litProbs, outPos, prevByte, shift) {
    var ctx = ((outPos & 7) << 8) | (prevByte & 0xff)
    var probs = ((ctx >> shift) & 7) * 255 - 1
    var acc = 1
    while (acc < 0x100) {
      acc = (acc << 1) | kl4e_readBit(litProbs, probs + acc, 3, 31)
    }
    return acc & 0xff
  }

  // data starts with the magic. Returns the bytes written to out, or an error.
  function DecompressKL4E(out, data) {
    var outSize = out.length
    var isKL3E = data[2] === 0x33
    var flags = data[4]
    var headerWord
    var seed
    var shift
    var litProbs
    var countBitsProbs
    var countProbs
    var distBitsProbs
    var distProbs
    var powLimitLong = isKL3E ? 128 : 256
    var outPos = 0
    var prevByte = 0
    var countBitsIdx = 0
    var copyCount
    var copyCountBits
    var powLimit
    var distBase
    var probs
    var copyDist
    var distanceIsZero
    var curPow
    var copyDistBits
    var probIndex
    var readBits
    var copyLen
    var i
    if (outSize <= 0 || data.length < 9) {
      return SCE_KERNEL_ERROR_INVALID_FORMAT
    }
    headerWord =
      ((data[5] << 24) | (data[6] << 16) | (data[7] << 8) | data[8]) >>> 0
    if (flags & 0x80) {
      // Stored: the word is the length.
      if (headerWord >= outSize) {
        return SCE_KERNEL_ERROR_INVALID_SIZE
      }
      if (9 + headerWord > data.length) {
        return SCE_KERNEL_ERROR_INVALID_FORMAT
      }
      out.set(data.subarray(9, 9 + headerWord))
      return headerWord
    }

    seed = 0x80 - (((flags >> 3) & 3) << 4)
    shift = flags & 7
    litProbs = fillArray(new Uint8Array(2040), seed)
    countBitsProbs = fillArray(new Uint8Array(64), seed)
    countProbs = fillArray(new Uint8Array(256), seed)
    distBitsProbs = fillArray(new Uint8Array(304), seed)
    distProbs = fillArray(new Uint8Array(144), seed)

    kl4e_in = data
    kl4e_pos = 9
    kl4e_end = data.length
    kl4e_range = 0xffffffff
    kl4e_code = headerWord
    kl4e_overrun = false

    // The first literal has no flag bit before it.
    prevByte = kl4e_readLiteral(litProbs, outPos, prevByte, shift)
    out[0] = prevByte

    while (true) {
      outPos++
      if (kl4e_overrun) {
        return SCE_KERNEL_ERROR_INVALID_FORMAT
      }
      if (kl4e_readBit(countBitsProbs, countBitsIdx, 4, 15) === 0) {
        // A literal.
        countBitsIdx = countBitsIdx > 0 ? countBitsIdx - 1 : 0
        if (outPos >= outSize) {
          return SCE_KERNEL_ERROR_INVALID_SIZE
        }
        prevByte = kl4e_readLiteral(litProbs, outPos, prevByte, shift)
        out[outPos] = prevByte
        continue
      }

      // A match. First, how many bits the length uses, in unary.
      copyCount = 1
      copyCountBits = -1
      while (copyCountBits < 6) {
        countBitsIdx += 8
        if (countBitsIdx >= 64) {
          return SCE_KERNEL_ERROR_INVALID_FORMAT
        }
        if (!kl4e_readBit(countBitsProbs, countBitsIdx, 4, 15)) {
          break
        }
        copyCountBits++
      }

      powLimit = 64
      distBase = copyCountBits
      if (copyCountBits >= 0) {
        probs =
          (copyCountBits << 5) |
          (((outPos & 3) << (copyCountBits + 3)) & 0x18) |
          (countBitsIdx & 7)
        if (copyCountBits >= 3) {
          copyCount = 2 + kl4e_readBit(countProbs, probs + 24, 3, 31)
          if (copyCountBits > 3) {
            copyCount =
              (copyCount << 1) | kl4e_readBit(countProbs, probs + 24, 3, 31)
            if (copyCountBits > 4) {
              copyCount = (copyCount << 1) | kl4e_readBitUniform()
            }
            for (i = 5; i < copyCountBits; i++) {
              copyCount = (copyCount << 1) | kl4e_readBitUniformNoNorm()
            }
          }
        }
        copyCount <<= 1
        if (kl4e_readBit(countProbs, probs, 3, 31)) {
          copyCount |= 1
          if (copyCountBits <= 0) {
            powLimit = powLimitLong
            distBase = 56 + copyCountBits
          }
        }
        if (copyCountBits > 0) {
          copyCount =
            (copyCount << 1) | kl4e_readBit(countProbs, probs + 8, 3, 31)
          if (copyCountBits !== 1) {
            copyCount <<= 1
            if (kl4e_readBit(countProbs, probs + 16, 3, 31)) {
              copyCount++
              // The end of the stream.
              if (copyCount === 0xff) {
                return outPos
              }
            }
          }
          powLimit = powLimitLong
          distBase = 56 + copyCountBits
        }
      }

      // How many bits the distance uses.
      copyDist = 0
      distanceIsZero = false
      curPow = 8
      copyDistBits = 0
      while (true) {
        probIndex = distBase + curPow - 7
        if (probIndex < 0 || probIndex >= 304) {
          return SCE_KERNEL_ERROR_INVALID_FORMAT
        }
        curPow <<= 1
        copyDistBits = curPow - powLimit
        if (!kl4e_readBit(distBitsProbs, probIndex, 3, 31)) {
          if (copyDistBits >= 0) {
            if (copyDistBits !== 0) {
              copyDistBits -= 8
              break
            }
            distanceIsZero = true
            break
          }
        } else {
          curPow += 8
          if (copyDistBits >= 0) {
            break
          }
        }
      }

      if (!distanceIsZero) {
        if (copyDistBits < 0 || copyDistBits + 3 >= 144) {
          return SCE_KERNEL_ERROR_INVALID_FORMAT
        }
        probs = copyDistBits
        readBits = copyDistBits >> 3
        if (readBits < 3) {
          copyDist = 1
        } else {
          copyDist = 2 + kl4e_readBit(distProbs, probs + 3, 3, 31)
          if (readBits > 3) {
            copyDist =
              (copyDist << 1) | kl4e_readBit(distProbs, probs + 3, 3, 31)
            if (readBits > 4) {
              copyDist = (copyDist << 1) | kl4e_readBitUniform()
              readBits--
            }
            while (readBits > 4) {
              copyDist = (copyDist << 1) + kl4e_readBitUniformNoNorm()
              readBits--
            }
          }
        }
        copyDist <<= 1
        if (kl4e_readBit(distProbs, probs, 3, 31)) {
          if (readBits > 0) {
            copyDist++
          }
        } else if (readBits <= 0) {
          copyDist--
        }
        if (readBits > 0) {
          copyDist <<= 1
          if (kl4e_readBit(distProbs, probs + 1, 3, 31)) {
            if (readBits !== 1) {
              copyDist++
            }
          } else if (readBits === 1) {
            copyDist--
          }
          if (readBits !== 1) {
            copyDist <<= 1
            if (!kl4e_readBit(distProbs, probs + 2, 3, 31)) {
              copyDist--
            }
          }
        }
        if (copyDist >>> 0 >= outPos) {
          return SCE_KERNEL_ERROR_INVALID_FORMAT
        }
      }

      copyLen = copyCount + 1
      if (copyLen > outSize - outPos) {
        return SCE_KERNEL_ERROR_INVALID_SIZE
      }
      for (i = 0; i < copyLen; i++) {
        out[outPos + i] = out[outPos + i - copyDist - 1]
      }
      prevByte = out[outPos + copyCount]
      outPos += copyCount
      countBitsIdx = 6 + (outPos & 1)
    }
  }
