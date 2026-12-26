  // GPU/Common/StencilCommon.cpp, GPU/GLES/StencilBufferGLES.cpp: the stencil of
  // the framebuffers.
  //
  // On the PSP the stencil is the alpha of the color. Here it is a buffer of its
  // own, and it has to be filled from the alpha when the pixels come from the
  // memory, or from a framebuffer in another format. A shader can not write a
  // stencil value in WebGL, so there is a draw for each bit, that discards the
  // pixels without it.
  var stencil_writeProgram = null
  var stencil_writeUniforms = null

  function stencil_Bits5551(o, numPixels) {
    var i
    o = o >> 2
    for (i = numPixels >> 1; i > 0; i--) {
      if (HEAP32[o++] & 0x80008000) {
        return 1
      }
    }
    return 0
  }

  function stencil_Bits4444(o, numPixels) {
    var bits = 0
    var i
    o = o >> 2
    for (i = numPixels >> 1; i > 0; i--) {
      bits |= HEAP32[o++]
    }
    return ((bits >> 12) & 0xf) | (bits >>> 28)
  }

  function stencil_Bits8888(o, numPixels) {
    var bits = 0
    var i
    o = o >> 2
    for (i = numPixels; i > 0; i--) {
      bits |= HEAP32[o++]
    }
    return bits >>> 24
  }

  // The number of values of the stencil of a format. 0: it has none.
  function stencil_GetValues(format) {
    switch (format) {
      case GE_FORMAT_5551:
        return 2
      case GE_FORMAT_4444:
        return 16
      case GE_FORMAT_8888:
        return 256
    }
    return 0
  }

  function stencil_EnsureWriteProgram() {
    if (stencil_writeProgram) {
      return true
    }
    // JS: stencilValue goes from 1 to 128, and not divided by 255.
    stencil_writeProgram = glc_CompileQuadProgram(
      "uniform highp sampler2D tex;\nuniform highp float stencilValue;\n" +
        "VARYING highp vec2 v_texcoord;\n" +
        "void main() {\n" +
        "  highp vec4 index = TEXTURE2D(tex, v_texcoord);\n" +
        "  highp float shifted = floor(index.a * 255.99) / stencilValue;\n" +
        // Bitwise operations on floats, ugh.
        "  if (mod(floor(shifted), 2.0) < 0.99) discard;\n" +
        "  FRAGCOLOR = index.aaaa;\n" +
        "}\n"
    )
    if (!stencil_writeProgram) {
      return false
    }
    stencil_writeUniforms = glc_GetUniforms(stencil_writeProgram, [
      "tex",
      "stencilValue",
    ])
    glc_UseProgram(stencil_writeProgram)
    gl.uniform1i(stencil_writeUniforms.tex, FBM_TEX_UNIT)
    return true
  }

  function stencil_DeviceLost() {
    if (stencil_writeProgram && gl) {
      glc_DeleteProgram(stencil_writeProgram)
    }
    stencil_writeProgram = null
  }

  // Draws over the whole viewport, with the alpha of the texture that is bound.
  // The state is that of glc_SetPassState, with or without a scissor.
  function framebufferManager_DrawStencilWritePasses(format, values, usedBits) {
    var writeMask
    var value
    var i
    glc_UseProgram(stencil_writeProgram)
    // Only the alpha.
    glc_ColorMask(false, false, false, true)
    for (i = 1; i < values; i += i) {
      if (!(usedBits & i)) {
        // It's already zero, let's skip it.
        continue
      }
      if (format === GE_FORMAT_4444) {
        writeMask = (i << 4) | i
        value = i * 16
      } else if (format === GE_FORMAT_5551) {
        writeMask = 0xff
        value = i * 128
      } else {
        writeMask = i
        value = i
      }
      // GL_ALWAYS, GL_REPLACE
      glc_SetStencil(true, 0x0207, 0xff, 0xff, writeMask, 0x1e01, 0x1e01, 0x1e01)
      gl.uniform1f(stencil_writeUniforms.stencilValue, value)
      glc_DrawQuad()
    }
  }

  // On the PSP the stencil is the alpha bits, so after reinterpreting the colors of
  // another format into a buffer, its stencil has to follow the new alpha (Ultimate
  // Ghosts 'n Goblins sets 5551 alpha through a masked 565 blue write, then stencil
  // tests on it).
  function framebufferManager_WriteStencilFromFramebufferAlpha(dst) {
    var values = stencil_GetValues(dst.fb_format)
    var scale = dst.renderScaleFactor
    var w = dst.renderWidth
    var h = dst.renderHeight
    var x1
    var y1
    var x2
    var y2
    var copy
    if (values === 0 || !dst.fbo || !stencil_EnsureWriteProgram()) {
      return
    }

    // Only the part the reinterprets changed: the rest of the stencil still
    // matches its alpha.
    x1 = Math.max(0, Math.min(dst.stencilPendingX1 * scale, w))
    y1 = Math.max(0, Math.min(dst.stencilPendingY1 * scale, h))
    x2 = Math.max(0, Math.min(dst.stencilPendingX2 * scale, w))
    y2 = Math.max(0, Math.min(dst.stencilPendingY2 * scale, h))
    if (x1 >= x2 || y1 >= y2) {
      return
    }

    // The source can't be the target, so read the alpha from a copy.
    copy = framebufferManager_GetTempFBO(TempFBO_COPY, w, h)
    if (!copy) {
      return
    }
    fbm_CopyColorRect(dst.fbo, x1, y1, copy, x1, y1, x2 - x1, y2 - y1)

    glc_BindFramebuffer(dst.fbo)
    glc_SetPassState()
    glc_Viewport(0, 0, w, h)
    glc_Scissor(x1, y1, x2 - x1, y2 - y1)
    // JS: glc_Clear is for the whole of it. The bit by bit passes only set bits.
    glc_stencilWriteMask = 0xff
    gl.stencilMask(0xff)
    gl.clearStencil(0)
    gl.clear(gl.STENCIL_BUFFER_BIT)

    fbm_BindPassTexture(copy.color, false)
    framebufferManager_DrawStencilWritePasses(dst.fb_format, values, 0xff)
    fbm_RestoreSampler(false)

    textureCache_ForgetLastTexture()
    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
  }

  // Call before a draw to vfb.
  function framebufferManager_RebuildStencilIfPending(vfb) {
    if (vfb.stencilFromAlphaPending) {
      framebufferManager_RebuildPendingStencil(vfb)
    }
  }

  function framebufferManager_RebuildPendingStencil(vfb) {
    var func
    var sFail
    var zFail
    var zPass
    var readsStencil
    var writesWithoutColor
    var writeMask
    var writesPartially
    // Without the stencil test, draws don't write the stencil. Clears do, but often
    // only part of it.
    if (!gstate_isStencilTestEnabled() || gstate_isModeClear()) {
      return
    }
    // A draw that writes the stencil without reading it, where it also writes the
    // alpha, keeps the two in step, so the rebuild can wait for a draw that reads it
    // (God of War zeroes it every frame). It can't wait past a stencil write where
    // the color isn't written: a failed stencil or depth test. Nor past one under a
    // partial write mask, which the alpha can't follow outside 5551 (Silent Hill:
    // Shattered Memories writes bit 0x40 of the stencil that way, then tests it).
    func = gstate_getStencilTestFunction()
    sFail = gstate_getStencilOpSFail()
    zFail = gstate_getStencilOpZFail()
    zPass = gstate_getStencilOpZPass()
    readsStencil =
      (func !== GE_COMP_ALWAYS && func !== GE_COMP_NEVER) ||
      sFail >= GE_STENCILOP_INVERT ||
      zFail >= GE_STENCILOP_INVERT ||
      zPass >= GE_STENCILOP_INVERT
    writesWithoutColor =
      (func === GE_COMP_NEVER && sFail !== GE_STENCILOP_KEEP) ||
      (func !== GE_COMP_NEVER &&
        gstate_isDepthTestEnabled() &&
        zFail !== GE_STENCILOP_KEEP)
    writeMask = gstate_getStencilWriteMask()
    writesPartially =
      (sFail !== GE_STENCILOP_KEEP ||
        zFail !== GE_STENCILOP_KEEP ||
        zPass !== GE_STENCILOP_KEEP) &&
      writeMask !== 0 &&
      writeMask !== 0xff &&
      vfb.fb_format !== GE_FORMAT_5551
    if (!readsStencil && !writesWithoutColor && !writesPartially) {
      return
    }
    vfb.stencilFromAlphaPending = false
    drawEngine_Flush()
    framebufferManager_WriteStencilFromFramebufferAlpha(vfb)
    // It reused the temp buffer a self-texturing copy is kept in.
    framebufferManager_DiscardFramebufferCopy()
    framebufferManager_RebindFramebuffer()
  }

  // The stencil of the framebuffer at an address, from the alpha of the pixels
  // that the memory has there. flags: WriteStencil_
  function framebufferManager_PerformWriteStencilFromMemory(addr, size, flags) {
    var dstBuffer = null
    var values
    var usedBits
    var numPixels
    var useBlit
    var target
    var entry
    var vfb
    var w
    var h
    var o
    var i

    addr = fbm_CleanAddress(addr)
    if (!framebufferManager_MayIntersectFramebufferColor(addr)) {
      return false
    }
    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]
      if (
        vfb.fb_address === addr &&
        (!dstBuffer || dstBuffer.colorBindSeq < vfb.colorBindSeq)
      ) {
        dstBuffer = vfb
      }
    }
    if (!dstBuffer || !dstBuffer.fbo) {
      return false
    }

    // Both the stencil bit scan and the texture upload read the whole buffer.
    numPixels = dstBuffer.fb_stride * dstBuffer.bufferHeight
    values = stencil_GetValues(dstBuffer.fb_format)
    if (
      values === 0 ||
      !Memory_IsValidRange(
        addr,
        numPixels * BufferFormatBytesPerPixel(dstBuffer.fb_format)
      )
    ) {
      return false
    }

    o = Memory_Offset(addr)
    if (values === 2) {
      usedBits = stencil_Bits5551(o, numPixels)
    } else if (values === 16) {
      usedBits = stencil_Bits4444(o, numPixels)
    } else {
      usedBits = stencil_Bits8888(o, numPixels)
    }

    dstBuffer.stencilFromAlphaPending = false
    dstBuffer.convertedFromSeq = -1
    textureCache_InvalidateDepalPasses(dstBuffer)
    framebufferManager_DiscardFramebufferCopy()

    if (usedBits === 0) {
      if (flags & WriteStencil_STENCIL_IS_ZERO) {
        // Common when creating buffers, it's already 0. We're done.
        return false
      }
      // Otherwise, we can skip alpha in many cases, in which case we don't even use
      // a shader.
      if (flags & WriteStencil_IGNORE_ALPHA) {
        glc_BindFramebuffer(dstBuffer.fbo)
        glc_Clear(0x400, 0, 0, 0)
        framebufferManager_RebindFramebuffer()
        gstate_Dirty(DIRTY_ALL_RENDER_STATE)
        return true
      }
    }

    textureCache_ForgetLastTexture()
    if (!stencil_EnsureWriteProgram()) {
      return false
    }

    // Our fragment shader (and discard) is slow. Since the source is 1x, we can
    // stencil to 1x. Then after we're done, we'll just blit it across and stretch it
    // there. Not worth doing if already at 1x size though, of course. The blit path
    // doesn't set alpha, so we can't use it if that's needed.
    useBlit =
      glcaps.webgl2 &&
      dstBuffer.renderScaleFactor !== 1 &&
      (flags & WriteStencil_IGNORE_ALPHA) !== 0
    target = dstBuffer.fbo
    w = dstBuffer.renderWidth
    h = dstBuffer.renderHeight
    if (useBlit) {
      w = dstBuffer.bufferWidth
      h = dstBuffer.bufferHeight
      target = framebufferManager_GetTempFBO(TempFBO_STENCIL, w, h)
      if (!target) {
        return false
      }
    }

    // JS: all of the buffer, where PPSSPP stretches the part of it in use.
    entry = framebufferManager_MakePixelTexture(
      addr,
      dstBuffer.fb_format,
      dstBuffer.fb_stride,
      dstBuffer.bufferWidth,
      dstBuffer.bufferHeight
    )
    glc_BindFramebuffer(target)
    glc_Clear(0x400, 0, 0, 0)
    glc_SetPassState()
    glc_Viewport(0, 0, w, h)
    fbm_BindPassTexture(entry.tex, false)
    framebufferManager_DrawStencilWritePasses(
      dstBuffer.fb_format,
      values,
      usedBits
    )
    fbm_RestoreSampler(false)

    if (useBlit) {
      fbm_BlitRect(
        target,
        0,
        0,
        w,
        h,
        dstBuffer.fbo,
        0,
        0,
        dstBuffer.renderWidth,
        dstBuffer.renderHeight,
        gl.STENCIL_BUFFER_BIT
      )
    }
    // dstBuffer is bound as the target now, and the draws after this don't all
    // rebind the current one.
    framebufferManager_RebindFramebuffer()
    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
    return true
  }

  // JS: PPSSPP uses this for its texture replacements, which are left out.
  function framebufferManager_ReadbackStencilToMemory() {
    return false
  }
