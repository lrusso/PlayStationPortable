  // GPU/Common/SoftwareTransformCommon.cpp, GPU/Common/TransformCommon.cpp and
  // the parts of GPU/Software/GEMath.h and .cpp that they use: the transform of
  // the vertices, with its lighting, when the shaders can not do it: rectangles,
  // points and lines (which become triangles), through mode, and the triangles
  // that need clipping or culling.
  //
  // A TransformedVertex is 10 words of a VertexBuffer (vertexdecoder.js): x, y, z,
  // pos_w, u, v, uv_w, fog (floats), color0_32 and color1_32.
  //
  // JS: the sums are done with doubles, which only differs from the C++ in the
  // last bit of some coordinates. The debugger's GetCurrentDrawAsDebugVertices is
  // left out.
  var TV_WORDS = 10

  // GEMath: the GE's own arithmetic -------------------------------------------

  // GERecip's segments: the start in units of 2^-17, and the slope in units of
  // 2^-23 per step.
  var geRecipSegments = new Int32Array([
    131072, -254, 130055, -250, 129054, -246, 128071, -243, 127099, -239,
    126143, -235, 125203, -232, 124274, -228, 123361, -225, 122461, -222,
    121574, -219, 120700, -216, 119836, -212, 118986, -209, 118150, -207,
    117323, -204, 116508, -201, 115704, -198, 114913, -196, 114130, -193,
    113358, -190, 112599, -188, 111847, -185, 111107, -183, 110375, -180,
    109654, -178, 108943, -176, 108239, -173, 107545, -171, 106861, -169,
    106184, -167, 105517, -165, 104858, -163, 104206, -161, 103563, -159,
    102927, -157, 102300, -155, 101680, -153, 101067, -151, 100463, -150, 99865,
    -148, 99273, -146, 98689, -144, 98113, -143, 97542, -141, 96977, -139,
    96421, -138, 95869, -136, 95326, -135, 94786, -133, 94255, -132, 93727,
    -130, 93207, -129, 92691, -127, 92182, -126, 91680, -125, 91180, -123,
    90688, -122, 90201, -121, 89717, -119, 89240, -118, 88769, -117, 88302,
    -116, 87838, -114, 87381, -113, 86928, -112, 86481, -111, 86037, -110,
    85599, -109, 85164, -108, 84732, -106, 84307, -105, 83885, -104, 83468,
    -103, 83055, -102, 82646, -101, 82241, -100, 81839, -99, 81442, -98, 81049,
    -97, 80659, -96, 80275, -96, 79892, -95, 79513, -94, 79138, -93, 78766, -92,
    78398, -91, 78033, -90, 77673, -90, 77315, -89, 76960, -88, 76608, -87,
    76260, -86, 75914, -85, 75574, -85, 75234, -84, 74898, -83, 74564, -82,
    74236, -82, 73908, -81, 73584, -80, 73264, -80, 72944, -79, 72628, -78,
    72316, -78, 72005, -77, 71697, -76, 71393, -76, 71090, -75, 70789, -74,
    70493, -74, 70197, -73, 69906, -73, 69615, -72, 69327, -71, 69042, -71,
    68759, -70, 68479, -70, 68200, -69, 67925, -69, 67650, -68, 67378, -67,
    67109, -67, 66841, -66, 66577, -66, 66313, -65, 66052, -65, 65793, -64,
  ])

  // GESetupRecip's segments.
  var geSetupRecipSegments = new Int32Array([
    8388735, -257, 8355952, -254, 8323568, -252, 8291440, -250, 8259552, -248,
    8227904, -246, 8196496, -244, 8165328, -242, 8134400, -240, 8103696, -238,
    8073232, -237, 8043008, -235, 8012992, -233, 7983200, -231, 7953632, -230,
    7924288, -228, 7895152, -226, 7866240, -225, 7837520, -223, 7809024, -221,
    7780736, -220, 7752640, -218, 7724752, -217, 7697072, -215, 7669584, -213,
    7642288, -212, 7615184, -210, 7588272, -209, 7561552, -208, 7535024, -206,
    7508672, -205, 7482512, -203, 7456528, -202, 7430736, -200, 7405104, -199,
    7379664, -198, 7354384, -196, 7329280, -195, 7304352, -194, 7279600, -192,
    7255008, -191, 7230576, -190, 7206320, -188, 7182208, -187, 7158272, -186,
    7134496, -185, 7110864, -183, 7087392, -182, 7064080, -181, 7040928, -180,
    7017920, -179, 6995056, -178, 6972336, -176, 6949776, -175, 6927360, -174,
    6905088, -173, 6882960, -172, 6860960, -171, 6839104, -170, 6817408, -169,
    6795824, -168, 6774384, -166, 6753088, -165, 6731920, -164, 6710880, -163,
    6689968, -162, 6669200, -161, 6648544, -160, 6628032, -159, 6607632, -158,
    6587360, -157, 6567216, -156, 6547200, -155, 6527296, -154, 6507520, -154,
    6487856, -153, 6468320, -152, 6448896, -151, 6429584, -150, 6410384, -149,
    6391312, -148, 6372352, -147, 6353488, -146, 6334752, -145, 6316128, -145,
    6297600, -144, 6279184, -143, 6260880, -142, 6242672, -141, 6224576, -140,
    6206592, -140, 6188704, -139, 6170928, -138, 6153248, -137, 6135664, -136,
    6118176, -136, 6100800, -135, 6083520, -134, 6066336, -133, 6049248, -133,
    6032256, -132, 6015360, -131, 5998544, -130, 5981840, -130, 5965232, -129,
    5948704, -128, 5932272, -128, 5915920, -127, 5899680, -126, 5883504, -125,
    5867440, -125, 5851440, -124, 5835552, -123, 5819728, -123, 5804000, -122,
    5788352, -121, 5772800, -121, 5757328, -120, 5741920, -119, 5726608, -119,
    5711392, -118, 5696240, -118, 5681168, -117, 5666176, -116, 5651264, -116,
    5636432, -115, 5621680, -114, 5606992, -114, 5592400, -113, 5577872, -113,
    5563424, -112, 5549040, -112, 5534736, -111, 5520512, -110, 5506368, -110,
    5492272, -109, 5478272, -109, 5464320, -108, 5450464, -108, 5436656, -107,
    5422928, -106, 5409264, -106, 5395680, -105, 5382160, -105, 5368704, -104,
    5355312, -104, 5341984, -103, 5328736, -103, 5315552, -102, 5302416, -102,
    5289360, -101, 5276368, -101, 5263440, -100, 5250560, -100, 5237760, -99,
    5225008, -99, 5212336, -98, 5199712, -98, 5187152, -97, 5174656, -97,
    5162208, -96, 5149840, -96, 5137520, -96, 5125248, -95, 5113056, -95,
    5100896, -94, 5088816, -94, 5076784, -93, 5064816, -93, 5052896, -92,
    5041040, -92, 5029232, -92, 5017472, -91, 5005776, -91, 4994144, -90,
    4982560, -90, 4971024, -89, 4959536, -89, 4948112, -89, 4936736, -88,
    4925408, -88, 4914144, -87, 4902928, -87, 4891760, -87, 4880640, -86,
    4869568, -86, 4858560, -85, 4847584, -85, 4836672, -85, 4825792, -84,
    4814976, -84, 4804208, -83, 4793488, -83, 4782800, -83, 4772176, -82,
    4761600, -82, 4751056, -82, 4740576, -81, 4730128, -81, 4719744, -81,
    4709392, -80, 4699088, -80, 4688816, -79, 4678608, -79, 4668432, -79,
    4658304, -78, 4648224, -78, 4638192, -78, 4628192, -77, 4618240, -77,
    4608320, -77, 4598464, -76, 4588640, -76, 4578848, -76, 4569104, -75,
    4559408, -75, 4549744, -75, 4540128, -74, 4530544, -74, 4521008, -74,
    4511520, -74, 4502048, -73, 4492640, -73, 4483264, -73, 4473920, -72,
    4464608, -72, 4455360, -72, 4446128, -71, 4436944, -71, 4427792, -71,
    4418688, -71, 4409616, -70, 4400576, -70, 4391568, -70, 4382608, -69,
    4373680, -69, 4364800, -69, 4355936, -69, 4347120, -68, 4338336, -68,
    4329600, -68, 4320880, -67, 4312208, -67, 4303568, -67, 4294960, -67,
    4286384, -66, 4277840, -66, 4269344, -66, 4260880, -66, 4252432, -65,
    4244032, -65, 4235664, -65, 4227328, -65, 4219024, -64, 4210752, -64,
    4202512, -64,
  ])

  // 2^(i - 1074)
  var ge_pow2 = new Float64Array(2098)
  var ge_f64 = new Float64Array(1)
  var ge_f64u = new Uint32Array(ge_f64.buffer)
  // The terms of GERowSum: mantissa * 2^lsbExp.
  var ge_termM = new Int32Array(4)
  var ge_termE = new Int32Array(4)
  var ge_setupExp = 0

  function GEMath_Init() {
    var v = 1
    var i
    for (i = 1074; i < 2098; i++) {
      ge_pow2[i] = v
      v *= 2
    }
    v = 1
    for (i = 1074; i >= 0; i--) {
      ge_pow2[i] = v
      v /= 2
    }
  }
  GEMath_Init()

  function ge_ldexp(v, e) {
    if (e < -1074) {
      return 0
    }
    return e > 1023 ? v * Infinity : v * ge_pow2[e + 1074]
  }

  // A product of two float24s truncated to one.
  function ProductToFloat24(d) {
    ge_f64[0] = d
    if (((ge_f64u[1] >>> 20) & 0x7ff) !== 0x7ff) {
      ge_f64u[0] = 0
      ge_f64u[1] = ge_f64u[1] & ~31
    }
    return fround(ge_f64[0])
  }

  // The GE's reciprocal. w must be a normal float24.
  function GERecip(w) {
    var bits
    var i
    var e
    var q
    i_f32[0] = w
    bits = i_s32[0]
    i = (bits >> 8) & 0x7fff
    e = ((bits >> 23) & 0xff) - 127
    q =
      (64 * geRecipSegments[(i >> 8) * 2] +
        63 +
        geRecipSegments[(i >> 8) * 2 + 1] * (i & 255)) >>
      7
    q = fround(ge_ldexp(q, -16 - e))
    return bits < 0 ? -q : q
  }

  // The adder has no guard bits: the smaller term is truncated to the precision of
  // the larger one.
  function GEAdd(a, b) {
    var ba
    var bb
    var ea
    var eb
    var emax
    var na
    var nb
    i_f32[0] = a
    i_f32[1] = b
    ba = i_s32[0]
    bb = i_s32[1]
    ea = (ba >> 23) & 0xff
    eb = (bb >> 23) & 0xff
    if (ea === 0 || eb === 0) {
      return ea === 0
        ? eb === 0
          ? 0
          : truncateToFloat24(b)
        : truncateToFloat24(a)
    }
    emax = ea > eb ? ea : eb
    na = 8 + emax - ea
    nb = 8 + emax - eb
    i_s32[0] = na >= 24 ? ba & 0x80000000 : ba & ~((1 << na) - 1)
    i_s32[1] = nb >= 24 ? bb & 0x80000000 : bb & ~((1 << nb) - 1)
    return fround(i_f32[0] + i_f32[1])
  }

  // Leaves the term k for GERowSum.
  function GEProduct(k, a, b) {
    var ba
    var bb
    var ea
    var eb
    var m
    i_f32[0] = a
    i_f32[1] = b
    ba = i_s32[0]
    bb = i_s32[1]
    ea = (ba >> 23) & 0xff
    eb = (bb >> 23) & 0xff
    if (ea === 0 || eb === 0) {
      ge_termM[k] = 0
      ge_termE[k] = -0x40000000
      return
    }
    m =
      (((ba & 0x7fffff) | 0x800000) * ((bb & 0x7fffff) | 0x800000)) / 2147483648
    ge_termM[k] = (ba ^ bb) < 0 ? -(m | 0) : m | 0
    ge_termE[k] = ea - 127 + (eb - 127) - 15
  }

  function GERowSum(count) {
    var lsbExp = -0x40000000
    var sum = 0
    var i
    var m
    var shift
    for (i = 0; i < count; i++) {
      if (ge_termE[i] > lsbExp) {
        lsbExp = ge_termE[i]
      }
    }
    for (i = 0; i < count; i++) {
      m = ge_termM[i]
      if (m !== 0) {
        shift = lsbExp - ge_termE[i]
        if (shift < 32) {
          sum += m < 0 ? -(-m >> shift) : m >> shift
        }
      }
    }
    if (sum === 0) {
      return 0
    }
    return truncateToFloat24(ge_ldexp(sum, lsbExp))
  }

  function GEClipComponent(x, y, z, m, c) {
    GEProduct(0, truncateToFloat24(x), m[c])
    GEProduct(1, truncateToFloat24(y), m[4 + c])
    GEProduct(2, truncateToFloat24(z), m[8 + c])
    GEProduct(3, 1, m[12 + c])
    return GERowSum(4)
  }

  function GECombineMatrices(out, a, b) {
    var r
    var c
    var k
    for (r = 0; r < 4; ++r) {
      for (c = 0; c < 4; ++c) {
        for (k = 0; k < 4; ++k) {
          GEProduct(k, a[r * 4 + k], b[k * 4 + c])
        }
        out[r * 4 + c] = GERowSum(4)
      }
    }
  }

  function GEViewport(clipC, clipW, scale, center) {
    var w = truncateToFloat24(clipW)
    if (w - w !== 0 || clipC - clipC !== 0 || Math.abs(w) < 1.1754943508222875e-38) {
      return fround((clipC * scale) / clipW + center)
    }
    return GEAdd(
      ProductToFloat24(ProductToFloat24(truncateToFloat24(clipC) * GERecip(w)) * scale),
      center
    )
  }

  function GEScreenZ(clipZ, clipW, zScale, zCenter) {
    return Math.floor(GEViewport(clipZ, clipW, zScale, zCenter))
  }

  // The GE's reciprocal for the setup of a triangle. The exponent is left in
  // ge_setupExp.
  function GESetupRecip(absDet) {
    var hi = Math.floor(absDet / 4294967296)
    var ex = hi ? 63 - clz32(hi) : 31 - clz32(absDet >>> 0)
    var index = Math.floor(ge_ldexp(absDet, 16 - ex)) - 65536
    ge_setupExp = ex
    return (
      (2 * geSetupRecipSegments[(index >> 8) * 2] +
        geSetupRecipSegments[(index >> 8) * 2 + 1] * (index & 255)) >>
      8
    )
  }

  function GESpriteUPlaneExact(left, top, right, bottom, sLeft, sRight) {
    var det = (right - left) * (bottom - top)
    var larger = Math.max(Math.abs(sLeft), Math.abs(sRight))
    var shift = 0
    var n
    var q
    var kx
    if (det <= 0) {
      return false
    }
    if (larger !== 0) {
      // ilogb
      ge_f64[0] = larger
      shift = 14 - (((ge_f64u[1] >>> 20) & 0x7ff) - 1023)
    }
    n =
      (swt_trunc(ge_ldexp(sRight, shift)) - swt_trunc(ge_ldexp(sLeft, shift))) *
      (bottom - top)
    q = GESetupRecip(det)
    kx = Math.floor(ge_ldexp(n * q, -(ge_setupExp + 2)))
    return kx * det === n * 16384
  }

  function swt_trunc(f) {
    return f < 0 ? Math.ceil(f) : Math.floor(f)
  }

  // TransformCommon -----------------------------------------------------------

  // The GE's pow() for specular, powered diffuse and the spot exponent: log2 and
  // exp2 are straight lines between powers of two, which is what reading the bits
  // of a float as an integer gives.
  function PSPLightPow(x, e) {
    var t
    if (!(x > 0)) {
      return e > 0 ? 0 : 1
    }
    i_f32[0] = x
    t = fround(
      fround((e > 0 ? e : 0) * fround(i_s32[0] - 0x3f800000)) + 1065353216
    )
    i_s32[0] = t >= 0 ? (t < 2139095039 ? t : 2139095039) : 0
    return i_f32[0]
  }

  // The top 4 bits of the mantissa, and saturated below 512.
  function PSPLightExponent(e) {
    i_f32[0] = e
    if (e !== e) {
      return i_s32[0] < 0 ? 0 : 496
    }
    if (e >= 512) {
      return 496
    }
    i_s32[0] = i_s32[0] & 0xfff80000
    return i_f32[0]
  }

  // The viewer is at infinity along +z of the view space: the third column.
  function PSPViewDirection(out, viewMatrix) {
    out[0] = viewMatrix[2]
    out[1] = viewMatrix[5]
    out[2] = viewMatrix[8]
    Vec3NormalizeOr001(out)
  }

  // The texture coordinate of the environment map from the light l:
  // (N.L + 1) / 2, with L its direction or, if it does specular, the half vector.
  function PSPShadeMapCoord(l, x, y, z, nx, ny, nz, viewDir) {
    var lx = getFloat24(gstate[0x63 + l * 3])
    var ly = getFloat24(gstate[0x64 + l * 3])
    var lz = getFloat24(gstate[0x65 + l * 3])
    var len
    if (gstate_getLightType(l) !== GE_LIGHTTYPE_DIRECTIONAL) {
      lx -= x
      ly -= y
      lz -= z
    }
    len = lx * lx + ly * ly + lz * lz
    len = len > 0 ? 1 / Math.sqrt(len) : 0
    lx *= len
    ly *= len
    lz *= len
    if (gstate_isUsingSpecularLight(l)) {
      lx += viewDir[0]
      ly += viewDir[1]
      lz += viewDir[2]
      len = lx * lx + ly * ly + lz * lz
      len = len > 0 ? 1 / Math.sqrt(len) : 0
      lx *= len
      ly *= len
      lz *= len
    }
    return (lx * nx + ly * ny + lz * nz + 1) * 0.5
  }

  // Lighter: Lighter_Init takes the state of a draw, once, and Lighter_Light
  // lights a vertex. There is only one.
  var lighter_globalAmbient = new Float64Array(4)
  var lighter_emissive = new Float64Array(4)
  var lighter_ambient = new Float64Array(4)
  var lighter_diffuse = new Float64Array(4)
  var lighter_specular = new Float64Array(4)
  var lighter_viewDir = new Float64Array(3)
  var lighter_specCoef = 0
  var lighter_materialUpdate = 0
  // The lights that are on, 20 numbers each: type, specular, powered diffuse, pos,
  // dir, att, cutoff, conv and the ambient and diffuse colors (the specular one is
  // apart).
  var lighter_lights = new Float64Array(4 * 20)
  var lighter_lspecular = new Float64Array(4 * 3)
  var lighter_count = 0
  // The two colors that Lighter_Light leaves, not clamped.
  var lighter_out = new Float64Array(8)

  function lighter_RGB(out, o, col) {
    out[o] = (col & 0xff) / 255
    out[o + 1] = ((col >> 8) & 0xff) / 255
    out[o + 2] = ((col >> 16) & 0xff) / 255
  }

  function Lighter_Init(vertType) {
    var L = lighter_lights
    var l
    var o
    var i
    var len
    if (!gstate_isLightingEnabled()) {
      return
    }
    lighter_RGB(lighter_emissive, 0, gstate[0x54])
    lighter_emissive[3] = 0
    lighter_RGB(lighter_globalAmbient, 0, gstate[0x5c])
    lighter_globalAmbient[3] = (gstate[0x5d] & 0xff) / 255
    lighter_RGB(lighter_ambient, 0, gstate[0x55])
    lighter_ambient[3] = (gstate[0x58] & 0xff) / 255
    lighter_RGB(lighter_diffuse, 0, gstate[0x56])
    lighter_diffuse[3] = 1
    lighter_RGB(lighter_specular, 0, gstate[0x57])
    lighter_specular[3] = 1
    lighter_specCoef = PSPLightExponent(getFloat24(gstate[0x5b]))
    PSPViewDirection(lighter_viewDir, gstate_viewMatrix)
    lighter_materialUpdate = vertType & GE_VTYPE_COL_MASK ? gstate[0x53] & 7 : 0

    lighter_count = 0
    for (l = 0; l < 4; l++) {
      if (gstate_isLightChanEnabled(l)) {
        o = lighter_count * 20
        L[o] = gstate_getLightType(l)
        L[o + 1] = gstate_isUsingSpecularLight(l) ? 1 : 0
        L[o + 2] = gstate_isUsingPoweredDiffuseLight(l) ? 1 : 0
        for (i = 0; i < 3; i++) {
          L[o + 3 + i] = getFloat24(gstate[0x63 + l * 3 + i])
          L[o + 6 + i] = getFloat24(gstate[0x6f + l * 3 + i])
          L[o + 9 + i] = getFloat24(gstate[0x7b + l * 3 + i])
        }
        L[o + 12] = getFloat24(gstate[0x8b + l])
        L[o + 13] = PSPLightExponent(getFloat24(gstate[0x87 + l]))
        lighter_RGB(L, o + 14, gstate[0x8f + l * 3])
        lighter_RGB(L, o + 17, gstate[0x90 + l * 3])
        lighter_RGB(lighter_lspecular, lighter_count * 3, gstate[0x91 + l * 3])
        // The direction is only used normalized.
        len = Math.sqrt(
          L[o + 6] * L[o + 6] + L[o + 7] * L[o + 7] + L[o + 8] * L[o + 8]
        )
        if (len === 0) {
          L[o + 8] = 1
        } else {
          L[o + 6] /= len
          L[o + 7] /= len
          L[o + 8] /= len
        }
        lighter_count++
      }
    }
  }

  function lighter_Attenuation(o, distance) {
    var L = lighter_lights
    var f =
      1 / (L[o + 9] + L[o + 10] * distance + L[o + 11] * distance * distance)
    // Checks for the maximum first, and a NaN goes through.
    return f > 1 ? 1 : f < 0 ? 0 : f
  }

  // color: RGBA8888. x, y, z and the normal are of the world. The result is in
  // lighter_out.
  function Lighter_Light(color, x, y, z, nx, ny, nz) {
    var L = lighter_lights
    var out = lighter_out
    var amb = lighter_ambient
    var dif = lighter_diffuse
    var spe = lighter_specular
    var cr = (color & 0xff) / 255
    var cg = ((color >> 8) & 0xff) / 255
    var cb = ((color >> 16) & 0xff) / 255
    var update = lighter_materialUpdate
    var ar = update & 1 ? cr : amb[0]
    var ag = update & 1 ? cg : amb[1]
    var ab = update & 1 ? cb : amb[2]
    var aa = update & 1 ? (color >>> 24) / 255 : amb[3]
    var dr = update & 2 ? cr : dif[0]
    var dg = update & 2 ? cg : dif[1]
    var db = update & 2 ? cb : dif[2]
    var sr = update & 4 ? cr : spe[0]
    var sg = update & 4 ? cg : spe[1]
    var sb = update & 4 ? cb : spe[2]
    var r0 = lighter_globalAmbient[0] * ar + lighter_emissive[0]
    var g0 = lighter_globalAmbient[1] * ag + lighter_emissive[1]
    var b0 = lighter_globalAmbient[2] * ab + lighter_emissive[2]
    var r1 = 0
    var g1 = 0
    var b1 = 0
    var n = lighter_count
    var i
    var o
    var type
    var tx
    var ty
    var tz
    var distance
    var dot
    var facing
    var scale
    var angle
    var len
    out[3] = lighter_globalAmbient[3] * aa
    out[7] = 0
    for (i = 0, o = 0; i < n; i++, o += 20) {
      type = L[o]
      tx = L[o + 3]
      ty = L[o + 4]
      tz = L[o + 5]
      if (type !== 0) {
        tx -= x
        ty -= y
        tz -= z
      }
      distance = Math.sqrt(tx * tx + ty * ty + tz * tz)
      dot = 0
      if (distance > 0) {
        tx /= distance
        ty /= distance
        tz /= distance
        dot = tx * nx + ty * ny + tz * nz
      }
      // Specular only applies when the light is in front of the surface.
      facing = dot >= 0
      if (dot < 0) {
        dot = 0
      }
      if (L[o + 2] !== 0) {
        dot = PSPLightPow(dot, lighter_specCoef)
      }
      scale = 1
      if (type === 1) {
        scale = lighter_Attenuation(o, distance)
      } else if (type !== 0) {
        // toLight is already normal, unless it is 0: then 0, 0, 1.
        angle = distance > 0 ? tx * L[o + 6] + ty * L[o + 7] + tz * L[o + 8] : L[o + 8]
        scale =
          angle >= L[o + 12]
            ? lighter_Attenuation(o, distance) * PSPLightPow(angle, L[o + 13])
            : 0
      }
      r0 += (L[o + 14] * ar + L[o + 17] * dr * dot) * scale
      g0 += (L[o + 15] * ag + L[o + 18] * dg * dot) * scale
      b0 += (L[o + 16] * ab + L[o + 19] * db * dot) * scale
      if (facing && L[o + 1] !== 0) {
        tx += lighter_viewDir[0]
        ty += lighter_viewDir[1]
        tz += lighter_viewDir[2]
        len = Math.sqrt(tx * tx + ty * ty + tz * tz)
        dot = len === 0 ? nz : (tx * nx + ty * ny + tz * nz) / len
        if (dot > 0) {
          scale *= PSPLightPow(dot, lighter_specCoef)
          r1 += lighter_lspecular[i * 3] * sr * scale
          g1 += lighter_lspecular[i * 3 + 1] * sg * scale
          b1 += lighter_lspecular[i * 3 + 2] * sb * scale
        }
      }
    }
    out[0] = r0
    out[1] = g0
    out[2] = b0
    out[4] = r1
    out[5] = g1
    out[6] = b1
  }

  // The GE converts the fog factor to 8 bits per vertex: min(floor(256 * f), 255).
  function GEFogFactor(f) {
    var bits
    var exp
    i_f32[0] = f
    bits = i_s32[0]
    exp = bits >>> 23
    if (bits < 0 || exp <= 126 - 8) {
      return 0
    }
    if (exp > 126) {
      return 255
    }
    return ((bits & 0x7fffff) | 0x800000) >> (16 + 126 - exp)
  }

  // A channel of Vec4::ToRGBA: to the nearest, and the even one of two.
  function swt_ToU8(f) {
    var i
    f = fround(f * 255)
    if (!(f > 0)) {
      return 0
    }
    if (f >= 255) {
      return 255
    }
    i = (f + 0.5) | 0
    return i - f === 0.5 ? i & ~1 : i
  }

  // SoftwareTransformCommon ---------------------------------------------------

  var SW_DRAW_INDEXED = 0
  var SW_CLEAR = 1
  var SW_CULLED = 2 // don't draw

  function SoftwareTransformResult() {
    this.color = 0
    this.depth = 0
    this.setStencil = false
    this.stencilValue = 0
    this.drawBuffer = null
    this.drawVertexCount = 0
    this.drawIndexCount = 0
    // JS: the indices to draw start here (the C++ changes the pointer).
    this.indsStart = 0
    this.pixelMapped = false
  }

  function SoftwareTransformParams() {
    this.decoded = null // VertexBuffer
    this.transformed = null // VertexBuffer
    this.transformedExpanded = null // VertexBuffer
    this.clipInfoFlags = 0
    this.allowClear = false
    this.allowSeparateAlphaClear = false
    this.everUsedEqualDepth = false
    this.trianglesReversed = false
  }

  // What the functions below return next to their result: the number of vertices.
  var swt_numVerts = 0
  var swt_pixelMapped = false

  var swt_world44 = new Float32Array(16)
  var swt_view44 = new Float32Array(16)
  var swt_worldView = new Float32Array(16)
  var swt_geMatrix = new Float32Array(16)
  var swt_viewDir = new Float64Array(3)

  function swt_CopyVertex(D, d, S, s) {
    D[d] = S[s]
    D[d + 1] = S[s + 1]
    D[d + 2] = S[s + 2]
    D[d + 3] = S[s + 3]
    D[d + 4] = S[s + 4]
    D[d + 5] = S[s + 5]
    D[d + 6] = S[s + 6]
    D[d + 7] = S[s + 7]
    D[d + 8] = S[s + 8]
    D[d + 9] = S[s + 9]
  }

  function ShouldApplySpriteBorderFix() {
    return (
      gstate_isMagnifyFilteringEnabled() &&
      gstate_isAlphaBlendEnabled() &&
      gstate_getBlendFuncA() !== GE_SRCBLEND_FIXA &&
      gstate_isTextureAlphaUsed()
    )
  }

  // Clears on the PSP are best done by drawing a series of vertical strips in clear
  // mode. This tries to detect that.
  function IsReallyAClear(T, C, numVerts, x2, y2) {
    var originY = T[1]
    var matchcolor = C[TV_WORDS + 8]
    var matchz = T[TV_WORDS + 2]
    var i
    var o
    if (!(T[0] >= 0 && T[1] >= 0 && T[0] <= 0.5 && T[1] <= 0.5)) {
      return false
    }
    for (i = 1; i < numVerts; i++) {
      o = i * TV_WORDS
      if ((i & 1) === 0) {
        // Top left of a rectangle
        if (T[o + 1] !== originY) {
          return false
        }
        if (Math.abs(T[o] - T[o - TV_WORDS]) > 0.0625) {
          return false
        }
      } else {
        if (C[o + 8] !== matchcolor || T[o + 2] !== matchz) {
          return false
        }
        // Bottom right
        if (T[o + 1] < y2) {
          return false
        }
        if (T[o] <= T[o - TV_WORDS]) {
          return false
        }
      }
    }
    // The last strip often extends outside the drawing area: it has to cover it.
    return !(T[(numVerts - 1) * TV_WORDS] < x2)
  }

  // Whether the u plane of a sprite in through mode falls just short on the GE, so a
  // pixel center exactly on a texel edge reads the texel before. u in texels.
  function SpriteUPlaneShort(T, a, b, texW) {
    var left = a
    var right = b
    if (T[a] < T[b] !== T[a + 1] < T[b + 1]) {
      return false
    }
    if (!(T[a] <= T[b])) {
      left = b
      right = a
    }
    return !GESpriteUPlaneExact(
      swt_trunc(T[left] * 16),
      swt_trunc(Math.min(T[a + 1], T[b + 1]) * 16),
      swt_trunc(T[right] * 16),
      swt_trunc(Math.max(T[a + 1], T[b + 1]) * 16),
      T[left + 4] / texW,
      T[right + 4] / texW
    )
  }

  // For a CLUT8 depal: which byte of each pixel of the framebuffer a sprite in
  // through mode reads, or -1 if that varies across it.
  function SpriteDepalByte(T, a, b, uNudge, bytesPerPixel, xOffset) {
    var left = a
    var right = b
    var width
    var dudx
    var u
    var n
    if (T[a] < T[b] !== T[a + 1] < T[b + 1]) {
      return -1
    }
    if (!(T[a] <= T[b])) {
      left = b
      right = a
    }
    width = T[right] - T[left]
    if (width <= 0) {
      return -1
    }
    dudx = (T[right + 4] - T[left + 4]) / width
    if (dudx !== Math.floor(dudx) || dudx % bytesPerPixel !== 0) {
      return -1
    }
    u = T[left + 4] + (Math.floor(T[left]) + 0.5 - T[left]) * dudx - uNudge
    n = Math.floor(Math.floor(u * 16 + 0.015) / 16) + xOffset
    return ((n % bytesPerPixel) + bytesPerPixel) % bytesPerPixel
  }

  // Like the clip planes in the vertex shader.
  function swt_InDepthRange(z, minZ, maxZ) {
    if (minZ > 0 && Math.floor(z * 0.5 + 0.5) * 2 < minZ) {
      return false
    }
    return !(maxZ < 65535 && Math.floor(z * 0.5) * 2 > maxZ)
  }

  function swt_Through(params, prim, fmt, count) {
    var S = params.decoded.F32
    var SI = params.decoded.S32
    var T = params.transformed.F32
    var C = params.transformed.S32
    var stride = fmt.stride >> 2
    var ambient = gstate_getMaterialAmbientRGBA() | 0
    var hasColor = fmt.c0fmt !== 0
    var hasUV = fmt.uvfmt !== 0
    var uvoff = fmt.uvoff >> 2
    var c0off = fmt.c0off >> 2
    var posoff = fmt.posoff >> 2
    var uscale = 1
    var vscale = 1
    var i
    var s = 0
    var o = 0
    if (prim !== GE_PRIM_RECTANGLES) {
      // For through rectangles, this scaling is done in Expand.
      uscale = 1 / gstate_c.curTextureWidth
      vscale = 1 / gstate_c.curTextureHeight
    }
    for (i = 0; i < count; i++) {
      T[o] = S[s + posoff]
      T[o + 1] = S[s + posoff + 1]
      T[o + 2] = S[s + posoff + 2]
      T[o + 3] = 1
      if (hasUV) {
        T[o + 4] = S[s + uvoff] * uscale
        T[o + 5] = S[s + uvoff + 1] * vscale
      } else {
        T[o + 4] = 0
        T[o + 5] = 0
      }
      T[o + 6] = 1
      // The fog and color1 are never used in through mode.
      T[o + 7] = 1
      C[o + 8] = hasColor ? SI[s + c0off] : ambient
      C[o + 9] = 0
      s += stride
      o += TV_WORDS
    }
  }

  function swt_Transform(params, prim, vertType, fmt, count) {
    var S = params.decoded.F32
    var SI = params.decoded.S32
    var S8 = params.decoded.S8
    var S16 = params.decoded.S16
    var T = params.transformed.F32
    var C = params.transformed.S32
    var stride = fmt.stride >> 2
    var world = gstate_worldMatrix
    var view = GetRenderViewMatrix()
    var proj = GetRenderProjMatrix()
    var tgen = gstate_tgenMatrix
    var lit = lighter_out
    var lighting = gstate_isLightingEnabled()
    var lmode = gstate_isUsingSecondaryColor() && lighting
    var hasColor = fmt.c0fmt !== 0
    var hasUV = fmt.uvfmt !== 0
    var nrmfmt = fmt.nrmfmt
    var uvoff = fmt.uvoff >> 2
    var c0off = fmt.c0off >> 2
    var nrmoff = fmt.nrmoff >> 2
    var posoff = fmt.posoff >> 2
    var ambient = gstate_getMaterialAmbientRGBA() | 0
    var reversed = gstate_areNormalsReversed()
    var uvGenMode = gstate_getUVGenMode()
    var uvProjMode = gstate_getUVProjMode()
    var ls0 = gstate_getUVLS0()
    var ls1 = gstate_getUVLS1()
    var fogEnd = gstate_getFogCoef1()
    var fogSlope = gstate_getFogCoef2()
    var widthFactor = gstate_getTextureWidth(0) / gstate_c.curTextureWidth
    var heightFactor = gstate_getTextureHeight(0) / gstate_c.curTextureHeight
    // The depth of a rectangle is flat, so when it is right at a limit of the depth
    // range, rounding can drop or keep all of it. There, look at the depth the GE
    // would compute, and if it disagrees about the range, use it.
    var minZ = gstate_getDepthRangeMin()
    var maxZ = gstate_getDepthRangeMax()
    var checkGEDepth = prim === GE_PRIM_RECTANGLES && (minZ > 0 || maxZ < 65535)
    var zScale = gstate_getViewportZScale()
    var zCenter = gstate_getViewportZCenter()
    var geZ
    var i
    var s = 0
    var o = 0
    var px
    var py
    var pz
    var wx
    var wy
    var wz
    var nx = 0
    var ny = 0
    var nz = 1
    var wnx = 0
    var wny = 0
    var wnz = 1
    var u
    var v
    var w
    var a
    var b
    var c
    var len
    var color

    Lighter_Init(vertType)
    // UpdateFogCoef: the PSP ignores infinity and NaN.
    if (fogEnd - fogEnd !== 0) {
      fogEnd = gstate[0xcd] & 0x800000 ? -65535 : 65535
    }
    if (fogSlope - fogSlope !== 0) {
      fogSlope = gstate[0xce] & 0x800000 ? -65535 : 65535
    }
    if (uvGenMode === GE_TEXMAP_ENVIRONMENT_MAP) {
      PSPViewDirection(swt_viewDir, gstate_viewMatrix)
    }
    if (checkGEDepth) {
      ConvertMatrix4x3To4x4(swt_world44, world)
      ConvertMatrix4x3To4x4(swt_view44, gstate_viewMatrix)
      GECombineMatrices(swt_worldView, swt_world44, swt_view44)
      GECombineMatrices(swt_geMatrix, swt_worldView, gstate_projMatrix)
    }

    for (i = 0; i < count; i++) {
      px = S[s + posoff]
      py = S[s + posoff + 1]
      pz = S[s + posoff + 2]
      color = hasColor ? SI[s + c0off] : ambient
      wx = px * world[0] + py * world[3] + pz * world[6] + world[9]
      wy = px * world[1] + py * world[4] + pz * world[7] + world[10]
      wz = px * world[2] + py * world[5] + pz * world[8] + world[11]

      if (nrmfmt !== 0) {
        a = s + nrmoff
        if (nrmfmt === DEC_FLOAT_3) {
          nx = S[a]
          ny = S[a + 1]
          nz = S[a + 2]
        } else if (nrmfmt === DEC_S16_3) {
          nx = S16[a * 2] / 32768
          ny = S16[a * 2 + 1] / 32768
          nz = S16[a * 2 + 2] / 32768
        } else {
          nx = S8[a * 4] / 128
          ny = S8[a * 4 + 1] / 128
          nz = S8[a * 4 + 2] / 128
        }
        if (reversed) {
          nx = -nx
          ny = -ny
          nz = -nz
        }
        wnx = nx * world[0] + ny * world[3] + nz * world[6]
        wny = nx * world[1] + ny * world[4] + nz * world[7]
        wnz = nx * world[2] + ny * world[5] + nz * world[8]
        len = Math.sqrt(wnx * wnx + wny * wny + wnz * wnz)
        if (len === 0) {
          wnz = 1
        } else {
          wnx /= len
          wny /= len
          wnz /= len
        }
      }

      if (lighting) {
        Lighter_Light(color, wx, wy, wz, wnx, wny, wnz)
        if (lmode) {
          C[o + 8] =
            swt_ToU8(lit[0]) |
            (swt_ToU8(lit[1]) << 8) |
            (swt_ToU8(lit[2]) << 16) |
            (swt_ToU8(lit[3]) << 24)
          C[o + 9] =
            swt_ToU8(lit[4]) | (swt_ToU8(lit[5]) << 8) | (swt_ToU8(lit[6]) << 16)
        } else {
          C[o + 8] =
            swt_ToU8(lit[0] + lit[4]) |
            (swt_ToU8(lit[1] + lit[5]) << 8) |
            (swt_ToU8(lit[2] + lit[6]) << 16) |
            (swt_ToU8(lit[3]) << 24)
          C[o + 9] = 0
        }
      } else {
        C[o + 8] = color
        C[o + 9] = 0
      }

      // The texture coordinates, after the lighting: one way depends on lights.
      u = hasUV ? S[s + uvoff] : 0
      v = hasUV ? S[s + uvoff + 1] : 0
      w = 1
      if (uvGenMode === GE_TEXMAP_TEXTURE_MATRIX) {
        // Projection mapping
        if (uvProjMode === GE_PROJMAP_POSITION) {
          a = px
          b = py
          c = pz
        } else if (uvProjMode === GE_PROJMAP_UV) {
          a = u
          b = v
          c = 0
        } else {
          a = nx
          b = ny
          c = nz
          if (uvProjMode === GE_PROJMAP_NORMALIZED_NORMAL) {
            len = Math.sqrt(a * a + b * b + c * c)
            a /= len
            b /= len
            c /= len
          }
        }
        u = a * tgen[0] + b * tgen[3] + c * tgen[6] + tgen[9]
        v = a * tgen[1] + b * tgen[4] + c * tgen[7] + tgen[10]
        w = a * tgen[2] + b * tgen[5] + c * tgen[8] + tgen[11]
      } else if (uvGenMode === GE_TEXMAP_ENVIRONMENT_MAP) {
        u = PSPShadeMapCoord(ls0, wx, wy, wz, wnx, wny, wnz, swt_viewDir)
        v = PSPShadeMapCoord(ls1, wx, wy, wz, wnx, wny, wnz, swt_viewDir)
      }
      T[o + 4] = u * widthFactor
      T[o + 5] = v * heightFactor
      T[o + 6] = w

      a = wx * view[0] + wy * view[3] + wz * view[6] + view[9]
      b = wx * view[1] + wy * view[4] + wz * view[7] + view[10]
      c = wx * view[2] + wy * view[5] + wz * view[8] + view[11]
      T[o + 7] = (c + fogEnd) * fogSlope

      T[o] = a * proj[0] + b * proj[4] + c * proj[8] + proj[12]
      T[o + 1] = a * proj[1] + b * proj[5] + c * proj[9] + proj[13]
      T[o + 2] = a * proj[2] + b * proj[6] + c * proj[10] + proj[14]
      T[o + 3] = a * proj[3] + b * proj[7] + c * proj[11] + proj[15]
      if (checkGEDepth) {
        geZ = GEScreenZ(
          GEClipComponent(px, py, pz, swt_geMatrix, 2),
          GEClipComponent(px, py, pz, swt_geMatrix, 3),
          zScale,
          zCenter
        )
        if (
          swt_InDepthRange(geZ, minZ, maxZ) !==
          swt_InDepthRange((T[o + 2] * zScale) / T[o + 3] + zCenter, minZ, maxZ)
        ) {
          // Set clip Z so the projection lands on it.
          T[o + 2] = ((geZ - zCenter) * T[o + 3]) / zScale
        }
      }
      s += stride
      o += TV_WORDS
    }
  }

  // inds: a Uint16Array, whose indices start at indsStart; indsSize: how many there
  // is room for from there. prim is never a strip or a fan: the indices were already
  // made. The output is always a list of triangles: see result.indsStart.
  function RunSoftwareTransform(
    params,
    prim,
    vertType,
    decVtxFormat,
    numDecodedVerts,
    vertsSize,
    vertexCount,
    inds,
    indsStart,
    indsSize,
    result
  ) {
    var T = params.transformed.F32
    var C = params.transformed.S32
    var depth
    // Only ExpandRectangles sets this, for the draw it expands.
    gstate_c.nextDepalLockedByte = 0

    if ((vertType & GE_VTYPE_THROUGH_MASK) !== 0) {
      swt_Through(params, prim, decVtxFormat, numDecodedVerts)
      // Here is the best opportunity to try to detect rectangles used to clear the
      // screen, and replace them with real clears.
      if (
        params.allowClear &&
        numDecodedVerts > 1 &&
        prim === GE_PRIM_RECTANGLES &&
        gstate_isModeClear() &&
        IsReallyAClear(
          T,
          C,
          numDecodedVerts,
          gstate_getScissorX2() + 1,
          gstate_getScissorY2() + 1
        ) &&
        // If alpha can not be separate, it must match depth, stencil and color.
        (params.allowSeparateAlphaClear ||
          (gstate_isClearModeColorMask() === gstate_isClearModeAlphaMask() &&
            gstate_isClearModeAlphaMask() === gstate_isClearModeDepthMask())) &&
        (!gstate_isClearModeAlphaMask() || gstate_getStencilWriteMask() === 0) &&
        // The color mask applies to clears too, which a hardware clear can't do.
        (!gstate_isClearModeColorMask() || (gstate[0xe8] & 0xffffff) === 0)
      ) {
        depth = T[TV_WORDS + 2]
        depth = (depth < 0 ? 0 : depth > 65535 ? 65535 : depth) / 65535
        // Some drivers don't match drawn depth values to cleared ones, and some games
        // expect that for equal comparisons.
        if (
          !(
            params.everUsedEqualDepth &&
            gstate_isClearModeDepthMask() &&
            depth > 0 &&
            depth < 1
          )
        ) {
          result.color = C[TV_WORDS + 8] >>> 0
          result.depth = depth
          gpuStats.perFrame.numClears++
          return SW_CLEAR
        }
      }
    } else {
      swt_Transform(params, prim, vertType, decVtxFormat, numDecodedVerts)
    }

    return ProjectClipAndExpand(
      params,
      prim,
      vertexCount,
      vertType,
      inds,
      indsStart,
      indsSize,
      numDecodedVerts,
      vertsSize,
      result
    )
  }

  // Modifies the vertices in place: applies the projection and the viewport.
  function ProjectVertices(T, vertexCount) {
    var sx = gstate_getViewportXScale()
    var sy = gstate_getViewportYScale()
    var sz = gstate_getViewportZScale()
    var cx = gstate_getViewportXCenter()
    var cy = gstate_getViewportYCenter()
    var cz = gstate_getViewportZCenter()
    var end = vertexCount * TV_WORDS
    var o
    var recip
    for (o = 0; o < end; o += TV_WORDS) {
      recip = 1 / T[o + 3]
      T[o] = T[o] * sx * recip + cx
      T[o + 1] = T[o + 1] * sy * recip + cy
      T[o + 2] = T[o + 2] * sz * recip + cz
    }
  }

  function colorBlend(rgb1, rgb2, alpha) {
    var inv = 1 - alpha
    var r = ((rgb1 & 0xff) * alpha + (rgb2 & 0xff) * inv) | 0
    var g = (((rgb1 >> 8) & 0xff) * alpha + ((rgb2 >> 8) & 0xff) * inv) | 0
    var b = (((rgb1 >> 16) & 0xff) * alpha + ((rgb2 >> 16) & 0xff) * inv) | 0
    var a = ((rgb1 >>> 24) * alpha + (rgb2 >>> 24) * inv) | 0
    return r | (g << 8) | (b << 16) | (a << 24)
  }

  // Clips the triangles against the near plane (z >= -w), and drops those beyond the
  // far one. New vertices go after the others. The indices are read from inds at
  // indsIn and written at indsOut. Returns how many were written.
  function ClipTrianglesAgainstNearPlane(
    T,
    C,
    maxTransformed,
    inds,
    indsIn,
    numIndicesIn,
    indsOut,
    maxIndicesOut,
    reversed
  ) {
    var out = 0
    var numVerts = swt_numVerts
    var poly = swt_poly
    var tri = swt_tri
    var clipped = 0
    var i
    var j
    var k
    var o0
    var o1
    var o2
    var in0
    var in1
    var in2
    var a
    var b
    var d
    var t
    var len
    var next
    var p
    for (i = 0; i + 2 < numIndicesIn; i += 3) {
      tri[0] = inds[indsIn + i]
      tri[1] = inds[indsIn + i + 1]
      tri[2] = inds[indsIn + i + 2]
      o0 = tri[0] * TV_WORDS
      o1 = tri[1] * TV_WORDS
      o2 = tri[2] * TV_WORDS
      in0 = T[o0 + 2] >= -T[o0 + 3]
      in1 = T[o1 + 2] >= -T[o1 + 3]
      in2 = T[o2 + 2] >= -T[o2 + 3]
      // All beyond the far plane. The epsilon is that of the cull distances in the
      // vertex shader.
      if (
        !(T[o0 + 2] <= T[o0 + 3] + 0.0000304 / T[o0 + 3]) &&
        !(T[o1 + 2] <= T[o1 + 3] + 0.0000304 / T[o1 + 3]) &&
        !(T[o2 + 2] <= T[o2 + 3] + 0.0000304 / T[o2 + 3])
      ) {
        continue
      }
      if (in0 && in1 && in2) {
        if (out + 3 <= maxIndicesOut) {
          inds[indsOut + out] = tri[0]
          inds[indsOut + out + 1] = tri[1]
          inds[indsOut + out + 2] = tri[2]
          out += 3
        }
        continue
      }
      if (!in0 && !in1 && !in2) {
        continue
      }
      // Clipping adds two vertices and up to two triangles. Drop the triangle if they
      // don't fit.
      if (numVerts + 2 > maxTransformed || out + 6 > maxIndicesOut) {
        continue
      }
      clipped++
      swt_triIn[0] = in0 ? 1 : 0
      swt_triIn[1] = in1 ? 1 : 0
      swt_triIn[2] = in2 ? 1 : 0
      len = 0
      for (j = 0; j < 3; ++j) {
        next = j === 2 ? 0 : j + 1
        if (swt_triIn[j]) {
          poly[len++] = tri[j]
        }
        if (swt_triIn[j] !== swt_triIn[next]) {
          // Interpolate from the inside vertex, like the GE.
          a = tri[swt_triIn[j] ? j : next] * TV_WORDS
          b = tri[swt_triIn[j] ? next : j] * TV_WORDS
          t = T[b + 2] - T[a + 2] + (T[b + 3] - T[a + 3])
          t = Math.abs(t) > 0.000001 ? (-T[a + 2] - T[a + 3]) / t : 0
          t = t < 0 ? 0 : t > 1 ? 1 : t
          // LerpTransformedVertex
          d = numVerts * TV_WORDS
          for (k = 0; k < 8; k++) {
            T[d + k] = T[a + k] + (T[b + k] - T[a + k]) * t
          }
          // colorBlend is backwards.
          C[d + 8] = colorBlend(C[b + 8], C[a + 8], t)
          C[d + 9] = colorBlend(C[b + 9], C[a + 9], t)
          // Exactly on the plane.
          T[d + 2] = -T[d + 3]
          poly[len++] = numVerts++
        }
      }
      if (len === 4) {
        // One vertex (k) was outside. The GE splits the quad from the vertex before it
        // (p), giving (p, a, b) and (p, b, n), which matters when a new vertex fails the
        // range check. Rotate p to the front.
        k = !in0 ? 0 : !in1 ? 1 : 2
        p = tri[reversed ? (k + 1) % 3 : (k + 2) % 3]
        while (poly[0] !== p) {
          k = poly[0]
          poly[0] = poly[1]
          poly[1] = poly[2]
          poly[2] = poly[3]
          poly[3] = k
        }
        inds[indsOut + out + 3] = poly[0]
        inds[indsOut + out + 4] = poly[2]
        inds[indsOut + out + 5] = poly[3]
      }
      inds[indsOut + out] = poly[0]
      inds[indsOut + out + 1] = poly[1]
      inds[indsOut + out + 2] = poly[2]
      out += len === 4 ? 6 : 3
    }
    swt_numVerts = numVerts
    gpuStats.perFrame.numSoftClippedTriangles += clipped
    return out
  }
  var swt_poly = new Int32Array(4)
  var swt_tri = new Int32Array(3)
  var swt_triIn = new Int32Array(3)

  // Moves the texture coordinates of a sprite made of two triangles inwards. Note:
  // this modifies the u and v of the transformed vertices.
  function ApplySpriteBorderFixTriangles(T, inds, quad, uScale, vScale, fix) {
    var sharedA = -1
    var sharedB = -1
    var cornerA = -1
    var cornerB = -1
    var topleft
    var amount
    var du
    var dv
    var i
    var j
    var n
    // The shared edge
    for (i = 0; i < 3; i++) {
      n = inds[quad + i]
      for (j = 0; j < 3; j++) {
        if (n === inds[quad + 3 + j]) {
          if (sharedA === -1) {
            sharedA = n
          } else if (n !== sharedA) {
            sharedB = n
          }
        }
      }
    }
    if (sharedA === -1 || sharedB === -1) {
      return
    }
    // and the other two corners.
    for (i = 0; i < 6; i++) {
      n = inds[quad + i]
      if (n !== sharedA && n !== sharedB) {
        if (cornerA === -1) {
          cornerA = n
        } else {
          cornerB = n
          break
        }
      }
    }
    if (cornerA === -1 || cornerB === -1 || cornerA === cornerB) {
      return
    }
    //  SharedA ---- CornerA
    //     |     \      |
    //  CornerB ---- SharedB
    sharedA *= TV_WORDS
    sharedB *= TV_WORDS
    cornerA *= TV_WORDS
    cornerB *= TV_WORDS
    if (
      !(
        T[sharedA + 1] === T[cornerA + 1] &&
        T[sharedB + 1] === T[cornerB + 1] &&
        T[sharedA] === T[cornerB] &&
        T[sharedB] === T[cornerA] &&
        T[sharedA + 4] === T[cornerB + 4] &&
        T[sharedB + 4] === T[cornerA + 4] &&
        T[sharedA + 5] === T[cornerA + 5] &&
        T[sharedB + 5] === T[cornerB + 5]
      )
    ) {
      return
    }
    topleft = fix < 0
    fix = Math.abs(fix)
    du = T[sharedB + 4] - T[sharedA + 4]
    dv = T[sharedB + 5] - T[sharedA + 5]
    // Avoid messing with full screen sprites.
    if (du !== 0 && Math.abs(T[sharedB] - T[sharedA]) !== 480) {
      amount = du > 0 ? fix / uScale : -fix / uScale
      if (topleft) {
        T[sharedA + 4] += amount
        T[cornerB + 4] += amount
      }
      T[cornerA + 4] -= amount
      T[sharedB + 4] -= amount
    }
    if (dv !== 0 && Math.abs(T[sharedB + 1] - T[sharedA + 1]) !== 272) {
      amount = dv > 0 ? fix / vScale : -fix / vScale
      if (topleft) {
        T[sharedA + 5] += amount
        T[cornerA + 5] += amount
      }
      T[cornerB + 5] -= amount
      T[sharedB + 5] -= amount
    }
  }

  // Whether the distance between two vertices is the same in texels and pixels.
  function swt_PairPixelMapped(T, a, b, uScale, vScale) {
    a *= TV_WORDS
    b *= TV_WORDS
    return (
      Math.abs(fround((T[a + 4] - T[b + 4]) * uScale)) ===
        Math.abs(fround(T[a] - T[b])) &&
      Math.abs(fround((T[a + 5] - T[b + 5]) * vScale)) ===
        Math.abs(fround(T[a + 1] - T[b + 1]))
    )
  }

  function swt_Culled(result) {
    result.drawVertexCount = 0
    result.drawIndexCount = 0
    result.pixelMapped = false
    result.drawBuffer = null
    return SW_CULLED
  }

  function ProjectClipAndExpand(
    params,
    prim,
    vertexCount,
    vertType,
    inds,
    indsStart,
    indsSize,
    numDecodedVerts,
    vertsSize,
    result
  ) {
    var transformed = params.transformed
    var expanded = params.transformedExpanded
    var T = transformed.F32
    var throughmode = (vertType & GE_VTYPE_THROUGH_MASK) !== 0
    var drawIndexCount = 0
    var flat
    var pixelMapped
    var fix
    var out
    var zScale
    var zCenter
    var i
    var a
    var b
    var c

    swt_numVerts = numDecodedVerts
    result.indsStart = indsStart + vertexCount
    result.pixelMapped = false

    if (prim !== GE_PRIM_TRIANGLES) {
      if (!throughmode) {
        ProjectVertices(T, numDecodedVerts)
      }
      if (prim === GE_PRIM_RECTANGLES) {
        drawIndexCount = ExpandRectangles(
          vertexCount,
          vertsSize,
          inds,
          indsStart,
          indsSize,
          transformed,
          expanded,
          throughmode
        )
        if (drawIndexCount < 0) {
          return swt_Culled(result)
        }
        result.pixelMapped = swt_pixelMapped
        // The color is not known until here.
        if (gstate_isModeClear() && gstate_isClearModeAlphaMask()) {
          result.setStencil = true
          // The alpha of the bottom right of the first rectangle. Each one could fill
          // its own, but most of the time they use the same.
          result.stencilValue =
            vertexCount > 1
              ? transformed.S32[inds[indsStart + 1] * TV_WORDS + 8] >>> 24
              : 0
        }
      } else if (prim === GE_PRIM_POINTS) {
        drawIndexCount = ExpandPoints(
          vertexCount,
          vertsSize,
          inds,
          indsStart,
          indsSize,
          transformed,
          expanded
        )
        if (drawIndexCount < 0) {
          return swt_Culled(result)
        }
      } else {
        drawIndexCount = ExpandLines(
          vertexCount,
          vertsSize,
          inds,
          indsStart,
          indsSize,
          transformed,
          expanded
        )
        if (drawIndexCount < 0) {
          return swt_Culled(result)
        }
      }
      if (prim !== GE_PRIM_POINTS) {
        // An odd last vertex is not used.
        result.indsStart = indsStart + (vertexCount & ~1)
      }
      result.drawBuffer = expanded
    } else {
      // Triangles can be drawn from the buffer that is not expanded, which can get more
      // vertices at the end.
      result.drawBuffer = transformed
      result.indsStart = indsStart
      drawIndexCount = vertexCount

      flat =
        (params.clipInfoFlags & (ClipInfoFlags_Valid | ClipInfoFlags_FlatZ)) ===
        (ClipInfoFlags_Valid | ClipInfoFlags_FlatZ)
      if (
        flat &&
        gstate_isMagnifyFilteringEnabled() &&
        g_Config.bSmart2DTexFiltering &&
        !gstate_c.textureIsVideo
      ) {
        pixelMapped = true
        for (i = 0; i + 2 < vertexCount && pixelMapped; i += 3) {
          a = inds[indsStart + i]
          b = inds[indsStart + i + 1]
          c = inds[indsStart + i + 2]
          pixelMapped =
            swt_PairPixelMapped(T, a, b, gstate_c.curTextureWidth, gstate_c.curTextureHeight) &&
            swt_PairPixelMapped(T, b, c, gstate_c.curTextureWidth, gstate_c.curTextureHeight) &&
            swt_PairPixelMapped(T, c, a, gstate_c.curTextureWidth, gstate_c.curTextureHeight)
        }
        result.pixelMapped = pixelMapped
      }

      if (flat) {
        fix = ShouldApplySpriteBorderFix() ? +g_CompatFlags.SpriteBorderFix || 0 : 0
        if (fix !== 0) {
          for (i = 0; i < vertexCount - 5; i += 6) {
            ApplySpriteBorderFixTriangles(
              T,
              inds,
              indsStart + i,
              gstate_c.curTextureWidth,
              gstate_c.curTextureHeight,
              fix
            )
          }
        }
      }

      if (!throughmode) {
        // The culling and clipping don't happen in the shader here.
        out = indsStart + vertexCount
        if (gstate_isDepthClipEnabled()) {
          drawIndexCount = ClipTrianglesAgainstNearPlane(
            T,
            transformed.S32,
            Math.min(vertsSize, 65536),
            inds,
            indsStart,
            vertexCount,
            out,
            indsSize - vertexCount,
            params.trianglesReversed
          )
        } else {
          // Without depth clip, a vertex is outside when its screen Z is beyond 0 to
          // 65535 or it is behind the camera, and one of them culls the triangle.
          zScale = gstate_getViewportZScale()
          zCenter = gstate_getViewportZCenter()
          drawIndexCount = 0
          for (i = 0; i < vertexCount - 2; i += 3) {
            a = inds[indsStart + i]
            b = inds[indsStart + i + 1]
            c = inds[indsStart + i + 2]
            if (
              swt_InsideZ(T, a, zScale, zCenter) &&
              swt_InsideZ(T, b, zScale, zCenter) &&
              swt_InsideZ(T, c, zScale, zCenter)
            ) {
              inds[out + drawIndexCount] = a
              inds[out + drawIndexCount + 1] = b
              inds[out + drawIndexCount + 2] = c
              drawIndexCount += 3
            }
          }
        }
        result.indsStart = out
        ProjectVertices(T, swt_numVerts)
      }
    }

    if (gstate_isModeClear()) {
      gpuStats.perFrame.numClears++
    }
    result.drawIndexCount = drawIndexCount
    result.drawVertexCount = swt_numVerts
    return SW_DRAW_INDEXED
  }

  function swt_InsideZ(T, i, zScale, zCenter) {
    var w = T[i * TV_WORDS + 3]
    var z = fround((T[i * TV_WORDS + 2] * zScale) / w + zCenter)
    return w > 0 && z >= 0 && z < 65536
  }

  // A sprite with its corners on pixel centers (x.5), as the PS1 emulator draws them.
  function swt_OnCenter(f) {
    f -= Math.floor(f)
    return f > 0.49 && f < 0.51
  }

  function IsHalfPixelSprite(T, tl, br) {
    if (
      !swt_OnCenter(T[tl]) ||
      !swt_OnCenter(T[tl + 1]) ||
      !swt_OnCenter(T[br]) ||
      !swt_OnCenter(T[br + 1])
    ) {
      return false
    }
    return T[br] > T[tl] && T[br + 1] > T[tl + 1]
  }

  // Rectangles are not clipped: one with a vertex behind the camera or outside the
  // screen range is dropped whole. With depth clamp, a vertex past the near plane is
  // exempt from the range check.
  function swt_OutsideRange(T, v, depthClamp, zScale, zCenter) {
    var x = T[v]
    var y = T[v + 1]
    var z = T[v + 2]
    if (!(T[v + 3] > 0)) {
      return true
    }
    if (depthClamp) {
      if (zScale !== 0 && (z - zCenter) / zScale < -1) {
        return false
      }
      return !(x < 4095.96875 && y < 4095.96875 && x >= 0 && y >= 0)
    }
    return !(
      x <= 4095.96875 &&
      y < 4095.96875 &&
      x >= 0 &&
      y >= 0 &&
      z >= 0 &&
      z < 65536
    )
  }

  function swt_WriteQuadIndices(inds, o, v) {
    // Triangle: BR-TR-TL
    inds[o] = v
    inds[o + 1] = v + 1
    inds[o + 2] = v + 2
    // Triangle: BL-BR-TL
    inds[o + 3] = v + 3
    inds[o + 4] = v
    inds[o + 5] = v + 2
  }

  // The verts are in the order:  BR TR TL BL
  // The Expand functions read vertexCount indices at indsStart and write the new ones
  // after them. They return how many (-1: they don't fit), and leave the number of
  // vertices in swt_numVerts.
  function ExpandRectangles(
    vertexCount,
    vertsSize,
    inds,
    indsStart,
    indsSize,
    transformed,
    expanded,
    throughmode
  ) {
    var T = transformed.F32
    var C = transformed.S32
    var D = expanded.F32
    var DC = expanded.S32
    var uScale = 1
    var vScale = 1
    var pixelMapped = !!g_Config.bSmart2DTexFiltering && !gstate_c.textureIsVideo
    var exactlyPixelMapped =
      throughmode && gstate_c.shaderDepalMode !== ShaderDepalMode_OFF
    var fix = +g_CompatFlags.SpriteBorderFix || 0
    var fixL = 0
    var fixR = 0
    var fixT = 0
    var fixB = 0
    var depthClamp = gstate_isDepthClipEnabled()
    var zScale = gstate_getViewportZScale()
    var zCenter = gstate_getViewportZCenter()
    // The CLUT8 depal picks a byte where a pixel center can sit exactly on a byte
    // edge. The GE lands on the edge only when the u gradient of the sprite is exact;
    // otherwise it falls just short and reads the byte before. Those are moved down a
    // little: 0.03 of the GE's 1/16 texel step.
    var nudgeShortU = throughmode && gstate_c.shaderDepalMode === ShaderDepalMode_CLUT8
    var texW = gstate_getTextureWidth(0)
    var texH
    // When every pixel of the draw reads the same byte, the shader is told which.
    // -2: no sprite yet.
    var lockedByte = nudgeShortU ? -2 : -1
    var bytesPerPixel = gstate_c.depalTextureFormat === GE_FORMAT_8888 ? 4 : 2
    var snapHalf =
      !!g_CompatFlags.SnapHalfPixelSprites && gstate_isTextureMapEnabled()
    var outInds
    var outVerts = 0
    var i
    var k
    var tl
    var br
    var d
    var x1
    var y1
    var x2
    var y2
    var z
    var u1
    var v1
    var u2
    var v2
    var uNudge
    var du
    var dv
    var spriteByte
    var color0
    var color1

    // The expanded indices are written after the input ones.
    if (
      vertexCount + (vertexCount >> 1) * 6 > indsSize ||
      (vertexCount >> 1) * 4 > vertsSize
    ) {
      return -1
    }
    // An odd last vertex is not used.
    vertexCount = vertexCount & ~1
    outInds = indsStart + vertexCount

    if (throughmode) {
      uScale = 1 / gstate_c.curTextureWidth
      vScale = 1 / gstate_c.curTextureHeight
    }

    // Look for pixel mapping, two ways at once: pixelMapped (with smart 2D filtering)
    // when each rectangle is 1:1 in at least one direction, which can change what is on
    // screen; and exactlyPixelMapped when it is in both, at a whole texel, so that the
    // depal in the shader does not need to filter.
    for (i = 0; i < vertexCount && (pixelMapped || exactlyPixelMapped); i += 2) {
      tl = inds[indsStart + i] * TV_WORDS
      br = inds[indsStart + i + 1] * TV_WORDS
      x2 = fround(T[br] - T[tl])
      y2 = fround(T[br + 1] - T[tl + 1])
      u2 = fround(T[br + 4] - T[tl + 4])
      v2 = fround(T[br + 5] - T[tl + 5])
      if (x2 <= 0 || y2 <= 0) {
        pixelMapped = false
        exactlyPixelMapped = false
        break
      }
      // It counts if only one dimension is stretched.
      if (x2 !== u2 && y2 !== v2) {
        pixelMapped = false
      }
      u1 = fround(T[tl + 4] - T[tl])
      v1 = fround(T[tl + 5] - T[tl + 1])
      if (
        x2 !== u2 ||
        y2 !== v2 ||
        u1 !== Math.floor(u1) ||
        v1 !== Math.floor(v1)
      ) {
        exactlyPixelMapped = false
      }
    }

    if (fix !== 0 && !pixelMapped && ShouldApplySpriteBorderFix()) {
      fixR = Math.abs(fix) / uScale / gstate_c.curTextureWidth
      fixB = Math.abs(fix) / vScale / gstate_c.curTextureHeight
      if (fix < 0) {
        fixL = fixR
        fixT = fixB
      }
      // It moves them off the texel centers.
      exactlyPixelMapped = false
    }

    d = 0
    for (i = 0; i < vertexCount; i += 2) {
      tl = inds[indsStart + i] * TV_WORDS
      br = inds[indsStart + i + 1] * TV_WORDS
      uNudge = 0
      if (nudgeShortU) {
        if (SpriteUPlaneShort(T, tl, br, texW)) {
          uNudge = 0.03 / 16
        }
        if (lockedByte !== -1) {
          spriteByte = SpriteDepalByte(
            T,
            tl,
            br,
            uNudge,
            bytesPerPixel,
            gstate_c.curTextureXOffset
          )
          lockedByte =
            lockedByte === -2 || lockedByte === spriteByte ? spriteByte : -1
        }
      }
      if (
        !throughmode &&
        (swt_OutsideRange(T, tl, depthClamp, zScale, zCenter) ||
          swt_OutsideRange(T, br, depthClamp, zScale, zCenter))
      ) {
        continue
      }

      x1 = T[tl]
      y1 = T[tl + 1]
      x2 = T[br]
      y2 = T[br + 1]
      z = T[br + 2]
      z = z > 65535 ? 65535 : z < 0 ? 0 : z
      u2 = (T[br + 4] - fixR - uNudge) * uScale
      v2 = (T[br + 5] - fixB) * vScale
      u1 = (T[tl + 4] + fixL - uNudge) * uScale
      v1 = (T[tl + 5] + fixT) * vScale
      color0 = C[br + 8]
      color1 = C[br + 9]

      if (snapHalf && IsHalfPixelSprite(T, tl, br)) {
        // Half a pixel in texture coordinates. Plus a nudge in: a scaled sprite can
        // sample right on a texel edge.
        texH = throughmode ? 1 : gstate_getTextureHeight(0)
        du = ((0.5 * (T[br + 4] - T[tl + 4])) / (x2 - x1)) * uScale
        dv = ((0.5 * (T[br + 5] - T[tl + 5])) / (y2 - y1)) * vScale
        du = (0.015625 / (throughmode ? 1 : texW)) * uScale - du
        dv = (0.015625 / texH) * vScale - dv
        x1 -= 0.5
        y1 -= 0.5
        x2 -= 0.5
        y2 -= 0.5
        u1 += du
        u2 += du
        v1 += dv
        v2 += dv
      }

      // The four corners: BR, TR, TL, BL.
      for (k = 0; k < 4; k++) {
        D[d + 2] = z
        D[d + 3] = T[br + 3]
        D[d + 6] = T[br + 6]
        D[d + 7] = T[br + 7]
        DC[d + 8] = color0
        DC[d + 9] = color1
        d += TV_WORDS
      }
      d -= 4 * TV_WORDS
      D[d] = x2
      D[d + 1] = y2
      D[d + 4] = u2
      D[d + 5] = v2
      D[d + 10] = x2
      D[d + 11] = y1
      D[d + 20] = x1
      D[d + 21] = y1
      D[d + 24] = u1
      D[d + 25] = v1
      D[d + 30] = x1
      D[d + 31] = y2
      // RotateUV: the direction of the UVs of a rectangle depends on the relative
      // positions of the two corners. It is a swap of the two middle vertices.
      if ((x1 < x2 && y1 > y2) || (x1 > x2 && y1 < y2)) {
        D[d + 14] = u1
        D[d + 15] = v2
        D[d + 34] = u2
        D[d + 35] = v1
      } else {
        D[d + 14] = u2
        D[d + 15] = v1
        D[d + 34] = u1
        D[d + 35] = v2
      }
      d += 4 * TV_WORDS

      swt_WriteQuadIndices(inds, outInds, outVerts)
      outInds += 6
      outVerts += 4
    }
    swt_numVerts = outVerts
    swt_pixelMapped = pixelMapped || exactlyPixelMapped
    gstate_c.nextDepalLockedByte = lockedByte >= 0 ? lockedByte + 1 : 0
    return outInds - (indsStart + vertexCount)
  }

  // Converts an index buffer to make the provoking vertex the first instead of the
  // last. In place, count indices from start on.
  function IndexBufferProvokingLastToFirst(prim, inds, start, count) {
    var end
    var temp
    var i
    if (prim === GE_PRIM_LINES) {
      end = start + count - 1
      for (i = start; i < end; i += 2) {
        temp = inds[i]
        inds[i] = inds[i + 1]
        inds[i + 1] = temp
      }
    } else if (prim === GE_PRIM_TRIANGLES) {
      // Without changing the winding order.
      end = start + count - 2
      for (i = start; i < end; i += 3) {
        temp = inds[i + 2]
        inds[i + 2] = inds[i + 1]
        inds[i + 1] = inds[i]
        inds[i] = temp
      }
    }
    // The others are fine: rectangles already use the second vertex.
  }

  function ExpandLines(
    vertexCount,
    vertsSize,
    inds,
    indsStart,
    indsSize,
    transformed,
    expanded
  ) {
    var T = transformed.F32
    var C = transformed.S32
    var D = expanded.F32
    var DC = expanded.S32
    // UVs are normalized here, so this is one texel.
    var du = 1 / gstate_c.curTextureWidth
    var dv = 1 / gstate_c.curTextureHeight
    var centered = !!g_CompatFlags.CenteredLines
    var outInds
    var outVerts = 0
    var i
    var a
    var b
    var t
    var l
    var d = 0
    var ax
    var ay
    var len
    if (
      vertexCount + (vertexCount >> 1) * 6 > indsSize ||
      (vertexCount >> 1) * 4 > vertsSize
    ) {
      return -1
    }
    vertexCount = vertexCount & ~1
    outInds = indsStart + vertexCount

    for (i = 0; i < vertexCount; i += 2) {
      a = inds[indsStart + i] * TV_WORDS
      b = inds[indsStart + i + 1] * TV_WORDS
      if (centered) {
        // Lines meant to be pretty in 3D like in Echochrome: expanded in both
        // directions, half of it in each.
        ax = -(T[b + 1] - T[a + 1])
        ay = T[b] - T[a]
        len = Math.sqrt(ax * ax + ay * ay)
        ax = (ax / len) * 0.5
        ay = (ay / len) * 0.5
        swt_CopyVertex(DC, d, C, b)
        D[d] = T[b] + ax
        D[d + 1] = T[b + 1] + ay
        swt_CopyVertex(DC, d + 10, C, a)
        D[d + 10] = T[a] + ax
        D[d + 11] = T[a + 1] + ay
        swt_CopyVertex(DC, d + 20, C, a)
        D[d + 20] = T[a] - ax
        D[d + 21] = T[a + 1] - ay
        swt_CopyVertex(DC, d + 30, C, b)
        D[d + 30] = T[b] - ax
        D[d + 31] = T[b + 1] - ay
      } else {
        // Lines meant to be as close as possible to 2D drawing. The points are sorted
        // so that the perpendicular goes the right way.
        if (!(T[a + 1] <= T[b + 1])) {
          t = a
          a = b
          b = t
        }
        // t is TL and l is BL.
        if (T[a + 1] !== T[b + 1] || T[a] > T[b]) {
          t = a
          l = b
        } else {
          t = b
          l = a
        }
        ax = -(T[t + 1] - T[l + 1])
        ay = T[t] - T[l]
        len = Math.sqrt(ax * ax + ay * ay)
        ax /= len
        ay /= len
        // bottom right
        swt_CopyVertex(DC, d, C, l)
        D[d] = T[l] + ax
        D[d + 1] = T[l + 1] + ay
        D[d + 4] = T[l + 4] + ax * du * T[l + 6]
        D[d + 5] = T[l + 5] + ay * dv * T[l + 6]
        // top right
        swt_CopyVertex(DC, d + 10, C, t)
        D[d + 10] = T[t] + ax
        D[d + 11] = T[t + 1] + ay
        D[d + 14] = T[t + 4] + ax * du * T[t + 6]
        D[d + 15] = T[t + 5] + ay * dv * T[t + 6]
        // top left and bottom left
        swt_CopyVertex(DC, d + 20, C, t)
        swt_CopyVertex(DC, d + 30, C, l)
      }
      swt_WriteQuadIndices(inds, outInds, outVerts)
      d += 4 * TV_WORDS
      outInds += 6
      outVerts += 4
    }
    swt_numVerts = outVerts
    return outInds - (indsStart + vertexCount)
  }

  function ExpandPoints(
    vertexCount,
    vertsSize,
    inds,
    indsStart,
    indsSize,
    transformed,
    expanded
  ) {
    var T = transformed.F32
    var C = transformed.S32
    var D = expanded.F32
    var DC = expanded.S32
    var du = 1 / gstate_c.curTextureWidth
    var dv = 1 / gstate_c.curTextureHeight
    var outInds = indsStart + vertexCount
    var d = 0
    var i
    var s
    var u2
    var v2
    if (vertexCount * 7 > indsSize || vertexCount * 4 > vertsSize) {
      return -1
    }
    for (i = 0; i < vertexCount; ++i) {
      s = inds[indsStart + i] * TV_WORDS
      u2 = T[s + 4] + du * T[s + 6]
      v2 = T[s + 5] + dv * T[s + 6]
      // bottom right
      swt_CopyVertex(DC, d, C, s)
      D[d] = T[s] + 1
      D[d + 1] = T[s + 1] + 1
      D[d + 4] = u2
      D[d + 5] = v2
      // top right
      swt_CopyVertex(DC, d + 10, C, s)
      D[d + 10] = T[s] + 1
      D[d + 14] = u2
      // top left
      swt_CopyVertex(DC, d + 20, C, s)
      // bottom left
      swt_CopyVertex(DC, d + 30, C, s)
      D[d + 31] = T[s + 1] + 1
      D[d + 35] = v2
      swt_WriteQuadIndices(inds, outInds, i * 4)
      d += 4 * TV_WORDS
      outInds += 6
    }
    swt_numVerts = vertexCount * 4
    return vertexCount * 6
  }

  // This normalizes a set of vertices in any format to the SimpleVertex one (uv, color,
  // normal and position: 9 words), by processing away the morphing and skinning.
  // sverts: a VertexBuffer, written from the vertex lowerBound on. temp: another, for
  // the decoder. ptr: the address of the vertices (or an offset in host).
  // Returns the new type.
  var SV_WORDS = 9

  function NormalizeVertices(
    sverts,
    temp,
    ptr,
    lowerBound,
    upperBound,
    uvScale,
    dec,
    vertType,
    host
  ) {
    var fmt = dec.decFmt
    var count = upperBound + 1 - lowerBound
    var stride = fmt.stride >> 2
    var S = temp.F32
    var D = sverts.F32
    var DI = sverts.S32
    var defaultColor = gstate_getMaterialAmbientRGBA() | 0
    var d = lowerBound * SV_WORDS
    var s = 0
    var p
    var i
    dec.DecodeVerts(temp, 0, ptr + lowerBound * dec.VertexSize(), uvScale, count, host)
    for (i = 0; i < count; i++) {
      if (fmt.uvfmt !== 0) {
        p = s + (fmt.uvoff >> 2)
        D[d] = S[p]
        D[d + 1] = S[p + 1]
      } else {
        // This will get filled in during the tessellation.
        D[d] = 0
        D[d + 1] = 0
      }
      DI[d + 2] = fmt.c0fmt !== 0 ? temp.S32[s + (fmt.c0off >> 2)] : defaultColor
      p = s + (fmt.nrmoff >> 2)
      switch (fmt.nrmfmt) {
        case DEC_FLOAT_3:
          D[d + 3] = S[p]
          D[d + 4] = S[p + 1]
          D[d + 5] = S[p + 2]
          break
        case DEC_S16_3:
          D[d + 3] = temp.S16[p * 2] / 32768
          D[d + 4] = temp.S16[p * 2 + 1] / 32768
          D[d + 5] = temp.S16[p * 2 + 2] / 32768
          break
        case DEC_S8_3:
          D[d + 3] = temp.S8[p * 4] / 128
          D[d + 4] = temp.S8[p * 4 + 1] / 128
          D[d + 5] = temp.S8[p * 4 + 2] / 128
          break
        default:
          D[d + 3] = 0
          D[d + 4] = 0
          D[d + 5] = 1
      }
      p = s + (fmt.posoff >> 2)
      D[d + 6] = S[p]
      D[d + 7] = S[p + 1]
      D[d + 8] = S[p + 2]
      s += stride
      d += SV_WORDS
    }
    return (
      GE_VTYPE_TC_FLOAT |
      GE_VTYPE_COL_8888 |
      GE_VTYPE_NRM_FLOAT |
      GE_VTYPE_POS_FLOAT |
      (vertType & (GE_VTYPE_IDX_MASK | GE_VTYPE_THROUGH))
    )
  }
