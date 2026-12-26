  // GPU/Common/GPUStateUtils.cpp, GPU/GLES/StateMappingGLES.cpp and
  // GPU/GLES/FragmentTestCacheGLES.cpp: from the state of the GE to that of
  // WebGL.
  //
  // Alpha/stencil is a convoluted mess. Some good comments are here:
  // https://github.com/hrydgard/ppsspp/issues/3768

  // StencilValueType
  var STENCIL_VALUE_UNIFORM = 0
  var STENCIL_VALUE_ZERO = 1
  var STENCIL_VALUE_ONE = 2
  var STENCIL_VALUE_KEEP = 3
  var STENCIL_VALUE_INVERT = 4
  var STENCIL_VALUE_INCR_4BIT = 5
  var STENCIL_VALUE_INCR_8BIT = 6
  var STENCIL_VALUE_DECR_4BIT = 7
  var STENCIL_VALUE_DECR_8BIT = 8

  // ReplaceAlphaType
  var REPLACE_ALPHA_NO = 0
  var REPLACE_ALPHA_YES = 1
  var REPLACE_ALPHA_DUALSOURCE = 2

  // ReplaceBlendType
  var REPLACE_BLEND_NO = 0 // Blend function handled directly with blend states.
  var REPLACE_BLEND_STANDARD = 1
  // SRC part of blend function handled in-shader.
  var REPLACE_BLEND_PRE_SRC = 2
  var REPLACE_BLEND_PRE_SRC_2X_ALPHA = 3
  var REPLACE_BLEND_2X_ALPHA = 4
  var REPLACE_BLEND_2X_SRC = 5
  // Full blend equation runs in shader, reading a copy of the framebuffer.
  var REPLACE_BLEND_READ_FRAMEBUFFER = 6
  // Color blend mode and color gets copied to alpha blend mode.
  var REPLACE_BLEND_BLUE_TO_ALPHA = 7

  // SimulateLogicOpType
  var LOGICOPTYPE_NORMAL = 0
  var LOGICOPTYPE_ONE = 1
  var LOGICOPTYPE_INVERT = 2

  // BlendFactor and BlendEq.
  // JS: they are the values of GL, so no tables are needed later.
  var BlendFactor_INVALID = -1
  var BlendFactor_ZERO = 0
  var BlendFactor_ONE = 1
  var BlendFactor_SRC_COLOR = 0x0300
  var BlendFactor_ONE_MINUS_SRC_COLOR = 0x0301
  var BlendFactor_SRC_ALPHA = 0x0302
  var BlendFactor_ONE_MINUS_SRC_ALPHA = 0x0303
  var BlendFactor_DST_ALPHA = 0x0304
  var BlendFactor_ONE_MINUS_DST_ALPHA = 0x0305
  var BlendFactor_DST_COLOR = 0x0306
  var BlendFactor_ONE_MINUS_DST_COLOR = 0x0307
  var BlendFactor_CONSTANT_COLOR = 0x8001
  var BlendFactor_ONE_MINUS_CONSTANT_COLOR = 0x8002
  var BlendFactor_CONSTANT_ALPHA = 0x8003
  var BlendFactor_SRC1_ALPHA = 0x8589
  var BlendFactor_ONE_MINUS_SRC1_ALPHA = 0x88fb

  var BlendEq_ADD = 0x8006
  var BlendEq_MIN = 0x8007
  var BlendEq_MAX = 0x8008
  var BlendEq_SUBTRACT = 0x800a
  var BlendEq_REVERSE_SUBTRACT = 0x800b

  // FBReadSetting
  var FBReadSetting_Forced = 0
  var FBReadSetting_Allowed = 1
  var FBReadSetting_Disallowed = 2

  // The values of GL for GEComparison and GEStencilOp.
  var sm_compareOps = [
    0x0200, 0x0207, 0x0202, 0x0205, 0x0201, 0x0203, 0x0204, 0x0206,
  ]
  var sm_stencilOps = [
    0x1e00, // GL_KEEP
    0, // GL_ZERO
    0x1e01, // GL_REPLACE
    0x150a, // GL_INVERT
    0x1e02, // GL_INCR
    0x1e03, // GL_DECR
    0x1e00, // reserved
    0x1e00, // reserved
  ]

  // The mask applies on all stencil ops.
  function IsStencilTestOutputDisabled() {
    if (gstate_isStencilTestEnabled() && gstate_getStencilWriteMask() !== 0xff) {
      if (gstate_c.framebufFormat === GE_FORMAT_565) {
        return true
      }
      return (
        gstate_getStencilOpZPass() === GE_STENCILOP_KEEP &&
        gstate_getStencilOpZFail() === GE_STENCILOP_KEEP &&
        gstate_getStencilOpSFail() === GE_STENCILOP_KEEP
      )
    }
    return true
  }

  // This is used to figure out when we can replace discard with alpha blending.
  function NeedsTestDiscard() {
    var funcA
    var funcB
    var eq
    // We assume this is called only when enabled and not trivially true (may also
    // be for color testing.)
    if (gstate_isStencilTestEnabled() && gstate_getStencilWriteMask() !== 0xff) {
      return true
    }
    if (gstate_isDepthTestEnabled() && gstate_isDepthWriteEnabled()) {
      return true
    }
    if (!gstate_isAlphaBlendEnabled()) {
      return true
    }
    funcA = gstate_getBlendFuncA()
    if (funcA !== GE_SRCBLEND_SRCALPHA && funcA !== GE_SRCBLEND_DOUBLESRCALPHA) {
      return true
    }
    // GE_DSTBLEND_DOUBLEINVSRCALPHA is actually inverse double src alpha, and
    // doubling zero is still zero.
    funcB = gstate_getBlendFuncB()
    if (
      funcB !== GE_DSTBLEND_INVSRCALPHA &&
      funcB !== GE_DSTBLEND_DOUBLEINVSRCALPHA
    ) {
      if (funcB !== GE_DSTBLEND_FIXB || gstate_getFixB() !== 0xffffff) {
        return true
      }
    }
    eq = gstate_getBlendEq()
    if (
      eq !== GE_BLENDMODE_MUL_AND_ADD &&
      eq !== GE_BLENDMODE_MUL_AND_SUBTRACT_REVERSE
    ) {
      return true
    }
    return gstate_isLogicOpEnabled() && gstate_getLogicOp() !== GE_LOGIC_COPY
  }

  function sm_FullAlpha() {
    return (
      gstate_c.vertexFullAlpha &&
      (gstate_c.textureSolidAlpha || !gstate_isTextureAlphaUsed())
    )
  }

  function IsAlphaTestTriviallyTrue() {
    switch (gstate_getAlphaTestFunction()) {
      case GE_COMP_ALWAYS:
        return true

      case GE_COMP_GEQUAL:
        // If alpha is full, it doesn't matter what the ref value is.
        return sm_FullAlpha() || gstate_getAlphaTestRef() === 0

      // Non-zero check. If we have no depth testing (and thus no depth writing),
      // and an alpha func that will result in no change if zero alpha, get rid of
      // the alpha test.
      case GE_COMP_NOTEQUAL:
      case GE_COMP_GREATER:
        if (
          gstate_getAlphaTestFunction() === GE_COMP_NOTEQUAL &&
          gstate_getAlphaTestRef() === 255
        ) {
          // Likely to be rare. Let's just skip the vertexFullAlpha optimization.
          return false
        }
        // If the texture and vertex only use 1.0 alpha, then the ref value
        // doesn't matter.
        return (
          sm_FullAlpha() ||
          (gstate_getAlphaTestRef() === 0 && !NeedsTestDiscard())
        )

      case GE_COMP_LEQUAL:
        return gstate_getAlphaTestRef() === 255

      default:
        return false
    }
  }

  function IsAlphaTestAgainstZero() {
    return gstate_getAlphaTestRef() === 0 && gstate_getAlphaTestMask() === 0xff
  }

  function IsColorTestAgainstZero() {
    return (
      gstate_getColorTestRef() === 0 && gstate_getColorTestMask() === 0xffffff
    )
  }

  function IsColorTestTriviallyTrue() {
    return gstate_getColorTestFunction() === GE_COMP_ALWAYS
  }

  function CanForceBilinear() {
    return (
      (!gstate_isColorTestEnabled() || IsColorTestTriviallyTrue()) &&
      (!gstate_isAlphaTestEnabled() || IsAlphaTestTriviallyTrue())
    )
  }

  // ConfigValues.h: TextureFiltering
  var TEX_FILTER_AUTO = 1
  var TEX_FILTER_FORCE_NEAREST = 2
  var TEX_FILTER_FORCE_LINEAR = 3
  var TEX_FILTER_AUTO_MAX_QUALITY = 4

  // The texture filtering setting, or TEX_FILTER_AUTO for a game that needs exact
  // filtering: one that compares filtered colors exactly.
  function GetTextureFilteringSetting() {
    return g_CompatFlags.TruncateBilinear ? TEX_FILTER_AUTO : g_Config.iTexFiltering
  }

  // The same, for a texture from a framebuffer, usually an effect like a blur or
  // bloom drawn small and scaled up. Nearest turns it into blocks.
  function GetFramebufferTextureFilteringSetting() {
    var setting = GetTextureFilteringSetting()
    return setting === TEX_FILTER_FORCE_NEAREST ? TEX_FILTER_AUTO : setting
  }

  function IsDepthTestEffectivelyDisabled() {
    if (!gstate_isDepthTestEnabled()) {
      return true
    }
    // We can ignore stencil, because ALWAYS and disabled choose the same stencil
    // path.
    if (gstate_getDepthTestFunction() !== GE_COMP_ALWAYS) {
      return false
    }
    return !gstate_isDepthWriteEnabled()
  }

  // nonAlphaSrcFactors, nonAlphaDestFactors: SRCALPHA, INVSRCALPHA and their
  // doubles have the same numbers in both.
  function sm_UsesSrcAlpha(func) {
    return func === 2 || func === 3 || func === 6 || func === 7
  }

  // Whether the color blend uses the source alpha, so the stencil can only be
  // written as alpha with a second output.
  function StencilToAlphaNeedsDualSource(replaceBlend) {
    var srcUsesAlpha
    if (IsStencilTestOutputDisabled() || gstate_isModeClear()) {
      return false
    }
    if (
      replaceBlend === REPLACE_BLEND_NO ||
      replaceBlend === REPLACE_BLEND_READ_FRAMEBUFFER
    ) {
      return false
    }
    // PRE_SRC applies the src factor in the shader, so the hardware blend doesn't
    // see it.
    srcUsesAlpha =
      sm_UsesSrcAlpha(gstate_getBlendFuncA()) &&
      replaceBlend !== REPLACE_BLEND_PRE_SRC
    if (!srcUsesAlpha && !sm_UsesSrcAlpha(gstate_getBlendFuncB())) {
      return false
    }
    // With no color written, the color blend can't need the source alpha (WipEout
    // Pure writes only the stencil this way, then blends with it as the
    // destination alpha).
    return (gstate_getColorMask() & 0x00ffffff) !== 0x00ffffff
  }

  // Whether the blend uses the src alpha (or src color) only in the src factor,
  // which the shader can then apply.
  function SrcAlphaOnlyInSrcFactor() {
    var funcA = gstate_getBlendFuncA()
    var funcB = gstate_getBlendFuncB()
    if (funcA !== GE_SRCBLEND_SRCALPHA && funcA !== GE_SRCBLEND_INVSRCALPHA) {
      return false
    }
    return (
      funcB === GE_DSTBLEND_DSTALPHA ||
      funcB === GE_DSTBLEND_INVDSTALPHA ||
      funcB >= GE_DSTBLEND_FIXB
    )
  }

  function ReplaceAlphaWithStencil(replaceBlend) {
    if (IsStencilTestOutputDisabled() || gstate_isModeClear()) {
      return REPLACE_ALPHA_NO
    }

    if (
      replaceBlend !== REPLACE_BLEND_NO &&
      replaceBlend !== REPLACE_BLEND_READ_FRAMEBUFFER
    ) {
      if (!StencilToAlphaNeedsDualSource(replaceBlend)) {
        return REPLACE_ALPHA_YES
      }
      return gstate_Use(GPU_USE_DUALSOURCE_BLEND)
        ? REPLACE_ALPHA_DUALSOURCE
        : REPLACE_ALPHA_NO
    }

    return REPLACE_ALPHA_YES
  }

  function ReplaceAlphaWithStencilType() {
    var is4444
    switch (gstate_c.framebufFormat) {
      case GE_FORMAT_565:
        // There's never a stencil value.  Maybe the right alpha is 1?
        return STENCIL_VALUE_ONE

      case GE_FORMAT_5551:
        switch (gstate_getStencilOpZPass()) {
          // Technically, this should only ever use zero/one.
          case GE_STENCILOP_REPLACE:
            return (gstate_getStencilTestRef() & 0x80) !== 0
              ? STENCIL_VALUE_ONE
              : STENCIL_VALUE_ZERO

          // Decrementing always zeros, since there's only one bit.
          case GE_STENCILOP_DECR:
          case GE_STENCILOP_ZERO:
            return STENCIL_VALUE_ZERO

          // Incrementing always fills, since there's only one bit.
          case GE_STENCILOP_INCR:
            return STENCIL_VALUE_ONE

          case GE_STENCILOP_INVERT:
            return STENCIL_VALUE_INVERT
        }
        return STENCIL_VALUE_KEEP
    }

    is4444 = gstate_c.framebufFormat === GE_FORMAT_4444
    switch (gstate_getStencilOpZPass()) {
      case GE_STENCILOP_REPLACE:
        return STENCIL_VALUE_UNIFORM

      case GE_STENCILOP_ZERO:
        return STENCIL_VALUE_ZERO

      case GE_STENCILOP_DECR:
        return is4444 ? STENCIL_VALUE_DECR_4BIT : STENCIL_VALUE_DECR_8BIT

      case GE_STENCILOP_INCR:
        return is4444 ? STENCIL_VALUE_INCR_4BIT : STENCIL_VALUE_INCR_8BIT

      case GE_STENCILOP_INVERT:
        return STENCIL_VALUE_INVERT
    }
    return STENCIL_VALUE_KEEP
  }

  // Fixed color blends (with FIXA as the src factor) that REPLACE_BLEND_PRE_SRC
  // computes like the GE.
  function IsGEExactFixedBlend(funcB, eq) {
    return funcB === GE_DSTBLEND_FIXB && eq === GE_BLENDMODE_MUL_AND_ADD
  }

  function sm_IsTrivialFix(fix) {
    return fix === 0xffffff || fix === 0
  }

  function ReplaceBlendWithShader(bufferFormat) {
    var eq
    var funcA
    var funcB
    var is565 = bufferFormat === GE_FORMAT_565
    var trivialA
    var trivialB

    if (gstate_c.blueToAlpha) {
      return REPLACE_BLEND_BLUE_TO_ALPHA
    }

    if (!gstate_isAlphaBlendEnabled() || gstate_isModeClear()) {
      return REPLACE_BLEND_NO
    }

    eq = gstate_getBlendEq()
    // Let's get the non-factor modes out of the way first.
    switch (eq) {
      case GE_BLENDMODE_ABSDIFF:
        return REPLACE_BLEND_READ_FRAMEBUFFER

      case GE_BLENDMODE_MIN:
      case GE_BLENDMODE_MAX:
        return gstate_Use(GPU_USE_BLEND_MINMAX)
          ? REPLACE_BLEND_STANDARD
          : REPLACE_BLEND_READ_FRAMEBUFFER

      case GE_BLENDMODE_MUL_AND_ADD:
      case GE_BLENDMODE_MUL_AND_SUBTRACT:
      case GE_BLENDMODE_MUL_AND_SUBTRACT_REVERSE:
        // Other blend equations simply don't blend on hardware.
        break

      default:
        return REPLACE_BLEND_NO
    }

    funcA = gstate_getBlendFuncA()
    funcB = gstate_getBlendFuncB()

    switch (funcA) {
      case GE_SRCBLEND_DOUBLESRCALPHA:
      case GE_SRCBLEND_DOUBLEINVSRCALPHA:
        // 2x alpha in the source function and not in the dest = source color
        // doubling. Even dest alpha is safe, since we're moving the * 2.0 into the
        // src color.
        switch (funcB) {
          case GE_DSTBLEND_SRCCOLOR:
          case GE_DSTBLEND_INVSRCCOLOR:
            // When inversing, alpha clamping isn't an issue.
            if (funcA === GE_SRCBLEND_DOUBLEINVSRCALPHA) {
              return REPLACE_BLEND_2X_ALPHA
            }
            // Can't double, we need the source color to be correct.
            // Doubling only alpha would clamp the src alpha incorrectly.
            return REPLACE_BLEND_READ_FRAMEBUFFER

          case GE_DSTBLEND_DOUBLEDSTALPHA:
          case GE_DSTBLEND_DOUBLEINVDSTALPHA:
            return is565 ? REPLACE_BLEND_2X_ALPHA : REPLACE_BLEND_READ_FRAMEBUFFER

          case GE_DSTBLEND_DOUBLESRCALPHA:
            // We can't technically do this correctly (due to clamping) without
            // reading the dst color. Using a copy isn't accurate either, though,
            // when there's overlap. Through mode is mostly full screen passes that
            // don't overlap themselves, so a copy is safe there. Super Stardust
            // composites its bloom at alpha 0xFF, doubling the dst, which 2x alpha
            // clamps to 1x.
            return gstate_isModeThrough()
              ? REPLACE_BLEND_READ_FRAMEBUFFER
              : REPLACE_BLEND_PRE_SRC_2X_ALPHA

          case GE_DSTBLEND_DOUBLEINVSRCALPHA:
            // For the inverse, doubling alpha is safe, because it will clamp
            // correctly.
            return REPLACE_BLEND_PRE_SRC_2X_ALPHA

          default:
            // This outputs the original alpha for the dest factor.
            return REPLACE_BLEND_PRE_SRC
        }

      case GE_SRCBLEND_DOUBLEDSTALPHA:
        switch (funcB) {
          case GE_DSTBLEND_DOUBLESRCALPHA:
          case GE_DSTBLEND_DOUBLEINVSRCALPHA:
            // Double both src (for dst alpha) and alpha (for dst factor.)
            // But to be accurate (clamping), we need to read the dst color.
            return is565 ? REPLACE_BLEND_2X_ALPHA : REPLACE_BLEND_READ_FRAMEBUFFER

          default:
            // We can't technically do this correctly (due to clamping) without
            // reading the dst alpha. In 565 it is zero.
            return is565 ? REPLACE_BLEND_STANDARD : REPLACE_BLEND_READ_FRAMEBUFFER
        }

      case GE_SRCBLEND_DOUBLEINVDSTALPHA:
        // Inverse double dst alpha is tricky.  Doubling the src color is probably
        // the wrong direction, halving might be more correct.  We really need to
        // read the dst color.
        switch (funcB) {
          case GE_DSTBLEND_DOUBLESRCALPHA:
          case GE_DSTBLEND_DOUBLEINVSRCALPHA:
            return is565 ? REPLACE_BLEND_2X_ALPHA : REPLACE_BLEND_READ_FRAMEBUFFER

          default:
            return is565 ? REPLACE_BLEND_STANDARD : REPLACE_BLEND_READ_FRAMEBUFFER
        }

      case GE_SRCBLEND_DSTCOLOR:
      case GE_SRCBLEND_INVDSTCOLOR:
      case GE_SRCBLEND_SRCALPHA:
      case GE_SRCBLEND_INVSRCALPHA:
      case GE_SRCBLEND_DSTALPHA:
      case GE_SRCBLEND_INVDSTALPHA:
        switch (funcB) {
          case GE_DSTBLEND_DOUBLESRCALPHA:
            if (
              funcA === GE_SRCBLEND_SRCALPHA ||
              funcA === GE_SRCBLEND_INVSRCALPHA
            ) {
              // Can't safely double alpha, will clamp.  However, a copy may easily
              // be worse due to overlap.
              return REPLACE_BLEND_PRE_SRC_2X_ALPHA
            }
            // This means dst alpha/color is used in the src factor.
            // Unfortunately, copying here causes overlap problems in Silent Hill
            // games (it seems?) We will just hope that doubling alpha for the dst
            // factor will not clamp too badly. Through mode is mostly full screen
            // passes that don't overlap themselves, so a copy is safe there.
            // MotorStorm brightens its frame with DSTCOLOR + DOUBLESRCALPHA at
            // alpha 0xFE, which is up to 3x the dst, and doubling alpha in the
            // shader clamps that to 2x.
            return gstate_isModeThrough()
              ? REPLACE_BLEND_READ_FRAMEBUFFER
              : REPLACE_BLEND_2X_ALPHA

          case GE_DSTBLEND_DOUBLEINVSRCALPHA:
            // For inverse, things are simpler.  Clamping isn't an issue, as long
            // as we avoid messing with the other factor's components.
            if (
              funcA === GE_SRCBLEND_SRCALPHA ||
              funcA === GE_SRCBLEND_INVSRCALPHA
            ) {
              return REPLACE_BLEND_PRE_SRC_2X_ALPHA
            }
            return REPLACE_BLEND_2X_ALPHA

          case GE_DSTBLEND_DOUBLEDSTALPHA:
          case GE_DSTBLEND_DOUBLEINVDSTALPHA:
            return is565 ? REPLACE_BLEND_STANDARD : REPLACE_BLEND_READ_FRAMEBUFFER

          default:
            return REPLACE_BLEND_STANDARD
        }

      default:
        // GE_SRCBLEND_FIXA
        switch (funcB) {
          case GE_DSTBLEND_DOUBLESRCALPHA:
            // L.A. Rush ends up here (detail textures at the end of the frame). It
            // uses FIXA = 0 (no src color contribution). There is no way to do it
            // without reading the framebuffer, or two passes.
            return REPLACE_BLEND_READ_FRAMEBUFFER

          case GE_DSTBLEND_DOUBLEINVSRCALPHA:
            // Doubling alpha is safe for the inverse, will clamp to zero either
            // way.
            return REPLACE_BLEND_2X_ALPHA

          case GE_DSTBLEND_DOUBLEDSTALPHA:
          case GE_DSTBLEND_DOUBLEINVDSTALPHA:
            // Alpha is irrelevant with 565.
            return is565 ? REPLACE_BLEND_STANDARD : REPLACE_BLEND_READ_FRAMEBUFFER

          case GE_DSTBLEND_SRCCOLOR:
          case GE_DSTBLEND_INVSRCCOLOR:
          case GE_DSTBLEND_SRCALPHA:
          case GE_DSTBLEND_INVSRCALPHA:
          case GE_DSTBLEND_DSTALPHA:
          case GE_DSTBLEND_INVDSTALPHA:
            return REPLACE_BLEND_STANDARD
        }
        // GE_DSTBLEND_FIXB
        trivialA = sm_IsTrivialFix(gstate_getFixA())
        trivialB = sm_IsTrivialFix(gstate_getFixB())
        if (gstate_getFixA() === 0xffffff && gstate_getFixB() === 0) {
          // Some games specify this. Some GPUs may prefer blending off entirely.
          return REPLACE_BLEND_NO
        }
        if (IsGEExactFixedBlend(funcB, eq)) {
          // 0 and 0xFFFFFF are exact as blend factors. Other fixed colors need the
          // GE's math, see ConvertBlendState.
          return trivialA && trivialB
            ? REPLACE_BLEND_STANDARD
            : REPLACE_BLEND_PRE_SRC
        }
        // With one of them trivial, we can represent this with standard factors.
        // Otherwise multiply the src color in the shader, that way it's always
        // accurate.
        return trivialA || trivialB
          ? REPLACE_BLEND_STANDARD
          : REPLACE_BLEND_PRE_SRC
    }
  }

  // Viewport and scissor really could be treated entirely separately, but the
  // non-buffered case is nicer by doing them "together".
  function ViewportAndScissor() {
    this.scissorX = 0
    this.scissorY = 0
    this.scissorW = 0
    this.scissorH = 0
    this.viewportX = 0
    this.viewportY = 0
    this.viewportW = 0
    this.viewportH = 0
  }

  var sm_outputRect = { x: 0, y: 0, w: 0, h: 0 }

  function ConvertViewportAndScissor(
    useBufferedRendering,
    renderWidth,
    renderHeight,
    bufferWidth,
    bufferHeight,
    out
  ) {
    // Scissor. The scissor needs to be offset by the framebuffer offset.
    var scissorX1 = gstate_getScissorX1()
    var scissorY1 = gstate_getScissorY1()
    var scissorW = gstate_getScissorX2() + 1 - scissorX1
    var scissorH = gstate_getScissorY2() + 1 - scissorY1
    var offsetX = 0
    var offsetY = 0
    var factorX
    var factorY
    if (useBufferedRendering) {
      factorX = renderWidth / bufferWidth
      factorY = renderHeight / bufferHeight
    } else {
      // Hacky path for non-buffered rendering.
      CalculateDisplayOutputRect(
        sm_outputRect,
        480,
        272,
        gl.drawingBufferWidth,
        gl.drawingBufferHeight
      )
      offsetX = sm_outputRect.x
      offsetY = sm_outputRect.y
      factorX = sm_outputRect.w / 480
      factorY = sm_outputRect.h / 272
    }

    if (scissorW < 0 || scissorH < 0) {
      // Bad scissor, kill all drawing with a valid scissor setup.
      out.scissorX = 0
      out.scissorY = 0
      out.scissorW = 0
      out.scissorH = 0
    } else {
      out.scissorX = (offsetX + (scissorX1 + gstate_c.curRTOffsetX) * factorX) | 0
      out.scissorY = (offsetY + (scissorY1 + gstate_c.curRTOffsetY) * factorY) | 0
      out.scissorW = (scissorW * factorX) | 0
      out.scissorH = (scissorH * factorY) | 0
    }
    out.viewportX = offsetX | 0
    out.viewportY = offsetY | 0
    out.viewportW = (gstate_c.curRTWidth * factorX) | 0
    out.viewportH = (gstate_c.curRTHeight * factorY) | 0
  }

  // By GEBlendSrcFactor and GEBlendDstFactor. The doubles are done in the shader.
  var genericALookup = [
    BlendFactor_DST_COLOR,
    BlendFactor_ONE_MINUS_DST_COLOR,
    BlendFactor_SRC_ALPHA,
    BlendFactor_ONE_MINUS_SRC_ALPHA,
    BlendFactor_DST_ALPHA,
    BlendFactor_ONE_MINUS_DST_ALPHA,
    BlendFactor_SRC_ALPHA,
    BlendFactor_ONE_MINUS_SRC_ALPHA,
    BlendFactor_DST_ALPHA,
    BlendFactor_ONE_MINUS_DST_ALPHA,
    BlendFactor_CONSTANT_COLOR,
  ]

  var genericBLookup = [
    BlendFactor_SRC_COLOR,
    BlendFactor_ONE_MINUS_SRC_COLOR,
    BlendFactor_SRC_ALPHA,
    BlendFactor_ONE_MINUS_SRC_ALPHA,
    BlendFactor_DST_ALPHA,
    BlendFactor_ONE_MINUS_DST_ALPHA,
    BlendFactor_SRC_ALPHA,
    BlendFactor_ONE_MINUS_SRC_ALPHA,
    BlendFactor_DST_ALPHA,
    BlendFactor_ONE_MINUS_DST_ALPHA,
    BlendFactor_CONSTANT_COLOR,
  ]

  var eqLookupNoMinMax = [
    BlendEq_ADD,
    BlendEq_SUBTRACT,
    BlendEq_REVERSE_SUBTRACT,
    BlendEq_ADD, // GE_BLENDMODE_MIN
    BlendEq_ADD, // GE_BLENDMODE_MAX
    BlendEq_ADD, // GE_BLENDMODE_ABSDIFF
    BlendEq_ADD,
    BlendEq_ADD,
  ]

  var eqLookup = [
    BlendEq_ADD,
    BlendEq_SUBTRACT,
    BlendEq_REVERSE_SUBTRACT,
    BlendEq_MIN, // GE_BLENDMODE_MIN
    BlendEq_MAX, // GE_BLENDMODE_MAX
    BlendEq_MAX, // GE_BLENDMODE_ABSDIFF
    BlendEq_ADD,
    BlendEq_ADD,
  ]

  function toDualSource(blendfunc) {
    if (blendfunc === BlendFactor_SRC_ALPHA) {
      return BlendFactor_SRC1_ALPHA
    }
    if (blendfunc === BlendFactor_ONE_MINUS_SRC_ALPHA) {
      return BlendFactor_ONE_MINUS_SRC1_ALPHA
    }
    return blendfunc
  }

  function blendColor2Func(fix) {
    var r = fix & 0xff
    var g = (fix >> 8) & 0xff
    var b = (fix >> 16) & 0xff
    if (fix === 0xffffff) {
      return BlendFactor_ONE
    }
    if (fix === 0) {
      return BlendFactor_ZERO
    }
    // Otherwise, it's approximate if we pick ONE/ZERO: 0.99 and 0.01.
    if (r >= 253 && g >= 253 && b >= 253) {
      return BlendFactor_ONE
    }
    if (r <= 2 && g <= 2 && b <= 2) {
      return BlendFactor_ZERO
    }
    return BlendFactor_INVALID
  }

  function blendColorSimilar(a, b, margin) {
    return (
      Math.abs((a & 0xff) - (b & 0xff)) <= margin &&
      Math.abs(((a >> 8) & 0xff) - ((b >> 8) & 0xff)) <= margin &&
      Math.abs(((a >> 16) & 0xff) - ((b >> 16) & 0xff)) <= margin
    )
  }

  // Try to simulate some common logic ops by using blend, if needed.
  // The shader might also need modification, the below function
  // SimulateLogicOpShaderTypeIfNeeded takes care of that.
  // JS: WebGL has no logic ops (GPU_USE_LOGIC_OP), so this is always needed when
  // the shader can not read the framebuffer or has no integers.
  function SimulateLogicOpIfNeeded(blendState) {
    if (!gstate_isLogicOpEnabled()) {
      return false
    }

    // Note: our shader solution applies logic ops BEFORE blending, not correctly
    // after. This is however fine for the most common ones, like CLEAR/NOOP/SET,
    // etc.
    switch (gstate_getLogicOp()) {
      case GE_LOGIC_CLEAR:
        blendState.srcColor = BlendFactor_ZERO
        blendState.dstColor = BlendFactor_ZERO
        blendState.eqColor = BlendEq_ADD
        return true
      case GE_LOGIC_INVERTED:
        blendState.srcColor = BlendFactor_ONE
        blendState.dstColor = BlendFactor_ONE
        blendState.eqColor = BlendEq_SUBTRACT
        return true
      case GE_LOGIC_NOOP:
        blendState.srcColor = BlendFactor_ZERO
        blendState.dstColor = BlendFactor_ONE
        blendState.eqColor = BlendEq_ADD
        return true
      case GE_LOGIC_OR:
      case GE_LOGIC_OR_INVERTED: // Inverted in shader.
      case GE_LOGIC_SET:
        blendState.srcColor = BlendFactor_ONE
        blendState.dstColor = BlendFactor_ONE
        blendState.eqColor = BlendEq_ADD
        return true
    }
    return false
  }

  // Choose the shader part of the above logic op fallback simulation.
  function SimulateLogicOpShaderTypeIfNeeded() {
    if (gstate_isLogicOpEnabled()) {
      switch (gstate_getLogicOp()) {
        case GE_LOGIC_COPY_INVERTED:
        case GE_LOGIC_AND_INVERTED:
        case GE_LOGIC_OR_INVERTED:
        case GE_LOGIC_NOR:
        case GE_LOGIC_NAND:
        case GE_LOGIC_EQUIV:
          return LOGICOPTYPE_INVERT
        case GE_LOGIC_INVERTED:
        case GE_LOGIC_SET:
          return LOGICOPTYPE_ONE
      }
    }
    return LOGICOPTYPE_NORMAL
  }

  // Computed blend setup, including shader stuff.
  function GenericBlendState() {
    this.applyFramebufferRead = false
    this.dirtyShaderBlendFixValues = false
    // Shader generation state
    this.replaceAlphaWithStencil = REPLACE_ALPHA_NO
    this.replaceBlend = REPLACE_BLEND_NO
    this.simulateLogicOpType = LOGICOPTYPE_NORMAL
    // Resulting hardware blend state
    this.blendEnabled = false
    this.srcColor = BlendFactor_ONE
    this.dstColor = BlendFactor_ZERO
    this.srcAlpha = BlendFactor_ONE
    this.dstAlpha = BlendFactor_ZERO
    this.eqColor = BlendEq_ADD
    this.eqAlpha = BlendEq_ADD
    this.useBlendColor = false
    this.blendColor = 0
    // The color channels are a GE fixed blend factor, applied as (2c+1)/512 like
    // the GE does.
    this.blendColorGE = false
  }

  GenericBlendState.prototype.setFactors = function (srcC, dstC, srcA, dstA) {
    this.srcColor = srcC
    this.dstColor = dstC
    this.srcAlpha = srcA
    this.dstAlpha = dstA
  }

  GenericBlendState.prototype.setEquation = function (eqC, eqA) {
    this.eqColor = eqC
    this.eqAlpha = eqA
  }

  GenericBlendState.prototype.setBlendColor = function (color, alpha) {
    this.blendColor = color | (alpha << 24)
    this.useBlendColor = true
    this.blendColorGE = false
  }

  GenericBlendState.prototype.setBlendColorGE = function (color, alpha) {
    this.setBlendColor(color, alpha)
    this.blendColorGE = true
  }

  GenericBlendState.prototype.defaultBlendColor = function (alpha) {
    this.setBlendColor(0xffffff, alpha)
  }

  // blendColorToFloat4
  function sm_ApplyBlendColor(blendState) {
    var c = blendState.blendColor
    var r = c & 0xff
    var g = (c >>> 8) & 0xff
    var b = (c >>> 16) & 0xff
    var a = (c >>> 24) / 255
    if (blendState.blendColorGE) {
      glc_BlendColor((2 * r + 1) / 512, (2 * g + 1) / 512, (2 * b + 1) / 512, a)
    } else {
      glc_BlendColor(r / 255, g / 255, b / 255, a)
    }
  }

  function ApplyStencilReplaceAndLogicOpIgnoreBlend(
    replaceAlphaWithStencil,
    blendState
  ) {
    var stencilType = STENCIL_VALUE_KEEP
    if (replaceAlphaWithStencil === REPLACE_ALPHA_YES) {
      stencilType = ReplaceAlphaWithStencilType()
    }

    // We're not blending, but we may still want to "blend" for stencil.
    // This is only useful for INCR/DECR/INVERT.  Others can write directly.
    switch (stencilType) {
      case STENCIL_VALUE_INCR_4BIT:
      case STENCIL_VALUE_INCR_8BIT:
        // We'll add the incremented value output by the shader.
        blendState.blendEnabled = true
        blendState.setFactors(
          BlendFactor_ONE,
          BlendFactor_ZERO,
          BlendFactor_ONE,
          BlendFactor_ONE
        )
        blendState.setEquation(BlendEq_ADD, BlendEq_ADD)
        break

      case STENCIL_VALUE_DECR_4BIT:
      case STENCIL_VALUE_DECR_8BIT:
        // We'll subtract the incremented value output by the shader.
        // JS: PPSSPP has SUBTRACT here and REVERSE_SUBTRACT for INVERT (in the three
        // places), but the first is the shader's value less the buffer's: it is
        // the other way around, as gpu/stencil/writemask shows.
        blendState.blendEnabled = true
        blendState.setFactors(
          BlendFactor_ONE,
          BlendFactor_ZERO,
          BlendFactor_ONE,
          BlendFactor_ONE
        )
        blendState.setEquation(BlendEq_ADD, BlendEq_REVERSE_SUBTRACT)
        break

      case STENCIL_VALUE_INVERT:
        // The shader will output one, and subtracting will essentially invert.
        blendState.blendEnabled = true
        blendState.setFactors(
          BlendFactor_ONE,
          BlendFactor_ZERO,
          BlendFactor_ONE,
          BlendFactor_ONE
        )
        blendState.setEquation(BlendEq_ADD, BlendEq_SUBTRACT)
        break

      default:
        blendState.blendEnabled = false
        // For GenericLogicState::ApplyToBlendState.
        blendState.setFactors(
          BlendFactor_ONE,
          BlendFactor_ZERO,
          BlendFactor_ONE,
          BlendFactor_ZERO
        )
        blendState.setEquation(BlendEq_ADD, BlendEq_ADD)
        break
    }
  }

  // The channels a clear writes (1, 2, 4, 8 for R, G, B, A). The pixel masks apply
  // to clears too (gpu/stencil/writemask); a partly masked channel goes by the
  // same heuristic as drawing.
  function ClearModeChannelMask() {
    var writable = ~gstate_getColorMask()
    var mask = 0
    var i
    for (i = 0; i < 4; i++) {
      if (
        (i < 3 ? gstate_isClearModeColorMask() : gstate_isClearModeAlphaMask()) &&
        ((writable >>> (i * 8)) & 0xff) >= 0x80
      ) {
        mask |= 1 << i
      }
    }
    return mask
  }

  function GenericMaskState() {
    this.applyFramebufferRead = false
    this.uniformMask = 0 // For each bit, opposite to the PSP.
    // The hardware channel masks, 1 bit per color component: RGBA from bit 0.
    this.channelMask = 0
  }

  // If we have to do it in the shader, we simply pass through all channels but
  // mask only in the shader instead.
  GenericMaskState.prototype.ConvertToShaderBlend = function () {
    this.channelMask = 0xf
    this.applyFramebufferRead = true
  }

  // If we can we emulate the colorMask by simply toggling the full R G B A masks
  // offered by modern hardware, we do that. This is 99.9% of the time.
  // When that's not enough, we fall back on a technique similar to shader
  // blending, we read from the framebuffer (or a copy of it).
  // We also prepare uniformMask so that if doing this in the shader gets
  // forced-on, we have the right mask already.
  function ConvertMaskState(maskState, useShader) {
    var colorMask
    var channelMask
    var i
    maskState.applyFramebufferRead = false
    if (gstate_c.blueToAlpha) {
      maskState.uniformMask = 0xff000000 | 0
      maskState.channelMask = 0x8
      return
    }

    // Invert to convert masks from the PSP's format where 1 is don't draw to PC
    // where 1 is draw.
    colorMask = ~gstate_getColorMask()

    maskState.uniformMask = colorMask
    maskState.channelMask = 0
    for (i = 0; i < 4; i++) {
      channelMask = (colorMask >>> (i * 8)) & 0xff
      if (channelMask === 0xff) {
        maskState.channelMask |= 1 << i
      } else if (channelMask !== 0) {
        // Shaders can emulate masking accurately. Alpha is the stencil, whose mask
        // the stencil buffer applies itself; doing it to the alpha copy in the
        // shader too costs a framebuffer read per draw (Gangs of London has
        // thousands), so alpha keeps the heuristic, which is exact for 5551.
        if (useShader !== FBReadSetting_Disallowed && i < 3) {
          maskState.applyFramebufferRead = true
          maskState.channelMask |= 1 << i
        } else if (channelMask >= 128) {
          // Use the old inaccurate heuristic.
          maskState.channelMask |= 1 << i
        }
      }
    }

    // Let's not write to alpha if stencil isn't enabled.
    // Also if the stencil type is set to KEEP, we shouldn't write to the
    // stencil/alpha channel.
    if (
      IsStencilTestOutputDisabled() ||
      ReplaceAlphaWithStencilType() === STENCIL_VALUE_KEEP
    ) {
      maskState.channelMask &= ~8
      maskState.uniformMask &= 0x00ffffff
    }

    // For 5551, only the top alpha bit matters.  We might even want to swizzle
    // 4444. Alpha should correctly read as 255 from a 5551 texture.
    if (gstate_FrameBufFormat() === GE_FORMAT_5551) {
      if (maskState.uniformMask < 0) {
        maskState.uniformMask |= 0xff000000
      } else {
        maskState.uniformMask &= 0x00ffffff
      }
    }
  }

  // Called even if AlphaBlendEnable == false - it also deals with stencil-related
  // blend state.
  function ConvertBlendState(blendState, useFBRead) {
    var replaceBlend
    var replaceAlphaWithStencil
    var usePreSrc = false
    var blendFuncEq
    var blendFuncA
    var blendFuncB
    var fixA
    var fixB
    var constantAlpha
    var constantAlphaGL
    var approxFuncA
    var approxFuncB
    var glBlendFuncA
    var glBlendFuncB
    var nearZeroA
    var colorEq
    var alphaEq
    var stencilValue

    // Blending is a bit complex to emulate.  This is due to several reasons:
    //
    //  * Doubled blend modes (src, dst, inversed) aren't supported in OpenGL.
    //    If possible, we double the src color or src alpha in the shader to
    //    account for these. These may clip incorrectly, so we avoid unfortunately.
    //  * OpenGL only has one arbitrary fixed color.  We premultiply the other in
    //    the shader.
    //  * The written output alpha should actually be the stencil value.  Alpha is
    //    not written.
    //
    // If we can't apply blending, we make a copy of the framebuffer and do it
    // manually.
    blendState.applyFramebufferRead = false
    blendState.dirtyShaderBlendFixValues = false
    blendState.useBlendColor = false

    if (gstate_c.dstSquared && useFBRead !== FBReadSetting_Forced) {
      blendState.blendEnabled = true
      blendState.replaceBlend = REPLACE_BLEND_NO
      blendState.simulateLogicOpType = SimulateLogicOpShaderTypeIfNeeded()
      blendState.replaceAlphaWithStencil = REPLACE_ALPHA_NO
      blendState.setEquation(BlendEq_ADD, BlendEq_ADD)
      blendState.setFactors(
        BlendFactor_ZERO,
        BlendFactor_DST_COLOR,
        BlendFactor_ZERO,
        BlendFactor_ONE
      )
      return
    }

    // JS: there is no framebuffer fetch in WebGL, so the C++'s cases for it are
    // not here.
    replaceBlend = ReplaceBlendWithShader(gstate_c.framebufFormat)
    if (useFBRead === FBReadSetting_Forced) {
      // Enforce blend replacement if enabled. If not, shouldn't do anything of
      // course.
      replaceBlend = gstate_isAlphaBlendEnabled()
        ? REPLACE_BLEND_READ_FRAMEBUFFER
        : REPLACE_BLEND_NO
    } else if (
      replaceBlend === REPLACE_BLEND_STANDARD &&
      StencilToAlphaNeedsDualSource(replaceBlend) &&
      SrcAlphaOnlyInSrcFactor()
    ) {
      // Apply the src factor in the shader, which leaves the alpha output free for
      // the stencil without dual source blending (WipEout Pure's additive glows,
      // SRCALPHA + FIXB).
      replaceBlend = REPLACE_BLEND_PRE_SRC
    }

    blendState.replaceBlend = replaceBlend

    blendState.simulateLogicOpType = SimulateLogicOpShaderTypeIfNeeded()

    replaceAlphaWithStencil = ReplaceAlphaWithStencil(replaceBlend)
    blendState.replaceAlphaWithStencil = replaceAlphaWithStencil

    switch (replaceBlend) {
      case REPLACE_BLEND_NO:
        // We may still want to do something about stencil -> alpha.
        ApplyStencilReplaceAndLogicOpIgnoreBlend(
          replaceAlphaWithStencil,
          blendState
        )

        if (useFBRead === FBReadSetting_Forced) {
          // If this is true, the logic and mask replacements will be applied, at
          // least. In that case, we should not apply any logic op simulation.
          blendState.simulateLogicOpType = LOGICOPTYPE_NORMAL
        }
        return

      case REPLACE_BLEND_BLUE_TO_ALPHA:
        blendState.blendEnabled = gstate_isAlphaBlendEnabled()
        // We'll later convert the color blend to blend in the alpha channel.
        break

      case REPLACE_BLEND_READ_FRAMEBUFFER:
        blendState.blendEnabled = true
        blendState.applyFramebufferRead = true
        blendState.simulateLogicOpType = LOGICOPTYPE_NORMAL
        break

      case REPLACE_BLEND_PRE_SRC:
      case REPLACE_BLEND_PRE_SRC_2X_ALPHA:
        blendState.blendEnabled = true
        usePreSrc = true
        break

      default:
        // REPLACE_BLEND_STANDARD, 2X_ALPHA, 2X_SRC
        blendState.blendEnabled = true
        break
    }

    blendFuncEq = gstate_getBlendEq()
    blendFuncA = gstate_getBlendFuncA()
    blendFuncB = gstate_getBlendFuncB()
    fixA = gstate_getFixA()
    fixB = gstate_getFixB()

    if (blendFuncA > GE_SRCBLEND_FIXA) {
      blendFuncA = GE_SRCBLEND_FIXA
    }
    if (blendFuncB > GE_DSTBLEND_FIXB) {
      blendFuncB = GE_DSTBLEND_FIXB
    }

    constantAlpha = 255
    constantAlphaGL = BlendFactor_ONE
    if (
      !IsStencilTestOutputDisabled() &&
      replaceAlphaWithStencil === REPLACE_ALPHA_NO
    ) {
      switch (ReplaceAlphaWithStencilType()) {
        case STENCIL_VALUE_UNIFORM:
          constantAlpha = gstate_getStencilTestRef()
          break

        case STENCIL_VALUE_INCR_4BIT:
        case STENCIL_VALUE_DECR_4BIT:
          constantAlpha = 16
          break

        case STENCIL_VALUE_INCR_8BIT:
        case STENCIL_VALUE_DECR_8BIT:
          constantAlpha = 1
          break
      }

      // Otherwise it will stay GL_ONE.
      if (constantAlpha <= 0) {
        constantAlphaGL = BlendFactor_ZERO
      } else if (constantAlpha < 255) {
        constantAlphaGL = BlendFactor_CONSTANT_ALPHA
      }
    }

    // Shortcut by using GL_ONE where possible, no need to set blendcolor
    approxFuncA = false
    if (blendFuncA === GE_SRCBLEND_FIXA) {
      glBlendFuncA = blendColor2Func(fixA)
      approxFuncA = !sm_IsTrivialFix(fixA)
    } else {
      glBlendFuncA = genericALookup[blendFuncA]
    }
    approxFuncB = false
    if (blendFuncB === GE_DSTBLEND_FIXB) {
      glBlendFuncB = blendColor2Func(fixB)
      approxFuncB = !sm_IsTrivialFix(fixB)
    } else {
      glBlendFuncB = genericBLookup[blendFuncB]
    }

    if (gstate_c.framebufFormat === GE_FORMAT_565) {
      if (
        blendFuncA === GE_SRCBLEND_DSTALPHA ||
        blendFuncA === GE_SRCBLEND_DOUBLEDSTALPHA
      ) {
        glBlendFuncA = BlendFactor_ZERO
      }
      if (
        blendFuncA === GE_SRCBLEND_INVDSTALPHA ||
        blendFuncA === GE_SRCBLEND_DOUBLEINVDSTALPHA
      ) {
        glBlendFuncA = BlendFactor_ONE
      }
      if (
        blendFuncB === GE_DSTBLEND_DSTALPHA ||
        blendFuncB === GE_DSTBLEND_DOUBLEDSTALPHA
      ) {
        glBlendFuncB = BlendFactor_ZERO
      }
      if (
        blendFuncB === GE_DSTBLEND_INVDSTALPHA ||
        blendFuncB === GE_DSTBLEND_DOUBLEINVDSTALPHA
      ) {
        glBlendFuncB = BlendFactor_ONE
      }
    }

    if (usePreSrc) {
      glBlendFuncA = BlendFactor_ONE
      // Need to pull in the fixed color.
      if (blendFuncA === GE_SRCBLEND_FIXA) {
        blendState.dirtyShaderBlendFixValues = true
      }
    }

    if (replaceAlphaWithStencil === REPLACE_ALPHA_DUALSOURCE) {
      glBlendFuncA = toDualSource(glBlendFuncA)
      glBlendFuncB = toDualSource(glBlendFuncB)
    }

    if (
      usePreSrc &&
      replaceBlend === REPLACE_BLEND_PRE_SRC &&
      blendFuncA === GE_SRCBLEND_FIXA &&
      IsGEExactFixedBlend(blendFuncB, blendFuncEq)
    ) {
      // The shader computed the src term like the GE and lowered it so that the
      // hardware's rounding of the sum lands on the GE's floor of it, given the dst
      // factor (2B+1)/512 the GE multiplies with.
      if (sm_IsTrivialFix(fixB)) {
        glBlendFuncB = fixB === 0 ? BlendFactor_ZERO : BlendFactor_ONE
        if (constantAlphaGL === BlendFactor_CONSTANT_ALPHA) {
          blendState.defaultBlendColor(constantAlpha)
        }
      } else {
        glBlendFuncB = BlendFactor_CONSTANT_COLOR
        blendState.setBlendColorGE(fixB, constantAlpha)
      }
    } else if (blendFuncA === GE_SRCBLEND_FIXA || blendFuncB === GE_DSTBLEND_FIXB) {
      if (
        glBlendFuncA === BlendFactor_INVALID &&
        glBlendFuncB !== BlendFactor_INVALID
      ) {
        // Can use blendcolor trivially.
        blendState.setBlendColor(fixA, constantAlpha)
        glBlendFuncA = BlendFactor_CONSTANT_COLOR
      } else if (
        glBlendFuncA !== BlendFactor_INVALID &&
        glBlendFuncB === BlendFactor_INVALID
      ) {
        // Can use blendcolor trivially.
        blendState.setBlendColor(fixB, constantAlpha)
        glBlendFuncB = BlendFactor_CONSTANT_COLOR
      } else if (
        glBlendFuncA === BlendFactor_INVALID &&
        glBlendFuncB === BlendFactor_INVALID
      ) {
        if (blendColorSimilar(fixA, 0xffffff ^ fixB, 25)) {
          glBlendFuncA = BlendFactor_CONSTANT_COLOR
          glBlendFuncB = BlendFactor_ONE_MINUS_CONSTANT_COLOR
          blendState.setBlendColor(fixA, constantAlpha)
        } else if (blendColorSimilar(fixA, fixB, 25)) {
          glBlendFuncA = BlendFactor_CONSTANT_COLOR
          glBlendFuncB = BlendFactor_CONSTANT_COLOR
          blendState.setBlendColor(fixA, constantAlpha)
        } else {
          // Let's approximate, at least.  Close is better than totally off.
          nearZeroA = blendColorSimilar(fixA, 0, 64)
          if (nearZeroA || blendColorSimilar(fixA, 0xffffff, 64)) {
            glBlendFuncA = nearZeroA ? BlendFactor_ZERO : BlendFactor_ONE
            glBlendFuncB = BlendFactor_CONSTANT_COLOR
            blendState.setBlendColor(fixB, constantAlpha)
          } else {
            // We need to pick something.  Let's go with A as the fixed color.
            glBlendFuncA = BlendFactor_CONSTANT_COLOR
            glBlendFuncB = blendColorSimilar(fixB, 0, 64)
              ? BlendFactor_ZERO
              : BlendFactor_ONE
            blendState.setBlendColor(fixA, constantAlpha)
          }
        }
      } else if (blendFuncA === GE_SRCBLEND_FIXA && !usePreSrc && approxFuncA) {
        // We optimized both, but that's probably not necessary, so let's pick one
        // to be constant.
        glBlendFuncA = BlendFactor_CONSTANT_COLOR
        blendState.setBlendColor(fixA, constantAlpha)
      } else if (approxFuncB) {
        glBlendFuncB = BlendFactor_CONSTANT_COLOR
        blendState.setBlendColor(fixB, constantAlpha)
      } else if (constantAlphaGL === BlendFactor_CONSTANT_ALPHA) {
        blendState.defaultBlendColor(constantAlpha)
      }
    } else if (constantAlphaGL === BlendFactor_CONSTANT_ALPHA) {
      blendState.defaultBlendColor(constantAlpha)
    }

    // At this point, through all paths above, glBlendFuncA and glBlendFuncB will be
    // set right somehow.
    colorEq = gstate_Use(GPU_USE_BLEND_MINMAX)
      ? eqLookup[blendFuncEq]
      : eqLookupNoMinMax[blendFuncEq]

    // The stencil-to-alpha in fragment shader doesn't apply here (blending is
    // enabled), and we shouldn't do any blending in the alpha channel as that
    // doesn't seem to happen on PSP.  So, we attempt to apply the stencil to the
    // alpha, since that's what should be stored.
    alphaEq = BlendEq_ADD
    if (replaceAlphaWithStencil !== REPLACE_ALPHA_NO) {
      // Let the fragment shader take care of it.
      switch (ReplaceAlphaWithStencilType()) {
        case STENCIL_VALUE_INCR_4BIT:
        case STENCIL_VALUE_INCR_8BIT:
          // We'll add the increment value.
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            BlendFactor_ONE,
            BlendFactor_ONE
          )
          break

        case STENCIL_VALUE_DECR_4BIT:
        case STENCIL_VALUE_DECR_8BIT:
          // Like add with a small value, but subtracting.
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            BlendFactor_ONE,
            BlendFactor_ONE
          )
          alphaEq = BlendEq_REVERSE_SUBTRACT
          break

        case STENCIL_VALUE_INVERT:
          // This will subtract by one, effectively inverting the bits.
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            BlendFactor_ONE,
            BlendFactor_ONE
          )
          alphaEq = BlendEq_SUBTRACT
          break

        default:
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            BlendFactor_ONE,
            BlendFactor_ZERO
          )
          break
      }
    } else if (!IsStencilTestOutputDisabled()) {
      stencilValue = ReplaceAlphaWithStencilType()
      if (stencilValue === STENCIL_VALUE_UNIFORM && constantAlpha === 0x00) {
        stencilValue = STENCIL_VALUE_ZERO
      } else if (stencilValue === STENCIL_VALUE_UNIFORM && constantAlpha === 0xff) {
        stencilValue = STENCIL_VALUE_ONE
      }
      switch (stencilValue) {
        case STENCIL_VALUE_KEEP:
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            BlendFactor_ZERO,
            BlendFactor_ONE
          )
          break
        case STENCIL_VALUE_ONE:
          // This won't give one but it's our best shot...
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            BlendFactor_ONE,
            BlendFactor_ONE
          )
          break
        case STENCIL_VALUE_ZERO:
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            BlendFactor_ZERO,
            BlendFactor_ZERO
          )
          break
        case STENCIL_VALUE_UNIFORM:
          // This won't give a correct value (it multiplies) but it may be better
          // than random values.
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            constantAlphaGL,
            BlendFactor_ZERO
          )
          break
        case STENCIL_VALUE_INCR_4BIT:
        case STENCIL_VALUE_INCR_8BIT:
          // This won't give a correct value always, but it will try to increase at
          // least.
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            constantAlphaGL,
            BlendFactor_ONE
          )
          break
        case STENCIL_VALUE_DECR_4BIT:
        case STENCIL_VALUE_DECR_8BIT:
          // This won't give a correct value always, but it will try to decrease at
          // least.
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            constantAlphaGL,
            BlendFactor_ONE
          )
          alphaEq = BlendEq_REVERSE_SUBTRACT
          break
        case STENCIL_VALUE_INVERT:
          blendState.setFactors(
            glBlendFuncA,
            glBlendFuncB,
            BlendFactor_ONE,
            BlendFactor_ONE
          )
          // If the output alpha is near 1, this will basically invert.  It's our
          // best shot.
          alphaEq = BlendEq_SUBTRACT
          break
      }
    } else if (replaceBlend === REPLACE_BLEND_BLUE_TO_ALPHA) {
      blendState.setFactors(
        BlendFactor_ZERO,
        BlendFactor_ZERO,
        BlendFactor_ONE,
        glBlendFuncB
      )
      blendState.setEquation(BlendEq_ADD, colorEq)
      return
    } else {
      // Retain the existing value when stencil testing is off.
      blendState.setFactors(
        glBlendFuncA,
        glBlendFuncB,
        BlendFactor_ZERO,
        BlendFactor_ONE
      )
    }

    blendState.setEquation(colorEq, alphaEq)
  }

  function GenericLogicState() {
    // If set, logic op is applied in the shader INSTEAD of in hardware.
    // In this case, simulateLogicOpType and all that should be off.
    this.applyFramebufferRead = false
    // Shader generation
    this.logicOp = GE_LOGIC_COPY
  }

  GenericLogicState.prototype.ConvertToShaderBlend = function () {
    if (this.logicOp !== GE_LOGIC_COPY) {
      this.applyFramebufferRead = true
      // Same logicOp is kept.
    }
  }

  GenericLogicState.prototype.ApplyToBlendState = function (blendState) {
    if (SimulateLogicOpIfNeeded(blendState)) {
      if (!blendState.blendEnabled) {
        // If it wasn't turned on, make sure it is now.
        blendState.blendEnabled = true
        blendState.srcAlpha = BlendFactor_ONE
        blendState.dstAlpha = BlendFactor_ZERO
        blendState.eqAlpha = BlendEq_ADD
      }
      this.logicOp = GE_LOGIC_COPY
    }
  }

  function ConvertLogicOpState(logicOpState, shaderBitOpsSupported, useFBRead) {
    if (!gstate_isLogicOpEnabled() || gstate_getLogicOp() === GE_LOGIC_COPY) {
      // No matter what, don't need to do anything.
      logicOpState.logicOp = GE_LOGIC_COPY
      logicOpState.applyFramebufferRead = useFBRead === FBReadSetting_Forced
      return
    }

    if (shaderBitOpsSupported && useFBRead !== FBReadSetting_Disallowed) {
      // We have to emulate logic ops in the shader.
      logicOpState.applyFramebufferRead = true
      logicOpState.logicOp = gstate_getLogicOp()
    } else {
      // In this case, the SIMULATE fallback should kick in.
      // Need to make sure this is checking for the same things though...
      logicOpState.logicOp = GE_LOGIC_COPY
      logicOpState.applyFramebufferRead = false
    }
  }

  function GenericStencilFuncState() {
    this.enabled = false
    this.testFunc = GE_COMP_ALWAYS
    this.testRef = 0
    this.testMask = 0
    this.writeMask = 0
    this.sFail = GE_STENCILOP_KEEP
    this.zFail = GE_STENCILOP_KEEP
    this.zPass = GE_STENCILOP_KEEP
  }

  GenericStencilFuncState.prototype.usesRef = function () {
    return (
      this.sFail === GE_STENCILOP_REPLACE ||
      this.zFail === GE_STENCILOP_REPLACE ||
      this.zPass === GE_STENCILOP_REPLACE
    )
  }

  // rewriteFunc of ConvertStencilFunc5551, always with a ref of 0.
  GenericStencilFuncState.prototype.rewriteFunc = function (func) {
    // We can only safely rewrite if it doesn't use the ref, or if the ref is the
    // same.
    if (!this.usesRef() || (this.testRef & 0x80) === 0) {
      this.testFunc = func
      this.testRef = 0
      this.testMask = 0xff
    }
  }

  GenericStencilFuncState.prototype.rewriteRef = function (always) {
    this.testFunc = always ? GE_COMP_ALWAYS : GE_COMP_NEVER
    // Rewrite the ref (for REPLACE) to 0x00 or 0xFF (the "best" values) if safe.
    // This will only be called if the test doesn't need the ref. When it is not
    // used, 0xFF is a useful value later. Nuke the mask as well, since this is
    // always/never, just for consistency.
    this.testRef = this.usesRef() && (this.testRef & 0x80) === 0 ? 0 : 0xff
    this.testMask = 0xff
  }

  // Where the test passed, the value is known, but not on sFail.
  GenericStencilFuncState.prototype.rewritePassOps = function (from, to) {
    if (this.zFail === from) {
      this.zFail = to
    }
    if (this.zPass === from) {
      this.zPass = to
    }
  }

  GenericStencilFuncState.prototype.rewriteOps = function (from, to) {
    if (this.sFail === from) {
      this.sFail = to
    }
    this.rewritePassOps(from, to)
  }

  function ConvertStencilFunc5551(state) {
    // Flaws:
    // - INVERT should convert 1, 5, 0xFF to 0.  Currently it won't always.
    // - INCR twice shouldn't change the value.
    // - REPLACE should write 0 for 0x00 - 0x7F, and non-zero for 0x80 - 0xFF.
    // - Write mask may need double checking, but likely only the top bit matters.
    var usesRef = state.usesRef()
    var maskedRef = state.testRef & state.testMask
    var isFull = maskedRef === state.testMask && state.testMask !== 0

    // For 5551, we treat any non-zero value in the buffer as 255.  Only zero is
    // treated as zero.
    // See: https://github.com/hrydgard/ppsspp/pull/4150#issuecomment-26211193
    switch (state.testFunc) {
      case GE_COMP_NEVER:
      case GE_COMP_ALWAYS:
        // Fine as is.
        state.rewriteRef(state.testFunc === GE_COMP_ALWAYS)
        break
      case GE_COMP_EQUAL: // maskedRef == maskedBuffer
        if (maskedRef === 0) {
          // Remove any mask, we might have bits less than 255 but that should not
          // match.
          state.rewriteFunc(GE_COMP_EQUAL)
        } else if (isFull) {
          // Equal to 255, for our buffer, means not equal to zero.
          state.rewriteFunc(GE_COMP_NOTEQUAL)
        } else {
          // This should never pass, regardless of buffer value.  Only 0 and 255 are
          // directly equal.
          state.rewriteRef(false)
        }
        break
      case GE_COMP_NOTEQUAL: // maskedRef != maskedBuffer
        if (maskedRef === 0) {
          // Remove the mask, since our buffer might not be exactly 255.
          state.rewriteFunc(GE_COMP_NOTEQUAL)
        } else if (isFull) {
          // The only value != 255 is 0, in our buffer.
          state.rewriteFunc(GE_COMP_EQUAL)
        } else {
          // Every other value evaluates as not equal, always.
          state.rewriteRef(true)
        }
        break
      case GE_COMP_LESS: // maskedRef < maskedBuffer
        if (isFull) {
          // No possible value is less than 255.
          state.rewriteRef(false)
        } else {
          // "0 < (0 or 255)" and "254 < (0 or 255)" can only work for non zero.
          state.rewriteFunc(GE_COMP_NOTEQUAL)
        }
        break
      case GE_COMP_LEQUAL: // maskedRef <= maskedBuffer
        if (maskedRef === 0) {
          // 0 is <= every possible value.
          state.rewriteRef(true)
        } else {
          // "1 <= (0 or 255)" and "255 <= (0 or 255)" simply mean, anything but
          // zero.
          state.rewriteFunc(GE_COMP_NOTEQUAL)
        }
        break
      case GE_COMP_GREATER: // maskedRef > maskedBuffer
        if (maskedRef > 0) {
          // "1 > (0 or 255)" and "255 > (0 or 255)" can only match 0.
          state.rewriteFunc(GE_COMP_EQUAL)
        } else {
          // 0 is never greater than any possible value.
          state.rewriteRef(false)
        }
        break
      case GE_COMP_GEQUAL: // maskedRef >= maskedBuffer
        if (isFull) {
          // 255 is >= every possible value.
          state.rewriteRef(true)
        } else {
          // "0 >= (0 or 255)" and "254 >= "(0 or 255)" are the same, equal to zero.
          state.rewriteFunc(GE_COMP_EQUAL)
        }
        break
    }

    // Decrement always zeros, so let's rewrite those to be safe (even if it's not
    // 1.)
    state.rewriteOps(GE_STENCILOP_DECR, GE_STENCILOP_ZERO)

    if (
      state.testFunc === GE_COMP_NOTEQUAL &&
      state.testRef === 0 &&
      state.testMask !== 0
    ) {
      // If it's != 0 (as optimized above), then we can rewrite INVERT to ZERO.
      // With 1 bit of stencil, INVERT != 0 can only make it 0.
      state.rewritePassOps(GE_STENCILOP_INVERT, GE_STENCILOP_ZERO)
    }
    if (
      state.testFunc === GE_COMP_EQUAL &&
      state.testRef === 0 &&
      state.testMask !== 0
    ) {
      // If it's == 0 (as optimized above), then we can rewrite INCR to INVERT.
      // Otherwise we get 1, which we mostly handle, but won't INVERT correctly.
      // On sFail it's non-zero, and INCR keeps it that way (Warriors Orochi 2
      // draws its sky layers once each with EQUAL 0 and INCR on both.)
      state.rewritePassOps(GE_STENCILOP_INCR, GE_STENCILOP_INVERT)
    }
    if (!usesRef && state.testRef === 0xff) {
      // Safe to use REPLACE instead of INCR.
      state.rewriteOps(GE_STENCILOP_INCR, GE_STENCILOP_REPLACE)
    }
  }

  function ConvertStencilMask5551(state) {
    state.writeMask = state.writeMask >= 0x80 ? 0xff : 0x00
  }

  function ConvertStencilFuncState(state) {
    var depthTest
    // The PSP's mask is reversed (bits not to write.)  Ignore enabled, used for
    // clears too.
    state.writeMask = ~gstate_getStencilWriteMask() & 0xff
    state.enabled = gstate_isStencilTestEnabled()
    if (!state.enabled) {
      if (gstate_c.framebufFormat === GE_FORMAT_5551) {
        ConvertStencilMask5551(state)
      }
      return
    }

    state.sFail = gstate_getStencilOpSFail()
    state.zFail = gstate_getStencilOpZFail()
    state.zPass = gstate_getStencilOpZPass()

    state.testFunc = gstate_getStencilTestFunction()
    state.testRef = gstate_getStencilTestRef()
    state.testMask = gstate_getStencilTestMask()

    depthTest = gstate_isDepthTestEnabled()
    if (
      (state.sFail === state.zFail || !depthTest) &&
      state.sFail === state.zPass
    ) {
      // Common case: we're writing only to stencil (usually
      // REPLACE/REPLACE/REPLACE.) We want to write stencil to alpha in this case,
      // so switch to ALWAYS if already masked.
      if (
        (gstate_getColorMask() & 0x00ffffff) === 0x00ffffff &&
        (!depthTest || !gstate_isDepthWriteEnabled())
      ) {
        state.testFunc = GE_COMP_ALWAYS
      }
    }

    // Hard to do anything useful for 4444, and 8888 is fine.
    if (gstate_c.framebufFormat === GE_FORMAT_565) {
      state.writeMask = 0
    } else if (gstate_c.framebufFormat === GE_FORMAT_5551) {
      ConvertStencilMask5551(state)
      ConvertStencilFunc5551(state)
    }
  }

  // See issue #15898
  function SpongebobDepthInverseConditions(stencilState) {
    // Check that the depth/stencil state matches the conditions exactly.
    // Always with a depth test that's not writing to the depth buffer (only
    // stencil.)
    if (!gstate_isDepthTestEnabled() || gstate_isDepthWriteEnabled()) {
      return false
    }
    // Always GREATER_EQUAL, which we flip to LESS.
    if (gstate_getDepthTestFunction() !== GE_COMP_GEQUAL) {
      return false
    }

    // The whole purpose here is a depth fail that we need to write to alpha.
    if (
      stencilState.zFail !== GE_STENCILOP_ZERO ||
      stencilState.sFail !== GE_STENCILOP_KEEP ||
      stencilState.zPass !== GE_STENCILOP_KEEP
    ) {
      return false
    }
    if (
      stencilState.testFunc !== GE_COMP_ALWAYS ||
      stencilState.writeMask !== 0xff
    ) {
      return false
    }

    // Lastly, verify no color is written.  Natural way is a mask, in case another
    // game uses it. Note that the PSP masks are reversed compared to typical APIs.
    if (gstate_getColorMask() >>> 0 === 0xffffff00) {
      return true
    }

    // These games specifically use simple alpha blending with a constant zero
    // alpha.
    if (
      !gstate_isAlphaBlendEnabled() ||
      gstate_getBlendFuncA() !== GE_SRCBLEND_SRCALPHA ||
      gstate_getBlendFuncB() !== GE_DSTBLEND_INVSRCALPHA
    ) {
      return false
    }

    // Also make sure there's no texture, in case its alpha gets involved.
    if (gstate_isTextureMapEnabled()) {
      return false
    }

    // Spongebob uses material alpha.
    if (gstate_getMaterialAmbientA() === 0 && gstate_getMaterialUpdate() === 0) {
      return true
    }
    // MX vs ATV : Reflex uses vertex colors, should really check them...
    // Otherwise, color is most likely being used if we didn't hit the above.
    return gstate_getMaterialUpdate() === 1
  }

  function ComputedPipelineState() {
    this.blendState = new GenericBlendState()
    this.maskState = new GenericMaskState()
    this.logicState = new GenericLogicState()
  }

  ComputedPipelineState.prototype.FramebufferRead = function () {
    // If blending is off, its applyFramebufferRead can be false even after state
    // propagation. So it's not enough to check just that one.
    return (
      this.blendState.applyFramebufferRead ||
      this.maskState.applyFramebufferRead ||
      this.logicState.applyFramebufferRead
    )
  }

  ComputedPipelineState.prototype.Convert = function (
    shaderBitOpsSupported,
    fbReadAllowed
  ) {
    var allowed = fbReadAllowed ? FBReadSetting_Allowed : FBReadSetting_Disallowed
    // Passing on the previous applyFramebufferRead as forceFrameBuffer read in the
    // next one, thus propagating forward.
    ConvertMaskState(
      this.maskState,
      shaderBitOpsSupported ? allowed : FBReadSetting_Disallowed
    )
    ConvertLogicOpState(
      this.logicState,
      shaderBitOpsSupported,
      this.maskState.applyFramebufferRead ? FBReadSetting_Forced : allowed
    )
    ConvertBlendState(
      this.blendState,
      this.logicState.applyFramebufferRead ? FBReadSetting_Forced : allowed
    )

    // Note: If the blend state decided it had to use framebuffer reads,
    // we need to make sure that both mask and logic also use it, otherwise things
    // will go wrong.
    if (
      this.blendState.applyFramebufferRead ||
      this.logicState.applyFramebufferRead
    ) {
      // Without bitwise ops the shader can't apply the mask, so leave it to the
      // channel mask.
      if (shaderBitOpsSupported) {
        this.maskState.ConvertToShaderBlend()
      }
      this.logicState.ConvertToShaderBlend()
    } else {
      // If it isn't a read, we may need to change blending to apply the logic op.
      this.logicState.ApplyToBlendState(this.blendState)
    }
  }

  // StateMappingGLES.cpp ------------------------------------------------------

  function drawEngine_ApplyDrawState(prim) {
    var dirty = gstate_c.dirty
    var recheck = 0
    var useBufferedRendering
    var blendState
    var stencilState
    var vps
    var mask
    var enable
    var y

    if (
      (dirty &
        (DIRTY_BLEND_STATE |
          DIRTY_DEPTHSTENCIL_STATE |
          DIRTY_RASTER_STATE |
          DIRTY_VIEWPORTSCISSOR_STATE)) ===
      0
    ) {
      // Nothing to do, let's early-out
      return
    }

    useBufferedRendering = framebufferManager_UseBufferedRendering()

    if (dirty & DIRTY_BLEND_STATE) {
      if (gstate_isModeClear()) {
        mask = ClearModeChannelMask()
        glc_SetBlend(false, 0, 0, 0, 0, 0, 0)
        glc_ColorMask(mask & 1, mask & 2, mask & 4, mask & 8)
      } else {
        drawEngine_pipelineState.Convert(
          glcaps.bitwiseOps,
          gstate_Use(GPU_USE_SHADER_BLENDING)
        )
        blendState = drawEngine_pipelineState.blendState

        if (drawEngine_pipelineState.FramebufferRead()) {
          recheck |= sm_ApplyFramebufferRead(blendState)
        } else if (drawEngine_fboTexBound) {
          glc_BindTexture(1, null)
          drawEngine_fboTexBound = false
          recheck |= DIRTY_FRAGMENTSHADER_STATE
        }

        if (blendState.blendEnabled) {
          if (blendState.dirtyShaderBlendFixValues) {
            // Not quite sure how necessary this is.
            recheck |= DIRTY_SHADERBLEND
          }
          if (blendState.useBlendColor) {
            sm_ApplyBlendColor(blendState)
          }
        }

        mask = drawEngine_pipelineState.maskState.channelMask
        glc_ColorMask(mask & 1, mask & 2, mask & 4, mask & 8)
        glc_SetBlend(
          blendState.blendEnabled,
          blendState.eqColor,
          blendState.eqAlpha,
          blendState.srcColor,
          blendState.dstColor,
          blendState.srcAlpha,
          blendState.dstAlpha
        )
      }
    }

    if (dirty & DIRTY_RASTER_STATE) {
      glc_SetDither(gstate_isDitherEnabled())
      enable =
        !gstate_isModeClear() &&
        prim !== GE_PRIM_RECTANGLES &&
        prim > GE_PRIM_LINE_STRIP &&
        gstate_isCullEnabled()
      // GL_FRONT or GL_BACK
      glc_SetCull(
        enable,
        0x0404 + ((gstate_getCullMode() & 1) ^ (useBufferedRendering ? 0 : 1))
      )

      // We get some extra clamping behavior if clipping is enabled. With both
      // limits inside the range we just want to clip, the clamp would be clipped
      // anyway.
      glc_SetDepthClamp(
        !gstate_isModeClear() &&
          !gstate_isModeThrough() &&
          (gstate_getDepthRangeMin() === 0 ||
            gstate_getDepthRangeMax() === 65535) &&
          gstate_isDepthClipEnabled() &&
          gstate_Use(GPU_USE_DEPTH_CLAMP)
      )
    }

    if (dirty & DIRTY_DEPTHSTENCIL_STATE) {
      stencilState = drawEngine_stencilState
      ConvertStencilFuncState(stencilState)

      if (gstate_isModeClear()) {
        // GL_ALWAYS, GL_REPLACE
        glc_SetStencil(
          gstate_isClearModeAlphaMask(),
          0x0207,
          0xff,
          0xff,
          stencilState.writeMask,
          0x1e01,
          0x1e01,
          0x1e01
        )
        glc_SetDepth(true, gstate_isClearModeDepthMask(), 0x0207)
      } else {
        // Depth Test
        enable = !IsDepthTestEffectivelyDisabled()
        glc_SetDepth(
          enable,
          gstate_isDepthWriteEnabled(),
          sm_compareOps[gstate_getDepthTestFunction()]
        )
        if (enable) {
          drawEngine_UpdateEverUsedEqualDepth(gstate_getDepthTestFunction())
        }

        // Stencil Test
        if (stencilState.enabled) {
          glc_SetStencil(
            true,
            sm_compareOps[stencilState.testFunc],
            stencilState.testRef,
            stencilState.testMask,
            stencilState.writeMask,
            sm_stencilOps[stencilState.sFail],
            sm_stencilOps[stencilState.zFail],
            sm_stencilOps[stencilState.zPass]
          )

          // Nasty special case for Spongebob and similar where it tries to write
          // zeros to alpha/stencil during depth-fail. We can't write to alpha then
          // because the pixel is killed. However, we can invert the depth test and
          // modify the alpha function...
          if (SpongebobDepthInverseConditions(stencilState)) {
            glc_ColorMask(false, false, false, true)
            glc_SetBlend(true, BlendEq_ADD, BlendEq_ADD, 0, 0, 0, 0)
            glc_SetDepth(true, false, 0x0201) // GL_LESS
            glc_SetStencil(true, 0x0207, 0xff, 0xff, 0xff, 0, 0x1e00, 0)

            recheck |= DIRTY_BLEND_STATE | DIRTY_DEPTHSTENCIL_STATE
          }
        } else {
          glc_SetStencil(false, 0, 0, 0, 0, 0, 0, 0)
        }
      }
    }

    if (dirty & DIRTY_VIEWPORTSCISSOR_STATE) {
      vps = drawEngine_vpAndScissor
      ConvertViewportAndScissor(
        useBufferedRendering,
        framebufferManager_GetRenderWidth(),
        framebufferManager_GetRenderHeight(),
        framebufferManager_GetTargetBufferWidth(),
        framebufferManager_GetTargetBufferHeight(),
        vps
      )
      // GLQueueRunner turns them over when it draws on the screen.
      y = vps.scissorY
      if (!useBufferedRendering) {
        y = gl.drawingBufferHeight - y - vps.scissorH
      }
      glc_Scissor(vps.scissorX, y, vps.scissorW, vps.scissorH)
      y = vps.viewportY
      if (!useBufferedRendering) {
        y = gl.drawingBufferHeight - y - vps.viewportH
      }
      glc_Viewport(vps.viewportX, y, vps.viewportW, vps.viewportH)
      glc_DepthRange(0, 1)
    }

    gstate_Clean(
      DIRTY_VIEWPORTSCISSOR_STATE |
        DIRTY_DEPTHSTENCIL_STATE |
        DIRTY_RASTER_STATE |
        DIRTY_BLEND_STATE
    )
    gstate_Dirty(recheck)
  }

  // The part of ApplyDrawState for a blend that the shader does with a copy of the
  // framebuffer. Returns what has to stay dirty.
  function sm_ApplyFramebufferRead(blendState) {
    var state = drawEngine_ApplyFramebufferRead()
    var drawTexture
    var recheck = DIRTY_FRAGMENTSHADER_STATE
    // The shader takes over the responsibility for blending, so recompute.
    ApplyStencilReplaceAndLogicOpIgnoreBlend(
      blendState.replaceAlphaWithStencil,
      blendState
    )

    // We copy the framebuffer here, as doing so will wipe any blend state if we do
    // it later.
    if (state === FBO_TEX_COPY_BIND_TEX) {
      // A copy drawn with a shader binds its source to slot 0, which the draw's own
      // texture is already in.
      drawTexture = glc_GetTexture(0)
      // Note that this is positions, not UVs, that we need the copy from.
      framebufferManager_BindFramebufferAsColorTexture(
        1,
        framebufferManager_GetCurrentRenderVFB(),
        drawEngine_ShaderReadBindFlags(),
        0
      )
      // If we are rendering at a higher resolution, linear is probably best for the
      // dest color.
      glc_ActiveTexture(1)
      if (glc_GetTexture(1)) {
        glc_SetSampler(gl.LINEAR, gl.CLAMP_TO_EDGE)
      }
      drawEngine_fboTexBound = true

      framebufferManager_RebindFramebuffer("RebindFramebuffer - ApplyDrawState")
      if (glc_GetTexture(0) !== drawTexture) {
        glc_BindTexture(0, drawTexture)
      }
      // The copy can leave the state of the pass behind it.
      recheck |= DIRTY_BLEND_STATE
    }
    return recheck
  }

  // Once we know the alpha params of the texture.
  function drawEngine_ApplyDrawStateLate(setStencilValue, stencilValue) {
    if (setStencilValue) {
      // NOTE: The write mask goes in the writeMask slot, not the enabled slot - see
      // the clear-mode call above.
      glc_SetStencil(
        true,
        0x0207,
        stencilValue,
        255,
        drawEngine_stencilState.writeMask,
        0x1e01,
        0x1e01,
        0x1e01
      )
      gstate_Dirty(DIRTY_DEPTHSTENCIL_STATE) // For the next time.
    }

    // At this point, we know if the vertices are full alpha or not.
    if (!gstate_isModeClear() && gstate_Use(GPU_USE_FRAGMENT_TEST_CACHE)) {
      // Apply last, once we know the alpha params of the texture.
      if (gstate_isAlphaTestEnabled() || gstate_isColorTestEnabled()) {
        fragmentTestCache_BindTestTexture(2)
      }
    }
  }

  // FragmentTestCacheGLES.cpp -------------------------------------------------
  // For shaders without integers (WebGL 1): the alpha and color tests, with their
  // masks, as a texture of 256x1 with the result for each value of each channel.
  var fragmentTestCache_items = [] // { alpha, colorRefFunc, colorMask, texture }
  var fragmentTestCache_data = null
  var FRAGTEST_MAX = 64

  function fragmentTestCache_BindTestTexture(slot) {
    var alphaNeedsTexture =
      gstate_isAlphaTestEnabled() &&
      !IsAlphaTestAgainstZero() &&
      !IsAlphaTestTriviallyTrue()
    var colorNeedsTexture =
      gstate_isColorTestEnabled() &&
      !IsColorTestAgainstZero() &&
      !IsColorTestTriviallyTrue()
    var items = fragmentTestCache_items
    var alpha
    var colorRefFunc = 0
    var colorMask = 0
    var item
    var i
    if (!alphaNeedsTexture && !colorNeedsTexture) {
      // Common case: testing against zero.  Just skip it, faster not to bind
      // anything.
      return
    }

    // GenerateTestID
    alpha = gstate_isAlphaTestEnabled() ? gstate[GE_CMD_ALPHATEST] : 0
    if (gstate_isColorTestEnabled()) {
      colorRefFunc =
        gstate_getColorTestFunction() | (gstate_getColorTestRef() << 8)
      colorMask = gstate_getColorTestMask()
    }
    for (i = 0; i < items.length; i++) {
      item = items[i]
      if (
        item.alpha === alpha &&
        item.colorRefFunc === colorRefFunc &&
        item.colorMask === colorMask
      ) {
        glc_BindTexture(slot, item.texture)
        return
      }
    }

    // JS: instead of aging them, start over when there are many.
    if (items.length >= FRAGTEST_MAX) {
      fragmentTestCache_Clear(true)
      items = fragmentTestCache_items
    }
    item = {
      alpha: alpha,
      colorRefFunc: colorRefFunc,
      colorMask: colorMask,
      texture: gl.createTexture(),
    }
    items.push(item)
    fragmentTestCache_CreateTestTexture()
    glc_BindTexture(slot, item.texture)
    glc_SetSampler(gl.NEAREST, gl.CLAMP_TO_EDGE)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      256,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      fragmentTestCache_data
    )
  }

  function fragmentTestCache_Test(func, color, ref) {
    switch (func) {
      case GE_COMP_NEVER:
        return false
      case GE_COMP_ALWAYS:
        return true
      case GE_COMP_EQUAL:
        return color === ref
      case GE_COMP_NOTEQUAL:
        return color !== ref
      case GE_COMP_LESS:
        return color < ref
      case GE_COMP_LEQUAL:
        return color <= ref
      case GE_COMP_GREATER:
        return color > ref
      default:
        return color >= ref
    }
  }

  function fragmentTestCache_CreateTestTexture() {
    var alphaOn = gstate_isAlphaTestEnabled()
    var colorOn = gstate_isColorTestEnabled()
    var color
    var i
    var mask
    var res
    fragmentTestCache_data = fragmentTestCache_data || new Uint8Array(1024)
    // Build the logic map.
    for (color = 0; color < 256; color++) {
      for (i = 0; i < 4; i++) {
        res = true
        if (i < 3 && colorOn) {
          mask = (gstate_getColorTestMask() >> (i * 8)) & 0xff
          res = fragmentTestCache_Test(
            gstate_getColorTestFunction(),
            color & mask,
            (gstate_getColorTestRef() >> (i * 8)) & mask
          )
        } else if (i === 3 && alphaOn) {
          mask = gstate_getAlphaTestMask()
          res = fragmentTestCache_Test(
            gstate_getAlphaTestFunction(),
            color & mask,
            gstate_getAlphaTestRef() & mask
          )
        }
        fragmentTestCache_data[color * 4 + i] = res ? 0xff : 0
      }
    }
  }

  function fragmentTestCache_Clear(deleteThem) {
    var i
    if (deleteThem && gl) {
      for (i = 0; i < fragmentTestCache_items.length; i++) {
        glc_DeleteTexture(fragmentTestCache_items[i].texture)
      }
    }
    fragmentTestCache_items = []
  }
