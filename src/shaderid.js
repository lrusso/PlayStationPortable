  // GPU/Common/ShaderId.h, ShaderId.cpp: what a shader depends on, as the bits of
  // two 32-bit words. The shaders are generated from the bits alone (and from the
  // flags of gstate_c.useFlags, whose changes throw all the shaders away).
  var VS_BIT_IS_THROUGH = 0
  var VS_BIT_USE_HW_TRANSFORM = 1
  var VS_BIT_HAS_NORMAL = 2 // conditioned on hw transform
  var VS_BIT_HAS_TEXCOORD = 3
  var VS_BIT_HAS_COLOR = 4
  var VS_BIT_LMODE = 5
  var VS_BIT_NORM_REVERSE = 6
  var VS_BIT_FLATSHADE = 7
  var VS_BIT_MATERIAL_UPDATE = 8 // 3 bits
  var VS_BIT_UVGEN_MODE = 12 // 2 bits
  var VS_BIT_UVPROJ_MODE = 14 // 2 bits
  // The fragment shader discards by min and max Z, and so needs Z and W.
  var VS_BIT_FS_MINMAX_DISCARD = 22
  var VS_BIT_FS_DEPTH_CLAMP = 23 // The fragment shader clamps the depth.
  var VS_BIT_LIGHTING_ENABLE = 24
  var VS_BIT_LS0 = 25 // 2 bits
  var VS_BIT_LS1 = 27 // 2 bits
  // With this and LIGHTING_ENABLE, all the other lighting bits below are passed
  // to the shader in a uniform instead.
  var VS_BIT_LIGHT_UBERSHADER = 29
  var VS_BIT_LIGHT0_COMP = 30 // 2 bits
  var VS_BIT_LIGHT0_TYPE = 32 // 2 bits; the other lights follow
  var VS_BIT_LIGHT0_ENABLE = 46
  var VS_BIT_VERTEX_RANGE_CULLING = 50
  // With lighting, a vertex can have colors lit on the CPU instead.
  var VS_BIT_CPU_LIT = 52
  // Colors and fog scaled by w (GPU_USE_SCREEN_LINEAR_COLOR).
  var VS_BIT_SCREEN_LINEAR = 53

  var FS_BIT_CLEARMODE = 0
  var FS_BIT_DO_TEXTURE = 1
  var FS_BIT_3D_TEXTURE = 2
  var FS_BIT_DO_TEXTURE_PROJ = 3
  var FS_BIT_TEXFUNC = 4 // 3 bits
  var FS_BIT_LMODE = 7
  var FS_BIT_ENABLE_FOG = 8
  var FS_BIT_FLATSHADE = 9
  var FS_BIT_DEPTH_CLAMP = 10
  var FS_BIT_MINMAX_DISCARD = 11
  var FS_BIT_ALPHA_TEST_FUNC = 13 // 3 bits, see AlphaTestFunc()
  var FS_BIT_ALPHA_AGAINST_ZERO = 16
  var FS_BIT_COLOR_TEST_FUNC = 18 // 2 bits, see ColorTestFunc()
  var FS_BIT_COLOR_AGAINST_ZERO = 20
  var FS_BIT_SHADER_TEX_CLAMP = 21
  var FS_BIT_CLAMP_S = 22
  var FS_BIT_CLAMP_T = 23
  var FS_BIT_STENCIL_TO_ALPHA = 24 // 2 bits
  var FS_BIT_REPLACE_ALPHA_WITH_STENCIL_TYPE = 26 // 4 bits (ReplaceAlphaType)
  var FS_BIT_SIMULATE_LOGIC_OP_TYPE = 30 // 2 bits
  var FS_BIT_REPLACE_BLEND = 32 // 3 bits (ReplaceBlendType)
  var FS_BIT_BLENDEQ = 35 // 3 bits
  var FS_BIT_BLENDFUNC_A = 38 // 4 bits
  var FS_BIT_BLENDFUNC_B = 42 // 4 bits
  var FS_BIT_TEST_DISCARD_TO_ZERO = 46
  var FS_BIT_COLOR_WRITEMASK = 48
  var FS_BIT_REPLACE_LOGIC_OP = 49 // 4 bits. GE_LOGIC_COPY means off.
  var FS_BIT_SHADER_DEPAL_MODE = 53 // 2 bits (ShaderDepalMode)
  var FS_BIT_SHADER_DEPAL_FORMAT = 55 // 3 bits (GEBufferFormat)
  // The depth test does nothing, so skip the depth write of the shader.
  var FS_BIT_NO_DEPTH_WRITE = 62
  // Round the filtered texture color down, like the PSP.
  var FS_BIT_TRUNCATE_BILINEAR = 63

  // ShaderID, VShaderID and FShaderID.
  // JS: no field crosses the two words, so a bit number picks one.
  function ShaderID() {
    this.lo = 0
    this.hi = 0
  }

  ShaderID.prototype.clear = function () {
    this.lo = 0
    this.hi = 0
  }

  ShaderID.prototype.set_invalid = function () {
    this.lo = -1
    this.hi = -1
  }

  ShaderID.prototype.is_invalid = function () {
    return this.lo === -1 && this.hi === -1
  }

  ShaderID.prototype.equals = function (other) {
    return this.lo === other.lo && this.hi === other.hi
  }

  ShaderID.prototype.copyFrom = function (other) {
    this.lo = other.lo
    this.hi = other.hi
  }

  ShaderID.prototype.Bit = function (bit) {
    return (((bit < 32 ? this.lo : this.hi) >>> (bit & 31)) & 1) !== 0
  }

  ShaderID.prototype.Bits = function (bit, count) {
    var word = bit < 32 ? this.lo : this.hi
    return (word >>> (bit & 31)) & ((1 << count) - 1)
  }

  ShaderID.prototype.SetBit = function (bit, value) {
    var m = 1 << (bit & 31)
    if (bit < 32) {
      this.lo = value ? this.lo | m : this.lo & ~m
    } else {
      this.hi = value ? this.hi | m : this.hi & ~m
    }
  }

  ShaderID.prototype.SetBits = function (bit, count, value) {
    var s = bit & 31
    var m = (1 << count) - 1
    if (bit < 32) {
      this.lo = (this.lo & ~(m << s)) | ((value & m) << s)
    } else {
      this.hi = (this.hi & ~(m << s)) | ((value & m) << s)
    }
  }

  // The alpha and color test functions are stored XOR 1, which swaps NEVER and
  // ALWAYS, so that 0 means off. An ALWAYS test never makes it into the ID.
  ShaderID.prototype.AlphaTestFunc = function () {
    return this.Bits(FS_BIT_ALPHA_TEST_FUNC, 3) ^ 1
  }

  ShaderID.prototype.ColorTestFunc = function () {
    return this.Bits(FS_BIT_COLOR_TEST_FUNC, 2) ^ 1
  }

  ShaderID.prototype.ToDebugString = function () {
    return hex8(this.hi) + ":" + hex8(this.lo)
  }

  var VShaderID = ShaderID
  var FShaderID = ShaderID

  function ComputeVertexShaderID(id, vertType, useHWTransform, clipInfoFlags) {
    var isModeThrough = (vertType & GE_VTYPE_THROUGH) !== 0
    var isModeClear = gstate_isModeClear()
    var uvGenMode = gstate_getUVGenMode()
    var lighting = gstate_isLightingEnabled()
    var doTexture = gstate_isTextureMapEnabled() && !isModeClear
    var doShadeMapping = doTexture && uvGenMode === GE_TEXMAP_ENVIRONMENT_MAP
    var doFlatShading = gstate_getShadeMode() === GE_SHADE_FLAT && !isModeClear
    var lmode =
      gstate_isUsingSecondaryColor() &&
      lighting &&
      !isModeThrough &&
      !isModeClear
    var vertexRangeCulling =
      gstate_Use(GPU_USE_VS_RANGE_CULLING) &&
      !isModeThrough &&
      // neither hw nor sw spline or bezier. See #11692
      gstate_c.submitType === SubmitType_DRAW
    var i
    var l
    var chanEnabled

    id.clear()
    id.SetBit(VS_BIT_LMODE, lmode)
    id.SetBit(VS_BIT_IS_THROUGH, isModeThrough)
    id.SetBit(VS_BIT_VERTEX_RANGE_CULLING, vertexRangeCulling)

    if (doTexture) {
      // UV generation mode. doShadeMapping is implicitly stored here.
      id.SetBits(VS_BIT_UVGEN_MODE, 2, uvGenMode)
    }

    if (useHWTransform) {
      id.SetBit(VS_BIT_USE_HW_TRANSFORM, true)

      id.SetBit(VS_BIT_HAS_NORMAL, (vertType & GE_VTYPE_NRM_MASK) !== 0)
      id.SetBit(VS_BIT_HAS_COLOR, (vertType & GE_VTYPE_COL_MASK) !== 0)
      id.SetBit(VS_BIT_HAS_TEXCOORD, (vertType & GE_VTYPE_TC_MASK) !== 0)

      // The next bits are used differently depending on UVgen mode
      if (uvGenMode === GE_TEXMAP_TEXTURE_MATRIX) {
        id.SetBits(VS_BIT_UVPROJ_MODE, 2, gstate_getUVProjMode())
      } else if (doShadeMapping) {
        id.SetBits(VS_BIT_LS0, 2, gstate_getUVLS0())
        id.SetBits(VS_BIT_LS1, 2, gstate_getUVLS1())
      }

      if (doShadeMapping) {
        // Shade mapping depends on the type of its lights and whether they do
        // specular, even when they're off. The ubershader reads that from
        // u_lightControl instead.
        if (gstate_Use(GPU_USE_LIGHT_UBERSHADER)) {
          id.SetBit(VS_BIT_LIGHT_UBERSHADER, true)
        } else {
          for (i = 0; i < 2; i++) {
            l = i ? gstate_getUVLS1() : gstate_getUVLS0()
            id.SetBits(VS_BIT_LIGHT0_COMP + 4 * l, 2, gstate_getLightComputation(l))
            id.SetBits(VS_BIT_LIGHT0_TYPE + 4 * l, 2, gstate_getLightType(l))
          }
        }
      }

      if (lighting) {
        // doShadeMapping is stored as UVGenMode.
        id.SetBit(VS_BIT_LIGHTING_ENABLE, true)
        id.SetBit(VS_BIT_CPU_LIT, (clipInfoFlags & ClipInfoFlags_CpuLit) !== 0)
        if (gstate_Use(GPU_USE_LIGHT_UBERSHADER)) {
          id.SetBit(VS_BIT_LIGHT_UBERSHADER, true)
        } else {
          id.SetBits(VS_BIT_MATERIAL_UPDATE, 3, gstate_getMaterialUpdate())
          // Light bits
          for (i = 0; i < 4; i++) {
            chanEnabled = gstate_isLightChanEnabled(i)
            id.SetBit(VS_BIT_LIGHT0_ENABLE + i, chanEnabled)
            if (chanEnabled) {
              id.SetBits(
                VS_BIT_LIGHT0_COMP + 4 * i,
                2,
                gstate_getLightComputation(i)
              )
              id.SetBits(VS_BIT_LIGHT0_TYPE + 4 * i, 2, gstate_getLightType(i))
            }
          }
        }
      }

      id.SetBit(VS_BIT_NORM_REVERSE, gstate_areNormalsReversed())
    }

    if (gstate_Use(GPU_USE_FULL_PRECISION_IN_FRAGMENT)) {
      if (
        clipInfoFlags & ClipInfoFlags_DepthClampFragment &&
        gstate_Use(GPU_USE_FRAGMENT_DEPTH_WRITE)
      ) {
        id.SetBit(VS_BIT_FS_DEPTH_CLAMP, true)
      }
      if (clipInfoFlags & ClipInfoFlags_MinMaxZDiscard) {
        id.SetBit(VS_BIT_FS_MINMAX_DISCARD, true)
      }
    }

    id.SetBit(VS_BIT_FLATSHADE, doFlatShading)
    // NoNearClip is only set with GPU_USE_SCREEN_LINEAR_COLOR.
    id.SetBit(
      VS_BIT_SCREEN_LINEAR,
      useHWTransform &&
        !isModeThrough &&
        (clipInfoFlags & ClipInfoFlags_NoNearClip) !== 0
    )
  }

  function MatrixNeedsProjection(m, mode) {
    // For GE_PROJMAP_UV, we can ignore m[8] since it multiplies to zero.
    return (
      m[2] !== 0 ||
      m[5] !== 0 ||
      (m[8] !== 0 && mode !== GE_PROJMAP_UV) ||
      m[11] !== 1
    )
  }

  function FragmentIdNeedsFramebufferRead(id) {
    return (
      id.Bit(FS_BIT_COLOR_WRITEMASK) ||
      id.Bits(FS_BIT_REPLACE_LOGIC_OP, 4) !== GE_LOGIC_COPY ||
      id.Bits(FS_BIT_REPLACE_BLEND, 3) === REPLACE_BLEND_READ_FRAMEBUFFER
    )
  }

  function SanitizeBlendMode(mode) {
    // Not sure what the undefined modes are.
    return mode > GE_BLENDMODE_ABSDIFF ? GE_BLENDMODE_MUL_AND_ADD : mode
  }

  // Here we must take all the bits of the gstate that determine what the fragment
  // shader will look like, and concatenate them together into an ID.
  // JS: the workarounds for drivers (Draw::Bugs) are left out: those bugs are the
  // browser's business.
  function ComputeFragmentShaderID(id, pipelineState, clipInfoFlags) {
    var isModeThrough = gstate_isModeThrough()
    var blendState = pipelineState.blendState
    var replaceBlend
    var stencilToAlpha
    var shaderDepalMode

    id.clear()

    // NOTE: This check MUST be identical to the one in ComputeVertexShaderID,
    // otherwise the two shaders do not match.
    if (!isModeThrough && gstate_Use(GPU_USE_FULL_PRECISION_IN_FRAGMENT)) {
      // The clamp writes gl_FragDepth.
      if (
        clipInfoFlags & ClipInfoFlags_DepthClampFragment &&
        gstate_Use(GPU_USE_FRAGMENT_DEPTH_WRITE)
      ) {
        id.SetBit(FS_BIT_DEPTH_CLAMP, true)
      }
      if (clipInfoFlags & ClipInfoFlags_MinMaxZDiscard) {
        id.SetBit(FS_BIT_MINMAX_DISCARD, true)
      }
    }

    if (gstate_isModeClear()) {
      // We only need one clear shader, so let's ignore the rest of the bits.
      id.SetBit(FS_BIT_CLEARMODE, true)
      return
    }

    replaceBlend = blendState.replaceBlend
    stencilToAlpha = blendState.replaceAlphaWithStencil

    if (gstate_isTextureMapEnabled()) {
      shaderDepalMode = gstate_c.shaderDepalMode
      id.SetBit(FS_BIT_DO_TEXTURE, true)
      id.SetBits(FS_BIT_TEXFUNC, 3, gstate_getTextureFunction())
      if (gstate_c.needShaderTexClamp) {
        // 4 bits total.
        id.SetBit(FS_BIT_SHADER_TEX_CLAMP, true)
        // Video is clamped where the frame is smaller than the texture (see
        // CalcTexClamp), so it can't wrap around into the garbage outside the
        // frame. Where the frame fills it, the texture wraps as the game says.
        id.SetBit(
          FS_BIT_CLAMP_S,
          gstate_isTexCoordClampedS() ||
            (gstate_c.textureIsVideo && VideoClampsS())
        )
        id.SetBit(
          FS_BIT_CLAMP_T,
          gstate_isTexCoordClampedT() ||
            (gstate_c.textureIsVideo && VideoClampsT())
        )
      }
      id.SetBits(FS_BIT_SHADER_DEPAL_MODE, 2, shaderDepalMode)
      if (
        shaderDepalMode === ShaderDepalMode_NORMAL ||
        shaderDepalMode === ShaderDepalMode_CLUT8
      ) {
        id.SetBits(FS_BIT_SHADER_DEPAL_FORMAT, 3, gstate_c.depalTextureFormat)
      }
      id.SetBit(FS_BIT_3D_TEXTURE, gstate_c.curTextureIs3D)
      id.SetBit(
        FS_BIT_DO_TEXTURE_PROJ,
        gstate_getUVGenMode() === GE_TEXMAP_TEXTURE_MATRIX &&
          MatrixNeedsProjection(gstate_tgenMatrix, gstate_getUVProjMode())
      )
      // The other depal modes filter (or don't) on their own.
      id.SetBit(
        FS_BIT_TRUNCATE_BILINEAR,
        gstate_c.truncateBilinear &&
          (shaderDepalMode === ShaderDepalMode_OFF ||
            shaderDepalMode === ShaderDepalMode_CLUT8)
      )
    }

    id.SetBit(
      FS_BIT_LMODE,
      gstate_isUsingSecondaryColor() &&
        gstate_isLightingEnabled() &&
        !isModeThrough
    )

    if (gstate_isAlphaTestEnabled() && !IsAlphaTestTriviallyTrue()) {
      // 5 bits total.
      id.SetBits(FS_BIT_ALPHA_TEST_FUNC, 3, gstate_getAlphaTestFunction() ^ 1)
      id.SetBit(FS_BIT_ALPHA_AGAINST_ZERO, IsAlphaTestAgainstZero())
      id.SetBit(FS_BIT_TEST_DISCARD_TO_ZERO, !NeedsTestDiscard())
    }
    if (gstate_isColorTestEnabled() && !IsColorTestTriviallyTrue()) {
      // 4 bits total.
      id.SetBits(FS_BIT_COLOR_TEST_FUNC, 2, gstate_getColorTestFunction() ^ 1)
      id.SetBit(FS_BIT_COLOR_AGAINST_ZERO, IsColorTestAgainstZero())
      // This is also set for the alpha test. Color test is uncommon, but we can
      // skip discard the same way.
      id.SetBit(FS_BIT_TEST_DISCARD_TO_ZERO, !NeedsTestDiscard())
    }

    id.SetBit(FS_BIT_ENABLE_FOG, gstate_isFogEnabled() && !isModeThrough)

    // 2 bits
    id.SetBits(FS_BIT_STENCIL_TO_ALPHA, 2, stencilToAlpha)

    if (stencilToAlpha !== REPLACE_ALPHA_NO) {
      // 4 bits
      id.SetBits(
        FS_BIT_REPLACE_ALPHA_WITH_STENCIL_TYPE,
        4,
        ReplaceAlphaWithStencilType()
      )
    }

    // 2 bits.
    id.SetBits(FS_BIT_SIMULATE_LOGIC_OP_TYPE, 2, blendState.simulateLogicOpType)

    // 4 bits. Set to GE_LOGIC_COPY if not used, which does nothing in the shader
    // generator.
    id.SetBits(
      FS_BIT_REPLACE_LOGIC_OP,
      4,
      pipelineState.logicState.applyFramebufferRead
        ? pipelineState.logicState.logicOp
        : GE_LOGIC_COPY
    )

    // If replaceBlend is STANDARD or NO nothing is done, so we kill these bits.
    if (replaceBlend === REPLACE_BLEND_BLUE_TO_ALPHA) {
      id.SetBits(FS_BIT_REPLACE_BLEND, 3, replaceBlend)
      id.SetBits(FS_BIT_BLENDFUNC_A, 4, gstate_getBlendFuncA())
    } else if (replaceBlend > REPLACE_BLEND_STANDARD) {
      // 3 bits.
      id.SetBits(FS_BIT_REPLACE_BLEND, 3, replaceBlend)
      // 11 bits total.
      id.SetBits(FS_BIT_BLENDEQ, 3, SanitizeBlendMode(gstate_getBlendEq()))
      id.SetBits(FS_BIT_BLENDFUNC_A, 4, gstate_getBlendFuncA())
      id.SetBits(FS_BIT_BLENDFUNC_B, 4, gstate_getBlendFuncB())
    }
    id.SetBit(FS_BIT_FLATSHADE, gstate_getShadeMode() === GE_SHADE_FLAT)
    id.SetBit(
      FS_BIT_COLOR_WRITEMASK,
      pipelineState.maskState.applyFramebufferRead
    )

    // With the depth test effectively off, nothing writes depth, so don't write
    // it in the shader either.
    if (
      (gstate_Use(GPU_ROUND_FRAGMENT_DEPTH_TO_16BIT) ||
        id.Bit(FS_BIT_DEPTH_CLAMP)) &&
      IsDepthTestEffectivelyDisabled()
    ) {
      id.SetBit(FS_BIT_NO_DEPTH_WRITE, true)
    }
  }
