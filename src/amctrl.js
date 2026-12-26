  // ext/libkirk/amctrl.c (written by tpu), Core/HLE/sceAmctrl.cpp,
  // Core/HLE/sceChnnlsv.cpp, Core/HLE/sceMd5.cpp, Core/HLE/sceSha256.cpp,
  // Core/HLE/sceAdler.cpp, Core/HLE/sceMt19937.cpp, Core/HLE/sceSfmt19937.cpp
  // (with ext/sfmt19937/SFMT.c, BSD license), Core/HLE/sceDeflt.cpp,
  // Common/Crypto/md5.cpp and Common/Crypto/sha256.cpp: the encrypted files and
  // saves of the PSP, and its hash and random number modules.
  //
  // Buffers and keys are Uint8Array, as in kirk.js. The contexts (MAC_KEY...) are
  // objects; the system functions, whose contexts are in the memory of the PSP,
  // read them from there and write them back.

  // ---- amctrl.c ----

  var amctrl_loc_1CD4 = kirk_hex("e350ed1d910a1fd029bb1c3ef34077fb")
  var amctrl_loc_1CE4 = kirk_hex("135fa47cab395ba476b8cca98f3a0445")
  var amctrl_loc_1CF4 = kirk_hex("678d7fa32a9ca0d1508ad8385e4b017e")
  // The keys of the AES of sceNpDrmGetFixedKey.
  var amctrl_key_357C = kirk_hex(
    "073d9e9da8fd3b2f6318932ef857a6643749b701cae2e0c5442e06b61eff84f2" +
      "9d31b85ac8fa1680736018821877919d"
  )
  var amctrl_key_363C = kirk_hex("3820d01107a3ff3e0a4c20853910b554")
  var dnas_key1A90 = kirk_hex("ede25d2dbbf812e53c5c5932fae3e243")
  var dnas_key1AA0 = kirk_hex("2774fbeba4a001d702569e338c195783")

  function MAC_KEY() {
    this.type = 0
    this.key = new Uint8Array(16)
    this.pad = new Uint8Array(16)
    this.pad_size = 0
  }

  function CIPHER_KEY() {
    this.type = 0
    this.seed = 0
    this.key = new Uint8Array(16)
  }

  function PGD_DESC() {
    this.vkey = new Uint8Array(16) // key to decrypt PGD header
    this.dkey = new Uint8Array(16) // key to decrypt PGD data
    this.open_flag = 0
    this.key_index = 0
    this.drm_type = 0
    this.mac_type = 0
    this.cipher_type = 0
    this.data_size = 0
    this.align_size = 0
    this.block_size = 0
    this.block_nr = 0
    this.data_offset = 0
    this.table_offset = 0
    this.block_buf = null
    this.current_block = -1
    this.file_offset = 0
  }

  // block_size comes from the file. Reads mask with block_size - 1, so it must be
  // a power of two.
  function pgd_valid_block_size(block_size) {
    return (
      block_size >= 16 &&
      block_size <= 0x100000 &&
      (block_size & (block_size - 1)) === 0
    )
  }

  // a[ao...] ^= b, n bytes.
  function amctrl_xor(a, ao, b, n) {
    var i
    for (i = 0; i < n; i++) {
      a[ao + i] ^= b[i]
    }
  }

  // Runs a KIRK cipher command in place: the 0x14 bytes of its header, then size
  // bytes of data. Encryption leaves its result at 0x14, decryption at 0.
  function amctrl_kirk(kirk, buf, size, mode, keyseed, cmd) {
    kirk_wr32(buf, 0, mode)
    kirk_wr32(buf, 4, 0)
    kirk_wr32(buf, 8, 0)
    kirk_wr32(buf, 0xc, keyseed)
    kirk_wr32(buf, 0x10, size)
    return kirk_sceUtilsBufferCopyWithRange(
      kirk,
      buf,
      size + 0x14,
      buf,
      size,
      cmd
    )
  }

  function do_kirk4(kirk, buf, size, type) {
    return amctrl_kirk(kirk, buf, size, 4, type, 4) ? 0x80510311 | 0 : 0
  }

  function do_kirk7(kirk, buf, size, type) {
    return amctrl_kirk(kirk, buf, size, 5, type, 7) ? 0x80510311 | 0 : 0
  }

  function kirk5(kirk, buf, size) {
    return amctrl_kirk(kirk, buf, size, 4, 0x100, 5) ? 0x80510312 | 0 : 0
  }

  function kirk8(kirk, buf, size) {
    return amctrl_kirk(kirk, buf, size, 5, 0x100, 8) ? 0x80510312 | 0 : 0
  }

  function kirk14(kirk, buf) {
    return kirk_CMD14(kirk, buf, 0x14) ? 0x80510315 | 0 : 0
  }

  // Called by sceDrmBBMacUpdate: encrypts, and the last block is the next key.
  function sub_158(kirk, buf, size, key, key_type) {
    var retv
    amctrl_xor(buf, 0x14, key, 16)
    retv = do_kirk4(kirk, buf, size, key_type)
    if (retv) {
      return retv
    }
    key.set(buf.subarray(size + 4, size + 20))
    return 0
  }

  // type: 2: use fuse id, 3: use fixed id
  function sceDrmBBMacInit(mkey, type) {
    mkey.type = type
    mkey.pad_size = 0
    fillArray(mkey.key, 0)
    fillArray(mkey.pad, 0)
    return 0
  }

  function sceDrmBBMacUpdate(kirk, mkey, buf, size) {
    var kbuf = kirk.kirk_buf
    var pos = 0
    var retv
    var ksize
    var p
    var type
    if (mkey.pad_size < 0 || mkey.pad_size > 16) {
      return 0x80510302 | 0
    }
    if (mkey.pad_size + size <= 16) {
      mkey.pad.set(buf.subarray(0, size), mkey.pad_size)
      mkey.pad_size += size
      return 0
    }
    // Copy pad data first.
    p = mkey.pad_size
    kbuf.set(mkey.pad.subarray(0, p), 0x14)
    mkey.pad_size = (p + size) & 0x0f
    if (mkey.pad_size === 0) {
      mkey.pad_size = 16
    }
    size -= mkey.pad_size
    // Save last data to pad buf.
    mkey.pad.set(buf.subarray(size, size + mkey.pad_size))
    type = mkey.type === 2 ? 0x3a : 0x38
    while (size) {
      ksize = Math.min(size + p, 0x800)
      kbuf.set(buf.subarray(pos, pos + ksize - p), 0x14 + p)
      retv = sub_158(kirk, kbuf, ksize, mkey.key, type)
      if (retv) {
        return retv
      }
      size -= ksize - p
      pos += ksize - p
      p = 0
    }
    return 0
  }

  // buf gets the 16 bytes of the MAC. vkey may be null.
  function sceDrmBBMacFinal(kirk, mkey, buf, vkey) {
    var code = mkey.type === 2 ? 0x3a : 0x38
    var kirkBuf = kirk.kirk_buf
    var kbuf = kirkBuf.subarray(0x14, 0x24)
    var tmp = new Uint8Array(16)
    var tmp1 = new Uint8Array(16)
    var retv
    var i
    if (mkey.pad_size < 0 || mkey.pad_size > 16) {
      return 0x80510302 | 0
    }
    fillArray(kbuf, 0)
    retv = do_kirk4(kirk, kirkBuf, 16, code)
    if (retv) {
      return retv
    }
    aes_subkey(kbuf, tmp)
    // Padding of the remaining data.
    if (mkey.pad_size < 16) {
      aes_subkey(tmp, tmp1)
      tmp.set(tmp1)
      mkey.pad[mkey.pad_size] = 0x80
      for (i = mkey.pad_size + 1; i < 16; i++) {
        mkey.pad[i] = 0
      }
    }
    amctrl_xor(mkey.pad, 0, tmp, 16)
    kbuf.set(mkey.pad)
    tmp1.set(mkey.key)
    retv = sub_158(kirk, kirkBuf, 0x10, tmp1, code)
    if (retv) {
      return retv
    }
    amctrl_xor(tmp1, 0, amctrl_loc_1CD4, 16)

    if (mkey.type === 2) {
      kbuf.set(tmp1)
      retv =
        kirk5(kirk, kirkBuf, 0x10) || do_kirk4(kirk, kirkBuf, 0x10, code)
      if (retv) {
        return retv
      }
      tmp1.set(kbuf)
    }
    if (vkey) {
      amctrl_xor(tmp1, 0, vkey, 16)
      kbuf.set(tmp1)
      retv = do_kirk4(kirk, kirkBuf, 0x10, code)
      if (retv) {
        return retv
      }
      tmp1.set(kbuf)
    }
    buf.set(tmp1)
    fillArray(mkey.key, 0)
    fillArray(mkey.pad, 0)
    mkey.pad_size = 0
    mkey.type = 0
    return 0
  }

  // The MAC in bbmac, decrypted, to the start of kirk_buf.
  function amctrl_openMac(kirk, type, bbmac) {
    if (type === 3) {
      kirk.kirk_buf.set(bbmac.subarray(0, 16), 0x14)
      do_kirk7(kirk, kirk.kirk_buf, 0x10, 0x63)
    } else {
      kirk.kirk_buf.set(bbmac.subarray(0, 16))
    }
  }

  // Compares with the MAC in out: 0x80510300 when they differ.
  function sceDrmBBMacFinal2(kirk, mkey, out, vkey) {
    var tmp = new Uint8Array(16)
    var type = mkey.type
    var retv = sceDrmBBMacFinal(kirk, mkey, tmp, vkey)
    if (retv) {
      return retv
    }
    amctrl_openMac(kirk, type, out)
    return kirk_equal(kirk.kirk_buf, 0, tmp, 0, 16) ? 0 : 0x80510300 | 0
  }

  // Get key from bbmac.
  function bbmac_getkey(kirk, mkey, bbmac, vkey) {
    var tmp = new Uint8Array(16)
    var type = mkey.type
    var retv = sceDrmBBMacFinal(kirk, mkey, tmp, null)
    var i
    if (retv) {
      return retv
    }
    amctrl_openMac(kirk, type, bbmac)
    kirk.kirk_buf.set(kirk.kirk_buf.subarray(0, 16), 0x14)
    do_kirk7(kirk, kirk.kirk_buf, 0x10, type === 2 ? 0x3a : 0x38)
    for (i = 0; i < 16; i++) {
      vkey[i] = tmp[i] ^ kirk.kirk_buf[i]
    }
    return 0
  }

  function sub_1F8(kirk, buf, size, key, key_type) {
    var tmp = new Uint8Array(buf.subarray(size + 4, size + 20))
    var retv = do_kirk7(kirk, buf, size, key_type)
    if (retv) {
      return retv
    }
    amctrl_xor(buf, 0, key, 16)
    key.set(tmp)
    return 0
  }

  function sub_428(kirk, kbuf, dbuf, size, ckey) {
    var tmp1 = new Uint8Array(16)
    var tmp2
    var retv
    var i
    kbuf.set(ckey.key, 0x14)
    amctrl_xor(kbuf, 0x14, amctrl_loc_1CF4, 16)
    if (ckey.type === 2) {
      retv = kirk8(kirk, kbuf, 16)
    } else {
      retv = do_kirk7(kirk, kbuf, 16, 0x39)
    }
    if (retv) {
      return retv
    }
    amctrl_xor(kbuf, 0, amctrl_loc_1CE4, 16)
    tmp2 = new Uint8Array(kbuf.subarray(0, 16))
    if (ckey.seed !== 1) {
      tmp1.set(tmp2)
      kirk_wr32(tmp1, 0xc, ckey.seed - 1)
    }
    for (i = 0; i < size; i += 16) {
      kbuf.set(tmp2, 0x14 + i)
      kirk_wr32(kbuf, 0x14 + i + 12, ckey.seed)
      ckey.seed = (ckey.seed + 1) >>> 0
    }
    retv = sub_1F8(kirk, kbuf, size, tmp1, 0x63)
    if (retv) {
      return retv
    }
    amctrl_xor(dbuf, 0, kbuf, size)
    return 0
  }

  // type: 1 use fixed key, 2 use fuse id. mode: 1 to encrypt (header_key gets
  // the key), 2 to decrypt. version_key may be null.
  function sceDrmBBCipherInit(
    kirk,
    ckey,
    type,
    mode,
    header_key,
    version_key,
    seed
  ) {
    var buf = kirk.kirk_buf
    var retv
    ckey.type = type
    if (mode === 2) {
      ckey.seed = (seed + 1) >>> 0
      ckey.key.set(header_key.subarray(0, 16))
      if (version_key) {
        amctrl_xor(ckey.key, 0, version_key, 16)
      }
    } else if (mode === 1) {
      ckey.seed = 1
      retv = kirk14(kirk, buf)
      if (retv) {
        return retv
      }
      buf.set(buf.subarray(0, 16), 0x14)
      kirk_wr32(buf, 0x14 + 0xc, 0)
      amctrl_xor(buf, 0x14, amctrl_loc_1CE4, 16)
      if (type === 2) {
        retv = kirk5(kirk, buf, 0x10)
      } else {
        retv = do_kirk4(kirk, buf, 0x10, 0x39)
      }
      amctrl_xor(buf, 0x14, amctrl_loc_1CF4, 16)
      if (retv) {
        return retv
      }
      ckey.key.set(buf.subarray(0x14, 0x24))
      header_key.set(ckey.key)
      if (version_key) {
        amctrl_xor(ckey.key, 0, version_key, 16)
      }
    }
    return 0
  }

  // Encrypts or decrypts data in place.
  function sceDrmBBCipherUpdate(kirk, ckey, data, size) {
    var p = 0
    var retv
    var dsize
    while (size > 0) {
      dsize = size >= 0x800 ? 0x800 : size
      retv = sub_428(kirk, kirk.kirk_buf, data.subarray(p), dsize, ckey)
      if (retv) {
        return retv
      }
      size -= dsize
      p += dsize
    }
    return 0
  }

  function sceDrmBBCipherFinal(ckey) {
    fillArray(ckey.key, 0)
    ckey.type = 0
    ckey.seed = 0
    return 0
  }

  // npstr is a string, or the bytes of one. key gets 16 bytes.
  function sceNpDrmGetFixedKey(kirk, key, npstr, type) {
    var akey = new AES_ctx()
    var mkey = new MAC_KEY()
    var strbuf = new Uint8Array(0x30)
    var bytes = typeof npstr === "string" ? utf8Encode(npstr) : npstr
    var i
    var retv
    if ((type & 0x01000000) === 0) {
      return 0x80550901 | 0
    }
    type &= 0xff
    for (i = 0; i < 0x30 && i < bytes.length && bytes[i]; i++) {
      strbuf[i] = bytes[i]
    }
    sceDrmBBMacInit(mkey, 1)
    retv = sceDrmBBMacUpdate(kirk, mkey, strbuf, 0x30)
    if (retv) {
      return retv
    }
    retv = sceDrmBBMacFinal(kirk, mkey, key, amctrl_key_363C)
    if (retv) {
      return 0x80550902 | 0
    }
    if (type === 0) {
      return 0
    }
    if (type > 3) {
      return 0x80550901 | 0
    }
    AES_set_key(akey, amctrl_key_357C.subarray((type - 1) * 16))
    AES_encrypt(akey, key, key)
    return 0
  }

  // pgd_buf is the first 0x90 bytes of the file (it is decrypted in place).
  // pgd_vkey, the key of the game, may be null: then it comes from the file.
  // Returns null when it does not open.
  function pgd_open(kirk, pgd_buf, pgd_flag, pgd_vkey) {
    var pgd = new PGD_DESC()
    var mkey = new MAC_KEY()
    var ckey = new CIPHER_KEY()
    var fkey = null
    pgd.key_index = kirk_rd32(pgd_buf, 4) >>> 0
    pgd.drm_type = kirk_rd32(pgd_buf, 8) >>> 0
    if (pgd.drm_type === 1) {
      pgd.mac_type = 1
      pgd_flag |= 4
      if (pgd.key_index > 1) {
        pgd.mac_type = 3
        pgd_flag |= 8
      }
      pgd.cipher_type = 1
    } else {
      pgd.mac_type = 2
      pgd.cipher_type = 2
    }
    pgd.open_flag = pgd_flag

    // Select fixed key.
    if (pgd_flag & 2) {
      fkey = dnas_key1A90
    }
    if (pgd_flag & 1) {
      fkey = dnas_key1AA0
    }
    if (!fkey) {
      return null
    }

    // MAC_0x80 check
    sceDrmBBMacInit(mkey, pgd.mac_type)
    sceDrmBBMacUpdate(kirk, mkey, pgd_buf, 0x80)
    if (sceDrmBBMacFinal2(kirk, mkey, pgd_buf.subarray(0x80), fkey)) {
      return null
    }

    // MAC_0x70
    sceDrmBBMacInit(mkey, pgd.mac_type)
    sceDrmBBMacUpdate(kirk, mkey, pgd_buf, 0x70)
    if (pgd_vkey) {
      if (sceDrmBBMacFinal2(kirk, mkey, pgd_buf.subarray(0x70), pgd_vkey)) {
        return null
      }
      pgd.vkey.set(pgd_vkey.subarray(0, 16))
    } else {
      bbmac_getkey(kirk, mkey, pgd_buf.subarray(0x70), pgd.vkey)
    }

    // Decrypt PGD_DESC.
    sceDrmBBCipherInit(
      kirk,
      ckey,
      pgd.cipher_type,
      2,
      pgd_buf.subarray(0x10),
      pgd.vkey,
      0
    )
    sceDrmBBCipherUpdate(kirk, ckey, pgd_buf.subarray(0x30), 0x30)
    sceDrmBBCipherFinal(ckey)

    pgd.data_size = kirk_rd32(pgd_buf, 0x44) >>> 0
    pgd.block_size = kirk_rd32(pgd_buf, 0x48) >>> 0
    pgd.data_offset = kirk_rd32(pgd_buf, 0x4c) >>> 0
    pgd.dkey.set(pgd_buf.subarray(0x30, 0x40))
    if (!pgd_valid_block_size(pgd.block_size)) {
      return null
    }
    pgd.align_size = ((pgd.data_size + 15) & ~15) >>> 0
    pgd.table_offset = pgd.data_offset + pgd.align_size
    pgd.block_nr = Math.ceil(pgd.align_size / pgd.block_size)
    pgd.block_buf = new Uint8Array(pgd.block_size * 2)
    return pgd
  }

  // Decrypts block_buf, which holds that block of the file.
  function pgd_decrypt_block(kirk, pgd, block) {
    var ckey = new CIPHER_KEY()
    var block_offset = block * pgd.block_size
    sceDrmBBCipherInit(
      kirk,
      ckey,
      pgd.cipher_type,
      2,
      pgd.dkey,
      pgd.vkey,
      block_offset >>> 4
    )
    sceDrmBBCipherUpdate(kirk, ckey, pgd.block_buf, pgd.block_size)
    sceDrmBBCipherFinal(ckey)
    return pgd.block_size
  }

  function pgd_close(pgd) {
    if (pgd) {
      pgd.block_buf = null
    }
    return 0
  }

  // PrxDecrypter.cpp. A module installed by the DRM BB install utility
  // (sceKernelLoadModuleDNAS) is a PGD around a type 3 PRX. Returns what is in
  // the PGD, or null if it does not open with these.
  function pspUnwrapDNASPGD(data, secureId, fuseId) {
    var kirk = new KirkState()
    var pgd = null
    var blocksSize
    var plain
    var block
    var flag
    var o
    if (data.length < 0x90 || kirk_rd32(data, 0) !== 0x44475000) {
      return null
    }
    if (fuseId) {
      kirk_init2(kirk, "PrxDecrypter", 12, fuseId[0], fuseId[1])
    } else {
      kirk_init(kirk)
    }
    // The PGD of an installed patch uses the flag 1 fixed key; 2 is a fallback.
    for (flag = 1; flag <= 2 && !pgd; flag++) {
      pgd = pgd_open(
        kirk,
        new Uint8Array(data.subarray(0, 0x90)),
        flag,
        secureId
      )
    }
    if (!pgd) {
      return null
    }
    blocksSize = pgd.block_nr * pgd.block_size
    if (
      pgd.data_offset + blocksSize > data.length ||
      pgd.data_size > blocksSize
    ) {
      return null
    }
    plain = new Uint8Array(blocksSize)
    for (block = 0; block < pgd.block_nr; block++) {
      o = pgd.data_offset + block * pgd.block_size
      pgd.block_buf.set(data.subarray(o, o + pgd.block_size))
      pgd_decrypt_block(kirk, pgd, block)
      plain.set(
        pgd.block_buf.subarray(0, pgd.block_size),
        block * pgd.block_size
      )
    }
    return plain.subarray(0, pgd.data_size)
  }

  // ---- sceAmctrl.cpp ----
  //
  // MAC_KEY in memory: type 0, key 4, pad 0x14, pad_size 0x24; 0x28 bytes.
  // CIPHER_KEY: type 0, seed 4, key 8; 0x18 bytes.

  function amctrl_readMacKey(addr) {
    var mkey
    if (!Memory_IsValidRange(addr, 0x28)) {
      return null
    }
    mkey = new MAC_KEY()
    mkey.type = Memory_Read_U32(addr)
    mkey.key.set(Memory_GetBytes(addr + 4, 16))
    mkey.pad.set(Memory_GetBytes(addr + 0x14, 16))
    mkey.pad_size = Memory_Read_U32(addr + 0x24)
    return mkey
  }

  function amctrl_writeMacKey(addr, mkey) {
    Memory_Write_U32(mkey.type, addr)
    Memory_MemcpyFrom(addr + 4, mkey.key)
    Memory_MemcpyFrom(addr + 0x14, mkey.pad)
    Memory_Write_U32(mkey.pad_size, addr + 0x24)
  }

  function amctrl_readCipherKey(addr) {
    var ckey
    if (!Memory_IsValidRange(addr, 0x18)) {
      return null
    }
    ckey = new CIPHER_KEY()
    ckey.type = Memory_Read_U32(addr)
    ckey.seed = Memory_Read_U32(addr + 4) >>> 0
    ckey.key.set(Memory_GetBytes(addr + 8, 16))
    return ckey
  }

  function amctrl_writeCipherKey(addr, ckey) {
    Memory_Write_U32(ckey.type, addr)
    Memory_Write_U32(ckey.seed, addr + 4)
    Memory_MemcpyFrom(addr + 8, ckey.key)
  }

  // A 16-byte key argument, which may be absent.
  function amctrl_key16(addr) {
    return Memory_IsValidRange(addr, 16) ? Memory_GetBytes(addr, 16) : null
  }

  function amctrl_badArguments(name) {
    ERROR_LOG("sceKernel", "%s: bad arguments", name)
    return -1
  }

  function Hle_sceDrmBBMacInit(mkeyAddr, type) {
    var mkey = amctrl_readMacKey(mkeyAddr)
    if (!mkey) {
      return amctrl_badArguments("sceDrmBBMacInit")
    }
    sceDrmBBMacInit(mkey, type)
    amctrl_writeMacKey(mkeyAddr, mkey)
    return 0
  }

  function Hle_sceDrmBBMacUpdate(mkeyAddr, buf, size) {
    var mkey = amctrl_readMacKey(mkeyAddr)
    var result
    if (!mkey || size < 0 || !Memory_IsValidRange(buf, size)) {
      return amctrl_badArguments("sceDrmBBMacUpdate")
    }
    result = sceDrmBBMacUpdate(g_kirk, mkey, Memory_GetBytes(buf, size), size)
    amctrl_writeMacKey(mkeyAddr, mkey)
    return result
  }

  function Hle_sceDrmBBMacFinal(mkeyAddr, out, vkey) {
    var mkey = amctrl_readMacKey(mkeyAddr)
    var result
    if (!mkey || !amctrl_key16(out)) {
      return amctrl_badArguments("sceDrmBBMacFinal")
    }
    result = sceDrmBBMacFinal(g_kirk, mkey, amctrl_key16(out), amctrl_key16(vkey))
    amctrl_writeMacKey(mkeyAddr, mkey)
    return result
  }

  function Hle_sceDrmBBMacFinal2(mkeyAddr, mac, vkey) {
    var mkey = amctrl_readMacKey(mkeyAddr)
    var result
    if (!mkey || !amctrl_key16(mac)) {
      return amctrl_badArguments("sceDrmBBMacFinal2")
    }
    result = sceDrmBBMacFinal2(
      g_kirk,
      mkey,
      amctrl_key16(mac),
      amctrl_key16(vkey)
    )
    amctrl_writeMacKey(mkeyAddr, mkey)
    return result
  }

  function Hle_sceDrmBBCipherInit(
    ckeyAddr,
    type,
    mode,
    headerKey,
    versionKey,
    seed
  ) {
    var ckey = amctrl_readCipherKey(ckeyAddr)
    var result
    if (!ckey || !amctrl_key16(headerKey)) {
      return amctrl_badArguments("sceDrmBBCipherInit")
    }
    result = sceDrmBBCipherInit(
      g_kirk,
      ckey,
      type,
      mode,
      amctrl_key16(headerKey),
      amctrl_key16(versionKey),
      seed
    )
    amctrl_writeCipherKey(ckeyAddr, ckey)
    return result
  }

  function Hle_sceDrmBBCipherUpdate(ckeyAddr, data, size) {
    var ckey = amctrl_readCipherKey(ckeyAddr)
    var result
    if (!ckey || size < 0 || !Memory_IsValidRange(data, size)) {
      return amctrl_badArguments("sceDrmBBCipherUpdate")
    }
    result = sceDrmBBCipherUpdate(
      g_kirk,
      ckey,
      Memory_GetBytes(data, size),
      size
    )
    amctrl_writeCipherKey(ckeyAddr, ckey)
    return result
  }

  function Hle_sceDrmBBCipherFinal(ckeyAddr) {
    var ckey = amctrl_readCipherKey(ckeyAddr)
    if (!ckey) {
      return amctrl_badArguments("sceDrmBBCipherFinal")
    }
    sceDrmBBCipherFinal(ckey)
    amctrl_writeCipherKey(ckeyAddr, ckey)
    return 0
  }

  // 6.60 NIDs.
  function Register_sceAmctrl_driver() {
    var K = HLE_KERNEL_SYSCALL
    RegisterHLEModule("sceAmctrl_driver", [
      [0x525b8218, Hle_sceDrmBBMacInit, "sceDrmBBMacInit", "i", "xi", K],
      [0x58163fbe, Hle_sceDrmBBMacUpdate, "sceDrmBBMacUpdate", "i", "xxi", K],
      [0xef95a213, Hle_sceDrmBBMacFinal, "sceDrmBBMacFinal", "i", "xxx", K],
      [0xf5186d8e, Hle_sceDrmBBMacFinal2, "sceDrmBBMacFinal2", "i", "xxx", K],
      [0x1ccb66d2, Hle_sceDrmBBCipherInit, "sceDrmBBCipherInit", "i", "xiixxx", K],
      [0x0785c974, Hle_sceDrmBBCipherUpdate, "sceDrmBBCipherUpdate", "i", "xxi", K],
      [0x9951c50f, Hle_sceDrmBBCipherFinal, "sceDrmBBCipherFinal", "i", "x", K],
    ])
  }

  // ---- sceChnnlsv.cpp ----

  var g_kirk = new KirkState()

  function __ChnnlsvKirkState() {
    return g_kirk
  }

  var chnnlsv_dataBuf = new Uint8Array(2048 + 20)
  var chnnlsv_dataBuf2 = chnnlsv_dataBuf.subarray(20)
  var chnnlsv_kirkData = new Uint8Array(2048 + 20)

  var chnnlsv_hash198C = kirk_hex("faaa50ec2fde5493ad14b2cea53005df")
  var chnnlsv_hash19BC = kirk_hex("cb15f407f96a523c04b9b2ee5c53fa86")
  var chnnlsv_key19CC = kirk_hex("7044a3aeef5da5f2857ff2d694f5363b")
  var chnnlsv_key19DC = kirk_hex("ec6d29592635a57f972a0dbca3263300")
  var chnnlsv_key199C = kirk_hex("36a53eacc5269ea383d9ec256c484872")
  var chnnlsv_key19AC = kirk_hex("d8c0b0f33e6b7685fdfb4d7d451e9203")

  // The context of the MAC. In memory: mode 0, result 4, key 0x14,
  // keyLength 0x24; 0x28 bytes.
  function pspChnnlsvContext1() {
    this.mode = 0
    this.result = new Uint8Array(16)
    this.key = new Uint8Array(16)
    this.keyLength = 0
  }

  // The context of the cipher. In memory: mode 0, unkn 4, cryptedData 8 (0x92,
  // of which 16 are used); 0x9C bytes.
  function pspChnnlsvContext2() {
    this.mode = 0
    this.unkn = 0
    this.cryptedData = new Uint8Array(16)
  }

  // The reason for the values from *FromMode calculations are not known.
  function numFromMode(mode) {
    switch (mode) {
      case 1:
        return 3
      case 2:
        return 5
      case 3:
        return 12
      case 4:
        return 13
      case 6:
        return 17
    }
    return 16
  }

  function numFromMode2(mode) {
    return mode === 1 ? 4 : mode === 3 ? 14 : 18
  }

  function typeFromMode(mode) {
    return mode === 1 || mode === 2 ? 83 : mode === 3 || mode === 4 ? 87 : 100
  }

  function kirkSendCmd(kirk, data, length, num, encrypt) {
    var mode = encrypt ? KIRK_MODE_ENCRYPT_CBC : KIRK_MODE_DECRYPT_CBC
    var cmd = encrypt ? KIRK_CMD_ENCRYPT_IV_0 : KIRK_CMD_DECRYPT_IV_0
    return amctrl_kirk(kirk, data, length, mode, num, cmd) ? -257 : 0
  }

  function kirkSendFuseCmd(kirk, data, length, encrypt) {
    var mode = encrypt ? KIRK_MODE_ENCRYPT_CBC : KIRK_MODE_DECRYPT_CBC
    var cmd = encrypt ? KIRK_CMD_ENCRYPT_IV_FUSE : KIRK_CMD_DECRYPT_IV_FUSE
    return amctrl_kirk(kirk, data, length, mode, 256, cmd) ? -258 : 0
  }

  function sub_15B0(kirk, data, alignedLen, buf, val) {
    var sp0 = new Uint8Array(data.subarray(alignedLen + 4, alignedLen + 20))
    var res = kirkSendCmd(kirk, data, alignedLen, val, false)
    if (res) {
      return res
    }
    amctrl_xor(data, 0, buf, 16)
    buf.set(sp0)
    return 0
  }

  // JS: takes the context, for its cryptedData (data2), unkn (data3) and mode.
  function sub_0000(kirk, data_out, data, alignedLen, ctx) {
    var mode = ctx.mode
    // Mode 1:2 is 83, 3:4 is 87, 5:6 is 100
    var type = typeFromMode(mode)
    var sp0 = new Uint8Array(16)
    var sp16
    var res
    var i
    data_out.set(ctx.cryptedData.subarray(0, 16), 20)
    if (type === 87) {
      amctrl_xor(data_out, 20, chnnlsv_key19AC, 16)
    } else if (type === 100) {
      amctrl_xor(data_out, 20, chnnlsv_key19DC, 16)
    }
    // Odd is Cmd, Even is FuseCmd
    if (mode === 2 || mode === 4 || mode === 6) {
      res = kirkSendFuseCmd(kirk, data_out, 16, false)
    } else {
      res = kirkSendCmd(kirk, data_out, 16, numFromMode2(mode), false)
    }
    if (type === 87) {
      amctrl_xor(data_out, 0, chnnlsv_key199C, 16)
    } else if (type === 100) {
      amctrl_xor(data_out, 0, chnnlsv_key19CC, 16)
    }
    if (res) {
      return res
    }
    sp16 = new Uint8Array(data_out.subarray(0, 16))
    if (ctx.unkn !== 1) {
      sp0.set(sp16)
      kirk_wr32(sp0, 12, ctx.unkn - 1)
    }
    for (i = 20; i < alignedLen + 20; i += 16) {
      data_out.set(sp16, i)
      kirk_wr32(data_out, i + 12, ctx.unkn)
      ctx.unkn = (ctx.unkn + 1) | 0
    }
    res = sub_15B0(kirk, data_out, alignedLen, sp0, type)
    if (res) {
      return res
    }
    amctrl_xor(data, 0, data_out, alignedLen)
    return 0
  }

  function sub_1510(kirk, data, size, result, num) {
    var res
    amctrl_xor(data, 20, result, 16)
    res = kirkSendCmd(kirk, data, size, num, true)
    if (res) {
      return res
    }
    result.set(data.subarray(size + 4, size + 20))
    return 0
  }

  function sub_17A8(kirk, data) {
    return kirk_CMD14(kirk, data, 20) === 0 ? 0 : -261
  }

  function chnnlsv_readContext1(addr) {
    var ctx
    if (!Memory_IsValidRange(addr, 0x28)) {
      return null
    }
    ctx = new pspChnnlsvContext1()
    ctx.mode = Memory_Read_U32(addr)
    ctx.result.set(Memory_GetBytes(addr + 4, 16))
    ctx.key.set(Memory_GetBytes(addr + 0x14, 16))
    ctx.keyLength = Memory_Read_U32(addr + 0x24)
    return ctx
  }

  function chnnlsv_writeContext1(addr, ctx) {
    Memory_Write_U32(ctx.mode, addr)
    Memory_MemcpyFrom(addr + 4, ctx.result)
    Memory_MemcpyFrom(addr + 0x14, ctx.key)
    Memory_Write_U32(ctx.keyLength, addr + 0x24)
  }

  function chnnlsv_readContext2(addr) {
    var ctx
    if (!Memory_IsValidRange(addr, 0x9c)) {
      return null
    }
    ctx = new pspChnnlsvContext2()
    ctx.mode = Memory_Read_U32(addr)
    ctx.unkn = Memory_Read_U32(addr + 4)
    ctx.cryptedData.set(Memory_GetBytes(addr + 8, 16))
    return ctx
  }

  function chnnlsv_writeContext2(addr, ctx) {
    Memory_Write_U32(ctx.mode, addr)
    Memory_Write_U32(ctx.unkn, addr + 4)
    Memory_MemcpyFrom(addr + 8, ctx.cryptedData)
  }

  function chnnlsv_invalidPointer(name) {
    ERROR_LOG("sceMisc", "%s: Invalid pointer", name)
    return 0
  }

  function sceSdGetLastIndex(addressCtx, addressHash, addressKey) {
    var ctx = chnnlsv_readContext1(addressCtx)
    var result
    // The key is optional: the VSH's Saved Data Utility checks PARAM.SFO hashes
    // with none.
    if (
      !ctx ||
      !Memory_IsValidRange(addressHash, 16) ||
      (addressKey && !Memory_IsValidRange(addressKey, 16))
    ) {
      return chnnlsv_invalidPointer("sceSdGetLastIndex")
    }
    result = sceSdMacFinal(
      ctx,
      Memory_GetBytes(addressHash, 16),
      addressKey ? Memory_GetBytes(addressKey, 16) : null
    )
    chnnlsv_writeContext1(addressCtx, ctx)
    return result
  }

  // in_hash gets the 16 bytes of the hash. in_key may be null.
  function sceSdMacFinal(ctx, in_hash, in_key) {
    var dataBuf = chnnlsv_dataBuf
    var dataBuf2 = chnnlsv_dataBuf2
    var data1 = new Uint8Array(16)
    var data2 = new Uint8Array(16)
    var mode = ctx.mode
    var num = numFromMode(mode)
    var res
    var i
    if (ctx.keyLength < 0 || ctx.keyLength >= 17) {
      return -1026
    }
    fillArray(dataBuf2, 0, 0, 16)
    res = kirkSendCmd(g_kirk, dataBuf, 16, num, true)
    if (res) {
      return res
    }
    aes_subkey(dataBuf2, data1)
    if (ctx.keyLength < 16) {
      aes_subkey(data1, data2)
      data1.set(data2)
      ctx.key[ctx.keyLength] = 0x80
      for (i = ctx.keyLength + 1; i < 16; i++) {
        ctx.key[i] = 0
      }
    }
    amctrl_xor(ctx.key, 0, data1, 16)
    dataBuf2.set(ctx.key)
    data2.set(ctx.result)
    res = sub_1510(g_kirk, dataBuf, 16, data2, num)
    if (res) {
      return res
    }
    if (mode === 3 || mode === 4) {
      amctrl_xor(data2, 0, chnnlsv_hash198C, 16)
    } else if (mode === 5 || mode === 6) {
      amctrl_xor(data2, 0, chnnlsv_hash19BC, 16)
    }
    if (mode === 2 || mode === 4 || mode === 6) {
      dataBuf2.set(data2)
      res =
        kirkSendFuseCmd(g_kirk, dataBuf, 16, true) ||
        kirkSendCmd(g_kirk, dataBuf, 16, num, true)
      if (res) {
        return res
      }
      data2.set(dataBuf2.subarray(0, 16))
    }
    if (in_key) {
      amctrl_xor(data2, 0, in_key, 16)
      dataBuf2.set(data2)
      res = kirkSendCmd(g_kirk, dataBuf, 16, num, true)
      if (res) {
        return res
      }
      data2.set(dataBuf2.subarray(0, 16))
    }
    in_hash.set(data2)
    sceSdMacInit(ctx, 0)
    return 0
  }

  function sceSdSetIndex(addressCtx, value) {
    var ctx = chnnlsv_readContext1(addressCtx)
    if (!ctx) {
      return chnnlsv_invalidPointer("sceSdSetIndex")
    }
    sceSdMacInit(ctx, value)
    chnnlsv_writeContext1(addressCtx, ctx)
    return 0
  }

  function sceSdMacInit(ctx, value) {
    ctx.mode = value
    fillArray(ctx.result, 0)
    fillArray(ctx.key, 0)
    ctx.keyLength = 0
    return 0
  }

  function sceSdRemoveValue(addressCtx, addressData, length) {
    var ctx = chnnlsv_readContext1(addressCtx)
    var result
    if (
      !ctx ||
      !Memory_IsValidAddress(addressData) ||
      length < 0 ||
      !Memory_IsValidRange(addressData, length)
    ) {
      return chnnlsv_invalidPointer("sceSdRemoveValue")
    }
    result = sceSdMacUpdate(ctx, Memory_GetBytes(addressData, length), length)
    chnnlsv_writeContext1(addressCtx, ctx)
    return result
  }

  function sceSdMacUpdate(ctx, data, length) {
    var dataBuf = chnnlsv_dataBuf
    var dataBuf2 = chnnlsv_dataBuf2
    var num
    var len
    var newSize
    var diff
    var i
    var n
    var res
    if (ctx.keyLength < 0 || ctx.keyLength >= 17) {
      return -1026
    }
    if (ctx.keyLength + length < 17) {
      ctx.key.set(data.subarray(0, length), ctx.keyLength)
      ctx.keyLength += length
      return 0
    }
    num = numFromMode(ctx.mode)
    fillArray(dataBuf2, 0)
    dataBuf2.set(ctx.key.subarray(0, ctx.keyLength))
    len = (ctx.keyLength + length) & 0xf
    if (len === 0) {
      len = 16
    }
    newSize = ctx.keyLength
    ctx.keyLength = len
    diff = length - len
    ctx.key.set(data.subarray(diff, diff + len))
    i = 0
    while (i < diff) {
      if (newSize === 2048) {
        res = sub_1510(g_kirk, dataBuf, 2048, ctx.result, num)
        if (res) {
          return res
        }
        newSize = 0
      }
      n = Math.min(2048 - newSize, diff - i)
      dataBuf2.set(data.subarray(i, i + n), newSize)
      newSize += n
      i += n
    }
    if (newSize) {
      sub_1510(g_kirk, dataBuf, newSize, ctx.result, num)
    }
    // The RE code showed this always returning 0.
    return 0
  }

  function sceSdCreateList(ctx2Addr, mode, unkwn, dataAddr, cryptkeyAddr) {
    var ctx2 = chnnlsv_readContext2(ctx2Addr)
    var result
    if (
      !ctx2 ||
      !Memory_IsValidRange(dataAddr, 16) ||
      (cryptkeyAddr && !Memory_IsValidRange(cryptkeyAddr, 16))
    ) {
      return chnnlsv_invalidPointer("sceSdCreateList")
    }
    result = sceSdCipherInit(
      ctx2,
      mode,
      unkwn,
      Memory_GetBytes(dataAddr, 16),
      cryptkeyAddr ? Memory_GetBytes(cryptkeyAddr, 16) : null
    )
    chnnlsv_writeContext2(ctx2Addr, ctx2)
    return result
  }

  // uknw: 1 to encrypt (data gets the 16 bytes of the header), 2 to decrypt.
  // cryptkey may be null.
  function sceSdCipherInit(ctx2, mode, uknw, data, cryptkey) {
    var kirkHeader
    var type
    var res
    ctx2.mode = mode
    ctx2.unkn = 1
    if (uknw === 2) {
      ctx2.cryptedData.set(data.subarray(0, 16))
      if (cryptkey) {
        amctrl_xor(ctx2.cryptedData, 0, cryptkey, 16)
      }
    } else if (uknw === 1) {
      kirkHeader = new Uint8Array(37)
      res = sub_17A8(g_kirk, kirkHeader)
      if (res) {
        return res
      }
      kirkHeader.set(kirkHeader.subarray(0, 16), 20)
      kirk_wr32(kirkHeader, 32, 0)
      type = typeFromMode(mode)
      if (type === 87) {
        amctrl_xor(kirkHeader, 20, chnnlsv_key199C, 16)
      } else if (type === 100) {
        amctrl_xor(kirkHeader, 20, chnnlsv_key19CC, 16)
      }
      if (mode === 2 || mode === 4 || mode === 6) {
        res = kirkSendFuseCmd(g_kirk, kirkHeader, 16, true)
      } else {
        res = kirkSendCmd(g_kirk, kirkHeader, 16, numFromMode2(mode), true)
      }
      if (type === 87) {
        amctrl_xor(kirkHeader, 20, chnnlsv_key19AC, 16)
      } else if (type === 100) {
        amctrl_xor(kirkHeader, 20, chnnlsv_key19DC, 16)
      }
      if (res) {
        return res
      }
      ctx2.cryptedData.set(kirkHeader.subarray(20, 36))
      data.set(kirkHeader.subarray(20, 36))
      if (cryptkey) {
        amctrl_xor(ctx2.cryptedData, 0, cryptkey, 16)
      }
    }
    return 0
  }

  function sceSdSetMember(ctxAddr, dataAddr, alignedLen) {
    var ctx = chnnlsv_readContext2(ctxAddr)
    var result
    if (!ctx || alignedLen < 0 || !Memory_IsValidRange(dataAddr, alignedLen)) {
      return chnnlsv_invalidPointer("sceSdSetMember")
    }
    result = sceSdCipherUpdate(
      ctx,
      Memory_GetBytes(dataAddr, alignedLen),
      alignedLen
    )
    chnnlsv_writeContext2(ctxAddr, ctx)
    return result
  }

  // Encrypts or decrypts data in place.
  function sceSdCipherUpdate(ctx, data, alignedLen) {
    var i
    var n
    var res
    if ((alignedLen & 0xf) !== 0) {
      return -1025
    }
    for (i = 0; i < alignedLen; i += 2048) {
      n = Math.min(alignedLen - i, 2048)
      res = sub_0000(g_kirk, chnnlsv_kirkData, data.subarray(i), n, ctx)
      if (res) {
        return res
      }
    }
    return 0
  }

  function sceSdCleanList(ctxAddr) {
    var ctx = chnnlsv_readContext2(ctxAddr)
    if (!ctx) {
      return chnnlsv_invalidPointer("sceSdCleanList")
    }
    sceSdCipherFinal(ctx)
    chnnlsv_writeContext2(ctxAddr, ctx)
    return 0
  }

  function sceSdCipherFinal(ctx) {
    fillArray(ctx.cryptedData, 0)
    ctx.unkn = 0
    ctx.mode = 0
    return 0
  }

  function Register_sceChnnlsv() {
    RegisterHLEModule("sceChnnlsv", [
      [0xe7833020, sceSdSetIndex, "sceSdSetIndex", "i", "xi"],
      [0xf21a1fca, sceSdRemoveValue, "sceSdRemoveValue", "i", "xxi"],
      [0xc4c494f8, sceSdGetLastIndex, "sceSdGetLastIndex", "i", "xxx"],
      [0xabfdfc8b, sceSdCreateList, "sceSdCreateList", "i", "xiixx"],
      [0x850a7fa1, sceSdSetMember, "sceSdSetMember", "i", "xxi"],
      [0x21be78b4, sceSdCleanList, "sceSdCleanList", "i", "x"],
    ])
    kirk_init(g_kirk)
  }

  // The KIRK itself, which Sony placed in the "semaphore" library.
  function chnnlsv_kirkCommand(outAddr, outSize, inAddr, inSize, cmd) {
    // JS: up to the end of the memory, as the pointers of the C++: some commands
    // go by the sizes in the data and not by these.
    var out = Memory_IsValidRange(outAddr, outSize)
      ? HEAPU8.subarray(Memory_Offset(outAddr))
      : null
    var input = Memory_IsValidRange(inAddr, inSize)
      ? HEAPU8.subarray(Memory_Offset(inAddr))
      : null
    // JS: the C++ crashes without the buffers that the command uses.
    if (
      (!input && cmd !== KIRK_CMD_PRNG && cmd !== KIRK_CMD_ECDSA_GEN_KEYS) ||
      (!out && cmd !== KIRK_CMD_PRIV_SIGN_CHECK && cmd !== KIRK_CMD_ECDSA_VERIFY)
    ) {
      return -1
    }
    return kirk_sceUtilsBufferCopyWithRange(
      g_kirk,
      out,
      outSize,
      input,
      inSize,
      cmd
    )
  }

  function sceUtilsBufferCopyWithRange(outAddr, outSize, inAddr, inSize, cmd) {
    var temp = chnnlsv_kirkCommand(outAddr, outSize, inAddr, inSize, cmd)
    if (temp !== 0) {
      ERROR_LOG(
        "sceKernel",
        "hleUtilsBufferCopyWithRange: Failed with %d",
        temp
      )
    }
    return 0
  }

  // Not sure what difference there is between this and the one above.
  function sceUtilsBufferCopyByPollingWithRange(
    outAddr,
    outSize,
    inAddr,
    inSize,
    cmd
  ) {
    return chnnlsv_kirkCommand(outAddr, outSize, inAddr, inSize, cmd)
  }

  function Register_semaphore() {
    RegisterHLEModule("semaphore", [
      [
        0x4c537c72,
        sceUtilsBufferCopyWithRange,
        "sceUtilsBufferCopyWithRange",
        "x",
        "xixii",
      ],
      [
        0x77e97079,
        sceUtilsBufferCopyByPollingWithRange,
        "sceUtilsBufferCopyByPollingWithRange",
        "i",
        "xixii",
      ],
    ])
  }

  // ---- Common/Crypto/md5.cpp ----

  var md5_T = new Int32Array([
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a,
    0xa8304613, 0xfd469501, 0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
    0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821, 0xf61e2562, 0xc040b340,
    0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8,
    0x676f02d9, 0x8d2a4c8a, 0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
    0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70, 0x289b7ec6, 0xeaa127fa,
    0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92,
    0xffeff47d, 0x85845dd1, 0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
    0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
  ])
  var md5_X = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    1, 6, 11, 0, 5, 10, 15, 4, 9, 14, 3, 8, 13, 2, 7, 12,
    5, 8, 11, 14, 1, 4, 7, 10, 13, 0, 3, 6, 9, 12, 15, 2,
    0, 7, 14, 5, 12, 3, 10, 1, 8, 15, 6, 13, 4, 11, 2, 9,
  ]
  var md5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]
  var md5_W = new Int32Array(16)

  function md5_context() {
    this.total = new Uint32Array(2)
    this.state = new Int32Array(4)
    this.buffer = new Uint8Array(64)
  }

  function ppsspp_md5_starts(ctx) {
    ctx.total[0] = 0
    ctx.total[1] = 0
    ctx.state[0] = 0x67452301
    ctx.state[1] = 0xefcdab89
    ctx.state[2] = 0x98badcfe
    ctx.state[3] = 0x10325476
  }

  function ppsspp_md5_process(ctx, data, o) {
    var W = md5_W
    var h = ctx.state
    var a = h[0]
    var b = h[1]
    var c = h[2]
    var d = h[3]
    var i
    var f
    var s
    for (i = 0; i < 16; i++, o += 4) {
      W[i] =
        data[o] |
        (data[o + 1] << 8) |
        (data[o + 2] << 16) |
        (data[o + 3] << 24)
    }
    for (i = 0; i < 64; i++) {
      if (i < 16) {
        f = d ^ (b & (c ^ d))
      } else if (i < 32) {
        f = c ^ (d & (b ^ c))
      } else if (i < 48) {
        f = b ^ c ^ d
      } else {
        f = c ^ (b | ~d)
      }
      f = (a + f + W[md5_X[i]] + md5_T[i]) | 0
      s = md5_S[((i >> 4) << 2) | (i & 3)]
      a = d
      d = c
      c = b
      b = (b + ((f << s) | (f >>> (32 - s)))) | 0
    }
    h[0] += a
    h[1] += b
    h[2] += c
    h[3] += d
  }

  function ppsspp_md5_update(ctx, input, ilen) {
    hash_update(ctx, input, ilen, ppsspp_md5_process)
  }

  function ppsspp_md5_finish(ctx, output) {
    var i
    hash_pad(ctx, ppsspp_md5_process, false)
    for (i = 0; i < 4; i++) {
      kirk_wr32(output, i * 4, ctx.state[i])
    }
  }

  // output = MD5(input buffer)
  function ppsspp_md5(input, ilen, output) {
    var ctx = new md5_context()
    ppsspp_md5_starts(ctx)
    ppsspp_md5_update(ctx, input, ilen)
    ppsspp_md5_finish(ctx, output)
  }

  // ---- sceMd5.cpp ----

  function sceKernelUtilsMt19937Init(ctx, seed) {
    return mt19937_init(ctx, seed)
  }

  function sceKernelUtilsMt19937UInt(ctx) {
    return mt19937_R32(ctx)
  }

  // The contexts in memory, 96 bytes. PSPMd5Context: h 0 (4 words), pad 0x10
  // (the kernel leaves it alone); PSPSha1Context: h 0 (5 words). Then both:
  // usRemains 0x14, usComputed 0x16 (stays zero), totalLen 0x18 (64 bits), buf
  // 0x20 (64 bytes).
  var HASH_CTX_SIZE = 96

  function hash_contextRead(addr, ctx) {
    var i
    for (i = 0; i < ctx.state.length; i++) {
      ctx.state[i] = Memory_Read_U32(addr + i * 4)
    }
    ctx.total[0] = Memory_Read_U32(addr + 0x18)
    ctx.total[1] = Memory_Read_U32(addr + 0x1c)
    ctx.buffer.set(Memory_GetBytes(addr + 0x20, 64))
  }

  function hash_contextWrite(addr, ctx) {
    var i
    for (i = 0; i < ctx.state.length; i++) {
      Memory_Write_U32(ctx.state[i], addr + i * 4)
    }
    Memory_Write_U32(ctx.total[0], addr + 0x18)
    Memory_Write_U32(ctx.total[1], addr + 0x1c)
    Memory_Write_U16(ctx.total[0] & 0x3f, addr + 0x14)
    Memory_Write_U16(0, addr + 0x16)
  }

  // The buffer on hardware is a plain ring over everything fed in.
  function Md5ContextFillBuf(addr, totalBefore, dataPtr, len) {
    var data = Memory_GetBytes(dataPtr, len)
    var buf = Memory_GetBytes(addr + 0x20, 64)
    var i = Math.max(len - 64, 0)
    for (; i < len; i++) {
      buf[(totalBefore + i) & 63] = data[i]
    }
  }

  function hash_badAddress(name) {
    ERROR_LOG("HLE", "%s: bad address", name)
    return -1
  }

  function Md5BlockInit(ctxAddr) {
    var fresh = new md5_context()
    if (!Memory_IsValidRange(ctxAddr, HASH_CTX_SIZE)) {
      return hash_badAddress("Md5BlockInit")
    }
    ppsspp_md5_starts(fresh)
    hash_contextWrite(ctxAddr, fresh)
    return 0
  }

  function Md5BlockUpdate(ctxAddr, dataPtr, len) {
    var work = new md5_context()
    var totalBefore
    if (
      !Memory_IsValidRange(ctxAddr, HASH_CTX_SIZE) ||
      !Memory_IsValidRange(dataPtr, len)
    ) {
      return hash_badAddress("Md5BlockUpdate")
    }
    hash_contextRead(ctxAddr, work)
    totalBefore = work.total[0]
    ppsspp_md5_update(work, Memory_GetBytes(dataPtr, len), len)
    hash_contextWrite(ctxAddr, work)
    Md5ContextFillBuf(ctxAddr, totalBefore, dataPtr, len)
    return 0
  }

  function Md5BlockResult(ctxAddr, digestAddr) {
    var work = new md5_context()
    if (
      !Memory_IsValidRange(ctxAddr, HASH_CTX_SIZE) ||
      !Memory_IsValidRange(digestAddr, 16)
    ) {
      return hash_badAddress("Md5BlockResult")
    }
    hash_contextRead(ctxAddr, work)
    ppsspp_md5_finish(work, Memory_GetBytes(digestAddr, 16))
    // The padding does not go to the buffer of the context.
    hash_contextWrite(ctxAddr, work)
    return 0
  }

  function sceMd5Digest(dataAddr, len, digestAddr) {
    len = len >>> 0
    if (
      !Memory_IsValidAddress(dataAddr) ||
      !Memory_IsValidRange(dataAddr, len) ||
      !Memory_IsValidRange(digestAddr, 16)
    ) {
      return -1
    }
    ppsspp_md5(
      Memory_GetBytes(dataAddr, len),
      len,
      Memory_GetBytes(digestAddr, 16)
    )
    return 0
  }

  function sceMd5BlockInit(ctxAddr) {
    return Md5BlockInit(ctxAddr)
  }

  function sceMd5BlockUpdate(ctxAddr, dataPtr, len) {
    return Md5BlockUpdate(ctxAddr, dataPtr, len)
  }

  function sceMd5BlockResult(ctxAddr, digestAddr) {
    return Md5BlockResult(ctxAddr, digestAddr)
  }

  function sceKernelUtilsMd5Digest(dataAddr, len, digestAddr) {
    return sceMd5Digest(dataAddr, len, digestAddr)
  }

  function sceKernelUtilsMd5BlockInit(ctxAddr) {
    return Md5BlockInit(ctxAddr)
  }

  function sceKernelUtilsMd5BlockUpdate(ctxAddr, dataPtr, len) {
    return Md5BlockUpdate(ctxAddr, dataPtr, len >>> 0)
  }

  function sceKernelUtilsMd5BlockResult(ctxAddr, digestAddr) {
    return Md5BlockResult(ctxAddr, digestAddr)
  }

  function sceKernelUtilsSha1Digest(dataAddr, len, digestAddr) {
    len = len >>> 0
    if (
      !Memory_IsValidAddress(dataAddr) ||
      !Memory_IsValidRange(dataAddr, len) ||
      !Memory_IsValidRange(digestAddr, 20)
    ) {
      return -1
    }
    sha1(Memory_GetBytes(dataAddr, len), len, Memory_GetBytes(digestAddr, 20))
    return 0
  }

  function sceKernelUtilsSha1BlockInit(ctxAddr) {
    var fresh = new sha1_context()
    if (!Memory_IsValidRange(ctxAddr, HASH_CTX_SIZE)) {
      return hash_badAddress("sceKernelUtilsSha1BlockInit")
    }
    sha1_starts(fresh)
    hash_contextWrite(ctxAddr, fresh)
    return 0
  }

  function sceKernelUtilsSha1BlockUpdate(ctxAddr, dataAddr, len) {
    var work = new sha1_context()
    if (
      !Memory_IsValidRange(ctxAddr, HASH_CTX_SIZE) ||
      !Memory_IsValidRange(dataAddr, len)
    ) {
      return hash_badAddress("sceKernelUtilsSha1BlockUpdate")
    }
    hash_contextRead(ctxAddr, work)
    sha1_update(work, Memory_GetBytes(dataAddr, len), len)
    hash_contextWrite(ctxAddr, work)
    Memory_MemcpyFrom(ctxAddr + 0x20, work.buffer)
    return 0
  }

  function sceKernelUtilsSha1BlockResult(ctxAddr, digestAddr) {
    var work = new sha1_context()
    if (
      !Memory_IsValidRange(ctxAddr, HASH_CTX_SIZE) ||
      !Memory_IsValidRange(digestAddr, 20)
    ) {
      return hash_badAddress("sceKernelUtilsSha1BlockResult")
    }
    hash_contextRead(ctxAddr, work)
    sha1_finish(work, Memory_GetBytes(digestAddr, 20))
    hash_contextWrite(ctxAddr, work)
    Memory_MemcpyFrom(ctxAddr + 0x20, work.buffer)
    return 0
  }

  function Register_sceMd5() {
    RegisterHLEModule("sceMd5", [
      [0x19884a15, sceMd5BlockInit, "sceMd5BlockInit", "i", "x"],
      [0xa30206c2, sceMd5BlockUpdate, "sceMd5BlockUpdate", "i", "xxx"],
      [0x4876afff, sceMd5BlockResult, "sceMd5BlockResult", "i", "xx"],
      [0x98e31a9e, sceMd5Digest, "sceMd5Digest", "i", "xxx"],
    ])
  }

  // ---- Common/Crypto/sha256.cpp ----

  var sha256_K = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ])
  var sha256_W = new Int32Array(64)

  function sha256_context() {
    this.total = new Uint32Array(2)
    this.state = new Int32Array(8)
    this.buffer = new Uint8Array(64)
  }

  function sha256_starts(ctx) {
    ctx.total[0] = 0
    ctx.total[1] = 0
    ctx.state[0] = 0x6a09e667
    ctx.state[1] = 0xbb67ae85
    ctx.state[2] = 0x3c6ef372
    ctx.state[3] = 0xa54ff53a
    ctx.state[4] = 0x510e527f
    ctx.state[5] = 0x9b05688c
    ctx.state[6] = 0x1f83d9ab
    ctx.state[7] = 0x5be0cd19
  }

  function sha256_process(ctx, data, o) {
    var W = sha256_W
    var s = ctx.state
    var a = s[0]
    var b = s[1]
    var c = s[2]
    var d = s[3]
    var e = s[4]
    var f = s[5]
    var g = s[6]
    var h = s[7]
    var i
    var t1
    var t2
    for (i = 0; i < 16; i++, o += 4) {
      W[i] =
        (data[o] << 24) |
        (data[o + 1] << 16) |
        (data[o + 2] << 8) |
        data[o + 3]
    }
    for (; i < 64; i++) {
      t1 = W[i - 15]
      t2 = W[i - 2]
      t1 = ((t1 >>> 7) | (t1 << 25)) ^ ((t1 >>> 18) | (t1 << 14)) ^ (t1 >>> 3)
      t2 = ((t2 >>> 17) | (t2 << 15)) ^ ((t2 >>> 19) | (t2 << 13)) ^ (t2 >>> 10)
      W[i] = W[i - 16] + t1 + W[i - 7] + t2
    }
    for (i = 0; i < 64; i++) {
      t1 =
        (((e >>> 6) | (e << 26)) ^
          ((e >>> 11) | (e << 21)) ^
          ((e >>> 25) | (e << 7))) +
        (g ^ (e & (f ^ g))) +
        h +
        sha256_K[i] +
        W[i]
      t2 =
        (((a >>> 2) | (a << 30)) ^
          ((a >>> 13) | (a << 19)) ^
          ((a >>> 22) | (a << 10))) +
        ((a & b) | (c & (a | b)))
      h = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    s[0] += a
    s[1] += b
    s[2] += c
    s[3] += d
    s[4] += e
    s[5] += f
    s[6] += g
    s[7] += h
  }

  function sha256_update(ctx, input, length) {
    hash_update(ctx, input, length, sha256_process)
  }

  function sha256_finish(ctx, digest) {
    hash_pad(ctx, sha256_process, true)
    hash_putBE(ctx.state, digest)
  }

  // ---- sceSha256.cpp ----

  function sceSha256Digest(data, dataLen, digestPtr) {
    var ctx
    if (
      dataLen < 0 ||
      !Memory_IsValidAddress(data) ||
      !Memory_IsValidRange(data, dataLen) ||
      !Memory_IsValidRange(digestPtr, 32)
    ) {
      return hash_badAddress("sceSha256Digest")
    }
    ctx = new sha256_context()
    sha256_starts(ctx)
    sha256_update(ctx, Memory_GetBytes(data, dataLen), dataLen)
    sha256_finish(ctx, Memory_GetBytes(digestPtr, 32))
    return 0
  }

  function Register_sceSha256() {
    RegisterHLEModule("sceSha256", [
      [0x318a350c, sceSha256Digest, "sceSha256Digest", "i", "xix"],
    ])
  }

  // ---- sceAdler.cpp ----

  function sceAdler32(adler, data, datalen) {
    if (
      !Memory_IsValidAddress(data) ||
      !Memory_IsValidAddress(data + datalen - 1)
    ) {
      return hash_badAddress("sceAdler32")
    }
    return adler32(adler, Memory_GetBytes(data, datalen), datalen)
  }

  function Register_sceAdler() {
    RegisterHLEModule("sceAdler", [
      [0x9702ef11, sceAdler32, "sceAdler32", "x", "xxx"],
    ])
  }

  // ---- sceMt19937.cpp, Common/Data/Random/Rng.h ----
  //
  // MersenneTwister: index 0, the 624 words of the state from 4 on.

  var MT_SIZE = 624

  // Regenerates the word i of the state at the word p of the memory.
  function mt19937_twist(p, i) {
    var y =
      (HEAP32[p + i] & 0x80000000) |
      (HEAP32[p + ((i + 1) % MT_SIZE)] & 0x7fffffff)
    HEAP32[p + i] =
      HEAP32[p + ((i + 397) % MT_SIZE)] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)
  }

  function mt19937_init(ctx, seed) {
    var p
    var i
    var prev
    if (!Memory_IsValidRange(ctx, 4 + MT_SIZE * 4)) {
      return hash_badAddress("sceMt19937Init")
    }
    p = Memory_Offset(ctx) >> 2
    HEAP32[p] = 0
    p++
    prev = seed | 0
    HEAP32[p] = prev
    for (i = 1; i < MT_SIZE; i++) {
      prev = (imul(1812433253, prev ^ (prev >>> 30)) + i) | 0
      HEAP32[p + i] = prev
    }
    // The PSP twists during Init rather than lazily on the first draw.
    for (i = 0; i < MT_SIZE; i++) {
      mt19937_twist(p, i)
    }
    return 0
  }

  function mt19937_R32(ctx) {
    var p
    var i
    var y
    if (!Memory_IsValidRange(ctx, 4 + MT_SIZE * 4)) {
      return hash_badAddress("sceMt19937UInt")
    }
    p = Memory_Offset(ctx) >> 2
    // Read first, then regenerate that word in place: it matches what hardware
    // leaves behind in the context after each draw.
    i = (HEAP32[p] >>> 0) % MT_SIZE
    y = HEAP32[p + 1 + i]
    mt19937_twist(p + 1, i)
    HEAP32[p] = (i + 1) % MT_SIZE
    y ^= y >>> 11
    y ^= (y << 7) & 0x9d2c5680
    y ^= (y << 15) & 0xefc60000
    y ^= y >>> 18
    return y
  }

  function sceMt19937Init(mt19937Addr, seed) {
    return mt19937_init(mt19937Addr, seed)
  }

  function sceMt19937UInt(mt19937Addr) {
    return mt19937_R32(mt19937Addr)
  }

  function Register_sceMt19937() {
    RegisterHLEModule("sceMt19937", [
      [0xecf5d379, sceMt19937Init, "sceMt19937Init", "x", "xx"],
      [0xf40c98e6, sceMt19937UInt, "sceMt19937UInt", "x", "x"],
    ])
  }

  // ---- sceSfmt19937.cpp, ext/sfmt19937/SFMT.c ----
  //
  // sfmt_t: 156 states of 128 bits, then idx. All these work on the words of the
  // memory: p is the word where the sfmt_t starts.

  var SFMT_N = 156
  var SFMT_N32 = 624
  var SFMT_N64 = 312
  var SFMT_POS1 = 122
  var SFMT_SIZE = SFMT_N32 * 4 + 4

  // The 128 bits at r from those at a, b, c and d (word positions).
  function sfmt_do_recursion(r, a, b, c, d) {
    var M = HEAP32
    var a0 = M[a]
    var a1 = M[a + 1]
    var a2 = M[a + 2]
    var a3 = M[a + 3]
    var c0 = M[c]
    var c1 = M[c + 1]
    var c2 = M[c + 2]
    var c3 = M[c + 3]
    var d0 = M[d]
    var d1 = M[d + 1]
    var d2 = M[d + 2]
    var d3 = M[d + 3]
    M[r] =
      a0 ^
      (a0 << 8) ^
      ((M[b] >>> 11) & 0xdfffffef) ^
      ((c0 >>> 8) | (c1 << 24)) ^
      (d0 << 18)
    M[r + 1] =
      a1 ^
      ((a1 << 8) | (a0 >>> 24)) ^
      ((M[b + 1] >>> 11) & 0xddfecb7f) ^
      ((c1 >>> 8) | (c2 << 24)) ^
      (d1 << 18)
    M[r + 2] =
      a2 ^
      ((a2 << 8) | (a1 >>> 24)) ^
      ((M[b + 2] >>> 11) & 0xbffaffff) ^
      ((c2 >>> 8) | (c3 << 24)) ^
      (d2 << 18)
    M[r + 3] =
      a3 ^
      ((a3 << 8) | (a2 >>> 24)) ^
      ((M[b + 3] >>> 11) & 0xbffffff6) ^
      (c3 >>> 8) ^
      (d3 << 18)
  }

  function sfmt_gen_rand_all(p) {
    var r1 = p + (SFMT_N - 2) * 4
    var r2 = p + (SFMT_N - 1) * 4
    var i
    var s
    for (i = 0; i < SFMT_N; i++) {
      s = p + i * 4
      sfmt_do_recursion(
        s,
        s,
        s + (i < SFMT_N - SFMT_POS1 ? SFMT_POS1 : SFMT_POS1 - SFMT_N) * 4,
        r1,
        r2
      )
      r1 = r2
      r2 = s
    }
  }

  // size blocks of 128 bits to the word position array.
  function sfmt_gen_rand_array(p, array, size) {
    var r1 = p + (SFMT_N - 2) * 4
    var r2 = p + (SFMT_N - 1) * 4
    var i
    var j
    var s
    for (i = 0; i < size; i++) {
      s = array + i * 4
      sfmt_do_recursion(
        s,
        i < SFMT_N ? p + i * 4 : s - SFMT_N * 4,
        i < SFMT_N - SFMT_POS1
          ? p + (i + SFMT_POS1) * 4
          : s + (SFMT_POS1 - SFMT_N) * 4,
        r1,
        r2
      )
      r1 = r2
      r2 = s
    }
    // The last blocks are the new state.
    for (j = 0; j < SFMT_N32; j++) {
      HEAP32[p + j] = HEAP32[array + (size - SFMT_N) * 4 + j]
    }
  }

  function sfmt_func1(x) {
    return imul(x ^ (x >>> 27), 1664525)
  }

  function sfmt_func2(x) {
    return imul(x ^ (x >>> 27), 1566083941)
  }

  // Certifies the period of 2^{MEXP}. The parity is 1, 0, 0, 0x13c9e684.
  function sfmt_period_certification(p) {
    var inner = (HEAP32[p] & 1) ^ (HEAP32[p + 3] & 0x13c9e684)
    var i
    for (i = 16; i > 0; i >>= 1) {
      inner ^= inner >> i
    }
    if ((inner & 1) === 0) {
      HEAP32[p] ^= 1
    }
  }

  function sfmt_init_gen_rand(p, seed) {
    var prev = seed | 0
    var i
    HEAP32[p] = prev
    for (i = 1; i < SFMT_N32; i++) {
      prev = (imul(1812433253, prev ^ (prev >>> 30)) + i) | 0
      HEAP32[p + i] = prev
    }
    HEAP32[p + SFMT_N32] = SFMT_N32
    sfmt_period_certification(p)
  }

  // init_key is a word position too.
  function sfmt_init_by_array(p, init_key, key_length) {
    var N = SFMT_N32
    var lag = 11
    var mid = 306
    var M = HEAP32
    var count = Math.max(key_length + 1, N)
    var i
    var j
    var r
    for (i = 0; i <= N; i++) {
      M[p + i] = 0x8b8b8b8b
    }
    r = sfmt_func1(M[p] ^ M[p + mid] ^ M[p + N - 1])
    M[p + mid] += r
    r = (r + key_length) | 0
    M[p + mid + lag] += r
    M[p] = r
    count--
    i = 1
    for (j = 0; j < count; j++) {
      r = sfmt_func1(
        M[p + i] ^ M[p + ((i + mid) % N)] ^ M[p + ((i + N - 1) % N)]
      )
      M[p + ((i + mid) % N)] += r
      r = (r + i + (j < key_length ? M[init_key + j] : 0)) | 0
      M[p + ((i + mid + lag) % N)] += r
      M[p + i] = r
      i = (i + 1) % N
    }
    for (j = 0; j < N; j++) {
      r = sfmt_func2(
        (M[p + i] + M[p + ((i + mid) % N)] + M[p + ((i + N - 1) % N)]) | 0
      )
      M[p + ((i + mid) % N)] ^= r
      r = (r - i) | 0
      M[p + ((i + mid + lag) % N)] ^= r
      M[p + i] = r
      i = (i + 1) % N
    }
    M[p + N] = N
    sfmt_period_certification(p)
  }

  function ValidSfmt(sfmt) {
    return Memory_IsValidRange(sfmt, SFMT_SIZE)
  }

  function ValidSfmtArray(addr, count, elemSize) {
    return (
      count > 0 &&
      count * elemSize <= 0xffffffff &&
      Memory_IsValidRange(addr, count * elemSize)
    )
  }

  // The word position of a generator ready to draw from, or -1.
  function sfmt_ready(sfmt) {
    var p
    var idx
    if (!ValidSfmt(sfmt)) {
      return -1
    }
    p = Memory_Offset(sfmt) >> 2
    idx = HEAP32[p + SFMT_N32]
    if (idx < 0 || idx > SFMT_N32) {
      return -1
    }
    if (idx >= SFMT_N32) {
      sfmt_gen_rand_all(p)
      HEAP32[p + SFMT_N32] = 0
    }
    return p
  }

  function sceSfmt19937InitGenRand(sfmt, seed) {
    if (!ValidSfmt(sfmt)) {
      return hash_badAddress("sceSfmt19937InitGenRand")
    }
    sfmt_init_gen_rand(Memory_Offset(sfmt) >> 2, seed)
    return 0
  }

  function sceSfmt19937InitByArray(sfmt, seeds, seedslen) {
    if (!ValidSfmt(sfmt) || !ValidSfmtArray(seeds, seedslen, 4)) {
      return hash_badAddress("sceSfmt19937InitByArray")
    }
    sfmt_init_by_array(
      Memory_Offset(sfmt) >> 2,
      Memory_Offset(seeds) >> 2,
      seedslen
    )
    return 0
  }

  function sceSfmt19937GenRand32(sfmt) {
    var p = sfmt_ready(sfmt)
    if (p < 0) {
      return hash_badAddress("sceSfmt19937GenRand32")
    }
    return HEAP32[p + HEAP32[p + SFMT_N32]++]
  }

  // JS: all of the 64 bits count, and a Number has 53: the result goes straight
  // to the registers.
  function sceSfmt19937GenRand64(sfmt) {
    var p = sfmt_ready(sfmt)
    var i
    if (p < 0) {
      R[2] = hash_badAddress("sceSfmt19937GenRand64")
      R[3] = -1
      return undefined
    }
    i = HEAP32[p + SFMT_N32] & ~1
    R[2] = HEAP32[p + i]
    R[3] = HEAP32[p + i + 1]
    HEAP32[p + SFMT_N32] += 2
    return undefined
  }

  // The library fills whole blocks, and needs at least a state's worth of them.
  function sceSfmt19937FillArray32(sfmt, array, arraylen) {
    var p
    if (
      arraylen < SFMT_N32 ||
      arraylen % 4 !== 0 ||
      !ValidSfmt(sfmt) ||
      !ValidSfmtArray(array, arraylen, 4)
    ) {
      return hash_badAddress("sceSfmt19937FillArray32")
    }
    p = Memory_Offset(sfmt) >> 2
    sfmt_gen_rand_array(p, Memory_Offset(array) >> 2, arraylen / 4)
    HEAP32[p + SFMT_N32] = SFMT_N32
    return 0
  }

  function sceSfmt19937FillArray64(sfmt, array, arraylen) {
    var p
    if (
      arraylen < SFMT_N64 ||
      arraylen % 2 !== 0 ||
      !ValidSfmt(sfmt) ||
      !ValidSfmtArray(array, arraylen, 8)
    ) {
      return hash_badAddress("sceSfmt19937FillArray64")
    }
    p = Memory_Offset(sfmt) >> 2
    sfmt_gen_rand_array(p, Memory_Offset(array) >> 2, arraylen / 2)
    HEAP32[p + SFMT_N32] = SFMT_N32
    return 0
  }

  function Register_sceSfmt19937() {
    RegisterHLEModule("sceSfmt19937", [
      [0x161aceb2, sceSfmt19937InitGenRand, "sceSfmt19937InitGenRand", "i", "xx"],
      [0xdd5a5d6c, sceSfmt19937InitByArray, "sceSfmt19937InitByArray", "i", "xxi"],
      [0xb33fe749, sceSfmt19937GenRand32, "sceSfmt19937GenRand32", "x", "x"],
      [0xd5ac9f99, sceSfmt19937GenRand64, "sceSfmt19937GenRand64", "X", "x"],
      [0xdb025bfa, sceSfmt19937FillArray32, "sceSfmt19937FillArray32", "i", "xxi"],
      [0xee2938c4, sceSfmt19937FillArray64, "sceSfmt19937FillArray64", "i", "xxi"],
    ])
  }

  // ---- sceDeflt.cpp ----

  function CommonDecompress(
    windowBits,
    OutBuffer,
    OutBufferLength,
    InBuffer,
    Crc32Addr
  ) {
    var out
    var start
    var n
    if (!Memory_IsValidAddress(OutBuffer) || !Memory_IsValidAddress(InBuffer)) {
      ERROR_LOG("HLE", "sceDeflt: bad address")
      return 0
    }
    if (Crc32Addr && !Memory_IsValidRange(Crc32Addr, 4)) {
      ERROR_LOG("HLE", "sceDeflt: bad crc32 address")
      return 0
    }
    out = Memory_Offset(OutBuffer)
    start = Memory_Offset(InBuffer)
    // We don't know the available length, just let it use as much as it wants.
    n = inflate(
      windowBits,
      HEAPU8,
      start,
      start + Memory_ValidSize(InBuffer, g_MemorySize),
      HEAPU8,
      out,
      out + Memory_ValidSize(OutBuffer, Math.max(OutBufferLength, 0))
    )
    if (n < 0) {
      ERROR_LOG("HLE", "sceDeflt: inflate failed %d", n)
      return 0
    }
    if (Crc32Addr) {
      Memory_Write_U32(crc32(0, HEAPU8.subarray(out, out + n), n), Crc32Addr)
    }
    return n
  }

  function sceDeflateDecompress(OutBuffer, OutBufferLength, InBuffer, Crc32Addr) {
    return CommonDecompress(
      -MAX_WBITS,
      OutBuffer,
      OutBufferLength,
      InBuffer,
      Crc32Addr
    )
  }

  function sceGzipDecompress(OutBuffer, OutBufferLength, InBuffer, Crc32Addr) {
    return CommonDecompress(
      16 + MAX_WBITS,
      OutBuffer,
      OutBufferLength,
      InBuffer,
      Crc32Addr
    )
  }

  function sceZlibDecompress(OutBuffer, OutBufferLength, InBuffer, Crc32Addr) {
    return CommonDecompress(
      MAX_WBITS,
      OutBuffer,
      OutBufferLength,
      InBuffer,
      Crc32Addr
    )
  }

  function Register_sceDeflt() {
    RegisterHLEModule("sceDeflt", [
      [0x0ba3b9cc, null, "sceGzipGetCompressedData"],
      [0x106a3552, null, "sceGzipGetName"],
      [0x1b5b82bc, null, "sceGzipIsValid"],
      [0x2ee39a64, null, "sceZlibAdler32"],
      [0x44054e03, sceDeflateDecompress, "sceDeflateDecompress", "i", "xixp"],
      [0x6a548477, null, "sceZlibGetCompressedData"],
      [0x6dbcf897, sceGzipDecompress, "sceGzipDecompress", "i", "xixp"],
      [0x8aa82c92, null, "sceGzipGetInfo"],
      [0xa9e4fb28, sceZlibDecompress, "sceZlibDecompress", "i", "xixp"],
      [0xafe01fd3, null, "sceZlibGetInfo"],
      [0xb767f9a0, null, "sceGzipGetComment"],
      [0xe46eb986, null, "sceZlibIsValid"],
    ])
  }
