  // Core/FileSystems/BlockDevices.cpp, tlzrc.cpp and ISOFileSystem.cpp: the disc
  // images (ISO, CSO, ZSO and the encrypted ones of PBP files) and their files.
  //
  // JS: the image is in memory, so the devices read from any byte on and copy
  // once, from the image to the memory of the PSP. Left out: CHD, and the images
  // that hold the two layers of a disc as files (UDFFileBlockDevice and
  // ISOContainerFileBlockDevice).

  var ISO_SECTOR = 2048

  // ReadBytes(position, size, pointer, offset) fills size bytes, with zeros
  // where the image has nothing; false if some of them could not be read.
  // pointer: an address of the PSP or a Uint8Array.
  function BlockDevice() {}

  BlockDevice.prototype = {
    ReadBlock: function (blockNumber, pointer) {
      return this.ReadBytes(blockNumber * ISO_SECTOR, ISO_SECTOR, pointer, 0)
    },
    ReadBlocks: function (minBlock, count, pointer) {
      if (count <= 0) {
        return true
      }
      return this.ReadBytes(
        minBlock * ISO_SECTOR,
        count * ISO_SECTOR,
        pointer,
        0
      )
    },
    GetBlockSize: function () {
      return ISO_SECTOR
    },
    GetNumBlocks: function () {
      return this.numBlocks
    },
    GetUncompressedSize: function () {
      return this.numBlocks * ISO_SECTOR
    },
    IsDisc: function () {
      return true
    },
    NotifyReadError: function (reason) {
      if (!this.reportedError) {
        this.reportedError = true
        ERROR_LOG("Loader", "Error reading the disc image: %s", reason)
        Core_Warning(
          "The file of this game is incomplete or damaged: it may not work. " +
            "Its download or copy may have stopped before the end."
        )
      }
    },
  }

  function iso_extend(constructor, methods) {
    var proto = new BlockDevice()
    var k
    for (k in methods) {
      if (Object.prototype.hasOwnProperty.call(methods, k)) {
        proto[k] = methods[k]
      }
    }
    constructor.prototype = proto
  }

  var iso_zeros = new Uint8Array(ISO_SECTOR)

  function iso_putZeros(pointer, offset, size) {
    var n
    while (size > 0) {
      n = Math.min(size, ISO_SECTOR)
      fs_put(pointer, offset, iso_zeros.subarray(0, n))
      offset += n
      size -= n
    }
  }

  function iso_u16(a, o) {
    return a[o] | (a[o + 1] << 8)
  }

  function iso_u32(a, o) {
    return (
      (a[o] | (a[o + 1] << 8) | (a[o + 2] << 16) | (a[o + 3] << 24)) >>> 0
    )
  }

  // fileLoader is that of core.js: View(position, size) gives the bytes of the
  // file without copying them. Throws an Error if the image can't be used.
  function ConstructBlockDevice(fileLoader) {
    var head
    var magic
    if (fileLoader.FileSize() < 8) {
      throw new Error("The file is too small to be a game.")
    }
    head = fileLoader.View(0, 8)
    magic = String.fromCharCode(head[0], head[1], head[2], head[3])
    if (magic === "CISO" || magic === "ZISO") {
      return new CISOFileBlockDevice(fileLoader, magic === "ZISO")
    }
    if (magic === "\0PBP") {
      return new NPDRMDemoBlockDevice(fileLoader)
    }
    if (magic === "MCom") {
      throw new Error(
        "CHD images can not be played: convert the game to ISO or CSO."
      )
    }
    return new FileBlockDevice(fileLoader)
  }

  // --- ISO ---

  function FileBlockDevice(fileLoader) {
    this.fileLoader = fileLoader
    this.filesize = fileLoader.FileSize()
    this.numBlocks = Math.floor(this.filesize / ISO_SECTOR)
  }

  iso_extend(FileBlockDevice, {
    GetUncompressedSize: function () {
      return this.filesize
    },
    ReadBytes: function (position, size, pointer, offset) {
      var bytes = this.fileLoader.View(position, size)
      fs_put(pointer, offset, bytes)
      if (bytes.length < size) {
        DEBUG_LOG("FileSystem", "Could not read %d bytes", size)
        iso_putZeros(pointer, offset + bytes.length, size - bytes.length)
        return false
      }
      return true
    },
  })

  // --- CSO and ZSO ---

  var CSO_MAX_FRAME_SIZE = 16 * 1024 * 1024
  // A dual-layer UMD holds 1.8 GB, so this is generous.
  var MAX_CSO_IMAGE_SIZE = 8 * 1024 * 1024 * 1024

  // The header, 24 bytes: magic, header size (most tools do not write it), 64
  // bits with the size of the data, size of a frame, version, shift of the index.
  function CISOFileBlockDevice(fileLoader, isZSO) {
    var name = isZSO ? "ZSO" : "CSO"
    var hdr = fileLoader.View(0, 24)
    var totalSize
    var indexBytes
    var lastIndexPos
    var i
    if (hdr.length < 24) {
      throw new Error("Invalid " + name + "!")
    }
    this.fileLoader = fileLoader
    this.isZSO = isZSO
    this.frameSize = iso_u32(hdr, 16)
    this.indexShift = hdr[21]
    totalSize = iso_u32(hdr, 8) + iso_u32(hdr, 12) * 4294967296
    if (hdr[20] > 1) {
      throw new Error(name + " version too high!")
    }
    if (
      this.frameSize < ISO_SECTOR ||
      this.frameSize > CSO_MAX_FRAME_SIZE ||
      (this.frameSize & (this.frameSize - 1)) !== 0
    ) {
      throw new Error(
        name + " block size " + this.frameSize + " unsupported."
      )
    }
    if (this.indexShift > 20) {
      throw new Error(
        name + " index alignment " + this.indexShift + " unsupported."
      )
    }
    if (totalSize > MAX_CSO_IMAGE_SIZE) {
      throw new Error("Invalid " + name + " header (image is too large).")
    }
    this.totalSize = totalSize
    this.numFrames = Math.ceil(totalSize / this.frameSize)
    this.numBlocks = Math.floor(totalSize / ISO_SECTOR)
    indexBytes = (this.numFrames + 1) * 4
    if (24 + indexBytes > fileLoader.FileSize()) {
      throw new Error(
        "Invalid " + name + " header (index table is truncated)."
      )
    }
    // Not a Uint32Array over the file: the index may not be aligned there.
    this.index = fileLoader.View(24, indexBytes)
    lastIndexPos = (iso_u32(this.index, this.numFrames * 4) & 0x7fffffff) >>> 0
    if (this.framePos(lastIndexPos) > fileLoader.FileSize()) {
      throw new Error(
        "The " + name + " file is incomplete: its download may have stopped."
      )
    }
    // Some modded CSOs have index entries that go backwards, in frames the game
    // never reads (#22921). The read functions return zeroes for such frames.
    for (i = 0; i < this.numFrames; i++) {
      if (
        (iso_u32(this.index, i * 4) & 0x7fffffff) >
        (iso_u32(this.index, i * 4 + 4) & 0x7fffffff)
      ) {
        WARN_LOG("Loader", "CSO index is not monotonic at entry %d", i)
        break
      }
    }
    // The last frame that was read in part.
    this.frame = new Uint8Array(this.frameSize)
    this.frameNumber = -1
    this.frameLength = 0
  }

  iso_extend(CISOFileBlockDevice, {
    framePos: function (indexPos) {
      return indexPos * Math.pow(2, this.indexShift)
    },

    // Puts a compressed frame in out from o on. Returns its size, -1 if it is
    // corrupt.
    decompress: function (frameNumber, out, o) {
      var pos = iso_u32(this.index, frameNumber * 4) & 0x7fffffff
      var next = iso_u32(this.index, frameNumber * 4 + 4) & 0x7fffffff
      var data
      var n
      if (next < pos) {
        this.NotifyReadError("CSO index is corrupt")
        return -1
      }
      data = this.fileLoader.View(
        this.framePos(pos),
        // A frame that does not get smaller is kept as it was.
        Math.min(
          this.framePos(next - pos),
          this.frameSize + Math.max(4096, this.framePos(1))
        )
      )
      n = this.isZSO
        ? lz4_decompressBlock(data, out, o, this.frameSize)
        : inflate(
            -MAX_WBITS,
            data,
            0,
            data.length,
            out,
            o,
            o + this.frameSize
          )
      if (n < 0) {
        this.NotifyReadError("CSO decompression failed")
      }
      return n
    },

    framePart: function (start, n) {
      return this.frame.subarray(
        Math.min(start, this.frameLength),
        Math.min(start + n, this.frameLength)
      )
    },

    ReadBytes: function (position, size, pointer, offset) {
      var ok = true
      var frameNumber
      var inFrame
      var n
      var got
      var start
      var view
      while (size > 0) {
        frameNumber = Math.floor(position / this.frameSize)
        inFrame = position % this.frameSize
        n = Math.min(size, this.frameSize - inFrame)
        got = -1
        view = null
        if (frameNumber >= this.numFrames) {
          ok = false
        } else if (this.index[frameNumber * 4 + 3] & 0x80) {
          // Not compressed: a view of the file.
          start = iso_u32(this.index, frameNumber * 4) & 0x7fffffff
          view = this.fileLoader.View(this.framePos(start) + inFrame, n)
        } else if (frameNumber === this.frameNumber) {
          view = this.framePart(inFrame, n)
        } else if (n === this.frameSize) {
          // A whole one goes straight to its place.
          start = typeof pointer === "number" ? Memory_Offset(pointer) : 0
          view = typeof pointer === "number" ? HEAPU8 : pointer
          got =
            start + offset + n <= view.length
              ? this.decompress(frameNumber, view, start + offset)
              : -1
          view = null
        } else {
          this.frameNumber = -1
          this.frameLength = this.decompress(frameNumber, this.frame, 0)
          if (this.frameLength >= 0) {
            this.frameNumber = frameNumber
            view = this.framePart(inFrame, n)
          }
        }
        if (view) {
          got = fs_put(pointer, offset, view)
        }
        if (got < n) {
          ok = ok && got >= 0
          got = Math.max(0, got)
          iso_putZeros(pointer, offset + got, n - got)
        }
        position += n
        offset += n
        size -= n
      }
      return ok
    },
  })

  // JS: ZSO is not in PPSSPP. It is a CSO whose frames are LZ4 blocks. There may
  // be some bytes of alignment after the block: it ends when size is reached.
  // Returns the size of what it put in out from o on, or -1.
  function lz4_decompressBlock(src, out, o, size) {
    var start = o
    var end = o + size
    var i = 0
    var token
    var n
    var b
    var from
    while (i < src.length && o < end) {
      token = src[i++]
      n = token >> 4
      if (n === 15) {
        do {
          b = src[i++]
          n += b
        } while (b === 255)
      }
      if (n) {
        n = Math.min(n, end - o, src.length - i)
        out.set(src.subarray(i, i + n), o)
        i += n
        o += n
      }
      if (o >= end || i + 1 >= src.length) {
        break
      }
      from = o - (src[i] | (src[i + 1] << 8))
      i += 2
      if (from < start || from === o) {
        return -1
      }
      n = token & 15
      if (n === 15) {
        do {
          b = src[i++]
          n += b
        } while (b === 255)
      }
      n = Math.min(n + 4, end - o)
      while (n--) {
        out[o++] = out[from++]
      }
    }
    return o - start
  }

  // --- The encrypted images of the PBP files of the PlayStation Store ---

  // Core/FileSystems/tlzrc.cpp: LZRC decoder, based on benhur's code, rewrite by
  // tpu. The probabilities are in one array, one table after the other.
  var LZRC_LITERAL = 0 // [8][256]
  var LZRC_DIST_BITS = 2048 // [8][51]
  var LZRC_DIST = 2456 // [44][8]
  var LZRC_MATCH = 2808 // [8][8]
  var LZRC_LEN = 2872 // [8][31]
  var lzrc_probs = new Uint8Array(3120)
  var lzrc_input = null
  var lzrc_inPtr = 0
  var lzrc_error = false
  var lzrc_range = 0
  var lzrc_code = 0

  function lzrc_getbyte() {
    if (lzrc_inPtr >= lzrc_input.length) {
      lzrc_error = true
      return 0
    }
    return lzrc_input[lzrc_inPtr++]
  }

  function lzrc_normalize() {
    if (lzrc_range < 0x01000000) {
      lzrc_range = (lzrc_range << 8) >>> 0
      lzrc_code = ((lzrc_code << 8) + lzrc_getbyte()) >>> 0
    }
  }

  // Decode a bit
  function lzrc_bit(prob) {
    var p = lzrc_probs[prob]
    var bound
    lzrc_normalize()
    bound = imul(lzrc_range >>> 8, p) >>> 0
    p -= p >> 3
    if (lzrc_code < bound) {
      lzrc_range = bound
      lzrc_probs[prob] = p + 31
      return 1
    }
    lzrc_code -= bound
    lzrc_range -= bound
    lzrc_probs[prob] = p
    return 0
  }

  // Decode a bittree starting from MSB
  function lzrc_bittree(probs, limit) {
    var number = 1
    do {
      number = (number << 1) + lzrc_bit(probs + number)
    } while (number < limit)
    return number
  }

  // A number: MSB 2 bits, direct bits (without probability), LSB 3 bits.
  function lzrc_number(prob, n) {
    var number = 1
    var i
    if (n > 3) {
      number = (number << 1) + lzrc_bit(prob + 3)
      if (n > 4) {
        number = (number << 1) + lzrc_bit(prob + 3)
        if (n > 5) {
          lzrc_normalize()
          for (i = 0; i < n - 5; i++) {
            lzrc_range = lzrc_range >>> 1
            number = number << 1
            if (lzrc_code < lzrc_range) {
              number += 1
            } else {
              lzrc_code -= lzrc_range
            }
          }
        }
      }
    }
    if (n > 0) {
      number = (number << 1) + lzrc_bit(prob)
      if (n > 1) {
        number = (number << 1) + lzrc_bit(prob + 1)
        if (n > 2) {
          number = (number << 1) + lzrc_bit(prob + 2)
        }
      }
    }
    return number
  }

  // Returns the size of what it wrote in out, or -1.
  function lzrc_decompress(out, input) {
    var outLen = out.length
    var outPtr = 0
    var state = 0
    var lastByte = 0
    var lc
    var i
    var step
    var lenBits
    var matchLen
    var distState
    var limit
    var distBits
    var matchDist
    lzrc_input = input
    lzrc_inPtr = 0
    lzrc_error = false
    lzrc_range = 0xffffffff
    lc = lzrc_getbyte()
    lzrc_code = 0
    for (i = 0; i < 4; i++) {
      lzrc_code = ((lzrc_code << 8) | lzrc_getbyte()) >>> 0
    }
    fillArray(lzrc_probs, 0x80)
    if (lzrc_error) {
      return -1
    }
    if (lc & 0x80) {
      // plain text
      i = Math.min(lzrc_code, outLen, input.length - 5)
      out.set(input.subarray(5, 5 + i))
      return i
    }
    while (true) {
      if (lzrc_error) {
        return -1
      }
      step = LZRC_MATCH + state * 8
      if (lzrc_bit(step) === 0) {
        // 0 -> raw char
        if (state > 0) {
          state -= 1
        }
        i = lzrc_bittree(LZRC_LITERAL + ((lastByte >> lc) & 7) * 256, 0x100)
        if (outPtr >= outLen) {
          return -1
        }
        out[outPtr++] = i
      } else {
        // 1 -> a match. Find bits of match length
        lenBits = 0
        for (i = 0; i < 7; i++) {
          step += 1
          if (lzrc_bit(step) === 0) {
            break
          }
          lenBits += 1
        }
        // find match length
        if (lenBits === 0) {
          matchLen = 1
        } else {
          matchLen = lzrc_number(
            LZRC_LEN +
              state * 31 +
              ((lenBits - 1) << 2) +
              ((outPtr << (lenBits - 1)) & 3),
            lenBits
          )
          if (matchLen === 0xff) {
            // end of stream
            return outPtr
          }
        }
        // find number of bits of match distance
        distState = 0
        limit = 8
        if (matchLen > 2) {
          distState = 7
          limit = 44
        }
        distBits =
          lzrc_bittree(LZRC_DIST_BITS + lenBits * 51 + distState, limit) - limit
        // find match distance
        matchDist =
          distBits > 0 ? lzrc_number(LZRC_DIST + distBits * 8, distBits) : 1
        if (matchDist > outPtr || matchDist <= 0) {
          return -1
        }
        // copy match bytes
        for (i = 0; i <= matchLen; i++) {
          if (outPtr >= outLen) {
            return -1
          }
          out[outPtr] = out[outPtr - matchDist]
          outPtr++
        }
        state = 6 + ((outPtr + 1) & 1)
      }
      lastByte = out[outPtr - 1]
    }
  }

  function NPDRMDemoBlockDevice(fileLoader) {
    var psarOffset = iso_u32(fileLoader.View(0x24, 4), 0)
    var header = new Uint8Array(256)
    var mkey = new MAC_KEY()
    var ckey = new CIPHER_KEY()
    var view = fileLoader.View(psarOffset, 256)
    var tableOffset
    var tableSize
    var table
    var words
    var i
    if (
      view.length < 256 ||
      utf8Decode(view, 0, 8) !== "NPUMDIMG"
    ) {
      // Might be an oversized/misdetected regular PBP.
      throw new Error("The game inside this PBP file can not be read.")
    }
    header.set(view)
    this.fileLoader = fileLoader
    this.psarOffset = psarOffset
    this.vkey = new Uint8Array(16)
    this.hkey = new Uint8Array(16)
    // Local kirk instance to not clash with other decryption things.
    this.kirk = new KirkState()
    kirk_init(this.kirk)
    // getkey
    sceDrmBBMacInit(mkey, 3)
    sceDrmBBMacUpdate(this.kirk, mkey, header, 0xc0)
    bbmac_getkey(this.kirk, mkey, header.subarray(0xc0), this.vkey)
    // decrypt NP header
    this.hkey.set(header.subarray(0xa0, 0xb0))
    sceDrmBBCipherInit(this.kirk, ckey, 1, 2, this.hkey, this.vkey, 0)
    sceDrmBBCipherUpdate(this.kirk, ckey, header.subarray(0x40, 0xa0), 0x60)
    sceDrmBBCipherFinal(ckey)

    this.lbaSize = iso_u32(header, 0x64) - iso_u32(header, 0x54) + 1
    this.blockLBAs = iso_u32(header, 0x0c)
    if (this.lbaSize <= 0 || this.blockLBAs === 0 || this.blockLBAs > 4096) {
      throw new Error("The game inside this PBP file is damaged.")
    }
    this.numBlocks = this.lbaSize
    this.blockSize = this.blockLBAs * ISO_SECTOR
    this.numGroups = Math.ceil(this.lbaSize / this.blockLBAs)
    tableOffset = iso_u32(header, 0x6c)
    tableSize = this.numGroups * 32
    view = fileLoader.View(psarOffset + tableOffset, tableSize)
    if (view.length < tableSize) {
      throw new Error("The game inside this PBP file is incomplete.")
    }
    // Entries of 32 bytes: mac[16], offset, size, flag, unk_1c.
    table = new Uint8Array(tableSize)
    table.set(view)
    words = new Int32Array(table.buffer)
    for (i = 0; i < words.length; i += 8) {
      words[i + 4] ^= words[i + 2] ^ words[i + 3]
      words[i + 5] ^= words[i + 1] ^ words[i + 2]
      words[i + 6] ^= words[i] ^ words[i + 3]
      words[i + 7] ^= words[i] ^ words[i + 1]
    }
    this.table = words
    this.block = new Uint8Array(this.blockSize)
    this.currentGroup = -1
  }

  iso_extend(NPDRMDemoBlockDevice, {
    IsDisc: function () {
      return false
    },

    // Leaves a group of sectors in this.block.
    readGroup: function (group) {
      var offset = this.table[group * 8 + 4] >>> 0
      var size = this.table[group * 8 + 5]
      var flag = this.table[group * 8 + 6]
      var view
      var data
      var ckey
      if (group === this.currentGroup) {
        return true
      }
      this.currentGroup = -1
      if (
        this.table[group * 8 + 7] !== 0 ||
        size < 0 ||
        size > this.blockSize
      ) {
        return false
      }
      view = this.fileLoader.View(this.psarOffset + offset, size)
      if (view.length !== size) {
        return false
      }
      data = size < this.blockSize ? new Uint8Array(size) : this.block
      data.set(view)
      if ((flag & 4) === 0) {
        ckey = new CIPHER_KEY()
        sceDrmBBCipherInit(
          this.kirk,
          ckey,
          1,
          2,
          this.hkey,
          this.vkey,
          offset >>> 4
        )
        sceDrmBBCipherUpdate(this.kirk, ckey, data, size)
        sceDrmBBCipherFinal(ckey)
      }
      if (
        size < this.blockSize &&
        lzrc_decompress(this.block, data) !== this.blockSize
      ) {
        this.NotifyReadError("PBP decompression failed")
        return false
      }
      this.currentGroup = group
      return true
    },

    ReadBytes: function (position, size, pointer, offset) {
      var ok = true
      var group
      var inGroup
      var n
      while (size > 0) {
        group = Math.floor(position / this.blockSize)
        inGroup = position % this.blockSize
        n = Math.min(size, this.blockSize - inGroup)
        if (group < this.numGroups && this.readGroup(group)) {
          fs_put(pointer, offset, this.block.subarray(inGroup, inGroup + n))
        } else {
          iso_putZeros(pointer, offset, n)
          // demos make by fake_np
          ok = ok && group === this.numGroups - 1
        }
        position += n
        offset += n
        size -= n
      }
      return ok
    },
  })

  // --- The files of a disc ---

  // "/sce_lbn" "0x"? HEX* ANY* "_size" "0x"? HEX* ANY*, always hexadecimal, as in
  // /sce_lbn0x10_size0x100. Returns { sectorStart, readSize } or null.
  function parseLBN(filename) {
    var sizePos
    var start
    var size
    if (!startsWith(filename, "/sce_lbn")) {
      return null
    }
    sizePos = filename.indexOf("_size")
    if (sizePos < 0 || filename.length >= 32) {
      return null
    }
    start = parseInt(filename.substr(8), 16)
    size = parseInt(filename.substr(sizePos + 5), 16)
    return {
      sectorStart: isNaN(start) ? 0 : start >>> 0,
      readSize: isNaN(size) ? 0 : size >>> 0,
    }
  }

  // The 7-byte date in a directory record, as milliseconds. 0 if there isn't a
  // real date in there.
  function iso_time(a, o) {
    var gmt = (a[o + 6] << 24) >> 24 // steps of 15 minutes
    if (a[o + 1] < 1 || a[o + 1] > 12 || a[o + 2] < 1 || a[o + 2] > 31) {
      return 0
    }
    return (
      Date.UTC(
        1900 + a[o],
        a[o + 1] - 1,
        a[o + 2],
        a[o + 3],
        a[o + 4],
        a[o + 5]
      ) -
      gmt * 15 * 60 * 1000
    )
  }

  function ISOTreeEntry(name, parent) {
    this.name = name
    this.parent = parent
    this.flags = 0
    this.startingPosition = 0
    this.size = 0
    this.isDirectory = false
    // ISO9660 only has one timestamp per file: it gets reported as all three.
    this.recordTime = 0
    this.startsector = 0
    this.dirsize = 0
    this.valid = false
    this.children = []
    this.index = {} // "$" + name: the first child called so
  }

  // hAlloc is always pspFileSystem: the parameter is that of the C++.
  function ISOFileSystem(hAlloc, blockDevice) {
    var desc = new Uint8Array(ISO_SECTOR)
    this.blockDevice = blockDevice
    this.entries = {}
    this.lastReadBlock = 0
    this.errorString = ""
    this.treeroot = null
    // What "umd0:" opens: sizes in sectors.
    this.entireISO = new ISOTreeEntry("", null)
    if (!blockDevice.ReadBlock(16, desc)) {
      blockDevice.NotifyReadError("Volume descriptor read failed")
      this.errorString = "ISO: error reading volume descriptor"
      return
    }
    if (utf8Decode(desc, 1, 6) !== "CD001") {
      this.errorString = "ISO: missing CD001 signature"
      return
    }
    this.entireISO.size = blockDevice.GetNumBlocks()
    this.treeroot = new ISOTreeEntry("", null)
    this.treeroot.isDirectory = true
    // The record of the root folder is at 156.
    this.treeroot.startsector = iso_u32(desc, 156 + 2)
    this.treeroot.dirsize = iso_u32(desc, 156 + 10)
  }

  ISOFileSystem.prototype = fs_extend({
    ReadDirectory: function (root) {
      // Real directories are a few KB. The size comes from the image, so cap it.
      var dirsize = Math.min(root.dirsize, 4 * 1024 * 1024)
      var endsector = Math.min(
        root.startsector + Math.ceil(dirsize / ISO_SECTOR),
        this.blockDevice.GetNumBlocks()
      )
      var imageBytes = this.blockDevice.GetUncompressedSize()
      var sector = new Uint8Array(ISO_SECTOR)
      var secnum
      var offset
      var size
      var idLength
      var first
      var name
      var entry
      root.valid = true // Prevents re-reading, also if it is corrupt.
      for (secnum = root.startsector; secnum < endsector; secnum++) {
        if (!this.blockDevice.ReadBlock(secnum, sector)) {
          this.blockDevice.NotifyReadError("Directory read failed")
          return
        }
        this.lastReadBlock = secnum
        offset = 0
        while (offset < ISO_SECTOR) {
          size = sector[offset]
          if (size === 0) {
            // Nothing left in this sector. There might be more in the next one.
            break
          }
          idLength = offset + 33 > ISO_SECTOR ? 0 : sector[offset + 32]
          if (offset + 33 + idLength > ISO_SECTOR) {
            this.blockDevice.NotifyReadError("Directory entry out of bounds")
            return
          }
          if (size < 33 + idLength) {
            this.blockDevice.NotifyReadError("Bad directory entry size")
            return
          }
          first = sector[offset + 33]
          if (idLength === 1 && (first === 0 || first === 46)) {
            name = "."
          } else if (idLength === 1 && first === 1) {
            name = ".."
          } else {
            // Without the version number.
            name = utf8Decode(sector, offset + 33, offset + 33 + idLength)
            name = name.split(";")[0]
          }
          entry = new ISOTreeEntry(name, root)
          entry.startsector = iso_u32(sector, offset + 2)
          entry.dirsize = iso_u32(sector, offset + 10)
          entry.size = entry.dirsize
          entry.startingPosition = entry.startsector * ISO_SECTOR
          entry.recordTime = iso_time(sector, offset + 18)
          entry.flags = sector[offset + 25]
          entry.isDirectory = (entry.flags & 2) !== 0
          // We don't recurse into files.
          entry.valid = !entry.isDirectory
          if (!entry.isDirectory) {
            // Truncated ISOs are common: don't let a file claim more data than
            // the image actually contains.
            entry.size = Math.max(
              0,
              Math.min(entry.size, imageBytes - entry.startingPosition)
            )
            // Rounded down, for images that stop in their last sector.
            if (
              entry.startsector + Math.floor(entry.dirsize / ISO_SECTOR) >
              this.blockDevice.GetNumBlocks()
            ) {
              this.blockDevice.NotifyReadError("File out of bounds: " + name)
            }
          }
          root.children.push(entry)
          if (!root.index["$" + name]) {
            root.index["$" + name] = entry
          }
          offset += size
        }
      }
    },

    // null if there is no such file. The case matters.
    GetFromPath: function (path) {
      var entry
      var parts
      var i
      if (path === "") {
        return this.entireISO
      }
      path = path.replace(/^\.\//, "").replace(/^\//, "")
      entry = this.treeroot
      if (path === "" || !entry) {
        return entry
      }
      parts = path.split("/")
      for (i = 0; i < parts.length; i++) {
        if (!entry.valid) {
          this.ReadDirectory(entry)
        }
        if (parts[i] === "" && i === parts.length - 1) {
          return entry
        }
        entry = entry.index["$" + parts[i]]
        if (!entry) {
          return null
        }
      }
      if (!entry.valid) {
        this.ReadDirectory(entry)
      }
      return entry
    },

    OpenFile: function (filename, access, devicename) {
      var entry = {
        file: null,
        seekPos: 0,
        isRawSector: false, // "/sce_lbn" mode
        // "umd:" mode: all sizes and offsets are in 2048 byte chunks
        isBlockSectorMode: false,
        sectorStart: 0,
        openSize: 0,
      }
      var lbn
      var handle
      if (access & FILEACCESS_WRITE) {
        ERROR_LOG(
          "FileSystem",
          "Can't open file '%s' with write access on an ISO partition",
          filename
        )
        return SCE_KERNEL_ERROR_ERRNO_INVALID_FLAG
      }
      if (startsWith(filename, "/sce_lbn")) {
        // Raw sector read.
        lbn = parseLBN(filename)
        entry.sectorStart = lbn ? lbn.sectorStart : 0xffffffff
        entry.openSize = lbn ? lbn.readSize : 0xffffffff
        if (entry.sectorStart > this.blockDevice.GetNumBlocks()) {
          WARN_LOG(
            "FileSystem",
            "Unable to open raw sector, out of range: '%s'",
            filename
          )
          return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
        }
        entry.isRawSector = true
        // "umd1:/sce_lbn0x0_size0x6B49D200" opens umd1 as a block device: the
        // sizes of sceIoLseek and sceIoRead are sectors.
        entry.isBlockSectorMode =
          devicename === "umd0:" || devicename === "umd1:"
      } else {
        // May return entireISO for "umd0:".
        entry.file = this.GetFromPath(filename)
        if (!entry.file) {
          return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
        }
        entry.isBlockSectorMode = entry.file === this.entireISO
      }
      handle = pspFileSystem_GetNewHandle()
      this.entries[handle] = entry
      return handle
    },

    CloseFile: function (handle) {
      delete this.entries[handle]
    },

    CloseAll: function () {
      this.entries = {}
    },

    OwnsHandle: function (handle) {
      return this.entries[handle] !== undefined
    },

    Ioctl: function (handle, cmd, indataPtr, inlen, outdataPtr, outlen) {
      var e = this.entries[handle]
      var desc
      var size
      if (!e) {
        return SCE_KERNEL_ERROR_BADF
      }
      if (cmd === 0x01020001 || cmd === 0x01020002) {
        if (e.isBlockSectorMode) {
          ERROR_LOG("FileSystem", "Unsupported command on a umd block device")
          return SCE_KERNEL_ERROR_ERRNO_FUNCTION_NOT_SUPPORTED
        }
      }
      // Get ISO9660 volume descriptor (from open ISO9660 file.)
      if (cmd === 0x01020001) {
        if (!Memory_IsValidRange(outdataPtr, 0x800) || outlen >>> 0 < 0x800) {
          return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
        }
        this.blockDevice.ReadBlock(16, outdataPtr)
        return 0
      }
      // Get ISO9660 path table (from open ISO9660 file.)
      if (cmd === 0x01020002) {
        desc = new Uint8Array(ISO_SECTOR)
        if (!this.blockDevice.ReadBlock(16, desc)) {
          return SCE_KERNEL_ERROR_ERRNO_IO_ERROR
        }
        size = iso_u32(desc, 132)
        if (outlen >>> 0 < size) {
          return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
        }
        size = Memory_ValidSize(outdataPtr, size)
        this.blockDevice.ReadBytes(
          iso_u16(desc, 140) * ISO_SECTOR,
          size,
          outdataPtr,
          0
        )
        return 0
      }
      return SCE_KERNEL_ERROR_ERRNO_FUNCTION_NOT_SUPPORTED
    },

    DevType: function (handle) {
      var e = this.entries[handle]
      if (!e) {
        return PSPDevType_FILE
      }
      return (
        (e.isBlockSectorMode ? PSPDevType_BLOCK : PSPDevType_FILE) |
        (e.isRawSector ? PSPDevType_EMU_LBN : 0)
      )
    },

    Flags: function () {
      return this.blockDevice.IsDisc()
        ? FileSystemFlags_UMD
        : FileSystemFlags_CARD
    },

    ReadFile: function (handle, pointer, size) {
      var e = this.entries[handle]
      var position
      var fileSize
      var secNum
      if (!e || size < 0) {
        ERROR_LOG("FileSystem", "Invalid read from umd for %d bytes", size)
        return 0
      }
      if (e.isBlockSectorMode) {
        // Whole sectors!
        this.blockDevice.ReadBlocks(e.seekPos, size, pointer)
        if (Math.abs(this.lastReadBlock - e.seekPos) > 100) {
          // This is an estimate, sometimes it takes 1+ seconds, but it
          // definitely takes time.
          pspFileSystem_usec = 100000
        }
        e.seekPos = (e.seekPos + size) >>> 0
        this.lastReadBlock = e.seekPos
        return size
      }
      if (e.isRawSector) {
        position = e.sectorStart * ISO_SECTOR + e.seekPos
        fileSize = e.openSize
      } else {
        position = e.file.startingPosition + e.seekPos
        fileSize = e.file.size
      }
      if (e.seekPos > fileSize) {
        WARN_LOG("FileSystem", "Read starting outside of file")
        return 0
      }
      size = Math.min(size, fileSize - e.seekPos)
      secNum = Math.floor(position / ISO_SECTOR)
      if (size > 0) {
        this.blockDevice.ReadBytes(position, size, pointer, 0)
        secNum = Math.ceil((position + size) / ISO_SECTOR)
      }
      if (Math.abs(this.lastReadBlock - secNum) > 100) {
        pspFileSystem_usec = 100000
      }
      this.lastReadBlock = secNum
      e.seekPos += size
      return size
    },

    SeekFile: function (handle, position, type) {
      var e = this.entries[handle]
      if (!e) {
        ERROR_LOG("FileSystem", "Seeking in non-open files?")
        return 0
      }
      if (type === FILEMOVE_CURRENT) {
        position += e.seekPos
      } else if (type === FILEMOVE_END) {
        position += e.isRawSector ? e.openSize : e.file.size
      }
      e.seekPos = position >>> 0
      return e.seekPos
    },

    fillInfo: function (info, entry) {
      info.name = entry.name
      // Strangely, it seems to be executable even for files.
      info.access = 365 // 0555
      info.size = entry.size
      info.exists = true
      info.type = entry.isDirectory ? FILETYPE_DIRECTORY : FILETYPE_NORMAL
      info.isOnSectorSystem = true
      info.startSector = entry.startsector
      if (entry.recordTime) {
        info.mtime = fs_tm(entry.recordTime)
        info.atime = info.mtime
        info.ctime = info.mtime
      }
      return info
    },

    GetFileInfo: function (filename) {
      var info = new PSPFileInfo()
      var lbn
      var entry
      if (startsWith(filename, "/sce_lbn")) {
        lbn = parseLBN(filename)
        info.name = filename
        info.exists = true
        info.size = lbn ? lbn.readSize : 0xffffffff
        info.access = 292 // 0444
        info.startSector = lbn ? lbn.sectorStart : 0xffffffff
        info.isOnSectorSystem = true
        info.numSectors = Math.ceil(info.size / ISO_SECTOR)
        return info
      }
      entry = this.GetFromPath(filename)
      return entry ? this.fillInfo(info, entry) : info
    },

    GetFileInfoByHandle: function (handle) {
      var info = new PSPFileInfo()
      var e = this.entries[handle]
      return e && e.file ? this.fillInfo(info, e.file) : info
    },

    GetDirListing: function (path) {
      var listing = fs_noListing()
      var entry = this.GetFromPath(path)
      var info
      var i
      if (entry === this.entireISO) {
        entry = this.treeroot
      }
      if (!entry) {
        return listing
      }
      if (!entry.valid) {
        // JS: for the root, that PPSSPP only reads when a file is looked for.
        this.ReadDirectory(entry)
      }
      listing.exists = true
      for (i = 0; i < entry.children.length; i++) {
        // do not include the relative entries in the list
        if (entry.children[i].name !== "." && entry.children[i].name !== "..") {
          info = this.fillInfo(new PSPFileInfo(), entry.children[i])
          info.sectorSize = ISO_SECTOR
          info.numSectors = Math.ceil(info.size / ISO_SECTOR)
          listing.push(info)
        }
      }
      return listing
    },

    GetBlockDevice: function () {
      return this.blockDevice
    },
  })

  // On the "umd0:" device, any file you open is the entire ISO.
  function ISOBlockSystem(isoFileSystem) {
    this.iso = isoFileSystem
  }

  ISOBlockSystem.prototype = fs_extend({
    GetDirListing: function () {
      var listing = fs_noListing()
      listing.exists = true
      return listing
    },
    OpenFile: function (filename, access, devicename) {
      return this.iso.OpenFile("", access, devicename)
    },
    CloseFile: function (handle) {
      this.iso.CloseFile(handle)
    },
    CloseAll: function () {
      this.iso.CloseAll()
    },
    ReadFile: function (handle, pointer, size) {
      return this.iso.ReadFile(handle, pointer, size)
    },
    SeekFile: function (handle, position, type) {
      return this.iso.SeekFile(handle, position, type)
    },
    GetFileInfo: function () {
      return this.iso.GetFileInfo("")
    },
    GetFileInfoByHandle: function (handle) {
      return this.iso.GetFileInfoByHandle(handle)
    },
    OwnsHandle: function (handle) {
      return this.iso.OwnsHandle(handle)
    },
    Ioctl: function (handle, cmd, indataPtr, inlen, outdataPtr, outlen) {
      return this.iso.Ioctl(handle, cmd, indataPtr, inlen, outdataPtr, outlen)
    },
    DevType: function (handle) {
      return this.iso.DevType(handle)
    },
    Flags: function () {
      return this.iso.Flags()
    },
    GetBlockDevice: function () {
      return this.iso.GetBlockDevice()
    },
  })
