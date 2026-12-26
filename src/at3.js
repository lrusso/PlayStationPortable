  // ext/at3_standalone/atrac.cpp, atrac3.cpp, atrac3data.h, fft.cpp and
  // get_bits.cpp: the ATRAC3 decoder, and what ATRAC3+ (at3plus.js) and MP3
  // (mp3.js) share with it: the bit reader, the Huffman tables and the MDCT.
  //
  // This section, at3plus.js and the decoder of mp3.js are derived from FFmpeg:
  //
  // Copyright (c) 2006-2013 Maxim Poliakovski
  // Copyright (c) 2006-2009 Benjamin Larsson
  // Copyright (c) 2000-2002 Fabrice Bellard
  // Copyright (c) 2002-2004 Michael Niedermayer
  // Copyright (c) 2008-2010 Loren Merritt
  //
  // FFmpeg is free software; you can redistribute it and/or modify it under the
  // terms of the GNU Lesser General Public License as published by the Free
  // Software Foundation; either version 2.1 of the License, or (at your option)
  // any later version. It is distributed in the hope that it will be useful, but
  // WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
  // or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Lesser General Public
  // License for more details.
  //
  // JS: all the buffers are made once. The sums are done in double precision and
  // stored as floats, so the samples differ from those of the C code in the last
  // bits only.
  var AVERROR_INVALIDDATA = -0x41444e49
  var AVERROR_PATCHWELCOME = -0x45574150
  // What atrac3_decode_frame returns when the second part of a joint stereo
  // frame doesn't start with its marker: the PSP reports it differently.
  var ATRAC3_ERROR_JOINT_STEREO_MARKER = -0x183

  // get_bits.h. There is one reader, over at3_gbBuffer from at3_gbBase on. As in
  // PPSSPP, nothing stops it at the end of a broken frame: it goes on with the
  // memory that follows.
  var at3_gbBuffer = new Uint8Array(4)
  var at3_gbBase = 0
  var at3_gbIndex = 0 // in bits
  var at3_gbSize = 0

  function at3_init_get_bits(buf, offset, size) {
    at3_gbBuffer = buf
    at3_gbBase = offset
    at3_gbIndex = 0
    at3_gbSize = size * 8
  }

  // 1 to 25 bits.
  function at3_get_bits(n) {
    var b = at3_gbBuffer
    var i = at3_gbIndex
    var p = at3_gbBase + (i >> 3)
    var v = (b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]
    at3_gbIndex = i + n
    return (v << (i & 7)) >>> (32 - n)
  }

  function at3_get_bits1() {
    var i = at3_gbIndex
    at3_gbIndex = i + 1
    return (at3_gbBuffer[at3_gbBase + (i >> 3)] >> (7 - (i & 7))) & 1
  }

  function at3_get_sbits(n) {
    return (at3_get_bits(n) << (32 - n)) >> (32 - n)
  }

  function at3_get_bitsz(n) {
    return n ? at3_get_bits(n) : 0
  }

  // Huffman tables: { bits, table }, with symbol << 4 | length for each value of
  // the next bits. A code that does not exist gives -1 and takes no bits. xlat,
  // optional, gives the symbol of each code.
  function at3_init_vlc(nb_bits, bits, codes, xlat) {
    var table = new Int16Array(1 << nb_bits)
    var i
    var j
    var end
    fillArray(table, -16)
    for (i = 0; i < bits.length; i++) {
      if (bits[i]) {
        j = codes[i] << (nb_bits - bits[i])
        end = j + (1 << (nb_bits - bits[i]))
        for (; j < end; j++) {
          table[j] = ((xlat ? xlat[i] : i) << 4) | bits[i]
        }
      }
    }
    return { bits: nb_bits, table: table }
  }

  // Tables of consecutive codes, as described by a codebook: the shortest
  // length, the longest one, and how many codes there are of each.
  function at3_build_canonical_huff(cb, xlat) {
    var codes = []
    var bits = []
    var code = 0
    var b
    var i
    for (b = cb[0]; b <= cb[1]; b++) {
      for (i = cb[2 + b - cb[0]]; i > 0; i--) {
        bits.push(b)
        codes.push(code++)
      }
      code <<= 1
    }
    return at3_init_vlc(cb[1], bits, codes, xlat)
  }

  function at3_get_vlc(vlc) {
    var b = at3_gbBuffer
    var i = at3_gbIndex
    var p = at3_gbBase + (i >> 3)
    var v = (b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]
    v = vlc.table[(v << (i & 7)) >>> (32 - vlc.bits)]
    at3_gbIndex = i + (v & 15)
    return v >> 4
  }

  // fft.cpp: a split radix FFT over interleaved complex numbers, z[o...].
  var at3_cos_tabs = [] // [n]: cos(2*pi*x/2^n) for 0<=x<=2^n/4

  function at3_init_cos_tabs(index) {
    var m = 1 << index
    var tab = new Float32Array(m / 4 + 1)
    var i
    if (at3_cos_tabs[index]) {
      return
    }
    for (i = 0; i < m / 4; i++) {
      tab[i] = Math.cos((i * 2 * Math.PI) / m)
    }
    at3_cos_tabs[index] = tab
  }

  function at3_split_radix_permutation(i, n, inverse) {
    var m = n >> 1
    if (n <= 2) {
      return i & 1
    }
    if (!(i & m)) {
      return at3_split_radix_permutation(i, m, inverse) * 2
    }
    m >>= 1
    if (inverse === !(i & m)) {
      return at3_split_radix_permutation(i, m, inverse) * 4 + 1
    }
    return at3_split_radix_permutation(i, m, inverse) * 4 - 1
  }

  // z[0...8n-1], w[0...2n]
  function at3_fft_pass(z, o, w, n) {
    var o1 = 4 * n
    var a0 = o
    var a1 = o + o1
    var a2 = a1 + o1
    var a3 = a2 + o1
    var k
    var wre
    var wim
    var t1
    var t2
    var t3
    var t4
    var t5
    var t6
    n *= 2
    for (k = 0; k < n; k++) {
      wre = w[k]
      wim = w[n - k]
      t1 = z[a2] * wre + z[a2 + 1] * wim
      t2 = z[a2 + 1] * wre - z[a2] * wim
      t5 = z[a3] * wre - z[a3 + 1] * wim
      t6 = z[a3] * wim + z[a3 + 1] * wre
      t3 = t5 - t1
      t5 = t5 + t1
      t4 = t2 - t6
      t6 = t2 + t6
      t1 = z[a0]
      z[a2] = t1 - t5
      z[a0] = t1 + t5
      t1 = z[a1 + 1]
      z[a3 + 1] = t1 - t3
      z[a1 + 1] = t1 + t3
      t1 = z[a1]
      z[a3] = t1 - t4
      z[a1] = t1 + t4
      t1 = z[a0 + 1]
      z[a2 + 1] = t1 - t6
      z[a0 + 1] = t1 + t6
      a0 += 2
      a1 += 2
      a2 += 2
      a3 += 2
    }
  }

  function at3_fft4(z, o) {
    var t3 = z[o] - z[o + 2]
    var t1 = z[o] + z[o + 2]
    var t8 = z[o + 6] - z[o + 4]
    var t6 = z[o + 6] + z[o + 4]
    var t4 = z[o + 1] - z[o + 3]
    var t2 = z[o + 1] + z[o + 3]
    var t7 = z[o + 5] - z[o + 7]
    var t5 = z[o + 5] + z[o + 7]
    z[o] = t1 + t6
    z[o + 1] = t2 + t5
    z[o + 2] = t3 + t7
    z[o + 3] = t4 + t8
    z[o + 4] = t1 - t6
    z[o + 5] = t2 - t5
    z[o + 6] = t3 - t7
    z[o + 7] = t4 - t8
  }

  function at3_fft8(z, o) {
    var t1 = z[o + 8] + z[o + 10]
    var t2 = z[o + 9] + z[o + 11]
    var r5 = z[o + 8] - z[o + 10]
    var i5 = z[o + 9] - z[o + 11]
    var t5 = z[o + 12] + z[o + 14]
    var t6 = z[o + 13] + z[o + 15]
    var r7 = z[o + 12] - z[o + 14]
    var i7 = z[o + 13] - z[o + 15]
    var t3 = t5 - t1
    var t4 = t2 - t6
    var a
    at3_fft4(z, o)
    t5 += t1
    t6 += t2
    a = z[o]
    z[o + 8] = a - t5
    z[o] = a + t5
    a = z[o + 1]
    z[o + 9] = a - t6
    z[o + 1] = a + t6
    a = z[o + 4]
    z[o + 12] = a - t4
    z[o + 4] = a + t4
    a = z[o + 5]
    z[o + 13] = a - t3
    z[o + 5] = a + t3
    t1 = (r5 + i5) * Math.SQRT1_2
    t2 = (i5 - r5) * Math.SQRT1_2
    t5 = (r7 - i7) * Math.SQRT1_2
    t6 = (r7 + i7) * Math.SQRT1_2
    t3 = t5 - t1
    t5 += t1
    t4 = t2 - t6
    t6 += t2
    a = z[o + 2]
    z[o + 10] = a - t5
    z[o + 2] = a + t5
    a = z[o + 3]
    z[o + 11] = a - t6
    z[o + 3] = a + t6
    a = z[o + 6]
    z[o + 14] = a - t4
    z[o + 6] = a + t4
    a = z[o + 7]
    z[o + 15] = a - t3
    z[o + 7] = a + t3
  }

  function at3_fft_calc(z, o, nbits) {
    var n = 1 << nbits
    if (nbits === 3) {
      at3_fft8(z, o)
    } else if (nbits === 2) {
      at3_fft4(z, o)
    } else {
      at3_fft_calc(z, o, nbits - 1)
      at3_fft_calc(z, o + n, nbits - 2)
      at3_fft_calc(z, o + n + n / 2, nbits - 2)
      at3_fft_pass(z, o, at3_cos_tabs[nbits], n / 8)
    }
  }

  // The inverse MDCT of size 2^nbits.
  function at3_mdct_init(nbits, scale) {
    var n = 1 << nbits
    var n4 = n >> 2
    var theta = 1.0 / 8.0 + (scale < 0 ? n4 : 0)
    var s = {
      mdct_bits: nbits,
      revtab: new Uint16Array(n4),
      tcos: new Float32Array(n4),
      tsin: new Float32Array(n4),
    }
    var i
    var alpha
    for (i = 4; i <= nbits - 2; i++) {
      at3_init_cos_tabs(i)
    }
    for (i = 0; i < n4; i++) {
      s.revtab[-at3_split_radix_permutation(i, n4, true) & (n4 - 1)] = i
    }
    scale = Math.sqrt(Math.abs(scale))
    for (i = 0; i < n4; i++) {
      alpha = (2 * Math.PI * (i + theta)) / n
      s.tcos[i] = -Math.cos(alpha) * scale
      s.tsin[i] = -Math.sin(alpha) * scale
    }
    return s
  }

  // The middle half of the inverse MDCT: n/2 samples of input, n/2 of output.
  function at3_imdct_half(s, z, o, input, inputPos) {
    var n = 1 << s.mdct_bits
    var n4 = n >> 2
    var n8 = n >> 3
    var revtab = s.revtab
    var tcos = s.tcos
    var tsin = s.tsin
    var in1 = inputPos
    var in2 = inputPos + (n >> 1) - 1
    var k
    var j
    var a
    var b
    var r0
    var i0
    var r1
    var i1
    for (k = 0; k < n4; k++) {
      j = o + revtab[k] * 2
      a = input[in2]
      b = input[in1]
      z[j] = a * tcos[k] - b * tsin[k]
      z[j + 1] = a * tsin[k] + b * tcos[k]
      in1 += 2
      in2 -= 2
    }
    at3_fft_calc(z, o, s.mdct_bits - 2)
    for (k = 0; k < n8; k++) {
      a = n8 - k - 1
      b = n8 + k
      j = o + a * 2
      r0 = z[j + 1] * tsin[a] - z[j] * tcos[a]
      i1 = z[j + 1] * tcos[a] + z[j] * tsin[a]
      j = o + b * 2
      r1 = z[j + 1] * tsin[b] - z[j] * tcos[b]
      i0 = z[j + 1] * tcos[b] + z[j] * tsin[b]
      z[j] = r1
      z[j + 1] = i1
      j = o + a * 2
      z[j] = r0
      z[j + 1] = i0
    }
  }

  // n/2 samples of input, n of output.
  function at3_imdct_calc(s, output, o, input, inputPos) {
    var n = 1 << s.mdct_bits
    var n2 = n >> 1
    var n4 = n >> 2
    var k
    at3_imdct_half(s, output, o + n4, input, inputPos)
    for (k = 0; k < n4; k++) {
      output[o + k] = -output[o + n2 - k - 1]
      output[o + n - k - 1] = output[o + n2 + k]
    }
  }

  // atrac.cpp: common to ATRAC3 and ATRAC3+.
  var av_atrac_sf_table = new Float32Array(64)
  var atrac_qmf_window = new Float32Array(48)

  function ff_atrac_generate_tables() {
    var half = [
      -0.00001461907, -0.00009205479, -0.000056157569, 0.00030117269,
      0.0002422519, -0.00085293897, -0.0005205574, 0.0020340169, 0.00078333891,
      -0.0042153862, -0.00075614988, 0.0078402944, -0.000061169922, -0.01344162,
      0.0024626821, 0.021736089, -0.007801671, -0.034090221, 0.01880949,
      0.054326009, -0.043596379, -0.099384367, 0.13207909, 0.46424159,
    ]
    var i
    for (i = 0; i < 64; i++) {
      av_atrac_sf_table[i] = Math.pow(2.0, (i - 15) / 3.0)
    }
    for (i = 0; i < 24; i++) {
      atrac_qmf_window[i] = half[i] * 2.0
      atrac_qmf_window[47 - i] = half[i] * 2.0
    }
  }

  // AtracGainInfo is AT3_GAIN_SIZE integers of an Int32Array: the number of points,
  // then the level and the location of up to 7 points.
  var AT3_GAIN_SIZE = 16
  var AT3_GAIN_LEV = 1
  var AT3_GAIN_LOC = 8

  function ff_atrac_init_gain_compensation(id2exp_offset, loc_scale) {
    var gctx = {
      loc_scale: loc_scale,
      loc_size: 1 << loc_scale,
      id2exp_offset: id2exp_offset,
      gain_tab1: new Float32Array(16),
      gain_tab2: new Float32Array(31),
    }
    var i
    for (i = 0; i < 16; i++) {
      gctx.gain_tab1[i] = Math.pow(2.0, id2exp_offset - i)
    }
    for (i = -15; i < 16; i++) {
      gctx.gain_tab2[i + 15] = Math.pow(2.0, (-1.0 / gctx.loc_size) * i)
    }
    return gctx
  }

  // Gain compensation and overlap. now and next are positions in gains.
  function ff_atrac_gain_compensation(
    gctx, input, i0, prev, p0, gainsNow, now, gainsNext, next, num, out, o0
  ) {
    var tab = gctx.gain_tab1
    var points = gainsNow[now]
    var gc_scale = gainsNext[next] ? tab[gainsNext[next + AT3_GAIN_LEV]] : 1.0
    var pos = 0
    var i
    var lastpos
    var lev
    var code
    var gain_inc
    for (i = 0; i < points; i++) {
      lastpos = gainsNow[now + AT3_GAIN_LOC + i] << gctx.loc_scale
      code = gainsNow[now + AT3_GAIN_LEV + i]
      lev = tab[code]
      gain_inc =
        gctx.gain_tab2[
          (i + 1 < points
            ? gainsNow[now + AT3_GAIN_LEV + i + 1]
            : gctx.id2exp_offset) -
            code +
            15
        ]
      // constant gain level and overlap
      for (; pos < lastpos; pos++) {
        out[o0 + pos] = (input[i0 + pos] * gc_scale + prev[p0 + pos]) * lev
      }
      // from one gain level to the other
      for (; pos < lastpos + gctx.loc_size; pos++) {
        out[o0 + pos] = (input[i0 + pos] * gc_scale + prev[p0 + pos]) * lev
        lev *= gain_inc
      }
    }
    for (; pos < num; pos++) {
      out[o0 + pos] = input[i0 + pos] * gc_scale + prev[p0 + pos]
    }
    // the overlapping part goes to the delay buffer
    for (pos = 0; pos < num; pos++) {
      prev[p0 + pos] = input[i0 + num + pos]
    }
  }

  // Quadrature mirror synthesis filter, inside one buffer.
  function ff_atrac_iqmf(buf, inlo, inhi, nIn, pOut, delayBuf, temp) {
    var win = atrac_qmf_window
    var i
    var j
    var p1
    var s1
    var s2
    for (i = 0; i < 46; i++) {
      temp[i] = delayBuf[i]
    }
    for (i = 0; i < nIn; i++) {
      s1 = buf[inlo + i]
      s2 = buf[inhi + i]
      temp[46 + 2 * i] = s1 + s2
      temp[47 + 2 * i] = s1 - s2
    }
    p1 = 0
    for (j = 0; j < nIn; j++) {
      s1 = 0.0
      s2 = 0.0
      for (i = 0; i < 48; i += 2) {
        s1 += temp[p1 + i] * win[i]
        s2 += temp[p1 + i + 1] * win[i + 1]
      }
      buf[pOut] = s2
      buf[pOut + 1] = s1
      p1 += 2
      pOut += 2
    }
    for (i = 0; i < 46; i++) {
      delayBuf[i] = temp[nIn * 2 + i]
    }
  }

  // atrac3.cpp
  var AT3_JOINT_STEREO = 0x12
  var AT3_STEREO = 0x2
  var AT3_SAMPLES_PER_FRAME = 1024

  var at3_mdct_window = null
  var at3_spectral_coeff_tab = []
  var at3_clc_length_tab = [0, 4, 3, 3, 4, 4, 5, 6]
  var at3_mantissa_clc_tab = [0, 1, -2, -1]
  var at3_mantissa_vlc_tab = [
    0, 0, 0, 1, 0, -1, 1, 0, -1, 0, 1, 1, 1, -1, -1, 1, -1, -1,
  ]
  var at3_inv_max_quant = new Float32Array([
    0.0, 1.0 / 1.5, 1.0 / 2.5, 1.0 / 3.5, 1.0 / 4.5, 1.0 / 7.5, 1.0 / 15.5,
    1.0 / 31.5,
  ])
  var at3_subband_tab = [
    0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224,
    256, 288, 320, 352, 384, 416, 448, 480, 512, 576, 640, 704, 768, 896, 1024,
  ]
  var at3_matrix_coeffs = [0.0, 2.0, 2.0, 2.0, 0.0, 0.0, 1.0, 1.0]
  var at3_mantissas = new Int32Array(128)
  var at3_subband_vlc_index = new Int32Array(32)
  var at3_sf_index = new Int32Array(32)
  var at3_band_flags = new Int32Array(4)
  var at3_weights = new Float32Array(4)

  // The codebooks of the 7 spectral tables. In the last three, the last two
  // symbols (n - 2, n - 1) have short codes: they go at the position given.
  var at3_huff_cbs = [
    [1, 5, 1, 0, 2, 2, 4],
    [1, 3, 1, 0, 4],
    [1, 4, 1, 0, 2, 4],
    [1, 5, 1, 0, 2, 2, 4],
    [2, 6, 1, 2, 6, 2, 4],
    [3, 7, 1, 8, 6, 8, 8],
    [3, 8, 1, 2, 10, 16, 14, 20],
  ]
  var at3_huff_ends = [-1, -1, -1, -1, 7, 7, 1]

  function atrac3_init_static_data() {
    var i
    var j
    var wi
    var wj
    var w
    var n
    var xlat
    if (at3_mdct_window) {
      return
    }
    at3_mdct_window = new Float32Array(512)
    for (i = 0, j = 255; i < 128; i++, j--) {
      wi = Math.sin(((i + 0.5) / 256.0 - 0.5) * Math.PI) + 1.0
      wj = Math.sin(((j + 0.5) / 256.0 - 0.5) * Math.PI) + 1.0
      w = 0.5 * (wi * wi + wj * wj)
      at3_mdct_window[i] = at3_mdct_window[511 - i] = wi / w
      at3_mdct_window[j] = at3_mdct_window[511 - j] = wj / w
    }
    ff_atrac_generate_tables()
    for (i = 0; i < 7; i++) {
      xlat = null
      if (at3_huff_ends[i] >= 0) {
        n = (4 << (i - 2)) - 1 // 15, 31, 63
        xlat = []
        for (j = 0; j < n - 2; j++) {
          xlat.push(j)
        }
        xlat.splice(at3_huff_ends[i], 0, n - 2, n - 1)
      }
      at3_spectral_coeff_tab.push(
        at3_build_canonical_huff(at3_huff_cbs[i], xlat)
      )
    }
  }

  // 512 points IMDCT without overlapping. The odd bands come reversed.
  function at3_imlt(q, input, pos, output, odd_band) {
    var i
    var t
    if (odd_band) {
      for (i = 0; i < 128; i++) {
        t = input[pos + i]
        input[pos + i] = input[pos + 255 - i]
        input[pos + 255 - i] = t
      }
    }
    at3_imdct_calc(q.mdct_ctx, output, 0, input, pos)
    for (i = 0; i < 512; i++) {
      output[i] *= at3_mdct_window[i]
    }
  }

  // Mantissas, coded with a constant (coding_flag) or a variable length.
  function at3_read_quant_spectral_coeffs(selector, coding_flag, num_codes) {
    var mantissas = at3_mantissas
    var num_bits = at3_clc_length_tab[selector]
    var vlc = at3_spectral_coeff_tab[selector - 1]
    var i
    var code
    if (selector === 1) {
      num_codes >>= 1
      for (i = 0; i < num_codes; i++) {
        if (coding_flag) {
          code = at3_get_bits(num_bits)
          mantissas[i * 2] = at3_mantissa_clc_tab[code >> 2]
          mantissas[i * 2 + 1] = at3_mantissa_clc_tab[code & 3]
        } else {
          code = at3_get_vlc(vlc)
          mantissas[i * 2] = at3_mantissa_vlc_tab[code * 2]
          mantissas[i * 2 + 1] = at3_mantissa_vlc_tab[code * 2 + 1]
        }
      }
    } else if (coding_flag) {
      for (i = 0; i < num_codes; i++) {
        mantissas[i] = at3_get_sbits(num_bits)
      }
    } else {
      for (i = 0; i < num_codes; i++) {
        code = at3_get_vlc(vlc) + 1
        mantissas[i] = code & 1 ? -(code >> 1) : code >> 1
      }
    }
  }

  // Returns the number of coded subbands.
  function at3_decode_spectrum(output) {
    var num_subbands = at3_get_bits(5)
    var coding_mode = at3_get_bits1()
    var index = at3_subband_vlc_index
    var i
    var j
    var first
    var last
    var scale_factor
    for (i = 0; i <= num_subbands; i++) {
      index[i] = at3_get_bits(3)
    }
    for (i = 0; i <= num_subbands; i++) {
      if (index[i] !== 0) {
        at3_sf_index[i] = at3_get_bits(6)
      }
    }
    for (i = 0; i <= num_subbands; i++) {
      first = at3_subband_tab[i]
      last = at3_subband_tab[i + 1]
      if (index[i] !== 0) {
        at3_read_quant_spectral_coeffs(index[i], coding_mode, last - first)
        scale_factor =
          av_atrac_sf_table[at3_sf_index[i]] * at3_inv_max_quant[index[i]]
        for (j = 0; first < last; first++, j++) {
          output[first] = at3_mantissas[j] * scale_factor
        }
      } else {
        for (; first < last; first++) {
          output[first] = 0
        }
      }
    }
    for (first = at3_subband_tab[i]; first < AT3_SAMPLES_PER_FRAME; first++) {
      output[first] = 0
    }
    return num_subbands
  }

  // The tonal components: position, number of coefficients and up to 8 of them.
  function at3_decode_tonal_components(snd, num_bands) {
    var nb_components = at3_get_bits(5)
    var component_count = 0
    var coding_mode_selector
    var coding_mode
    var values_per_component
    var quant_step_index
    var coded_components
    var coded_values
    var scale_factor
    var pos
    var i
    var b
    var c
    var m
    if (nb_components === 0) {
      return 0
    }
    coding_mode_selector = at3_get_bits(2)
    if (coding_mode_selector === 2) {
      return AVERROR_INVALIDDATA
    }
    coding_mode = coding_mode_selector & 1
    for (i = 0; i < nb_components; i++) {
      for (b = 0; b <= num_bands; b++) {
        at3_band_flags[b] = at3_get_bits1()
      }
      values_per_component = at3_get_bits(3)
      quant_step_index = at3_get_bits(3)
      if (quant_step_index <= 1) {
        return AVERROR_INVALIDDATA
      }
      if (coding_mode_selector === 3) {
        coding_mode = at3_get_bits1()
      }
      for (b = 0; b < (num_bands + 1) * 4; b++) {
        if (at3_band_flags[b >> 2] === 0) {
          continue
        }
        coded_components = at3_get_bits(3)
        for (c = 0; c < coded_components; c++) {
          scale_factor = av_atrac_sf_table[at3_get_bits(6)]
          if (component_count >= 64) {
            return AVERROR_INVALIDDATA
          }
          pos = b * 64 + at3_get_bits(6)
          coded_values = Math.min(
            AT3_SAMPLES_PER_FRAME - pos,
            values_per_component + 1
          )
          scale_factor *= at3_inv_max_quant[quant_step_index]
          at3_read_quant_spectral_coeffs(
            quant_step_index,
            coding_mode,
            coded_values
          )
          snd.comp_pos[component_count] = pos
          snd.comp_num[component_count] = coded_values
          for (m = 0; m < coded_values; m++) {
            snd.comp_coef[component_count * 8 + m] =
              at3_mantissas[m] * scale_factor
          }
          component_count++
        }
      }
    }
    return component_count
  }

  function at3_decode_gain_control(gain, num_bands) {
    var b
    var g
    var j
    var n
    for (b = 0; b <= num_bands; b++) {
      g = b * AT3_GAIN_SIZE
      n = at3_get_bits(3)
      gain[g] = n
      for (j = 0; j < n; j++) {
        gain[g + AT3_GAIN_LEV + j] = at3_get_bits(4)
        gain[g + AT3_GAIN_LOC + j] = at3_get_bits(5)
        if (
          j &&
          gain[g + AT3_GAIN_LOC + j] <= gain[g + AT3_GAIN_LOC + j - 1]
        ) {
          return AVERROR_INVALIDDATA
        }
      }
    }
    for (; b < 4; b++) {
      gain[b * AT3_GAIN_SIZE] = 0
    }
    return 0
  }

  // Returns the position of the last tonal coefficient.
  function at3_add_tonal_components(snd) {
    var last_pos = -1
    var i
    var j
    var pos
    var num
    for (i = 0; i < snd.num_components; i++) {
      pos = snd.comp_pos[i]
      num = snd.comp_num[i]
      last_pos = Math.max(pos + num, last_pos)
      for (j = 0; j < num; j++) {
        snd.spectrum[pos + j] += snd.comp_coef[i * 8 + j]
      }
    }
    return last_pos
  }

  function at3_reverse_matrixing(su1, su2, prev_code, curr_code) {
    var i
    var n
    var end
    var s1
    var s2
    var c1
    var c2
    var l
    var r
    for (i = 0; i < 4; i++) {
      n = i * 256
      end = n + 256
      s1 = prev_code[i]
      s2 = curr_code[i]
      if (s1 !== s2) {
        // it changes along the first eight samples
        for (; n < end - 248; n++) {
          l = at3_matrix_coeffs[s1 * 2]
          l += (n & 7) * 0.125 * (at3_matrix_coeffs[s2 * 2] - l)
          r = at3_matrix_coeffs[s1 * 2 + 1]
          r += (n & 7) * 0.125 * (at3_matrix_coeffs[s2 * 2 + 1] - r)
          c1 = su1[n]
          c2 = c1 * l + su2[n] * r
          su1[n] = c2
          su2[n] = c1 * 2.0 - c2
        }
      }
      if (s2 === 0) {
        for (; n < end; n++) {
          c1 = su1[n]
          c2 = su2[n]
          su1[n] = c2 * 2.0
          su2[n] = (c1 - c2) * 2.0
        }
      } else if (s2 === 1) {
        for (; n < end; n++) {
          c1 = su1[n]
          c2 = su2[n]
          su1[n] = (c1 + c2) * 2.0
          su2[n] = c2 * -2.0
        }
      } else {
        for (; n < end; n++) {
          c1 = su1[n]
          c2 = su2[n]
          su1[n] = c1 + c2
          su2[n] = c1 - c2
        }
      }
    }
  }

  function at3_get_channel_weights(index, flag, w, o) {
    var a
    if (index === 7) {
      w[o] = 1.0
      w[o + 1] = 1.0
    } else {
      a = (index & 7) / 7.0
      w[o + (flag ? 1 : 0)] = a
      w[o + (flag ? 0 : 1)] = Math.sqrt(2 - a * a)
    }
  }

  function at3_channel_weighting(su1, su2, p3) {
    var w = at3_weights
    var band
    var n
    var k
    if (p3[1] !== 7 || p3[3] !== 7) {
      at3_get_channel_weights(p3[1], p3[0], w, 0)
      at3_get_channel_weights(p3[3], p3[2], w, 2)
      for (band = 256; band < 4 * 256; band += 256) {
        for (n = band; n < band + 8; n++) {
          k = (n - band) * 0.125
          su1[n] *= w[0] + k * (w[1] - w[0])
          su2[n] *= w[2] + k * (w[3] - w[2])
        }
        for (; n < band + 256; n++) {
          su1[n] *= w[2]
          su2[n] *= w[3]
        }
      }
    }
  }

  function at3_decode_channel_sound_unit(q, snd, output, ch, coding_mode) {
    var gain1 = snd.gain_block[snd.gc_blk_switch]
    var gain2 = snd.gain_block[1 - snd.gc_blk_switch]
    var buf = snd.imdct_buf
    var bands_coded
    var ret
    var num_subbands
    var last_tonal
    var num_bands
    var band
    var i
    if (coding_mode === AT3_JOINT_STEREO && ch === 1) {
      if (at3_get_bits(2) !== 3) {
        return ATRAC3_ERROR_JOINT_STEREO_MARKER
      }
    } else if (at3_get_bits(6) !== 0x28) {
      return AVERROR_INVALIDDATA
    }
    bands_coded = at3_get_bits(2)
    ret = at3_decode_gain_control(gain2, bands_coded)
    if (ret) {
      return ret
    }
    snd.num_components = at3_decode_tonal_components(snd, bands_coded)
    if (snd.num_components < 0) {
      return snd.num_components
    }
    num_subbands = at3_decode_spectrum(snd.spectrum)
    last_tonal = at3_add_tonal_components(snd)
    num_bands = (at3_subband_tab[num_subbands] - 1) >> 8
    if (last_tonal >= 0) {
      num_bands = Math.max((last_tonal + 256) >> 8, num_bands)
    }
    for (band = 0; band < 4; band++) {
      if (band <= num_bands) {
        at3_imlt(q, snd.spectrum, band * 256, buf, band & 1)
      } else {
        for (i = 0; i < 512; i++) {
          buf[i] = 0
        }
      }
      ff_atrac_gain_compensation(
        q.gainc_ctx, buf, 0, snd.prev_frame, band * 256,
        gain1, band * AT3_GAIN_SIZE, gain2, band * AT3_GAIN_SIZE,
        256, output, band * 256
      )
    }
    snd.gc_blk_switch ^= 1
    return 0
  }

  function at3_decode_frame(q, databuf, offset, out_samples) {
    var block_align = q.block_align
    var channels = q.channels
    var rev = q.decoded_bytes_buffer
    var delay = q.weighting_delay
    var size
    var ret
    var i
    var out
    var unit
    if (q.coding_mode === AT3_JOINT_STEREO) {
      at3_init_get_bits(databuf, offset, block_align)
      ret = at3_decode_channel_sound_unit(
        q, q.units[0], out_samples[0], 0, AT3_JOINT_STEREO
      )
      if (ret !== 0) {
        return ret
      }
      // The second sound unit goes backwards from the end, after 0xF8 bytes.
      for (i = 0; i < block_align; i++) {
        rev[i] = databuf[offset + block_align - 1 - i]
      }
      for (i = 0; rev[i] === 0xf8; i++) {
        if (i + 4 >= block_align) {
          return AVERROR_INVALIDDATA
        }
      }
      at3_init_get_bits(rev, i, block_align - i)
      for (i = 0; i < 4; i++) {
        delay[i] = delay[i + 2]
      }
      delay[4] = at3_get_bits1()
      delay[5] = at3_get_bits(3)
      for (i = 0; i < 4; i++) {
        q.matrix_coeff_index_prev[i] = q.matrix_coeff_index_now[i]
        q.matrix_coeff_index_now[i] = q.matrix_coeff_index_next[i]
        q.matrix_coeff_index_next[i] = at3_get_bits(2)
      }
      ret = at3_decode_channel_sound_unit(
        q, q.units[1], out_samples[1], 1, AT3_JOINT_STEREO
      )
      if (ret !== 0) {
        return ret
      }
      at3_reverse_matrixing(
        out_samples[0],
        out_samples[1],
        q.matrix_coeff_index_prev,
        q.matrix_coeff_index_now
      )
      at3_channel_weighting(out_samples[0], out_samples[1], delay)
    } else {
      size = (block_align / channels) | 0
      for (i = 0; i < channels; i++) {
        at3_init_get_bits(databuf, offset + i * size, size)
        ret = at3_decode_channel_sound_unit(
          q, q.units[i], out_samples[i], i, q.coding_mode
        )
        if (ret !== 0) {
          return ret
        }
      }
    }
    for (i = 0; i < channels; i++) {
      out = out_samples[i]
      unit = q.units[i]
      ff_atrac_iqmf(out, 0, 256, 256, 0, unit.delay_buf1, q.temp_buf)
      ff_atrac_iqmf(out, 768, 512, 256, 512, unit.delay_buf2, q.temp_buf)
      ff_atrac_iqmf(out, 0, 512, 512, 0, unit.delay_buf3, q.temp_buf)
    }
    return 0
  }

  // Decodes the frame at buf[offset] to the Float32Arrays of out_data, one for
  // each channel. Returns the bytes used, or an error below 0; ctx.nb_samples
  // has the samples.
  function atrac3_decode_frame(ctx, out_data, buf, offset, buf_size) {
    var ret
    ctx.nb_samples = 0
    if (buf_size < ctx.block_align) {
      ERROR_LOG("ME", "Frame too small (%d bytes). Truncated file?", buf_size)
      return AVERROR_INVALIDDATA
    }
    ctx.nb_samples = AT3_SAMPLES_PER_FRAME
    ret = at3_decode_frame(ctx, buf, offset, out_data)
    if (ret) {
      ERROR_LOG("ME", "Atrac3: Frame decoding error!")
      return ret
    }
    return ctx.block_align
  }

  function atrac3_flush_buffers(c) {
    fillArray(c.temp_buf, 0)
  }

  // Returns null when the PSP format it describes does not exist.
  // JS: jointStereo and a frame factor of 1 in place of the 14 bytes of "extra
  // data" of a WAV; and no scrambled streams, which are of RealAudio files.
  function atrac3_alloc(channels, block_align, jointStereo) {
    var q
    var i
    if (
      channels <= 0 ||
      channels > 2 ||
      (block_align !== 96 * channels &&
        block_align !== 152 * channels &&
        block_align !== 192 * channels) ||
      (jointStereo && channels !== 2)
    ) {
      ERROR_LOG("ME", "Atrac3: bad format %d/%d", block_align, channels)
      return null
    }
    atrac3_init_static_data()
    q = {
      channels: channels,
      block_align: block_align,
      nb_samples: 0,
      coding_mode: jointStereo ? AT3_JOINT_STEREO : AT3_STEREO,
      units: [],
      matrix_coeff_index_prev: [3, 3, 3, 3],
      matrix_coeff_index_now: [3, 3, 3, 3],
      matrix_coeff_index_next: [3, 3, 3, 3],
      weighting_delay: [0, 7, 0, 7, 0, 7],
      decoded_bytes_buffer: new Uint8Array(block_align + 1024),
      temp_buf: new Float32Array(1070),
      // Negative scale: the decoder of the PSP has the opposite polarity to
      // that of ffmpeg.
      mdct_ctx: at3_mdct_init(9, -1.0 / 32768),
      gainc_ctx: ff_atrac_init_gain_compensation(4, 3),
    }
    for (i = 0; i < channels; i++) {
      q.units.push({
        num_components: 0,
        gc_blk_switch: 0,
        comp_pos: new Int32Array(64),
        comp_num: new Int32Array(64),
        comp_coef: new Float32Array(64 * 8),
        gain_block: [
          new Int32Array(4 * AT3_GAIN_SIZE),
          new Int32Array(4 * AT3_GAIN_SIZE),
        ],
        prev_frame: new Float32Array(AT3_SAMPLES_PER_FRAME),
        spectrum: new Float32Array(AT3_SAMPLES_PER_FRAME),
        imdct_buf: new Float32Array(AT3_SAMPLES_PER_FRAME),
        delay_buf1: new Float32Array(46),
        delay_buf2: new Float32Array(46),
        delay_buf3: new Float32Array(46),
      })
    }
    return q
  }
