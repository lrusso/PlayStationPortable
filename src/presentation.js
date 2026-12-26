  // GPU/Common/PresentationCommon.cpp, and the functions of
  // FramebufferManagerCommon.cpp that choose what is shown: the picture on the
  // canvas.
  //
  // The canvas follows the size of its element, in pixels of the screen. The
  // framebuffers have the top of the picture in the row 0, and the canvas has it
  // in the last one: here is where it is turned over.
  //
  // JS: left out: the post-processing shaders, the rotation, the overlays, the
  // second screen, and the scale and offset of the picture. The configuration is
  // g_Config.bDisplayStretch and g_Config.iDisplayFilter.
  //
  // JS: with g_Config.bSkipBufferEffects PPSSPP draws the game straight on the
  // window. The canvas has no depth or stencil, and forgets its picture, so the
  // game draws on a framebuffer of the size of the canvas (the "backbuffer", with
  // the top in the last row, like a canvas) and that one is copied. There are two:
  // the next picture starts on the other one, already cleared.

  // What is shown: a texture (null: black), of what size, and which part.
  var presentation_srcTexture = null
  var presentation_srcFbo = null // that it belongs to, if any
  var presentation_srcWidth = 0
  var presentation_srcHeight = 0
  var presentation_u0 = 0
  var presentation_v0 = 0
  var presentation_u1 = 1
  var presentation_v1 = 1

  var presentation_rc = { x: 0, y: 0, w: 0, h: 0 }
  var presentation_presentedThisFrame = false
  var presentation_observer = null
  // [the one being drawn, the one being shown]
  var presentation_backbuffers = [null, null]
  var presentation_newPicture = false

  // Where the picture goes in the screen: rc gets x, y (from the top), w and h.
  function CalculateDisplayOutputRect(rc, origW, origH, frameW, frameH) {
    var outW = frameW
    var outH = frameH
    if (!g_Config.bDisplayStretch) {
      if (origW * frameH > origH * frameW) {
        // Image is wider than frame. Center vertically.
        outH = (frameW * origH) / origW
      } else {
        // Image is taller than frame. Center horizontally.
        outW = (frameH * origW) / origH
      }
    }
    rc.x = Math.floor((frameW - outW) * 0.5)
    rc.y = Math.floor((frameH - outH) * 0.5)
    rc.w = Math.max(1, Math.floor(outW))
    rc.h = Math.max(1, Math.floor(outH))
  }

  // How many pixels of a framebuffer there are for each pixel of the PSP.
  function presentation_CalculateRenderResolution() {
    var zoom = Math.floor(g_Config.iInternalResolution) || 1
    // Render targets have to fit in a texture. Framebuffers can be up to 1024 wide.
    zoom = Math.min(zoom, Math.floor(glcaps.maxTextureSize / 1024))
    return Math.max(1, zoom)
  }

  // Gives the canvas the size of its element. That erases it, so it is only done
  // before drawing on it.
  function presentation_UpdateDisplaySize() {
    var ratio = window.devicePixelRatio || 1
    var w = Math.round(glc_canvas.clientWidth * ratio)
    var h = Math.round(glc_canvas.clientHeight * ratio)
    var scale
    if (w <= 0 || h <= 0) {
      // It is hidden, or not in the page.
      return
    }
    scale = Math.min(1, glcaps.maxTextureSize / Math.max(w, h))
    w = Math.max(1, Math.floor(w * scale))
    h = Math.max(1, Math.floor(h * scale))
    if (glc_canvas.width !== w || glc_canvas.height !== h) {
      glc_canvas.width = w
      glc_canvas.height = h
      gstate_Dirty(DIRTY_VIEWPORTSCISSOR_STATE)
    }
  }

  // JS: the element can change while the game is paused, when no picture comes: the
  // last one is drawn again. When the game runs every picture looks at the size.
  function presentation_OnResize() {
    var w
    var h
    if (!gl || !glc_canvas || glcaps.lost) {
      return
    }
    w = glc_canvas.width
    h = glc_canvas.height
    presentation_UpdateDisplaySize()
    if (glc_canvas.width !== w || glc_canvas.height !== h) {
      framebufferManager_NotifyDisplayResized()
    }
  }

  function presentation_Init() {
    var Observer = window["ResizeObserver"]
    presentation_UpdateDisplaySize()
    window.addEventListener("resize", presentation_OnResize, false)
    if (Observer && !presentation_observer) {
      // The element can change without the window.
      presentation_observer = new Observer(presentation_OnResize)
      presentation_observer.observe(glc_canvas)
    }
  }

  function presentation_Shutdown() {
    if (gl) {
      window.removeEventListener("resize", presentation_OnResize, false)
    }
    if (presentation_observer) {
      presentation_observer.disconnect()
      presentation_observer = null
    }
  }

  function presentation_BeginFrame() {
    presentation_presentedThisFrame = false
  }

  function framebufferManager_PresentedThisFrame() {
    return presentation_presentedThisFrame
  }

  function presentation_SourceBlank() {
    presentation_srcTexture = null
    presentation_srcFbo = null
  }

  function presentation_SourceTexture(tex, w, h) {
    presentation_srcTexture = tex
    presentation_srcFbo = null
    presentation_srcWidth = w
    presentation_srcHeight = h
    presentation_u0 = 0
    presentation_v0 = 0
    presentation_u1 = 1
    presentation_v1 = 1
  }

  function presentation_SourceFramebuffer(fbo, u0, v0, u1, v1) {
    presentation_srcTexture = fbo.color
    presentation_srcFbo = fbo
    presentation_srcWidth = fbo.width
    presentation_srcHeight = fbo.height
    presentation_u0 = u0
    presentation_v0 = v0
    presentation_u1 = u1
    presentation_v1 = v1
  }

  function presentation_HasSource() {
    if (presentation_srcFbo && !presentation_srcFbo.fbo) {
      // It was deleted.
      presentation_SourceBlank()
    }
    return presentation_srcTexture !== null
  }

  // Draws the source on the canvas. It can be called again for the same picture.
  function presentation_CopyToOutput() {
    var rc = presentation_rc
    var w
    var h
    if (!gl || glcaps.lost) {
      return
    }
    presentation_UpdateDisplaySize()
    w = gl.drawingBufferWidth
    h = gl.drawingBufferHeight
    glc_BindFramebuffer(null)
    glc_Clear(0x4000, 0xff000000, 0, 0)
    presentation_presentedThisFrame = true
    if (!presentation_HasSource()) {
      return
    }
    CalculateDisplayOutputRect(rc, 480, 272, w, h)
    glc_Viewport(rc.x, h - rc.y - rc.h, rc.w, rc.h)
    fbm_BlitTexture(
      framebufferManager_Get2DPipeline(DRAW2D_COPY_COLOR),
      presentation_srcTexture,
      presentation_u0,
      presentation_v1,
      presentation_u1,
      presentation_v0,
      0,
      0,
      1,
      1,
      g_Config.iDisplayFilter !== 2
    )
  }

  // bSkipBufferEffects ---------------------------------------------------------

  // Makes the framebuffer that stands for the window the target.
  function presentation_BindBackbuffer() {
    var b = presentation_backbuffers[0]
    var w
    var h
    if (!gl) {
      return
    }
    w = gl.drawingBufferWidth
    h = gl.drawingBufferHeight
    if (!b || b.width !== w || b.height !== h) {
      glc_DeleteFBO(b)
      b = presentation_backbuffers[0] = glc_CreateFBO(w, h, true)
      glc_BindFramebuffer(b)
      glc_Clear(0x4500, 0xff000000, 0, 0)
      gstate_Dirty(DIRTY_ALL_RENDER_STATE)
      return
    }
    glc_BindFramebuffer(b)
  }

  // Shows the backbuffer, as it is.
  function presentation_CopyBackbuffer() {
    var rc = presentation_rc
    var b
    var w
    var h
    var u0
    var v0
    var u1
    var v1
    if (!gl || glcaps.lost) {
      return
    }
    if (presentation_newPicture) {
      presentation_BindBackbuffer()
      b = presentation_backbuffers[0]
      presentation_backbuffers[0] = presentation_backbuffers[1]
      presentation_backbuffers[1] = b
    }
    presentation_UpdateDisplaySize()
    w = gl.drawingBufferWidth
    h = gl.drawingBufferHeight
    glc_BindFramebuffer(null)
    glc_Clear(0x4000, 0xff000000, 0, 0)
    b = presentation_backbuffers[1]
    if (b) {
      // The bars are part of it: after a change of size only the picture goes to
      // its new place.
      CalculateDisplayOutputRect(rc, 480, 272, b.width, b.height)
      u0 = rc.x / b.width
      u1 = (rc.x + rc.w) / b.width
      v0 = (b.height - rc.y - rc.h) / b.height
      v1 = (b.height - rc.y) / b.height
      CalculateDisplayOutputRect(rc, 480, 272, w, h)
      glc_Viewport(rc.x, h - rc.y - rc.h, rc.w, rc.h)
      fbm_BlitTexture(
        framebufferManager_Get2DPipeline(DRAW2D_COPY_COLOR),
        b.color,
        u0,
        v0,
        u1,
        v1,
        0,
        0,
        1,
        1,
        b.width !== w || b.height !== h
      )
    }
    presentation_BindBackbuffer()
    if (presentation_newPicture) {
      presentation_newPicture = false
      glc_Clear(0x4500, 0xff000000, 0, 0)
    }
    presentation_presentedThisFrame = true
  }

  // Draws pixels of the memory on the backbuffer. The coordinates are those of the
  // PSP's screen.
  function presentation_DrawPixels(
    dstX,
    dstY,
    srcAddr,
    srcPixelFormat,
    srcStride,
    width,
    height
  ) {
    var rc = presentation_rc
    var entry = framebufferManager_MakePixelTexture(
      srcAddr,
      srcPixelFormat,
      srcStride,
      width,
      height
    )
    presentation_BindBackbuffer()
    CalculateDisplayOutputRect(
      rc,
      480,
      272,
      gl.drawingBufferWidth,
      gl.drawingBufferHeight
    )
    glc_Viewport(rc.x, gl.drawingBufferHeight - rc.y - rc.h, rc.w, rc.h)
    fbm_BlitTexture(
      framebufferManager_Get2DPipeline(DRAW2D_COPY_COLOR),
      entry.tex,
      0,
      1,
      1,
      0,
      dstX / 480,
      1 - (dstY + height) / 272,
      (dstX + width) / 480,
      1 - dstY / 272,
      g_Config.iDisplayFilter !== 2
    )
  }

  function presentation_DeviceLost() {
    presentation_SourceBlank()
    if (gl) {
      glc_DeleteFBO(presentation_backbuffers[0])
      glc_DeleteFBO(presentation_backbuffers[1])
    }
    presentation_backbuffers[0] = null
    presentation_backbuffers[1] = null
    presentation_newPicture = false
  }

  // FramebufferManagerCommon.cpp -----------------------------------------------

  function fbm_IsValidDisplayRange(addr, stride, format) {
    if (stride <= 0) {
      return false
    }
    return Memory_IsValidRange(
      addr,
      ((272 - 1) * stride + 480) * BufferFormatBytesPerPixel(format)
    )
  }

  // Shows what the CPU left in the memory: a picture, or a frame of a video.
  function framebufferManager_DrawFramebufferToOutput(
    srcAddr,
    srcStride,
    srcPixelFormat
  ) {
    var entry
    textureCache_ForgetLastTexture()
    // Upload exactly the displayed 480x272, so that filtering clamps at the edge of
    // the image instead of pulling in what's past it in memory - often garbage, like
    // when this is video.
    if (fbm_useBufferedRendering) {
      entry = framebufferManager_MakePixelTexture(
        srcAddr,
        srcPixelFormat,
        srcStride,
        480,
        272
      )
      presentation_SourceTexture(entry.tex, 480, 272)
    } else {
      presentation_DrawPixels(
        0,
        0,
        srcAddr,
        srcPixelFormat,
        srcStride,
        480,
        272
      )
    }
    // We can't rely on anything of the state.
    gstate_Dirty(DIRTY_ALL)
    framebufferManager_DiscardFramebufferCopy()
    fbm_currentRenderVfb = null
  }

  function framebufferManager_CopyDisplayToOutput() {
    gstate_Dirty(DIRTY_ALL)
    framebufferManager_DiscardFramebufferCopy()
    fbm_currentRenderVfb = null
    if (fbm_useBufferedRendering) {
      presentation_CopyToOutput()
    } else {
      presentation_CopyBackbuffer()
    }
  }

  // The framebuffer the display shows, and where in it (fbm_displayOffsetX and Y):
  // at its address, or inside a larger one.
  function framebufferManager_FindDisplayVFB(fbaddr) {
    var vfb = framebufferManager_ResolveVFB(
      fbaddr,
      fbm_displayStride,
      fbm_displayFormat
    )
    var offset
    var offsetX
    var offsetY
    var v
    var i
    fbm_displayOffsetX = 0
    fbm_displayOffsetY = 0
    if (!vfb) {
      // Let's search for a framebuf within this range. Note that we also look for
      // "framebuffers" sitting in RAM (created from block transfer or similar) so we
      // only take off the kernel and uncached bits of the address when comparing.
      for (i = 0; i < fbm_vfbs.length; i++) {
        v = fbm_vfbs[i]
        if (
          v.fb_format !== fbm_displayFormat ||
          v.fb_stride !== fbm_displayStride
        ) {
          // Displaying a buffer of the wrong format or stride is nonsense, ignore
          // it.
          continue
        }
        if (
          fbaddr >= v.fb_address &&
          fbaddr < v.fb_address + v.BufferByteSize(RASTER_COLOR)
        ) {
          offset = Math.floor(
            (fbaddr - v.fb_address) / BufferFormatBytesPerPixel(v.fb_format)
          )
          offsetX = offset % v.fb_stride
          offsetY = Math.floor(offset / v.fb_stride)
          // We have enough space there for the display, right?
          if (offsetX + 480 > v.fb_stride || v.bufferHeight < offsetY + 272) {
            continue
          }
          // Check for the closest one.
          if (fbm_displayOffsetY === 0 || fbm_displayOffsetY > offsetY) {
            fbm_displayOffsetX = offsetX
            fbm_displayOffsetY = offsetY
            vfb = v
          }
        }
      }
    }

    // Reject too-tiny framebuffers to display (Godfather, see issue #16915). By the
    // buffer's size: width and height only cover the latest draw, which can be small
    // (the OoT PSP port ends its frames with a 51x51 one).
    if (vfb && vfb.bufferHeight < 64) {
      vfb = null
    }
    return vfb
  }

  function framebufferManager_PrepareCopyDisplayToOutput(reallyDirty) {
    var fbaddr
    var vfb
    var offsetX
    var offsetY
    framebufferManager_DownloadFramebufferOnSwitch(fbm_currentRenderVfb)

    if (reallyDirty) {
      presentation_newPicture = true
    }
    if (fbm_displayFramebufPtr === 0) {
      // Display disabled, displaying only black.
      presentation_SourceBlank()
      return
    }

    // If it's not really dirty, we're probably frameskipping. Use the last working
    // one.
    fbaddr = reallyDirty ? fbm_displayFramebufPtr : fbm_prevDisplayFramebufPtr
    fbm_prevDisplayFramebufPtr = fbaddr

    vfb = framebufferManager_FindDisplayVFB(fbaddr)
    if (!vfb) {
      if (
        gl &&
        fbm_IsValidDisplayRange(fbaddr, fbm_displayStride, fbm_displayFormat)
      ) {
        // The game is displaying something directly from RAM. In GTA, it's decoded
        // video.
        framebufferManager_DrawFramebufferToOutput(
          fbaddr,
          fbm_displayStride,
          fbm_displayFormat
        )
      } else {
        // No framebuffer to display! Clear to black.
        gstate_Dirty(DIRTY_VIEWPORTSCISSOR_STATE)
        presentation_SourceBlank()
      }
      return
    }

    vfb.usageFlags |= FB_USAGE_DISPLAYED_FRAMEBUFFER
    vfb.last_frame_displayed = gpuStats.totals.numFlips
    vfb.dirtyAfterDisplay = false
    vfb.reallyDirtyAfterDisplay = false

    if (fbm_prevDisplayFramebuf !== fbm_displayFramebuf) {
      fbm_prevPrevDisplayFramebuf = fbm_prevDisplayFramebuf
    }
    if (fbm_displayFramebuf !== vfb) {
      fbm_prevDisplayFramebuf = fbm_displayFramebuf
    }
    fbm_displayFramebuf = vfb

    if (vfb.fbo) {
      offsetX = fbm_displayOffsetX
      offsetY = fbm_displayOffsetY
      textureCache_ForgetLastTexture()
      presentation_SourceFramebuffer(
        vfb.fbo,
        offsetX / vfb.bufferWidth,
        offsetY / vfb.bufferHeight,
        (480 + offsetX) / vfb.bufferWidth,
        (272 + offsetY) / vfb.bufferHeight
      )
    }
  }

  // For the tests: the picture that is shown, 480x272, as RGBA. The first row is
  // the top one.
  function framebufferManager_Screenshot() {
    var out = new Uint8Array(480 * 272 * 4)
    var pixels
    var fbo
    var rc
    var b
    var i
    for (i = 3; i < out.length; i += 4) {
      out[i] = 255
    }
    if (!gl) {
      // Only what the memory has.
      if (
        fbm_displayFramebufPtr !== 0 &&
        fbm_IsValidDisplayRange(
          fbm_displayFramebufPtr,
          fbm_displayStride,
          fbm_displayFormat
        )
      ) {
        pixels = fbm_ConvertPixels(
          fbm_displayFramebufPtr,
          fbm_displayFormat,
          fbm_displayStride,
          480,
          272
        )
        for (i = 0; i < out.length; i++) {
          out[i] = (i & 3) === 3 ? 255 : pixels[i]
        }
      }
      return out
    }
    fbo = glc_CreateFBO(480, 272, false)
    if (!fbo) {
      return out
    }
    glc_BindFramebuffer(fbo)
    glc_Clear(0x4000, 0xff000000, 0, 0)
    glc_Viewport(0, 0, 480, 272)
    if (fbm_useBufferedRendering) {
      if (presentation_HasSource()) {
        fbm_BlitTexture(
          framebufferManager_Get2DPipeline(DRAW2D_COPY_COLOR),
          presentation_srcTexture,
          presentation_u0,
          presentation_v0,
          presentation_u1,
          presentation_v1,
          0,
          0,
          1,
          1,
          fbm_renderScaleFactor !== 1
        )
      }
    } else if (presentation_backbuffers[1]) {
      b = presentation_backbuffers[1]
      rc = presentation_rc
      CalculateDisplayOutputRect(rc, 480, 272, b.width, b.height)
      fbm_BlitTexture(
        framebufferManager_Get2DPipeline(DRAW2D_COPY_COLOR),
        b.color,
        rc.x / b.width,
        1 - rc.y / b.height,
        (rc.x + rc.w) / b.width,
        1 - (rc.y + rc.h) / b.height,
        0,
        0,
        1,
        1,
        true
      )
    }
    glc_ReadPixels(fbo, 0, 0, 480, 272, out)
    glc_DeleteFBO(fbo)
    for (i = 3; i < out.length; i += 4) {
      out[i] = 255
    }
    framebufferManager_RebindFramebuffer()
    gstate_Dirty(DIRTY_ALL)
    return out
  }
