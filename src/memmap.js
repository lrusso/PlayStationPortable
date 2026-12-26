  // Core/MemMap.cpp, Core/MemMapFunctions.cpp: the memory of the PSP.
  //
  // One ArrayBuffer holds the address space from 0 to 0x0C000000, so a PSP
  // address is an index: HEAP32[(addr & MEM_MASK) >> 2]. The mask drops the
  // kernel and uncached mirrors. An address past the end reads undefined (| 0
  // makes it 0) and a write there is lost, so a stray access is harmless.
  var MEM_MASK = 0x0fffffff
  var MEM_SIZE = 0x0c000000
  var SCRATCHPAD_START = 0x00010000
  var SCRATCHPAD_SIZE = 0x00004000
  var VRAM_START = 0x04000000
  var VRAM_SIZE = 0x00200000
  var RAM_START = 0x08000000
  var RAM_NORMAL_SIZE = 0x02000000
  var RAM_DOUBLE_SIZE = 0x04000000
  var g_MemorySize = RAM_NORMAL_SIZE
  var g_PSPModel = PSP_MODEL_SLIM
  // Size of RAM (from 0x08000000) that the user partition may extend into. 0
  // means all of g_MemorySize.
  var g_UserPartitionSize = 0

  // The end of Core/MemMap.h: the partitions.
  function PSP_GetKernelMemoryBase() {
    return 0x08000000
  }

  function PSP_GetKernelMemoryEnd() {
    return 0x08400000
  }

  function PSP_GetVolatileMemoryStart() {
    return 0x08400000
  }

  function PSP_GetVolatileMemoryEnd() {
    return 0x08800000
  }

  function PSP_GetUserMemoryBase() {
    return 0x08800000
  }

  function PSP_GetUserMemoryEnd() {
    return 0x08000000 + g_MemorySize
  }

  function PSP_GetUserPartitionEnd() {
    return 0x08000000 + (g_UserPartitionSize || g_MemorySize)
  }

  // 0x08000000 -> 0x08800000
  function Memory_IsKernelAddress(a) {
    return (a & 0x3f800000) === 0x08000000
  }

  // 0x08000000 -> 0x08400000
  function Memory_IsKernelAndNotVolatileAddress(a) {
    return (a & 0x3fc00000) === 0x08000000
  }

  var HEAP = null
  var HEAP8 = null
  var HEAPU8 = null
  var HEAP16 = null
  var HEAPU16 = null
  var HEAP32 = null
  var HEAPU32 = null
  var HEAPF32 = null

  function Memory_Init() {
    // Two of the HD remasters have more memory than a PSP-2000.
    MEM_SIZE = Math.max(0x0c000000, RAM_START + g_MemorySize)
    HEAP = new ArrayBuffer(MEM_SIZE)
    HEAP8 = new Int8Array(HEAP)
    HEAPU8 = new Uint8Array(HEAP)
    HEAP16 = new Int16Array(HEAP)
    HEAPU16 = new Uint16Array(HEAP)
    HEAP32 = new Int32Array(HEAP)
    HEAPU32 = new Uint32Array(HEAP)
    HEAPF32 = new Float32Array(HEAP)
  }

  function Memory_IsRAMAddress(a) {
    a = a & 0x3fffffff
    return a >= RAM_START && a < RAM_START + g_MemorySize
  }

  function Memory_IsVRAMAddress(a) {
    a = a & 0x3fffffff
    return a >= VRAM_START && a < VRAM_START + 0x00800000
  }

  function Memory_IsScratchpadAddress(a) {
    a = a & 0x3fffffff
    return a >= SCRATCHPAD_START && a < SCRATCHPAD_START + SCRATCHPAD_SIZE
  }

  function Memory_IsValidAddress(a) {
    return (
      Memory_IsRAMAddress(a) ||
      Memory_IsVRAMAddress(a) ||
      Memory_IsScratchpadAddress(a)
    )
  }

  function Memory_IsValid4AlignedAddress(a) {
    return (a & 3) === 0 && Memory_IsValidAddress(a)
  }

  // How many bytes from a on are valid, up to size.
  function Memory_ValidSize(a, size) {
    var end
    a = a & 0x3fffffff
    size = size >>> 0
    if (Memory_IsRAMAddress(a)) {
      end = RAM_START + g_MemorySize
    } else if (Memory_IsVRAMAddress(a)) {
      end = VRAM_START + 0x00800000
    } else if (Memory_IsScratchpadAddress(a)) {
      end = SCRATCHPAD_START + SCRATCHPAD_SIZE
    } else {
      return 0
    }
    return Math.min(size, end - a)
  }

  function Memory_IsValidRange(a, size) {
    return Memory_ValidSize(a, size) === size >>> 0
  }

  function Memory_IsValid4AlignedRange(a, size) {
    return (a & 3) === 0 && Memory_IsValidRange(a, size)
  }

  // The index in the heap of an address. VRAM repeats every 2 MB: its mirrors
  // are folded here and by the CPU's slow path.
  function Memory_Offset(a) {
    a = a & MEM_MASK
    if (a >= VRAM_START && a < VRAM_START + 0x00800000) {
      a = VRAM_START | (a & (VRAM_SIZE - 1))
    }
    return a
  }

  function Memory_Read_U8(a) {
    return HEAPU8[Memory_Offset(a)] | 0
  }

  function Memory_Read_U16(a) {
    return HEAPU16[Memory_Offset(a) >> 1] | 0
  }

  // A signed 32-bit integer, as all the words of this port: >>> 0 where the
  // unsigned value matters.
  function Memory_Read_U32(a) {
    return HEAP32[Memory_Offset(a) >> 2] | 0
  }

  function Memory_Read_Float(a) {
    return HEAPF32[Memory_Offset(a) >> 2]
  }

  // As in PPSSPP, the value comes first and the address second.
  function Memory_Write_U8(v, a) {
    HEAPU8[Memory_Offset(a)] = v
  }

  function Memory_Write_U16(v, a) {
    HEAPU16[Memory_Offset(a) >> 1] = v
  }

  function Memory_Write_U32(v, a) {
    HEAP32[Memory_Offset(a) >> 2] = v
  }

  function Memory_Write_Float(v, a) {
    HEAPF32[Memory_Offset(a) >> 2] = v
  }

  // 64-bit values are Numbers.
  function Memory_Read_U64(a) {
    return u64(Memory_Read_U32(a), Memory_Read_U32(a + 4))
  }

  function Memory_Read_S64(a) {
    return s64(Memory_Read_U32(a), Memory_Read_U32(a + 4))
  }

  function Memory_Write_U64(v, a) {
    Memory_Write_U32(lo32(v), a)
    Memory_Write_U32(hi32(v), a + 4)
  }

  // A view of size bytes at an address: no copy.
  function Memory_GetBytes(a, size) {
    a = Memory_Offset(a)
    return HEAPU8.subarray(a, Math.min(a + size, MEM_SIZE))
  }

  function Memory_Memcpy(dst, src, size) {
    var s
    if (size <= 0) {
      return
    }
    s = Memory_Offset(src)
    HEAPU8.set(HEAPU8.subarray(s, s + size), Memory_Offset(dst))
  }

  // From a Uint8Array to the PSP.
  function Memory_MemcpyFrom(dst, bytes) {
    HEAPU8.set(bytes, Memory_Offset(dst))
  }

  function Memory_Memset(a, v, size) {
    fillArray(HEAPU8, v, Memory_Offset(a), Memory_Offset(a) + size)
  }

  // Strings are UTF-8 in the PSP.
  function utf8Decode(bytes, start, end) {
    var s = ""
    var i = start
    var c
    while (i < end) {
      c = bytes[i++]
      if (c >= 0xf0 && i + 2 < end) {
        c =
          ((c & 7) << 18) |
          ((bytes[i] & 63) << 12) |
          ((bytes[i + 1] & 63) << 6) |
          (bytes[i + 2] & 63)
        i += 3
        c -= 0x10000
        s += String.fromCharCode(0xd800 | (c >> 10), 0xdc00 | (c & 0x3ff))
        continue
      }
      if (c >= 0xe0 && i + 1 < end) {
        c = ((c & 15) << 12) | ((bytes[i] & 63) << 6) | (bytes[i + 1] & 63)
        i += 2
      } else if (c >= 0xc0 && i < end) {
        c = ((c & 31) << 6) | (bytes[i] & 63)
        i += 1
      }
      s += String.fromCharCode(c)
    }
    return s
  }

  // Half a surrogate pair (names that are not UTF-8 have them) is a "?".
  function utf8Encode(s) {
    var text = unescape(
      encodeURIComponent(
        s.replace(
          /[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g,
          function (pair) {
            return pair.length === 2 ? pair : "?"
          }
        )
      )
    )
    var out = new Uint8Array(text.length)
    var i
    for (i = 0; i < text.length; i++) {
      out[i] = text.charCodeAt(i)
    }
    return out
  }

  // The string at an address, up to its 0 (or max bytes). null if not valid.
  function Memory_GetString(a, max) {
    var start
    var end
    var limit
    if (!Memory_IsValidAddress(a)) {
      return null
    }
    start = Memory_Offset(a)
    limit = start + (max === undefined ? 0x10000 : max)
    end = start
    while (end < limit && HEAPU8[end]) {
      end++
    }
    return utf8Decode(HEAPU8, start, end)
  }

  // Writes s and its 0 in a field of size bytes, cut to fit, the rest zeroed.
  function Memory_WriteString(a, s, size) {
    var bytes = utf8Encode(s)
    var o = Memory_Offset(a)
    var n = size === undefined ? bytes.length + 1 : size
    var i
    for (i = 0; i < n; i++) {
      HEAPU8[o + i] = i < bytes.length && i < n - 1 ? bytes[i] : 0
    }
  }
