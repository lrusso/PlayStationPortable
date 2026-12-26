  // Core/ELF/PrxDecrypter.cpp: encrypted modules. Also the part of zlib (ext/zlib)
  // that PPSSPP uses: inflate, crc32 and adler32, with the inflate after puff.c
  // of Mark Adler (zlib license). KL4E, the other compression, is in elf.js.

  // ---- zlib ----

  var MAX_WBITS = 15
  var INFLATE_DATA_ERROR = -3 // Z_DATA_ERROR
  var INFLATE_BUF_ERROR = -5 // Z_BUF_ERROR: no more input, or no more room

  // Codes of up to INFLATE_BITS bits come out of a table, (symbol << 4) | length;
  // the longer ones are counted bit by bit.
  var INFLATE_BITS = 10

  function inflate_Huffman(symbols) {
    this.count = new Uint16Array(16)
    this.symbol = new Uint16Array(symbols)
    this.table = new Uint16Array(1 << INFLATE_BITS)
  }

  var inflate_dynLen = new inflate_Huffman(288)
  var inflate_dynDist = new inflate_Huffman(32)
  var inflate_fixLen = null
  var inflate_fixDist = null
  var inflate_lengths = new Uint8Array(320)
  var inflate_offs = new Uint16Array(16)
  var inflate_next = new Uint16Array(16)
  var inflate_order = [
    16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
  ]
  var inflate_lens = new Uint16Array([
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
    83, 99, 115, 131, 163, 195, 227, 258, 0, 0,
  ])
  var inflate_lext = new Uint8Array([
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
    5, 5, 0, 0, 0,
  ])
  var inflate_dists = new Uint16Array([
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513,
    769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577, 0, 0,
  ])
  var inflate_dext = new Uint8Array([
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
    11, 12, 12, 13, 13, 0, 0,
  ])

  // Makes the tables of h from n code lengths. Returns 0 for a complete set of
  // codes, above 0 for one with unused codes, below 0 for a wrong one.
  function inflate_construct(h, lengths, start, n) {
    var count = h.count
    var offs = inflate_offs
    var next = inflate_next
    var table = h.table
    var left = 1
    var code = 0
    var i
    var len
    var rev
    var j
    for (len = 0; len <= 15; len++) {
      count[len] = 0
    }
    for (i = 0; i < n; i++) {
      count[lengths[start + i]]++
    }
    for (i = 0; i < table.length; i++) {
      table[i] = 0
    }
    if (count[0] === n) {
      return 0
    }
    for (len = 1; len <= 15; len++) {
      left = (left << 1) - count[len]
      if (left < 0) {
        return left
      }
    }
    offs[1] = 0
    next[1] = 0
    for (len = 1; len < 15; len++) {
      offs[len + 1] = offs[len] + count[len]
      code = (code + count[len]) << 1
      next[len + 1] = code
    }
    for (i = 0; i < n; i++) {
      len = lengths[start + i]
      if (len === 0) {
        continue
      }
      h.symbol[offs[len]++] = i
      code = next[len]++
      if (len <= INFLATE_BITS) {
        rev = 0
        for (j = 0; j < len; j++) {
          rev = (rev << 1) | ((code >> j) & 1)
        }
        for (j = rev; j < table.length; j += 1 << len) {
          table[j] = (i << 4) | len
        }
      }
    }
    return left
  }

  // A code longer than the table: returns (symbol << 4) | length, 0 if there is
  // no such code.
  function inflate_longCode(h, hold) {
    var code = 0
    var first = 0
    var index = 0
    var len
    for (len = 1; len <= 15; len++) {
      code |= (hold >>> (len - 1)) & 1
      if (code - h.count[len] < first) {
        return (h.symbol[index + (code - first)] << 4) | len
      }
      index += h.count[len]
      first = (first + h.count[len]) << 1
      code <<= 1
    }
    return 0
  }

  function inflate_makeFixed() {
    var lengths = inflate_lengths
    var i
    for (i = 0; i < 288; i++) {
      lengths[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8
    }
    inflate_fixLen = new inflate_Huffman(288)
    inflate_construct(inflate_fixLen, lengths, 0, 288)
    for (i = 0; i < 30; i++) {
      lengths[i] = 5
    }
    inflate_fixDist = new inflate_Huffman(32)
    inflate_construct(inflate_fixDist, lengths, 0, 30)
  }

  // Where the input ended, after a call to the functions below.
  var inflate_end = 0

  // A raw deflate stream from src[sp..send) to dst[dp..dend). Returns the bytes
  // written, or an error below 0.
  function inflate_raw(src, sp, send, dst, dp, dend) {
    var start = dp
    var hold = 0
    var bits = 0
    var last = 0
    var type
    var lenCode
    var distCode
    var lenTable
    var distTable
    var mask = (1 << INFLATE_BITS) - 1
    var e
    var sym
    var len
    var dist
    var from
    var i
    var n
    var nlen
    var ndist
    while (!last) {
      if (sp - (bits >> 3) >= send) {
        return INFLATE_BUF_ERROR
      }
      if (bits < 16) {
        hold |= (src[sp] | (src[sp + 1] << 8)) << bits
        sp += 2
        bits += 16
      }
      last = hold & 1
      type = (hold >>> 1) & 3
      hold >>>= 3
      bits -= 3
      if (type === 3) {
        return INFLATE_DATA_ERROR
      }
      if (type === 0) {
        // Stored: gives back the whole bytes it holds.
        sp -= bits >> 3
        hold = 0
        bits = 0
        len = src[sp] | (src[sp + 1] << 8)
        if (sp + 4 > send) {
          return INFLATE_BUF_ERROR
        }
        if (len !== (~(src[sp + 2] | (src[sp + 3] << 8)) & 0xffff)) {
          return INFLATE_DATA_ERROR
        }
        sp += 4
        n = Math.min(len, send - sp, dend - dp)
        dst.set(src.subarray(sp, sp + n), dp)
        sp += n
        dp += n
        if (n < len) {
          return INFLATE_BUF_ERROR
        }
        continue
      }
      if (type === 1) {
        if (!inflate_fixLen) {
          inflate_makeFixed()
        }
        lenCode = inflate_fixLen
        distCode = inflate_fixDist
      } else {
        if (bits < 16) {
          hold |= (src[sp] | (src[sp + 1] << 8)) << bits
          sp += 2
          bits += 16
        }
        nlen = (hold & 31) + 257
        ndist = ((hold >>> 5) & 31) + 1
        n = ((hold >>> 10) & 15) + 4
        hold >>>= 14
        bits -= 14
        if (nlen > 286 || ndist > 30) {
          return INFLATE_DATA_ERROR
        }
        for (i = 0; i < 19; i++) {
          if (bits < 16) {
            hold |= (src[sp] | (src[sp + 1] << 8)) << bits
            sp += 2
            bits += 16
          }
          if (i < n) {
            inflate_lengths[inflate_order[i]] = hold & 7
            hold >>>= 3
            bits -= 3
          } else {
            inflate_lengths[inflate_order[i]] = 0
          }
        }
        lenCode = inflate_dynLen
        distCode = inflate_dynDist
        if (inflate_construct(lenCode, inflate_lengths, 0, 19) !== 0) {
          return INFLATE_DATA_ERROR
        }
        lenTable = lenCode.table
        i = 0
        while (i < nlen + ndist) {
          if (bits < 16) {
            hold |= (src[sp] | (src[sp + 1] << 8)) << bits
            sp += 2
            bits += 16
          }
          e = lenTable[hold & mask]
          if (e === 0) {
            return INFLATE_DATA_ERROR
          }
          hold >>>= e & 15
          bits -= e & 15
          sym = e >> 4
          if (sym < 16) {
            inflate_lengths[i++] = sym
            continue
          }
          len = 0
          if (sym === 16) {
            if (i === 0) {
              return INFLATE_DATA_ERROR
            }
            len = inflate_lengths[i - 1]
            n = 3 + (hold & 3)
            e = 2
          } else if (sym === 17) {
            n = 3 + (hold & 7)
            e = 3
          } else {
            n = 11 + (hold & 127)
            e = 7
          }
          hold >>>= e
          bits -= e
          if (i + n > nlen + ndist) {
            return INFLATE_DATA_ERROR
          }
          while (n--) {
            inflate_lengths[i++] = len
          }
        }
        if (inflate_lengths[256] === 0) {
          return INFLATE_DATA_ERROR
        }
        // An incomplete code is only right with a single code in it.
        e = inflate_construct(lenCode, inflate_lengths, 0, nlen)
        if (e < 0 || (e > 0 && nlen !== lenCode.count[0] + lenCode.count[1])) {
          return INFLATE_DATA_ERROR
        }
        e = inflate_construct(distCode, inflate_lengths, nlen, ndist)
        if (
          e < 0 ||
          (e > 0 && ndist !== distCode.count[0] + distCode.count[1])
        ) {
          return INFLATE_DATA_ERROR
        }
      }

      lenTable = lenCode.table
      distTable = distCode.table
      while (true) {
        if (bits < 16) {
          // Past the end of the input the bits are zeros or what follows it: the
          // check after the block finds out.
          hold |= (src[sp] | (src[sp + 1] << 8)) << bits
          sp += 2
          bits += 16
        }
        e = lenTable[hold & mask]
        if (e === 0) {
          e = inflate_longCode(lenCode, hold)
          if (e === 0) {
            return INFLATE_DATA_ERROR
          }
        }
        hold >>>= e & 15
        bits -= e & 15
        sym = e >> 4
        if (sym < 256) {
          if (dp >= dend) {
            return INFLATE_BUF_ERROR
          }
          dst[dp++] = sym
          continue
        }
        if (sym === 256) {
          break
        }
        sym -= 257
        if (sym >= 29) {
          return INFLATE_DATA_ERROR
        }
        if (bits < 16) {
          hold |= (src[sp] | (src[sp + 1] << 8)) << bits
          sp += 2
          bits += 16
        }
        n = inflate_lext[sym]
        len = inflate_lens[sym] + (hold & ((1 << n) - 1))
        hold >>>= n
        bits -= n
        if (bits < 16) {
          hold |= (src[sp] | (src[sp + 1] << 8)) << bits
          sp += 2
          bits += 16
        }
        e = distTable[hold & mask]
        if (e === 0) {
          e = inflate_longCode(distCode, hold)
          if (e === 0) {
            return INFLATE_DATA_ERROR
          }
        }
        hold >>>= e & 15
        bits -= e & 15
        sym = e >> 4
        if (sym >= 30) {
          return INFLATE_DATA_ERROR
        }
        if (bits < 16) {
          hold |= (src[sp] | (src[sp + 1] << 8)) << bits
          sp += 2
          bits += 16
        }
        n = inflate_dext[sym]
        dist = inflate_dists[sym] + (hold & ((1 << n) - 1))
        hold >>>= n
        bits -= n
        from = dp - dist
        if (from < start) {
          return INFLATE_DATA_ERROR
        }
        n = Math.min(len, dend - dp)
        for (i = 0; i < n; i++) {
          dst[dp++] = dst[from++]
        }
        if (n < len) {
          return INFLATE_BUF_ERROR
        }
      }
    }
    sp -= bits >> 3
    if (sp > send) {
      return INFLATE_BUF_ERROR
    }
    inflate_end = sp
    return dp - start
  }

  // As inflateInit2 and inflate(Z_FINISH): windowBits is -15 for raw deflate, 15
  // for zlib and 16 + 15 for gzip. Returns the bytes written, or an error below
  // 0; inflate_end tells where the input ended.
  function inflate(windowBits, src, sp, send, dst, dp, dend) {
    var n
    var flags
    if (windowBits < 0) {
      return inflate_raw(src, sp, send, dst, dp, dend)
    }
    if (windowBits <= MAX_WBITS) {
      if (
        sp + 2 > send ||
        (src[sp] & 15) !== 8 ||
        src[sp] >> 4 > 7 ||
        ((src[sp] << 8) | src[sp + 1]) % 31 !== 0 ||
        src[sp + 1] & 0x20
      ) {
        return INFLATE_DATA_ERROR
      }
      n = inflate_raw(src, sp + 2, send, dst, dp, dend)
      if (n < 0) {
        return n
      }
      sp = inflate_end
      inflate_end = sp + 4
      if (inflate_end > send) {
        return INFLATE_BUF_ERROR
      }
      flags =
        (src[sp] << 24) | (src[sp + 1] << 16) | (src[sp + 2] << 8) | src[sp + 3]
      return adler32(1, dst.subarray(dp, dp + n), n) === flags >>> 0
        ? n
        : INFLATE_DATA_ERROR
    }
    if (
      sp + 10 > send ||
      src[sp] !== 0x1f ||
      src[sp + 1] !== 0x8b ||
      src[sp + 2] !== 8 ||
      src[sp + 3] & 0xe0
    ) {
      return INFLATE_DATA_ERROR
    }
    flags = src[sp + 3]
    sp += 10
    if (flags & 4) {
      sp += 2 + (src[sp] | (src[sp + 1] << 8))
    }
    if (flags & 8) {
      while (sp < send && src[sp] !== 0) {
        sp++
      }
      sp++
    }
    if (flags & 16) {
      while (sp < send && src[sp] !== 0) {
        sp++
      }
      sp++
    }
    if (flags & 2) {
      sp += 2
    }
    n = inflate_raw(src, sp, send, dst, dp, dend)
    if (n < 0) {
      return n
    }
    sp = inflate_end
    inflate_end = sp + 8
    if (inflate_end > send) {
      return INFLATE_BUF_ERROR
    }
    return kirk_rd32(src, sp) ===
      (crc32(0, dst.subarray(dp, dp + n), n) | 0) &&
      kirk_rd32(src, sp + 4) === n
      ? n
      : INFLATE_DATA_ERROR
  }

  // The whole of bytes, to a new Uint8Array of outSize bytes at most (without
  // outSize, as many as it has). null if it is not right or does not fit. info,
  // optional, gets in consumed the bytes of the input that it took.
  function inflate_all(windowBits, bytes, outSize, guess, info) {
    var size = outSize === undefined ? guess : outSize
    var out
    var n
    while (true) {
      out = new Uint8Array(size)
      n = inflate(windowBits, bytes, 0, bytes.length, out, 0, size)
      if (n >= 0) {
        if (info) {
          info.consumed = inflate_end
        }
        return n === size ? out : out.subarray(0, n)
      }
      // At most 1032 to 1: beyond that it is the input that ran out.
      if (
        n !== INFLATE_BUF_ERROR ||
        outSize !== undefined ||
        size > bytes.length * 1032 + 1024
      ) {
        return null
      }
      size = size * 2 + 1024
    }
  }

  function inflateRaw(bytes, outSize, info) {
    return inflate_all(-MAX_WBITS, bytes, outSize, bytes.length * 4, info)
  }

  function gunzip(bytes, outSize, info) {
    var size = kirk_rd32(bytes, bytes.length - 4) >>> 0
    return inflate_all(
      16 + MAX_WBITS,
      bytes,
      outSize,
      size > 0 && size <= bytes.length * 1032 ? size : bytes.length * 4,
      info
    )
  }

  var crc32_table = null

  // crc32(0, bytes, length) starts one, crc32(crc, ...) goes on with it.
  function crc32(crc, buf, len) {
    var t = crc32_table
    var i
    var j
    var c
    if (!t) {
      t = crc32_table = new Int32Array(256)
      for (i = 0; i < 256; i++) {
        c = i
        for (j = 0; j < 8; j++) {
          c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
        }
        t[i] = c
      }
    }
    c = ~crc
    for (i = 0; i < len; i++) {
      c = (c >>> 8) ^ t[(c ^ buf[i]) & 255]
    }
    return ~c >>> 0
  }

  // adler32(1, bytes, length) starts one.
  function adler32(adler, buf, len) {
    var a = adler & 0xffff
    var b = (adler >>> 16) & 0xffff
    var i = 0
    var end
    while (i < len) {
      end = Math.min(i + 3800, len)
      while (i < end) {
        a += buf[i++]
        b += a
      }
      a %= 65521
      b %= 65521
    }
    return ((b << 16) | a) >>> 0
  }

  // ---- Core/ELF/PrxDecrypter.cpp ----

  // PSP_Header: signature 0, attribute 4, comp_attribute 6, modname 0xA,
  // elf_size 0x28, psp_size 0x2C, devkitversion 0x78, decrypt_mode 0x7C,
  // comp_size 0xB0, tag 0xD0.
  var PSP_HEADER_SIZE = 0x150
  var PSP_MAGIC = 0x5053507e // "~PSP"
  var SCE_MAGIC = 0x4543537e // "~SCE"
  var ELF_MAGIC = 0x464c457f

  // PSP_Header::decrypt_mode. Only the one we act on is named.
  var PRX_DECRYPT_MODE_SPRX = 23

  // A module that arrived inside an NPDRM EDAT carries this fixed XOR on top of
  // its tag's key. It goes with the decrypt_mode above, not with any tag.
  var xor_91E0A9AD = kirk_hex("847bf5fee84dad7ab506280e09fa81e1")

  // Thank you PSARDUMPER & JPCSP keys

  // tag, key (name in PPSSPP), code, codeExtra, scrambleKey
  var g_tagInfo = [
    // g_key0
    [
      0x00000000,
      "bef3217b1d5e9c29715e9c1c4546cb96e01b9b3c3dde85eb22207f4aaa6e20c2" +
        "65320bd5670577554008083cf2551d98f3f6d85fc5b08eee52814d94518627f8" +
        "faba052733e52084e94a152732aa194840aaa35965cfb32c6d4674f20556653a" +
        "8ff8b021268db1c55190c1644ec969d6f23570e809593a9d02714e6fce46a9dc" +
        "1b881684a597b0bac625912472084cb3",
      0x42,
      0x0,
      false,
    ],
    // g_key2
    [
      0x02000000,
      "32a9fdcc766fc051cfcc6d041e82e1494c023b7d6558da9d25988cccb57de9d1" +
        "cbd8746887c97134fcb3ed725d36c8813ae361e159db92fcecb10920e44ca9b1" +
        "6b69032fd836e287e98c2b3b84e70503830871f939db39b037ea3b8905684de7" +
        "bd385c2a13c88db07523b3152545be4690fd0301a2870ea96aa6ab52807bbf85" +
        "63cee845d316d74d2d0de3f556e43aaf",
      0x45,
      0x0,
      false,
    ],
    // g_key3
    [
      0x03000000,
      "caf5c8a680c0676d3a4d4f926aa07c049702640858a7d44f875a68bdc201279b" +
        "352ab6833c536b720cfa22e5b4064bc2ac1c9d457b41c5a8a262ea4f42d71506" +
        "098d623014ab4fc45e71ff697d83d8d28b0bedbeae576e1e02c4e861067a36be" +
        "5e2b3f5458c03edb752085becc4d7e1e55ea6415b42578ecad8c53c07f2cf770" +
        "d0c3e849c57ea9eda4b092f42ab05ee0",
      0x46,
      0x0,
      false,
    ],
    // g_key44
    [
      0x4467415d,
      "05e080ef9f68543acd9cc943be27771b3800b85c62fe2edd2cf969f3c5940f16" +
        "19005629c5103cbf6655cef226c6a2ce6f8101b61e48e764bdde340cb09cf298" +
        "d704c53ff039fbc8d8b32102a236f96300483a9ae332cc6efd0c128e231636b0" +
        "89e6e1aeeb0255741cc6a6e4b43ef2741358fad7eb1619b057843212d297bcd2" +
        "d8256464a5808332b18ada43c92a124b",
      0x59,
      0x59,
      false,
    ],
    // g_key20
    [
      0x207bbf2f,
      "0008b533cd5f2ff31f88143c952a8a6ed5effe29e3ea941343d46bbd83c02108" +
        "d379b3fa65e113e6d354a7f552298b10151e4b0abadeea61df6575550153463b" +
        "c3ec54ae0933426119ffc970ece50a5b26f19d985f7a989d0e75bc5527ba6ec6" +
        "e888e92dda0066f7cbdc8203f2f569556212438ed3e38f2887216f659c2ed137" +
        "b49e532f8e9992a4f75839ed2365e939",
      0x5a,
      0x5a,
      false,
    ],
    // g_key3A
    [
      0x3ace4dce,
      "697087671756bd3adcb13ac27d5057ab407f6a06b9f9de24e459f706b124f5dc" +
        "5e3e79132d025903a2e1e7aafab2b9764003169aba2f8287bb8fe219028a339e" +
        "9a7e00d8f17a31eade7106637cca670baf92518626353cea8e8c442b5492598b" +
        "cbe90246da6ce14dbbd564e18ed8ec07f8e5ff99c1008876ed91b05334740484" +
        "bcdb26b4bb48f9365821144692b49b74",
      0x5b,
      0x5b,
      false,
    ],
    // g_key_INDEXDAT1xx
    [
      0x07000000,
      "af00cb762fe61c11367eb2b7f9e88d6d6af14bd57303e9d982d999750e2bf851" +
        "ad03616335bc408e942c332fe9aa13f5e9fe2ad2873934040cb85bfc899d3412" +
        "bb81a414e83aed254f0e507d57b7d143adfd597b34bffb4c3674d1c3db21dac1" +
        "808c4da35d232b964805423efe9fcf095c3f88d4b59c0ed9e9f4ae00e96d88f0" +
        "5b8aa5624655a552b5411997ac9fb7f5",
      0x4a,
      0x0,
      false,
    ],
    // g_keyEBOOT1xx
    [
      0x08000000,
      "ef69cb1812898e15bb0ef9de23fbb04c18ee87366e4a8d8656c7b5191d5516ee" +
        "6c2dcbe760c647973f1495ce77f45629de4a8203f19d0c2124eb29509fe6df81" +
        "009bc839918b0cb0c2f92deffc933ae1a8a4948b9dd01d490d406a68e4c7d4ce" +
        "c9b7c89628dcaa1e840b17a4dc5d5d50cfc3a65d2dfa5d0eb519796ec7295ece" +
        "94dbacaadd0cf7452537a7623d56e6cc",
      0x4b,
      0x0,
      false,
    ],
    // g_keyEBOOT2xx
    [
      0xc0cb167c,
      "fa368eda4774d95d7498c176af7ee597bd09ab1cc6ba35988192d303cf05b203" +
        "34e7822863f614e775276eb9c7af8abd29ecd31d6ca1a4ec87ec695f921e9885" +
        "21aefc7c16dde9ba0478a9e6fc02ee2e3d8adf61640531dd49e197963b3f45c2" +
        "56841df9c86bda39f5fee5b3a393c589bc8a5cfb12720b6ccbd30de1a8b2d098" +
        "4718d65f5723dcf06a160177683b5c0f",
      0x5d,
      0x5d,
      false,
    ],
    // g_demokeys_280
    [
      0x7f24bdcd,
      "b482522aa5dd06871cec884c8e7004d5d24d6372602f2eddb5fdd5e37d6350e0" +
        "ac695c297df5617bb0124459ce25d913dde86b2ae69495bc398a4a1f09596bc5" +
        "f7b2cf529f08ee03217aa55c0f0964dbf3569a5e3366c5131d8dc4d97259a0cd" +
        "b2139ed0dfd3ed7dbb874336887420cb3f4bc1be110d9c7c40ed169919959065" +
        "b3b15bc584e097e98b4383b455d2a2b8",
      0x60,
      0x60,
      false,
    ],
    // g_keyUPDATER
    [
      0x0b000000,
      "bf3c60a5412448d7cc6457f60b06901f453ea74e92d151e58a5db7e76e505a46" +
        "2210fb405033272c44da96808e19479977ee8d272e065d7445fa48c1af822583" +
        "da86db5fcec415cb2fc62425b1c32e6c9ee39b36c41febf71ace511ef43605d7" +
        "d8394dc313fb1874e14dc8e33cf018b14e8d01a20d77d8e690f320574163f917" +
        "8fa6a46028dd2713644c9405124c2c0c",
      0x4e,
      0x0,
      false,
    ],
    // g_keyDEMOS27X
    [
      0x0c000000,
      "2f10bf1a71d096d5b252c56f1f53f2d4d9cd25f003af9aafcf57cfe0c4945425" +
        "5e67037084c87b90e44e2d000d7a680b4fa43a9e81da8ff58cac26ec9db4c93a" +
        "37c071344d83f3b01144dc1031ea32a26bfae5e2034b5945871c3ae4d1d9da31" +
        "0370cd08df2f9cfa251d895a34195c9be566f322324a085fd51655699fbe4522" +
        "05d76d4fa1b8b8c400a613bc3bfcb777",
      0x4f,
      0x0,
      false,
    ],
    // g_keyMEIMG250
    [
      0x0f000000,
      "bcfe81a3c9d5b9998d0a566c959f3030cc4626795e4eb682ad51391ac42e180a" +
        "b43161c48a0cc577c6165f322e94d102c48aa30ac60a942a2647036733b12de5" +
        "0721efd2901ec885ba64d1c81dce8dc375a28b940346b80d373647e2dafc74cd" +
        "663d8e5822e8286d8b541e896df53cf566dbbd0baa86b2c44bbceb2bf41f26fc" +
        "05e7b8925269eedce542045e217feb8b",
      0x52,
      0x0,
      false,
    ],
    // g_keyMEIMG260
    [
      0x862648d1,
      "98d6bf1124b3f9d7274952dd865b21166dc34a5017b2435847daa0e5e7a173bb" +
        "35db15293afd5c3705a970bbcaef2b279107962ebb9907eac8e65ab873f7cac9" +
        "41e60e259e4ae7065d894452a555674653af849a744102e11e03baeeceb980ed" +
        "725f31bc7f062158583031e806e7d0d23e93d8e6b47fd1d7c49650503b0ba5fd" +
        "3dae35468a9c48eb2d762d4231328b5a",
      0x52,
      0x52,
      false,
    ],
    // g_keyUNK1
    [
      0x207bbf2f,
      "0008b533cd5f2ff31f88143c952a8a6ed5effe29e3ea941343d46bbd83c02108" +
        "d379b3fa65e113e6d354a7f552298b10151e4b0abadeea61df6575550153463b" +
        "c3ec54ae0933426119ffc970ece50a5b26f19d985f7a989d0e75bc5527ba6ec6" +
        "e888e92dda0066f7cbdc8203f2f569556212438ed3e38f2887216f659c2ed137" +
        "b49e532f8e9992a4f75839ed2365e939",
      0x5a,
      0x5a,
      false,
    ],
    // g_key_GAMESHARE1xx
    [
      0x09000000,
      "e8531b72c6313efca2a25bf872acf03caba7ee54cbbf59596b83b854131343bc" +
        "cff29e98b236cef0f84cba9831c971e9c85d37a0a02fe50826d40dac01d6e457" +
        "c7616ec58ab91aeff4f8d9d108a7e95f079df03e8c1a0cfa5cea1ea9c582f458" +
        "0203802cc3f6e67ebbbb6affd0d01021887a29d3d31200987bc859dc9257dc7f" +
        "a65d3fdb87b723fcd38e692212e880b6",
      0x4c,
      0x0,
      false,
    ],
    // g_key_GAMESHARE2xx
    [
      0xbb67c59f,
      "c757a7943398d39f718350f8290b8b32dab9bc2cc6b91829ba504c94d0e7dcf1" +
        "66390c64083d0bc9ba17adf44bf8a06c677c76f75aa5d3a46a5c084a7170b26b" +
        "fb388bfab831db3ff296718b4aed9bdb845b6251b481144c08f584f67047b430" +
        "748eaa93bc79c5908dc86e240212052e2e8474c797d985a1dd3a2b7a6d5b83fe" +
        "4d188f50134f4cebd393190ed2df96ba",
      0x5e,
      0x5e,
      false,
    ],
    // g_keyUPDATER_PSAR
    [
      0x0e000000,
      "de57b77717dd62ee7b78035d4486ca59208df69328938121714ea786ca82241b" +
        "58ae745f6c018d5632884d9a7243a22e84f40c82b906fcfc6afb5b8ad79c9fbf" +
        "010d8515ba5fed399383c34cafde3aedbf68a71a778abd8965415646d9db3373" +
        "816ce862969b29035aaeaf732053a040e84b6610996ab7e570dde029282460ea" +
        "30ae4220328d6f94715f9ea2d57f0c7c",
      0x51,
      0x0,
      true,
    ],
    // g_keyUPDATER_PSAR_100
    [
      0x06000000,
      "8415128ca883d780ef1e88dbbc6196232bf388fce53fb5de985aa06bde0a55db" +
        "f2f84436ebd194554a393e937c3de3021288e7f5f8f0c1eb251b8dc6b81e2b44" +
        "a5b76a7ed03946926d71de0797b82f1018badd53c6072b98248a740d5c645dfe" +
        "8ee767439396b3a1a1a8ec12c4fb5844fc550a9c1e3037fa5424d303e292bd31" +
        "2303eaf7e773de093bb38379da17850e",
      0x49,
      0x0,
      true,
    ],
  ]

  // tag, key (name in PPSSPP), code, type, seed
  var g_tagInfo2 = [
    [0x0b2b90f0, "39f7df19d710ea9f02db3fb1109f266b", 0x5c], // keys_9DC14891_1
    [0x0b2b91f0, "461dc9c21d44a668f20637bf62cd119e", 0x5c], // keys_9DC14891_2
    [0x0b2b92f0, "110d1a4c8a1917dcd05a6547a5038522", 0x5c], // keys_9DC14891_3
    [0x495be403, "e4988e935b94af19ea306cea6f1f1159", 0x5c], // keys_9DC14891_26x
    [0x0b2b05f0, "c31a78c5f5bec692f9ef94ea51e55711", 0x5c], // keys_9DC14891_28x
    [0x0b2b06f0, "9686dd7887a72bd9ddc66c4f89fbd4d7", 0x5c], // keys_9DC14891_30x
    [0x0b2b08f0, "27e131f5f79be788d68d7c0d9973a18f", 0x5c], // keys_9DC14891_31x
    [0x0b2b0af0, "6b3f9158ed40685493d6453f2cd42343", 0x5c], // keys_9DC14891_35x
    [0x0b2b10f0, "f2914efa4a51977e9931324a18af84ec", 0x5c], // keys_9DC14891_36x
    [0x0b2b0bf0, "f815cc79108916d6251100eb6bb113e2", 0x5c], // keys_9DC14891_50x_01g
    [0x0b2b11f0, "1a26fd16320e71d0dcd13ce553d54499", 0x5c], // keys_9DC14891_50x_02g
    [0x0b2b1ef0, "20dcefb80a8d432768b9f91138948428", 0x5c], // keys_9DC14891_50x_03g
    [0x0b2b0cf0, "2fb504efcbc8ec823126f70a186fafc7", 0x5c], // keys_9DC14891_60x_01g
    [0x0b2b12f0, "e5b6dc8394d176ea992d2216e803a203", 0x5c], // keys_9DC14891_60x_02g
    [0x0b2b1ff0, "ef007932ce707121060ca3a07ba89653", 0x5c], // keys_9DC14891_60x_03g
    [0x0b2b80f0, "57b4a65c752db94de167e331bf4d70f8", 0x5c], // keys_9DC14891_63x_01g
    [0x0b2b81f0, "29200b22cf1fd75064a75020ec226fb8", 0x5c], // keys_9DC14891_63x_02g
    [0x0b2b82f0, "04b69f9239ebe8b2cb3829f64177ffad", 0x5c], // keys_9DC14891_63x_03g
    [0x4c9494f0, "76f26c0aca3aba4eac76d240f5c3bff9", 0x43], // keys660_k1
    [0x4c9495f0, "7a3e5575b96afc4f3ee3dfb36ce82a82", 0x43], // keys660_k2
    [0x4c9490f0, "fa790936e619e8a4a94137188102e9b3", 0x43], // keys660_k3
    [0x4c9491f0, "85931fed2c4da453599c3f16f350de46", 0x43], // keys660_k8
    [0x4c9493f0, "c8a07098aee62b80d791e6ca4ca9784e", 0x43], // keys660_k4
    [0x4c9497f0, "bff834028447bd871c52032379bb5981", 0x43], // keys660_k5
    [0x4c9492f0, "d283cc63bb1015e77bc06dee349e4afa", 0x43], // keys660_k6
    [0x4c9496f0, "ebd91e053caeab62e3b71f37e5cd68c3", 0x43], // keys660_k7
    [0x457b90f0, "ba7661478b55a8728915796dd72f780e", 0x5b], // keys660_v1
    [0x457b91f0, "c59c779c4101e48579c87163a57d4ffb", 0x5b], // keys660_v7
    [0x457b92f0, "928ca412d65c55315b94239b62b3db47", 0x5b], // keys660_v6
    [0x457b93f0, "88af18e9c3aa6b56f7c5a8bf1a84e9f3", 0x5b], // keys660_v3
    [0x380290f0, "f94a6b96793fee0a04c88d7e5f383acf", 0x5a], // keys660_v2
    [0x380291f0, "86a07d4db36ba2fdf41585702d6a0d3a", 0x5a], // keys660_v8
    [0x380292f0, "d1b0aec324361349d649d788eaa49986", 0x5a], // keys660_v4
    [0x380293f0, "cb93123831c02d2e7a185cac9293ab32", 0x5a], // keys660_v5
    [0x4c948cf0, "017bf0e9be9add5437ea0ec4d64d8e9e", 0x43], // keys639_k3
    [0x4c948df0, "9843ff8568b2db3bd422d04fab5f0a31", 0x43], // keys638_k4
    [0x4c948bf0, "91f2029e633230a91dda0ba8b741a3cc", 0x43], // keys636_k2
    [0x4c948af0, "07e308647f60a3366a762144c9d70683", 0x43], // keys636_k1
    [0x4c9487f0, "81d1128935c8ea8be0022d2d6a1867b8", 0x43], // keys630_k8
    [0x457b83f0, "771c065f53ec3ffc22ce5a27ff78a848", 0x5b], // keys630_k7
    [0x4c9486f0, "8ddbdc5cf2702b40b23d0009617c1060", 0x43], // keys630_k6
    [0x457b82f0, "873721cc65aeaa5f40f66f2a86c7a1c8", 0x5b], // keys630_k5
    [0x457b81f0, "aaa1b57c935a95bdef6916fc2b9231dd", 0x5b], // keys630_k4
    [0x4c9485f0, "238d3dae4150a0faf32f32cec727cd50", 0x43], // keys630_k3
    [0x457b80f0, "d43518022968fba06aa9a5ed78fd2e9d", 0x5b], // keys630_k2
    [0x4c9484f0, "36b0dcfc592a951d802d803fcd30a01b", 0x43], // keys630_k1
    [0x457b28f0, "b1b37f76c3fb88e6f860d3353ca34ef3", 0x5b], // keys620_e
    [0x457b0cf0, "ac34bab1978dae6fbae8b1d6dfdff1a2", 0x5b], // keys620_a
    [0x380228f0, "f28f75a73191ce9e75bd2726b4b40c32", 0x5a], // keys620_5v
    [0x4c942af0, "418a354f693adf04fd3946a25c2df221", 0x43], // keys620_5k
    [0x4c9428f0, "f1bc1707aeb7c830d8349d406a8edf4e", 0x43], // keys620_5
    [0x4c941df0, "1d13e95004733dd2e1dab9c1e67b25a7", 0x43], // keys620_1
    [0x4c941cf0, "d6bdce1e12af9ae66930deda88b8fffb", 0x43], // keys620_0
    [0x4c9422f0, "e145932c53e2ab066fb68f0b6691e71e", 0x43], // keys600_2
    [0x4c941ef0, "e35239973b84411cc323f1b8a9094bf0", 0x43], // keys600_1
    [0x4c9429f0, "6d72a4ba7fbfd1f1a9f3bb071bc0b366", 0x43], // keys570_5k
    [0x4c941bf0, "ab1a7443f74fe5ff04a5fc3becd4f8f0", 0x43], // keys555_k2
    [0x4c941af0, "9ffd4c2820b13e76364aab1c54bc3bdc", 0x43], // keys555_k1
    [0x457b0bf0, "7b9472274ccc543baedf4637ac014d87", 0x5b], // keys505_a
    [0x4c9419f0, "582a4c69197b833dd26161fe14eeaa11", 0x43], // keys505_1
    [0x4c9418f0, "2e8e97a28542707318daa08af862a2b0", 0x43], // keys505_0
    [0x457b1ef0, "a35d51e656c801cae377bfcdff24da4d", 0x5b], // keys500_c
    [0x4c941ff0, "2c8eaf1dff79731aad96ab09ea35598b", 0x43], // keys500_2
    [0x4c9417f0, "bae2a31207ff041b64a51185f72f995b", 0x43], // keys500_1
    [0x4c9416f0, "eb1b530b624932581f830af4993d75d0", 0x43], // keys500_0
    [0x4c9414f0, "45ef5c5ded81998412948fabe8056d7d", 0x43], // keys390_0
    [0x4c9415f0, "701b082522a14d3b6921f9710aa841a9", 0x43], // keys390_1
    [0x4c9412f0, "26380aaca5d874d132b72abf799e6ddb", 0x43], // keys370_0
    [0x4c9413f0, "53e7abb9c64a4b779217b5740adaa9ea", 0x43], // keys370_1
    [0x457b10f0, "7110f0a41614d59312ff7496df1fda89", 0x5b], // keys370_2
    [0x4c940df0, "3c2b51d42d8547da2dca18dffe5409ed", 0x43], // keys360_0
    [0x4c9410f0, "311f98d57b58954532ab3ae389324b34", 0x43], // keys360_1
    [0x4c940bf0, "3b9b1a56218014ed8e8b0842fa2cdc3a", 0x43], // keys330_0
    [0x457b0af0, "e8be2f06b1052ab9181803e3eb647d26", 0x5b], // keys330_1
    [0x38020af0, "ab8225d7436f6cc195c5f7f063733fe7", 0x5a], // keys330_2
    [0x4c940af0, "a8b14777dc496a6f384c4d96bd49ec9b", 0x43], // keys330_3
    [0x4c940cf0, "ec3bd2c0fac1eeb99abcffa389f2601f", 0x43], // keys330_4
    [0xcfef09f0, "a241e839665bfabb1b2d6e0e33e5d73f", 0x62], // keys310_0
    [0x457b08f0, "a4608fababdea5655d433ad15ec3ffea", 0x5b], // keys310_1
    [0x380208f0, "e75c857a59b4e31dd09ecec2d6d4bd2b", 0x5a], // keys310_2
    [0xcfef08f0, "2e00f6f752cf955aa126b4849b58762f", 0x62], // keys310_3
    [0xcfef07f0, "7ba1e25a91b9d31377654ab7c28a10af", 0x62], // keys303_0
    [0xcfef06f0, "9f671a7a22f3590baa6da4c68bd00377", 0x62], // keys300_0
    [0x457b06f0, "15076326dbe2693456082a934e4b8ab2", 0x5b], // keys300_1
    [0x380206f0, "563b69f729882f4cdbd5de80c65cc873", 0x5a], // keys300_2
    [0xcfef05f0, "cafbbfc750eab4408e445c6353ce80b1", 0x62], // keys280_0
    [0x457b05f0, "409bc69ba9fb847f7221d23696550974", 0x5b], // keys280_1
    [0x380205f0, "03a7cc4a5b91c207fffc26251e424bb5", 0x5a], // keys280_2
    [0x16d59e03, "c32489d38087b24e4cd749e49d1d34d1", 0x62], // keys260_0
    [0x76202403, "f3ac6e7c040a23e70d33d82473392b4a", 0x5b], // keys260_1
    [0x0f037303, "72b439ff349bae8230344a1da2d8b43c", 0x5a], // keys260_2
    [0x4c940ff0, "8002c0bf000ac0bf4003c0bf40000000", 0x43], // key_2DA8
    [0x4467415d, "660fcb3b3075e3100a9565c73c938722", 0x59], // key_22E0
    [0x00000000, "6a1971f318ded3a26d3bdec7be98e24c", 0x42], // key_21C0
    [0x01000000, "50cc03ac3f531afa0aa4342386617f97", 0x43], // key_2250
    // key_2E5E0AF0
    [
      0x2e5e0af0,
      "acd76d90333738923141d636af9f1715",
      0x48,
      5,
      "69ba5534f0c0d671e31fdb97e07cd22a",
    ],
    // key_2E5E10F0
    [
      0x2e5e10f0,
      "9d5c5baf8cd8697e519f7096e6d5c4e8",
      0x48,
      5,
      "69ba5534f0c0d671e31fdb97e07cd22a",
    ],
    // key_2E5E11F0
    [
      0x2e5e11f0,
      "75ebe843f4878fd0147f7e39adaf049d",
      0x48,
      5,
      "69ba5534f0c0d671e31fdb97e07cd22a",
    ],
    // key_2E5E12F0
    [
      0x2e5e12f0,
      "8a7bc9d6525888ea518360ca1679e207",
      0x48,
      5,
      "69ba5534f0c0d671e31fdb97e07cd22a",
    ],
    // key_2E5E13F0
    [
      0x2e5e13f0,
      "ffa468c331cab74cf123ff01653d2636",
      0x48,
      5,
      "69ba5534f0c0d671e31fdb97e07cd22a",
    ],
    // key_2E5E80F0
    [
      0x2e5e80f0,
      "0f74af4375cdda398156d9613e16c892",
      0x48,
      5,
      "69ba5534f0c0d671e31fdb97e07cd22a",
    ],
    // key_2E5E90F0
    [
      0x2e5e90f0,
      "67e48f4c08a07db15f51a77298a82d7e",
      0x48,
      5,
      "69ba5534f0c0d671e31fdb97e07cd22a",
    ],
    [0x2fd30bf0, "d85879f9a422af8690acda45ce60403f", 0x47], // key_2FD30BF0
    [0xd91605f0, "b88c458bb6e76eb85159a6537c5e8631", 0x5d, 2], // key_D91605F0
    [0xd91606f0, "ed10e036c4fe83f375705ef6a44005f7", 0x5d, 2], // key_D91606F0
    [0xd91608f0, "5c770cbbb4c24fa27e3b4eb4b4c870af", 0x5d, 2], // key_D91608F0
    [0xd91609f0, "d036127580562043c430943e1c75d1bf", 0x5d, 2], // key_D91609F0
    [0xd9160af0, "10a9ac16ae19c07e3b607786016ff263", 0x5d, 2], // key_D9160AF0
    [0xd9160bf0, "8383f13753d0befc8da73252460ac2c2", 0x5d, 2], // key_D9160BF0
    [0xd91611f0, "61b0c0587157d9fa74670e5c7e6e95b9", 0x5d, 2], // key_D91611F0
    [0xd91612f0, "9e20e1cdd788dec0319b10afc5b87323", 0x5d, 2], // key_D91612F0
    [0xd91613f0, "ebff40d8b41ae166913b8f64b6fcb712", 0x5d, 2], // key_D91613F0
    [0xd91614f0, "fdf7b73c9fd1339511b8b5bb54237385", 0x5d, 2], // key_D91614F0
    [0xd91615f0, "c803e34450f1e72a6a0dc361b68e5f51", 0x5d, 2], // key_D91615F0
    [0xd91616f0, "5303b86a101998491caf30e4251b6b28", 0x5d, 2], // key_D91616F0
    [0xd91617f0, "02fa487375afae0a67892b954b0987a3", 0x5d, 2], // key_D91617F0
    [0xd91618f0, "96967cc3f712da621bf69a9a4444bc48", 0x5d, 2], // key_D91618F0
    [0xd91619f0, "e032a7086b2b292cd14d5beea8c8b4e9", 0x5d, 2], // key_D91619F0
    [0xd9161af0, "27e5a74952e194673566910ce89a2524", 0x5d, 2], // key_D9161AF0
    [0xd91620f0, "521cb45f403b9addacfcea92fdddf590", 0x5d, 2], // key_D91620F0
    [0xd91621f0, "d1912ea621142962f6edaecbdda3bafe", 0x5d, 2], // key_D91621F0
    [0xd91622f0, "595d784d21b201176c9ab51bdab7f9e6", 0x5d, 2], // key_D91622F0
    [0xd91623f0, "aa45eb4f62fbd10d71d562d2f5bfa52f", 0x5d, 2], // key_D91623F0
    [0xd91624f0, "61b726af8bf14158836ac49212cbb1e9", 0x5d, 2], // key_D91624F0
    [0xd91628f0, "49a4fc66dce76221db18a750d6a8c1b6", 0x5d, 2], // key_D91628F0
    [0xd91680f0, "2c229b123674116749d1d18892f6a1d8", 0x5d, 6], // key_D91680F0
    [0xd91681f0, "52b6366c8c467f7acc116299c199be98", 0x5d, 6], // key_D91681F0
    [0xd82310f0, "9d09fd20f38f10690db26f00ccc5512e", 0x51], // keys02G_E
    [0xd8231ef0, "4f445c62b353c430fc3aa45becfe51ea", 0x51], // keys03G_E
    [0xd82328f0, "5daa72f226604d1ce72dc8a32f79c554", 0x51], // keys05G_E
    [0x279d08f0, "c7277285aba7f7f04cc186cce37f17ca", 0x61], // oneseg_310
    [0x279d06f0, "76409e08db9b3ba1478a968ef3f76292", 0x61], // oneseg_300
    [0x279d05f0, "23dc3bb5a982d6ea63a36e2b2be9e154", 0x61], // oneseg_280
    [0xd66df703, "224357682f41ce654ca37cc6c4acf360", 0x61], // oneseg_260_271
    [0x279d10f0, "12570d8a166d8706037dc88b62a332a9", 0x61], // oneseg_slim
    [0x3c2a08f0, "1e2e3849dad41608272ef3bc37758093", 0x67], // ms_app_main
    [0xadf305f0, "1299705e24076cd02d06fe7eb30c1126", 0x60], // demokeys_280
    [0xadf306f0, "4705d5e3561e819b092f06db6b1292e0", 0x60], // demokeys_3XX_1
    [0xadf308f0, "f662396e26224dca026416997b9ae7b8", 0x60], // demokeys_3XX_2
    [0x8004fd03, "f4aef4e186ddd29c7cc542a695a08388", 0x5d, 2], // ebootbin_271_new
    [0x0a35ea03, "f948380c9688a7744f65a054c276d9b8", 0x5e], // gameshare_260_271
    [0x7b0505f0, "2d86773a56a44fdd3c167193aa8e1143", 0x5e], // gameshare_280
    [0x7b0506f0, "781ad28724bda296183f893672909285", 0x5e], // gameshare_300
    [0x7b0508f0, "c97d3e0a54816ec7137499746218e7dd", 0x5e], // gameshare_310
    [0x380210f0, "322cfa75e47e93eb9f22808557089848", 0x5a], // key_380210F0
    [0x380280f0, "970912d3db02bdd8e77451fef0ea6c5c", 0x5a], // key_380280F0
    [0x380283f0, "34200c8ea1867984af13ae34776fea89", 0x5a], // key_380283F0
    [0x407810f0, "afadcaf1955991ec1b27d04e8af33de7", 0x6a], // key_407810F0
    [0xe92410f0, "36ef824e74fb175b141405f3b38a7618", 0x40], // drmkeys_6XX_1
    [0x692810f0, "21525d76f6810f152f4a408963a01055", 0x40], // drmkeys_6XX_2
    // pauth_98b83b5d_1
    [
      0x2fd313f0,
      "b024c81643e8f01c8c3067733e9635ef",
      0x47,
      5,
      "a91edd7b09bb22b59da33069136e0ed8",
    ],
    // pauth_f7aa47f6_1
    [
      0x2fd312f0,
      "c5fb6903207acfba2c90f8b84dd2f1de",
      0x47,
      5,
      "a91edd7b09bb22b59da33069136e0ed8",
    ],
    // pauth_f7aa47f6_2
    [
      0x2fd311f0,
      "3a6b489686a5c880696ce64bf6041744",
      0x47,
      5,
      "a91edd7b09bb22b59da33069136e0ed8",
    ],
    // key_89742B04
    [
      0x89742b04,
      "d7ebc9247e233d8946e72e47addb0d09",
      0x65,
      3,
      "ff5ef1e9b1c93ec5dbe06782953a8ea5",
    ],
  ]

  var g_kirk2Results = [
    // Killzone: Liberation 1.20 + Chapter 5 (UCES00279), KZL.PRX
    [
      "682f470be94ce5e9a439d76f3853cfde",
      "f6dc71f8191adbc4ff5cce3aae8a0411e34591da7fe32e75b86bdf875522f690" +
        "967bf4f68855e0f1b5d8dff09bb1bd6046a01f5364d97cf7567e238a8f8efdf6" +
        "1f28ddb939de58d7485564995ad2556c",
    ],
    // Killzone: Liberation 1.20 + Chapter 5 (UCUS98646), KZL.PRX
    [
      "0348c410cd298092e96db814e20e242f",
      "dee80d2209ef914557af9dc8b4f1c20c34141a5466a1b3f88ecfe91577423b38" +
        "67eaf8a75c0abf1dad0ded83ef8a0b54efb2a21e483d929d02ac013513b2b7b4" +
        "7250dc9222ca8010d6459b847db97b05",
    ],
  ]

  function FindKirk2Result(header) {
    var i
    for (i = 0; i < g_kirk2Results.length; i++) {
      if (kirk_equal(kirk_hex(g_kirk2Results[i][0]), 0, header, 0, 16)) {
        return kirk_hex(g_kirk2Results[i][1])
      }
    }
    return null
  }

  function GetTagInfo(tagFind) {
    var i
    for (i = 0; i < g_tagInfo.length; i++) {
      if (g_tagInfo[i][0] === tagFind) {
        return {
          key: kirk_hex(g_tagInfo[i][1]),
          code: g_tagInfo[i][2],
          scrambleKey: g_tagInfo[i][4],
        }
      }
    }
    return null
  }

  function GetTagInfo2(tagFind) {
    var i
    for (i = 0; i < g_tagInfo2.length; i++) {
      if (g_tagInfo2[i][0] === tagFind) {
        return {
          key: kirk_hex(g_tagInfo2[i][1]),
          code: g_tagInfo2[i][2],
          type: g_tagInfo2[i][3] || 0,
          seed: g_tagInfo2[i][4] ? kirk_hex(g_tagInfo2[i][4]) : null,
        }
      }
    }
    return null
  }

  function prx_getTag(inbuf) {
    return kirk_rd32(inbuf, 0xd0) >>> 0
  }

  function prx_anyNonZero(inbuf, start, end) {
    var i
    for (i = start; i < end; i++) {
      if (inbuf[i] !== 0) {
        return true
      }
    }
    return false
  }

  // buf[o..o + n) ^= the 16 bytes of key, repeated.
  function prx_xor16(buf, o, n, key) {
    var i
    for (i = 0; i < n; i++) {
      buf[o + i] ^= key[i & 15]
    }
  }

  function expandSeed(seed, key, bonusSeed) {
    var expandedSeed = new Uint8Array(0x90)
    var i
    for (i = 0; i < 0x90; i += 0x10) {
      expandedSeed.set(seed.subarray(0, 0x10), i)
      expandedSeed[i] = i / 0x10
    }
    kirk7(expandedSeed, expandedSeed, 0x90, key)
    if (bonusSeed) {
      prx_xor16(expandedSeed, 0, 0x90, bonusSeed)
    }
    return expandedSeed
  }

  // outbuf = decrypt(inbuf ^ xorbuf[x1...]) ^ xorbuf[x2...]
  function prx_decryptXored(outbuf, inbuf, xorbuf, size, x1, x2, key) {
    var i
    for (i = 0; i < size; i++) {
      outbuf[i] = inbuf[i] ^ xorbuf[x1 + i]
    }
    kirk7(outbuf, outbuf, size, key)
    for (i = 0; i < size; i++) {
      outbuf[i] ^= xorbuf[x2 + i]
    }
  }

  function decryptKirkHeader(outbuf, inbuf, xorbuf, key) {
    prx_decryptXored(outbuf, inbuf, xorbuf, 0x40, 0x10, 0x50, key)
  }

  function decryptKirkHeaderType0(outbuf, inbuf, xorbuf, key) {
    prx_decryptXored(outbuf, inbuf, xorbuf, 0x70, 0x14, 0x20, key)
  }

  // The header with its fields rearranged, 0x150 bytes. Types 0 and 1: tag 0,
  // sha1 4, unused 0x18, kirkBlock 0x40, prxHeader 0xD0.
  function PRXType0(prx) {
    var t = new Uint8Array(0x150)
    t.set(prx.subarray(0xd0, 0x110), 0)
    t.set(prx.subarray(0x110, 0x150), 0x40)
    t.set(prx.subarray(0x80, 0xd0), 0x80)
    t.set(prx.subarray(0, 0x80), 0xd0)
    return t
  }

  // Types 2, 3, 5, 6 and 9: tag 0, empty 4, ecdsaSignatureTail 0x3C (6 and 9),
  // id 0x5C, sha1 0x6C, kirkHeader 0x80, kirkMetadata 0xC0, prxHeader 0xD0.
  // The KIRK header is split between 0x80..0xB0 and 0xC0..0xD0.
  function PRXType2(prx) {
    var t = new Uint8Array(0x150)
    t.set(prx.subarray(0xd0, 0xd4), 0)
    t.set(prx.subarray(0x140, 0x150), 0x5c)
    t.set(prx.subarray(0x12c, 0x140), 0x6c)
    t.set(prx.subarray(0x80, 0xb0), 0x80)
    t.set(prx.subarray(0xc0, 0xd0), 0xb0)
    t.set(prx.subarray(0xb0, 0xc0), 0xc0)
    t.set(prx.subarray(0, 0x80), 0xd0)
    return t
  }

  function prx_checkSHA1(type, sha1At, first, second, third) {
    var ctx = new sha1_context()
    var hash = new Uint8Array(20)
    sha1_starts(ctx)
    sha1_update(ctx, first, first.length)
    sha1_update(ctx, second, second.length)
    sha1_update(ctx, third, third.length)
    sha1_finish(ctx, hash)
    return kirk_equal(hash, 0, type, sha1At, 20)
  }

  // KIRK command 1 takes the sizes from the header just decrypted. The SHA1
  // check does not bound them: a block cut short passes as well as a whole one.
  function KirkOutputFits(header, size) {
    return (
      KIRK_CMD1_HEADER_SIZE +
        (kirk_rd32(header, 0x74) >>> 0) +
        alignUp(kirk_rd32(header, 0x70) >>> 0, 16) <=
      size
    )
  }

  // The end that all the types share: header is outbuf from 0x40 on.
  function prx_runKirk1(kirk, header, outbuf, size) {
    if (!KirkOutputFits(header, size - 0x40)) {
      return -5
    }
    if (
      kirk_sceUtilsBufferCopyWithRange(
        kirk,
        outbuf,
        size,
        header,
        size - 0x40,
        KIRK_CMD_DECRYPT_PRIVATE
      ) !== 0
    ) {
      return -4
    }
    return 0
  }

  function prx_type0or1(kirk, inbuf, outbuf, size, isType1) {
    var decryptSize = kirk_rd32(inbuf, 0xb0)
    var pti = GetTagInfo(prx_getTag(inbuf))
    var xorbuf
    var type
    var header
    if (!pti) {
      return -1
    }
    // No need to expand the seed or to decrypt it: we have it done already...
    xorbuf = pti.key
    if (!isType1 && pti.scrambleKey) {
      // ...except for the keys we have in their raw form.
      kirk7(xorbuf, xorbuf, 0x90, pti.code)
    }
    type = PRXType0(inbuf)
    if (isType1) {
      kirk7(type.subarray(0x10), type.subarray(0x10), 0xa0, pti.code)
    }
    if (
      !prx_checkSHA1(
        type,
        4,
        xorbuf.subarray(0, 0x14),
        type.subarray(0x18, 0xd0),
        type.subarray(0xd0)
      )
    ) {
      return -3
    }
    header = outbuf.subarray(0x40)
    if (outbuf !== inbuf) {
      outbuf.set(inbuf.subarray(0, size))
    }
    header.set(type.subarray(0x40))
    decryptKirkHeaderType0(header, type.subarray(0x40), xorbuf, pti.code)
    return prx_runKirk1(kirk, header, outbuf, size) || decryptSize
  }

  function pspDecryptType0(kirk, inbuf, outbuf, size) {
    return prx_type0or1(kirk, inbuf, outbuf, size, false)
  }

  function pspDecryptType1(kirk, inbuf, outbuf, size) {
    return prx_type0or1(kirk, inbuf, outbuf, size, true)
  }

  // From the rearranged and decrypted header of types 2, 3, 5, 6 and 9 on.
  function prx_finish(kirk, inbuf, outbuf, size, type, xorbuf, code, ecdsa) {
    var decryptSize = kirk_rd32(inbuf, 0xb0)
    var first = new Uint8Array(0x14)
    var header
    first.set(type.subarray(0, 4))
    first.set(xorbuf.subarray(0, 0x10), 4)
    if (
      !prx_checkSHA1(
        type,
        0x6c,
        first,
        type.subarray(4, 0x6c),
        type.subarray(0x80)
      )
    ) {
      return -3
    }
    header = outbuf.subarray(0x40)
    if (outbuf !== inbuf) {
      outbuf.set(inbuf.subarray(0, size))
    }
    fillArray(header, 0, 0, KIRK_CMD1_HEADER_SIZE)
    if (ecdsa) {
      header.set(type.subarray(0x3c, 0x5c), 0x40)
    }
    header.set(type.subarray(0xc0, 0xd0), 0x70)
    header.set(type.subarray(0xd0), KIRK_CMD1_HEADER_SIZE)
    decryptKirkHeader(header, type.subarray(0x80), xorbuf, code)
    header[0x60] = 1
    header[0x64] = ecdsa ? 1 : 0
    return prx_runKirk1(kirk, header, outbuf, size) || decryptSize
  }

  function pspDecryptType2(kirk, inbuf, outbuf, size) {
    var pti = GetTagInfo2(prx_getTag(inbuf))
    var xorbuf
    var type
    if (!pti) {
      return -1
    }
    if (prx_anyNonZero(inbuf, 0xd4, 0xd4 + 0x58)) {
      return -2
    }
    xorbuf = expandSeed(pti.key, pti.code, null)
    type = PRXType2(inbuf)
    kirk7(type.subarray(0x5c), type.subarray(0x5c), 0x60, pti.code)
    return prx_finish(kirk, inbuf, outbuf, size, type, xorbuf, pti.code, false)
  }

  // PRXType5::decrypt. cmd3Header is for type 3, a game patch installed on a PSP:
  // the first step goes through KIRK command 3 there, keyed to the console, with
  // the header the install put at 0xEC. kirk2Result instead is what that step
  // gives (see g_kirk2Results).
  function prx_type5Decrypt(t, key, xor1, xor2, kirk, cmd3Header, kirk2Result) {
    var data = new Uint8Array(0x50)
    var block
    // First step is to decrypt kirk header + SHA1.
    data.set(t.subarray(0x80, 0xc0))
    data.set(t.subarray(0x6c, 0x7c), 0x40)
    if (xor1) {
      prx_xor16(data, 0, 0x50, xor1)
    }
    if (xor2) {
      prx_xor16(data, 0, 0x50, xor2)
    }
    if (kirk2Result) {
      data.set(kirk2Result)
    } else if (cmd3Header) {
      block = new Uint8Array(KIRK_CMD1_HEADER_SIZE + 0x50)
      block.set(cmd3Header.subarray(0, 0x40))
      block[0x60] = KIRK_MODE_CMD3
      block[0x70] = 0x50
      block.set(data, KIRK_CMD1_HEADER_SIZE)
      if (kirk_CMD3(kirk, data, block, block.length) !== KIRK_OPERATION_SUCCESS) {
        return false
      }
    } else {
      kirk7(data, data, 0x50, key)
    }
    t.set(data.subarray(0, 0x40), 0x80)
    t.set(data.subarray(0x40), 0x6c)
    // Second step is a XOR then decrypt id through to kirk header.
    if (xor1) {
      prx_xor16(t, 0x5c, 0x60, xor1)
    }
    kirk7(t.subarray(0x5c), t.subarray(0x5c), 0x60, key)
    return true
  }

  function pspDecryptType5(kirk, inbuf, outbuf, size, seed) {
    var pti = GetTagInfo2(prx_getTag(inbuf))
    var xorbuf
    var type
    if (!pti) {
      return -1
    }
    if (prx_anyNonZero(inbuf, 0xd5, 0xd4 + 0x58)) {
      return -2
    }
    xorbuf = expandSeed(pti.key, pti.code, seed)
    type = PRXType2(inbuf)
    // The XOR the decrypt_mode implies wins over the tag table's.
    prx_type5Decrypt(
      type,
      pti.code,
      inbuf[0x7c] === PRX_DECRYPT_MODE_SPRX ? xor_91E0A9AD : pti.seed,
      seed,
      null,
      null,
      null
    )
    return prx_finish(kirk, inbuf, outbuf, size, type, xorbuf, pti.code, false)
  }

  // Decrypt mode 18: a game patch installed through the DRM BB install utility.
  // Type 5 with the first step through KIRK command 3. The secure install ID the
  // game passes to sceKernelLoadModuleDNAS is the second XOR.
  function pspDecryptType3(kirk, inbuf, outbuf, size, secureId) {
    var pti = GetTagInfo2(prx_getTag(inbuf))
    var xorbuf
    var type
    var cmd3Header = inbuf.subarray(0xec)
    if (!pti || pti.type !== 3 || !secureId) {
      return -1
    }
    xorbuf = expandSeed(pti.key, pti.code, secureId)
    type = PRXType2(inbuf)
    if (
      !prx_type5Decrypt(
        type,
        pti.code,
        pti.seed,
        secureId,
        kirk,
        cmd3Header,
        FindKirk2Result(cmd3Header)
      )
    ) {
      return -6
    }
    return prx_finish(kirk, inbuf, outbuf, size, type, xorbuf, pti.code, false)
  }

  function pspDecryptType6(kirk, inbuf, outbuf, size) {
    var pti = GetTagInfo2(prx_getTag(inbuf))
    var xorbuf
    var type
    if (!pti) {
      return -1
    }
    if (prx_anyNonZero(inbuf, 0xd4, 0xd4 + 0x38)) {
      return -2
    }
    xorbuf = expandSeed(pti.key, pti.code, null)
    type = PRXType2(inbuf)
    type.set(inbuf.subarray(0x10c, 0x12c), 0x3c)
    kirk7(type.subarray(0x5c), type.subarray(0x5c), 0x60, pti.code)
    return prx_finish(kirk, inbuf, outbuf, size, type, xorbuf, pti.code, true)
  }

  // Used by sceResmgr for flash0:/vsh/etc/index_XXg.dat. Type 6 with an ECDSA
  // signature at 0x104..0x12C, which is left out of the hash.
  function pspDecryptType9(kirk, inbuf, outbuf, size) {
    var pti = GetTagInfo2(prx_getTag(inbuf))
    var xorbuf
    var type
    if (!pti) {
      return -1
    }
    if (prx_anyNonZero(inbuf, 0xd4, 0x104)) {
      return -2
    }
    xorbuf = expandSeed(pti.key, pti.code, null)
    type = PRXType2(inbuf)
    kirk7(type.subarray(0x5c), type.subarray(0x5c), 0x60, pti.code)
    return prx_finish(kirk, inbuf, outbuf, size, type, xorbuf, pti.code, false)
  }

  // Signcheck: when the firmware writes a module to flash0 it re-encrypts the key
  // data at 0x80..0x150 with KIRK command 5, whose key is of that console.
  var g_signcheckKeys0 = kirk_hex("71f6a8311ee0ff1e50ba6cd2982dd62d")
  var g_signcheckKeys1 = kirk_hex("aa854db0ffca47eb387fd7e43d62b010")

  // Reverses the signcheck on a 0x150-byte ~PSP header in place.
  function UnsignCheckHeader(kirk, header) {
    var enc = new Uint8Array(KIRK_AES128CBC_HEADER_SIZE + 0xd0)
    enc[0] = KIRK_MODE_DECRYPT_CBC
    enc[0xd] = 1 // keyseed 0x100
    enc[0x10] = 0xd0
    enc.set(header.subarray(0x80, 0x150), KIRK_AES128CBC_HEADER_SIZE)
    prx_xor16(
      enc.subarray(KIRK_AES128CBC_HEADER_SIZE),
      0,
      0xd0,
      g_signcheckKeys1
    )
    // Command 8 writes its output from the start of the buffer.
    if (kirk_CMD8(kirk, enc, enc) !== 0) {
      return false
    }
    prx_xor16(enc, 0, 0xd0, g_signcheckKeys0)
    header.set(enc.subarray(0x40, 0xd0), 0x80)
    header.set(enc.subarray(0, 0x40), 0x110)
    return true
  }

  // Whether a header that failed to decrypt is likely to be a signchecked one.
  function pspLooksSignChecked(header) {
    var tag = prx_getTag(header)
    if (GetTagInfo(tag) || GetTagInfo2(tag)) {
      return false
    }
    return prx_anyNonZero(header, 0xd4, 0x104)
  }

  function pspDecryptPRXUnsigned(kirk, inbuf, outbuf, size, seed) {
    // Type 3 tags are only ever type 3.
    var pti = GetTagInfo2(prx_getTag(inbuf))
    var res
    if (pti && pti.type === 3) {
      return pspDecryptType3(kirk, inbuf, outbuf, size, seed)
    }
    // Since we don't know the type we attempt a decrypt using all.
    res = pspDecryptType0(kirk, inbuf, outbuf, size)
    if (res < 0) {
      res = pspDecryptType1(kirk, inbuf, outbuf, size)
    }
    if (res < 0) {
      res = pspDecryptType2(kirk, inbuf, outbuf, size)
    }
    if (res < 0) {
      res = pspDecryptType5(kirk, inbuf, outbuf, size, seed)
    }
    if (res < 0) {
      res = pspDecryptType6(kirk, inbuf, outbuf, size)
    }
    // Last, because its header check is a subset of type 6's.
    if (res < 0) {
      res = pspDecryptType9(kirk, inbuf, outbuf, size)
    }
    return res
  }

  function pspDecryptPRXAnyType(inbuf, outbuf, size, seed, fuseId) {
    var kirk = new KirkState()
    var header
    var plain
    var res
    var unsignedRes
    if (size < PSP_HEADER_SIZE) {
      ERROR_LOG(
        "Loader",
        "PRX too small to decrypt: %d bytes, need at least %d",
        size,
        PSP_HEADER_SIZE
      )
      return -1
    }
    if (fuseId) {
      kirk_init2(kirk, "PrxDecrypter", 12, fuseId[0], fuseId[1])
    } else {
      kirk_init(kirk)
    }
    // Keep the header: some callers decrypt in place, and a type that gets far
    // enough writes a KIRK header over it before failing.
    header = new Uint8Array(inbuf.subarray(0, PSP_HEADER_SIZE))
    res = pspDecryptPRXUnsigned(kirk, inbuf, outbuf, size, seed)
    if (res >= 0 || !fuseId || !pspLooksSignChecked(header)) {
      return res
    }
    // Flashed on a real PSP: undo the signcheck with its Fuse ID and try again.
    plain = new Uint8Array(inbuf.subarray(0, size))
    plain.set(header)
    if (!UnsignCheckHeader(kirk, plain)) {
      return res
    }
    unsignedRes = pspDecryptPRXUnsigned(kirk, plain, outbuf, size, seed)
    return unsignedRes >= 0 ? unsignedRes : res
  }

  // JS: two ways to call it.
  //
  // pspDecryptPRX(inbuf, outbuf, size, seed, fuseId), as the C++: size bytes that
  // start at the ~PSP header go to outbuf (it may be inbuf). Returns the size of
  // the result, still compressed if it was, or an error below 0. seed (16 bytes)
  // and fuseId ([word 0xBC100090, word 0xBC100094]) may be left out.
  //
  // pspDecryptPRX(input), with nothing else (or outbuf null, for the seed): the
  // part of __KernelLoadELFFromPtr that turns a file into an ELF. Returns a new
  // Uint8Array, or null. A file that is an ELF already is returned as it is.
  function pspDecryptPRX(inbuf, outbuf, size, seed, fuseId) {
    var res
    if (!outbuf) {
      return prx_loadELF(inbuf, seed || null, fuseId || null)
    }
    res = pspDecryptPRXAnyType(inbuf, outbuf, size, seed || null, fuseId || null)
    if (res > size) {
      ERROR_LOG(
        "Loader",
        "PRX claims a decrypted size of %d, larger than its %d bytes",
        res,
        size
      )
      return -1
    }
    return res
  }

  function prx_loadELF(ptr, seed, fuseId) {
    var elfSize = ptr.length
    var headerSize
    var isCompressed
    var psp_size
    var elf_size
    var maxElfSize
    var decryptedSize
    var data
    var out
    var magic
    if (kirk_rd32(ptr, 0) === SCE_MAGIC) {
      headerSize = kirk_rd32(ptr, 4) >>> 0
      if (headerSize < elfSize && elfSize - headerSize >= 4) {
        ptr = ptr.subarray(headerSize)
        elfSize -= headerSize
      }
    }
    if (kirk_rd32(ptr, 0) !== PSP_MAGIC) {
      return kirk_rd32(ptr, 0) === ELF_MAGIC ? ptr : null
    }
    if (elfSize <= PSP_HEADER_SIZE) {
      return null
    }
    isCompressed = (ptr[6] & 1) !== 0
    elf_size = kirk_rd32(ptr, 0x28) >>> 0
    psp_size = kirk_rd32(ptr, 0x2c) >>> 0
    maxElfSize = Math.max(elf_size, psp_size)
    if (psp_size > elfSize || maxElfSize > 64 * 1024 * 1024) {
      ERROR_LOG("sceModule", "ELF/PRX truncated: %d > %d", psp_size, elfSize)
      return null
    }
    data = new Uint8Array(maxElfSize)
    decryptedSize = pspDecryptPRX(ptr, data, psp_size, seed, fuseId)
    // It may simply not be encrypted: then the ELF, or its gzip, starts right
    // after the header.
    if (
      decryptedSize <= 0 &&
      psp_size >= PSP_HEADER_SIZE + 4 &&
      (kirk_rd32(ptr, PSP_HEADER_SIZE) === ELF_MAGIC ||
        (isCompressed && ptr[0x150] === 0x1f && ptr[0x151] === 0x8b))
    ) {
      isCompressed = kirk_rd32(ptr, PSP_HEADER_SIZE) !== ELF_MAGIC
      decryptedSize = psp_size - PSP_HEADER_SIZE
      data.set(ptr.subarray(PSP_HEADER_SIZE, psp_size))
    }
    if (decryptedSize < 0 || decryptedSize > 24 * 1024 * 1024) {
      ERROR_LOG(
        "sceModule",
        pspLooksSignChecked(ptr)
          ? "PRX is signchecked to the PSP it was flashed on"
          : "ELF/PRX corrupt, unreasonable decrypted size: %d",
        decryptedSize
      )
      return null
    }
    data = data.subarray(0, decryptedSize)
    if (!isCompressed && decryptedSize >= elf_size) {
      return data
    }
    // Zeros after the data, up to the size the header gives.
    out = new Uint8Array(maxElfSize)
    if (!isCompressed) {
      out.set(data)
      return out.subarray(0, elf_size)
    }
    // Which compression it is, is decided by the magic of the data.
    magic = IsKL4EMagic(data)
    decryptedSize = magic
      ? DecompressKL4E(out, data)
      : inflate(16 + MAX_WBITS, data, 0, data.length, out, 0, maxElfSize)
    if (decryptedSize < 0) {
      ERROR_LOG("sceModule", "Module %s decompression failed", magic ? "KL4E" : "gzip")
      return null
    }
    return out.subarray(0, Math.max(decryptedSize, elf_size))
  }
