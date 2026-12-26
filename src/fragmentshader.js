  // GPU/Common/FragmentShaderGenerator.cpp: the GLSL of a fragment shader from its
  // id, for GLSL ES 3.00 (WebGL 2) and 1.00 (WebGL 1, with no integers: there is
  // no depal in the shader, nor logic ops, nor masks by bit).
  //
  // The uniforms are floats and vectors of the default precision, which is lowp:
  // enough for colors. What needs more says so.

  // #version, extensions and precisions (Common/GPU/ShaderWriter.cpp).
  function gen_Header(isFragment, extensions) {
    var s = ""
    if (glcaps.webgl2) {
      s = "#version 300 es\n" + extensions
      s += isFragment
        ? "precision lowp float;\nprecision highp int;\n"
        : "precision highp float;\nprecision highp int;\n"
    } else {
      s =
        extensions +
        (isFragment ? "precision lowp float;\n" : "precision highp float;\n")
    }
    return (
      s + "#define splat3(x) vec3(x)\n#define mul(x, y) ((x) * (y))\n"
    )
  }

  // A float for GLSL, like %f.
  function gen_Float(x) {
    return x.toFixed(6)
  }

  // The four indices of the texels that ShaderDepalMode_NORMAL reads, from a
  // framebuffer of each format.
  function fs_DepalIndex(format, t, index) {
    switch (format) {
      case GE_FORMAT_565:
        return (
          "col = uvec4(" + t + ".rgb * vec3(31.99, 63.99, 31.99), 0);\n  " +
          index + " = (col.b << 0xBu) | (col.g << 0x5u) | (col.r);\n"
        )
      case GE_FORMAT_5551:
        return (
          "col = uvec4(" + t + ".rgba * vec4(31.99, 31.99, 31.99, 1.0));\n  " +
          index +
          " = (col.a << 0xFu) | (col.b << 0xAu) | (col.g << 0x5u) | (col.r);\n"
        )
      case GE_FORMAT_4444:
        return (
          "col = uvec4(" + t + ".rgba * 15.99);\n  " + index +
          " = (col.a << 0xCu) | (col.b << 0x8u) | (col.g << 0x4u) | (col.r);\n"
        )
      case GE_FORMAT_8888:
        return (
          "col = uvec4(" + t + ".rgba * 255.99);\n  " + index +
          " = (col.a << 0x18u) | (col.b << 0x10u) | (col.g << 0x8u) | (col.r);\n"
        )
      case GE_FORMAT_CLUT8:
        return index + " = uint(" + t + ".r * 255.99);\n"
      case GE_FORMAT_DEPTH16:
        return index + " = uint(" + t + ".r * 65535.99);\n"
    }
    return index + " = 0u;\n"
  }

  function fs_DepalNormal(format, uv) {
    return (
      "  highp vec2 uv = " + uv + ";\n  highp vec2 uv_round;\n" +
      "  highp vec2 tsize = vec2(textureSize(tex, 0).xy);\n" +
      "  highp vec2 fraction = vec2(0.0);\n" +
      "  bool bilinear = (u_depal_mask_shift_off_fmt >> 0x1Fu) != 0x0u;\n" +
      "  if (bilinear) {\n" +
      "    uv_round = uv * tsize - vec2(0.5, 0.5);\n" +
      "    fraction = fract(uv_round);\n" +
      // We want to take our four point samples at pixel centers.
      "    uv_round = (uv_round - fraction + vec2(0.5, 0.5)) / tsize;\n" +
      "  } else {\n" +
      "    uv_round = uv;\n" +
      "  }\n" +
      "  highp vec4 t = texture(tex, uv_round);\n" +
      "  highp vec4 t1 = textureOffset(tex, uv_round, ivec2(1, 0));\n" +
      "  highp vec4 t2 = textureOffset(tex, uv_round, ivec2(0, 1));\n" +
      "  highp vec4 t3 = textureOffset(tex, uv_round, ivec2(1, 1));\n" +
      "  uint depalMask = (u_depal_mask_shift_off_fmt & 0xFFu);\n" +
      "  uint depalShift = (u_depal_mask_shift_off_fmt >> 0x8u) & 0xFFu;\n" +
      "  uint depalOffset = ((u_depal_mask_shift_off_fmt >> 0x10u) & 0xFFu) << 0x4u;\n" +
      "  uvec4 col; uint index0; uint index1 = 0u; uint index2 = 0u; uint index3 = 0u;\n  " +
      fs_DepalIndex(format, "t", "index0") +
      "  if (bilinear) {\n  " +
      fs_DepalIndex(format, "t1", "index1") + "  " +
      fs_DepalIndex(format, "t2", "index2") + "  " +
      fs_DepalIndex(format, "t3", "index3") +
      "  }\n" +
      "  bool same = index0 == index1 && index1 == index2 && index2 == index3;\n" +
      "  index0 = ((index0 >> depalShift) & depalMask) | depalOffset;\n" +
      "  t = texelFetch(pal, ivec2(index0, 0), 0);\n" +
      "  if (bilinear && !same) {\n" +
      "    index1 = ((index1 >> depalShift) & depalMask) | depalOffset;\n" +
      "    index2 = ((index2 >> depalShift) & depalMask) | depalOffset;\n" +
      "    index3 = ((index3 >> depalShift) & depalMask) | depalOffset;\n" +
      "    t1 = texelFetch(pal, ivec2(index1, 0), 0);\n" +
      "    t2 = texelFetch(pal, ivec2(index2, 0), 0);\n" +
      "    t3 = texelFetch(pal, ivec2(index3, 0), 0);\n" +
      "    t = mix(t, t1, fraction.x);\n" +
      "    t2 = mix(t2, t3, fraction.x);\n" +
      "    t = mix(t, t2, fraction.y);\n" +
      "  }\n"
    )
  }

  // Specific mode for Test Drive. Fixes the banding.
  // Restrictions on this are checked before setting the smoothed flag. Only RGB565
  // and RGBA5551 are supported, and only the specific shifts hitting the channels
  // directly. Also, since we know the CLUT is smooth, we do not need to do the
  // bilinear filter manually, we can just lookup with the filtered value once.
  function fs_DepalSmoothed(uv) {
    return (
      "  highp vec2 uv = " + uv + ";\n" +
      "  highp vec4 t = texture(tex, uv);\n" +
      "  uint depalShift = (u_depal_mask_shift_off_fmt >> 0x8u) & 0xFFu;\n" +
      "  uint depalOffset = ((u_depal_mask_shift_off_fmt >> 0x10u) & 0xFFu) << 0x4u;\n" +
      "  uint depalFmt = (u_depal_mask_shift_off_fmt >> 0x18u) & 0x3u;\n" +
      "  highp float index0 = t.r;\n" +
      "  highp float factor = 31.0 / 256.0;\n" +
      // yes, different versions of Test Drive use different formats.
      "  if (depalFmt == 0x0u) {\n" +
      "    if (depalShift == 0x5u) { index0 = t.g; factor = 63.0 / 256.0; }\n" +
      "    else if (depalShift == 0xBu) { index0 = t.b; }\n" +
      "  } else {\n" +
      "    if (depalShift == 0x5u) { index0 = t.g; }\n" +
      "    else if (depalShift == 0xAu) { index0 = t.b; }\n" +
      "  }\n" +
      "  highp float offset = float(depalOffset) / 256.0;\n" +
      // 0.5 for 512-entry CLUT.
      "  t = texture(pal, vec2((index0 * factor + offset) * 0.5 + 0.5 / 512.0, 0.0));\n"
    )
  }

  // A framebuffer of 16 or 32 bits read as bytes that are indices.
  function fs_DepalCLUT8(format, uv, truncate) {
    var s =
      "  highp vec2 uv = " + uv + ";\n  highp vec2 uv_round;\n" +
      // The texture size in PSP pixels (u counts bytes), not the scaled
      // framebuffer's.
      "  highp vec2 tsize = 0.5 / u_texclamp.zw;\n" +
      // The GE samples at the pixel center, and all the render pixels of a PSP
      // pixel must read what its one sample does, so move to the PSP pixel's center
      // along x (which picks the byte). scale is render pixels per PSP pixel.
      "  highp float scale = float(textureSize(tex, 0).x) * 2.0 * u_texclamp.z;\n" +
      "  uv.x += (0.5 * scale - mod(gl_FragCoord.x, scale)) * dFdx(uv.x);\n" +
      // The GE truncates to 1/16 texel (gpu/probe exp57). A center exactly on a byte
      // edge (u = 1 + 2x reading a 16-bit framebuffer) lands on it only when the
      // sprite's u gradient is exact (exp256). For the others the CPU nudged u down
      // 0.03 of a step (SoftwareTransformCommon's ExpandRectangles); half that
      // covers float error.
      "  uv_round = floor(floor(uv * tsize * 16.0 + 0.015) * 0.0625);\n"
    if (format === GE_FORMAT_8888) {
      s +=
        "  int component = int(uv_round.x) & 3;\n" +
        "  uv_round.x = floor(uv_round.x * 0.25);\n"
    } else {
      s +=
        "  int component = int(uv_round.x) & 1;\n" +
        "  uv_round.x = floor(uv_round.x * 0.5);\n"
    }
    // When the CPU found that every pixel of the draw reads the same byte, use that.
    // A center that error moves across the byte edge then reads the neighboring
    // pixel's byte, which looks the same, not another channel.
    s +=
      "  if ((u_depal_mask_shift_off_fmt & 0x08000000u) != 0u) {\n" +
      "    component = int((u_depal_mask_shift_off_fmt >> 28u) & 3u);\n" +
      "  }\n" +
      "  uv_round = (uv_round + 0.5) / tsize;\n" +
      "  highp vec4 t = texture(tex, uv_round);\n" +
      "  int index;\n"
    if (format === GE_FORMAT_8888) {
      s +=
        "  if (component == 0) { index = int(t.x * 255.99); }\n" +
        "  else if (component == 1) { index = int(t.y * 255.99); }\n" +
        "  else if (component == 2) { index = int(t.z * 255.99); }\n" +
        "  else { index = int(t.w * 255.99); }\n"
    } else {
      // Rebuild the 16-bit pixel, truncating like the GE stores it, then take its
      // low or high byte.
      if (format === GE_FORMAT_565) {
        s +=
          "  int pixel = int(t.x * 31.99) | (int(t.y * 63.99) << 5) | (int(t.z * 31.99) << 11);\n"
      } else if (format === GE_FORMAT_5551) {
        s +=
          "  int pixel = int(t.x * 31.99) | (int(t.y * 31.99) << 5) | (int(t.z * 31.99) << 10) | (int(t.w) << 15);\n"
      } else {
        s +=
          "  int pixel = int(t.x * 15.99) | (int(t.y * 15.99) << 4) | (int(t.z * 15.99) << 8) | (int(t.w * 15.99) << 12);\n"
      }
      s += "  index = (pixel >> (component * 8)) & 0xFF;\n"
    }
    s +=
      "  index = int(((uint(index) >> ((u_depal_mask_shift_off_fmt >> 0x8u) & 0xFFu)) & (u_depal_mask_shift_off_fmt & 0xFFu)) | (((u_depal_mask_shift_off_fmt >> 0x10u) & 0xFFu) << 0x4u));\n"
    if (format === GE_FORMAT_565 || format === GE_FORMAT_5551) {
      // The CPU checked that the CLUT is a ramp over the high byte's indices and
      // that the index is the byte itself. Look it up at the byte's average value
      // under dithering, blue on top of green's top bits: each truncated field comes
      // out half a step below its exact value on average.
      s +=
        "  if ((u_depal_mask_shift_off_fmt & 0x40000000u) != 0u && component == 1) {\n"
      if (format === GE_FORMAT_565) {
        // 8 * (blue / 8 - 0.5) + (green / 32 - 0.5), with the channels in 0-255.
        s +=
          "    highp float smoothIndex = clamp(t.z * 255.0 + t.y * (255.0 / 32.0) - 4.5, 0.0, 255.0);\n" +
          "    int rampBase = 0;\n" +
          "    int rampTop = 255;\n"
      } else {
        // 4 * (blue / 8 - 0.5) + (green / 64 - 0.5).
        s +=
          "    highp float smoothIndex = clamp(t.z * 127.5 + t.y * (255.0 / 64.0) - 2.5, 0.0, 127.0);\n" +
          "    int rampBase = index & 0x80;\n" +
          "    int rampTop = 127;\n"
      }
      s +=
        "    int index0 = int(smoothIndex);\n" +
        "    int index1 = min(index0 + 1, rampTop);\n" +
        "    vec4 c0 = texelFetch(pal, ivec2(rampBase + index0, 0), 0);\n" +
        "    vec4 c1 = texelFetch(pal, ivec2(rampBase + index1, 0), 0);\n" +
        "    t = mix(c0, c1, smoothIndex - float(index0));\n" +
        "  } else {\n" +
        "    t = texelFetch(pal, ivec2(index, 0), 0);\n" +
        "  }\n"
    } else {
      s += "  t = texelFetch(pal, ivec2(index, 0), 0);\n"
    }
    if (truncate) {
      // This mode samples one texel even when the game asks for bilinear filtering.
      // The PSP's filter truncates (see the OFF case), so over a smooth texture it
      // comes out at about the nearest texel's color less a step. Taking that step
      // off makes a game that compares the result exactly agree with the PSP nearly
      // everywhere, without four lookups. Alpha is left alone, so that opaque stays
      // opaque.
      s += "  t.rgb = max(t.rgb - splat3(1.0 / 255.0), splat3(0.0));\n"
    }
    return s
  }

  // The factors of a blend, as code. JS: by GEBlendSrcFactor / GEBlendDstFactor;
  // the empty ones need the framebuffer and never get here.
  var fs_preSrcFactors = [
    "", // GE_SRCBLEND_DSTCOLOR
    "",
    "splat3(v.a)",
    "splat3(1.0 - v.a)",
    "", // GE_SRCBLEND_DSTALPHA
    "",
    "splat3(v.a * 2.0)",
    "splat3(1.0 - v.a * 2.0)",
    // PRE_SRC for REPLACE_BLEND_PRE_SRC_2X_ALPHA means "double the src."
    // It's close to the same, but clamping can still be an issue.
    "splat3(2.0)",
    "",
  ]
  var fs_srcFactors = [
    "destColor.rgb",
    "(splat3(1.0) - destColor.rgb)",
    "v.aaa",
    "splat3(1.0 - v.a)",
    "destColor.aaa",
    "(splat3(1.0) - destColor.aaa)",
    "v.aaa * 2.0",
    "(splat3(1.0) - v.aaa * 2.0)",
    "destColor.aaa * 2.0",
    "(splat3(1.0) - destColor.aaa * 2.0)",
  ]
  var fs_dstFactors = [
    "v.rgb",
    "(splat3(1.0) - v.rgb)",
    "v.aaa",
    "(splat3(1.0) - v.aaa)",
    "destColor.aaa",
    "(splat3(1.0) - destColor.aaa)",
    "v.aaa * 2.0",
    "(splat3(1.0) - v.aaa * 2.0)",
    "destColor.aaa * 2.0",
    "(splat3(1.0) - destColor.aaa * 2.0)",
  ]
  // What discards for each GEComparison of the alpha test.
  var fs_discardOps = ["", "", " != ", " == ", " >= ", " > ", " <= ", " < "]

  // Alpha of v32 needs to be preserved. Same equations as in the software renderer.
  // v32 is the source, and d32 the destination.
  function fs_LogicOp(op) {
    switch (op) {
      case GE_LOGIC_CLEAR:
        return "  v32 &= 0xFF000000u;\n"
      case GE_LOGIC_AND:
        return "  v32 = v32 & (d32 | 0xFF000000u);\n"
      case GE_LOGIC_AND_REVERSE:
        return "  v32 = v32 & (~d32 | 0xFF000000u);\n"
      case GE_LOGIC_AND_INVERTED:
        return "  v32 = (~v32 & (d32 & 0x00FFFFFFu)) | (v32 & 0xFF000000u);\n"
      case GE_LOGIC_NOOP:
        return "  v32 = (d32 & 0x00FFFFFFu) | (v32 & 0xFF000000u);\n"
      case GE_LOGIC_XOR:
        return "  v32 = v32 ^ (d32 & 0x00FFFFFFu);\n"
      case GE_LOGIC_OR:
        return "  v32 = v32 | (d32 & 0x00FFFFFFu);\n"
      case GE_LOGIC_NOR:
        return "  v32 = (~(v32 | d32) & 0x00FFFFFFu) | (v32 & 0xFF000000u);\n"
      case GE_LOGIC_EQUIV:
        return "  v32 = (~(v32 ^ d32) & 0x00FFFFFFu) | (v32 & 0xFF000000u);\n"
      case GE_LOGIC_INVERTED:
        return "  v32 = (~d32 & 0x00FFFFFFu) | (v32 & 0xFF000000u);\n"
      case GE_LOGIC_OR_REVERSE:
        return "  v32 = v32 | (~d32 & 0x00FFFFFFu);\n"
      case GE_LOGIC_COPY_INVERTED:
        return "  v32 = (~v32 & 0x00FFFFFFu) | (v32 & 0xFF000000u);\n"
      case GE_LOGIC_OR_INVERTED:
        return "  v32 = ((~v32 | d32) & 0x00FFFFFFu) | (v32 & 0xFF000000u);\n"
      case GE_LOGIC_NAND:
        return "  v32 = (~(v32 & d32) & 0x00FFFFFFu) | (v32 & 0xFF000000u);\n"
      case GE_LOGIC_SET:
        return "  v32 |= 0x00FFFFFFu;\n"
    }
    return "" // GE_LOGIC_COPY
  }

  // Returns a GeneratedShader, or null (with a line in the log) if the language can
  // not do it.
  function GenerateFragmentShader(id) {
    var out = new GeneratedShader()
    var es3 = glcaps.webgl2
    var bitwiseOps = glcaps.bitwiseOps
    var fullPrecision = gstate_Use(GPU_USE_FULL_PRECISION_IN_FRAGMENT)
    var testCache = gstate_Use(GPU_USE_FRAGMENT_TEST_CACHE)
    var roundDepth = gstate_Use(GPU_ROUND_FRAGMENT_DEPTH_TO_16BIT)
    var isModeClear = id.Bit(FS_BIT_CLEARMODE)
    var fsMinmaxDiscard = id.Bit(FS_BIT_MINMAX_DISCARD)
    var fsDepthClamp = id.Bit(FS_BIT_DEPTH_CLAMP)
    var texture3D = id.Bit(FS_BIT_3D_TEXTURE)
    var stencilToAlpha = id.Bits(FS_BIT_STENCIL_TO_ALPHA, 2)
    var lmode = id.Bit(FS_BIT_LMODE)
    var doTexture = id.Bit(FS_BIT_DO_TEXTURE)
    var enableFog = id.Bit(FS_BIT_ENABLE_FOG)
    var alphaTestFunc = id.AlphaTestFunc()
    var colorTestFunc = id.ColorTestFunc()
    var enableAlphaTest = alphaTestFunc !== GE_COMP_ALWAYS
    var enableColorTest = colorTestFunc !== GE_COMP_ALWAYS
    var alphaTestAgainstZero = id.Bit(FS_BIT_ALPHA_AGAINST_ZERO)
    var colorTestAgainstZero = id.Bit(FS_BIT_COLOR_AGAINST_ZERO)
    var doTextureProjection = id.Bit(FS_BIT_DO_TEXTURE_PROJ)
    var doFlatShading = id.Bit(FS_BIT_FLATSHADE)
    var shaderDepalMode = texture3D
      ? ShaderDepalMode_OFF
      : id.Bits(FS_BIT_SHADER_DEPAL_MODE, 2)
    var shaderDepalFmt = id.Bits(FS_BIT_SHADER_DEPAL_FORMAT, 3)
    // JS: the depth of a framebuffer needs a sampler of high precision too.
    var depalDepth =
      shaderDepalMode === ShaderDepalMode_NORMAL &&
      shaderDepalFmt === GE_FORMAT_DEPTH16
    var highpTexcoord =
      fullPrecision &&
      (depalDepth || shaderDepalMode === ShaderDepalMode_CLUT8)
    var colorWriteMask = id.Bit(FS_BIT_COLOR_WRITEMASK) && bitwiseOps
    var needShaderTexClamp = id.Bit(FS_BIT_SHADER_TEX_CLAMP)
    var texFunc = id.Bits(FS_BIT_TEXFUNC, 3)
    var replaceBlend = id.Bits(FS_BIT_REPLACE_BLEND, 3)
    var blueToAlpha = replaceBlend === REPLACE_BLEND_BLUE_TO_ALPHA
    var funcA = id.Bits(FS_BIT_BLENDFUNC_A, 4)
    var funcB = id.Bits(FS_BIT_BLENDFUNC_B, 4)
    var blendEq = id.Bits(FS_BIT_BLENDEQ, 3)
    var stencilType = id.Bits(FS_BIT_REPLACE_ALPHA_WITH_STENCIL_TYPE, 4)
    // Distinct from the logic op simulation support.
    var logicOp = isModeClear
      ? GE_LOGIC_COPY
      : id.Bits(FS_BIT_REPLACE_LOGIC_OP, 4)
    var replaceLogicOp = logicOp !== GE_LOGIC_COPY && bitwiseOps
    var simulateLogicOpType = id.Bits(FS_BIT_SIMULATE_LOGIC_OP_TYPE, 2)
    var readFramebufferTex =
      replaceBlend === REPLACE_BLEND_READ_FRAMEBUFFER ||
      colorWriteMask ||
      replaceLogicOp
    var writeDepth =
      (roundDepth || fsDepthClamp) &&
      glcaps.fragDepth &&
      !id.Bit(FS_BIT_NO_DEPTH_WRITE)

    // With GPU_USE_SCREEN_LINEAR_COLOR, colors and fog come scaled by w, with w in
    // v_fogdepth.y (see the vertex shader generator). The varyings can't be
    // overwritten, so the unscaled values go in locals.
    var screenLinear = gstate_Use(GPU_USE_SCREEN_LINEAR_COLOR)
    var color0 = screenLinear ? "vcolor0" : "v_color0"
    var color1 = screenLinear ? "vcolor1" : "v_color1"
    var fogName = screenLinear ? "vfogdepth" : "v_fogdepth"
    // Note: the precision qualifiers must match the vertex shader!
    var colorPrecision = screenLinear ? "highp" : "lowp"

    var varying = es3 ? "in " : "varying "
    var shading = es3 && doFlatShading ? "flat " : ""
    var texture = es3 ? "texture" : "texture2D"
    var fragColor0 = es3 ? "fragColor0" : "gl_FragColor"
    var fragDepth = es3 ? "gl_FragDepth" : "gl_FragDepthEXT"
    var extensions = ""
    var uniforms = 0
    var secondary = ""
    var texcoord = "v_texcoord"
    var projected
    var ucoord
    var vcoord
    var lodBias
    var alphaTestX = "0"
    var discard = id.Bit(FS_BIT_TEST_DISCARD_TO_ZERO) ? "v.a = 0.0;" : "discard;"
    // For a test that never passes. JS: with a plain discard, the browser would see
    // that the shader has no output, which is an error when drawing.
    var never = "  if (v.a > -1.0) " + discard + "\n"
    var srcFactor
    var dstFactor
    var replacedAlpha = "0.0"
    var s = ""

    if (texture3D && !glcaps.texture3D) {
      ERROR_LOG("G3D", "No 3D textures in this WebGL")
      return null
    }
    if (shaderDepalMode !== ShaderDepalMode_OFF && (!bitwiseOps || !doTexture)) {
      ERROR_LOG("G3D", "depal requires bitwise ops and a texture")
      return null
    }

    if (stencilToAlpha === REPLACE_ALPHA_DUALSOURCE) {
      extensions += "#extension GL_EXT_blend_func_extended : require\n"
    }
    if (writeDepth && !es3) {
      extensions += "#extension GL_EXT_frag_depth : enable\n"
    }

    if (shaderDepalMode === ShaderDepalMode_CLUT8 && fullPrecision) {
      // The byte coordinate is u * up to 2048: a mediump texcoord (fp16 on Adreno)
      // picks the wrong byte for half of them past 512, striping SOCOM's night
      // vision. Picking the byte also needs more than the default lowp in the rest
      // of the shader.
      s += "precision highp float;\n"
    }

    // Uniforms.
    if (doTexture) {
      s += texture3D
        ? "uniform lowp sampler3D tex;\n"
        : depalDepth
          ? "uniform highp sampler2D tex;\n"
          : "uniform sampler2D tex;\n"
      uniforms |= DIRTY_TEX_ALPHA_MUL
      s += "uniform vec2 u_texNoAlphaMul;\n"
    }
    if (readFramebufferTex) {
      if (!es3) {
        s += "uniform mediump vec2 u_fbotexSize;\n"
      }
      s += "uniform sampler2D fbotex;\n"
    }
    if (!isModeClear && replaceBlend > REPLACE_BLEND_STANDARD) {
      uniforms |= DIRTY_SHADERBLEND
      if (funcA >= GE_SRCBLEND_FIXA) {
        s += "uniform mediump vec3 u_blendFixA;\n"
      }
      if (funcB >= GE_DSTBLEND_FIXB) {
        s += "uniform mediump vec3 u_blendFixB;\n"
      }
    }
    if (
      doTexture &&
      (needShaderTexClamp || shaderDepalMode === ShaderDepalMode_CLUT8)
    ) {
      // JS: PPSSPP has these with the default precision, lowp: textures of 512
      // need more.
      uniforms |= DIRTY_TEXCLAMP
      s += "uniform " + (fullPrecision ? "highp" : "mediump") +
        " vec4 u_texclamp;\n"
      s += "uniform " + (fullPrecision ? "highp" : "mediump") +
        " vec2 u_texclampoff;\n"
    }
    if (enableAlphaTest || enableColorTest) {
      if (testCache) {
        s += "uniform sampler2D testtex;\n"
      } else {
        uniforms |= DIRTY_ALPHACOLORREF
        if (bitwiseOps) {
          s += "uniform uint u_alphacolorref;\n"
          if (
            (enableColorTest && !colorTestAgainstZero) ||
            (enableAlphaTest && !alphaTestAgainstZero)
          ) {
            uniforms |= DIRTY_ALPHACOLORMASK
            s += "uniform uint u_alphacolormask;\n"
          }
        } else {
          s += "uniform mediump vec4 u_alphacolorref;\n"
        }
      }
    }
    if (shaderDepalMode !== ShaderDepalMode_OFF) {
      s +=
        "uniform sampler2D pal;\n" + "uniform uint u_depal_mask_shift_off_fmt;\n"
      uniforms |= DIRTY_DEPAL
    }
    if (colorWriteMask) {
      s += "uniform uint u_colorWriteMask;\n"
      uniforms |= DIRTY_COLORWRITEMASK
    }
    if (
      stencilToAlpha !== REPLACE_ALPHA_NO &&
      stencilType === STENCIL_VALUE_UNIFORM
    ) {
      uniforms |= DIRTY_STENCILREPLACEVALUE
      s += "uniform float u_stencilReplaceValue;\n"
    }
    if (doTexture && texFunc === GE_TEXFUNC_BLEND) {
      uniforms |= DIRTY_TEXENV
      s += "uniform vec3 u_texenv;\n"
    }
    lodBias = ""
    if (texture3D) {
      uniforms |= DIRTY_MIPBIAS
      s += "uniform mediump float u_mipBias;\n"
    } else if (doTexture && gstate_Use(GPU_USE_SHADER_LOD_BIAS)) {
      uniforms |= DIRTY_MIPBIAS
      s += "uniform mediump float u_texLodBias;\n"
      lodBias = ", u_texLodBias"
    }
    if (fsMinmaxDiscard) {
      uniforms |= DIRTY_RASTER_OFFSET // they're updated together
      // The same precision as in the vertex shader, or the program doesn't link.
      s += "uniform highp vec2 u_minZmaxZ;\n"
    }
    if (enableFog) {
      uniforms |= DIRTY_FOGCOLOR
      s += "uniform vec3 u_fogcolor;\n"
    }

    // Varyings
    s += shading + varying + colorPrecision + " vec4 v_color0;\n"
    if (lmode) {
      s += shading + varying + colorPrecision + " vec3 v_color1;\n"
    }
    s +=
      varying +
      (screenLinear ? "highp vec2 v_fogdepth;\n" : "mediump float v_fogdepth;\n")
    if (doTexture) {
      // JS: WebGL is mostly run where highp costs nothing, and with textures of 512
      // mediump gives an eighth of a texel.
      s +=
        varying +
        (highpTexcoord || fullPrecision ? "highp" : "mediump") +
        " vec3 v_texcoord;\n"
    }
    if (fsMinmaxDiscard || fsDepthClamp) {
      s += varying + "highp vec2 v_zw;\n"
    }

    if (!testCache) {
      if (enableAlphaTest && !alphaTestAgainstZero) {
        s += bitwiseOps
          ? "int roundAndScaleTo255i(in mediump float x) { return int(floor(x * 255.0 + 0.5)); }\n"
          : "mediump float roundAndScaleTo255f(in mediump float x) { return floor(x * 255.0 + 0.5); }\n"
      }
      if (enableColorTest && !colorTestAgainstZero) {
        s += bitwiseOps
          ? "uint roundAndScaleTo8x4(in mediump vec3 x) { uvec3 u = uvec3(floor(x * 255.92)); return u.r | (u.g << 0x8u) | (u.b << 0x10u); }\n"
          : "mediump vec3 roundAndScaleTo255v(in mediump vec3 x) { return floor(x * 255.0 + 0.5); }\n"
      }
    }

    if (es3) {
      s +=
        stencilToAlpha === REPLACE_ALPHA_DUALSOURCE
          ? "layout(location = 0, index = 0) out vec4 fragColor0;\n" +
            "layout(location = 0, index = 1) out vec4 fragColor1;\n"
          : "out vec4 fragColor0;\n"
    }

    // packUnorm4x8 and unpackUnorm4x8 are not in GLSL ES 3.00.
    if (colorWriteMask || replaceLogicOp) {
      s +=
        "uint packUnorm4x8R(highp vec4 v) {\n" +
        "  highp vec4 f = clamp(v, 0.0, 1.0);\n" +
        "  uvec4 u = uvec4(255.0 * f);\n" +
        "  return u.x | (u.y << 0x8u) | (u.z << 0x10u) | (u.w << 0x18u);\n" +
        "}\n" +
        "vec4 unpackUnorm4x8R(highp uint x) {\n" +
        "  highp uvec4 u = uvec4(x & 0xFFu, (x >> 0x8u) & 0xFFu, (x >> 0x10u) & 0xFFu, (x >> 0x18u) & 0xFFu);\n" +
        "  highp vec4 f = vec4(u);\n" +
        "  return f * (1.0 / 255.0);\n" +
        "}\n"
    }

    s += "void main() {\n"

    if (screenLinear) {
      // w is 1 where the vertex shader didn't scale.
      s +=
        "  highp float invW = 1.0 / v_fogdepth.y;\n" +
        "  lowp vec4 vcolor0 = v_color0" +
        (doFlatShading ? "" : " * invW") +
        ";\n"
      if (lmode) {
        s +=
          "  lowp vec3 vcolor1 = v_color1" +
          (doFlatShading ? "" : " * invW") +
          ";\n"
      }
      if (enableFog) {
        s += "  highp float vfogdepth = v_fogdepth.x * invW;\n"
      }
    }

    // Two things read from the old framebuffer - shader replacement blending and
    // bit-level masking.
    if (readFramebufferTex) {
      s += es3
        ? "  lowp vec4 destColor = texelFetch(fbotex, ivec2(gl_FragCoord.x, gl_FragCoord.y), 0);\n"
        : "  lowp vec4 destColor = texture2D(fbotex, gl_FragCoord.xy * u_fbotexSize.xy);\n"
    }

    if (isModeClear) {
      // Clear mode does not allow any fancy shading.
      s += "  vec4 v = " + color0 + ";\n"
    } else {
      // Secondary color for specular on top of texture
      if (lmode) {
        s += "  vec4 s = vec4(" + color1 + ", 0.0);\n"
        secondary = " + s"
      }

      if (doTexture) {
        projected = doTextureProjection
        if (projected) {
          // Where q isn't positive, the GE samples the last texel instead of
          // dividing (gpu/texmtx/negq, and GE_NONPOSITIVE_Q_UV in the software
          // renderer). Dividing by a negative q mirrors the texture behind the
          // projector: Fate/Extra's projected shadows ran up the walls (#18667).
          s +=
            "  " + (fullPrecision ? "highp" : "mediump") +
            " vec3 projTexcoord = v_texcoord.z > 0.0 ? v_texcoord : vec3(0.99998474, 0.99998474, 1.0);\n"
          texcoord = "projTexcoord"
        }
        if (needShaderTexClamp) {
          // We may be clamping inside a larger surface (tex = 64x64, buffer=480x272).
          // We may also be wrapping in such a surface, or either one in a too-small
          // surface. Obviously, clamping to a smaller surface won't work.  But better
          // to clamp to something.
          ucoord = "v_texcoord.x"
          vcoord = "v_texcoord.y"
          if (projected) {
            ucoord = "(projTexcoord.x / projTexcoord.z)"
            vcoord = "(projTexcoord.y / projTexcoord.z)"
          }
          ucoord = id.Bit(FS_BIT_CLAMP_S)
            ? "clamp(" + ucoord + ", u_texclamp.z, u_texclamp.x - u_texclamp.z)"
            : "mod(" + ucoord + ", u_texclamp.x)"
          vcoord = id.Bit(FS_BIT_CLAMP_T)
            ? "clamp(" + vcoord + ", u_texclamp.w, u_texclamp.y - u_texclamp.w)"
            : "mod(" + vcoord + ", u_texclamp.y)"
          s +=
            "  " + (fullPrecision ? "highp" : "mediump") + " vec2 fixedcoord = vec2((" +
            ucoord + " + u_texclampoff.x), (" + vcoord + " + u_texclampoff.y));\n"
          texcoord = "fixedcoord"
          // We already projected it.
          projected = false
        }

        ucoord = projected
          ? texcoord + ".xy / " + texcoord + ".z"
          : texcoord + ".xy"
        switch (shaderDepalMode) {
          case ShaderDepalMode_OFF:
            // Note that here we're relying on the filter to be linear. We would have
            // to otherwise to do two samples and manually filter in Z.
            if (texture3D) {
              s += projected
                ? "  vec4 t = textureProj(tex, vec4(" + texcoord +
                  ".xy, u_mipBias, " + texcoord + ".z));\n"
                : "  vec4 t = texture(tex, vec3(" + ucoord + ", u_mipBias));\n"
            } else if (projected) {
              s += "  vec4 t = " + texture + "Proj(tex, " + texcoord + lodBias + ");\n"
            } else {
              s += "  vec4 t = " + texture + "(tex, " + ucoord + lodBias + ");\n"
            }
            if (id.Bit(FS_BIT_TRUNCATE_BILINEAR)) {
              // The PSP's bilinear filter weighs the texels in 1/16ths and truncates
              // each lerp to 8 bits (see SampleLinear in GPU/Software/Sampler.cpp),
              // while the GPU keeps the fraction, which the output then rounds to
              // nearest. Rounding down here makes them agree on all but a few pixels,
              // though not bit for bit. The small offset keeps a value that's exactly
              // on a step from dropping a step through float error.
              s += "  t = floor(t * 255.0 + 0.01) * (1.0 / 255.0);\n"
            }
            break
          case ShaderDepalMode_SMOOTHED:
            s += fs_DepalSmoothed(ucoord)
            break
          case ShaderDepalMode_NORMAL:
            s += fs_DepalNormal(shaderDepalFmt, ucoord)
            break
          default:
            s += fs_DepalCLUT8(
              shaderDepalFmt,
              ucoord,
              id.Bit(FS_BIT_TRUNCATE_BILINEAR)
            )
            break
        }

        s += "  vec4 p = " + color0 + ";\n"
        if (texFunc !== GE_TEXFUNC_REPLACE) {
          s += "  t.a = max(t.a, u_texNoAlphaMul.x);\n"
        }
        switch (texFunc) {
          case GE_TEXFUNC_MODULATE:
            s += "  vec4 v = p * t"
            break
          case GE_TEXFUNC_DECAL:
            s += "  vec4 v = vec4(mix(p.rgb, t.rgb, t.a), p.a)"
            break
          case GE_TEXFUNC_BLEND:
            s += "  vec4 v = vec4(mix(p.rgb, u_texenv.rgb, t.rgb), p.a * t.a)"
            break
          case GE_TEXFUNC_REPLACE:
            s +=
              "  vec4 r = t;\n" +
              "  r.a = mix(r.a, p.a, u_texNoAlphaMul.x);\n" +
              "  vec4 v = r"
            break
          default:
            // GE_TEXFUNC_ADD and the unknown ones
            s += "  vec4 v = vec4(p.rgb + t.rgb, p.a * t.a)"
            break
        }
        s += secondary + ";\n"

        // This happens before fog is applied.
        // We only need a clamp if the color will be further processed directly in
        // the shader. Otherwise the hardware color conversion will clamp for us.
        if (
          enableFog ||
          enableColorTest ||
          replaceBlend !== REPLACE_BLEND_NO ||
          simulateLogicOpType !== LOGICOPTYPE_NORMAL ||
          colorWriteMask
        ) {
          s += "  v.rgb = clamp(v.rgb * u_texNoAlphaMul.y, 0.0, 1.0);\n"
        } else {
          s += "  v.rgb *= u_texNoAlphaMul.y;\n"
        }
      } else {
        // No texture mapping
        s += "  vec4 v = " + color0 + secondary + ";\n"
      }

      if (enableFog) {
        s +=
          "  mediump float fogCoef = clamp(" + fogName + ", 0.0, 1.0);\n" +
          "  v.rgb = mix(u_fogcolor, v.rgb, fogCoef);\n"
      }

      // Texture access is at half texels [0.5/256, 255.5/256], but colors are
      // normalized [0, 255]. So we have to scale to account for the difference.
      if (testCache) {
        if (enableColorTest && !colorTestAgainstZero) {
          s +=
            "  mediump vec4 vScale256 = v * " + gen_Float(255 / 256) + " + " +
            gen_Float(0.5 / 256) + ";\n"
          alphaTestX = "vScale256.a"
        } else if (enableAlphaTest && !alphaTestAgainstZero) {
          alphaTestX =
            "v.a * " + gen_Float(255 / 256) + " + " + gen_Float(0.5 / 256)
        }
      }

      if (enableAlphaTest) {
        if (alphaTestAgainstZero) {
          // When testing against 0 (extremely common), we can avoid some math.
          // 0.002 is approximately half of 1.0 / 255.0.
          if (
            alphaTestFunc === GE_COMP_NOTEQUAL ||
            alphaTestFunc === GE_COMP_GREATER
          ) {
            s += "  if (v.a < 0.002) " + discard + "\n"
          } else if (alphaTestFunc !== GE_COMP_NEVER) {
            // Anything else is a test for == 0.  Happens sometimes, actually...
            s += "  if (v.a > 0.002) " + discard + "\n"
          } else {
            // NEVER has been logged as used by games, although it makes little
            // sense - statically failing.
            s += never
          }
        } else if (testCache) {
          s +=
            "  float aResult = " + texture + "(testtex, vec2(" + alphaTestX +
            ", 0.5)).a;\n" +
            "  if (aResult < 0.5) " + discard + "\n"
        } else if (alphaTestFunc === GE_COMP_NEVER) {
          s += never
        } else if (bitwiseOps) {
          s +=
            "  if ((roundAndScaleTo255i(v.a) & int(u_alphacolormask >> 0x18u))" +
            fs_discardOps[alphaTestFunc] + "int(u_alphacolorref >> 0x18u)) " +
            discard + "\n"
        } else {
          s +=
            "  if (roundAndScaleTo255f(v.a)" + fs_discardOps[alphaTestFunc] +
            "u_alphacolorref.a) " + discard + "\n"
        }
      }

      if (enableColorTest) {
        if (colorTestAgainstZero) {
          // When testing against 0 (common), we can avoid some math.
          if (colorTestFunc === GE_COMP_NOTEQUAL) {
            s += "  if (v.r < 0.002 && v.g < 0.002 && v.b < 0.002) " + discard + "\n"
          } else if (colorTestFunc !== GE_COMP_NEVER) {
            // Anything else is a test for == 0.
            s += "  if (v.r > 0.002 || v.g > 0.002 || v.b > 0.002) " + discard + "\n"
          } else {
            s += never
          }
        } else if (testCache) {
          s +=
            "  float rResult = " + texture + "(testtex, vec2(vScale256.r, 0.5)).r;\n" +
            "  float gResult = " + texture + "(testtex, vec2(vScale256.g, 0.5)).g;\n" +
            "  float bResult = " + texture + "(testtex, vec2(vScale256.b, 0.5)).b;\n"
          // Equal means all parts must be equal (so discard if any is not.)
          // Not equal means any part must be not equal.
          s +=
            colorTestFunc === GE_COMP_EQUAL
              ? "  if (rResult < 0.5 || gResult < 0.5 || bResult < 0.5) "
              : "  if (rResult < 0.5 && gResult < 0.5 && bResult < 0.5) "
          s += discard + "\n"
        } else if (colorTestFunc === GE_COMP_NEVER) {
          s += never
        } else if (bitwiseOps) {
          s +=
            "  uint v_masked = roundAndScaleTo8x4(v.rgb) & u_alphacolormask;\n" +
            "  uint colorTestRef = (u_alphacolorref & u_alphacolormask) & 0xFFFFFFu;\n" +
            "  if (v_masked" + fs_discardOps[colorTestFunc] + "colorTestRef) " +
            discard + "\n"
        } else {
          s +=
            "  if (roundAndScaleTo255v(v.rgb)" + fs_discardOps[colorTestFunc] +
            "u_alphacolorref.rgb) " + discard + "\n"
        }
      }

      if (replaceBlend === REPLACE_BLEND_2X_SRC) {
        s += "  v.rgb = v.rgb * 2.0;\n"
      }

      // In some cases we need to replicate the first half of the blend equation
      // here. In case of blue-to-alpha, it's since we overwrite alpha with blue
      // before the actual blend equation runs.
      if (
        replaceBlend === REPLACE_BLEND_PRE_SRC ||
        replaceBlend === REPLACE_BLEND_PRE_SRC_2X_ALPHA ||
        replaceBlend === REPLACE_BLEND_BLUE_TO_ALPHA
      ) {
        srcFactor =
          funcA >= GE_SRCBLEND_FIXA ? "u_blendFixA" : fs_preSrcFactors[funcA]
        if (!srcFactor) {
          ERROR_LOG("G3D", "Bad replaceblend src factor")
          return null
        }

        if (
          replaceBlend === REPLACE_BLEND_PRE_SRC &&
          funcA === GE_SRCBLEND_FIXA &&
          IsGEExactFixedBlend(funcB, blendEq)
        ) {
          // The GE's product of a color and a factor is floor((2c+1)(2f+1)/1024),
          // and the hardware blend multiplies the dst by (2B+1)/512 (see
          // ConvertBlendState). Lowering the src term by 0.5 - (2B+1)/1024 turns the
          // rounding of the sum into the GE's floor, except where that would go
          // below zero.
          // The color is truncated too: the GE's bilinear filter truncates (4-bit
          // weights, see the software Sampler), and rounding the GPU's finer
          // filtered value instead makes each texel about a level brighter. That
          // doubles God Eater Burst's faint bloom, which feeds back into itself pass
          // after pass. The 0.01 keeps an unfiltered texel's exact integer from
          // flooring a level down on float error.
          // The product is computed as (c+0.5) * (2f+1)/512 to stay within fp16's
          // range.
          ucoord = "  " + (fullPrecision ? "highp" : "mediump")
          s +=
            ucoord + " vec3 fixA2 = u_blendFixA;\n" +
            ucoord + " vec3 fixB2 = u_blendFixB;\n" +
            ucoord + " vec3 srcTerm = v.rgb;\n" +
            "  fixA2 = floor(fixA2 * 510.0 + 0.5) + 1.0;\n" +
            "  fixB2 = floor(fixB2 * 510.0 + 0.5) + 1.0;\n" +
            "  srcTerm = floor((floor(srcTerm * 255.0 + 0.01) + 0.5) * (fixA2 / 512.0));\n" +
            "  v.rgb = (srcTerm - 0.5 + fixB2 / 1024.0) / 255.0;\n"
        } else {
          s += "  v.rgb = v.rgb * " + srcFactor + ";\n"
        }
      }

      if (replaceBlend === REPLACE_BLEND_READ_FRAMEBUFFER) {
        srcFactor = funcA >= GE_SRCBLEND_FIXA ? "u_blendFixA" : fs_srcFactors[funcA]
        dstFactor = funcB >= GE_DSTBLEND_FIXB ? "u_blendFixB" : fs_dstFactors[funcB]
        switch (blendEq) {
          case GE_BLENDMODE_MUL_AND_ADD:
            s +=
              "  v.rgb = v.rgb * " + srcFactor + " + destColor.rgb * " +
              dstFactor + ";\n"
            break
          case GE_BLENDMODE_MUL_AND_SUBTRACT:
            s +=
              "  v.rgb = v.rgb * " + srcFactor + " - destColor.rgb * " +
              dstFactor + ";\n"
            break
          case GE_BLENDMODE_MUL_AND_SUBTRACT_REVERSE:
            s +=
              "  v.rgb = destColor.rgb * " + dstFactor + " - v.rgb * " +
              srcFactor + ";\n"
            break
          case GE_BLENDMODE_MIN:
            s += "  v.rgb = min(v.rgb, destColor.rgb);\n"
            break
          case GE_BLENDMODE_MAX:
            s += "  v.rgb = max(v.rgb, destColor.rgb);\n"
            break
          case GE_BLENDMODE_ABSDIFF:
            s += "  v.rgb = abs(v.rgb - destColor.rgb);\n"
            break
          default:
            ERROR_LOG("G3D", "Bad replace blend eq: %d", blendEq)
            return null
        }
      }

      if (
        replaceBlend === REPLACE_BLEND_2X_ALPHA ||
        replaceBlend === REPLACE_BLEND_PRE_SRC_2X_ALPHA
      ) {
        s += "  v.a *= 2.0;\n"
      }
    }

    if (stencilToAlpha !== REPLACE_ALPHA_NO) {
      switch (stencilType) {
        case STENCIL_VALUE_UNIFORM:
          replacedAlpha = "u_stencilReplaceValue"
          break
        case STENCIL_VALUE_ONE:
        case STENCIL_VALUE_INVERT:
          // In invert, we subtract by one, but we want to output one here.
          replacedAlpha = "1.0"
          break
        case STENCIL_VALUE_INCR_4BIT:
        case STENCIL_VALUE_DECR_4BIT:
          // We're adding/subtracting, just by the smallest value in 4-bit.
          // We have to set the blend mode to match elsewhere.
          replacedAlpha = gen_Float(1 / 15)
          break
        case STENCIL_VALUE_INCR_8BIT:
        case STENCIL_VALUE_DECR_8BIT:
          // The same, by the smallest value in 8-bit.
          replacedAlpha = gen_Float(1 / 255)
          break
      }
      // STENCIL_VALUE_KEEP: Do nothing. We'll mask out the alpha using color mask
      // (could also be done with a blend mode).
      s += "  " + fragColor0 + " = vec4(v.rgb, " + replacedAlpha + ");\n"
      if (stencilToAlpha === REPLACE_ALPHA_DUALSOURCE) {
        s += "  fragColor1 = vec4(0.0, 0.0, 0.0, v.a);\n"
      }
    } else {
      s += "  " + fragColor0 + " = v;\n"
    }

    if (simulateLogicOpType === LOGICOPTYPE_ONE) {
      s += "  " + fragColor0 + ".rgb = splat3(1.0);\n"
    } else if (simulateLogicOpType === LOGICOPTYPE_INVERT) {
      s += "  " + fragColor0 + ".rgb = splat3(1.0) - " + fragColor0 + ".rgb;\n"
    }

    // Final color computed - apply logic ops and bitwise color write mask, through
    // shader blending, if specified.
    if (colorWriteMask || replaceLogicOp) {
      s +=
        "  highp uint v32 = packUnorm4x8R(fragColor0);\n" +
        "  highp uint d32 = packUnorm4x8R(destColor);\n" +
        fs_LogicOp(logicOp)

      // Note that the mask has already been flipped to the PC way - 1 means write.
      if (colorWriteMask) {
        s +=
          stencilToAlpha !== REPLACE_ALPHA_NO
            ? "  v32 = (v32 & u_colorWriteMask) | (d32 & ~u_colorWriteMask);\n"
            : "  v32 = (v32 & u_colorWriteMask & 0x00FFFFFFu) | (d32 & (~u_colorWriteMask | 0xFF000000u));\n"
      }
      s += "  fragColor0 = unpackUnorm4x8R(v32);\n"
    }

    if (blueToAlpha) {
      s += "  " + fragColor0 + " = vec4(0.0, 0.0, 0.0, " + fragColor0 + ".z);\n"
    }

    if (fsDepthClamp || fsMinmaxDiscard) {
      s += "  highp float projZ = v_zw.x / v_zw.y;\n"
    }
    if (fsMinmaxDiscard) {
      // See the vertex shader generator for the explanation for this - and don't
      // forget to update both places if you change this.
      s +=
        "  highp float clipZNear = floor(projZ * 0.5 + 0.5) * 2.0;\n" +
        "  highp float clipZFar = floor(projZ * 0.5) * 2.0;\n" +
        "  if (u_minZmaxZ.x > 0.0 && clipZNear < u_minZmaxZ.x) discard;\n" +
        "  if (u_minZmaxZ.y < 65535.0 && clipZFar > u_minZmaxZ.y) discard;\n"
    }

    if (writeDepth) {
      if (roundDepth) {
        // gl_FragCoord.z is the PSP's Z / 65536. Flat draws land exactly on an
        // integer Z, so floor with some room for float error, which differs with W
        // (Patlabor's HUD redraws an icon with GEQUAL). Then store Z / 65535 like
        // clears and the clamp path.
        s += fsDepthClamp
          ? "  " + fragDepth + " = clamp(floor(projZ), 0.0, 65535.0) / 65535.0;\n"
          : "  " + fragDepth +
            " = floor(gl_FragCoord.z * 65536.0 + 0.01) / 65535.0;\n"
      } else {
        // What the vertex shader's Z / 65536 gives with hardware depth clamp.
        s +=
          "  " + fragDepth + " = clamp(projZ * (1.0 / 65536.0), 0.0, 1.0);\n"
      }
    }

    out.source = gen_Header(true, extensions) + s + "}\n"
    out.uniformMask = uniforms
    return out
  }
