  // ext/libkirk: AES.c, SHA1.c, bn.c, ec.c and kirk_engine.c, the KIRK
  // cryptographic engine of the PSP (Draan and others, GPL 3 or later; bn.c and
  // ec.c by Segher Boessenkool, GPL 2 or 3; AES after rijndael-alg-fst.c, public
  // domain), and Common/Crypto/sha1.cpp.
  //
  // Data are Uint8Array: where the C++ passes a pointer inside a buffer, pass a
  // subarray. Numbers inside the data are little endian.

  function kirk_hex(s) {
    var out = new Uint8Array(s.length >> 1)
    var i
    for (i = 0; i < out.length; i++) {
      out[i] = parseInt(s.substr(i * 2, 2), 16)
    }
    return out
  }

  function kirk_rd32(a, o) {
    return a[o] | (a[o + 1] << 8) | (a[o + 2] << 16) | (a[o + 3] << 24)
  }

  function kirk_wr32(a, o, v) {
    a[o] = v
    a[o + 1] = v >> 8
    a[o + 2] = v >> 16
    a[o + 3] = v >> 24
  }

  // memcmp(a + ao, b + bo, n) == 0
  function kirk_equal(a, ao, b, bo, n) {
    var i
    for (i = 0; i < n; i++) {
      if (a[ao + i] !== b[bo + i]) {
        return false
      }
    }
    return true
  }

  // ---- AES.c ----

  var aes_Te0 = new Int32Array(256)
  var aes_Te1 = new Int32Array(256)
  var aes_Te2 = new Int32Array(256)
  var aes_Te3 = new Int32Array(256)
  var aes_Te4 = new Uint8Array(256) // the S-box
  var aes_Td0 = new Int32Array(256)
  var aes_Td1 = new Int32Array(256)
  var aes_Td2 = new Int32Array(256)
  var aes_Td3 = new Int32Array(256)
  var aes_Td4 = new Uint8Array(256) // the inverse S-box
  var aes_block = new Uint8Array(16)

  // JS: the tables are computed instead of written out.
  function aes_makeTables() {
    var pow = new Uint8Array(256)
    var log = new Uint8Array(256)
    var x = 1
    var i
    var s
    var e
    var d
    for (i = 0; i < 256; i++) {
      pow[i] = x
      log[x] = i
      x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0)
    }
    function mul(a, b) {
      return b === 0 ? 0 : pow[(log[a] + log[b]) % 255]
    }
    for (i = 0; i < 256; i++) {
      s = i === 0 ? 0 : pow[(255 - log[i]) % 255]
      s ^= (s << 1) ^ (s << 2) ^ (s << 3) ^ (s << 4)
      s = (s >> 8) ^ (s & 255) ^ 0x63
      aes_Te4[i] = s
      aes_Td4[s] = i
    }
    for (i = 0; i < 256; i++) {
      s = aes_Te4[i]
      e = (mul(2, s) << 24) | (s << 16) | (s << 8) | mul(3, s)
      aes_Te0[i] = e
      aes_Te1[i] = (e >>> 8) | (e << 24)
      aes_Te2[i] = (e >>> 16) | (e << 16)
      aes_Te3[i] = (e >>> 24) | (e << 8)
      s = aes_Td4[i]
      d =
        (mul(14, s) << 24) | (mul(9, s) << 16) | (mul(13, s) << 8) | mul(11, s)
      aes_Td0[i] = d
      aes_Td1[i] = (d >>> 8) | (d << 24)
      aes_Td2[i] = (d >>> 16) | (d << 16)
      aes_Td3[i] = (d >>> 24) | (d << 8)
    }
  }

  aes_makeTables()

  function AES_ctx() {
    this.ek = new Int32Array(44)
    this.dk = new Int32Array(44)
  }

  // Only 128-bit keys (10 rounds): nothing uses others.
  function rijndaelKeySetupEnc(rk, key) {
    var rcon = 1
    var i
    var t
    for (i = 0; i < 4; i++) {
      rk[i] =
        (key[i * 4] << 24) |
        (key[i * 4 + 1] << 16) |
        (key[i * 4 + 2] << 8) |
        key[i * 4 + 3]
    }
    for (i = 4; i < 44; i++) {
      t = rk[i - 1]
      if ((i & 3) === 0) {
        t =
          (aes_Te4[(t >>> 16) & 255] << 24) ^
          (aes_Te4[(t >>> 8) & 255] << 16) ^
          (aes_Te4[t & 255] << 8) ^
          aes_Te4[t >>> 24] ^
          (rcon << 24)
        rcon = (rcon << 1) ^ (rcon & 0x80 ? 0x11b : 0)
      }
      rk[i] = rk[i - 4] ^ t
    }
  }

  function rijndaelKeySetupDec(rk, ek) {
    var i
    var t
    for (i = 0; i < 44; i++) {
      t = ek[40 - (i & ~3) + (i & 3)]
      if (i >= 4 && i < 40) {
        t =
          aes_Td0[aes_Te4[t >>> 24]] ^
          aes_Td1[aes_Te4[(t >>> 16) & 255]] ^
          aes_Td2[aes_Te4[(t >>> 8) & 255]] ^
          aes_Td3[aes_Te4[t & 255]]
      }
      rk[i] = t
    }
  }

  function rijndaelEncrypt(rk, src, s, dst, d) {
    var s0 = ((src[s] << 24) | (src[s + 1] << 16) | (src[s + 2] << 8) | src[s + 3]) ^ rk[0]
    var s1 = ((src[s + 4] << 24) | (src[s + 5] << 16) | (src[s + 6] << 8) | src[s + 7]) ^ rk[1]
    var s2 = ((src[s + 8] << 24) | (src[s + 9] << 16) | (src[s + 10] << 8) | src[s + 11]) ^ rk[2]
    var s3 = ((src[s + 12] << 24) | (src[s + 13] << 16) | (src[s + 14] << 8) | src[s + 15]) ^ rk[3]
    var t0
    var t1
    var t2
    var i
    for (i = 4; i < 40; i += 4) {
      t0 =
        aes_Te0[s0 >>> 24] ^
        aes_Te1[(s1 >>> 16) & 255] ^
        aes_Te2[(s2 >>> 8) & 255] ^
        aes_Te3[s3 & 255] ^
        rk[i]
      t1 =
        aes_Te0[s1 >>> 24] ^
        aes_Te1[(s2 >>> 16) & 255] ^
        aes_Te2[(s3 >>> 8) & 255] ^
        aes_Te3[s0 & 255] ^
        rk[i + 1]
      t2 =
        aes_Te0[s2 >>> 24] ^
        aes_Te1[(s3 >>> 16) & 255] ^
        aes_Te2[(s0 >>> 8) & 255] ^
        aes_Te3[s1 & 255] ^
        rk[i + 2]
      s3 =
        aes_Te0[s3 >>> 24] ^
        aes_Te1[(s0 >>> 16) & 255] ^
        aes_Te2[(s1 >>> 8) & 255] ^
        aes_Te3[s2 & 255] ^
        rk[i + 3]
      s0 = t0
      s1 = t1
      s2 = t2
    }
    t0 = rk[40]
    dst[d] = aes_Te4[s0 >>> 24] ^ (t0 >>> 24)
    dst[d + 1] = aes_Te4[(s1 >>> 16) & 255] ^ (t0 >>> 16)
    dst[d + 2] = aes_Te4[(s2 >>> 8) & 255] ^ (t0 >>> 8)
    dst[d + 3] = aes_Te4[s3 & 255] ^ t0
    t0 = rk[41]
    dst[d + 4] = aes_Te4[s1 >>> 24] ^ (t0 >>> 24)
    dst[d + 5] = aes_Te4[(s2 >>> 16) & 255] ^ (t0 >>> 16)
    dst[d + 6] = aes_Te4[(s3 >>> 8) & 255] ^ (t0 >>> 8)
    dst[d + 7] = aes_Te4[s0 & 255] ^ t0
    t0 = rk[42]
    dst[d + 8] = aes_Te4[s2 >>> 24] ^ (t0 >>> 24)
    dst[d + 9] = aes_Te4[(s3 >>> 16) & 255] ^ (t0 >>> 16)
    dst[d + 10] = aes_Te4[(s0 >>> 8) & 255] ^ (t0 >>> 8)
    dst[d + 11] = aes_Te4[s1 & 255] ^ t0
    t0 = rk[43]
    dst[d + 12] = aes_Te4[s3 >>> 24] ^ (t0 >>> 24)
    dst[d + 13] = aes_Te4[(s0 >>> 16) & 255] ^ (t0 >>> 16)
    dst[d + 14] = aes_Te4[(s1 >>> 8) & 255] ^ (t0 >>> 8)
    dst[d + 15] = aes_Te4[s2 & 255] ^ t0
  }

  function rijndaelDecrypt(rk, src, s, dst, d) {
    var s0 = ((src[s] << 24) | (src[s + 1] << 16) | (src[s + 2] << 8) | src[s + 3]) ^ rk[0]
    var s1 = ((src[s + 4] << 24) | (src[s + 5] << 16) | (src[s + 6] << 8) | src[s + 7]) ^ rk[1]
    var s2 = ((src[s + 8] << 24) | (src[s + 9] << 16) | (src[s + 10] << 8) | src[s + 11]) ^ rk[2]
    var s3 = ((src[s + 12] << 24) | (src[s + 13] << 16) | (src[s + 14] << 8) | src[s + 15]) ^ rk[3]
    var t0
    var t1
    var t2
    var i
    for (i = 4; i < 40; i += 4) {
      t0 =
        aes_Td0[s0 >>> 24] ^
        aes_Td1[(s3 >>> 16) & 255] ^
        aes_Td2[(s2 >>> 8) & 255] ^
        aes_Td3[s1 & 255] ^
        rk[i]
      t1 =
        aes_Td0[s1 >>> 24] ^
        aes_Td1[(s0 >>> 16) & 255] ^
        aes_Td2[(s3 >>> 8) & 255] ^
        aes_Td3[s2 & 255] ^
        rk[i + 1]
      t2 =
        aes_Td0[s2 >>> 24] ^
        aes_Td1[(s1 >>> 16) & 255] ^
        aes_Td2[(s0 >>> 8) & 255] ^
        aes_Td3[s3 & 255] ^
        rk[i + 2]
      s3 =
        aes_Td0[s3 >>> 24] ^
        aes_Td1[(s2 >>> 16) & 255] ^
        aes_Td2[(s1 >>> 8) & 255] ^
        aes_Td3[s0 & 255] ^
        rk[i + 3]
      s0 = t0
      s1 = t1
      s2 = t2
    }
    t0 = rk[40]
    dst[d] = aes_Td4[s0 >>> 24] ^ (t0 >>> 24)
    dst[d + 1] = aes_Td4[(s3 >>> 16) & 255] ^ (t0 >>> 16)
    dst[d + 2] = aes_Td4[(s2 >>> 8) & 255] ^ (t0 >>> 8)
    dst[d + 3] = aes_Td4[s1 & 255] ^ t0
    t0 = rk[41]
    dst[d + 4] = aes_Td4[s1 >>> 24] ^ (t0 >>> 24)
    dst[d + 5] = aes_Td4[(s0 >>> 16) & 255] ^ (t0 >>> 16)
    dst[d + 6] = aes_Td4[(s3 >>> 8) & 255] ^ (t0 >>> 8)
    dst[d + 7] = aes_Td4[s2 & 255] ^ t0
    t0 = rk[42]
    dst[d + 8] = aes_Td4[s2 >>> 24] ^ (t0 >>> 24)
    dst[d + 9] = aes_Td4[(s1 >>> 16) & 255] ^ (t0 >>> 16)
    dst[d + 10] = aes_Td4[(s0 >>> 8) & 255] ^ (t0 >>> 8)
    dst[d + 11] = aes_Td4[s3 & 255] ^ t0
    t0 = rk[43]
    dst[d + 12] = aes_Td4[s3 >>> 24] ^ (t0 >>> 24)
    dst[d + 13] = aes_Td4[(s2 >>> 16) & 255] ^ (t0 >>> 16)
    dst[d + 14] = aes_Td4[(s1 >>> 8) & 255] ^ (t0 >>> 8)
    dst[d + 15] = aes_Td4[s0 & 255] ^ t0
  }

  function AES_set_key(ctx, key) {
    rijndaelKeySetupEnc(ctx.ek, key)
    rijndaelKeySetupDec(ctx.dk, ctx.ek)
    return 0
  }

  // One block of 16 bytes. src and dst may be the same.
  function AES_decrypt(ctx, src, dst) {
    rijndaelDecrypt(ctx.dk, src, 0, dst, 0)
  }

  function AES_encrypt(ctx, src, dst) {
    rijndaelEncrypt(ctx.ek, src, 0, dst, 0)
  }

  // CBC with an IV of zeros. dst may be src, or start before it in the same
  // memory (KIRK works that way).
  function AES_cbc_encrypt(ctx, src, dst, size) {
    var b = aes_block
    var i
    var j
    for (j = 0; j < 16; j++) {
      b[j] = 0
    }
    for (i = 0; i < size; i += 16) {
      for (j = 0; j < 16; j++) {
        b[j] ^= src[i + j]
      }
      rijndaelEncrypt(ctx.ek, b, 0, b, 0)
      for (j = 0; j < 16; j++) {
        dst[i + j] = b[j]
      }
    }
  }

  function AES_cbc_decrypt(ctx, src, dst, size) {
    var rk = ctx.dk
    var p0 = 0
    var p1 = 0
    var p2 = 0
    var p3 = 0
    var c0
    var c1
    var c2
    var c3
    var i = 0
    do {
      c0 = src[i] | (src[i + 1] << 8) | (src[i + 2] << 16) | (src[i + 3] << 24)
      c1 = src[i + 4] | (src[i + 5] << 8) | (src[i + 6] << 16) | (src[i + 7] << 24)
      c2 = src[i + 8] | (src[i + 9] << 8) | (src[i + 10] << 16) | (src[i + 11] << 24)
      c3 = src[i + 12] | (src[i + 13] << 8) | (src[i + 14] << 16) | (src[i + 15] << 24)
      rijndaelDecrypt(rk, src, i, dst, i)
      if (i !== 0) {
        dst[i] ^= p0
        dst[i + 1] ^= p0 >> 8
        dst[i + 2] ^= p0 >> 16
        dst[i + 3] ^= p0 >> 24
        dst[i + 4] ^= p1
        dst[i + 5] ^= p1 >> 8
        dst[i + 6] ^= p1 >> 16
        dst[i + 7] ^= p1 >> 24
        dst[i + 8] ^= p2
        dst[i + 9] ^= p2 >> 8
        dst[i + 10] ^= p2 >> 16
        dst[i + 11] ^= p2 >> 24
        dst[i + 12] ^= p3
        dst[i + 13] ^= p3 >> 8
        dst[i + 14] ^= p3 >> 16
        dst[i + 15] ^= p3 >> 24
      }
      p0 = c0
      p1 = c1
      p2 = c2
      p3 = c3
      i += 16
    } while (i < size)
  }

  // in shifted left one bit, with the reduction of the field: K1 and K2.
  function aes_subkey(input, output) {
    var carry = input[0] & 0x80 ? 0x87 : 0
    var i
    for (i = 0; i < 15; i++) {
      output[i] = (input[i] << 1) | (input[i + 1] >> 7)
    }
    output[15] = (input[15] << 1) ^ carry
  }

  function generate_subkey(ctx, K1, K2) {
    var L = new Uint8Array(16)
    AES_encrypt(ctx, L, L)
    aes_subkey(L, K1)
    aes_subkey(K1, K2)
  }

  function AES_CMAC(ctx, input, length, mac) {
    var X = new Uint8Array(16)
    var K1 = new Uint8Array(16)
    var K2 = new Uint8Array(16)
    var n = (length + 15) >> 4
    var last
    var rest
    var i
    var j
    generate_subkey(ctx, K1, K2)
    if (n === 0) {
      n = 1
    }
    last = (n - 1) * 16
    for (i = 0; i < last; i += 16) {
      for (j = 0; j < 16; j++) {
        X[j] ^= input[i + j]
      }
      rijndaelEncrypt(ctx.ek, X, 0, X, 0)
    }
    rest = length - last
    if (rest === 16) {
      for (j = 0; j < 16; j++) {
        X[j] ^= input[last + j] ^ K1[j]
      }
    } else {
      for (j = 0; j < 16; j++) {
        X[j] ^= (j < rest ? input[last + j] : j === rest ? 0x80 : 0) ^ K2[j]
      }
    }
    AES_encrypt(ctx, X, mac)
  }

  // ---- Common/Crypto/sha1.cpp ----
  // JS: it also takes the place of the SHA1.c of libkirk (SHAInit...).

  var sha1_W = new Int32Array(80)

  function sha1_context() {
    this.total = new Uint32Array(2)
    this.state = new Int32Array(5)
    this.buffer = new Uint8Array(64)
  }

  function sha1_starts(ctx) {
    ctx.total[0] = 0
    ctx.total[1] = 0
    ctx.state[0] = 0x67452301
    ctx.state[1] = 0xefcdab89
    ctx.state[2] = 0x98badcfe
    ctx.state[3] = 0x10325476
    ctx.state[4] = 0xc3d2e1f0
  }

  function sha1_process(ctx, data, o) {
    var W = sha1_W
    var h = ctx.state
    var a = h[0]
    var b = h[1]
    var c = h[2]
    var d = h[3]
    var e = h[4]
    var i
    var t
    for (i = 0; i < 16; i++, o += 4) {
      W[i] = (data[o] << 24) | (data[o + 1] << 16) | (data[o + 2] << 8) | data[o + 3]
    }
    for (; i < 80; i++) {
      t = W[i - 3] ^ W[i - 8] ^ W[i - 14] ^ W[i - 16]
      W[i] = (t << 1) | (t >>> 31)
    }
    for (i = 0; i < 20; i++) {
      t = (((a << 5) | (a >>> 27)) + (d ^ (b & (c ^ d))) + e + 0x5a827999 + W[i]) | 0
      e = d
      d = c
      c = (b << 30) | (b >>> 2)
      b = a
      a = t
    }
    for (; i < 40; i++) {
      t = (((a << 5) | (a >>> 27)) + (b ^ c ^ d) + e + 0x6ed9eba1 + W[i]) | 0
      e = d
      d = c
      c = (b << 30) | (b >>> 2)
      b = a
      a = t
    }
    for (; i < 60; i++) {
      t = (((a << 5) | (a >>> 27)) + ((b & c) | (d & (b | c))) + e + 0x8f1bbcdc + W[i]) | 0
      e = d
      d = c
      c = (b << 30) | (b >>> 2)
      b = a
      a = t
    }
    for (; i < 80; i++) {
      t = (((a << 5) | (a >>> 27)) + (b ^ c ^ d) + e + 0xca62c1d6 + W[i]) | 0
      e = d
      d = c
      c = (b << 30) | (b >>> 2)
      b = a
      a = t
    }
    h[0] += a
    h[1] += b
    h[2] += c
    h[3] += d
    h[4] += e
  }

  // The part that MD5, SHA-1 and SHA-256 share: process(ctx, data, offset)
  // takes blocks of 64 bytes.
  function hash_update(ctx, input, ilen, process) {
    var left
    var fill
    var pos = 0
    if (ilen <= 0) {
      return
    }
    left = ctx.total[0] & 0x3f
    fill = 64 - left
    ctx.total[0] += ilen
    if (ctx.total[0] < ilen) {
      ctx.total[1]++
    }
    if (left && ilen >= fill) {
      while (left < 64) {
        ctx.buffer[left++] = input[pos++]
      }
      process(ctx, ctx.buffer, 0)
      left = 0
    }
    while (ilen - pos >= 64) {
      process(ctx, input, pos)
      pos += 64
    }
    while (pos < ilen) {
      ctx.buffer[left++] = input[pos++]
    }
  }

  // The padding: 0x80, zeros and the length in bits.
  function hash_pad(ctx, process, bigEndian) {
    var last = ctx.total[0] & 0x3f
    var tail = new Uint8Array((last < 56 ? 56 - last : 120 - last) + 8)
    var high = (ctx.total[0] >>> 29) | (ctx.total[1] << 3)
    var low = ctx.total[0] << 3
    var o = tail.length - 8
    var i
    tail[0] = 0x80
    for (i = 0; i < 4; i++) {
      if (bigEndian) {
        tail[o + i] = high >>> (24 - i * 8)
        tail[o + 4 + i] = low >>> (24 - i * 8)
      } else {
        tail[o + i] = low >>> (i * 8)
        tail[o + 4 + i] = high >>> (i * 8)
      }
    }
    // In two goes, as the C++: the total of a context ends up the same.
    hash_update(ctx, tail, o, process)
    hash_update(ctx, tail.subarray(o), 8, process)
  }

  function hash_putBE(state, output) {
    var i
    for (i = 0; i < state.length * 4; i++) {
      output[i] = state[i >> 2] >>> (24 - (i & 3) * 8)
    }
  }

  function sha1_update(ctx, input, ilen) {
    hash_update(ctx, input, ilen, sha1_process)
  }

  function sha1_finish(ctx, output) {
    hash_pad(ctx, sha1_process, true)
    hash_putBE(ctx.state, output)
  }

  // output = SHA-1(input buffer)
  function sha1(input, ilen, output) {
    var ctx = new sha1_context()
    sha1_starts(ctx)
    sha1_update(ctx, input, ilen)
    sha1_finish(ctx, output)
  }

  // ---- bn.c ----
  //
  // Arithmetic modulo an odd number below 2^160 (both KIRK curves' p and N),
  // least significant word first. Montgomery form uses R = 2^160.
  // JS: in words of 16 bits, so that a product and two carries fit in 32.

  var BN_WORDS = 10
  var bn_t = new Int32Array(BN_WORDS + 2)
  var bn_one = new Int32Array(BN_WORDS)
  bn_one[0] = 1

  function bn_mod() {
    this.m = new Int32Array(BN_WORDS)
    this.minv = 0 // -m^-1 mod 2^16
    this.rr = new Int32Array(BN_WORDS) // R^2 mod m
    this.one = new Int32Array(BN_WORDS) // R mod m, 1 in Montgomery form
  }

  // Big endian bytes, as KIRK has them. Inputs of more than 20 bytes have zeros
  // on top.
  function bn_from_bytes(d, b, n) {
    var i
    for (i = 0; i < BN_WORDS; i++) {
      d[i] = 0
    }
    for (i = 0; i < n && i < BN_WORDS * 2; i++) {
      d[i >> 1] |= b[n - 1 - i] << (8 * (i & 1))
    }
  }

  function bn_to_bytes(b, a, n) {
    var i
    for (i = 0; i < n; i++) {
      b[n - 1 - i] = i < BN_WORDS * 2 ? a[i >> 1] >> (8 * (i & 1)) : 0
    }
  }

  function bn_is_zero(a) {
    var x = 0
    var i
    for (i = 0; i < BN_WORDS; i++) {
      x |= a[i]
    }
    return x === 0
  }

  function bn_compare(a, b) {
    var i
    for (i = BN_WORDS - 1; i >= 0; i--) {
      if (a[i] !== b[i]) {
        return a[i] < b[i] ? -1 : 1
      }
    }
    return 0
  }

  function bn_equal(a, b) {
    return bn_compare(a, b) === 0
  }

  // d = a + b, returning the carry out.
  function bn_add_1(d, a, b) {
    var c = 0
    var i
    for (i = 0; i < BN_WORDS; i++) {
      c += a[i] + b[i]
      d[i] = c & 0xffff
      c >>= 16
    }
    return c
  }

  // d = a - b, returning the borrow out.
  function bn_sub_1(d, a, b) {
    var c = 0
    var i
    for (i = 0; i < BN_WORDS; i++) {
      c = a[i] - b[i] - c
      d[i] = c & 0xffff
      c = (c >> 16) & 1
    }
    return c
  }

  // Subtracts m once if a >= m, so takes anything below 2m to below m.
  function bn_reduce(d, M) {
    if (bn_compare(d, M.m) >= 0) {
      bn_sub_1(d, d, M.m)
    }
  }

  // These want their inputs below m.
  function bn_add(d, a, b, M) {
    if (bn_add_1(d, a, b) || bn_compare(d, M.m) >= 0) {
      bn_sub_1(d, d, M.m)
    }
  }

  function bn_sub(d, a, b, M) {
    if (bn_sub_1(d, a, b)) {
      bn_add_1(d, d, M.m)
    }
  }

  function bn_mon_mul(d, a, b, M) {
    // Coarsely integrated operand scanning: t stays below 2m after each step.
    var t = bn_t
    var m = M.m
    var minv = M.minv
    var i
    var j
    var c
    var s
    var q
    var bi
    for (i = 0; i < BN_WORDS + 2; i++) {
      t[i] = 0
    }
    for (i = 0; i < BN_WORDS; i++) {
      bi = b[i]
      c = 0
      for (j = 0; j < BN_WORDS; j++) {
        s = a[j] * bi + t[j] + c
        t[j] = s & 0xffff
        c = s >>> 16
      }
      s = t[BN_WORDS] + c
      t[BN_WORDS] = s & 0xffff
      t[BN_WORDS + 1] = s >>> 16

      q = (t[0] * minv) & 0xffff
      c = (q * m[0] + t[0]) >>> 16
      for (j = 1; j < BN_WORDS; j++) {
        s = q * m[j] + t[j] + c
        t[j - 1] = s & 0xffff
        c = s >>> 16
      }
      s = t[BN_WORDS] + c
      t[BN_WORDS - 1] = s & 0xffff
      t[BN_WORDS] = t[BN_WORDS + 1] + (s >>> 16)
    }
    if (t[BN_WORDS] || bn_compare(t, m) >= 0) {
      bn_sub_1(t, t, m)
    }
    for (i = 0; i < BN_WORDS; i++) {
      d[i] = t[i]
    }
  }

  function bn_to_mon(d, a, M) {
    bn_mon_mul(d, a, M.rr, M)
  }

  function bn_from_mon(d, a, M) {
    bn_mon_mul(d, a, bn_one, M)
  }

  function bn_mod_init(M, m, n) {
    var x
    var i
    bn_from_bytes(M.m, m, n)
    // Newton's iteration for m^-1 mod 2^16, each step doubling the correct low
    // bits (m is odd, so m itself is right to 3).
    x = M.m[0]
    for (i = 0; i < 3; i++) {
      x = (x * ((2 - ((M.m[0] * x) & 0xffff)) & 0xffff)) & 0xffff
    }
    M.minv = -x & 0xffff
    // R mod m and R^2 mod m by doubling 1, 160 and 320 times.
    M.one.set(bn_one)
    for (i = 0; i < 16 * BN_WORDS; i++) {
      bn_add(M.one, M.one, M.one, M)
    }
    M.rr.set(M.one)
    for (i = 0; i < 16 * BN_WORDS; i++) {
      bn_add(M.rr, M.rr, M.rr, M)
    }
  }

  // Fermat: a^(m-2), so m has to be prime. Montgomery form in and out. The
  // inverse of 0 comes out as 0.
  function bn_mon_inv(d, a, M) {
    var two = new Int32Array(BN_WORDS)
    var e = new Int32Array(BN_WORDS)
    var t = new Int32Array(M.one)
    var i
    two[0] = 2
    bn_sub_1(e, M.m, two)
    for (i = 16 * BN_WORDS - 1; i >= 0; i--) {
      bn_mon_mul(t, t, t, M)
      if ((e[i >> 4] >> (i & 15)) & 1) {
        bn_mon_mul(t, t, a, M)
      }
    }
    d.set(t)
  }

  // ---- ec.c ----
  //
  // Points in Jacobian coordinates, field elements in Montgomery form. z == 0 is
  // the point at infinity.

  function ec_point() {
    this.x = new Int32Array(BN_WORDS)
    this.y = new Int32Array(BN_WORDS)
    this.z = new Int32Array(BN_WORDS)
  }

  var ec_p = new bn_mod()
  var ec_N = new bn_mod()
  var ec_a = new Int32Array(BN_WORDS) // mon
  var ec_G = new ec_point()
  var ec_Q = new ec_point()
  var ec_k = new Int32Array(BN_WORDS)

  function elt_add(d, a, b) {
    bn_add(d, a, b, ec_p)
  }

  function elt_sub(d, a, b) {
    bn_sub(d, a, b, ec_p)
  }

  function elt_mul(d, a, b) {
    bn_mon_mul(d, a, b, ec_p)
  }

  function point_zero(p) {
    fillArray(p.x, 0)
    fillArray(p.y, 0)
    fillArray(p.z, 0)
  }

  function point_copy(d, p) {
    d.x.set(p.x)
    d.y.set(p.y)
    d.z.set(p.z)
  }

  // From 40 big endian bytes, x then y. (0, 0) stands for the point at infinity.
  function point_from_bytes(p, b) {
    var x = new Int32Array(BN_WORDS)
    var y = new Int32Array(BN_WORDS)
    bn_from_bytes(x, b, 20)
    bn_from_bytes(y, b.subarray(20), 20)
    if (bn_is_zero(x) && bn_is_zero(y)) {
      point_zero(p)
      return
    }
    bn_to_mon(p.x, x, ec_p)
    bn_to_mon(p.y, y, ec_p)
    p.z.set(ec_p.one)
  }

  // To affine x and y, out of Montgomery form. Infinity comes out as (0, 0).
  function point_to_affine(x, y, p) {
    var zi = new Int32Array(BN_WORDS)
    var zi2 = new Int32Array(BN_WORDS)
    var t = new Int32Array(BN_WORDS)
    if (bn_is_zero(p.z)) {
      fillArray(x, 0)
      fillArray(y, 0)
      return
    }
    bn_mon_inv(zi, p.z, ec_p)
    elt_mul(zi2, zi, zi)
    elt_mul(t, p.x, zi2)
    bn_from_mon(x, t, ec_p)
    elt_mul(t, p.y, zi2)
    elt_mul(t, t, zi)
    bn_from_mon(y, t, ec_p)
  }

  function point_to_bytes(b, p) {
    var x = new Int32Array(BN_WORDS)
    var y = new Int32Array(BN_WORDS)
    point_to_affine(x, y, p)
    bn_to_bytes(b, x, 20)
    bn_to_bytes(b.subarray(20), y, 20)
  }

  var ec_t0 = new Int32Array(BN_WORDS)
  var ec_t1 = new Int32Array(BN_WORDS)
  var ec_t2 = new Int32Array(BN_WORDS)
  var ec_t3 = new Int32Array(BN_WORDS)
  var ec_t4 = new Int32Array(BN_WORDS)
  var ec_t5 = new Int32Array(BN_WORDS)
  var ec_t6 = new Int32Array(BN_WORDS)
  var ec_t7 = new Int32Array(BN_WORDS)
  var ec_t8 = new Int32Array(BN_WORDS)
  var ec_t9 = new Int32Array(BN_WORDS)
  var ec_t10 = new Int32Array(BN_WORDS)
  var ec_t11 = new Int32Array(BN_WORDS)
  var ec_t12 = new Int32Array(BN_WORDS)

  // dbl-2007-bl, for any a. r may be p.
  function point_double(r, p) {
    var xx = ec_t0
    var yy = ec_t1
    var yyyy = ec_t2
    var zz = ec_t3
    var s = ec_t4
    var m = ec_t5
    var t = ec_t6
    var z3 = ec_t7
    if (bn_is_zero(p.z) || bn_is_zero(p.y)) {
      point_zero(r)
      return
    }
    elt_mul(xx, p.x, p.x)
    elt_mul(yy, p.y, p.y)
    elt_mul(yyyy, yy, yy)
    elt_mul(zz, p.z, p.z)

    elt_mul(s, p.x, yy)
    elt_add(s, s, s)
    elt_add(s, s, s) // s = 4*x*y^2

    elt_mul(t, zz, zz)
    elt_mul(t, t, ec_a)
    elt_add(m, xx, xx)
    elt_add(m, m, xx)
    elt_add(m, m, t) // m = 3*x^2 + a*z^4

    elt_add(z3, p.y, p.y)
    elt_mul(z3, z3, p.z) // z3 = 2*y*z

    elt_mul(r.x, m, m)
    elt_sub(r.x, r.x, s)
    elt_sub(r.x, r.x, s) // x3 = m^2 - 2*s

    elt_sub(t, s, r.x)
    elt_mul(t, m, t)
    elt_add(yyyy, yyyy, yyyy)
    elt_add(yyyy, yyyy, yyyy)
    elt_add(yyyy, yyyy, yyyy)
    elt_sub(r.y, t, yyyy) // y3 = m*(s - x3) - 8*y^4

    r.z.set(z3)
  }

  // add-2007-bl without the doubling-friendly tweaks. r may be p or q.
  function point_add(r, p, q) {
    var z1z1 = ec_t0
    var z2z2 = ec_t1
    var u1 = ec_t2
    var u2 = ec_t3
    var s1 = ec_t4
    var s2 = ec_t5
    var h = ec_t6
    var rr = ec_t7
    var hh = ec_t8
    var hhh = ec_t9
    var v = ec_t10
    var t = ec_t11
    var z3 = ec_t12
    if (bn_is_zero(p.z)) {
      point_copy(r, q)
      return
    }
    if (bn_is_zero(q.z)) {
      point_copy(r, p)
      return
    }
    elt_mul(z1z1, p.z, p.z)
    elt_mul(z2z2, q.z, q.z)
    elt_mul(u1, p.x, z2z2)
    elt_mul(u2, q.x, z1z1)
    elt_mul(s1, p.y, q.z)
    elt_mul(s1, s1, z2z2)
    elt_mul(s2, q.y, p.z)
    elt_mul(s2, s2, z1z1)

    elt_sub(h, u2, u1)
    elt_sub(rr, s2, s1)
    if (bn_is_zero(h)) {
      if (bn_is_zero(rr)) {
        point_double(r, p)
      } else {
        point_zero(r)
      }
      return
    }
    elt_mul(hh, h, h)
    elt_mul(hhh, h, hh)
    elt_mul(v, u1, hh)

    elt_mul(z3, p.z, q.z)
    elt_mul(z3, z3, h) // z3 = z1*z2*h

    elt_mul(r.x, rr, rr)
    elt_sub(r.x, r.x, hhh)
    elt_sub(r.x, r.x, v)
    elt_sub(r.x, r.x, v) // x3 = r^2 - h^3 - 2*v

    elt_sub(t, v, r.x)
    elt_mul(t, rr, t)
    elt_mul(s1, s1, hhh)
    elt_sub(r.y, t, s1) // y3 = r*(v - x3) - s1*h^3

    r.z.set(z3)
  }

  // d = a*b, a being n big endian bytes.
  function point_mul(d, a, n, b) {
    var r = new ec_point()
    var i
    var mask
    for (i = 0; i < n; i++) {
      for (mask = 0x80; mask !== 0; mask >>= 1) {
        point_double(r, r)
        if (a[i] & mask) {
          point_add(r, r, b)
        }
      }
    }
    point_copy(d, r)
  }

  // d = a*p + b*q, a and b being n big endian bytes, sharing the doublings
  // (Shamir's trick).
  function point_mul2(d, a, p, b, q, n) {
    var r = new ec_point()
    var pq = new ec_point()
    var i
    var mask
    var bits
    point_add(pq, p, q)
    for (i = 0; i < n; i++) {
      for (mask = 0x80; mask !== 0; mask >>= 1) {
        bits = (a[i] & mask ? 1 : 0) | (b[i] & mask ? 2 : 0)
        point_double(r, r)
        if (bits !== 0) {
          point_add(r, r, bits === 1 ? p : bits === 2 ? q : pq)
        }
      }
    }
    point_copy(d, r)
  }

  function generate_ecdsa(kirk, outR, outS, k, hash) {
    var m = new Uint8Array(20)
    var e = new Int32Array(BN_WORDS)
    var mm = new Int32Array(BN_WORDS)
    var minv = new Int32Array(BN_WORDS)
    var Rx = new Int32Array(BN_WORDS)
    var S = new Int32Array(BN_WORDS)
    var t = new Int32Array(BN_WORDS)
    var mG = new ec_point()

    bn_from_bytes(e, hash, 20)
    bn_reduce(e, ec_N)
    kirk_CMD14(kirk, m, 20)

    // R = (mG).x
    point_mul(mG, m, 20, ec_G)
    point_to_affine(Rx, t, mG)
    bn_reduce(Rx, ec_N)

    // S = m**-1*(e + Rk) (mod N). A Montgomery product of a plain number and a
    // Montgomery-form one comes out plain.
    bn_from_bytes(mm, m, 20)
    bn_reduce(mm, ec_N)
    bn_to_mon(mm, mm, ec_N)
    bn_mon_inv(minv, mm, ec_N)

    bn_to_mon(t, k, ec_N)
    bn_mon_mul(S, Rx, t, ec_N)
    bn_add(S, S, e, ec_N)
    bn_mon_mul(S, S, minv, ec_N)

    bn_to_bytes(outR, Rx, 20)
    bn_to_bytes(outS, S, 20)
  }

  function check_ecdsa(Q, inR, inS, hash) {
    var e = new Int32Array(BN_WORDS)
    var Rx = new Int32Array(BN_WORDS)
    var S = new Int32Array(BN_WORDS)
    var Sinv = new Int32Array(BN_WORDS)
    var w = new Int32Array(BN_WORDS)
    var x = new Int32Array(BN_WORDS)
    var y = new Int32Array(BN_WORDS)
    var w1 = new Uint8Array(20)
    var w2 = new Uint8Array(20)
    var r = new ec_point()

    bn_from_bytes(e, hash, 20)
    bn_reduce(e, ec_N)
    bn_from_bytes(Rx, inR, 20)
    bn_reduce(Rx, ec_N)
    bn_from_bytes(S, inS, 20)
    bn_reduce(S, ec_N)

    // Sinv = 1/S, then w1 = e/S and w2 = R/S, plain.
    bn_to_mon(S, S, ec_N)
    bn_mon_inv(Sinv, S, ec_N)
    bn_mon_mul(w, e, Sinv, ec_N)
    bn_to_bytes(w1, w, 20)
    bn_mon_mul(w, Rx, Sinv, ec_N)
    bn_to_bytes(w2, w, 20)

    // r = w1*G + w2*Q
    point_mul2(r, w1, ec_G, w2, Q, 20)
    point_to_affine(x, y, r)
    bn_reduce(x, ec_N)
    return bn_equal(x, Rx)
  }

  // k is replaced with k*2^168 mod N, and that is what the public key is for.
  // Command 0xC hands it out as the private key.
  function ec_priv_to_pub(k, Q) {
    var kk = new Int32Array(BN_WORDS)
    var p = new ec_point()
    var i
    bn_from_bytes(kk, k, 21)
    bn_reduce(kk, ec_N)
    bn_to_mon(kk, kk, ec_N)
    for (i = 0; i < 8; i++) {
      bn_add(kk, kk, kk, ec_N)
    }
    bn_to_bytes(k, kk, 21)
    point_mul(p, k, 21, ec_G)
    point_to_bytes(Q, p)
  }

  function ec_pub_mult(k, Q) {
    var p = new ec_point()
    point_mul(p, k, 21, ec_Q)
    point_to_bytes(Q, p)
  }

  function ecdsa_set_curve(p, a, N, Gx, Gy) {
    var t = new Int32Array(BN_WORDS)
    var G = new Uint8Array(40)
    bn_mod_init(ec_p, p, 20)
    bn_mod_init(ec_N, N, 21)
    bn_from_bytes(t, a, 20)
    bn_to_mon(ec_a, t, ec_p)
    G.set(Gx)
    G.set(Gy, 20)
    point_from_bytes(ec_G, G)
  }

  function ecdsa_set_pub(Q) {
    point_from_bytes(ec_Q, Q)
  }

  function ecdsa_set_priv(ink) {
    bn_from_bytes(ec_k, ink, 20)
    bn_reduce(ec_k, ec_N)
  }

  function ecdsa_verify(hash, r, s) {
    return check_ecdsa(ec_Q, r, s, hash)
  }

  function ecdsa_sign(kirk, hash, r, s) {
    generate_ecdsa(kirk, r, s, ec_k, hash)
  }

  // ---- kirk_engine.c ----

  var kirk_keyvault = [
    "2c92e5902b86c106b72eea6cd4ec7248", "058dc80b33a5bf9d5698fae0d3715e1f",
    "b813c35ec64441e3dc3c16f5b45e6484", "9802c4e6ec9e9e2ffc634ce42fbb4668",
    "99244cd258f51bcbb0619ca73830075f", "0225d7ba63ecb94a9d237601b3f6ac17",
    "6099f28170560e5f747cb520c0cdc23c", "76368b438f77d87efe5fb6115939885c",
    "14a115eb434a1ba4905e03b617a15c04", "e65803d9a71aa87f059d229daf5453d0",
    "ba3480b428a7ca5f216412f70fbb7323", "72ad35ac9ac3130a778cb19d88550b0c",
    "8485c848750843bc9b9aeca79c7f6018", "b5b16ede23a97b0ea17cdba2dcdec46e",
    "c871fdb3bcc5d2f2e2d7729ddf826882", "0abb336c96d4cdd8cb5f4be0badb9e03",
    "32295bd5eaf7a34216c88e48ff50d371", "46f25e8e4d2aa540730bc46e47ee6f0a",
    "5dc71139d01938bc027fdddcb0837d9d", "51dd65f071a4e5ea6aaf12194129b8f4",
    "03763c6865c69b0ffe8fd8eea43616a0", "7d50b85caf6769f0e54aa8098b0ebe1c",
    "72684b32ac3b332f2a7afc9e14d56f6b", "201d31964ad99fbf32d5d61c491bd9fc",
    "f8d84463d610d12a448e9690a6bb0bad", "5cd4057fa13060440ad9b6745f244f4e",
    "f48ad678599c22c1d411933df845b893", "cae7d287a2ecc1cd94542b5e1d9488b2",
    "de26d37a39956c2ad8c3a6af21ebb301", "7cb68b4da38d1dd932679ca99ffb2852",
    "a0b556b469ab368f36dec9092ecb41b1", "939de19b725feee2452abc1706d14769",
    "a4a4e621382ef1af7b177ae842ad0031", "c37f13e8cf84db34747bc3a0f19d3a73",
    "2bf7838ad898e95fa5f901da61fe35bb", "c704621e714a66ea62e04b203db8c2e5",
    "c933859aab00cdce4d8b8e9f3de6c00f", "1842561f2b5f34e3513eb78977431a65",
    "dcb0a0065a50a14e59ac973f1758a3a3", "c4dbae83e29cf254a3dd374e807bf425",
    "bfaeeb498265c57c64b8c17e19064409", "797cecc3b3ee0ac03bd8e6c1e0a8b1a4",
    "7534fe0bd6d0c28d68d4e02ae7d5d155", "fab35326974f4edfe4c3a814c32f0f88",
    "ec97b386b433c6bf4e539d95ebb979e4", "b320a204cf480629b5dd8efc98d4177b",
    "5dfc0d4f2c39da684a3374ed4958a73a", "d75a5422ced9a3d62b557d8de8bec7ec",
    "6b4aee4345ae7007cf8dcf4e4ae93cfa", "2b522f664c2d114cfe61318c56784ea6",
    "3aa34e44c66faf7bfae55327efcfcc24", "2b5c78bfc38e499d41c33c5c7b2796ce",
    "f37eead2c0c8231da99bfa495db7081b", "708d4e6fd1f66f1d1e1fcb02f9b39926",
    "0f6716e180699c51fcc7ad6e4fb846c9", "560a494a844c8ed982ee0b6dc57d208d",
    "12468d7e1c42209bba5426835eb03303", "c43bb6d653ee67493ea95fbc0ced6f8a",
    "2cc3cf8c2878a5a663e2af2d715e86ba", "833da70ced6a2012d196e6fe5c4d37c5",
    "c743d06742ee90b8ca75503520adbcce", "8ae3663f8d9e82a1ede68c9ce8256daa",
    "7fc96f0bb1485ca55dd364b77af5e4ea", "91b765788bcb8bd402ed553a6662d0ad",
    "2824f9101b8d0f7b6eb263b5b55b2ebb", "30e2575de0a249cee8cf2b5e4d9f52c7",
    "5ee50439623202fa85393f72bb77fd1a", "f88174b1bde9bfdd45e2f55589cf46ab",
    "7df49265e3fad678d6fe78adbb3dfb63", "747fd62dc7a1ca96e27aceffaa723ff7",
    "1e58ebd065bbf168c5bdf746ba7be100", "24347daf5e4b35727a52276ba05474db",
    "09b1c705c35f536677c0eb3677df8307", "ccbe615c05a20033378e5964a7dd703d",
    "0d4750bbfcb0028130e184dea8d48413", "0cfd679af9b4724fd78dd6e99642288b",
    "7ad31a8b4befc2c2b39901a9fe76b987", "be787817c7f16f1ae0ef3bde4cc2d786",
    "7cd8b891910a4314d0533dd84c45be16", "32722c8807cf357d4a2f511944ae68da",
    "7e6bbff6f687b898eeb51b3216e46e5d", "08ea5a8349b59db53e0779b19a59a354",
    "f31281bfe69f51d164082521ffbb2261", "affe8eb13dd17ed80a61241c959256b6",
    "92cdb4c25bf2355a2309e819c9144235", "e1c65b226be1da02ba18fa21349ef96d",
    "14ec76ce97f38a0a34506c539a5c9ab4", "1c9bc490e3066481fa59fdb600bb2870",
    "43a5cacc0d6c2d3f2bd989676b3f7f57", "00effd1808a405893c38fb2572706106",
    "eeaf49e009879befaad6326a3213c429", "8d26b90f431dbb08db1ddac5b52c92ed",
    "577c3060ae6ebeae3aab1819c571680b", "115a5d20d53a8dd39cc5af410f0f186f",
    "0d4d51ab2379bf803abfb90e75fc14bf", "9993da3e7d2e5b15f252a4e66bb85a98",
    "f42830a5fb0d8d760ea671c22bde669d", "fb5feb7fc7dcdd693701979b29035c47",
    "02326ae7d396ce7f1c419dd65207ed09", "9c9b1372f8c640cf1c62f5d592ddb582",
    "03b302e85ff381b13b8daa2a90ff5e61", "bcd7f9d32facf847c0fb4d2f309abda6",
    "f55596e97faf867facb33ae69c8b6f93", "ee297093f94e445944171f8e86e170fc",
    "e434520cf088cfc8cd781b6ccf8c48c4", "c1bf66818ef953f2e1266b6f550cc9cd",
    "560fff8f3c9649144516f1bcbfcea30c", "2408dc753760a29f0554b5f243857399",
    "ddd5b56a59c55ae83b9667c75c2ae2dc", "aa686772e02d44d5cdbb6504bcd5bf4e",
    "1f17f014e777a2fe4b136b56cd7ef7e9", "c93548cf558d7503896b2eeb618ca902",
    "de34c541e7ca86e8bea7c31cece4360f", "dde5ff551b74f6f4e016d7ab22311b6a",
    "b0e93521333fd7bab4762ccb4d8008d8", "381469c4c3f91b9633638e4d5f3df029",
    "fa486ad98e6716ef6ab087f589457f2a", "321a091250148a3e963dea025932e18f",
    "4b00be29bcb02864cefd43a96fd95ced", "577dc4ff0244e28091f4ca0a7569fda8",
    "835336c61803e43e4eb30f6b6e799b7a", "5c9265fd7b596aa37a2f509d85e927f8",
    "9a39fb89df55b2601424cea6d9650a9d", "8b75be91a8c75ad2d7a594a01cbb9591",
    "95c21b8d05acf5ec5aee77812395c4d7", "b9a461643633fa5d9488e2d3281e01a2",
    "b8b084fb9f4cfaf730fe7325a2ab897d", "5f8c179fc1b21df1f6367a9cf7d3d47c",
  ]
  var kirk1_key = kirk_hex("98c940975c1d10e87fe60ea3fd03a8ba")
  var kirk16_key = kirk_hex("475e09f4a237da9befff3bc077143d8a")
  var kirk_ec_p = kirk_hex("ffffffffffffffff00000001ffffffffffffffff")
  var kirk_ec_a = kirk_hex("ffffffffffffffff00000001fffffffffffffffc")
  var kirk_ec_b2 = kirk_hex("a68bedc33418029c1d3ce33b9a321fccbb9e0f0b")
  var kirk_ec_N2 = kirk_hex("00fffffffffffffffeffffb5ae3c523e63944f2127")
  var kirk_Gx2 = kirk_hex("128ec4256487fd8fdf64e2437bc0a1f6d5afde2c")
  var kirk_Gy2 = kirk_hex("5958557eb1db001260425524dbc379d5ac5f4adf")
  var kirk_ec_b1 = kirk_hex("65d1488c0359e234adc95bd3908014bd91a525f9")
  var kirk_ec_N1 = kirk_hex("00ffffffffffffffff0001b5c617f290eae1dbad8f")
  var kirk_Gx1 = kirk_hex("2259acee15489cb096a882f0ae1cf9fd8ee5f8fa")
  var kirk_Gy1 = kirk_hex("604358456d0a1cb2908de90f27d75c82bec108c0")
  var kirk_Px1 = kirk_hex("ed9ce58234e61a53c685d64d51d0236bc3b5d4b9")
  var kirk_Py1 = kirk_hex("049df1a075c0e04fb344858b61b79b69a63d2c39")
  var random_data = kirk_hex("a72e4cb6c334df85700149fcc087c477")
  var random_key = kirk_hex("07abeff8968cf3d614e0ebb29d8b4e74")

  var KIRK_OPERATION_SUCCESS = 0
  var KIRK_NOT_ENABLED = 1
  var KIRK_INVALID_MODE = 2
  var KIRK_HEADER_HASH_INVALID = 3
  var KIRK_DATA_HASH_INVALID = 4
  var KIRK_SIG_CHECK_INVALID = 5
  var KIRK_NOT_INITIALIZED = 0xc
  var KIRK_INVALID_OPERATION = 0xd
  var KIRK_INVALID_SEED_CODE = 0xe
  var KIRK_INVALID_SIZE = 0xf
  var KIRK_DATA_SIZE_ZERO = 0x10

  // KIRK_AES128CBC_HEADER: mode 0, keyseed 0xC, data_size 0x10; 0x14 bytes.
  // KIRK_CMD1_HEADER: AES_key 0, CMAC_key 0x10, CMAC_header_hash 0x20,
  // CMAC_data_hash 0x30, mode 0x60, ecdsa_hash 0x64, data_size 0x70,
  // data_offset 0x74; 0x90 bytes. KIRK_CMD1_ECDSA_HEADER is the same with
  // header_sig_r 0x10, header_sig_s 0x24, data_sig_r 0x38, data_sig_s 0x4C.
  var KIRK_CMD1_HEADER_SIZE = 0x90
  var KIRK_AES128CBC_HEADER_SIZE = 0x14

  // Commands
  var KIRK_CMD_DECRYPT_PRIVATE = 1
  var KIRK_CMD_3 = 3
  var KIRK_CMD_ENCRYPT_IV_0 = 4
  var KIRK_CMD_ENCRYPT_IV_FUSE = 5
  var KIRK_CMD_DECRYPT_IV_0 = 7
  var KIRK_CMD_DECRYPT_IV_FUSE = 8
  var KIRK_CMD_PRIV_SIGN_CHECK = 10
  var KIRK_CMD_SHA1_HASH = 11
  var KIRK_CMD_ECDSA_GEN_KEYS = 12
  var KIRK_CMD_ECDSA_MULTIPLY_POINT = 13
  var KIRK_CMD_PRNG = 14
  var KIRK_CMD_ECDSA_SIGN = 16
  var KIRK_CMD_ECDSA_VERIFY = 17

  // "mode" in the header
  var KIRK_MODE_CMD1 = 1
  var KIRK_MODE_CMD2 = 2
  var KIRK_MODE_CMD3 = 3
  var KIRK_MODE_ENCRYPT_CBC = 4
  var KIRK_MODE_DECRYPT_CBC = 5

  function KirkState() {
    this.g_fuse90 = 0
    this.g_fuse94 = 0
    this.aes_kirk1 = new AES_ctx()
    this.PRNG_DATA = new Uint8Array(0x14)
    this.kirk_buf = new Uint8Array(0x814)
    this.is_kirk_initialized = false
  }

  function kirk1_ecdsa_verify(hash, r, s) {
    var pub = new Uint8Array(40)
    ecdsa_set_curve(kirk_ec_p, kirk_ec_a, kirk_ec_N1, kirk_Gx1, kirk_Gy1)
    pub.set(kirk_Px1)
    pub.set(kirk_Py1, 20)
    ecdsa_set_pub(pub)
    return ecdsa_verify(hash, r, s)
  }

  // JS: commands 0 and 2 (which make what 1 and 3 open) are left out: PPSSPP
  // never calls them.
  function kirk_CMD1(kirk, outbuff, inbuff, size) {
    var keys = new Uint8Array(32) // 0-15 AES key, 16-31 CMAC key
    var k1 = new AES_ctx()
    var hash = new Uint8Array(20)
    var ret
    if (size < 0x90) {
      return KIRK_INVALID_SIZE
    }
    if (!kirk.is_kirk_initialized) {
      return KIRK_NOT_INITIALIZED
    }
    if (kirk_rd32(inbuff, 0x60) !== KIRK_MODE_CMD1) {
      return KIRK_INVALID_MODE
    }
    AES_cbc_decrypt(kirk.aes_kirk1, inbuff, keys, 32)
    if (inbuff[0x64] === 1) {
      sha1(inbuff.subarray(0x60), 0x30, hash)
      if (
        !kirk1_ecdsa_verify(hash, inbuff.subarray(0x10), inbuff.subarray(0x24))
      ) {
        return KIRK_HEADER_HASH_INVALID
      }
      sha1(inbuff.subarray(0x60), size - 0x60, hash)
      if (
        !kirk1_ecdsa_verify(hash, inbuff.subarray(0x38), inbuff.subarray(0x4c))
      ) {
        return KIRK_DATA_HASH_INVALID
      }
    } else {
      ret = kirk_CMD10(kirk, inbuff, size)
      if (ret !== KIRK_OPERATION_SUCCESS) {
        return ret
      }
    }
    AES_set_key(k1, keys)
    AES_cbc_decrypt(
      k1,
      inbuff.subarray(KIRK_CMD1_HEADER_SIZE + (kirk_rd32(inbuff, 0x74) >>> 0)),
      outbuff,
      kirk_rd32(inbuff, 0x70)
    )
    return KIRK_OPERATION_SUCCESS
  }

  // The key vault, with the keys already expanded: JS, saves time to the many
  // small commands of amctrl.
  var kirk_keyContexts = []

  function kirk_4_7_get_key(key_type) {
    if (!(key_type >= 0 && key_type < 0x80)) {
      return null
    }
    if (!kirk_keyContexts[key_type]) {
      kirk_keyContexts[key_type] = new AES_ctx()
      AES_set_key(kirk_keyContexts[key_type], kirk_hex(kirk_keyvault[key_type]))
    }
    return kirk_keyContexts[key_type]
  }

  function kirk_CMD4(kirk, outbuff, inbuff) {
    var data_size = kirk_rd32(inbuff, 0x10)
    var key
    if (!kirk.is_kirk_initialized) {
      return KIRK_NOT_INITIALIZED
    }
    if (kirk_rd32(inbuff, 0) !== KIRK_MODE_ENCRYPT_CBC) {
      return KIRK_INVALID_MODE
    }
    if (data_size === 0) {
      return KIRK_DATA_SIZE_ZERO
    }
    key = kirk_4_7_get_key(kirk_rd32(inbuff, 0xc))
    if (!key) {
      return KIRK_INVALID_SIZE
    }
    AES_cbc_encrypt(key, inbuff.subarray(0x14), outbuff.subarray(0x14), data_size)
    return KIRK_OPERATION_SUCCESS
  }

  function kirk4(outbuff, inbuff, size, keyId) {
    AES_cbc_encrypt(kirk_4_7_get_key(keyId), inbuff, outbuff, size)
  }

  function kirk_CMD7(kirk, outbuff, inbuff) {
    var data_size = kirk_rd32(inbuff, 0x10)
    var key
    if (!kirk.is_kirk_initialized) {
      return KIRK_NOT_INITIALIZED
    }
    if (kirk_rd32(inbuff, 0) !== KIRK_MODE_DECRYPT_CBC) {
      return KIRK_INVALID_MODE
    }
    if (data_size === 0) {
      return KIRK_DATA_SIZE_ZERO
    }
    key = kirk_4_7_get_key(kirk_rd32(inbuff, 0xc))
    if (!key) {
      return KIRK_INVALID_SIZE
    }
    AES_cbc_decrypt(key, inbuff.subarray(0x14), outbuff, data_size)
    return KIRK_OPERATION_SUCCESS
  }

  function kirk7(outbuff, inbuff, size, keyId) {
    AES_cbc_decrypt(kirk_4_7_get_key(keyId), inbuff, outbuff, size)
  }

  // The CMACs of a header of command 1 or 3, and of its data.
  function kirk_checkCMAC(inbuff, cmacKey) {
    var k = new AES_ctx()
    var mac = new Uint8Array(16)
    var chk_size = ((kirk_rd32(inbuff, 0x70) + 15) & ~15) >>> 0
    var data = inbuff.subarray(0x60)
    AES_set_key(k, cmacKey)
    AES_CMAC(k, data, 0x30, mac)
    if (!kirk_equal(mac, 0, inbuff, 0x20, 16)) {
      return KIRK_HEADER_HASH_INVALID
    }
    AES_CMAC(k, data, 0x30 + chk_size + kirk_rd32(inbuff, 0x74), mac)
    if (!kirk_equal(mac, 0, inbuff, 0x30, 16)) {
      return KIRK_DATA_HASH_INVALID
    }
    return KIRK_OPERATION_SUCCESS
  }

  function kirk_CMD10(kirk, inbuff) {
    var keys = new Uint8Array(32)
    var mode = kirk_rd32(inbuff, 0x60)
    if (!kirk.is_kirk_initialized) {
      return KIRK_NOT_INITIALIZED
    }
    if (
      mode !== KIRK_MODE_CMD1 &&
      mode !== KIRK_MODE_CMD2 &&
      mode !== KIRK_MODE_CMD3
    ) {
      return KIRK_INVALID_MODE
    }
    if (kirk_rd32(inbuff, 0x70) === 0) {
      return KIRK_DATA_SIZE_ZERO
    }
    if (mode === KIRK_MODE_CMD1) {
      AES_cbc_decrypt(kirk.aes_kirk1, inbuff, keys, 32)
      return kirk_checkCMAC(inbuff, keys.subarray(16))
    }
    return KIRK_SIG_CHECK_INVALID // no checks for modes 2 and 3
  }

  function kirk_CMD11(kirk, outbuff, inbuff, size) {
    var data_size = kirk_rd32(inbuff, 0)
    if (!kirk.is_kirk_initialized) {
      return KIRK_NOT_INITIALIZED
    }
    if (data_size === 0 || size === 0) {
      return KIRK_DATA_SIZE_ZERO
    }
    sha1(inbuff.subarray(4), data_size, outbuff)
    return KIRK_OPERATION_SUCCESS
  }

  // Generates an ECDSA key pair.
  // offset 0 = private key (0x14), offset 0x14 = public key point (0x28)
  function kirk_CMD12(kirk, outbuff, outsize) {
    var k = new Uint8Array(0x15)
    if (outsize !== 0x3c) {
      return KIRK_INVALID_SIZE
    }
    ecdsa_set_curve(kirk_ec_p, kirk_ec_a, kirk_ec_N2, kirk_Gx2, kirk_Gy2)
    kirk_CMD14(kirk, k.subarray(1), 0x14)
    ec_priv_to_pub(k, outbuff.subarray(0x14))
    outbuff.set(k.subarray(1))
    return KIRK_OPERATION_SUCCESS
  }

  // Point multiplication.
  // offset 0 = multiplier (0x14), offset 0x14 = point (0x28)
  function kirk_CMD13(kirk, outbuff, outsize, inbuff, insize) {
    var k = new Uint8Array(0x15)
    if (outsize !== 0x28 || insize !== 0x3c) {
      return KIRK_INVALID_SIZE
    }
    ecdsa_set_curve(kirk_ec_p, kirk_ec_a, kirk_ec_N2, kirk_Gx2, kirk_Gy2)
    ecdsa_set_pub(inbuff.subarray(0x14))
    k.set(inbuff.subarray(0, 0x14), 1)
    ec_pub_mult(k, outbuff)
    return KIRK_OPERATION_SUCCESS
  }

  // PRNG_DATA = SHA-1 of itself, the time and a key.
  function kirk_stirPRNG(kirk, key) {
    var temp = fillArray(new Uint8Array(0x100), 0xaa)
    temp.set(kirk.PRNG_DATA)
    kirk_wr32(temp, 0x14, Math.floor(Date.now() / 1000))
    temp.set(key, 0x18)
    sha1(temp, 0x100, kirk.PRNG_DATA)
  }

  // JS: one more round of the generator for every 0x14 bytes. The C++ calls
  // itself inside its loop, which writes the rest of the buffer again and again.
  function kirk_CMD14(kirk, outbuff, outsize) {
    var pos = 0
    if (outsize <= 0) {
      return KIRK_OPERATION_SUCCESS
    }
    while (pos < outsize) {
      kirk_stirPRNG(kirk, random_data)
      outbuff.set(
        kirk.PRNG_DATA.subarray(0, Math.min(0x14, outsize - pos)),
        pos
      )
      pos += 0x14
    }
    return KIRK_OPERATION_SUCCESS
  }

  function decrypt_kirk16_private(kirk, dA_out, dA_enc) {
    var key = new Uint8Array(16)
    var ctx = new AES_ctx()
    kirk_individual_key(kirk, 3, key)
    AES_set_key(ctx, key)
    AES_cbc_decrypt(ctx, dA_enc, dA_out, 0x20)
  }

  function encrypt_kirk16_private(kirk, dA_out, dA_dec) {
    var key = new Uint8Array(16)
    var ctx = new AES_ctx()
    kirk_individual_key(kirk, 3, key)
    AES_set_key(ctx, key)
    AES_cbc_encrypt(ctx, dA_dec, dA_out, 0x20)
  }

  // ECDSA sign: enc_private (0x20), message_hash (0x14)
  function kirk_CMD16(kirk, outbuff, outsize, inbuff, insize) {
    var dec_private = new Uint8Array(0x20)
    if (insize !== 0x34 || outsize !== 0x28) {
      return KIRK_INVALID_SIZE
    }
    decrypt_kirk16_private(kirk, dec_private, inbuff)
    ecdsa_set_curve(kirk_ec_p, kirk_ec_a, kirk_ec_N2, kirk_Gx2, kirk_Gy2)
    ecdsa_set_priv(dec_private)
    ecdsa_sign(
      kirk,
      new Uint8Array(inbuff.subarray(0x20, 0x34)),
      outbuff,
      outbuff.subarray(0x14)
    )
    return KIRK_OPERATION_SUCCESS
  }

  // ECDSA verify: public key (0x28), message hash (0x14), r (0x14), s (0x14)
  function kirk_CMD17(kirk, inbuff, insize) {
    if (insize !== 0x64) {
      return KIRK_INVALID_SIZE
    }
    ecdsa_set_curve(kirk_ec_p, kirk_ec_a, kirk_ec_N2, kirk_Gx2, kirk_Gy2)
    ecdsa_set_pub(inbuff)
    return ecdsa_verify(
      inbuff.subarray(0x28),
      inbuff.subarray(0x3c),
      inbuff.subarray(0x50)
    )
      ? KIRK_OPERATION_SUCCESS
      : KIRK_SIG_CHECK_INVALID
  }

  // The per-console key KIRK derives from the Fuse ID for a service: seed 0 for
  // commands 2 and 3, 1 for 5 and 8, 3 for 16.
  function kirk_individual_key(kirk, seed, key_out) {
    var subkey_1 = new Uint8Array(16)
    var subkey_2 = new Uint8Array(16)
    var mesh = new Uint8Array(0x30)
    var ctx = new AES_ctx()
    var i
    var k
    for (i = 0; i < 8; i++) {
      subkey_1[i] = subkey_1[i + 8] =
        i < 4 ? kirk.g_fuse94 >>> (24 - i * 8) : kirk.g_fuse90 >>> (56 - i * 8)
    }
    subkey_2.set(subkey_1)
    AES_set_key(ctx, kirk16_key)
    for (i = 0; i < 3; i++) {
      AES_encrypt(ctx, subkey_1, subkey_1)
      AES_decrypt(ctx, subkey_2, subkey_2)
    }
    AES_set_key(ctx, subkey_1)
    for (i = 0; i < 3; i++) {
      for (k = 0; k < 3; k++) {
        AES_encrypt(ctx, subkey_2, subkey_2)
      }
      mesh.set(subkey_2, i * 16)
    }
    key_out.set(seed & 1 ? mesh.subarray(16, 32) : mesh.subarray(0, 16))
    AES_set_key(ctx, mesh.subarray(32))
    for (i = 0; i < (seed >> 1) + 1; i++) {
      AES_encrypt(ctx, key_out, key_out)
    }
  }

  // Command 3 decrypts what command 2 produced. It is command 1 with the header
  // keys encrypted with the per-console key. The CMACs are checked (they catch a
  // wrong Fuse ID); ECDSA signatures are not, since the public key is not known.
  function kirk_CMD3(kirk, outbuff, inbuff, size) {
    var keys = new Uint8Array(32)
    var key = new Uint8Array(16)
    var k = new AES_ctx()
    var data_size = kirk_rd32(inbuff, 0x70) >>> 0
    var data_offset = kirk_rd32(inbuff, 0x74) >>> 0
    var room = size - KIRK_CMD1_HEADER_SIZE
    var ret
    if (size < 0x90) {
      return KIRK_INVALID_SIZE
    }
    if (!kirk.is_kirk_initialized) {
      return KIRK_NOT_INITIALIZED
    }
    if (kirk_rd32(inbuff, 0x60) !== KIRK_MODE_CMD3) {
      return KIRK_INVALID_MODE
    }
    if (data_size === 0) {
      return KIRK_DATA_SIZE_ZERO
    }
    if (data_offset + data_size > room) {
      return KIRK_INVALID_SIZE
    }
    kirk_individual_key(kirk, 0, key)
    AES_set_key(k, key)
    AES_cbc_decrypt(k, inbuff, keys, 32)
    if (!(inbuff[0x64] & 1)) {
      if (data_offset + alignUp(data_size, 16) > room) {
        return KIRK_INVALID_SIZE
      }
      ret = kirk_checkCMAC(inbuff, keys.subarray(16))
      if (ret !== KIRK_OPERATION_SUCCESS) {
        return ret
      }
    }
    AES_set_key(k, keys)
    AES_cbc_decrypt(
      k,
      inbuff.subarray(KIRK_CMD1_HEADER_SIZE + data_offset),
      outbuff,
      data_size
    )
    return KIRK_OPERATION_SUCCESS
  }

  // Commands 5 and 8 are 4 and 7 with the per-console key, and only accept
  // keyseed 0x100.
  function kirk_CMD5(kirk, outbuff, inbuff) {
    var data_size = kirk_rd32(inbuff, 0x10)
    var key = new Uint8Array(16)
    var ctx = new AES_ctx()
    if (!kirk.is_kirk_initialized) {
      return KIRK_NOT_INITIALIZED
    }
    if (
      kirk_rd32(inbuff, 0) !== KIRK_MODE_ENCRYPT_CBC ||
      kirk_rd32(inbuff, 0xc) !== 0x100
    ) {
      return KIRK_INVALID_MODE
    }
    if (data_size === 0) {
      return KIRK_DATA_SIZE_ZERO
    }
    kirk_individual_key(kirk, 1, key)
    AES_set_key(ctx, key)
    AES_cbc_encrypt(ctx, inbuff.subarray(0x14), outbuff.subarray(0x14), data_size)
    return KIRK_OPERATION_SUCCESS
  }

  function kirk_CMD8(kirk, outbuff, inbuff) {
    var data_size = kirk_rd32(inbuff, 0x10)
    var key = new Uint8Array(16)
    var ctx = new AES_ctx()
    if (!kirk.is_kirk_initialized) {
      return KIRK_NOT_INITIALIZED
    }
    if (
      kirk_rd32(inbuff, 0) !== KIRK_MODE_DECRYPT_CBC ||
      kirk_rd32(inbuff, 0xc) !== 0x100
    ) {
      return KIRK_INVALID_MODE
    }
    if (data_size === 0) {
      return KIRK_DATA_SIZE_ZERO
    }
    kirk_individual_key(kirk, 1, key)
    AES_set_key(ctx, key)
    AES_cbc_decrypt(ctx, inbuff.subarray(0x14), outbuff, data_size)
    return KIRK_OPERATION_SUCCESS
  }

  function kirk_init(kirk) {
    return kirk_init2(
      kirk,
      "Lazy Dev should have initialized!",
      33,
      0xbabef00d,
      0xdeadbeef
    )
  }

  // rnd_seed is a string.
  function kirk_init2(kirk, rnd_seed, seed_size, fuseid_90, fuseid_94) {
    if (seed_size > 0) {
      sha1(utf8Encode(rnd_seed), seed_size, kirk.PRNG_DATA)
    }
    kirk_stirPRNG(kirk, random_key)
    kirk.g_fuse90 = fuseid_90
    kirk.g_fuse94 = fuseid_94
    AES_set_key(kirk.aes_kirk1, kirk1_key)
    kirk.is_kirk_initialized = true
    return 0
  }

  // Some commands work with outbuff and inbuff in the same memory.
  function kirk_sceUtilsBufferCopyWithRange(
    kirk,
    outbuff,
    outsize,
    inbuff,
    insize,
    cmd
  ) {
    switch (cmd) {
      case KIRK_CMD_DECRYPT_PRIVATE:
        return kirk_CMD1(kirk, outbuff, inbuff, insize)
      case KIRK_CMD_ENCRYPT_IV_0:
        return kirk_CMD4(kirk, outbuff, inbuff)
      case KIRK_CMD_3:
        return kirk_CMD3(kirk, outbuff, inbuff, insize)
      case KIRK_CMD_ENCRYPT_IV_FUSE:
        return kirk_CMD5(kirk, outbuff, inbuff)
      case KIRK_CMD_DECRYPT_IV_FUSE:
        return kirk_CMD8(kirk, outbuff, inbuff)
      case KIRK_CMD_DECRYPT_IV_0:
        return kirk_CMD7(kirk, outbuff, inbuff)
      case KIRK_CMD_PRIV_SIGN_CHECK:
        return kirk_CMD10(kirk, inbuff)
      case KIRK_CMD_SHA1_HASH:
        return kirk_CMD11(kirk, outbuff, inbuff, insize)
      case KIRK_CMD_ECDSA_GEN_KEYS:
        return kirk_CMD12(kirk, outbuff, outsize)
      case KIRK_CMD_ECDSA_MULTIPLY_POINT:
        return kirk_CMD13(kirk, outbuff, outsize, inbuff, insize)
      case KIRK_CMD_PRNG:
        return kirk_CMD14(kirk, outbuff, outsize)
      case KIRK_CMD_ECDSA_SIGN:
        return kirk_CMD16(kirk, outbuff, outsize, inbuff, insize)
      case KIRK_CMD_ECDSA_VERIFY:
        return kirk_CMD17(kirk, inbuff, insize)
    }
    return -1
  }
