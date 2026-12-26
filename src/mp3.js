  // Core/HLE/sceMp3.cpp, and an MP3 decoder (layer 3 only): the floating point
  // code of ext/ffmpeg/libavcodec/mpegaudiodec_template.c,
  // mpegaudiodsp_template.c, mpegaudiodsp_data.c, dct32_template.c,
  // mpegaudiodecheader.c, mpegaudio_tablegen.h and mpegaudiodectab.h.
  //
  // The decoder is derived from FFmpeg, see the notice in at3.js:
  //
  // Copyright (c) 2001, 2002 Fabrice Bellard
  //
  // JS: PPSSPP decodes with the fixed point version of the same code. This one
  // rounds instead of dithering, so the samples can differ in the last bit.
  var MP3_BACKSTEP_SIZE = 512
  var MP3_IMDCT_SCALAR = 1.759
  var MP3_FRAC_BITS = 23
  var MP3_SBLIMIT = 32

  var MP3_MONO = 3
  var MP3_JSTEREO = 1
  var MP3_EXT_MS_STEREO = 2
  var MP3_EXT_I_STEREO = 1

  var mp3_freq_tab = [44100, 48000, 32000]
  // In kbps, of layer 3: MPEG 1, and MPEG 2 and 2.5.
  var mp3_bitrate_tab = [
    [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  ]
  // Sizes of the scale factors.
  var mp3_slen_table = [
    [0, 0, 0, 0, 3, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4],
    [0, 1, 2, 3, 0, 1, 2, 3, 1, 2, 3, 1, 2, 3, 2, 3],
  ]
  // How many scale factors of each size there are in MPEG 2.
  var mp3_lsf_nsf_table = [
    [[6, 5, 5, 5], [9, 9, 9, 9], [6, 9, 9, 9]],
    [[6, 5, 7, 3], [9, 9, 12, 6], [6, 9, 12, 6]],
    [[11, 10, 0, 0], [18, 18, 0, 0], [15, 18, 0, 0]],
    [[7, 7, 7, 0], [12, 12, 12, 0], [6, 15, 12, 0]],
    [[6, 6, 6, 3], [12, 9, 9, 6], [6, 12, 9, 6]],
    [[8, 8, 5, 0], [15, 12, 9, 0], [6, 18, 9, 0]],
  ]
  var mp3_band_size_long = [
    [4, 4, 4, 4, 4, 4, 6, 6, 8, 8, 10, 12, 16, 20, 24, 28, 34, 42, 50, 54, 76, 158], // 44100
    [4, 4, 4, 4, 4, 4, 6, 6, 6, 8, 10, 12, 16, 18, 22, 28, 34, 40, 46, 54, 54, 192], // 48000
    [4, 4, 4, 4, 4, 4, 6, 6, 8, 10, 12, 16, 20, 24, 30, 38, 46, 56, 68, 84, 102, 26], // 32000
    [6, 6, 6, 6, 6, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 38, 46, 52, 60, 68, 58, 54], // 22050
    // JS: PPSSPP's FFmpeg has 52, 64 here. It was a mistake, corrected later.
    [6, 6, 6, 6, 6, 6, 8, 10, 12, 14, 16, 18, 22, 26, 32, 38, 46, 54, 62, 70, 76, 36], // 24000
    [6, 6, 6, 6, 6, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 38, 46, 52, 60, 68, 58, 54], // 16000
    [6, 6, 6, 6, 6, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 38, 46, 52, 60, 68, 58, 54], // 11025
    [6, 6, 6, 6, 6, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 38, 46, 52, 60, 68, 58, 54], // 12000
    [12, 12, 12, 12, 12, 12, 16, 20, 24, 28, 32, 40, 48, 56, 64, 76, 90, 2, 2, 2, 2, 2], // 8000
  ]
  var mp3_band_size_short = [
    [4, 4, 4, 4, 6, 8, 10, 12, 14, 18, 22, 30, 56], // 44100
    [4, 4, 4, 4, 6, 6, 10, 12, 14, 16, 20, 26, 66], // 48000
    [4, 4, 4, 4, 6, 8, 12, 16, 20, 26, 34, 42, 12], // 32000
    [4, 4, 4, 6, 6, 8, 10, 14, 18, 26, 32, 42, 18], // 22050
    [4, 4, 4, 6, 8, 10, 12, 14, 18, 24, 32, 44, 12], // 24000
    [4, 4, 4, 6, 8, 10, 12, 14, 18, 24, 30, 40, 18], // 16000
    [4, 4, 4, 6, 8, 10, 12, 14, 18, 24, 30, 40, 18], // 11025
    [4, 4, 4, 6, 8, 10, 12, 14, 18, 24, 30, 40, 18], // 12000
    [8, 8, 8, 12, 16, 20, 24, 28, 36, 2, 2, 2, 26], // 8000
  ]
  var mp3_pretab = [
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 3, 2, 0],
  ]
  // For the alias reduction.
  var mp3_ci_table = [-0.6, -0.535, -0.33, -0.185, -0.095, -0.041, -0.0142, -0.0037]

  // The Huffman trees of the pairs of values. The codes are complete and come in
  // ascending order, so what each one needs is its length (a letter, @ + length,
  // where it changes) and its two values (a hexadecimal digit each).
  var mp3_huffman_codes = [
    // 1
    "C1101B10A00",
    // 2
    "F2202E122120C110110A00",
    // 3
    "F2202E122120C10B110100",
    // 5
    "H3323G32F31G13033022F12210220C110110A00",
    // 6
    "G3303F233230E13312202D122120C01B11C1000",
    // 7
    "J55455453I35442552H1551I0534H50I4333H2442G144140H04233203G13313022F12E" +
      "21F0220D11C0110A00",
    // 8
    "K5554J45I53J3544I255205H1551I34435033H244214G41H0440233213310330F22022" +
      "0D1221B11C0110B00",
    // 9
    "I5545H3553I5405H44255215G513443H5004G24423340F14412332E1331F0330E2202D" +
      "122120C11011000",
    // 10
    "K776776577566J47745665377346K5554J63I2772J6407I7062J4535I06J5344H1771I" +
      "3626J2552I1551J3443H166160I055024423304H144140233203G13313022F12210220" +
      "D11C0110A00",
    // 11
    "J77677675664774K5755J5665I377346J45543553H2772I6407G71H1770366360I4425" +
      "5205H15G62H2606G1661H513450I4333H244214410440G2332F1331G0330F22E21D12E" +
      "0220C110110B00",
    // 12
    "J7767I76577566477465H5637I7355H277246641771I0770H3663455444I0605G26626" +
      "1H166035532552G15513443H5004G244214F33412332G4003F30E133122D1221E0220D" +
      "00C110110",
    // 13
    "SfefcRfdQedPffefdfeecfdebffbcedcQafe9OecddPfacdObeeb9ff9eabddb8ff8ccPa" +
      "e9eO8eP7f7eNf7daOadbccbf6N6fe85f9dd9f5e7acbb4ff4Ocae6Nf3M3fN8dd8M2ff2N" +
      "6e9cM0fNc95eMabN7dd7M4eNc8d6M3eb9N9baaL1ff1f0Mbae5e48c6de3Le2M2e0eL1ee" +
      "1Me05dd57cc74d8bb8d49aa96cLc63dMd37bL2dd21db7M5cc5997aLc3Ma797L4bKd1L0" +
      "dd08aa84cc46bb6K3c2cc25bLb589K1cc1L980cKc0Lb46aa679K3bb3L885aK2bLa569K" +
      "a4L7887K94L7776Jb21bb1K0bb0964a3aa35995J2aa21aa1K0a68Ja0K8649J93K39588" +
      "567J2992K5775J3883K664774566573I1991J0990488472K4664I288218J3727I1771J" +
      "55077036634554266235H81I088016610660J5344I255205H1551I344350244233H14G" +
      "41H04402332G1331033022F12210220D1101C10A00",
    // 15
    "MffeffedfLeeMfdcffcdeedbfLfbMceecLddaffabeebcddc9ff9eabddb8ff8cc9ee97f" +
      "f7addabc6fMae0fKcbf6L8ee85f9dKf57ee7accabbLd98dK4ff43ff3d8e62ff2L6ef0K" +
      "1ff19cc95eabbae57dd74ee48cc83e6dd6e39bb92eaae21ee1L0ee0K5dd57cc74d8bJd" +
      "4Kb89aa96cc63dJd3d2K2d0dJ1d7bb7d1K5cd0Jc58aa84cc46bb6K990cJ3cc37aa7a6K" +
      "c00bIc2J2c5bb51c8998c14bb46a3b79Ib3J97882b5aIb2Ja51bIb1Jb069964aa47887" +
      "3aIa359952aa21aa1J0aa0I688649943993J7709I588529677692H91I1990488457753" +
      "8836647H28821881I7408805665377346H277264175571I0770H36634554266216I066" +
      "0H35G61H5344G25521551H0550G3443244233F41G1404F2332G4003F133130E2212210" +
      "220C11D0110C00",
    // 16
    "KeffedffdcffcbffbJafKfa9ff9f8J8f7ff76ff6HffJ5ff5I4ff4f3f0J3fPceQecddOd" +
      "ee9Pead9NeeOedebNbecdOdcdbNaeccOadda7eacNcaOc97dN5eMbdHf2I2f0fH1ff1M9e" +
      "Nbccb8ee89de7bb8dd86eMe69cNabbae5d7M4eNe48cMc83e6dNd69bb9aaMe1d4Nb8a9M" +
      "7bNb7d0Le3M0ee05dd57cc74d8b9a6cc63d5cc5L0dM8aa8994cb67aL3cM5b89L1cc0M9" +
      "879Ke2L2e1ed32dd2d13bM9788K1dLc46bc3a7K2cLc2b5c10c4bb46aa6Kb3L5aa5K2bb" +
      "21bb1L0bb069964aa47887Ka3L3a59K2aL9568Ka1L8677K94L4957K67Ja21aK0aa0399" +
      "35885J2992K7609J1991K9048847538836628J82K4774J188180K0856J3773K6546J27" +
      "72K6455J07I1771J703663455426I621661J0660I53J3544I2552H51I1505344350244" +
      "233H1441I0440H2332G1331H0330G22F12210220D1101C10A00",
    // 24
    "HeffedffdcffcbffbGfaHaf9fGf9f8H8f7fGf76ff65ff54ff43ff32ff2f1H1ff0I0fKe" +
      "edeedceecddbeebcddcaeeabddbcc9ee9addabccb8ee89dd97ee7acDffKcabb8dd8L0e" +
      "e0K0dJe6K6e9cJc95ebae5Kab7dJd7e48cc8K4e2eJ3e6dd6e39bb9aae21ee15dd57cc7" +
      "4d8bb8d49aa96cc63dd32dd21d7bb7d15cc58aa8994cc46bb6Kd00cJ3cc37aa72cc25b" +
      "b51c8998c14bKc00bJ3bKb00aJ1aIb4J6aa67997Ka009J90Ib388J2b5aIb2Ja51bb169" +
      "I96a4J4a78I873aa359952aa2a16886774994399358852967769219914884577538836" +
      "6288218477481J0880I566517J0770H73I3727H72466455713663455426621661I0660" +
      "H355344255215I0550G51H3443G2442331441H0440G2332F1331G0330F22E1221F0220" +
      "D11011000",
  ]
  // For each table_select: the tree, and the number of extra bits.
  var mp3_huff_data = [
    [0, 0], [1, 0], [2, 0], [3, 0], [0, 0], [4, 0], [5, 0], [6, 0],
    [7, 0], [8, 0], [9, 0], [10, 0], [11, 0], [12, 0], [0, 0], [13, 0],
    [14, 1], [14, 2], [14, 3], [14, 4], [14, 6], [14, 8], [14, 10], [14, 13],
    [15, 4], [15, 5], [15, 6], [15, 7], [15, 8], [15, 9], [15, 11], [15, 13],
  ]
  // The trees of the groups of four values.
  var mp3_quad_codes = [
    [1, 5, 4, 5, 6, 5, 4, 4, 7, 3, 6, 0, 7, 2, 3, 1],
    [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
  ]
  var mp3_quad_bits = [
    [1, 4, 4, 5, 4, 6, 5, 6, 4, 5, 5, 6, 5, 6, 6, 6],
    [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
  ]

  // Half of the window of the synthesis.
  var mp3_enwindow = [
    0, -1, -1, -1, -1, -1, -1, -2, -2, -2, -2, -3, -3, -4, -4, -5, -5, -6, -7,
    -7, -8, -9, -10, -11, -13, -14, -16, -17, -19, -21, -24, -26, -29, -31, -35,
    -38, -41, -45, -49, -53, -58, -63, -68, -73, -79, -85, -91, -97, -104, -111,
    -117, -125, -132, -139, -147, -154, -161, -169, -176, -183, -190, -196,
    -202, -208, 213, 218, 222, 225, 227, 228, 228, 227, 224, 221, 215, 208, 200,
    189, 177, 163, 146, 127, 106, 83, 57, 29, -2, -36, -72, -111, -153, -197,
    -244, -294, -347, -401, -459, -519, -581, -645, -711, -779, -848, -919,
    -991, -1064, -1137, -1210, -1283, -1356, -1428, -1498, -1567, -1634, -1698,
    -1759, -1817, -1870, -1919, -1962, -2001, -2032, -2057, -2075, -2085, -2087,
    -2080, -2063, 2037, 2000, 1952, 1893, 1822, 1739, 1644, 1535, 1414, 1280,
    1131, 970, 794, 605, 402, 185, -45, -288, -545, -814, -1095, -1388, -1692,
    -2006, -2330, -2663, -3004, -3351, -3705, -4063, -4425, -4788, -5153, -5517,
    -5879, -6237, -6589, -6935, -7271, -7597, -7910, -8209, -8491, -8755, -8998,
    -9219, -9416, -9585, -9727, -9838, -9916, -9959, -9966, -9935, -9863, -9750,
    -9592, -9389, -9139, -8840, -8492, -8092, -7640, -7134, 6574, 5959, 5288,
    4561, 3776, 2935, 2037, 1082, 70, -998, -2122, -3300, -4533, -5818, -7154,
    -8540, -9975, -11455, -12980, -14548, -16155, -17799, -19478, -21189,
    -22929, -24694, -26482, -28289, -30112, -31947, -33791, -35640, -37489,
    -39336, -41176, -43006, -44821, -46617, -48390, -50137, -51853, -53534,
    -55178, -56778, -58333, -59838, -61289, -62684, -64019, -65290, -66494,
    -67629, -68692, -69679, -70590, -71420, -72169, -72835, -73415, -73908,
    -74313, -74630, -74856, -74992, 75038,
  ]

  // Made by mp3_decode_init_static.
  var mp3_huff_vlc = null
  var mp3_quad_vlc = []
  var mp3_band_index_long = []
  var mp3_exp_table = new Float64Array(512)
  var mp3_pow43 = new Float64Array(8191 + 16)
  var mp3_is_table = []
  var mp3_is_table_lsf = []
  var mp3_csa_table = new Float64Array(16)
  var mp3_mdct_win = [] // [block_type + 4 in the odd bands][0-17, 18-35]
  var mp3_synth_window = new Float64Array(512)

  var MP3_VLC_BITS = 8

  // A table for the next 8 bits: x << 9 | y << 5 | length, or for the longer codes
  // -(offset << 4 | bits) of a second table for the bits that follow.
  function mp3_init_huffman(codes) {
    var table = []
    var pos = 0 // the code, aligned to 19 bits
    var len = 0
    var leaves = []
    var i = 0
    var j
    var k
    var end
    var sub
    var prefix
    while (i < codes.length) {
      if (codes.charCodeAt(i) > 64 && codes.charCodeAt(i) < 84) {
        len = codes.charCodeAt(i) - 64
        i++
      }
      leaves.push([
        pos,
        len,
        (parseInt(codes.charAt(i), 16) << 9) |
          (parseInt(codes.charAt(i + 1), 16) << 5) |
          len,
      ])
      pos += 1 << (19 - len)
      i += 2
    }
    for (i = 0; i < 1 << MP3_VLC_BITS; i++) {
      table.push(0)
    }
    for (i = 0; i < leaves.length; i = j) {
      pos = leaves[i][0]
      len = leaves[i][1]
      prefix = pos >> (19 - MP3_VLC_BITS)
      j = i + 1
      if (len <= MP3_VLC_BITS) {
        end = prefix + (1 << (MP3_VLC_BITS - len))
        for (k = prefix; k < end; k++) {
          table[k] = leaves[i][2]
        }
        continue
      }
      while (
        j < leaves.length &&
        leaves[j][0] >> (19 - MP3_VLC_BITS) === prefix
      ) {
        len = Math.max(len, leaves[j][1])
        j++
      }
      sub = len - MP3_VLC_BITS
      table[prefix] = -((table.length << 4) | sub)
      for (; i < j; i++) {
        for (k = 1 << (len - leaves[i][1]); k > 0; k--) {
          table.push(leaves[i][2])
        }
      }
    }
    return new Int32Array(table)
  }

  function mp3_decode_init_static() {
    var i
    var j
    var k
    var f
    var d
    var win
    mp3_huff_vlc = [null]
    for (i = 0; i < mp3_huffman_codes.length; i++) {
      mp3_huff_vlc.push(mp3_init_huffman(mp3_huffman_codes[i]))
    }
    mp3_quad_vlc = [
      at3_init_vlc(6, mp3_quad_bits[0], mp3_quad_codes[0]),
      at3_init_vlc(4, mp3_quad_bits[1], mp3_quad_codes[1]),
    ]
    for (i = 0; i < 9; i++) {
      k = 0
      mp3_band_index_long[i] = []
      for (j = 0; j < 22; j++) {
        mp3_band_index_long[i][j] = k
        k += mp3_band_size_long[i][j]
      }
      mp3_band_index_long[i][22] = k
    }

    // mpegaudio_tableinit: value^(4/3) and 2^(exponent/4), normalized.
    for (i = 0; i < mp3_pow43.length; i++) {
      mp3_pow43[i] = Math.pow(i, 4 / 3)
    }
    for (i = 0; i < 512; i++) {
      mp3_exp_table[i] = Math.pow(2, i / 4 - 72) / MP3_IMDCT_SCALAR
    }

    // Intensity stereo. From 7 on they are not valid.
    mp3_is_table = [new Float64Array(16), new Float64Array(16)]
    for (i = 0; i < 7; i++) {
      f = Math.tan((i * Math.PI) / 12)
      f = i === 6 ? 1 : f / (1 + f)
      mp3_is_table[0][i] = f
      mp3_is_table[1][6 - i] = f
    }
    for (j = 0; j < 2; j++) {
      mp3_is_table_lsf[j] = [new Float64Array(16), new Float64Array(16)]
      for (i = 0; i < 16; i++) {
        f = Math.pow(2, (-(j + 1) * ((i + 1) >> 1)) / 4)
        k = i & 1
        mp3_is_table_lsf[j][k ^ 1][i] = f
        mp3_is_table_lsf[j][k][i] = 1
      }
    }

    for (i = 0; i < 8; i++) {
      f = 1 / Math.sqrt(1 + mp3_ci_table[i] * mp3_ci_table[i])
      mp3_csa_table[i * 2] = f
      mp3_csa_table[i * 2 + 1] = f * mp3_ci_table[i]
    }

    // ff_init_mpadsp_tabs: the windows of the MDCT, with its last stage merged.
    for (j = 0; j < 8; j++) {
      mp3_mdct_win.push(new Float64Array(36))
    }
    for (j = 0; j < 4; j++) {
      win = mp3_mdct_win[j]
      for (i = 0; i < 36; i++) {
        if (j === 2 && i % 3 !== 1) {
          continue
        }
        d = Math.sin((Math.PI * (i + 0.5)) / 36)
        if (j === 1) {
          if (i >= 30) {
            d = 0
          } else if (i >= 24) {
            d = Math.sin((Math.PI * (i - 18 + 0.5)) / 12)
          } else if (i >= 18) {
            d = 1
          }
        } else if (j === 3) {
          if (i < 6) {
            d = 0
          } else if (i < 12) {
            d = Math.sin((Math.PI * (i - 6 + 0.5)) / 12)
          } else if (i < 18) {
            d = 1
          }
        }
        d *= (0.5 * MP3_IMDCT_SCALAR) / Math.cos((Math.PI * (2 * i + 19)) / 72)
        win[j === 2 ? (i / 3) | 0 : i] = d / 32
      }
      // The frequency inversion is done after the MDCT, with the signs of the
      // window.
      for (i = 0; i < 36; i++) {
        mp3_mdct_win[j + 4][i] = i & 1 ? -win[i] : win[i]
      }
    }

    // ff_mpa_synth_init
    for (i = 0; i < 257; i++) {
      d = mp3_enwindow[i] / Math.pow(2, 16 + MP3_FRAC_BITS)
      mp3_synth_window[i] = d
      if ((i & 63) !== 0) {
        d = -d
      }
      if (i !== 0) {
        mp3_synth_window[512 - i] = d
      }
    }
  }

  // DCT32 without 1/sqrt(2) coef zero scaling: from tab[tabPos...] to out[o...].
  function mp3_dct32(out, o, tab, t) {
    var t0
    var v0
    var v1
    var v2
    var v3
    var v4
    var v5
    var v6
    var v7
    var v8
    var v9
    var v10
    var v11
    var v12
    var v13
    var v14
    var v15
    var v16
    var v17
    var v18
    var v19
    var v20
    var v21
    var v22
    var v23
    var v24
    var v25
    var v26
    var v27
    var v28
    var v29
    var v30
    var v31
    // pass 1
    v0 = tab[t] + tab[t + 31]
    v31 = (tab[t] - tab[t + 31]) * 0.50060299823519630134
    v15 = tab[t + 15] + tab[t + 16]
    v16 = (tab[t + 15] - tab[t + 16]) * 10.19000812354805681150
    // pass 2
    t0 = v0 + v15
    v15 = (v0 - v15) * 0.50241928618815570551
    v0 = t0
    t0 = v16 + v31
    v31 = (v16 - v31) * -0.50241928618815570551
    v16 = t0
    // pass 1
    v7 = tab[t + 7] + tab[t + 24]
    v24 = (tab[t + 7] - tab[t + 24]) * 0.67480834145500574602
    v8 = tab[t + 8] + tab[t + 23]
    v23 = (tab[t + 8] - tab[t + 23]) * 0.74453627100229844977
    // pass 2
    t0 = v7 + v8
    v8 = (v7 - v8) * 5.10114861868916385802
    v7 = t0
    t0 = v23 + v24
    v24 = (v23 - v24) * -5.10114861868916385802
    v23 = t0
    // pass 3
    t0 = v0 + v7
    v7 = (v0 - v7) * 0.50979557910415916894
    v0 = t0
    t0 = v8 + v15
    v15 = (v8 - v15) * -0.50979557910415916894
    v8 = t0
    t0 = v16 + v23
    v23 = (v16 - v23) * 0.50979557910415916894
    v16 = t0
    t0 = v24 + v31
    v31 = (v24 - v31) * -0.50979557910415916894
    v24 = t0
    // pass 1
    v3 = tab[t + 3] + tab[t + 28]
    v28 = (tab[t + 3] - tab[t + 28]) * 0.53104259108978417447
    v12 = tab[t + 12] + tab[t + 19]
    v19 = (tab[t + 12] - tab[t + 19]) * 1.48416461631416627724
    // pass 2
    t0 = v3 + v12
    v12 = (v3 - v12) * 0.64682178335999012954
    v3 = t0
    t0 = v19 + v28
    v28 = (v19 - v28) * -0.64682178335999012954
    v19 = t0
    // pass 1
    v4 = tab[t + 4] + tab[t + 27]
    v27 = (tab[t + 4] - tab[t + 27]) * 0.55310389603444452782
    v11 = tab[t + 11] + tab[t + 20]
    v20 = (tab[t + 11] - tab[t + 20]) * 1.16943993343288495515
    // pass 2
    t0 = v4 + v11
    v11 = (v4 - v11) * 0.78815462345125022473
    v4 = t0
    t0 = v20 + v27
    v27 = (v20 - v27) * -0.78815462345125022473
    v20 = t0
    // pass 3
    t0 = v3 + v4
    v4 = (v3 - v4) * 2.56291544774150617881
    v3 = t0
    t0 = v11 + v12
    v12 = (v11 - v12) * -2.56291544774150617881
    v11 = t0
    t0 = v19 + v20
    v20 = (v19 - v20) * 2.56291544774150617881
    v19 = t0
    t0 = v27 + v28
    v28 = (v27 - v28) * -2.56291544774150617881
    v27 = t0
    // pass 4
    t0 = v0 + v3
    v3 = (v0 - v3) * 0.54119610014619698439
    v0 = t0
    t0 = v4 + v7
    v7 = (v4 - v7) * -0.54119610014619698439
    v4 = t0
    t0 = v8 + v11
    v11 = (v8 - v11) * 0.54119610014619698439
    v8 = t0
    t0 = v12 + v15
    v15 = (v12 - v15) * -0.54119610014619698439
    v12 = t0
    t0 = v16 + v19
    v19 = (v16 - v19) * 0.54119610014619698439
    v16 = t0
    t0 = v20 + v23
    v23 = (v20 - v23) * -0.54119610014619698439
    v20 = t0
    t0 = v24 + v27
    v27 = (v24 - v27) * 0.54119610014619698439
    v24 = t0
    t0 = v28 + v31
    v31 = (v28 - v31) * -0.54119610014619698439
    v28 = t0
    // pass 1
    v1 = tab[t + 1] + tab[t + 30]
    v30 = (tab[t + 1] - tab[t + 30]) * 0.50547095989754365998
    v14 = tab[t + 14] + tab[t + 17]
    v17 = (tab[t + 14] - tab[t + 17]) * 3.40760841846871878570
    // pass 2
    t0 = v1 + v14
    v14 = (v1 - v14) * 0.52249861493968888062
    v1 = t0
    t0 = v17 + v30
    v30 = (v17 - v30) * -0.52249861493968888062
    v17 = t0
    // pass 1
    v6 = tab[t + 6] + tab[t + 25]
    v25 = (tab[t + 6] - tab[t + 25]) * 0.62250412303566481615
    v9 = tab[t + 9] + tab[t + 22]
    v22 = (tab[t + 9] - tab[t + 22]) * 0.83934964541552703873
    // pass 2
    t0 = v6 + v9
    v9 = (v6 - v9) * 1.72244709823833392782
    v6 = t0
    t0 = v22 + v25
    v25 = (v22 - v25) * -1.72244709823833392782
    v22 = t0
    // pass 3
    t0 = v1 + v6
    v6 = (v1 - v6) * 0.60134488693504528054
    v1 = t0
    t0 = v9 + v14
    v14 = (v9 - v14) * -0.60134488693504528054
    v9 = t0
    t0 = v17 + v22
    v22 = (v17 - v22) * 0.60134488693504528054
    v17 = t0
    t0 = v25 + v30
    v30 = (v25 - v30) * -0.60134488693504528054
    v25 = t0
    // pass 1
    v2 = tab[t + 2] + tab[t + 29]
    v29 = (tab[t + 2] - tab[t + 29]) * 0.51544730992262454697
    v13 = tab[t + 13] + tab[t + 18]
    v18 = (tab[t + 13] - tab[t + 18]) * 2.05778100995341155085
    // pass 2
    t0 = v2 + v13
    v13 = (v2 - v13) * 0.56694403481635770368
    v2 = t0
    t0 = v18 + v29
    v29 = (v18 - v29) * -0.56694403481635770368
    v18 = t0
    // pass 1
    v5 = tab[t + 5] + tab[t + 26]
    v26 = (tab[t + 5] - tab[t + 26]) * 0.58293496820613387367
    v10 = tab[t + 10] + tab[t + 21]
    v21 = (tab[t + 10] - tab[t + 21]) * 0.97256823786196069369
    // pass 2
    t0 = v5 + v10
    v10 = (v5 - v10) * 1.06067768599034747134
    v5 = t0
    t0 = v21 + v26
    v26 = (v21 - v26) * -1.06067768599034747134
    v21 = t0
    // pass 3
    t0 = v2 + v5
    v5 = (v2 - v5) * 0.89997622313641570463
    v2 = t0
    t0 = v10 + v13
    v13 = (v10 - v13) * -0.89997622313641570463
    v10 = t0
    t0 = v18 + v21
    v21 = (v18 - v21) * 0.89997622313641570463
    v18 = t0
    t0 = v26 + v29
    v29 = (v26 - v29) * -0.89997622313641570463
    v26 = t0
    // pass 4
    t0 = v1 + v2
    v2 = (v1 - v2) * 1.30656296487637652785
    v1 = t0
    t0 = v5 + v6
    v6 = (v5 - v6) * -1.30656296487637652785
    v5 = t0
    t0 = v9 + v10
    v10 = (v9 - v10) * 1.30656296487637652785
    v9 = t0
    t0 = v13 + v14
    v14 = (v13 - v14) * -1.30656296487637652785
    v13 = t0
    t0 = v17 + v18
    v18 = (v17 - v18) * 1.30656296487637652785
    v17 = t0
    t0 = v21 + v22
    v22 = (v21 - v22) * -1.30656296487637652785
    v21 = t0
    t0 = v25 + v26
    v26 = (v25 - v26) * 1.30656296487637652785
    v25 = t0
    t0 = v29 + v30
    v30 = (v29 - v30) * -1.30656296487637652785
    v29 = t0
    // pass 5
    t0 = v0 + v1
    v1 = (v0 - v1) * 0.70710678118654752439
    v0 = t0
    t0 = v2 + v3
    v3 = (v2 - v3) * -0.70710678118654752439
    v2 = t0
    v2 += v3
    t0 = v4 + v5
    v5 = (v4 - v5) * 0.70710678118654752439
    v4 = t0
    t0 = v6 + v7
    v7 = (v6 - v7) * -0.70710678118654752439
    v6 = t0
    v6 += v7
    v4 += v6
    v6 += v5
    v5 += v7
    t0 = v8 + v9
    v9 = (v8 - v9) * 0.70710678118654752439
    v8 = t0
    t0 = v10 + v11
    v11 = (v10 - v11) * -0.70710678118654752439
    v10 = t0
    v10 += v11
    t0 = v12 + v13
    v13 = (v12 - v13) * 0.70710678118654752439
    v12 = t0
    t0 = v14 + v15
    v15 = (v14 - v15) * -0.70710678118654752439
    v14 = t0
    v14 += v15
    v12 += v14
    v14 += v13
    v13 += v15
    t0 = v16 + v17
    v17 = (v16 - v17) * 0.70710678118654752439
    v16 = t0
    t0 = v18 + v19
    v19 = (v18 - v19) * -0.70710678118654752439
    v18 = t0
    v18 += v19
    t0 = v20 + v21
    v21 = (v20 - v21) * 0.70710678118654752439
    v20 = t0
    t0 = v22 + v23
    v23 = (v22 - v23) * -0.70710678118654752439
    v22 = t0
    v22 += v23
    v20 += v22
    v22 += v21
    v21 += v23
    t0 = v24 + v25
    v25 = (v24 - v25) * 0.70710678118654752439
    v24 = t0
    t0 = v26 + v27
    v27 = (v26 - v27) * -0.70710678118654752439
    v26 = t0
    v26 += v27
    t0 = v28 + v29
    v29 = (v28 - v29) * 0.70710678118654752439
    v28 = t0
    t0 = v30 + v31
    v31 = (v30 - v31) * -0.70710678118654752439
    v30 = t0
    v30 += v31
    v28 += v30
    v30 += v29
    v29 += v31
    // pass 6
    v8 += v12
    v12 += v10
    v10 += v14
    v14 += v9
    v9 += v13
    v13 += v11
    v11 += v15
    out[o] = v0
    out[o + 16] = v1
    out[o + 8] = v2
    out[o + 24] = v3
    out[o + 4] = v4
    out[o + 20] = v5
    out[o + 12] = v6
    out[o + 28] = v7
    out[o + 2] = v8
    out[o + 18] = v9
    out[o + 10] = v10
    out[o + 26] = v11
    out[o + 6] = v12
    out[o + 22] = v13
    out[o + 14] = v14
    out[o + 30] = v15
    v24 += v28
    v28 += v26
    v26 += v30
    v30 += v25
    v25 += v29
    v29 += v27
    v27 += v31
    out[o + 1] = v16 + v24
    out[o + 17] = v17 + v25
    out[o + 9] = v18 + v26
    out[o + 25] = v19 + v27
    out[o + 5] = v20 + v28
    out[o + 21] = v21 + v29
    out[o + 13] = v22 + v30
    out[o + 29] = v23 + v31
    out[o + 3] = v24 + v20
    out[o + 19] = v25 + v21
    out[o + 11] = v26 + v22
    out[o + 27] = v27 + v23
    out[o + 7] = v28 + v18
    out[o + 23] = v29 + v19
    out[o + 15] = v30 + v17
    out[o + 31] = v31
  }

  function mp3_round_sample(sum) {
    sum *= 32768
    if (sum >= 32767) {
      return 32767
    }
    if (sum <= -32768) {
      return -32768
    }
    return ((sum + 32768.5) | 0) - 32768
  }

  // 32 samples from synth_buf[p...].
  function mp3_apply_window(synth_buf, p, samples, pos, incr) {
    var window = mp3_synth_window
    var pos2 = pos + 31 * incr
    var sum = 0
    var sum2
    var i
    var j
    var a
    var b
    var x
    var y
    // Copy to avoid the wrap.
    for (i = 0; i < 32; i++) {
      synth_buf[p + 512 + i] = synth_buf[p + i]
    }
    for (i = 0; i < 512; i += 64) {
      sum +=
        window[i] * synth_buf[p + 16 + i] -
        window[i + 32] * synth_buf[p + 48 + i]
    }
    samples[pos] = mp3_round_sample(sum)
    pos += incr

    // Two samples at the same time, to avoid one memory access per two samples.
    for (j = 1; j < 16; j++) {
      sum = 0
      sum2 = 0
      a = p + 16 + j
      b = p + 48 - j
      for (i = 0; i < 512; i += 64) {
        x = synth_buf[a + i]
        y = synth_buf[b + i]
        sum += window[j + i] * x - window[j + 32 + i] * y
        sum2 -= window[32 - j + i] * x + window[64 - j + i] * y
      }
      samples[pos] = mp3_round_sample(sum)
      pos += incr
      samples[pos2] = mp3_round_sample(sum2)
      pos2 -= incr
    }

    sum = 0
    for (i = 0; i < 512; i += 64) {
      sum -= window[48 + i] * synth_buf[p + 32 + i]
    }
    samples[pos] = mp3_round_sample(sum)
  }

  // 12 points IMDCT, of input[p], input[p + 3]... "by hand", by factorizing the
  // obvious cases.
  var mp3_out2 = new Float64Array(12)

  function mp3_imdct12(input, p) {
    var out = mp3_out2
    var in0 = input[p]
    var in1 = input[p + 3] + in0
    var in2 = input[p + 6] + input[p + 3]
    var in3 = input[p + 9] + input[p + 6]
    var in4 = input[p + 12] + input[p + 9]
    var in5 = input[p + 15] + input[p + 12]
    var t1
    var t2
    in5 += in3
    in3 += in1

    in2 *= 0.86602540378443864676
    in3 *= 2 * 0.86602540378443864676

    t1 = in0 - in4
    t2 = (in1 - in5) * 0.70710678118654752439
    out[7] = out[10] = t1 + t2
    out[1] = out[4] = t1 - t2

    in0 += in4 * 0.5
    in4 = in0 + in2
    in5 += 2 * in1
    in1 = (in5 + in3) * (0.51763809020504152469 / 2)
    out[8] = out[9] = in4 + in1
    out[2] = out[3] = in4 - in1

    in0 -= in2
    in5 = (in5 - in3) * (1.93185165257813657349 / 2)
    out[0] = out[5] = in0 - in5
    out[6] = out[11] = in0 + in5
  }

  // 0.5 / cos(pi*(2*i+1)/36)
  var mp3_icos36 = [
    0.50190991877167369479, 0.51763809020504152469, 0.55168895948124587824,
    0.61038729438072803416, 0.70710678118654752439, 0.87172339781054900991,
    1.18310079157624925896, 1.93185165257813657349, 5.73685662283492756461,
  ]
  var mp3_tmp = new Float64Array(18)

  // Using a Lee like decomposition followed by a hand coded 9 points DCT. From
  // input[p...] to the band at out[o], out[o + 32]..., with the overlap in
  // buf[b...].
  function mp3_imdct36(out, o, buf, b, input, p, win) {
    var tmp = mp3_tmp
    var i
    var j
    var q
    var t0
    var t1
    var t2
    var t3
    var s0
    var s1
    var s2
    var s3
    for (i = p + 17; i > p; i--) {
      input[i] += input[i - 1]
    }
    for (i = p + 17; i >= p + 3; i -= 2) {
      input[i] += input[i - 2]
    }

    for (j = 0; j < 2; j++) {
      q = p + j
      t2 = input[q + 8] + input[q + 16] - input[q + 4]
      t3 = input[q] + input[q + 12] * 0.5
      t1 = input[q] - input[q + 12]
      tmp[j + 6] = t1 - t2 * 0.5
      tmp[j + 16] = t1 + t2

      t0 = (input[q + 4] + input[q + 8]) * 0.93969262078590838405
      t1 = (input[q + 8] - input[q + 16]) * -0.17364817766693034885
      t2 = (input[q + 4] + input[q + 16]) * -0.7660444431189780352
      tmp[j + 10] = t3 - t0 - t2
      tmp[j + 2] = t3 + t0 + t1
      tmp[j + 14] = t3 + t2 - t1

      tmp[j + 4] =
        (input[q + 10] + input[q + 14] - input[q + 2]) * -0.86602540378443864676
      t2 = (input[q + 2] + input[q + 10]) * 0.98480775301220805936
      t3 = (input[q + 10] - input[q + 14]) * -0.34202014332566873304
      t0 = input[q + 6] * 0.86602540378443864676
      t1 = (input[q + 2] + input[q + 14]) * -0.64278760968653932632
      tmp[j] = t2 + t3 + t0
      tmp[j + 12] = t2 + t1 - t0
      tmp[j + 8] = t3 - t1 - t0
    }

    i = 0
    for (j = 0; j < 4; j++) {
      t0 = tmp[i]
      t1 = tmp[i + 2]
      s0 = t1 + t0
      s2 = t1 - t0
      t2 = tmp[i + 1]
      t3 = tmp[i + 3]
      s1 = (t3 + t2) * mp3_icos36[j]
      s3 = (t3 - t2) * mp3_icos36[8 - j]

      t0 = s0 + s1
      t1 = s0 - s1
      out[o + (9 + j) * 32] = t1 * win[9 + j] + buf[b + 9 + j]
      out[o + (8 - j) * 32] = t1 * win[8 - j] + buf[b + 8 - j]
      buf[b + 9 + j] = t0 * win[27 + j]
      buf[b + 8 - j] = t0 * win[26 - j]

      t0 = s2 + s3
      t1 = s2 - s3
      out[o + (17 - j) * 32] = t1 * win[17 - j] + buf[b + 17 - j]
      out[o + j * 32] = t1 * win[j] + buf[b + j]
      buf[b + 17 - j] = t0 * win[35 - j]
      buf[b + j] = t0 * win[18 + j]
      i += 4
    }

    s0 = tmp[16]
    s1 = tmp[17] * mp3_icos36[4]
    t0 = s0 + s1
    t1 = s0 - s1
    out[o + 13 * 32] = t1 * win[13] + buf[b + 13]
    out[o + 4 * 32] = t1 * win[4] + buf[b + 4]
    buf[b + 13] = t0 * win[31]
    buf[b + 4] = t0 * win[22]
  }

  function Mp3GranuleDef() {
    this.scfsi = 0
    this.part2_3_length = 0
    this.big_values = 0
    this.global_gain = 0
    this.scalefac_compress = 0
    this.block_type = 0
    this.switch_point = 0
    this.table_select = [0, 0, 0]
    this.subblock_gain = [0, 0, 0]
    this.scalefac_scale = 0
    this.count1table_select = 0
    this.region_size = [0, 0, 0] // number of huffman codes in each region
    this.preflag = 0
    this.short_start = 0
    this.long_end = 0
    this.scale_factors = new Uint8Array(40)
    this.sb_hybrid = new Float32Array(576)
  }

  // SimpleAudioDec.cpp's decoder, for MP3: the interface is in audiocodec.js. It
  // is also the MPADecodeContext of FFmpeg.
  function Mp3Audio() {
    var i
    if (!mp3_huff_vlc) {
      mp3_decode_init_static()
    }
    this.inbytesConsumed = 0
    this.outSamples = 0
    this.lastError_ = 0
    // The header.
    this.lsf = 0
    this.sample_rate_index = 0
    this.sample_rate = 0
    this.error_protection = 0
    this.mode = 0
    this.mode_ext = 0
    this.nb_channels = 0
    this.frame_size = 0
    // The end of the previous frames, up to last_buf_size, where the data of a
    // frame can begin; the data of the frame goes after it.
    this.last_buf = new Uint8Array(8192)
    this.last_buf_size = 0
    this.data_size = 0
    this.synth_buf = []
    this.synth_buf_offset = [0, 0]
    this.sb_samples = []
    this.mdct_buf = [] // previous samples, for the MDCT
    this.granules = []
    for (i = 0; i < 2; i++) {
      this.synth_buf.push(new Float32Array(512 * 2))
      this.sb_samples.push(new Float32Array(36 * MP3_SBLIMIT))
      this.mdct_buf.push(new Float32Array(MP3_SBLIMIT * 18))
      this.granules.push([new Mp3GranuleDef(), new Mp3GranuleDef()])
    }
  }

  Mp3Audio.prototype.IsOK = function () {
    return true
  }

  Mp3Audio.prototype.LastError = function () {
    return this.lastError_
  }

  Mp3Audio.prototype.GetAudioType = function () {
    return PSP_CODEC_MP3
  }

  Mp3Audio.prototype.SetChannels = function () {}

  Mp3Audio.prototype.FlushBuffers = function () {
    var ch
    for (ch = 0; ch < 2; ch++) {
      fillArray(this.synth_buf[ch], 0)
      fillArray(this.mdct_buf[ch], 0)
    }
    this.last_buf_size = 0
  }

  // Returns -1 if it's not a header, or 1 if the size of the frame is not known.
  function mp3_decode_header(s, header) {
    var mpeg25
    var index
    var bitrate_index
    if (
      (header & 0xffe00000) !== (0xffe00000 | 0) ||
      (header & (3 << 17)) === 0 ||
      (header & (0xf << 12)) === 0xf << 12 ||
      (header & (3 << 10)) === 3 << 10
    ) {
      return -1
    }
    if (header & (1 << 20)) {
      s.lsf = header & (1 << 19) ? 0 : 1
      mpeg25 = 0
    } else {
      s.lsf = 1
      mpeg25 = 1
    }
    // JS: layers 1 and 2 are not decoded, FFmpeg's decoder knows them.
    if (4 - ((header >> 17) & 3) !== 3) {
      return -1
    }
    index = (header >> 10) & 3
    s.sample_rate = mp3_freq_tab[index] >> (s.lsf + mpeg25)
    s.sample_rate_index = index + 3 * (s.lsf + mpeg25)
    s.error_protection = ((header >> 16) & 1) ^ 1
    bitrate_index = (header >> 12) & 0xf
    s.mode = (header >> 6) & 3
    s.mode_ext = (header >> 4) & 3
    s.nb_channels = s.mode === MP3_MONO ? 1 : 2
    if (bitrate_index === 0) {
      return 1
    }
    s.frame_size =
      Math.floor(
        (mp3_bitrate_tab[s.lsf][bitrate_index] * 144000) /
          (s.sample_rate << s.lsf)
      ) +
      ((header >> 9) & 1)
    return 0
  }

  // Converts region offsets to region sizes and truncates them to big_values.
  function mp3_region_offset2size(g) {
    var i
    var j = 0
    var k
    g.region_size[2] = 576 / 2
    for (i = 0; i < 3; i++) {
      k = Math.min(g.region_size[i], g.big_values)
      g.region_size[i] = k - j
      j = k
    }
  }

  function mp3_init_short_region(s, g) {
    if (g.block_type === 2) {
      g.region_size[0] = s.sample_rate_index !== 8 ? 36 / 2 : 72 / 2
    } else if (s.sample_rate_index <= 2) {
      g.region_size[0] = 36 / 2
    } else if (s.sample_rate_index !== 8) {
      g.region_size[0] = 54 / 2
    } else {
      g.region_size[0] = 108 / 2
    }
    g.region_size[1] = 576 / 2
  }

  function mp3_init_long_region(s, g, ra1, ra2) {
    var index = mp3_band_index_long[s.sample_rate_index]
    g.region_size[0] = index[ra1 + 1] >> 1
    g.region_size[1] = index[Math.min(ra1 + ra2 + 2, 22)] >> 1
  }

  function mp3_compute_band_indexes(s, g) {
    if (g.block_type === 2) {
      if (g.switch_point) {
        // The first 36 samples are long blocks (72 at 8000 Hz).
        g.long_end = s.sample_rate_index <= 2 ? 8 : 6
        g.short_start = 3
      } else {
        g.long_end = 0
        g.short_start = 0
      }
    } else {
      g.short_start = 13
      g.long_end = 22
    }
  }

  var mp3_slen = [0, 0, 0, 0]

  function mp3_lsf_sf_expand(sf, n1, n2, n3) {
    var slen = mp3_slen
    slen[3] = n3 ? sf % n3 : 0
    sf = n3 ? (sf / n3) | 0 : sf
    slen[2] = n2 ? sf % n2 : 0
    sf = n2 ? (sf / n2) | 0 : sf
    slen[1] = n1 ? sf % n1 : 0
    sf = n1 ? (sf / n1) | 0 : sf
    slen[0] = sf
  }

  var mp3_exponents = new Int16Array(576)

  function mp3_exponents_from_scale_factors(s, g) {
    var exponents = mp3_exponents
    var gain = g.global_gain - 210
    var shift = g.scalefac_scale + 1
    var bstab = mp3_band_size_long[s.sample_rate_index]
    var pretab = mp3_pretab[g.preflag]
    var p = 0
    var i
    var j
    var k
    var l
    var v0
    for (i = 0; i < g.long_end; i++) {
      v0 = gain - ((g.scale_factors[i] + pretab[i]) << shift) + 400
      for (j = bstab[i]; j > 0; j--) {
        exponents[p++] = v0
      }
    }
    if (g.short_start < 13) {
      bstab = mp3_band_size_short[s.sample_rate_index]
      k = g.long_end
      for (i = g.short_start; i < 13; i++) {
        for (l = 0; l < 3; l++) {
          v0 =
            gain -
            (g.subblock_gain[l] << 3) -
            (g.scale_factors[k++] << shift) +
            400
          for (j = bstab[i]; j > 0; j--) {
            exponents[p++] = v0
          }
        }
      }
    }
  }

  // JS: last_buf and the data of the frame are together here, so it doesn't need
  // switch_buffer. end_pos2 is where the granule should end, in bits.
  function mp3_huffman_decode(s, g, end_pos2) {
    var exponents = mp3_exponents
    var sb_hybrid = g.sb_hybrid
    var buf = s.last_buf
    var exp_table = mp3_exp_table
    var pow43 = mp3_pow43
    var pos = at3_gbIndex
    var end_pos = Math.min(end_pos2, (s.last_buf_size + s.data_size) * 8)
    var s_index = 0
    var last_pos = 0
    var i
    var j
    var p
    var v
    var x
    var y
    var vlc
    var linbits
    var scale

    // Low frequencies (called big values).
    for (i = 0; i < 3; i++) {
      j = g.region_size[i]
      if (j === 0) {
        continue
      }
      vlc = mp3_huff_vlc[mp3_huff_data[g.table_select[i]][0]]
      linbits = mp3_huff_data[g.table_select[i]][1]
      if (!vlc) {
        for (; j > 0; j--) {
          sb_hybrid[s_index] = 0
          sb_hybrid[s_index + 1] = 0
          s_index += 2
        }
        continue
      }
      // Read the code and compute each couple.
      for (; j > 0; j--) {
        if (pos >= end_pos) {
          break
        }
        p = pos >> 3
        v =
          ((buf[p] << 24) |
            (buf[p + 1] << 16) |
            (buf[p + 2] << 8) |
            buf[p + 3]) <<
          (pos & 7)
        x = vlc[v >>> (32 - MP3_VLC_BITS)]
        if (x < 0) {
          x = vlc[(-x >> 4) + ((v << MP3_VLC_BITS) >>> (32 - (-x & 15)))]
        }
        pos += x & 31
        y = (x >> 5) & 15
        x >>= 9
        if (!(x | y)) {
          sb_hybrid[s_index] = 0
          sb_hybrid[s_index + 1] = 0
          s_index += 2
          continue
        }
        scale = exp_table[exponents[s_index]]
        if (x) {
          if (x === 15 && linbits) {
            at3_gbIndex = pos
            x += at3_get_bits(linbits)
            pos += linbits
          }
          v = pow43[x] * scale
          sb_hybrid[s_index] = (buf[pos >> 3] >> (7 - (pos & 7))) & 1 ? -v : v
          pos++
        } else {
          sb_hybrid[s_index] = 0
        }
        if (y) {
          if (y === 15 && linbits) {
            at3_gbIndex = pos
            y += at3_get_bits(linbits)
            pos += linbits
          }
          v = pow43[y] * scale
          sb_hybrid[s_index + 1] =
            (buf[pos >> 3] >> (7 - (pos & 7))) & 1 ? -v : v
          pos++
        } else {
          sb_hybrid[s_index + 1] = 0
        }
        s_index += 2
      }
    }

    // High frequencies: groups of four values of 0, 1 or -1.
    vlc = mp3_quad_vlc[g.count1table_select]
    while (s_index <= 572) {
      if (pos >= end_pos) {
        if (pos > end_pos2 && last_pos) {
          // Some encoders generate an incorrect size for this part. We must go
          // back into the data.
          s_index -= 4
          pos = last_pos
        }
        break
      }
      last_pos = pos
      p = pos >> 3
      v = vlc.table[
        ((((buf[p] << 8) | buf[p + 1]) << (pos & 7)) & 0xffff) >>
          (16 - vlc.bits)
      ]
      pos += v & 15
      v >>= 4
      for (i = 3; i >= 0; i--) {
        if ((v >> i) & 1) {
          x = exp_table[exponents[s_index]]
          sb_hybrid[s_index] = (buf[pos >> 3] >> (7 - (pos & 7))) & 1 ? -x : x
          pos++
        } else {
          sb_hybrid[s_index] = 0
        }
        s_index++
      }
    }
    for (; s_index < 576; s_index++) {
      sb_hybrid[s_index] = 0
    }
    // Skip the extension bits.
    at3_gbIndex = end_pos2
  }

  var mp3_reorder_tmp = new Float32Array(576)

  // Reorders short blocks from bitstream order to interleaved order.
  function mp3_reorder_block(s, g) {
    var sb_hybrid = g.sb_hybrid
    var tmp = mp3_reorder_tmp
    var ptr = 0
    var len
    var i
    var j
    var k
    if (g.block_type !== 2) {
      return
    }
    if (g.switch_point) {
      ptr = s.sample_rate_index !== 8 ? 36 : 72
    }
    for (i = g.short_start; i < 13; i++) {
      len = mp3_band_size_short[s.sample_rate_index][i]
      k = 0
      for (j = 0; j < len; j++) {
        tmp[k++] = sb_hybrid[ptr + j]
        tmp[k++] = sb_hybrid[ptr + len + j]
        tmp[k++] = sb_hybrid[ptr + 2 * len + j]
      }
      for (j = 0; j < k; j++) {
        sb_hybrid[ptr++] = tmp[j]
      }
    }
  }

  // The bands of the second channel without data take the first one's, scaled by
  // v1 and v2 (intensity stereo).
  function mp3_intensity_stereo(tab0, tab1, p, len, v1, v2) {
    var end = p + len
    var tmp0
    for (; p < end; p++) {
      tmp0 = tab0[p]
      tab0[p] = tmp0 * v1
      tab1[p] = tmp0 * v2
    }
  }

  function mp3_ms_stereo(tab0, tab1, p, len, scale) {
    var end = p + len
    var tmp0
    var tmp1
    for (; p < end; p++) {
      tmp0 = tab0[p]
      tmp1 = tab1[p]
      tab0[p] = (tmp0 + tmp1) * scale
      tab1[p] = (tmp0 - tmp1) * scale
    }
  }

  function mp3_non_zero(tab, p, len) {
    var end = p + len
    for (; p < end; p++) {
      if (tab[p] !== 0) {
        return true
      }
    }
    return false
  }

  var mp3_non_zero_found_short = [false, false, false]

  function mp3_compute_stereo(s, g0, g1) {
    var tab0 = g0.sb_hybrid
    var tab1 = g1.sb_hybrid
    var found = mp3_non_zero_found_short
    var ms = s.mode_ext & MP3_EXT_MS_STEREO
    var non_zero_found
    var is_tab
    var sf_max
    var sf
    var len
    var p
    var i
    var k
    var l
    if (!(s.mode_ext & MP3_EXT_I_STEREO)) {
      if (ms) {
        // The 1/sqrt(2) normalization factor is included in the global gain.
        mp3_ms_stereo(tab0, tab1, 0, 576, 1)
      }
      return
    }
    if (!s.lsf) {
      is_tab = mp3_is_table
      sf_max = 7
    } else {
      is_tab = mp3_is_table_lsf[g1.scalefac_compress & 1]
      sf_max = 16
    }
    p = 576
    found[0] = false
    found[1] = false
    found[2] = false
    k = (13 - g1.short_start) * 3 + g1.long_end - 3
    for (i = 12; i >= g1.short_start; i--) {
      // For the last band, use the previous scale factor.
      if (i !== 11) {
        k -= 3
      }
      len = mp3_band_size_short[s.sample_rate_index][i]
      for (l = 2; l >= 0; l--) {
        p -= len
        // Once there is a band which is not zero, no more intensity stereo.
        found[l] = found[l] || mp3_non_zero(tab1, p, len)
        sf = g1.scale_factors[k + l]
        if (!found[l] && sf < sf_max) {
          mp3_intensity_stereo(tab0, tab1, p, len, is_tab[0][sf], is_tab[1][sf])
        } else if (ms) {
          mp3_ms_stereo(tab0, tab1, p, len, Math.SQRT1_2)
        }
      }
    }
    non_zero_found = found[0] || found[1] || found[2]
    for (i = g1.long_end - 1; i >= 0; i--) {
      len = mp3_band_size_long[s.sample_rate_index][i]
      p -= len
      non_zero_found = non_zero_found || mp3_non_zero(tab1, p, len)
      sf = g1.scale_factors[i === 21 ? 20 : i]
      if (!non_zero_found && sf < sf_max) {
        mp3_intensity_stereo(tab0, tab1, p, len, is_tab[0][sf], is_tab[1][sf])
      } else if (ms) {
        mp3_ms_stereo(tab0, tab1, p, len, Math.SQRT1_2)
      }
    }
  }

  function mp3_compute_antialias(g) {
    var tab = g.sb_hybrid
    var csa = mp3_csa_table
    var n = MP3_SBLIMIT - 1
    var p = 18
    var j
    var tmp0
    var tmp1
    // Only the "long" bands.
    if (g.block_type === 2) {
      if (!g.switch_point) {
        return
      }
      n = 1
    }
    for (; n > 0; n--) {
      for (j = 0; j < 8; j++) {
        tmp0 = tab[p - 1 - j]
        tmp1 = tab[p + j]
        tab[p - 1 - j] = tmp0 * csa[j * 2] - tmp1 * csa[j * 2 + 1]
        tab[p + j] = tmp0 * csa[j * 2 + 1] + tmp1 * csa[j * 2]
      }
      p += 18
    }
  }

  // sb_samples[pos...]: 18 lines of 32 bands.
  function mp3_compute_imdct(g, sb_samples, pos, buf) {
    var tab = g.sb_hybrid
    var out2 = mp3_out2
    var sblimit
    var mdct_long_end
    var win
    var ptr
    var out
    var b
    var i
    var j

    // Find the last block which is not zero.
    ptr = 576
    while (ptr >= 2 * 18) {
      ptr -= 6
      if (mp3_non_zero(tab, ptr, 6)) {
        break
      }
    }
    sblimit = ((ptr / 18) | 0) + 1

    if (g.block_type === 2) {
      mdct_long_end = g.switch_point ? 2 : 0
    } else {
      mdct_long_end = sblimit
    }

    // imdct36_blocks
    for (j = 0; j < mdct_long_end; j++) {
      win =
        mp3_mdct_win[
          (g.switch_point && j < 2 ? 0 : g.block_type) + (j & 1 ? 4 : 0)
        ]
      mp3_imdct36(sb_samples, pos + j, buf, j * 18, tab, j * 18, win)
    }

    for (; j < sblimit; j++) {
      // Select the frequency inversion.
      win = mp3_mdct_win[j & 1 ? 6 : 2]
      ptr = j * 18
      out = pos + j
      b = j * 18
      for (i = 0; i < 6; i++) {
        sb_samples[out] = buf[b + i]
        out += MP3_SBLIMIT
      }
      mp3_imdct12(tab, ptr)
      for (i = 0; i < 6; i++) {
        sb_samples[out] = out2[i] * win[i] + buf[b + i + 6]
        buf[b + i + 12] = out2[i + 6] * win[i + 6]
        out += MP3_SBLIMIT
      }
      mp3_imdct12(tab, ptr + 1)
      for (i = 0; i < 6; i++) {
        sb_samples[out] = out2[i] * win[i] + buf[b + i + 12]
        buf[b + i] = out2[i + 6] * win[i + 6]
        out += MP3_SBLIMIT
      }
      mp3_imdct12(tab, ptr + 2)
      for (i = 0; i < 6; i++) {
        buf[b + i] = out2[i] * win[i] + buf[b + i]
        buf[b + i + 6] = out2[i + 6] * win[i + 6]
        buf[b + i + 12] = 0
      }
    }
    // Zero bands: only the overlap.
    for (; j < MP3_SBLIMIT; j++) {
      out = pos + j
      b = j * 18
      for (i = 0; i < 18; i++) {
        sb_samples[out] = buf[b + i]
        buf[b + i] = 0
        out += MP3_SBLIMIT
      }
    }
  }

  function mp3_read_scale_factors(g, j, n, bits) {
    for (; n > 0; n--) {
      g.scale_factors[j++] = bits ? at3_get_bits(bits) : 0
    }
    return j
  }

  function mp3_decode_scale_factors(s, ch, gr) {
    var g = s.granules[ch][gr]
    var sc
    var slen1
    var slen2
    var tindex
    var tindex2
    var sf
    var i
    var j = 0
    var k
    var n
    if (!s.lsf) {
      // MPEG 1
      slen1 = mp3_slen_table[0][g.scalefac_compress]
      slen2 = mp3_slen_table[1][g.scalefac_compress]
      if (g.block_type === 2) {
        j = mp3_read_scale_factors(g, j, g.switch_point ? 17 : 18, slen1)
        j = mp3_read_scale_factors(g, j, 18, slen2)
        mp3_read_scale_factors(g, j, 3, 0)
        return
      }
      sc = s.granules[ch][0].scale_factors
      for (k = 0; k < 4; k++) {
        n = k === 0 ? 6 : 5
        if ((g.scfsi & (8 >> k)) === 0) {
          j = mp3_read_scale_factors(g, j, n, k < 2 ? slen1 : slen2)
        } else {
          // Simply copy them from the last granule.
          for (i = 0; i < n; i++) {
            g.scale_factors[j] = sc[j]
            j++
          }
        }
      }
      g.scale_factors[j] = 0
      return
    }
    tindex = g.block_type === 2 ? (g.switch_point ? 2 : 1) : 0
    sf = g.scalefac_compress
    if (s.mode_ext & MP3_EXT_I_STEREO && ch === 1) {
      sf >>= 1
      if (sf < 180) {
        mp3_lsf_sf_expand(sf, 6, 6, 0)
        tindex2 = 3
      } else if (sf < 244) {
        mp3_lsf_sf_expand(sf - 180, 4, 4, 0)
        tindex2 = 4
      } else {
        mp3_lsf_sf_expand(sf - 244, 3, 0, 0)
        tindex2 = 5
      }
    } else if (sf < 400) {
      mp3_lsf_sf_expand(sf, 5, 4, 4)
      tindex2 = 0
    } else if (sf < 500) {
      mp3_lsf_sf_expand(sf - 400, 5, 4, 0)
      tindex2 = 1
    } else {
      mp3_lsf_sf_expand(sf - 500, 3, 0, 0)
      tindex2 = 2
      g.preflag = 1
    }
    for (k = 0; k < 4; k++) {
      n = mp3_lsf_nsf_table[tindex2][tindex][k]
      j = mp3_read_scale_factors(g, j, n, mp3_slen[k])
    }
    mp3_read_scale_factors(g, j, 40 - j, 0)
  }

  // The main function of layer 3. The frame is at buf[start...end]. Returns the
  // number of lines of 32 samples, or AVERROR_INVALIDDATA.
  function mp3_decode_layer3(s, buf, start, end) {
    var nb_granules = s.lsf ? 1 : 2
    var main_data_begin
    var last_bits
    var bits_pos
    var g
    var gr
    var ch
    var i
    at3_init_get_bits(buf, start, end - start)
    if (s.error_protection) {
      at3_get_bits(16)
    }

    // The side info.
    if (s.lsf) {
      main_data_begin = at3_get_bits(8)
      at3_get_bits(s.nb_channels)
    } else {
      main_data_begin = at3_get_bits(9)
      at3_get_bits(s.nb_channels === 2 ? 3 : 5)
      for (ch = 0; ch < s.nb_channels; ch++) {
        s.granules[ch][0].scfsi = 0 // all the scale factors are there
        s.granules[ch][1].scfsi = at3_get_bits(4)
      }
    }
    for (gr = 0; gr < nb_granules; gr++) {
      for (ch = 0; ch < s.nb_channels; ch++) {
        g = s.granules[ch][gr]
        g.part2_3_length = at3_get_bits(12)
        g.big_values = at3_get_bits(9)
        if (g.big_values > 288) {
          return AVERROR_INVALIDDATA
        }
        g.global_gain = at3_get_bits(8)
        // If there is only MS stereo, the 1/sqrt(2) factor goes here.
        if (
          (s.mode_ext & (MP3_EXT_MS_STEREO | MP3_EXT_I_STEREO)) ===
          MP3_EXT_MS_STEREO
        ) {
          g.global_gain -= 2
        }
        g.scalefac_compress = at3_get_bits(s.lsf ? 9 : 4)
        if (at3_get_bits1()) {
          g.block_type = at3_get_bits(2)
          if (g.block_type === 0) {
            return AVERROR_INVALIDDATA
          }
          g.switch_point = at3_get_bits1()
          for (i = 0; i < 2; i++) {
            g.table_select[i] = at3_get_bits(5)
          }
          for (i = 0; i < 3; i++) {
            g.subblock_gain[i] = at3_get_bits(3)
          }
          mp3_init_short_region(s, g)
        } else {
          g.block_type = 0
          g.switch_point = 0
          for (i = 0; i < 3; i++) {
            g.table_select[i] = at3_get_bits(5)
          }
          i = at3_get_bits(4)
          mp3_init_long_region(s, g, i, at3_get_bits(3))
        }
        mp3_region_offset2size(g)
        mp3_compute_band_indexes(s, g)
        g.preflag = s.lsf ? 0 : at3_get_bits1()
        g.scalefac_scale = at3_get_bits1()
        g.count1table_select = at3_get_bits1()
      }
    }

    // The data of the frame goes after what is left of the previous ones, and
    // zeros after it.
    i = start + (at3_gbIndex >> 3)
    s.data_size = Math.max(0, end - i)
    if (s.data_size) {
      s.last_buf.set(buf.subarray(i, end), s.last_buf_size)
    }
    i = s.last_buf_size + s.data_size
    fillArray(s.last_buf, 0, i, i + 2100)
    at3_init_get_bits(s.last_buf, 0, i)

    // Granules whose data was lost.
    last_bits = s.last_buf_size * 8
    for (
      gr = 0;
      gr < nb_granules && last_bits >> 3 < main_data_begin;
      gr++
    ) {
      for (ch = 0; ch < s.nb_channels; ch++) {
        g = s.granules[ch][gr]
        last_bits += g.part2_3_length
        fillArray(g.sb_hybrid, 0)
        mp3_compute_imdct(
          g,
          s.sb_samples[ch],
          18 * gr * MP3_SBLIMIT,
          s.mdct_buf[ch]
        )
      }
    }
    // Now we get bits from the main_data_begin offset.
    at3_gbIndex = Math.max(0, last_bits - 8 * main_data_begin)

    for (; gr < nb_granules; gr++) {
      for (ch = 0; ch < s.nb_channels; ch++) {
        g = s.granules[ch][gr]
        bits_pos = at3_gbIndex
        mp3_decode_scale_factors(s, ch, gr)
        mp3_exponents_from_scale_factors(s, g)
        mp3_huffman_decode(s, g, bits_pos + g.part2_3_length)
      }
      if (s.mode === MP3_JSTEREO) {
        mp3_compute_stereo(s, s.granules[0][gr], s.granules[1][gr])
      }
      for (ch = 0; ch < s.nb_channels; ch++) {
        g = s.granules[ch][gr]
        mp3_reorder_block(s, g)
        mp3_compute_antialias(g)
        mp3_compute_imdct(
          g,
          s.sb_samples[ch],
          18 * gr * MP3_SBLIMIT,
          s.mdct_buf[ch]
        )
      }
    }
    return nb_granules * 18
  }

  // Keeps in last_buf what is left of the frame, for the next one.
  function mp3_keep_last_buf(s, buf, start, end, failed) {
    var last_buf = s.last_buf
    var pos = failed ? 0 : (at3_gbIndex + 7) >> 3
    var kept = 0
    var left = -1
    if (!failed) {
      left = s.last_buf_size + s.data_size - pos
      if (pos < s.last_buf_size) {
        kept = s.last_buf_size - pos
        left = s.data_size
        if (kept <= MP3_BACKSTEP_SIZE) {
          last_buf.set(last_buf.subarray(pos, pos + kept))
        } else {
          kept = 0
        }
      }
    }
    if (left < 0 || left > MP3_BACKSTEP_SIZE) {
      left = Math.min(MP3_BACKSTEP_SIZE, end - start)
    }
    if (left) {
      last_buf.set(buf.subarray(end - left, end), kept)
    }
    s.last_buf_size = kept + left
  }

  // 32 sub band synthesis filter. Input: 32 sub band samples, output: 32 samples.
  function mp3_synth_filter(s, ch, samples, pos, incr, line) {
    var offset = s.synth_buf_offset[ch]
    mp3_dct32(s.synth_buf[ch], offset, s.sb_samples[ch], line * MP3_SBLIMIT)
    mp3_apply_window(s.synth_buf[ch], offset, samples, pos, incr)
    s.synth_buf_offset[ch] = (offset - 32) & 511
  }

  // For when the caller doesn't want the samples.
  var mp3_no_samples = new Int16Array(1152 * 2)

  // decode_frame, and the conversion to stereo of SimpleAudioDec.cpp.
  Mp3Audio.prototype.Decode = function (
    inbuf,
    inPos,
    inbytes,
    outputChannels,
    outbuf,
    outPos
  ) {
    var start = inPos
    var end = inPos + inbytes
    var nb_frames
    var ch
    var i
    this.inbytesConsumed = 0
    this.outSamples = 0
    this.lastError_ = 0
    if (inbytes <= 0) {
      return true
    }
    while (start < end && !inbuf[start]) {
      start++
    }
    if (end - start < 4) {
      this.lastError_ = AVERROR_INVALIDDATA
      return false
    }
    i =
      (inbuf[start] << 24) |
      (inbuf[start + 1] << 16) |
      (inbuf[start + 2] << 8) |
      inbuf[start + 3]
    if (i >> 8 === 0x544147) {
      // "TAG": an ID3 tag, discard it.
      this.inbytesConsumed = end - start
      return true
    }
    if (mp3_decode_header(this, i) !== 0) {
      this.lastError_ = AVERROR_INVALIDDATA
      return false
    }
    i = Math.min(end, start + this.frame_size)
    nb_frames = mp3_decode_layer3(this, inbuf, start + 4, i)
    mp3_keep_last_buf(this, inbuf, start + 4, i, nb_frames < 0)
    if (nb_frames < 0) {
      // If there is more data in the packet, just consume the bad frame.
      if (i - start === inbytes) {
        this.lastError_ = nb_frames
        return false
      }
      this.inbytesConsumed = i - inPos
      return true
    }
    this.inbytesConsumed = i - inPos
    this.outSamples = nb_frames * 32
    if (!outbuf) {
      outbuf = mp3_no_samples
      outPos = 0
    }
    for (ch = 0; ch < this.nb_channels; ch++) {
      for (i = 0; i < nb_frames; i++) {
        mp3_synth_filter(this, ch, outbuf, outPos + i * 64 + ch, 2, i)
      }
    }
    if (this.nb_channels === 1) {
      // As libswresample does, at the same power.
      for (i = outPos + nb_frames * 64 - 2; i >= outPos; i -= 2) {
        outbuf[i] = (outbuf[i] * 23170 + 16384) >> 15
        outbuf[i + 1] = outbuf[i]
      }
    }
    return true
  }

  // sceMp3.cpp
  var AU_BUF_MIN_SIZE = 8192
  var PCM_BUF_MIN_SIZE = 9216
  var MP3_MAX_HANDLES = 2
  var mp3DecodeDelay = 2400
  var MP3_PARSE_DELAY_US = 500

  var g_mp3Map = {}
  var mp3_resourceInited = false

  function getMp3Ctx(mp3) {
    return g_mp3Map[mp3] || null
  }

  function __Mp3Init() {
    mp3_resourceInited = false
  }

  function __Mp3Shutdown() {
    g_mp3Map = {}
  }

  // The errors that most functions begin with. needInit: 0 if it works before
  // sceMp3Init. 0 if there is no error.
  function mp3_CheckHandle(mp3, needInit) {
    var ctx = getMp3Ctx(mp3)
    var err = needInit
      ? SCE_MP3_ERROR_NOT_YET_INIT_HANDLE
      : SCE_MP3_ERROR_UNRESERVED_HANDLE
    if (!ctx) {
      return mp3 >= MP3_MAX_HANDLES ? SCE_MP3_ERROR_INVALID_HANDLE : err
    }
    if ((needInit && ctx.Version < 0) || ctx.AuBuf === 0) {
      return err
    }
    return 0
  }

  function sceMp3Decode(mp3, outPcmPtr) {
    var err = mp3_CheckHandle(mp3, true)
    var pcmBytes
    if (err) {
      return err
    }
    pcmBytes = getMp3Ctx(mp3).AuDecode(outPcmPtr)
    if (pcmBytes > 0) {
      // Decode data successfully, delay the thread.
      return hleDelayResult(pcmBytes, "mp3 decode", mp3DecodeDelay)
    }
    return pcmBytes
  }

  function sceMp3ResetPlayPosition(mp3) {
    return (
      mp3_CheckHandle(mp3, true) || getMp3Ctx(mp3).AuResetPlayPosition()
    )
  }

  function sceMp3CheckStreamDataNeeded(mp3) {
    return (
      mp3_CheckHandle(mp3, false) || getMp3Ctx(mp3).AuCheckStreamDataNeeded()
    )
  }

  function sceMp3ReserveMp3Handle(mp3Addr) {
    var Au
    var handle = 0
    var count = 0
    var key
    if (!mp3_resourceInited) {
      return SCE_MP3_ERROR_NO_RESOURCE_AVAIL
    }
    for (key in g_mp3Map) {
      if (g_mp3Map.hasOwnProperty(key)) {
        count++
      }
    }
    if (count >= MP3_MAX_HANDLES) {
      return SCE_MP3_ERROR_NO_RESOURCE_AVAIL
    }
    if (mp3Addr !== 0 && !Memory_IsValidRange(mp3Addr, 32)) {
      // The PSP would crash, but might as well return a proper error.
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }

    Au = new AuCtx()
    if (mp3Addr) {
      Au.startPos = Memory_Read_U64(mp3Addr) // of the stream
      Au.endPos = Memory_Read_U64(mp3Addr + 8)
      Au.AuBuf = Memory_Read_U32(mp3Addr + 16) >>> 0 // the input
      Au.AuBufSize = Memory_Read_U32(mp3Addr + 20)
      Au.PCMBuf = Memory_Read_U32(mp3Addr + 24) >>> 0 // the output
      Au.PCMBufSize = Memory_Read_U32(mp3Addr + 28)
      if (Au.startPos >= Au.endPos) {
        return SCE_MP3_ERROR_BAD_SIZE
      }
      if (!Au.AuBuf || !Au.PCMBuf) {
        return SCE_MP3_ERROR_BAD_ADDR
      }
      if (
        Au.AuBufSize < AU_BUF_MIN_SIZE ||
        Au.PCMBufSize < PCM_BUF_MIN_SIZE
      ) {
        return SCE_MP3_ERROR_BAD_SIZE
      }
    }
    Au.SetReadPos(Au.startPos)
    Au.decoder = CreateAudioDecoder(PSP_CODEC_MP3)

    // The lowest free handle.
    while (g_mp3Map[handle]) {
      handle++
    }
    g_mp3Map[handle] = Au
    return handle
  }

  function sceMp3InitResource() {
    if (mp3_resourceInited) {
      return 0
    }
    mp3_resourceInited = true
    return hleDelayResult(0, "mp3 resource init", 200)
  }

  function sceMp3TermResource() {
    if (!mp3_resourceInited) {
      return 0
    }
    // Free any handles that are still open.
    g_mp3Map = {}
    mp3_resourceInited = false
    return hleDelayResult(0, "mp3 resource term", 100)
  }

  // From the bits of the header, or -1. version: 3 is MPEG 1, 2 MPEG 2 and 0
  // MPEG 2.5. layer: 3 is layer I, 2 layer II and 1 layer III.
  function __CalculateMp3SampleRates(bitval, mp3version) {
    if (bitval === 3 || mp3version === 1) {
      return -1
    }
    return (
      mp3_freq_tab[bitval] >> (mp3version === 3 ? 0 : mp3version === 2 ? 1 : 2)
    )
  }

  var mp3_header_bitrates = [
    [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, -1],
    [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, -1],
    [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, -1],
    [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, -1],
    [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, -1],
  ]

  function __CalculateMp3Bitrates(bitval, mp3version, mp3layer) {
    if (mp3version === 1 || mp3layer === 0) {
      return -1
    }
    if (mp3version === 3) {
      return mp3_header_bitrates[3 - mp3layer][bitval]
    }
    return mp3_header_bitrates[mp3layer === 3 ? 3 : 4][bitval]
  }

  function CalculateMp3SamplesPerFrame(versionBits, layerBits) {
    if (versionBits === 1 || layerBits === 0) {
      return -1
    }
    if (layerBits === 3) {
      return 384
    }
    return layerBits === 2 || versionBits === 3 ? 1152 : 576
  }

  // Returns the header, or 0.
  function FindMp3Header(ctx, end) {
    var addr = (ctx.AuBuf + ctx.AuStreamWorkareaSize()) >>> 0
    var ptr
    var offset
    // A header is four bytes, read at each offset.
    if (Memory_IsValidRange(addr, end)) {
      ptr = Memory_GetBytes(addr, end)
      for (offset = 0; offset + 4 <= end; ++offset) {
        // If we hit valid sync bits, then we've found a header.
        if (ptr[offset] === 0xff && (ptr[offset + 1] & 0xc0) === 0xc0) {
          return (
            (ptr[offset] << 24) |
            (ptr[offset + 1] << 16) |
            (ptr[offset + 2] << 8) |
            ptr[offset + 3]
          )
        }
      }
    }
    return 0
  }

  function sceMp3Init(mp3) {
    var sdkver = sceKernelGetCompiledSdkVersion()
    var err = mp3_CheckHandle(mp3, false)
    var ctx = getMp3Ctx(mp3)
    var header
    var layerBits
    var versionBits
    var bitrate
    var samplerate
    var totalBytes
    if (err) {
      return err
    }
    // First, let's search for the MP3 header. It can be offset by at most 1439
    // bytes. If we have an ID3 tag, we'll get past it based on frame sync.
    header = FindMp3Header(ctx, 1440)
    if (!header) {
      return hleDelayResult(
        SCE_AVCODEC_ERROR_INVALID_DATA,
        "mp3 init",
        MP3_PARSE_DELAY_US
      )
    }
    layerBits = (header >> 17) & 0x3
    versionBits = (header >> 19) & 0x3
    bitrate = __CalculateMp3Bitrates(
      (header >> 12) & 0xf,
      versionBits,
      layerBits
    )
    samplerate = __CalculateMp3SampleRates((header >> 10) & 0x3, versionBits)
    if (bitrate === 0 || bitrate === -1 || samplerate === -1) {
      return hleDelayResult(
        SCE_AVCODEC_ERROR_INVALID_DATA,
        "mp3 init",
        MP3_PARSE_DELAY_US
      )
    }
    // Before we allow init, newer SDK versions next require at least 156 bytes.
    // That happens to be the size of the first frame header for VBR.
    if (sdkver >= 0x06000000 && ctx.ReadPos() < 156) {
      return hleDelayResult(
        SCE_KERNEL_ERROR_INVALID_VALUE,
        "mp3 init",
        MP3_PARSE_DELAY_US
      )
    }

    ctx.SamplingRate = samplerate
    ctx.Channels = ((header >> 6) & 0x3) === 3 ? 1 : 2
    ctx.BitRate = bitrate
    ctx.MaxOutputSample = CalculateMp3SamplesPerFrame(versionBits, layerBits)
    ctx.freq = ctx.SamplingRate

    // More lenient than a PSP on purpose, as PPSSPP: libmp3.prx only accepts
    // other rates than 44.1kHz from a game built with SDK 3.09.05 or later, and
    // here it is refused just to a program that declares no version.
    if (samplerate !== 44100 && sdkver === 0) {
      return hleDelayResult(
        SCE_MP3_ERROR_BAD_SAMPLE_RATE,
        "mp3 init",
        MP3_PARSE_DELAY_US
      )
    }

    // Based on bitrate, we can calculate the frame size in bytes. This doesn't
    // correctly handle padding or slot size, but the PSP doesn't either. It
    // ignores the upper bits of the sizes, although they are used in cases.
    totalBytes = (ctx.endPos % 4294967296) - (ctx.startPos % 4294967296)
    ctx.FrameNum =
      Math.floor(
        (totalBytes * ctx.SamplingRate) /
          (((ctx.MaxOutputSample / 8) | 0) * ctx.BitRate * 1000)
      ) | 0
    ctx.Version = versionBits
    return hleDelayResult(0, "mp3 init", MP3_PARSE_DELAY_US)
  }

  function sceMp3GetLoopNum(mp3) {
    return mp3_CheckHandle(mp3, false) || getMp3Ctx(mp3).LoopNum
  }

  // For the information of the header, which is 0 after sceMp3LowLevelInit.
  function mp3_GetHeaderInfo(mp3, name) {
    var ctx = getMp3Ctx(mp3)
    if (ctx && ctx.Version >= 0 && ctx.AuBuf === 0) {
      return 0
    }
    return mp3_CheckHandle(mp3, true) || ctx[name]
  }

  function sceMp3GetMaxOutputSample(mp3) {
    return mp3_GetHeaderInfo(mp3, "MaxOutputSample")
  }

  function sceMp3GetSumDecodedSample(mp3) {
    return mp3_CheckHandle(mp3, false) || getMp3Ctx(mp3).SumDecodedSamples
  }

  function sceMp3SetLoopNum(mp3, loop) {
    var err = mp3_CheckHandle(mp3, false)
    if (err) {
      return err
    }
    getMp3Ctx(mp3).LoopNum = loop < 0 ? -1 : loop
    return 0
  }

  function sceMp3GetMp3ChannelNum(mp3) {
    return mp3_GetHeaderInfo(mp3, "Channels")
  }

  function sceMp3GetBitRate(mp3) {
    return mp3_GetHeaderInfo(mp3, "BitRate")
  }

  function sceMp3GetSamplingRate(mp3) {
    return mp3_GetHeaderInfo(mp3, "SamplingRate")
  }

  function sceMp3GetInfoToAddStreamData(mp3, dstPtr, towritePtr, srcposPtr) {
    return (
      mp3_CheckHandle(mp3, false) ||
      getMp3Ctx(mp3).AuGetInfoToAddStreamData(dstPtr, towritePtr, srcposPtr)
    )
  }

  function sceMp3NotifyAddStreamData(mp3, size) {
    return (
      mp3_CheckHandle(mp3, false) || getMp3Ctx(mp3).AuNotifyAddStreamData(size)
    )
  }

  function sceMp3ReleaseMp3Handle(mp3) {
    if (getMp3Ctx(mp3)) {
      delete g_mp3Map[mp3]
      return 0
    }
    // A double free is intentionally a zero result.
    return mp3 >= MP3_MAX_HANDLES ? SCE_MP3_ERROR_INVALID_HANDLE : 0
  }

  // Not implemented in PPSSPP either: they report success.
  function sceMp3EndEntry() {
    return 0
  }

  function sceMp3StartEntry() {
    return 0
  }

  function sceMp3GetFrameNum(mp3) {
    return mp3_CheckHandle(mp3, true) || getMp3Ctx(mp3).FrameNum
  }

  function sceMp3GetMPEGVersion(mp3) {
    var ctx = getMp3Ctx(mp3)
    if (ctx && ctx.Version < 0) {
      // Seems to be the wrong error code.
      return SCE_MP3_ERROR_UNRESERVED_HANDLE
    }
    if (ctx && ctx.AuBuf === 0) {
      return 0
    }
    // Tests have not revealed how to expose more than "3" here as a result.
    return mp3_CheckHandle(mp3, false) || ctx.Version
  }

  function sceMp3ResetPlayPositionByFrame(mp3, frame) {
    var err = mp3_CheckHandle(mp3, true)
    var ctx = getMp3Ctx(mp3)
    if (err) {
      return err
    }
    if (frame >>> 0 >= ctx.FrameNum >>> 0) {
      return SCE_MP3_ERROR_BAD_RESET_FRAME
    }
    return ctx.AuResetPlayPositionByFrame(frame)
  }

  function sceMp3LowLevelInit(mp3) {
    var ctx = new AuCtx()
    ctx.decoder = CreateAudioDecoder(PSP_CODEC_MP3)
    // It closes the audio if mp3 already exists.
    g_mp3Map[mp3] = ctx
    // Indicate that we've run low level init by setting version to 1.
    ctx.Version = 1
    return hleDelayResult(0, "mp3 low level", 600)
  }

  // The biggest frame: 1152 stereo samples.
  var mp3_lowLevelSamples = new Int16Array(1152 * 2)

  // Used by SD Gundam Overworld for custom BGM, and Heroes VS. sourceAddr has the
  // stream, and samplesAddr gets the samples.
  function sceMp3LowLevelDecode(
    mp3,
    sourceAddr,
    sourceBytesConsumedAddr,
    samplesAddr,
    sampleBytesAddr
  ) {
    var ctx = getMp3Ctx(mp3)
    var decoder
    var outBytes
    if (!ctx) {
      return SCE_MP3_ERROR_INVALID_HANDLE
    }
    if (
      !Memory_IsValidAddress(sourceAddr) ||
      !Memory_IsValidAddress(samplesAddr) ||
      !Memory_IsValidRange(sourceBytesConsumedAddr, 4) ||
      !Memory_IsValidRange(sampleBytesAddr, 4)
    ) {
      return -1
    }
    // The decoder is handed up to 4096 bytes. An MPEG-2 or 2.5 frame is half of
    // the biggest: the game's buffer may take just what this frame makes.
    decoder = ctx.decoder
    decoder.Decode(
      HEAPU8,
      Memory_Offset(sourceAddr),
      Memory_ValidSize(sourceAddr, 4096),
      2,
      mp3_lowLevelSamples,
      0
    )
    outBytes = decoder.outSamples * 4
    if (outBytes > Memory_ValidSize(samplesAddr, 1152 * 4)) {
      return -1
    }
    if (outBytes) {
      Memory_GetBytes(samplesAddr, outBytes).set(
        new Uint8Array(mp3_lowLevelSamples.buffer, 0, outBytes)
      )
    }
    Memory_Write_U32(decoder.inbytesConsumed, sourceBytesConsumedAddr)
    Memory_Write_U32(outBytes, sampleBytesAddr)
    return 0
  }

  function Register_sceMp3() {
    RegisterHLEModule("sceMp3", [
      [0x07ec321a, sceMp3ReserveMp3Handle, "sceMp3ReserveMp3Handle", "x", "x"],
      [
        0x0db149f4,
        sceMp3NotifyAddStreamData,
        "sceMp3NotifyAddStreamData",
        "i",
        "xi",
      ],
      [
        0x2a368661,
        sceMp3ResetPlayPosition,
        "sceMp3ResetPlayPosition",
        "i",
        "x",
      ],
      [
        0x354d27ea,
        sceMp3GetSumDecodedSample,
        "sceMp3GetSumDecodedSample",
        "i",
        "x",
      ],
      [0x35750070, sceMp3InitResource, "sceMp3InitResource", "i", ""],
      [0x3c2fa058, sceMp3TermResource, "sceMp3TermResource", "i", ""],
      [0x3cef484f, sceMp3SetLoopNum, "sceMp3SetLoopNum", "i", "xi"],
      [0x44e07129, sceMp3Init, "sceMp3Init", "i", "x"],
      [0x732b042a, sceMp3EndEntry, "sceMp3EndEntry", "x", ""],
      [0x7f696782, sceMp3GetMp3ChannelNum, "sceMp3GetMp3ChannelNum", "i", "x"],
      [0x87677e40, sceMp3GetBitRate, "sceMp3GetBitRate", "i", "x"],
      [
        0x87c263d1,
        sceMp3GetMaxOutputSample,
        "sceMp3GetMaxOutputSample",
        "i",
        "x",
      ],
      [0x8ab81558, sceMp3StartEntry, "sceMp3StartEntry", "x", ""],
      [0x8f450998, sceMp3GetSamplingRate, "sceMp3GetSamplingRate", "i", "x"],
      [
        0xa703fe0f,
        sceMp3GetInfoToAddStreamData,
        "sceMp3GetInfoToAddStreamData",
        "i",
        "xppp",
      ],
      [0xd021c0fb, sceMp3Decode, "sceMp3Decode", "i", "xp"],
      [
        0xd0a56296,
        sceMp3CheckStreamDataNeeded,
        "sceMp3CheckStreamDataNeeded",
        "i",
        "x",
      ],
      [0xd8f54a51, sceMp3GetLoopNum, "sceMp3GetLoopNum", "i", "x"],
      [0xf5478233, sceMp3ReleaseMp3Handle, "sceMp3ReleaseMp3Handle", "i", "x"],
      [0xae6d2027, sceMp3GetMPEGVersion, "sceMp3GetMPEGVersion", "x", "x"],
      [0x3548aec8, sceMp3GetFrameNum, "sceMp3GetFrameNum", "i", "x"],
      [
        0x0840e808,
        sceMp3ResetPlayPositionByFrame,
        "sceMp3ResetPlayPositionByFrame",
        "i",
        "xi",
      ],
      [0x1b839b83, sceMp3LowLevelInit, "sceMp3LowLevelInit", "x", "xx"],
      [0xe3ee2c81, sceMp3LowLevelDecode, "sceMp3LowLevelDecode", "x", "xxxxx"],
    ])
  }
