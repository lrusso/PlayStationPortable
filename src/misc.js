  // The small modules, each with the name of its C++ file (Core/HLE unless it
  // says something else): sceCcc.cpp, sceP3da.cpp, sceGameUpdate.cpp,
  // scePauth.cpp, scePspNpDrm_user.cpp, sceJpeg.cpp (with ext/jpge/jpgd.cpp),
  // sceG729.cpp, sceSircs.cpp, sceChkreg.cpp, sceVshBridge.cpp, sceResmgr.cpp,
  // sceSysreg.cpp, sceMp4.cpp, sceAac.cpp, sceReg.cpp, KUBridge.cpp.

  // sceCcc.cpp, with Common/Data/Encoding/Utf8, Utf16 and Shiftjis.h.
  //
  // JS: the decoders read from an address and leave the one of the next
  // character in ccc_next.
  var CCC_INVALID = 0xffffffff
  var ccc_next = 0
  var ccc_errorUTF8 = 0
  var ccc_errorUTF16 = 0
  var ccc_errorSJIS = 0
  // These tables are in the memory of the PSP and map all the 64k u16 values.
  var ccc_ucs2jisTable = 0
  var ccc_jis2ucsTable = 0
  var ccc_offsetsFromUTF8 = [
    0, 0x3080, 0xe2080, 0x3c82080, 0xfa082080, 0x82082080,
  ]

  function __CccInit() {
    ccc_errorUTF8 = 0
    ccc_errorUTF16 = 0
    ccc_errorSJIS = 0
    ccc_ucs2jisTable = 0
    ccc_jis2ucsTable = 0
  }

  // The converters walk the source to its terminator, so it has to have one.
  function ccc_SourceTerminated(addr) {
    var a = addr
    while (Memory_IsValidAddress(a)) {
      if (Memory_Read_U8(a) === 0) {
        return true
      }
      a++
    }
    return false
  }

  function ccc_SourceTerminatedW(addr) {
    var a = addr
    while (Memory_IsValidRange(a, 2)) {
      if (Memory_Read_U16(a) === 0) {
        return true
      }
      a += 2
    }
    return false
  }

  function UTF8_invalid(a) {
    var c = Memory_Read_U8(a)
    return (c >= 0x80 && c <= 0xc1) || c >= 0xf5
  }

  function UTF8_next(a) {
    var ch = 0
    var sz = 0
    if (Memory_Read_U8(a) === 0) {
      ccc_next = a
      return 0
    }
    do {
      ch = ((ch << 6) + Memory_Read_U8(a++)) >>> 0
      sz++
    } while (sz < 6 && (Memory_Read_U8(a) & 0xc0) === 0x80)
    ccc_next = a
    return (ch - ccc_offsetsFromUTF8[sz - 1]) >>> 0
  }

  function UTF8_encode(a, ch) {
    if (ch < 0x80) {
      Memory_Write_U8(ch, a)
      return 1
    }
    if (ch < 0x800) {
      Memory_Write_U8((ch >> 6) | 0xc0, a)
      Memory_Write_U8((ch & 0x3f) | 0x80, a + 1)
      return 2
    }
    if (ch < 0x10000) {
      Memory_Write_U8((ch >> 12) | 0xe0, a)
      Memory_Write_U8(((ch >> 6) & 0x3f) | 0x80, a + 1)
      Memory_Write_U8((ch & 0x3f) | 0x80, a + 2)
      return 3
    }
    if (ch < 0x110000) {
      Memory_Write_U8((ch >> 18) | 0xf0, a)
      Memory_Write_U8(((ch >> 12) & 0x3f) | 0x80, a + 1)
      Memory_Write_U8(((ch >> 6) & 0x3f) | 0x80, a + 2)
      Memory_Write_U8((ch & 0x3f) | 0x80, a + 3)
      return 4
    }
    return 0
  }

  function UTF8_encodeUnits(ch) {
    if (ch < 0x80) {
      return 1
    }
    if (ch < 0x800) {
      return 2
    }
    if (ch < 0x10000) {
      return 3
    }
    return ch < 0x110000 ? 4 : 0
  }

  function UTF16LE_next(a) {
    var u = Memory_Read_U16(a)
    var low
    ccc_next = a + 2
    if ((u & 0xf800) !== 0xd800) {
      return u
    }
    // A surrogate is only valid as a high one followed by a low one.
    low = Memory_Read_U16(a + 2)
    if ((u & 0xfc00) !== 0xd800 || (low & 0xfc00) !== 0xdc00) {
      return CCC_INVALID
    }
    ccc_next = a + 4
    return 0x10000 + (((u & 0x3ff) << 10) | (low & 0x3ff))
  }

  // Returns bytes, not units.
  function UTF16LE_encode(a, u) {
    if (u >= 0x10000) {
      u -= 0x10000
      Memory_Write_U16(0xd800 + ((u >>> 10) & 0x3ff), a)
      Memory_Write_U16(0xdc00 + (u & 0x3ff), a + 2)
      return 4
    }
    Memory_Write_U16(u, a)
    return 2
  }

  // It decodes JIS, not Unicode.
  function ShiftJIS_next(a) {
    var j = Memory_Read_U8(a++)
    var emojiAdjust = false
    var row
    ccc_next = a
    switch (j >> 4) {
      case 0x8:
      case 0x9:
      case 0xe:
        if (j === 0x80) {
          return CCC_INVALID
        }
        row = ((j & 0x3f) << 1) - 0x01
        break
      case 0xf:
        emojiAdjust = true
        if (j < 0xf4) {
          row = ((j & 0x7f) << 1) - 0x59
        } else if (j < 0xfd) {
          row = ((j & 0x7f) << 1) - 0x1b
        } else {
          return CCC_INVALID
        }
        break
      case 0xa:
        return j === 0xa0 ? CCC_INVALID : j
      default:
        // Anything else is JIS X 0201.
        return j
    }

    // The second byte, the cell.
    j = Memory_Read_U8(a)
    if (j === 0) {
      return CCC_INVALID
    }
    ccc_next = a + 1
    if (j < 0x40 || j === 0x7f || j >= 0xfd) {
      return CCC_INVALID
    }
    if (j >= 0x9f) {
      // This range means the row was even.
      row++
      j -= 0x7e
    } else {
      // They wrapped around 0x7f, so subtract one less below it.
      j -= j >= 0x80 ? 0x20 : 0x20 - 1
      if (emojiAdjust) {
        // These are put where they fit.
        if (row === 0x87) {
          row = 0x81
        } else if (row === 0x8b) {
          row = 0x85
        } else if (row === 0xcd) {
          row = 0x8f
        }
      }
    }
    // j is already the cell + 0x20.
    return ((row + 0x20) << 8) | j
  }

  function ShiftJIS_encode(a, j) {
    var row = (j >>> 8) - 0x20
    var offsetCell = j & 0xff
    if (j < 0x100) {
      Memory_Write_U8(j, a)
      return 1
    }
    if (row < 0x3f) {
      Memory_Write_U8(0x80 + ((row + 1) >> 1), a)
    } else if (row < 0x5f) {
      // Reduce by 0x40 to account for the above range.
      Memory_Write_U8(0xe0 + ((row - 0x40 + 1) >> 1), a)
    } else {
      return 0
    }
    if (row & 1) {
      // Subtract one to shift around 0x7f.
      Memory_Write_U8(offsetCell + (offsetCell < 0x60 ? 0x20 - 1 : 0x20), a + 1)
    } else {
      Memory_Write_U8(offsetCell + 0x7e, a + 1)
    }
    return 2
  }

  function __CccUCStoJIS(c, alt) {
    var j = c > 0xffff ? 0 : Memory_Read_U16(ccc_ucs2jisTable + c * 2)
    // Outside the table or blank in it: alt. JIS has 16 bits at most.
    return j === 0 ? alt & 0xffff : j
  }

  function __CccJIStoUCS(c, alt) {
    var u = Memory_Read_U16(ccc_jis2ucsTable + (c & 0xffff) * 2)
    return u === 0 ? alt : u
  }

  // Both tables have a size of 0x20000 bytes.
  function sceCccSetTable(jis2ucs, ucs2jis) {
    ccc_ucs2jisTable = ucs2jis
    ccc_jis2ucsTable = jis2ucs
  }

  function ccc_badPointers(name, dstAddr, srcAddr) {
    ERROR_LOG("sceMisc", "%s(%08x, %08x): invalid pointers", name, dstAddr, srcAddr)
    return 0
  }

  function ccc_noTable(name) {
    ERROR_LOG("sceMisc", "%s: table not loaded", name)
    return 0
  }

  function sceCccUTF8toUTF16(dstAddr, dstSize, srcAddr) {
    var n = 0
    var src = srcAddr
    var dst = dstAddr
    var dstEnd
    var c
    if (!Memory_IsValidAddress(dst) || !ccc_SourceTerminated(src)) {
      return ccc_badPointers("sceCccUTF8toUTF16", dstAddr, srcAddr)
    }
    // Round dstSize down if it represents half a character.
    dstEnd = dst + (Memory_ValidSize(dst, dstSize) & ~1)
    while (!UTF8_invalid(src)) {
      c = UTF8_next(src)
      src = ccc_next
      if (c === 0 || dst + (c >= 0x10000 ? 4 : 2) >= dstEnd) {
        break
      }
      dst += UTF16LE_encode(dst, c)
      n++
    }
    if (dst < dstEnd) {
      Memory_Write_U16(0, dst)
    }
    return n
  }

  function sceCccUTF8toSJIS(dstAddr, dstSize, srcAddr) {
    var n = 0
    var src = srcAddr
    var dst = dstAddr
    var dstEnd
    var c
    if (!Memory_IsValidAddress(dst) || !ccc_SourceTerminated(src)) {
      return ccc_badPointers("sceCccUTF8toSJIS", dstAddr, srcAddr)
    }
    if (!Memory_IsValidAddress(ccc_ucs2jisTable)) {
      return ccc_noTable("sceCccUTF8toSJIS")
    }
    dstEnd = dst + Memory_ValidSize(dst, dstSize)
    while (!UTF8_invalid(src)) {
      c = UTF8_next(src)
      src = ccc_next
      if (c === 0 || dst + (c < 0x100 ? 1 : 2) >= dstEnd) {
        break
      }
      dst += ShiftJIS_encode(dst, __CccUCStoJIS(c, ccc_errorSJIS))
      n++
    }
    if (dst < dstEnd) {
      Memory_Write_U8(0, dst)
    }
    return n
  }

  function sceCccUTF16toUTF8(dstAddr, dstSize, srcAddr) {
    var n = 0
    var src = srcAddr
    var dst = dstAddr
    var dstEnd
    var c
    if (!Memory_IsValidAddress(dst) || !ccc_SourceTerminatedW(src)) {
      return ccc_badPointers("sceCccUTF16toUTF8", dstAddr, srcAddr)
    }
    dstEnd = dst + Memory_ValidSize(dst, dstSize)
    while ((c = UTF16LE_next(src)) !== 0) {
      src = ccc_next
      if (c === CCC_INVALID || dst + UTF8_encodeUnits(c) >= dstEnd) {
        break
      }
      dst += UTF8_encode(dst, c)
      n++
    }
    if (dst < dstEnd) {
      Memory_Write_U8(0, dst)
    }
    return n
  }

  function sceCccUTF16toSJIS(dstAddr, dstSize, srcAddr) {
    var n = 0
    var src = srcAddr
    var dst = dstAddr
    var dstEnd
    var c
    if (!Memory_IsValidAddress(dst) || !ccc_SourceTerminatedW(src)) {
      return ccc_badPointers("sceCccUTF16toSJIS", dstAddr, srcAddr)
    }
    if (!Memory_IsValidAddress(ccc_ucs2jisTable)) {
      return ccc_noTable("sceCccUTF16toSJIS")
    }
    dstEnd = dst + Memory_ValidSize(dst, dstSize)
    while ((c = UTF16LE_next(src)) !== 0) {
      src = ccc_next
      if (c === CCC_INVALID || dst + (c < 0x100 ? 1 : 2) >= dstEnd) {
        break
      }
      dst += ShiftJIS_encode(dst, __CccUCStoJIS(c, ccc_errorSJIS))
      n++
    }
    if (dst < dstEnd) {
      Memory_Write_U8(0, dst)
    }
    return n
  }

  function sceCccSJIStoUTF8(dstAddr, dstSize, srcAddr) {
    var n = 0
    var src = srcAddr
    var dst = dstAddr
    var dstEnd
    var c
    if (!Memory_IsValidAddress(dst) || !ccc_SourceTerminated(src)) {
      return ccc_badPointers("sceCccSJIStoUTF8", dstAddr, srcAddr)
    }
    if (!Memory_IsValidAddress(ccc_jis2ucsTable)) {
      return ccc_noTable("sceCccSJIStoUTF8")
    }
    dstEnd = dst + Memory_ValidSize(dst, dstSize)
    while ((c = ShiftJIS_next(src)) !== 0) {
      src = ccc_next
      if (c === CCC_INVALID || dst + UTF8_encodeUnits(c) >= dstEnd) {
        break
      }
      dst += UTF8_encode(dst, __CccJIStoUCS(c, ccc_errorUTF8))
      n++
    }
    if (dst < dstEnd) {
      Memory_Write_U8(0, dst)
    }
    return n
  }

  function sceCccSJIStoUTF16(dstAddr, dstSize, srcAddr) {
    var n = 0
    var src = srcAddr
    var dst = dstAddr
    var dstEnd
    var c
    if (!Memory_IsValidAddress(dst) || !ccc_SourceTerminated(src)) {
      return ccc_badPointers("sceCccSJIStoUTF16", dstAddr, srcAddr)
    }
    if (!Memory_IsValidAddress(ccc_jis2ucsTable)) {
      return ccc_noTable("sceCccSJIStoUTF16")
    }
    dstEnd = dst + (Memory_ValidSize(dst, dstSize) & ~1)
    while ((c = ShiftJIS_next(src)) !== 0) {
      src = ccc_next
      if (c === CCC_INVALID || dst + 2 >= dstEnd) {
        break
      }
      dst += UTF16LE_encode(dst, __CccJIStoUCS(c, ccc_errorUTF16))
      n++
    }
    if (dst < dstEnd) {
      Memory_Write_U16(0, dst)
    }
    return n
  }

  // It gives bytes, as the PSP does.
  function sceCccStrlenUTF8(strAddr) {
    var a = strAddr
    while (Memory_IsValidAddress(a) && Memory_Read_U8(a) !== 0) {
      a++
    }
    return a - strAddr
  }

  function sceCccStrlenUTF16(strAddr) {
    var a = strAddr
    var len = 0
    while (Memory_IsValidRange(a, 2) && Memory_Read_U16(a) !== 0) {
      UTF16LE_next(a)
      a = ccc_next
      len++
    }
    return len
  }

  function sceCccStrlenSJIS(strAddr) {
    var a = strAddr
    var len = 0
    while (Memory_IsValidAddress(a) && Memory_Read_U8(a) !== 0) {
      ShiftJIS_next(a)
      a = ccc_next
      len++
    }
    return len
  }

  // The address that dstAddrAddr points to, 0 if one of the two is not valid.
  function ccc_pointer(dstAddrAddr) {
    var a
    if (!Memory_IsValidRange(dstAddrAddr, 4)) {
      return 0
    }
    a = Memory_Read_U32(dstAddrAddr) >>> 0
    return Memory_IsValidAddress(a) ? a : 0
  }

  function sceCccEncodeUTF8(dstAddrAddr, ucs) {
    var a = ccc_pointer(dstAddrAddr)
    if (a === 0) {
      return 0
    }
    a += UTF8_encode(a, ucs)
    Memory_Write_U32(a, dstAddrAddr)
    return a
  }

  function sceCccEncodeUTF16(dstAddrAddr, ucs) {
    var a = ccc_pointer(dstAddrAddr)
    if (a === 0) {
      return
    }
    // Anything above 0x10ffff can not be encoded, and 0xd800 - 0xdfff are for
    // the surrogate pairs.
    if (ucs > 0x10ffff || (ucs & 0xf800) === 0xd800) {
      ucs = ccc_errorUTF16
    }
    Memory_Write_U32(a + UTF16LE_encode(a, ucs), dstAddrAddr)
  }

  function sceCccEncodeSJIS(dstAddrAddr, jis) {
    var a = ccc_pointer(dstAddrAddr)
    if (a === 0) {
      return 0
    }
    a += ShiftJIS_encode(a, jis)
    Memory_Write_U32(a, dstAddrAddr)
    return a
  }

  function sceCccDecodeUTF8(dstAddrAddr) {
    var a = ccc_pointer(dstAddrAddr)
    var result
    if (a === 0) {
      return 0
    }
    result = UTF8_next(a)
    Memory_Write_U32(ccc_next, dstAddrAddr)
    return result === CCC_INVALID ? ccc_errorUTF8 : result
  }

  function sceCccDecodeUTF16(dstAddrAddr) {
    var a = ccc_pointer(dstAddrAddr)
    var result
    if (a === 0) {
      return 0
    }
    result = UTF16LE_next(a)
    Memory_Write_U32(ccc_next, dstAddrAddr)
    return result === CCC_INVALID ? ccc_errorUTF16 : result
  }

  function sceCccDecodeSJIS(dstAddrAddr) {
    var a = ccc_pointer(dstAddrAddr)
    var result
    if (a === 0) {
      return 0
    }
    result = ShiftJIS_next(a)
    Memory_Write_U32(ccc_next, dstAddrAddr)
    return result === CCC_INVALID ? ccc_errorSJIS : result
  }

  // All the sceCccIsValid* are the same in PPSSPP.
  function sceCccIsValid(c) {
    return c !== 0 ? 1 : 0
  }

  function sceCccSetErrorCharUTF8(c) {
    var result = ccc_errorUTF8
    ccc_errorUTF8 = c & 0xffff
    return result
  }

  function sceCccSetErrorCharUTF16(c) {
    var result = ccc_errorUTF16
    ccc_errorUTF16 = c & 0xffff
    return result
  }

  function sceCccSetErrorCharSJIS(c) {
    var result = ccc_errorSJIS
    ccc_errorSJIS = c & 0xffff
    return result
  }

  function sceCccUCStoJIS(c, alt) {
    if (!Memory_IsValidAddress(ccc_ucs2jisTable)) {
      ccc_noTable("sceCccUCStoJIS")
      return alt
    }
    return __CccUCStoJIS(c, alt)
  }

  function sceCccJIStoUCS(c, alt) {
    if (!Memory_IsValidAddress(ccc_jis2ucsTable)) {
      ccc_noTable("sceCccJIStoUCS")
      return alt
    }
    return __CccJIStoUCS(c, alt)
  }

  function Register_sceCcc() {
    RegisterHLEModule("sceCcc", [
      [0xb4d1cbbf, sceCccSetTable, "sceCccSetTable", "v", "xx"],
      [0x00d1378f, sceCccUTF8toUTF16, "sceCccUTF8toUTF16", "i", "xxx"],
      [0x6f82ee03, sceCccUTF8toSJIS, "sceCccUTF8toSJIS", "i", "xxx"],
      [0x41b724a5, sceCccUTF16toUTF8, "sceCccUTF16toUTF8", "i", "xxx"],
      [0xf1b73d12, sceCccUTF16toSJIS, "sceCccUTF16toSJIS", "i", "xxx"],
      [0xa62e6e80, sceCccSJIStoUTF8, "sceCccSJIStoUTF8", "i", "xxx"],
      [0xbeb47224, sceCccSJIStoUTF16, "sceCccSJIStoUTF16", "i", "xxx"],
      [0xb7d3c112, sceCccStrlenUTF8, "sceCccStrlenUTF8", "i", "x"],
      [0x4bdeb2a8, sceCccStrlenUTF16, "sceCccStrlenUTF16", "i", "x"],
      [0xd9392ccb, sceCccStrlenSJIS, "sceCccStrlenSJIS", "i", "x"],
      [0x92c05851, sceCccEncodeUTF8, "sceCccEncodeUTF8", "x", "xx"],
      [0x8406f469, sceCccEncodeUTF16, "sceCccEncodeUTF16", "v", "xx"],
      [0x068c4320, sceCccEncodeSJIS, "sceCccEncodeSJIS", "x", "xx"],
      [0xc6a8bee2, sceCccDecodeUTF8, "sceCccDecodeUTF8", "x", "x"],
      [0xe0cf8091, sceCccDecodeUTF16, "sceCccDecodeUTF16", "x", "x"],
      [0x953e6c10, sceCccDecodeSJIS, "sceCccDecodeSJIS", "x", "x"],
      [0x90521ac5, sceCccIsValid, "sceCccIsValidUTF8", "i", "x"],
      [0xcc0a8bda, sceCccIsValid, "sceCccIsValidUTF16", "i", "x"],
      [0x67bf0d19, sceCccIsValid, "sceCccIsValidSJIS", "i", "x"],
      [0x76e33e9c, sceCccIsValid, "sceCccIsValidUCS2", "i", "x"],
      [0xd2b18485, sceCccIsValid, "sceCccIsValidUCS4", "i", "x"],
      [0xa2d5d209, sceCccIsValid, "sceCccIsValidJIS", "i", "x"],
      [0xbd11eef3, sceCccIsValid, "sceCccIsValidUnicode", "i", "x"],
      [0x17e1d813, sceCccSetErrorCharUTF8, "sceCccSetErrorCharUTF8", "x", "x"],
      [0xb8476cf4, sceCccSetErrorCharUTF16, "sceCccSetErrorCharUTF16", "x", "x"],
      [0xc56949ad, sceCccSetErrorCharSJIS, "sceCccSetErrorCharSJIS", "x", "x"],
      [0x70ecaa10, sceCccUCStoJIS, "sceCccUCStoJIS", "x", "xx"],
      [0xfb7846e2, sceCccJIStoUCS, "sceCccJIStoUCS", "x", "xx"],
    ])
  }

  // sceP3da.cpp
  function sceP3daBridgeInit(channelsNum, samplesNum) {
    WARN_LOG("sceAudio", "UNIMPL sceP3daBridgeInit(%d, %d)", channelsNum, samplesNum)
    return 0
  }

  function sceP3daBridgeExit() {
    WARN_LOG("sceAudio", "UNIMPL sceP3daBridgeExit()")
    return 0
  }

  function p3da_getScaleValue(channelsNum) {
    var val = 0
    while (channelsNum > 1) {
      channelsNum >>>= 1
      val++
    }
    return val
  }

  function sceP3daBridgeCore(p3daCoreAddr, channelsNum, samplesNum, inputAddr, outputAddr) {
    var scaleval
    var out
    var inbuf
    var inaddr
    var sample
    var i
    var k
    if (
      Memory_IsValidRange(inputAddr, channelsNum * 4) &&
      Memory_IsValidRange(outputAddr, samplesNum * 4)
    ) {
      scaleval = p3da_getScaleValue(channelsNum)
      Memory_Memset(outputAddr, 0, samplesNum * 4)
      out = Memory_Offset(outputAddr) >> 1
      for (k = 0; k < channelsNum; k++) {
        inaddr = Memory_Read_U32(inputAddr + k * 4) >>> 0
        if (!Memory_IsValidRange(inaddr, samplesNum * 2)) {
          continue
        }
        inbuf = Memory_Offset(inaddr) >> 1
        for (i = 0; i < samplesNum; i++) {
          sample = HEAP16[inbuf + i] >> scaleval
          HEAP16[out + i * 2] += sample
          HEAP16[out + i * 2 + 1] += sample
        }
      }
    }
    // The same as the core of sas.
    return hleDelayResult(0, "p3da core", 240)
  }

  function Register_sceP3da() {
    RegisterHLEModule("sceP3da", [
      [0x374500a5, sceP3daBridgeInit, "sceP3daBridgeInit", "x", "xx"],
      [0x43f756a2, sceP3daBridgeExit, "sceP3daBridgeExit", "x", ""],
      [0x013016f3, sceP3daBridgeCore, "sceP3daBridgeCore", "x", "xxxxx"],
    ])
  }

  // sceGameUpdate.cpp
  function sceGameUpdateInit() {
    ERROR_LOG("sceUtility", "UNIMPL sceGameUpdateInit()")
    return 0
  }

  function sceGameUpdateTerm() {
    ERROR_LOG("sceUtility", "UNIMPL sceGameUpdateTerm()")
    return 0
  }

  function sceGameUpdateRun() {
    ERROR_LOG("sceUtility", "UNIMPL sceGameUpdateRun()")
    return 0
  }

  function sceGameUpdateAbort() {
    ERROR_LOG("sceUtility", "UNIMPL sceGameUpdateAbort()")
    return 0
  }

  function Register_sceGameUpdate() {
    RegisterHLEModule("sceGameUpdate", [
      [0xcbe69fb3, sceGameUpdateInit, "sceGameUpdateInit", "x", ""],
      [0xbb4b68de, sceGameUpdateTerm, "sceGameUpdateTerm", "x", ""],
      [0x596ad78c, sceGameUpdateRun, "sceGameUpdateRun", "x", ""],
      [0x5f5d98a6, sceGameUpdateAbort, "sceGameUpdateAbort", "x", ""],
    ])
  }

  // scePauth.cpp. Both functions are the same.
  function scePauth_decrypt(srcPtr, srcLength, destLengthPtr, workArea) {
    var src
    var decryptResult
    if (srcLength < 0 || !Memory_IsValidRange(srcPtr, srcLength)) {
      ERROR_LOG("HLE", "scePauth: invalid source range")
      return -1
    }
    // A guess about the size of the key.
    if (!Memory_IsValidRange(workArea, 16)) {
      ERROR_LOG("HLE", "scePauth: invalid work area pointer")
      return -1
    }
    if (!Memory_IsValid4AlignedAddress(destLengthPtr)) {
      ERROR_LOG("HLE", "scePauth: invalid dest length pointer")
      return -1
    }
    src = Memory_GetBytes(srcPtr, srcLength)
    decryptResult = pspDecryptPRX(src, src, srcLength, Memory_GetBytes(workArea, 16))
    if (decryptResult < 0) {
      ERROR_LOG("HLE", "Pauth decryption failed 0x%08x", decryptResult)
      return decryptResult
    }
    Memory_Write_U32(decryptResult, destLengthPtr)
    return 0
  }

  function Register_scePauth() {
    RegisterHLEModule("scePauth", [
      [0xf7aa47f6, scePauth_decrypt, "scePauth_F7AA47F6", "i", "xixx"],
      [0x98b83b5d, scePauth_decrypt, "scePauth_98B83B5D", "i", "xixx"],
    ])
  }

  // scePspNpDrm_user.cpp
  var PSP_NPDRM_LICENSEE_KEY_LENGTH = 0x10
  var npdrm_licenseeKey = new Uint8Array(PSP_NPDRM_LICENSEE_KEY_LENGTH)
  var npdrm_isLicenseeKeySet = false

  function __NpDrmInit() {
    fillArray(npdrm_licenseeKey, 0)
    npdrm_isLicenseeKeySet = false
  }

  // Whether the file starts as an encrypted EDAT file, "\0PSPEDAT".
  function npdrm_isEncrypted(fileHandle) {
    var header = new Uint8Array(8)
    var magic = [0, 0x50, 0x53, 0x50, 0x45, 0x44, 0x41, 0x54]
    var originalPos = pspFileSystem_GetSeekPos(fileHandle)
    var bytesRead
    var i
    pspFileSystem_SeekFile(fileHandle, 0, FILEMOVE_BEGIN)
    bytesRead = pspFileSystem_ReadFile(fileHandle, header, 8)
    pspFileSystem_SeekFile(fileHandle, originalPos, FILEMOVE_BEGIN)
    if (bytesRead < 8) {
      return false
    }
    // JS: PPSSPP compares with the words 0x50535000 and 0x54414445, the same
    // bytes.
    for (i = 0; i < 8; i++) {
      if (header[i] !== magic[i]) {
        return false
      }
    }
    return true
  }

  function sceNpDrmSetLicenseeKey(npDrmKeyAddr) {
    if (Memory_IsValidRange(npDrmKeyAddr, PSP_NPDRM_LICENSEE_KEY_LENGTH)) {
      npdrm_licenseeKey.set(
        Memory_GetBytes(npDrmKeyAddr, PSP_NPDRM_LICENSEE_KEY_LENGTH)
      )
      npdrm_isLicenseeKeySet = true
      return 0
    }
    ERROR_LOG("sceIo", "sceNpDrmSetLicenseeKey: invalid address")
    return SCE_NPDRM_ERROR_INVALID_FILE
  }

  function sceNpDrmClearLicenseeKey() {
    __NpDrmInit()
    return 0
  }

  function sceNpDrmRenameCheck(filename) {
    WARN_LOG("sceIo", "UNIMPL sceNpDrmRenameCheck(%s)", filename)
    return 0
  }

  function sceNpDrmEdataSetupKey(edataFd) {
    var fileHandle = __IoGetFileHandleFromId(edataFd)
    var r
    var usec
    if (fileHandle === null) {
      ERROR_LOG("sceIo", "sceNpDrmEdataSetupKey: invalid file descriptor")
      return -1
    }
    if (!npdrm_isEncrypted(fileHandle)) {
      return 0
    }
    // The key is only needed for an encrypted file: the DLC of Wipeout Pure is
    // not encrypted and never sets it. An empty key is valid.
    if (!npdrm_isLicenseeKeySet) {
      ERROR_LOG("sceIo", "sceNpDrmEdataSetupKey: licensee key not set")
      return SCE_NPDRM_ERROR_NO_K_LICENSEE_SET
    }
    // The offset of the PGD, and then open it.
    usec = { value: 0 }
    r = __IoIoctl(edataFd, 0x04100002, 0x90, 0, 0, 0, usec)
    if (r >= 0) {
      r = __IoIoctl(edataFd, 0x04100001, 0, 0, 0, 0, usec)
    }
    return hleDelayResult(r < 0 ? r : 0, "io ctrl command", usec.value)
  }

  function sceNpDrmEdataGetDataSize(edataFd) {
    return sceIoIoctl(edataFd, 0x04100010, 0, 0, 0, 0)
  }

  function sceNpDrmOpen() {
    ERROR_LOG("sceIo", "UNIMPL sceNpDrmOpen()")
    return 0
  }

  // The last pass over the key of a module. It is of npdrm.prx.
  var npdrm_drmModuleKey = [
    0xba, 0x87, 0xe4, 0xab, 0x2c, 0x60, 0x5f, 0x59, 0xb8, 0x3b, 0xdb, 0xa6, 0x82,
    0xfd, 0xae, 0x14,
  ]

  // Returns the key of a module inside an EDAT container (16 bytes), or null.
  function NpDrmDeriveModuleKey(edatHeader) {
    var keyOut = new Uint8Array(16)
    var contentId = new Uint8Array(0x31)
    var flags = edatHeader[0x0f]
    var ctx = new AES_ctx()
    var i
    // The byte at 0x08 picks which fixed key to derive from the content id.
    contentId.set(edatHeader.subarray(0x10, 0x40))
    if (
      sceNpDrmGetFixedKey(
        __ChnnlsvKirkState(),
        keyOut,
        contentId,
        0x01000000 | edatHeader[0x08]
      ) !== 0
    ) {
      return null
    }
    if (flags & 1) {
      // The game gives the licensee key before it loads the module.
      if (!npdrm_isLicenseeKeySet) {
        return null
      }
      for (i = 0; i < 16; i++) {
        keyOut[i] ^= npdrm_licenseeKey[i]
      }
    }
    if (flags & 2) {
      for (i = 0; i < 16; i++) {
        keyOut[i] ^= edatHeader[0x40 + i]
      }
    }
    AES_set_key(ctx, npdrm_drmModuleKey)
    AES_decrypt(ctx, keyOut, keyOut)
    return keyOut
  }

  function Register_sceNpDrm() {
    var sceNpDrm = [
      [0xa1336091, sceNpDrmSetLicenseeKey, "sceNpDrmSetLicenseeKey", "i", "x"],
      [0x9b745542, sceNpDrmClearLicenseeKey, "sceNpDrmClearLicenseeKey", "i", ""],
      [0x275987d1, sceNpDrmRenameCheck, "sceNpDrmRenameCheck", "i", "s"],
      [0x08d98894, sceNpDrmEdataSetupKey, "sceNpDrmEdataSetupKey", "i", "x"],
      [0x219ef5cc, sceNpDrmEdataGetDataSize, "sceNpDrmEdataGetDataSize", "i", "x"],
      [0x2baa4294, sceNpDrmOpen, "sceNpDrmOpen", "i", ""],
    ]
    RegisterHLEModule("sceNpDrm", sceNpDrm)
    RegisterHLEModule("scePspNpDrm_user", sceNpDrm)
  }

  // sceG729.cpp
  function Register_sceG729() {
    RegisterHLEModule("sceG729", [
      [0x13f1028a, null, "sceG729DecodeExit", "?", ""],
      [0x17c11696, null, "sceG729DecodeInitResource", "?", ""],
      [0x3489d1f3, null, "sceG729DecodeCore", "?", ""],
      [0x55e14f75, null, "sceG729DecodeInit", "?", ""],
      [0x5a409d1b, null, "sceG729EncodeExit", "?", ""],
      [0x74804d93, null, "sceG729DecodeReset", "?", ""],
      [0x890b86ae, null, "sceG729DecodeTermResource", "?", ""],
      [0x8c87a2ca, null, "sceG729EncodeReset", "?", ""],
      [0x94714d50, null, "sceG729EncodeTermResource", "?", ""],
      [0xaa1e5462, null, "sceG729EncodeInitResource", "?", ""],
      [0xcfcd367c, null, "sceG729EncodeInit", "?", ""],
      [0xdb7259d5, null, "sceG729EncodeCore", "?", ""],
    ])
  }

  // sceSircs.cpp
  function sceSircsSend(dataAddr, count) {
    INFO_LOG("HLE", "sceSircsSend(%08x, %d)", dataAddr, count)
    return 0
  }

  function Register_sceSircs() {
    RegisterHLEModule("sceSircs", [
      [0x62411801, null, "sceSircsInit", "?", ""],
      [0x19155a2f, null, "sceSircsEnd", "?", ""],
      [0x71eef62d, sceSircsSend, "sceSircsSend", "i", "xi"],
      [0x83381633, null, "sceSircsReceive", "?", ""],
    ])
  }

  // sceChkreg.cpp
  function sceChkregCheckRegion(unknown1, unknown2) {
    // The region is correct.
    return 1
  }

  function sceChkregGetPsFlags(pPsFlags, index) {
    if (Memory_IsValid4AlignedAddress(pPsFlags)) {
      Memory_Write_U32(1, pPsFlags)
    }
    return 0
  }

  function sceChkregGetPspModel() {
    return 1
  }

  function sceChkregGetPsCode(ptr) {
    if (Memory_IsValidRange(ptr, 8)) {
      Memory_MemcpyFrom(ptr, [1, 0, 5, 0, 1, 0, 1, 0])
    }
    return 0
  }

  function Register_sceChkreg() {
    RegisterHLEModule("sceChkreg_driver", [
      [0x54495b19, sceChkregCheckRegion, "sceChkregCheckRegion", "i", "ii"],
      [0x59f8491d, sceChkregGetPsCode, "sceChkregGetPsCode", "i", "x"],
      [0x6894a027, sceChkregGetPsFlags, "sceChkregGetPsFlags", "i", "xi"],
      [0x7939c851, sceChkregGetPspModel, "sceChkregGetPspModel", "i", ""],
    ])
  }

  // sceVshBridge.cpp
  function Register_sceVshBridge() {
    RegisterHLEModule("sceVshBridge", [
      [0xc9626587, sceKernelLoadModuleBufferUsbWlan, "vshKernelLoadModuleBufferVSH", "i", "xxxx"],
      [0xc6395c03, sceCtrlReadBufferPositive, "vshCtrlReadBufferPositive", "i", "xx"],
      [0x9929dda5, sceKernelExitGame, "vshKernelExitVSH", "v", ""],
    ])
  }

  // sceResmgr.cpp
  function resmgr_isPlain(bytes, size) {
    var text = "release:"
    var i
    for (i = 0; i < 8; i++) {
      if (size < 8 || bytes[i] !== text.charCodeAt(i)) {
        return false
      }
    }
    return true
  }

  function sceResmgr_9DC14891(bufferAddr, bufferSize, resultLengthAddr) {
    var buffer
    var decrypted
    var decryptedSize
    if (bufferSize < 0 || !Memory_IsValidRange(bufferAddr, bufferSize)) {
      return -1
    }
    buffer = Memory_GetBytes(bufferAddr, bufferSize)
    if (resmgr_isPlain(buffer, bufferSize)) {
      // Already decrypted.
      if (Memory_IsValidAddress(resultLengthAddr)) {
        Memory_Write_U32(bufferSize, resultLengthAddr)
      }
      return 0
    }
    // On failure the buffer of the game is left as it was.
    decrypted = new Uint8Array(bufferSize)
    decryptedSize = pspDecryptPRX(buffer, decrypted, bufferSize)
    if (decryptedSize <= 0) {
      ERROR_LOG("sceMisc", "sceResmgr: failed to decrypt %d bytes", bufferSize)
      return -1
    }
    buffer.set(decrypted.subarray(0, decryptedSize))
    if (Memory_IsValidAddress(resultLengthAddr)) {
      Memory_Write_U32(decryptedSize, resultLengthAddr)
    }
    return 0
  }

  function Register_sceResmgr() {
    RegisterHLEModule("sceResmgr", [
      [0x9dc14891, sceResmgr_9DC14891, "sceResmgr_9DC14891", "i", "xix"],
    ])
  }

  // sceSysreg.cpp: the bits of the registers of the system that start the Media
  // Engine, returning whether they were set.
  //
  // JS: there is no Media Engine here, so the registers are only kept.
  var SYSREG_SEMA = 0
  var SYSREG_RESET = 1
  var SYSREG_BUS_CLOCK = 2
  var SYSREG_CLOCK_58 = 3
  var SYSREG_60 = 4
  var SYSREG_IO_78 = 5
  var sysreg_regs = new Int32Array(6)

  function sysreg_SetBit(reg, bit, set) {
    var old = sysreg_regs[reg]
    sysreg_regs[reg] = set ? old | bit : old & ~bit
    return old & bit ? 1 : 0
  }

  function sceSysregMeResetEnable() {
    return sysreg_SetBit(SYSREG_RESET, 0x04, true)
  }

  function sceSysregMeResetDisable() {
    return sysreg_SetBit(SYSREG_RESET, 0x04, false)
  }

  function sceSysregMeBusClockEnable() {
    return sysreg_SetBit(SYSREG_BUS_CLOCK, 0x01, true)
  }

  function sceSysregMeBusClockDisable() {
    return sysreg_SetBit(SYSREG_BUS_CLOCK, 0x01, false)
  }

  function sceSysregVmeResetEnable() {
    return sysreg_SetBit(SYSREG_RESET, 0x10, true)
  }

  function sceSysregVmeResetDisable() {
    return sysreg_SetBit(SYSREG_RESET, 0x10, false)
  }

  function sceSysregAvcResetEnable() {
    return sysreg_SetBit(SYSREG_RESET, 0x20, true)
  }

  function sceSysregAvcResetDisable() {
    return sysreg_SetBit(SYSREG_RESET, 0x20, false)
  }

  // The other CPU never has the semaphore.
  function sceSysregSemaTryLock() {
    sysreg_regs[SYSREG_SEMA] = 1
    return 0
  }

  function sceSysregSemaUnlock() {
    sysreg_regs[SYSREG_SEMA] = 0
    return 0
  }

  function sysreg_SetIndexedBit(reg, bit0, index) {
    if (index < 0 || index >= 2) {
      return 0x80000102 | 0
    }
    return sysreg_SetBit(reg, bit0 << index, true)
  }

  function sceSysreg_driver_8B1DD83A(index) {
    return sysreg_SetIndexedBit(SYSREG_BUS_CLOCK, 0x8000, index)
  }

  function sceSysreg_driver_B1751B06(index) {
    return sysreg_SetIndexedBit(SYSREG_CLOCK_58, 0x10000, index)
  }

  function sceSysreg_driver_4634C9DC(index) {
    return sysreg_SetIndexedBit(SYSREG_IO_78, 0x80, index)
  }

  function sceSysreg_driver_4B4CCE80() {
    return sysreg_SetBit(SYSREG_IO_78, 0x800, true)
  }

  function sceSysreg_driver_41B0337B(value) {
    if (value < 0 || value >= 2) {
      return 0x800001fe | 0
    }
    return sysreg_SetBit(SYSREG_60, 1 << 18, value !== 0)
  }

  function sceSysreg_driver_C36775AD(a, b) {
    WARN_LOG("ME", "UNIMPL sceSysreg_driver_C36775AD(%d, %d)", a, b)
    return 0
  }

  function Register_sceSysreg_driver() {
    var K = HLE_KERNEL_SYSCALL
    fillArray(sysreg_regs, 0)
    RegisterHLEModule("sceSysreg_driver", [
      [0xde59dacb, sceSysregMeResetEnable, "sceSysregMeResetEnable", "i", "", K],
      [0x2db0eb28, sceSysregMeResetDisable, "sceSysregMeResetDisable", "i", "", K],
      [0x44f6cda7, sceSysregMeBusClockEnable, "sceSysregMeBusClockEnable", "i", "", K],
      [0x158ad4fc, sceSysregMeBusClockDisable, "sceSysregMeBusClockDisable", "i", "", K],
      [0xd20581ea, sceSysregVmeResetEnable, "sceSysregVmeResetEnable", "i", "", K],
      [0x7558064a, sceSysregVmeResetDisable, "sceSysregVmeResetDisable", "i", "", K],
      [0x9bb70d34, sceSysregAvcResetEnable, "sceSysregAvcResetEnable", "i", "", K],
      [0xfd6c562b, sceSysregAvcResetDisable, "sceSysregAvcResetDisable", "i", "", K],
      // 3.71 and later.
      [0xa9997109, sceSysregMeResetEnable, "sceSysregMeResetEnable371", "i", "", K],
      [0x76220e94, sceSysregMeResetDisable, "sceSysregMeResetDisable371", "i", "", K],
      [0x3199cf1c, sceSysregMeBusClockEnable, "sceSysregMeBusClockEnable371", "i", "", K],
      // 6.60 and 6.61.
      [0x457feba9, sceSysregMeResetEnable, "sceSysregMeResetEnable660", "i", "", K],
      [0x48f1c4ad, sceSysregMeResetDisable, "sceSysregMeResetDisable660", "i", "", K],
      [0x38527743, sceSysregMeBusClockEnable, "sceSysregMeBusClockEnable660", "i", "", K],
      [0x0ae8e549, sceSysregAvcResetEnable, "sceSysregAvcResetEnable660", "i", "", K],
      [0x8b1dd83a, sceSysreg_driver_8B1DD83A, "sceSysreg_driver_8B1DD83A", "i", "i", K],
      [0xb1751b06, sceSysreg_driver_B1751B06, "sceSysreg_driver_B1751B06", "i", "i", K],
      [0x4634c9dc, sceSysreg_driver_4634C9DC, "sceSysreg_driver_4634C9DC", "i", "i", K],
      [0x4b4cce80, sceSysreg_driver_4B4CCE80, "sceSysreg_driver_4B4CCE80", "i", "", K],
      [0x41b0337b, sceSysreg_driver_41B0337B, "sceSysreg_driver_41B0337B", "i", "i", K],
      [0xc36775ad, sceSysreg_driver_C36775AD, "sceSysreg_driver_C36775AD", "i", "ii", K],
      [0x0143e8a8, sceSysregSemaTryLock, "sceSysregSemaTryLock660", "i", "", K],
      [0xdb97c70e, sceSysregSemaUnlock, "sceSysregSemaUnlock660", "i", "", K],
    ])
  }

  // JS: the list of handlers is made by the Media Engine of PPSSPP, so these do
  // what it does without one.
  function sceKernelReferSysEventHandler() {
    return 0
  }

  function sceKernelUnregisterSysEventHandler(handler) {
    WARN_LOG("ME", "sceKernelUnregisterSysEventHandler(%08x): no handlers", handler)
    return 0
  }

  function sceKernelRegisterSysEventHandler(handler) {
    if (!Memory_IsValid4AlignedRange(handler, 0x40)) {
      return -1
    }
    return 0
  }

  function Register_sceSysEventForKernel() {
    var K = HLE_KERNEL_SYSCALL
    RegisterHLEModule("sceSysEventForKernel", [
      [0x68d55505, sceKernelReferSysEventHandler, "sceKernelReferSysEventHandler", "x", "", K],
      [0xd7d3fdcd, sceKernelUnregisterSysEventHandler, "sceKernelUnregisterSysEventHandler", "i", "x", K],
      [0xcd9e4bb5, sceKernelRegisterSysEventHandler, "sceKernelRegisterSysEventHandler", "i", "x", K],
    ])
  }

  // sceMp4.cpp. What PPSSPP does: nothing plays, and the calls succeed.
  function sceMp4Init() {
    return 0
  }

  function mp4_unimpl() {
    ERROR_LOG("ME", "UNIMPL sceMp4")
    return 0
  }

  function sceMp4GetNumberOfSpecificTrack() {
    ERROR_LOG("ME", "UNIMPL sceMp4GetNumberOfSpecificTrack()")
    return 1
  }

  function sceMp4TrackSampleBufQueryMemSize(unknown1, unknown2, unknown3, unknown4, unknown5) {
    var a = imul(unknown2, unknown3) >>> 0
    var b = (unknown4 << 1) >>> 0
    return ((a > b ? a : b) + (unknown2 << 6) + unknown5 + 256) >>> 0
  }

  function Register_sceMp4() {
    var U = mp4_unimpl
    RegisterHLEModule("sceMp4", [
      [0x68651cbc, sceMp4Init, "sceMp4Init", "x", ""],
      [0x9042b257, U, "sceMp4Finish", "x", ""],
      [0xb1221ee7, U, "sceMp4Create", "x", "xxxx"],
      [0x538c2057, U, "sceMp4Delete", "x", "x"],
      [0x113e9e7b, U, "sceMp4GetNumberOfMetaData", "x", ""],
      [0x7443af1d, U, "sceMp4GetMovieInfo", "x", "xx"],
      [0x5eb65f26, sceMp4GetNumberOfSpecificTrack, "sceMp4GetNumberOfSpecificTrack", "x", ""],
      [0x7adfd01c, U, "sceMp4RegistTrack", "x", "xxxxx"],
      [0xbca9389c, sceMp4TrackSampleBufQueryMemSize, "sceMp4TrackSampleBufQueryMemSize", "x", "xxxxx"],
      [0x9c8f4fc1, U, "sceMp4TrackSampleBufConstruct", "x", "xxxxxxx"],
      [0x0f0187d2, U, "sceMp4GetAvcTrackInfoData", "x", ""],
      [0x9ce6f5cf, U, "sceMp4GetAacTrackInfoData", "x", ""],
      [0x4ed4ab1e, U, "sceMp4AacDecodeInitResource", "x", "i"],
      [0x10ee0d2c, U, "sceMp4AacDecodeInit", "x", "i"],
      [0x496e8a65, U, "sceMp4TrackSampleBufFlush", "x", ""],
      [0xb4b400d1, U, "sceMp4GetSampleNumWithTimeStamp", "x", ""],
      [0xf7c51ec1, U, "sceMp4GetSampleInfo", "x", ""],
      [0x74a1ca3e, U, "sceMp4SearchSyncSampleNum", "x", ""],
      [0xd8250b75, null, "sceMp4PutSampleNum", "?", ""],
      [0x8754ecb8, U, "sceMp4TrackSampleBufAvailableSize", "x", "xppp"],
      [0x31bcd7e0, null, "sceMp4TrackSampleBufPut", "?", ""],
      [0x5601a6f0, U, "sceMp4GetAacAu", "x", "xxxx"],
      [0x7663cb5c, U, "sceMp4AacDecode", "x", "xxxxx"],
      [0x503a3cba, U, "sceMp4GetAvcAu", "x", "xxxx"],
      [0x01c76489, null, "sceMp4TrackSampleBufDestruct", "?", ""],
      [0x6710fe77, null, "sceMp4UnregistTrack", "?", ""],
      [0x5d72b333, null, "sceMp4AacDecodeExit", "?", ""],
      [0x7d332394, null, "sceMp4AacDecodeTermResource", "?", ""],
      [0x131bde57, U, "sceMp4InitAu", "x", "xxx"],
      [0x17eaa97d, null, "sceMp4GetAvcAuWithoutSampleBuf", "?", ""],
      [0x28ccb940, null, "sceMp4GetTrackEditList", "?", ""],
      [0x3069c2b5, null, "sceMp4GetAvcParamSet", "?", ""],
      [0xd2ac9a7e, null, "sceMp4GetMetaData", "?", ""],
      [0x4fb5b756, null, "sceMp4GetMetaDataInfo", "?", ""],
      [0x427bef7f, null, "sceMp4GetTrackNumOfEditList", "?", ""],
      [0x532029b8, null, "sceMp4GetAacAuWithoutSampleBuf", "?", ""],
      [0xa6c724dc, null, "sceMp4GetSampleNum", "?", ""],
      [0x3c2183c7, null, "mp4msv_3C2183C7", "?", ""],
      [0x9ca13d1a, null, "mp4msv_9CA13D1A", "?", ""],
    ])
  }

  function Register_mp4msv() {
    RegisterHLEModule("mp4msv", [
      [0x3c2183c7, mp4_unimpl, "mp4msv_3C2183C7", "x", "xx"],
      [0x9ca13d1a, mp4_unimpl, "mp4msv_9CA13D1A", "x", "xx"],
    ])
  }

  // sceAac.cpp. The context (AuCtx) and its decoder are those of sceMp3
  // (Core/HW/SimpleAudioDec.cpp).
  var ERROR_AAC_INVALID_ADDRESS = 0x80691002
  var ERROR_AAC_INVALID_PARAMETER = 0x80691003
  var g_aacMap = {}

  function getAacCtx(id) {
    if (!g_aacMap.hasOwnProperty(id)) {
      ERROR_LOG("ME", "bad aac id %08x", id)
      return null
    }
    return g_aacMap[id]
  }

  function __AACShutdown() {
    g_aacMap = {}
  }

  function sceAacExit(id) {
    if (!getAacCtx(id)) {
      return -1
    }
    delete g_aacMap[id]
    return 0
  }

  function sceAacInit(id) {
    var aac
    if (!Memory_IsValidRange(id, 36)) {
      return ERROR_AAC_INVALID_ADDRESS
    }
    aac = new AuCtx()
    aac.startPos = Memory_Read_U64(id)
    aac.endPos = Memory_Read_U32(id + 8) >>> 0
    aac.AuBuf = Memory_Read_U32(id + 16) >>> 0
    aac.AuBufSize = Memory_Read_U32(id + 20) >>> 0
    aac.PCMBuf = Memory_Read_U32(id + 24) >>> 0
    aac.PCMBufSize = Memory_Read_U32(id + 28) >>> 0
    aac.freq = Memory_Read_U32(id + 32) | 0
    if (aac.AuBuf === 0 || aac.PCMBuf === 0) {
      ERROR_LOG("ME", "sceAacInit() invalid address AuBuf %08x PCMBuf %08x", aac.AuBuf, aac.PCMBuf)
      return ERROR_AAC_INVALID_ADDRESS
    }
    if (aac.startPos > aac.endPos) {
      ERROR_LOG("ME", "sceAacInit() startPos %d endPos %d", aac.startPos, aac.endPos)
      return ERROR_AAC_INVALID_PARAMETER
    }
    if (aac.AuBufSize < 8192 || aac.PCMBufSize < 8192) {
      ERROR_LOG("ME", "sceAacInit() bufferSize %d outputSize %d", aac.AuBufSize, aac.PCMBufSize)
      return ERROR_AAC_INVALID_PARAMETER
    }
    if (aac.freq !== 24000 && aac.freq !== 32000 && aac.freq !== 44100 && aac.freq !== 48000) {
      ERROR_LOG("ME", "sceAacInit() freq %d", aac.freq)
      return ERROR_AAC_INVALID_PARAMETER
    }
    aac.Channels = 2
    aac.MaxOutputSample = aac.PCMBufSize >>> 2
    aac.SetReadPos(aac.startPos)
    aac.decoder = CreateAudioDecoder(PSP_CODEC_AAC)
    g_aacMap[id] = aac
    return id
  }

  function sceAacInitResource(numberIds) {
    return 0
  }

  function sceAacTermResource() {
    ERROR_LOG("ME", "UNIMPL sceAacTermResource()")
    return 0
  }

  // Returns the size of the pcm, or an error below 0.
  function sceAacDecode(id, pcmAddr) {
    var ctx = getAacCtx(id)
    return ctx ? ctx.AuDecode(pcmAddr) : -1
  }

  function sceAacGetLoopNum(id) {
    var ctx = getAacCtx(id)
    return ctx ? ctx.LoopNum : -1
  }

  function sceAacSetLoopNum(id, loop) {
    var ctx = getAacCtx(id)
    if (!ctx) {
      return -1
    }
    ctx.LoopNum = loop
    return 0
  }

  // 1 to read more data, 0 not to.
  function sceAacCheckStreamDataNeeded(id) {
    var ctx = getAacCtx(id)
    return ctx ? ctx.AuCheckStreamDataNeeded() : -1
  }

  function sceAacNotifyAddStreamData(id, size) {
    var ctx = getAacCtx(id)
    return ctx ? ctx.AuNotifyAddStreamData(size) : -1
  }

  function sceAacGetInfoToAddStreamData(id, buff, size, srcPos) {
    var ctx = getAacCtx(id)
    return ctx ? ctx.AuGetInfoToAddStreamData(buff, size, srcPos) : -1
  }

  function sceAacGetMaxOutputSample(id) {
    var ctx = getAacCtx(id)
    return ctx ? ctx.MaxOutputSample : -1
  }

  function sceAacGetSumDecodedSample(id) {
    var ctx = getAacCtx(id)
    return ctx ? ctx.SumDecodedSamples : -1
  }

  function sceAacResetPlayPosition(id) {
    var ctx = getAacCtx(id)
    return ctx ? ctx.AuResetPlayPosition() : -1
  }

  function Register_sceAac() {
    RegisterHLEModule("sceAac", [
      [0xe0c89aca, sceAacInit, "sceAacInit", "x", "x"],
      [0x33b8c009, sceAacExit, "sceAacExit", "x", "x"],
      [0x5cffc57c, sceAacInitResource, "sceAacInitResource", "x", "x"],
      [0x23d35cae, sceAacTermResource, "sceAacTermResource", "x", ""],
      [0x7e4cfee4, sceAacDecode, "sceAacDecode", "x", "xx"],
      [0x523347d9, sceAacGetLoopNum, "sceAacGetLoopNum", "x", "x"],
      [0xbbdd6403, sceAacSetLoopNum, "sceAacSetLoopNum", "x", "xi"],
      [0xd7c51541, sceAacCheckStreamDataNeeded, "sceAacCheckStreamDataNeeded", "i", "x"],
      [0xac6dcbe3, sceAacNotifyAddStreamData, "sceAacNotifyAddStreamData", "x", "xi"],
      [0x02098c69, sceAacGetInfoToAddStreamData, "sceAacGetInfoToAddStreamData", "x", "xxxx"],
      [0x6dc7758a, sceAacGetMaxOutputSample, "sceAacGetMaxOutputSample", "x", "x"],
      [0x506bf66c, sceAacGetSumDecodedSample, "sceAacGetSumDecodedSample", "x", "x"],
      [0xd2da2bba, sceAacResetPlayPosition, "sceAacResetPlayPosition", "x", "x"],
      [0xe955e83a, null, "sceAacLowLevelInit", "?", ""],
      [0xfa01fcb6, null, "sceAacLowLevelDecode", "?", ""],
    ])
  }

  // ext/jpge/jpgd.cpp: the JPEG decoder (baseline and progressive, by Rich
  // Geldreich, public domain), with the same arithmetic.
  //
  // JS: the coefficients of the whole image are read first and the lines are
  // made at the end, so that the chroma filter needs no pair of buffers. An
  // error is thrown and decompress_jpeg_image_from_memory returns null.
  var jpgd_ZAG = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40,
    48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29,
    22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54,
    47, 55, 62, 63,
  ]
  var JPGD_MAX_SIZE = 8192
  var jpgd_temp = new Int32Array(64)
  var jpgd_crr = null
  var jpgd_cbb = null
  var jpgd_crg = null
  var jpgd_cbg = null

  function jpgd_stop(text) {
    throw new Error("jpgd: " + text)
  }

  function JpgdDecoder(data, size) {
    this.data = data
    this.size = size
    this.pos = 0
    this.temFlag = 0
    this.bitBuf = 0
    this.bitCount = 0
    this.width = 0
    this.height = 0
    this.progressive = false
    this.restartInterval = 0
    this.quant = [null, null, null, null]
    this.huff = [null, null, null, null, null, null, null, null]
    this.comps = []
    this.scan = []
    this.spectralStart = 0
    this.spectralEnd = 63
    this.successiveHigh = 0
    this.successiveLow = 0
    this.eobRun = 0
    this.maxH = 1
    this.maxV = 1
    this.mcusPerRow = 0
    this.mcusPerCol = 0
  }

  // At the end of the data it gives the marker of the end of the image.
  JpgdDecoder.prototype.get_char = function () {
    if (this.pos >= this.size) {
      this.temFlag ^= 1
      return this.temFlag ? 0xff : 0xd9
    }
    return this.data[this.pos++]
  }

  JpgdDecoder.prototype.get_u16 = function () {
    var hi = this.get_char()
    return (hi << 8) | this.get_char()
  }

  // In a scan: a marker stays where it is, and gives ones from there on.
  JpgdDecoder.prototype.fill = function () {
    var c
    while (this.bitCount <= 16) {
      c = 0xff
      if (this.pos < this.size) {
        c = this.data[this.pos]
        if (c !== 0xff) {
          this.pos++
        } else if (this.pos + 1 < this.size && this.data[this.pos + 1] === 0) {
          this.pos += 2
        }
      }
      this.bitBuf = (this.bitBuf << 8) | c
      this.bitCount += 8
    }
  }

  JpgdDecoder.prototype.get_bits = function (n) {
    if (n === 0) {
      return 0
    }
    if (this.bitCount < n) {
      this.fill()
    }
    this.bitCount -= n
    return (this.bitBuf >>> this.bitCount) & ((1 << n) - 1)
  }

  JpgdDecoder.prototype.huff_decode = function (h) {
    var code
    var len
    var v
    if (this.bitCount < 16) {
      this.fill()
    }
    code = (this.bitBuf >>> (this.bitCount - 16)) & 0xffff
    v = h.look[code >> 7]
    if (v !== 0) {
      this.bitCount -= v >> 8
      return v & 0xff
    }
    for (len = 10; len <= 16; len++) {
      if (code >> (16 - len) <= h.maxCode[len]) {
        this.bitCount -= len
        return h.val[(code >> (16 - len)) + h.delta[len]]
      }
    }
    // A code that is not in the table is symbol 0.
    this.bitCount -= 16
    return 0
  }

  function jpgd_extend(x, s) {
    return x < 1 << (s - 1) ? x + 1 - (1 << s) : x
  }

  JpgdDecoder.prototype.read_dht_marker = function () {
    var left = this.get_u16() - 2
    var index
    var num
    var val
    var count
    var i
    while (left > 0) {
      index = this.get_char()
      num = [0]
      count = 0
      for (i = 1; i <= 16; i++) {
        num[i] = this.get_char()
        count += num[i]
      }
      if (count > 255) {
        jpgd_stop("bad DHT counts")
      }
      val = new Uint8Array(256)
      for (i = 0; i < count; i++) {
        val[i] = this.get_char()
      }
      left -= 1 + 16 + count
      index = (index & 0x0f) + ((index & 0x10) >> 4) * 4
      if (left < 0 || index >= 8) {
        jpgd_stop("bad DHT")
      }
      this.huff[index] = jpgd_make_huff_table(num, val)
    }
  }

  // look: for the first 9 bits of a code, (its length << 8) | symbol, or 0.
  function jpgd_make_huff_table(num, val) {
    var look = new Uint16Array(512)
    var maxCode = new Int32Array(17)
    var delta = new Int32Array(17)
    var code = 0
    var p = 0
    var i
    var j
    var len
    for (len = 1; len <= 16; len++) {
      delta[len] = p - code
      for (i = 0; i < num[len]; i++) {
        if (len <= 9) {
          for (j = 0; j < 1 << (9 - len); j++) {
            look[((code << (9 - len)) + j) & 511] = (len << 8) | val[p]
          }
        }
        code++
        p++
      }
      maxCode[len] = num[len] ? code - 1 : -1
      code <<= 1
    }
    return { look: look, maxCode: maxCode, delta: delta, val: val }
  }

  JpgdDecoder.prototype.read_dqt_marker = function () {
    var left = this.get_u16() - 2
    var n
    var prec
    var i
    var q
    while (left > 0) {
      n = this.get_char()
      prec = n >> 4
      n &= 0x0f
      if (n >= 4) {
        jpgd_stop("bad DQT table")
      }
      q = new Int16Array(64)
      for (i = 0; i < 64; i++) {
        q[i] = prec ? this.get_u16() : this.get_char()
      }
      left -= prec ? 129 : 65
      if (left < 0) {
        jpgd_stop("bad DQT length")
      }
      this.quant[n] = q
    }
  }

  JpgdDecoder.prototype.read_sof_marker = function () {
    var left = this.get_u16()
    var count
    var i
    var id
    var samp
    if (this.get_char() !== 8) {
      jpgd_stop("bad precision")
    }
    this.height = this.get_u16()
    this.width = this.get_u16()
    count = this.get_char()
    if (this.width < 1 || this.height < 1 || count > 4 || left !== count * 3 + 8) {
      jpgd_stop("bad SOF")
    }
    for (i = 0; i < count; i++) {
      id = this.get_char()
      samp = this.get_char()
      this.comps.push({
        id: id,
        h: samp >> 4,
        v: samp & 15,
        quant: this.get_char(),
        dcTab: 0,
        acTab: 0,
        lastDC: 0,
        blocksX: 0, // in the image
        blocksY: 0,
        stride: 0, // blocks of a row of the buffer
        coeffs: null,
        plane: null,
      })
    }
  }

  JpgdDecoder.prototype.skip_variable_marker = function () {
    var left = this.get_u16()
    if (left < 2) {
      jpgd_stop("bad marker")
    }
    this.pos = Math.min(this.pos + left - 2, this.size)
  }

  JpgdDecoder.prototype.read_sos_marker = function () {
    var left = this.get_u16() - 3
    var n = this.get_char()
    var i
    var j
    var id
    var c
    var comp
    if (left !== n * 2 + 3 || n < 1 || n > 4) {
      jpgd_stop("bad SOS length")
    }
    this.scan = []
    for (i = 0; i < n; i++) {
      id = this.get_char()
      c = this.get_char()
      comp = null
      for (j = 0; j < this.comps.length && !comp; j++) {
        comp = this.comps[j].id === id ? this.comps[j] : null
      }
      if (!comp) {
        jpgd_stop("bad SOS component")
      }
      comp.dcTab = c >> 4
      comp.acTab = (c & 15) + 4
      if (comp.dcTab >= 8 || comp.acTab >= 8) {
        jpgd_stop("bad table")
      }
      this.scan.push(comp)
    }
    this.spectralStart = this.get_char()
    this.spectralEnd = this.get_char()
    c = this.get_char()
    this.successiveHigh = c >> 4
    this.successiveLow = c & 15
    if (!this.progressive) {
      this.spectralStart = 0
      this.spectralEnd = 63
    }
  }

  // Reads the tables up to a frame, a scan or the end, and returns its marker.
  JpgdDecoder.prototype.process_markers = function () {
    var c
    for (;;) {
      do {
        do {
          c = this.get_char()
        } while (c !== 0xff)
        do {
          c = this.get_char()
        } while (c === 0xff)
      } while (c === 0)
      if (c === 0xc4) {
        this.read_dht_marker()
      } else if (c === 0xdb) {
        this.read_dqt_marker()
      } else if (c === 0xdd) {
        if (this.get_u16() !== 4) {
          jpgd_stop("bad DRI length")
        }
        this.restartInterval = this.get_u16()
      } else if (c === 0xcc || c === 0xc8 || c === 1 || (c >= 0xd0 && c <= 0xd7)) {
        jpgd_stop("unexpected marker")
      } else if ((c >= 0xc0 && c <= 0xcf) || (c >= 0xd8 && c <= 0xda)) {
        return c
      } else {
        this.skip_variable_marker()
      }
    }
  }

  JpgdDecoder.prototype.locate_sof_marker = function () {
    var last = this.get_char()
    var c = this.get_char()
    var left = 4096
    while (last !== 0xff || c !== 0xd8) {
      if (--left === 0 || (last === 0xff && c === 0xd9)) {
        jpgd_stop("not a JPEG")
      }
      last = c
      c = this.get_char()
    }
    c = this.process_markers()
    if (c !== 0xc0 && c !== 0xc1 && c !== 0xc2) {
      jpgd_stop("unsupported marker")
    }
    this.progressive = c === 0xc2
    this.read_sof_marker()
  }

  JpgdDecoder.prototype.init_frame = function () {
    var i
    var c
    var n = this.comps.length
    if (n !== 1 && n !== 3) {
      jpgd_stop("unsupported colorspace")
    }
    for (i = 0; i < n; i++) {
      c = this.comps[i]
      if (
        c.h < 1 ||
        c.v < 1 ||
        c.h > (i === 0 && n === 3 ? 2 : 1) ||
        c.v > (i === 0 && n === 3 ? 2 : 1) ||
        c.quant >= 4
      ) {
        jpgd_stop("unsupported sampling factors")
      }
    }
    this.maxH = this.comps[0].h
    this.maxV = this.comps[0].v
    this.mcusPerRow = Math.ceil(this.width / (8 * this.maxH))
    this.mcusPerCol = Math.ceil(this.height / (8 * this.maxV))
    for (i = 0; i < n; i++) {
      c = this.comps[i]
      c.blocksX = Math.ceil(Math.ceil((this.width * c.h) / this.maxH) / 8)
      c.blocksY = Math.ceil(Math.ceil((this.height * c.v) / this.maxV) / 8)
      c.stride = this.mcusPerRow * c.h
      c.coeffs = new Int16Array(c.stride * this.mcusPerCol * c.v * 64)
    }
  }

  JpgdDecoder.prototype.decode_block = function (c, p) {
    var coeffs = c.coeffs
    var ac = this.huff[c.acTab]
    var s = this.huff_decode(this.huff[c.dcTab])
    var k
    var r
    if (s >= 16) {
      jpgd_stop("bad DC")
    }
    if (s) {
      c.lastDC += jpgd_extend(this.get_bits(s), s)
    }
    coeffs[p] = c.lastDC
    for (k = 1; k < 64; k++) {
      s = this.huff_decode(ac)
      r = s >> 4
      s &= 15
      if (s) {
        k += r
        if (k > 63) {
          jpgd_stop("bad AC")
        }
        coeffs[p + jpgd_ZAG[k]] = jpgd_extend(this.get_bits(s), s)
      } else if (r === 15) {
        if (k + 16 > 64) {
          jpgd_stop("bad AC run")
        }
        k += 15
      } else {
        break
      }
    }
  }

  JpgdDecoder.prototype.decode_block_dc_first = function (c, p) {
    var s = this.huff_decode(this.huff[c.dcTab])
    if (s >= 16) {
      jpgd_stop("bad DC")
    }
    if (s) {
      c.lastDC += jpgd_extend(this.get_bits(s), s)
    }
    c.coeffs[p] = c.lastDC << this.successiveLow
  }

  JpgdDecoder.prototype.decode_block_dc_refine = function (c, p) {
    if (this.get_bits(1)) {
      c.coeffs[p] |= 1 << this.successiveLow
    }
  }

  JpgdDecoder.prototype.decode_block_ac_first = function (c, p) {
    var k
    var s
    var r
    if (this.eobRun) {
      this.eobRun--
      return
    }
    for (k = this.spectralStart; k <= this.spectralEnd; k++) {
      s = this.huff_decode(this.huff[c.acTab])
      r = s >> 4
      s &= 15
      if (s) {
        k += r
        if (k > 63) {
          jpgd_stop("bad AC")
        }
        c.coeffs[p + jpgd_ZAG[k]] =
          jpgd_extend(this.get_bits(s), s) << this.successiveLow
      } else if (r === 15) {
        k += 15
        if (k > 63) {
          jpgd_stop("bad AC run")
        }
      } else {
        this.eobRun = (1 << r) + this.get_bits(r) - 1
        break
      }
    }
  }

  JpgdDecoder.prototype.refine = function (coeffs, i) {
    var p1 = 1 << this.successiveLow
    if (this.get_bits(1) && (coeffs[i] & p1) === 0) {
      coeffs[i] += coeffs[i] >= 0 ? p1 : -p1
    }
  }

  JpgdDecoder.prototype.decode_block_ac_refine = function (c, p) {
    var coeffs = c.coeffs
    var k = this.spectralStart
    var s
    var r
    var i
    if (this.eobRun === 0) {
      for (; k <= this.spectralEnd; k++) {
        s = this.huff_decode(this.huff[c.acTab])
        r = s >> 4
        s &= 15
        if (s) {
          if (s !== 1) {
            jpgd_stop("bad AC refinement")
          }
          s = this.get_bits(1) ? 1 << this.successiveLow : -1 << this.successiveLow
        } else if (r !== 15) {
          this.eobRun = (1 << r) + this.get_bits(r)
          break
        }
        do {
          i = p + jpgd_ZAG[k]
          if (coeffs[i] !== 0) {
            this.refine(coeffs, i)
          } else if (--r < 0) {
            break
          }
          k++
        } while (k <= this.spectralEnd)
        if (s && k < 64) {
          coeffs[p + jpgd_ZAG[k]] = s
        }
      }
    }
    if (this.eobRun > 0) {
      for (; k <= this.spectralEnd; k++) {
        i = p + jpgd_ZAG[k]
        if (coeffs[i] !== 0) {
          this.refine(coeffs, i)
        }
      }
      this.eobRun--
    }
  }

  JpgdDecoder.prototype.process_restart = function (num) {
    var i
    var c = 0
    this.bitCount = 0
    for (i = 1536; i > 0; i--) {
      if (this.get_char() === 0xff) {
        break
      }
    }
    for (; i > 0; i--) {
      c = this.get_char()
      if (c !== 0xff) {
        break
      }
    }
    if (i === 0 || c !== 0xd0 + num) {
      jpgd_stop("bad restart marker")
    }
    this.reset_scan()
  }

  JpgdDecoder.prototype.reset_scan = function () {
    var i
    for (i = 0; i < this.comps.length; i++) {
      this.comps[i].lastDC = 0
    }
    this.eobRun = 0
    this.bitCount = 0
  }

  JpgdDecoder.prototype.decode_scan = function () {
    var dcOnly = this.spectralStart === 0
    var single = this.scan.length === 1
    var c = this.scan[0]
    var cols = single ? c.blocksX : this.mcusPerRow
    var rows = single ? c.blocksY : this.mcusPerCol
    var left = this.restartInterval
    var restartNum = 0
    var name
    var i
    var x
    var y
    var bx
    var by
    if (!this.progressive) {
      name = "decode_block"
    } else {
      if (this.spectralStart > this.spectralEnd || this.spectralEnd > 63) {
        jpgd_stop("bad spectral range")
      }
      if (dcOnly ? this.spectralEnd !== 0 : !single) {
        jpgd_stop("bad spectral range")
      }
      if (this.successiveHigh && this.successiveLow !== this.successiveHigh - 1) {
        jpgd_stop("bad successive approximation")
      }
      name =
        (dcOnly ? "decode_block_dc_" : "decode_block_ac_") +
        (this.successiveHigh ? "refine" : "first")
    }
    for (i = 0; i < this.scan.length; i++) {
      if (
        (this.spectralStart === 0 && !this.huff[this.scan[i].dcTab]) ||
        (this.spectralEnd > 0 && !this.huff[this.scan[i].acTab]) ||
        !this.quant[this.scan[i].quant]
      ) {
        jpgd_stop("undefined table")
      }
    }
    this.reset_scan()
    for (y = 0; y < rows; y++) {
      for (x = 0; x < cols; x++) {
        if (this.restartInterval && left === 0) {
          this.process_restart(restartNum)
          restartNum = (restartNum + 1) & 7
          left = this.restartInterval
        }
        if (single) {
          this[name](c, (y * c.stride + x) * 64)
        } else {
          for (i = 0; i < this.scan.length; i++) {
            c = this.scan[i]
            for (by = 0; by < c.v; by++) {
              for (bx = 0; bx < c.h; bx++) {
                this[name](c, ((y * c.v + by) * c.stride + x * c.h + bx) * 64)
              }
            }
          }
        }
        left--
      }
    }
    this.bitCount = 0
  }

  // JS: PPSSPP only reads one scan of a baseline image. Here there may be more.
  JpgdDecoder.prototype.decode = function () {
    var marker
    var scans = 0
    var seen = 0
    this.init_frame()
    for (;;) {
      // After the last scan of a baseline image an error does not matter.
      if (!this.progressive && seen >= this.comps.length) {
        break
      }
      marker = this.process_markers()
      if (marker === 0xd9 && scans > 0) {
        break
      }
      if (marker !== 0xda || ++scans > 1000) {
        jpgd_stop("unexpected marker")
      }
      this.read_sos_marker()
      this.decode_scan()
      seen += this.scan.length
    }
  }

  // The IDCT of a component, into its plane.
  JpgdDecoder.prototype.transform = function (c) {
    var stride = c.stride * 8
    var blocks = c.coeffs.length >> 6
    var q = this.quant[c.quant]
    var i
    if (!q) {
      jpgd_stop("undefined quant table")
    }
    c.plane = new Uint8Array(c.coeffs.length)
    for (i = 0; i < blocks; i++) {
      jpgd_idct(
        c.coeffs,
        i * 64,
        q,
        c.plane,
        Math.floor(i / c.stride) * 8 * stride + (i % c.stride) * 8,
        stride
      )
    }
  }

  function jpgd_idct(src, p, quant, dst, d, stride) {
    var t = jpgd_temp
    var k
    var i
    var last = 0
    var z1
    var z2
    var z3
    var tmp0
    var tmp1
    var tmp2
    var tmp3
    var tmp10
    var tmp11
    var tmp12
    var tmp13
    var a0
    var a1
    var a2
    var a3
    var bz1
    var bz2
    var bz3
    var bz4
    var bz5

    for (i = 0; i < 64; i++) {
      k = jpgd_ZAG[i]
      t[k] = (src[p + k] * quant[i] << 16) >> 16
      if (t[k] !== 0) {
        last = i
      }
    }
    if (last === 0) {
      k = ((t[0] + 4) >> 3) + 128
      k = k < 0 ? 0 : k > 255 ? 255 : k
      for (i = 0; i < 8; i++) {
        dst[d] = k
        dst[d + 1] = k
        dst[d + 2] = k
        dst[d + 3] = k
        dst[d + 4] = k
        dst[d + 5] = k
        dst[d + 6] = k
        dst[d + 7] = k
        d += stride
      }
      return
    }

    for (k = 0; k < 64; k += 8) {
      z2 = t[k + 2]
      z3 = t[k + 6]
      a0 = t[k + 7]
      a1 = t[k + 5]
      a2 = t[k + 3]
      a3 = t[k + 1]
      if ((z2 | z3 | a0 | a1 | a2 | a3 | t[k + 4]) === 0) {
        z1 = t[k] << 2
        t[k] = z1
        t[k + 1] = z1
        t[k + 2] = z1
        t[k + 3] = z1
        t[k + 4] = z1
        t[k + 5] = z1
        t[k + 6] = z1
        t[k + 7] = z1
        continue
      }
      z1 = (z2 + z3) * 4433
      tmp2 = z1 - z3 * 15137
      tmp3 = z1 + z2 * 6270
      tmp0 = (t[k] + t[k + 4]) << 13
      tmp1 = (t[k] - t[k + 4]) << 13
      tmp10 = tmp0 + tmp3
      tmp13 = tmp0 - tmp3
      tmp11 = tmp1 + tmp2
      tmp12 = tmp1 - tmp2
      bz1 = (a0 + a3) * -7373
      bz2 = (a1 + a2) * -20995
      bz3 = a0 + a2
      bz4 = a1 + a3
      bz5 = (bz3 + bz4) * 9633
      bz3 = bz3 * -16069 + bz5
      bz4 = bz4 * -3196 + bz5
      a0 = a0 * 2446 + bz1 + bz3
      a1 = a1 * 16819 + bz2 + bz4
      a2 = a2 * 25172 + bz2 + bz3
      a3 = a3 * 12299 + bz1 + bz4
      t[k] = (tmp10 + a3 + 1024) >> 11
      t[k + 7] = (tmp10 - a3 + 1024) >> 11
      t[k + 1] = (tmp11 + a2 + 1024) >> 11
      t[k + 6] = (tmp11 - a2 + 1024) >> 11
      t[k + 2] = (tmp12 + a1 + 1024) >> 11
      t[k + 5] = (tmp12 - a1 + 1024) >> 11
      t[k + 3] = (tmp13 + a0 + 1024) >> 11
      t[k + 4] = (tmp13 - a0 + 1024) >> 11
    }

    // 33685504 is the 128 of the level and the rounding, both before >> 18.
    for (k = 0; k < 8; k++) {
      z2 = t[k + 16]
      z3 = t[k + 48]
      a0 = t[k + 56]
      a1 = t[k + 40]
      a2 = t[k + 24]
      a3 = t[k + 8]
      z1 = (z2 + z3) * 4433
      tmp2 = z1 - z3 * 15137
      tmp3 = z1 + z2 * 6270
      tmp0 = ((t[k] + t[k + 32]) << 13) + 33685504
      tmp1 = ((t[k] - t[k + 32]) << 13) + 33685504
      tmp10 = tmp0 + tmp3
      tmp13 = tmp0 - tmp3
      tmp11 = tmp1 + tmp2
      tmp12 = tmp1 - tmp2
      bz1 = (a0 + a3) * -7373
      bz2 = (a1 + a2) * -20995
      bz3 = a0 + a2
      bz4 = a1 + a3
      bz5 = (bz3 + bz4) * 9633
      bz3 = bz3 * -16069 + bz5
      bz4 = bz4 * -3196 + bz5
      a0 = a0 * 2446 + bz1 + bz3
      a1 = a1 * 16819 + bz2 + bz4
      a2 = a2 * 25172 + bz2 + bz3
      a3 = a3 * 12299 + bz1 + bz4
      i = d + k
      dst[i] = jpgd_clamp((tmp10 + a3) >> 18)
      dst[i + stride * 7] = jpgd_clamp((tmp10 - a3) >> 18)
      dst[i + stride] = jpgd_clamp((tmp11 + a2) >> 18)
      dst[i + stride * 6] = jpgd_clamp((tmp11 - a2) >> 18)
      dst[i + stride * 2] = jpgd_clamp((tmp12 + a1) >> 18)
      dst[i + stride * 5] = jpgd_clamp((tmp12 - a1) >> 18)
      dst[i + stride * 3] = jpgd_clamp((tmp13 + a0) >> 18)
      dst[i + stride * 4] = jpgd_clamp((tmp13 - a0) >> 18)
    }
  }

  function jpgd_clamp(i) {
    return i < 0 ? 0 : i > 255 ? 255 : i
  }

  function jpgd_create_look_ups() {
    var i
    var k
    if (jpgd_crr) {
      return
    }
    jpgd_crr = new Int32Array(256)
    jpgd_cbb = new Int32Array(256)
    jpgd_crg = new Int32Array(256)
    jpgd_cbg = new Int32Array(256)
    for (i = 0; i < 256; i++) {
      k = i - 128
      jpgd_crr[i] = (91881 * k + 32768) >> 16
      jpgd_cbb[i] = (116130 * k + 32768) >> 16
      jpgd_crg[i] = -46802 * k
      jpgd_cbg[i] = -22554 * k + 32768
    }
  }

  // H1V1Convert, H2V1ConvertFiltered, H1V2ConvertFiltered and
  // H2V2ConvertFiltered in one: writes RGB. The rows of chroma are chosen as
  // jpgd does, with what it does at the edges: the row above the first one is
  // the last of the first 8.
  JpgdDecoder.prototype.convert = function (out) {
    var w = this.width
    var h = this.height
    var yc = this.comps[0]
    var Y = yc.plane
    var yStride = yc.stride * 8
    var Cb = this.comps[1].plane
    var Cr = this.comps[2].plane
    var cStride = this.comps[1].stride * 8
    var h2 = this.maxH === 2
    var v2 = this.maxV === 2
    var halfW = Math.max((w >> 1) - 1, 0)
    var halfH = (h >> 1) - 1
    var o = 0
    var row
    var mcu
    var y0
    var y1
    var r0
    var r1
    var wy0 = 4
    var wy1 = 0
    var wx0
    var x
    var y
    var x0
    var x1
    var cb
    var cr
    var g
    var l
    jpgd_create_look_ups()
    for (y = 0; y < h; y++) {
      if (v2) {
        row = y & 15
        mcu = (y >> 4) + (row === 15 && h - y > 1 ? 1 : 0)
        y0 = (y - 1) >> 1
        y1 = Math.min(y0 + 1, halfH)
        r0 =
          ((y0 >= 0 && (row === 0 || row === 15) && h - y > 1 ? mcu - 1 : mcu) * 8 +
            (y0 & 7)) *
          cStride
        r1 = (mcu * 8 + (y1 & 7)) * cStride
        wy0 = y & 1 ? 3 : 1
        wy1 = 4 - wy0
      } else {
        r0 = y * cStride
        r1 = r0
      }
      for (x = 0; x < w; x++) {
        if (h2) {
          x0 = (x - 1) >> 1
          x1 = x0 + 1 < halfW ? x0 + 1 : halfW
          x0 = x0 < 0 ? 0 : x0
          wx0 = x & 1 ? 3 : 1
          if (v2) {
            cb =
              ((Cb[r0 + x0] * wx0 + Cb[r0 + x1] * (4 - wx0)) * wy0 +
                (Cb[r1 + x0] * wx0 + Cb[r1 + x1] * (4 - wx0)) * wy1 +
                8) >>
              4
            cr =
              ((Cr[r0 + x0] * wx0 + Cr[r0 + x1] * (4 - wx0)) * wy0 +
                (Cr[r1 + x0] * wx0 + Cr[r1 + x1] * (4 - wx0)) * wy1 +
                8) >>
              4
          } else {
            cb = (Cb[r0 + x0] * wx0 + Cb[r0 + x1] * (4 - wx0) + 2) >> 2
            cr = (Cr[r0 + x0] * wx0 + Cr[r0 + x1] * (4 - wx0) + 2) >> 2
          }
        } else if (v2) {
          cb = (Cb[r0 + x] * wy0 + Cb[r1 + x] * wy1 + 2) >> 2
          cr = (Cr[r0 + x] * wy0 + Cr[r1 + x] * wy1 + 2) >> 2
        } else {
          cb = Cb[r0 + x]
          cr = Cr[r0 + x]
        }
        l = Y[y * yStride + x]
        g = l + ((jpgd_crg[cr] + jpgd_cbg[cb]) >> 16)
        out[o] = jpgd_clamp(l + jpgd_crr[cr])
        out[o + 1] = jpgd_clamp(g)
        out[o + 2] = jpgd_clamp(l + jpgd_cbb[cb])
        o += 3
      }
    }
  }

  // Returns { width, height, comps, data }, with data in RGB, or null.
  function decompress_jpeg_image_from_memory(data, size) {
    var d = new JpgdDecoder(data, size)
    var out
    var plane
    var stride
    var i
    var o = 0
    var x
    var y
    try {
      d.locate_sof_marker()
      if (d.width > JPGD_MAX_SIZE || d.height > JPGD_MAX_SIZE) {
        return null
      }
      d.decode()
      for (i = 0; i < d.comps.length; i++) {
        d.transform(d.comps[i])
      }
    } catch (e) {
      ERROR_LOG("ME", "%s", e.message)
      return null
    }
    out = new Uint8Array(d.width * d.height * 3)
    if (d.comps.length === 3) {
      d.convert(out)
    } else {
      plane = d.comps[0].plane
      stride = d.comps[0].stride * 8
      for (y = 0; y < d.height; y++) {
        for (x = 0; x < d.width; x++) {
          out[o] = plane[y * stride + x]
          out[o + 1] = out[o]
          out[o + 2] = out[o]
          o += 3
        }
      }
    }
    return { width: d.width, height: d.height, comps: d.comps.length, data: out }
  }

  // sceJpeg.cpp
  var mjpegInited = 0
  var mjpegWidth = 0
  var mjpegHeight = 0
  var jpeg_usec = 0

  // The standard Huffman tables (JPEG Annex K.3) as a DHT segment.
  var jpeg_standardDHT = [
    255, 196, 1, 162, 0, 0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0,
    0, 1, 125, 1, 2, 3, 0, 4, 17, 5, 18, 33, 49, 65, 6, 19, 81, 97, 7, 34, 113,
    20, 50, 129, 145, 161, 8, 35, 66, 177, 193, 21, 82, 209, 240, 36, 51, 98,
    114, 130, 9, 10, 22, 23, 24, 25, 26, 37, 38, 39, 40, 41, 42, 52, 53, 54, 55,
    56, 57, 58, 67, 68, 69, 70, 71, 72, 73, 74, 83, 84, 85, 86, 87, 88, 89, 90,
    99, 100, 101, 102, 103, 104, 105, 106, 115, 116, 117, 118, 119, 120, 121,
    122, 131, 132, 133, 134, 135, 136, 137, 138, 146, 147, 148, 149, 150, 151,
    152, 153, 154, 162, 163, 164, 165, 166, 167, 168, 169, 170, 178, 179, 180,
    181, 182, 183, 184, 185, 186, 194, 195, 196, 197, 198, 199, 200, 201, 202,
    210, 211, 212, 213, 214, 215, 216, 217, 218, 225, 226, 227, 228, 229, 230,
    231, 232, 233, 234, 241, 242, 243, 244, 245, 246, 247, 248, 249, 250, 1, 0,
    3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    10, 11, 17, 0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119, 0, 1, 2, 3,
    17, 4, 5, 33, 49, 6, 18, 65, 81, 7, 97, 113, 19, 34, 50, 129, 8, 20, 66,
    145, 161, 177, 193, 9, 35, 51, 82, 240, 21, 98, 114, 209, 10, 22, 36, 52,
    225, 37, 241, 23, 24, 25, 26, 38, 39, 40, 41, 42, 53, 54, 55, 56, 57, 58,
    67, 68, 69, 70, 71, 72, 73, 74, 83, 84, 85, 86, 87, 88, 89, 90, 99, 100,
    101, 102, 103, 104, 105, 106, 115, 116, 117, 118, 119, 120, 121, 122, 130,
    131, 132, 133, 134, 135, 136, 137, 138, 146, 147, 148, 149, 150, 151, 152,
    153, 154, 162, 163, 164, 165, 166, 167, 168, 169, 170, 178, 179, 180, 181,
    182, 183, 184, 185, 186, 194, 195, 196, 197, 198, 199, 200, 201, 202, 210,
    211, 212, 213, 214, 215, 216, 217, 218, 226, 227, 228, 229, 230, 231, 232,
    233, 234, 242, 243, 244, 245, 246, 247, 248, 249, 250,
  ]

  function __JpegInit() {
    mjpegInited = 0
    mjpegWidth = 0
    mjpegHeight = 0
  }

  function jpeg_getWidthHeight(width, height) {
    return (width << 16) | height
  }

  // The frames of Motion JPEG usually leave out the Huffman tables and expect
  // the standard ones: they go in front of the scan when there are none.
  function DecompressJpeg(buf, size) {
    var pos = 2
    var marker
    var withTables
    while (pos + 4 <= size && buf[pos] === 0xff) {
      marker = buf[pos + 1]
      if (marker === 0xff) {
        pos++
      } else if (marker === 0xc4) {
        break
      } else if (marker === 0xda) {
        withTables = new Uint8Array(size + jpeg_standardDHT.length)
        withTables.set(buf.subarray(0, pos))
        withTables.set(jpeg_standardDHT, pos)
        withTables.set(buf.subarray(pos, size), pos + jpeg_standardDHT.length)
        return decompress_jpeg_image_from_memory(withTables, withTables.length)
      } else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        pos += 2
      } else {
        pos += 2 + ((buf[pos + 2] << 8) | buf[pos + 3])
      }
    }
    return decompress_jpeg_image_from_memory(buf, size)
  }

  function convertYCbCrToABGR(y, cb, cr) {
    var r
    var g
    var b
    cb -= 128
    cr -= 128
    r = y + cr + (cr >> 2) + (cr >> 3) + (cr >> 5)
    g =
      y -
      ((cb >> 2) + (cb >> 4) + (cb >> 5)) -
      ((cr >> 1) + (cr >> 3) + (cr >> 4) + (cr >> 5))
    b = y + cb + (cb >> 1) + (cb >> 2) + (cb >> 6)
    r = r > 255 ? 255 : r < 0 ? 0 : r
    g = g > 255 ? 255 : g < 0 ? 0 : g
    b = b > 255 ? 255 : b < 0 ? 0 : b
    return (b << 16) | (g << 8) | r
  }

  // The loop of JpegCsc and JpegMJpegCsc.
  function jpeg_convertPlanes(imageAddr, yCbCrAddr, width, height, bufferWidth, widthShift, heightShift, sizeCb) {
    var Y = Memory_Offset(yCbCrAddr)
    var Cb = Y + width * height
    var Cr = Cb + sizeCb
    var out = Memory_Offset(imageAddr) >> 2
    // JS: with an even size the C++ takes the chroma of the blocks of 2x2 even
    // when the image has more.
    var even = ((width | height) & 1) === 0 && height > 1
    var mask = even ? ~1 : ~0
    var x
    var y
    var c
    var row
    for (y = 0; y < height; y++) {
      row = (width >> widthShift) * ((y & mask) >> heightShift)
      for (x = 0; x < width; x++) {
        c = row + ((x & mask) >> widthShift)
        HEAP32[out + bufferWidth * y + x] = convertYCbCrToABGR(
          HEAPU8[Y + width * y + x],
          HEAPU8[Cb + c],
          HEAPU8[Cr + c]
        )
      }
    }
  }

  function JpegCsc(imageAddr, yCbCrAddr, widthHeight, bufferWidth, chroma) {
    var height = widthHeight & 0xffff
    var width = (widthHeight >>> 16) & 0xffff
    var widthShift
    var heightShift
    var sizeY
    var sizeCb
    var destSize
    chroma &= 0xfffff
    if (chroma !== 0x20202 && chroma !== 0x20201 && chroma !== 0x20101) {
      return SCE_JPEG_ERROR_INVALID_COLORSPACE
    }
    if (bufferWidth < 0) {
      bufferWidth = 0
    }
    if (height === 0) {
      height = 1
    }
    widthShift = ((chroma >> 8) & 3) - 1
    heightShift = (chroma & 3) - 1
    sizeY = width * height
    sizeCb = sizeY >> (widthShift + heightShift)
    destSize = (bufferWidth * (height - 1) + width) * 4
    if (destSize > 0x3fffffff || !Memory_IsValidRange(imageAddr, destSize)) {
      return SCE_JPEG_ERROR_INVALID_VALUE
    }
    if (sizeY > 0x3fffffff || !Memory_IsValidRange(yCbCrAddr, sizeY + sizeCb * 2)) {
      return SCE_JPEG_ERROR_INVALID_VALUE
    }
    // An approximate estimate based on tests on a PSP. Usually under.
    jpeg_usec += 60 + 6 * height + (width >> 1) + (width >> 2)
    jpeg_convertPlanes(imageAddr, yCbCrAddr, width, height, bufferWidth, widthShift, heightShift, sizeCb)
    return (widthHeight & 0xffff) === 0 ? -1 : 0
  }

  function JpegMJpegCsc(imageAddr, yCbCrAddr, widthHeight, bufferWidth) {
    var height = widthHeight & 0xffff
    var width = (widthHeight >>> 16) & 0xffff
    var sizeY
    var sizeCb
    var x
    var y
    if (bufferWidth < 0) {
      bufferWidth = bufferWidth > -901 ? 901 + bufferWidth : 0
    }
    if (height === 0) {
      height = 1
    }
    sizeY = width * height
    sizeCb = sizeY >> 2
    if (width > 720 || height > 480 || bufferWidth > 1024) {
      return SCE_JPEG_ERROR_INVALID_SIZE
    }
    if (!Memory_IsValidRange(imageAddr, (bufferWidth * (height - 1) + width) * 4)) {
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }
    // The PSP behaves strangely for heights below 16, not rescheduling and
    // writing fewer bytes.
    if (height >= 16) {
      jpeg_usec += 9 * height
    }
    if (!Memory_IsValidRange(yCbCrAddr, sizeY + sizeCb * 2)) {
      // It seems to write based on zeros.
      for (y = 0; y < height; y++) {
        for (x = 0; x < width; x++) {
          Memory_Write_U32(convertYCbCrToABGR(0, 0, 0), imageAddr + (bufferWidth * y + x) * 4)
        }
      }
    } else {
      jpeg_convertPlanes(imageAddr, yCbCrAddr, width, height, bufferWidth, 1, 1, sizeCb)
    }
    return 0
  }

  function sceJpegMJpegCsc(imageAddr, yCbCrAddr, widthHeight, bufferWidth) {
    var result
    var width = (widthHeight >>> 16) & 0xfff
    var height = widthHeight & 0xfff
    if (mjpegInited === 0) {
      return 0x80000001 | 0
    }
    jpeg_usec = 0
    result = JpegMJpegCsc(imageAddr, yCbCrAddr, widthHeight, bufferWidth)
    if (result >= 0) {
      gpu_PerformWriteFormattedFromMemory(imageAddr, width * height * 4, width, GE_FORMAT_8888)
    }
    return jpeg_usec !== 0 ? hleDelayResult(result, "jpeg csc", jpeg_usec) : result
  }

  // Reads the image, or returns an error.
  function jpeg_load(jpegAddr, jpegSize) {
    var buf
    var image
    if (jpegSize < 0 || !Memory_IsValidRange(jpegAddr, jpegSize)) {
      return SCE_JPEG_ERROR_NO_SOI
    }
    if (jpegSize === 0) {
      return SCE_JPEG_ERROR_INVALID_DATA
    }
    buf = Memory_GetBytes(jpegAddr, jpegSize)
    if (jpegSize < 2 || buf[0] !== 0xff || buf[1] !== 0xd8) {
      return SCE_JPEG_ERROR_NO_SOI
    }
    image = DecompressJpeg(buf, jpegSize)
    return image || SCE_JPEG_ERROR_INVALID_DATA
  }

  function DecodeJpeg(jpegAddr, jpegSize, imageAddr) {
    var image = jpeg_load(jpegAddr, jpegSize)
    var data
    var outSize
    var out
    var i = 0
    var x
    var y
    if (typeof image === "number") {
      return image
    }
    jpeg_usec += Math.floor((image.width * image.height) / 14)
    outSize = Math.max(mjpegWidth, 0) * Math.max(mjpegHeight, 0) * 4
    if (outSize > 0x3fffffff || !Memory_IsValidRange(imageAddr, outSize)) {
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }
    // Even after a Delete the size is still allowed.
    if (image.width > mjpegWidth || image.height > mjpegHeight) {
      return SCE_JPEG_ERROR_INVALID_SIZE
    }
    if (mjpegInited === 0) {
      return 0x80000001 | 0
    }
    jpeg_usec += Math.floor((image.width * image.height) / 110)
    data = image.data
    for (y = 0; y < image.height; y++) {
      out = (Memory_Offset(imageAddr) >> 2) + y * mjpegWidth
      for (x = 0; x < image.width; x++) {
        HEAP32[out + x] = data[i] | (data[i + 1] << 8) | (data[i + 2] << 16)
        i += 3
      }
    }
    return jpeg_getWidthHeight(image.width, image.height)
  }

  function jpeg_isKernel(addr, size) {
    return (addr | size | (addr + size)) < 0
  }

  function sceJpegDecodeMJpeg(jpegAddr, jpegSize, imageAddr, dhtMode) {
    if (jpeg_isKernel(jpegAddr, jpegSize) || (imageAddr | 0) < 0) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    jpeg_usec = 300
    return hleDelayResult(DecodeJpeg(jpegAddr, jpegSize, imageAddr), "jpeg decode", jpeg_usec)
  }

  // The same, with a smaller block.
  function sceJpegDecodeMJpegSuccessively(jpegAddr, jpegSize, imageAddr, dhtMode) {
    return sceJpegDecodeMJpeg(jpegAddr, jpegSize, imageAddr, dhtMode)
  }

  function sceJpegCsc(imageAddr, yCbCrAddr, widthHeight, bufferWidth, colourInfo) {
    var result
    jpeg_usec = 0
    result = JpegCsc(imageAddr, yCbCrAddr, widthHeight, bufferWidth, colourInfo)
    return jpeg_usec !== 0 ? hleDelayResult(result, "jpeg csc", jpeg_usec) : result
  }

  // 12 bits per pixel.
  function getYCbCrBufferSize(w, h) {
    return ((w * h) >> 1) * 3
  }

  function JpegGetOutputInfo(jpegAddr, jpegSize, colourInfoAddr) {
    var image = jpeg_load(jpegAddr, jpegSize)
    if (typeof image === "number") {
      return image
    }
    // Bits 16 to 24: the color mode (2 is YCbCr), and then the vertical and the
    // horizontal subsampling of the chroma. A PSP gives no others.
    if (Memory_IsValid4AlignedAddress(colourInfoAddr)) {
      Memory_Write_U32(0x00020202, colourInfoAddr)
    }
    return getYCbCrBufferSize(image.width, image.height)
  }

  function sceJpegGetOutputInfo(jpegAddr, jpegSize, colourInfoAddr, dhtMode) {
    if (jpeg_isKernel(jpegAddr, jpegSize)) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    // The time varies a bit with the data, this is the low end. Errors wait too.
    return hleDelayResult(
      JpegGetOutputInfo(jpegAddr, jpegSize, colourInfoAddr),
      "jpeg get output info",
      250
    )
  }

  function JpegConvertRGBToYCbCr(data, outputAddr, width, height) {
    var Y = Memory_Offset(outputAddr)
    var Cb = Y + width * height
    var Cr = Cb + ((width * height) >> 2)
    var half = width >> 1
    var i = 0
    var x
    var y
    var c
    var r
    var g
    var b
    for (y = 0; y < height; y++) {
      for (x = 0; x < width; x++) {
        r = data[i]
        g = data[i + 1]
        b = data[i + 2]
        i += 3
        c = 0.299 * r + 0.587 * g + 0.114 * b
        HEAPU8[Y + width * y + x] = c > 255 ? 255 : fround(c)
        if (((x | y) & 1) === 0) {
          // The first pixel of the four, not the average.
          c = fround(-0.169 * r - 0.331 * g + 0.499 * b + 128)
          HEAPU8[Cb + half * (y >> 1) + (x >> 1)] = c > 255 ? 255 : c < 0 ? 0 : c
          c = fround(0.499 * r - 0.418 * g - 0.0813 * b + 128)
          HEAPU8[Cr + half * (y >> 1) + (x >> 1)] = c > 255 ? 255 : c < 0 ? 0 : c
        }
      }
    }
  }

  function JpegDecodeMJpegYCbCr(jpegAddr, jpegSize, yCbCrAddr, yCbCrSize) {
    var image = jpeg_load(jpegAddr, jpegSize)
    var size
    if (typeof image === "number") {
      return image
    }
    size = getYCbCrBufferSize(image.width, image.height)
    if (yCbCrSize < size) {
      return SCE_JPEG_ERROR_OUT_OF_MEMORY
    }
    if (Memory_IsValidRange(yCbCrAddr, size)) {
      JpegConvertRGBToYCbCr(image.data, yCbCrAddr, image.width, image.height)
    } else {
      // The PSP writes data around the last address that was given.
      WARN_LOG("ME", "JpegDecodeMJpegYCbCr: invalid output address %08x", yCbCrAddr)
    }
    jpeg_usec += Math.floor((image.width * image.height) / 14)
    return jpeg_getWidthHeight(image.width, image.height)
  }

  function sceJpegDecodeMJpegYCbCr(jpegAddr, jpegSize, yCbCrAddr, yCbCrSize, dhtMode) {
    if (jpeg_isKernel(jpegAddr, jpegSize) || jpeg_isKernel(yCbCrAddr, yCbCrSize)) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    if (!Memory_IsValidRange(jpegAddr, jpegSize)) {
      return SCE_JPEG_ERROR_INVALID_VALUE
    }
    jpeg_usec = 300
    return hleDelayResult(
      JpegDecodeMJpegYCbCr(jpegAddr, jpegSize, yCbCrAddr, yCbCrSize),
      "jpeg decode",
      jpeg_usec
    )
  }

  function sceJpegDecodeMJpegYCbCrSuccessively(jpegAddr, jpegSize, yCbCrAddr, yCbCrSize, dhtMode) {
    if (jpeg_isKernel(jpegAddr, jpegSize) || jpeg_isKernel(yCbCrAddr, yCbCrSize)) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    jpeg_usec = 300
    return hleDelayResult(
      JpegDecodeMJpegYCbCr(jpegAddr, jpegSize, yCbCrAddr, yCbCrSize),
      "jpeg decode",
      jpeg_usec
    )
  }

  function sceJpeg_9B36444C() {
    ERROR_LOG("ME", "UNIMPL sceJpeg_9B36444C()")
    return 0
  }

  function sceJpegCreateMJpeg(width, height) {
    if (mjpegInited === 0 || mjpegInited === 2) {
      return SCE_JPEG_ERROR_INVALID_STATE
    }
    if (width > 1024) {
      return SCE_JPEG_ERROR_INVALID_SIZE
    }
    mjpegInited = 2
    mjpegWidth = width
    mjpegHeight = height
    return 0
  }

  function sceJpegDeleteMJpeg() {
    if (mjpegInited === 0 || mjpegInited === 1) {
      return SCE_JPEG_ERROR_INVALID_STATE
    }
    mjpegInited = 1
    return 0
  }

  function sceJpegInitMJpeg() {
    if (mjpegInited === 1 || mjpegInited === 2) {
      return SCE_JPEG_ERROR_ALREADY_INIT
    }
    mjpegInited = 1
    return hleDelayResult(0, "mjpeg init", 130)
  }

  function sceJpegFinishMJpeg() {
    if (mjpegInited === 0 || mjpegInited === 2) {
      return SCE_JPEG_ERROR_INVALID_STATE
    }
    mjpegInited = 0
    return hleDelayResult(0, "mjpeg finish", 120)
  }

  function sceJpegMJpegCscWithColorOption() {
    ERROR_LOG("ME", "UNIMPL sceJpegMJpegCscWithColorOption()")
    return 0
  }

  function sceJpegDecompressAllImage() {
    ERROR_LOG("ME", "UNIMPL sceJpegDecompressAllImage()")
    return 0
  }

  // Called by sceKernelModule when the module of the library is unloaded.
  function JpegNotifyLoadStatus(state) {
    if (state === -1) {
      __JpegInit()
    }
  }

  function Register_sceJpeg() {
    RegisterHLEModule("sceJpeg", [
      [0x0425b986, sceJpegDecompressAllImage, "sceJpegDecompressAllImage", "i", ""],
      [0x04b5ae02, sceJpegMJpegCsc, "sceJpegMJpegCsc", "i", "xxxi"],
      [0x04b93cef, sceJpegDecodeMJpeg, "sceJpegDecodeMJpeg", "x", "xixi"],
      [0x227662d7, sceJpegDecodeMJpegYCbCrSuccessively, "sceJpegDecodeMJpegYCbCrSuccessively", "x", "xixii"],
      [0x48b602b7, sceJpegDeleteMJpeg, "sceJpegDeleteMJpeg", "i", ""],
      [0x64b6f978, sceJpegDecodeMJpegSuccessively, "sceJpegDecodeMJpegSuccessively", "x", "xixi"],
      [0x67f0ed84, sceJpegCsc, "sceJpegCsc", "i", "xxxix"],
      [0x7d2f3d7f, sceJpegFinishMJpeg, "sceJpegFinishMJpeg", "i", ""],
      [0x8f2bb012, sceJpegGetOutputInfo, "sceJpegGetOutputInfo", "x", "xipi"],
      [0x91eed83c, sceJpegDecodeMJpegYCbCr, "sceJpegDecodeMJpegYCbCr", "x", "xixii"],
      [0x9b36444c, sceJpeg_9B36444C, "sceJpeg_9B36444C", "i", ""],
      [0x9d47469c, sceJpegCreateMJpeg, "sceJpegCreateMJpeg", "i", "ii"],
      [0xac9e70e6, sceJpegInitMJpeg, "sceJpegInitMJpeg", "i", ""],
      [0xa06a75c4, sceJpegMJpegCscWithColorOption, "sceJpegMJpegCscWithColorOption", "i", ""],
    ])
  }

  // sceReg.cpp. The dump of the registry of a PSP: [name, value, setting], where
  // the value is a Number (INT), a string (STR), a Uint8Array (BIN) or an array
  // of keys (DIR). The keys with a setting are the values of g_Config.
  var REG_FAIL = 0
  var REG_DIR = 1
  var REG_INT = 2
  var REG_STR = 3
  var REG_BIN = 4
  var reg_firstBootTick =
    "\xc7\x8e\x8e\xb6\x13<\xe1\x00\x00\x00\x00\x00\xff\xff\xff\xff\xff" +
    "\xff\xff\xff\x00b\xa0\x08p\xb2\xa1\x08 \xe8\xff\x09\x06\x00\x02\x00" +
    "\x06\x00\x12\x00(\xc2\x99\x08\xc4\x0d\x8f\x08\x00\x00\xc0\xc0\xe0" +
    "\xe7\xff\x09\xf0\\\xbc\x096?\x1cA"
  var reg_root = null
  var reg_overlay = {} // path: { name: value }, what the game wrote
  var reg_openCount = 0
  var reg_handleGen = 0
  var reg_openCategories = {} // handle: path

  // The rest is zeros.
  function reg_bin(text, size) {
    var b = new Uint8Array(size)
    var i
    for (i = 0; i < text.length; i++) {
      b[i] = text.charCodeAt(i)
    }
    return b
  }

  function reg_font(size, family, style, language, region, country, name, file, shadow) {
    return [
      ["h_size", size],
      ["v_size", size],
      ["h_resolution", 0x2000],
      ["v_resolution", 0x2000],
      ["extra_attributes", 0],
      ["weight", 0],
      ["family_code", family],
      ["style", style],
      ["sub_style", 0],
      ["language_code", language],
      ["region_code", region],
      ["country_code", country],
      ["font_name", name],
      ["file_name", file],
      ["expire_date", 0],
      ["shadow_option", shadow],
    ]
  }

  function reg_btDevice() {
    return [
      ["audio_type", 1],
      ["device_type", 0],
      ["device_name", reg_bin("", 64)],
    ]
  }

  // prettier-ignore
  function reg_makeRoot() {
    return [
      ["REGISTRY", [
        ["category_version", 1],
      ]],
      ["CONFIG", [
        ["VIDEO", [
          ["menu_language", reg_bin("en", 2)],
          ["sound_language", reg_bin("00", 2)],
          ["subtitle_language", reg_bin("en", 2)],
          ["appended_volume", 0],
          ["lr_button_enable", 1],
          ["list_play_mode", 1],
          ["title_display_mode", 0],
          ["output_ext_menu", 0],
          ["output_ext_func", 0],
        ]],
        ["PHOTO", [
          ["slideshow_speed", 1],
        ]],
        ["MUSIC", [
          ["wma_play", 0],
          ["visualizer_mode", 0],
          ["track_info_mode", 1],
        ]],
        ["BROWSER", [
          ["home_uri", ""],
          ["cookie_mode", 1],
          ["proxy_mode", 2],
          ["proxy_address", ""],
          ["proxy_port", 0],
          ["picture", 1],
          ["animation", 1],
          ["javascript", 1],
          ["cache_size", 512],
          ["char_size", 1],
          ["disp_mode", 0],
          ["connect_mode", 0],
          ["flash_activated", 0],
          ["flash_play", 0],
          ["proxy_protect", 0],
          ["proxy_autoauth", 0],
          ["proxy_user", ""],
          ["proxy_password", ""],
          ["webpage_quality", 0],
        ]],
        ["BROWSER2", [
          ["tm_service", 0],
          ["tm_ec_ttl", 0],
          ["tm_ec_ttl_update_time", reg_bin("", 8)],
          ["tm_service_sub_status", 0],
        ]],
        ["LFTV", [
          ["easy_reg_done", 0],
          ["netav_domain_name", ""],
          ["netav_ip_address", "172.29.71.1"],
          ["netav_port_no_home", 5021],
          ["netav_port_no_away", 5021],
          ["netav_nonce", ""],
          ["base_station_version", "0.000"],
          ["base_station_region", 0],
          ["tuner_type", 0],
          ["input_line", 0],
          ["tv_channel", 0],
          ["bitrate_home", 0],
          ["bitrate_away", 0],
          ["channel_setting_jp", reg_bin("", 24)],
          ["channel_setting_us", reg_bin("", 68)],
          ["channel_setting_us_catv", reg_bin("", 125)],
          ["overwrite_netav_setting", 1],
          ["screen_mode", 0],
          ["remocon_setting_region", 0],
          ["remocon_setting", reg_bin("", 96)],
          ["remocon_setting_revision", "0000.00"],
          ["external_tuner_channel", 0],
          ["ssid", ""],
          ["audio_gain", 0],
          ["broadcast_standard_video1", 0],
          ["broadcast_standard_video2", 0],
          ["version", 0],
          ["tv_channel_range", 0],
          ["tuner_type_no", 0],
          ["input_line_no", 0],
          ["audio_channel", 0],
          ["shared_remocon_setting", reg_bin("", 96)],
        ]],
        ["RSS", [
          ["download_items", 5],
        ]],
        ["ALARM", [
          ["alarm_0_time", -1],
          ["alarm_1_time", -1],
          ["alarm_2_time", -1],
          ["alarm_3_time", -1],
          ["alarm_4_time", -1],
          ["alarm_5_time", -1],
          ["alarm_6_time", -1],
          ["alarm_7_time", -1],
          ["alarm_8_time", -1],
          ["alarm_9_time", -1],
          ["alarm_0_property", 0],
          ["alarm_1_property", 0],
          ["alarm_2_property", 0],
          ["alarm_3_property", 0],
          ["alarm_4_property", 0],
          ["alarm_5_property", 0],
          ["alarm_6_property", 0],
          ["alarm_7_property", 0],
          ["alarm_8_property", 0],
          ["alarm_9_property", 0],
        ]],
        ["PREMO", [
          ["guide_page", 1],
          ["response", 0],
          ["ps3_name", ""],
          ["ps3_mac", reg_bin("", 6)],
          ["ps3_keytype", 0],
          ["ps3_key", reg_bin("", 16)],
          ["custom_video_bitrate1", 0],
          ["custom_video_bitrate2", 0],
          ["custom_video_buffer1", 0],
          ["custom_video_buffer2", 0],
          ["setting_internet", 0],
          ["button_assign", 0],
          ["flags", 0],
          ["account_id", reg_bin("", 16)],
          ["login_id", ""],
          ["password", ""],
        ]],
        ["CAMERA", [
          ["still_size", 1],
          ["movie_size", 1],
          ["still_quality", 0],
          ["movie_quality", 0],
          ["movie_fps", 1],
          ["white_balance", 0],
          ["exposure_bias", 0],
          ["shutter_sound_mode", 0],
          ["file_folder", 101],
          ["file_number", 1],
          ["msid", reg_bin("", 16)],
          ["still_effect", 0],
          ["medium_type", 0],
          ["file_number_eflash", 1],
          ["folder_number_eflash", 101],
        ]],
        ["DISPLAY", [
          ["aspect_ratio", 0],
          ["scan_mode", 0],
          ["screensaver_start_time", 600],
          ["color_space_mode", 0],
          ["pi_blending_mode", 1],
        ]],
        ["NP", [
          ["env", "np"],
          ["account_id", reg_bin("", 16)],
          ["login_id", ""],
          ["password", ""],
          ["auto_sign_in_enable", 0],
          ["nav_only", 0],
          ["np_ad_clock_diff", 0],
          ["view_mode", 0],
          ["np_geo_filtering", 0],
          ["guest_country", ""],
          ["guest_lang", ""],
          ["guest_yob", 0],
          ["guest_mob", 0],
          ["guest_dob", 0],
          ["check_drm", 0],
        ]],
        ["ONESEG", [
          ["schedule_data_key", reg_bin("", 16)],
        ]],
        ["SYSTEM", [
          ["owner_name", "P939", "sNickName"],
          ["backlight_brightness", 3],
          ["umd_autoboot", 0],
          ["usb_charge", 1],
          ["umd_cache", 1],
          ["usb_auto_connect", 1],
          ["slide_action", 0],
          ["first_boot_tick", reg_bin(reg_firstBootTick, 64)],
          ["owner_mob", 0],
          ["owner_dob", 0],
          ["slide_welcome", 0],
          ["exh_mode", 0],
          ["XMB", [
            ["theme_type", 0],
            ["language", 1, "iLanguage"],
            ["button_assign", 1, "iButtonPreference"],
            ["THEME", [
              ["color_mode", 0],
              ["wallpaper_mode", 0],
              ["system_color", 0],
              ["custom_theme_mode", 0],
            ]],
          ]],
          ["SOUND", [
            ["main_volume", 27],
            ["mute", 0],
            ["avls", 0],
            ["equalizer_mode", 0],
            ["operation_sound_mode", 1],
            ["dynamic_normalizer", 0],
          ]],
          ["POWER_SAVING", [
            ["suspend_interval", 600],
            ["backlight_off_interval", 300],
            ["wlan_mode", 0],
            ["active_backlight_mode", 0],
          ]],
          ["LOCK", [
            ["password", reg_bin("0000", 4)],
            ["parental_level", 0, "iLockParentalLevel"],
            ["browser_start", 0],
          ]],
          ["CHARACTER_SET", [
            ["oem", 5],
            ["ansi", 19],
          ]],
        ]],
        ["DATE", [
          ["time_format", 0, "iTimeFormat"],
          ["date_format", 2, "iDateFormat"],
          ["summer_time", 0, "bDayLightSavings"],
          ["time_zone_offset", 60, "iTimeZoneOffset"],
          ["time_zone_area", "sweden"],
        ]],
        ["NETWORK", [
          ["ADHOC", [
            ["channel", 0],
            ["ssid_prefix", "PSP"],
          ]],
          ["INFRASTRUCTURE", [
            ["latest_id", 0],
            ["eap_md5", 0],
            ["auto_setting", 2],
            ["wifisvc_setting", 0],
            ["btdun_warnings_check", 0],
            ["0", [
              ["SUB1", [
                ["wifisvc_auth_name", ""],
                ["wifisvc_auth_key", ""],
                ["wifisvc_option", 0],
                ["last_leased_dhcp_addr", ""],
                ["bt_id", 0],
                ["at_command", ""],
                ["phone_number", ""],
              ]],
              ["version", 5],
              ["device", 1],
              ["cnf_name", ""],
              ["ssid", ""],
              ["auth_proto", 0],
              ["wep_key", reg_bin("", 5)],
              ["how_to_set_ip", 0],
              ["ip_address", ""],
              ["netmask", ""],
              ["default_route", ""],
              ["dns_flag", 0],
              ["primary_dns", ""],
              ["secondary_dns", ""],
              ["auth_name", ""],
              ["auth_key", ""],
              ["http_proxy_flag", 0],
              ["http_proxy_server", ""],
              ["http_proxy_port", 8080],
              ["auth_8021x_type", 0],
              ["auth_8021x_auth_name", ""],
              ["auth_8021x_auth_key", ""],
              ["wpa_key_type", 0],
              ["wpa_key", reg_bin("", 64)],
              ["browser_flag", 0],
              ["wifisvc_config", 0],
            ]],
          ]],
          ["GO_MESSENGER", [
            ["auth_name", ""],
            ["auth_key", ""],
          ]],
        ]],
        ["OSK", [
          ["version_id", 550],
          ["disp_locale", 1],
          ["writing_locale", 1],
          ["input_char_mask", 15],
          ["keytop_index", 5],
        ]],
        ["INFOBOARD", [
          ["locale_lang", ""],
          ["qa_server", 0],
        ]],
        ["BT", [
          ["connect_mode", 0],
          ["DEVICE0", reg_btDevice()],
          ["DEVICE1", reg_btDevice()],
          ["DEVICE2", reg_btDevice()],
          ["DEVICE3", reg_btDevice()],
          ["DEVICE4", reg_btDevice()],
          ["DEVICE5", reg_btDevice()],
          ["DEVICE6", reg_btDevice()],
          ["DEVICE7", reg_btDevice()],
        ]],
        ["GAME", [
          ["hibernation_ow_guide", 1],
          ["hibernation_op_guide", 1],
          ["subs_expiration_guide", 1],
        ]],
      ]],
      ["DATA", [
        ["FONT", [
          ["path_name", "flash0:/font"],
          ["num_fonts", 18],
          ["PROPERTY", [
            ["INFO0", reg_font(648, 1, 103, 1, 0, 1, "FTT-NewRodin Pro DB", "jpn0.pgf", 0)],
            ["INFO1", reg_font(648, 1, 1, 2, 0, 1, "FTT-NewRodin Pro Latin", "ltn0.pgf", 0)],
            ["INFO2", reg_font(648, 2, 1, 2, 0, 1, "FTT-Matisse Pro Latin", "ltn1.pgf", 0)],
            ["INFO3", reg_font(648, 1, 2, 2, 0, 1, "FTT-NewRodin Pro Latin", "ltn2.pgf", 0)],
            ["INFO4", reg_font(648, 2, 2, 2, 0, 1, "FTT-Matisse Pro Latin", "ltn3.pgf", 0)],
            ["INFO5", reg_font(648, 1, 5, 2, 0, 1, "FTT-NewRodin Pro Latin", "ltn4.pgf", 0)],
            ["INFO6", reg_font(648, 2, 5, 2, 0, 1, "FTT-Matisse Pro Latin", "ltn5.pgf", 0)],
            ["INFO7", reg_font(648, 1, 6, 2, 0, 1, "FTT-NewRodin Pro Latin", "ltn6.pgf", 0)],
            ["INFO8", reg_font(648, 2, 6, 2, 0, 1, "FTT-Matisse Pro Latin", "ltn7.pgf", 0)],
            ["INFO9", reg_font(448, 1, 1, 2, 0, 1, "FTT-NewRodin Pro Latin", "ltn8.pgf", 0)],
            ["INFO10", reg_font(448, 2, 1, 2, 0, 1, "FTT-Matisse Pro Latin", "ltn9.pgf", 0)],
            ["INFO11", reg_font(448, 1, 2, 2, 0, 1, "FTT-NewRodin Pro Latin", "ltn10.pgf", 0)],
            ["INFO12", reg_font(448, 2, 2, 2, 0, 1, "FTT-Matisse Pro Latin", "ltn11.pgf", 0)],
            ["INFO13", reg_font(448, 1, 5, 2, 0, 1, "FTT-NewRodin Pro Latin", "ltn12.pgf", 0)],
            ["INFO14", reg_font(448, 2, 5, 2, 0, 1, "FTT-Matisse Pro Latin", "ltn13.pgf", 0)],
            ["INFO15", reg_font(448, 1, 6, 2, 0, 1, "FTT-NewRodin Pro Latin", "ltn14.pgf", 0)],
            ["INFO16", reg_font(448, 2, 6, 2, 0, 1, "FTT-Matisse Pro Latin", "ltn15.pgf", 0)],
            ["INFO17", reg_font(648, 1, 1, 3, 0, 3, "AsiaNHH(512Johab)", "kr0.pgf", 0)],
          ]],
        ]],
        ["COUNT", [
          ["boot_count", 0],
          ["game_exec_count", 70],
          ["slide_count", 0],
          ["usb_connect_count", 236],
          ["wifi_connect_count", 0],
          ["psn_access_count", 0],
        ]],
      ]],
      ["SYSPROFILE", [
        ["sound_reduction", 0],
        ["RESOLUTION", [
          ["horizontal", 8210],
          ["vertical", 8210],
        ]],
      ]],
    ]
  }

  function __RegInit() {
    reg_root = reg_makeRoot()
    reg_overlay = {}
    reg_openCount = 0
    reg_handleGen = 1337
    reg_openCategories = {}
  }

  function __RegShutdown() {
    reg_overlay = {}
    reg_openCount = 0
    reg_openCategories = {}
  }

  function reg_typeOf(value) {
    if (typeof value === "number") {
      return REG_INT
    }
    if (typeof value === "string") {
      return REG_STR
    }
    return value instanceof Uint8Array ? REG_BIN : REG_DIR
  }

  function reg_sizeOf(value) {
    switch (reg_typeOf(value)) {
      case REG_INT:
        return 4
      case REG_STR:
        return value.length + 1
      case REG_BIN:
        return value.length
    }
    return 0
  }

  function reg_find(keyvals, name) {
    var i
    for (i = 0; i < keyvals.length; i++) {
      if (keyvals[i][0] === name) {
        return i
      }
    }
    return -1
  }

  // The keys of a category: those of the dump, with the settings and what the
  // game wrote. null if there is none (or it is not a category).
  function LookupCategory(path) {
    var parts = path.replace(/^\//, "").split("/")
    var cur = reg_root
    var curPath = ""
    var keyvals
    var over
    var names
    var value
    var i
    var k
    for (i = 0; ; i++) {
      keyvals = []
      for (k = 0; k < cur.length; k++) {
        value = cur[k][1]
        if (cur[k][2]) {
          value = g_Config[cur[k][2]]
          value = typeof value === "boolean" ? (value ? 1 : 0) : value
        }
        keyvals.push([cur[k][0], value, cur[k][2]])
      }
      over = reg_overlay.hasOwnProperty(curPath) ? reg_overlay[curPath] : {}
      names = Object.keys(over).sort()
      for (k = 0; k < names.length; k++) {
        value = reg_find(keyvals, names[k])
        if (value < 0) {
          keyvals.push([names[k], over[names[k]]])
        } else if (!keyvals[value][2]) {
          keyvals[value] = [names[k], over[names[k]]]
        }
      }
      if (i === parts.length) {
        return keyvals
      }
      k = reg_find(keyvals, parts[i])
      if (k < 0 || reg_typeOf(keyvals[k][1]) !== REG_DIR) {
        WARN_LOG("sceReg", "LookupCategory: path not found: %s", path)
        return null
      }
      cur = keyvals[k][1]
      curPath += (curPath ? "/" : "") + parts[i]
    }
  }

  // The keys of an open category, or a Number: what to return.
  function reg_open(catHandle) {
    if (!reg_openCategories.hasOwnProperty(catHandle)) {
      ERROR_LOG("sceReg", "%d is not an open category", catHandle)
      return 0
    }
    return (
      LookupCategory(reg_openCategories[catHandle]) || SCE_REG_ERROR_CATEGORY_NOT_FOUND
    )
  }

  function sceRegOpenRegistry(regParamAddr, mode, regHandleAddr) {
    // There is only one registry and its handle is 0.
    if (Memory_IsValid4AlignedAddress(regHandleAddr)) {
      Memory_Write_U32(0, regHandleAddr)
    }
    reg_openCount++
    return 0
  }

  function sceRegCloseRegistry(regHandle) {
    if (regHandle !== 0) {
      return SCE_REG_ERROR_REGISTRY_NOT_FOUND
    }
    if (reg_openCount > 0) {
      reg_openCount--
    }
    if (reg_openCount === 0) {
      reg_openCategories = {}
    }
    return 0
  }

  function sceRegFlushRegistry(regHandle) {
    return regHandle !== 0 ? SCE_REG_ERROR_REGISTRY_NOT_FOUND : 0
  }

  function sceRegRemoveRegistry(regParamAddr) {
    ERROR_LOG("sceReg", "UNIMPL sceRegRemoveRegistry()")
    return 0
  }

  function sceRegOpenCategory(regHandle, name, mode, regHandleAddr) {
    var handle
    if (!Memory_IsValid4AlignedAddress(regHandleAddr)) {
      return -1
    }
    if (name === null) {
      return SCE_REG_ERROR_INVALID_NAME
    }
    if (regHandle !== 0) {
      Memory_Write_U32(-1, regHandleAddr)
      return SCE_REG_ERROR_REGISTRY_NOT_FOUND
    }
    if (name === "" || name === "/") {
      return SCE_REG_ERROR_INVALID_PATH
    }
    if (!LookupCategory(name)) {
      Memory_Write_U32(-1, regHandleAddr)
      return SCE_REG_ERROR_CATEGORY_NOT_FOUND
    }
    handle = reg_handleGen++
    reg_openCategories[handle] = name
    Memory_Write_U32(handle, regHandleAddr)
    return 0
  }

  function sceRegCloseCategory(regHandle) {
    delete reg_openCategories[regHandle]
    return 0
  }

  function sceRegRemoveCategory(regHandle, name) {
    ERROR_LOG("sceReg", "UNIMPL sceRegRemoveCategory()")
    return 0
  }

  // Called after writes.
  function sceRegFlushCategory(regHandle) {
    return 0
  }

  function sceRegGetKeysNum(catHandle, numAddr) {
    var keyvals = reg_open(catHandle)
    if (keyvals === 0) {
      return 0
    }
    if (!Memory_IsValid4AlignedAddress(numAddr)) {
      return -1
    }
    if (typeof keyvals === "number") {
      Memory_Write_U32(-1, numAddr)
      return keyvals
    }
    Memory_Write_U32(keyvals.length, numAddr)
    return 0
  }

  // strncpy(dest, name, 27)
  function reg_writeName(dest, name) {
    var i
    for (i = 0; i < 27; i++) {
      Memory_Write_U8(i < name.length ? name.charCodeAt(i) : 0, dest + i)
    }
  }

  // 27 bytes for each name, with the zero at the end.
  function sceRegGetKeys(catHandle, bufAddr, num) {
    var keyvals = reg_open(catHandle)
    var i
    if (keyvals === 0) {
      return 0
    }
    if (num < 0 || !Memory_IsValidRange(bufAddr, num * 27)) {
      return -1
    }
    if (typeof keyvals === "number") {
      return keyvals
    }
    for (i = 0; i < keyvals.length && i < num; i++) {
      reg_writeName(bufAddr + i * 27, keyvals[i][0])
    }
    return 0
  }

  // The handle of a key is its index.
  function sceRegGetKeyInfo(catHandle, name, outKeyHandleAddr, outTypeAddr, outSizeAddr) {
    var keyvals
    var index
    if (name === null) {
      return -1
    }
    keyvals = reg_open(catHandle)
    if (typeof keyvals === "number") {
      return keyvals
    }
    index = reg_find(keyvals, name)
    if (index < 0) {
      WARN_LOG("sceReg", "key with name '%s' not found", name)
      return -1
    }
    if (Memory_IsValid4AlignedAddress(outKeyHandleAddr)) {
      Memory_Write_U32(index, outKeyHandleAddr)
    }
    if (Memory_IsValid4AlignedAddress(outTypeAddr)) {
      Memory_Write_U32(reg_typeOf(keyvals[index][1]), outTypeAddr)
    }
    if (Memory_IsValid4AlignedAddress(outSizeAddr)) {
      Memory_Write_U32(reg_sizeOf(keyvals[index][1]), outSizeAddr)
    }
    return 0
  }

  function sceRegGetKeyInfoByName(catHandle, name, typeAddr, sizeAddr) {
    return sceRegGetKeyInfo(catHandle, name, 0, typeAddr, sizeAddr)
  }

  function reg_copyValue(value, bufAddr, size) {
    var type = reg_typeOf(value)
    var n
    var i
    if (type === REG_INT) {
      if (size >= 4) {
        Memory_Write_U32(value, bufAddr)
      }
    } else if (type !== REG_DIR) {
      n = Math.min(size, reg_sizeOf(value))
      for (i = 0; i < n; i++) {
        Memory_Write_U8(
          type === REG_BIN ? value[i] : i < value.length ? value.charCodeAt(i) : 0,
          bufAddr + i
        )
      }
    }
    return 0
  }

  function sceRegGetKeyValue(catHandle, keyHandle, bufAddr, size) {
    var keyvals
    if (!Memory_IsValidRange(bufAddr, size)) {
      return -1
    }
    keyvals = reg_open(catHandle)
    if (typeof keyvals === "number") {
      return keyvals
    }
    if (keyHandle < 0 || keyHandle >= keyvals.length) {
      return SCE_REG_ERROR_CATEGORY_NOT_FOUND
    }
    return reg_copyValue(keyvals[keyHandle][1], bufAddr, size)
  }

  function sceRegGetKeyValueByName(catHandle, name, bufAddr, size) {
    var keyvals
    var index
    if (name === null || !Memory_IsValidRange(bufAddr, size)) {
      return -1
    }
    keyvals = reg_open(catHandle)
    if (typeof keyvals === "number") {
      return keyvals
    }
    index = reg_find(keyvals, name)
    if (index < 0) {
      WARN_LOG("sceReg", "key with name '%s' not found", name)
      return -1
    }
    return reg_copyValue(keyvals[index][1], bufAddr, size)
  }

  // The INT keys of the font entries that chfont.prx (CLANNAD) writes with a
  // size of 32.
  var reg_knownIntKeys =
    " h_size v_size h_resolution v_resolution extra_attributes weight" +
    " family_code style sub_style language_code region_code country_code" +
    " expire_date shadow_option num_fonts "

  function reg_write(catHandle, name, value) {
    var path = reg_openCategories[catHandle].replace(/^\//, "")
    if (!reg_overlay.hasOwnProperty(path)) {
      reg_overlay[path] = {}
    }
    reg_overlay[path][name] = value
  }

  function sceRegSetKeyValue(catHandle, name, bufAddr, size) {
    var keyvals
    var index
    var type
    var value
    var setting
    if (name === null) {
      return -1
    }
    keyvals = reg_open(catHandle)
    if (typeof keyvals === "number") {
      return keyvals
    }
    // A value keeps the type of its key.
    index = reg_find(keyvals, name)
    type = index < 0 ? REG_FAIL : reg_typeOf(keyvals[index][1])
    setting = index < 0 ? undefined : keyvals[index][2]
    if (type === REG_FAIL || type === REG_DIR) {
      type =
        size === 4 || reg_knownIntKeys.indexOf(" " + name + " ") >= 0 ? REG_INT : REG_STR
    }
    if (type === REG_INT) {
      if (!Memory_IsValid4AlignedAddress(bufAddr)) {
        return -1
      }
      value = Memory_Read_U32(bufAddr) | 0
    } else {
      if (!Memory_IsValidRange(bufAddr, size)) {
        return -1
      }
      value = new Uint8Array(Memory_GetBytes(bufAddr, size))
      if (type === REG_STR) {
        value = String.fromCharCode.apply(null, value)
        value = value.charAt(value.length - 1) === "\0" ? value.slice(0, -1) : value
      }
    }
    if (setting) {
      if (type === REG_STR) {
        value = value.split("\0")[0]
      }
      g_Config[setting] = typeof g_Config[setting] === "boolean" ? value !== 0 : value
    } else {
      reg_write(catHandle, name, value)
    }
    return 0
  }

  function sceRegCreateKey(catHandle, name, type, size) {
    var keyvals
    if (name === null) {
      return -1
    }
    keyvals = reg_open(catHandle)
    if (keyvals === 0) {
      return 0
    }
    if (type < REG_DIR || type > REG_BIN) {
      return -1
    }
    // Creating a key that already exists fails, and leaves the key alone.
    if (typeof keyvals !== "number" && reg_find(keyvals, name) >= 0) {
      return SCE_REG_ERROR_KEY_ALREADY_EXISTS
    }
    reg_write(
      catHandle,
      name,
      type === REG_DIR ? [] : type === REG_INT ? 0 : type === REG_STR ? "" : reg_bin("", 0)
    )
    return 0
  }

  function sceRegRemoveKey(catHandle, key) {
    ERROR_LOG("sceReg", "UNIMPL sceRegRemoveKey(%d, %d)", catHandle, key)
    return 0
  }

  function sceRegGetCategoryNumAtRoot(regHandle, numCategoriesPtr) {
    if (regHandle !== 0) {
      return 0
    }
    if (!Memory_IsValid4AlignedAddress(numCategoriesPtr)) {
      return -1
    }
    Memory_Write_U32(reg_root.length, numCategoriesPtr)
    return 0
  }

  function sceRegGetCategoryListAtRoot(regHandle, bufPtr, numCategories) {
    var i
    if (regHandle !== 0) {
      return 0
    }
    numCategories = Math.min(numCategories, reg_root.length)
    if (numCategories < 0 || !Memory_IsValidRange(bufPtr, numCategories * 27)) {
      return -1
    }
    for (i = 0; i < numCategories; i++) {
      reg_writeName(bufPtr + i * 27, reg_root[i][0])
    }
    return 0
  }

  function Register_sceReg() {
    RegisterHLEModule("sceReg", [
      [0x92e41280, sceRegOpenRegistry, "sceRegOpenRegistry", "i", "xix"],
      [0xfa8a5739, sceRegCloseRegistry, "sceRegCloseRegistry", "i", "i"],
      [0xdeda92bf, sceRegRemoveRegistry, "sceRegRemoveRegistry", "i", "x"],
      [0x1d8a762e, sceRegOpenCategory, "sceRegOpenCategory", "i", "isix"],
      [0x0cae832b, sceRegCloseCategory, "sceRegCloseCategory", "i", "i"],
      [0x39461b4d, sceRegFlushRegistry, "sceRegFlushRegistry", "i", "i"],
      [0x0d69bf40, sceRegFlushCategory, "sceRegFlushCategory", "i", "i"],
      [0x57641a81, sceRegCreateKey, "sceRegCreateKey", "i", "isix"],
      [0x17768e14, sceRegSetKeyValue, "sceRegSetKeyValue", "i", "isxx"],
      [0xd4475aa8, sceRegGetKeyInfo, "sceRegGetKeyInfo", "i", "isxxx"],
      [0x28a8e98a, sceRegGetKeyValue, "sceRegGetKeyValue", "i", "iixx"],
      [0x2c0db9dd, sceRegGetKeysNum, "sceRegGetKeysNum", "i", "ix"],
      [0x2d211135, sceRegGetKeys, "sceRegGetKeys", "i", "ipi"],
      [0xc5768d02, sceRegGetKeyInfoByName, "sceRegGetKeyInfoByName", "i", "isxx"],
      [0x30be0259, sceRegGetKeyValueByName, "sceRegGetKeyValueByName", "i", "isxx"],
      [0x4ca16893, sceRegRemoveCategory, "sceRegRemoveCategory", "i", "is"],
      [0x3615bc87, sceRegRemoveKey, "sceRegRemoveKey", "i", "ii"],
      [0x9b25edf1, null, "sceRegExit", "i", "i"],
      [0xbe8c1263, sceRegGetCategoryNumAtRoot, "sceRegGetCategoryNumAtRoot", "i", "ix"],
      [0x835ece6f, sceRegGetCategoryListAtRoot, "sceRegGetCategoryListAtRoot", "i", "ipi"],
    ])
  }

  // KUBridge.cpp. A module of the custom firmwares, that lets a program in user
  // mode call the kernel. Some homebrew uses it.
  //
  // struct KernelCallArg { u32 arg1..arg12, ret1, ret2; }
  var KERNEL_CALL_ARGS = 12
  var KERNEL_CALL_RET1 = 0x30
  var KERNEL_CALL_RET2 = 0x34

  // Copies v0 and v1 of the function to ret1 and ret2.
  function KernelCallDone(argsAddr) {
    this.argsAddr = argsAddr
  }

  KernelCallDone.prototype.run = function (call) {
    Memory_Write_U32(R[2], this.argsAddr + KERNEL_CALL_RET1)
    Memory_Write_U32(R[3], this.argsAddr + KERNEL_CALL_RET2)
  }

  function kuKernelLoadModule(path, flags, lmOptionAddr) {
    return sceKernelLoadModule(path, flags, lmOptionAddr)
  }

  function kuKernelGetModel() {
    return g_Config.iPSPModel
  }

  // Runs a function of the caller in kernel mode, which here is any mode, with
  // the first eight arguments, those that go in registers.
  function kuKernelCall(func, argsAddr) {
    var args = []
    var i
    if (
      !Memory_IsValidRange(argsAddr, KERNEL_CALL_RET2 + 4) ||
      !Memory_IsValid4AlignedAddress(func)
    ) {
      ERROR_LOG("sceKernel", "kuKernelCall: bad function or arguments")
      return -1
    }
    for (i = 0; i < 8; i++) {
      args.push(Memory_Read_U32(argsAddr + i * 4))
    }
    for (; i < KERNEL_CALL_ARGS; i++) {
      if (Memory_Read_U32(argsAddr + i * 4) !== 0) {
        WARN_LOG("sceKernel", "kuKernelCall: argument %d not passed", i + 1)
      }
    }
    hleEnqueueCall(func, args, new KernelCallDone(argsAddr))
    return 0
  }

  // Copies the SceModule of the module (0x9c bytes) to modAddr.
  function kuKernelFindModuleByName(name, modAddr) {
    var found
    if (name === null || !Memory_IsValidRange(modAddr, 0x9c)) {
      return -1
    }
    found = __KernelFindModuleByName(name)
    if (!found || !Memory_IsValidRange(found, 0x9c)) {
      return -2
    }
    Memory_Memcpy(modAddr, found, 0x9c)
    return 0
  }

  function Register_KUBridge() {
    RegisterHLEModule("KUBridge", [
      [0x4c25ea72, kuKernelLoadModule, "kuKernelLoadModule", "i", "sxx"],
      [0x24331850, kuKernelGetModel, "kuKernelGetModel", "i", ""],
      [0x9060f69d, kuKernelCall, "kuKernelCall", "i", "xx"],
      [0x219de4d2, sceKernelIcacheInvalidateAll, "kuKernelIcacheInvalidateAll", "i", ""],
      [0x4b321167, kuKernelFindModuleByName, "kuKernelFindModuleByName", "i", "sx"],
    ])
  }
