  // GPU/Common/FramebufferManagerCommon.cpp and .h, GPU/Common/Draw2D.cpp,
  // GPU/Common/ReinterpretFramebuffer.cpp, GPU/Common/DepthBufferCommon.cpp,
  // GPU/GLES/FramebufferManagerGLES.cpp: the render targets of the GE.
  //
  // The PSP draws to addresses of its VRAM. Here each of those (address, stride
  // and format) is a VirtualFramebuffer with a framebuffer of GL, always RGBA8
  // with depth and stencil. This section guesses their sizes, copies between the
  // ones that share memory, and moves pixels from and to the memory of the PSP
  // where a game would notice.
  //
  // The rest of FramebufferManagerCommon is in stencil.js (StencilCommon.cpp) and
  // presentation.js (the picture on the canvas).
  //
  // JS: with no WebGL (gl is null, in Node) the framebuffers are still tracked,
  // but have no fbo, and every copy says that it did nothing, so that the bytes
  // are copied in memory.
  //
  // JS: left out: multisampling, stereo, the debugger's functions, and
  // iSkipGPUReadbackMode, which is always NO_SKIP.
  var FB_USAGE_DISPLAYED_FRAMEBUFFER = 1
  var FB_USAGE_RENDER_COLOR = 2
  var FB_USAGE_TEXTURE = 4
  var FB_USAGE_CLUT = 8
  var FB_USAGE_DOWNLOAD = 16
  var FB_USAGE_DOWNLOAD_CLEAR = 32
  var FB_USAGE_BLUE_TO_ALPHA = 64
  var FB_USAGE_FIRST_FRAME_SAVED = 128
  var FB_USAGE_RENDER_DEPTH = 256
  var FB_USAGE_COLOR_MIXED_DEPTH = 512
  var FB_USAGE_INVALIDATE_DEPTH = 1024 // used to clear depth buffers

  // BindFramebufferColorFlags
  var BINDFBCOLOR_SKIP_COPY = 0
  var BINDFBCOLOR_MAY_COPY = 1
  var BINDFBCOLOR_MAY_COPY_WITH_UV = 3 // includes BINDFBCOLOR_MAY_COPY
  var BINDFBCOLOR_APPLY_TEX_OFFSET = 4
  // When rendering to a temporary surface (not the current render target).
  var BINDFBCOLOR_FORCE_SELF = 8
  var BINDFBCOLOR_UNCACHED = 16
  // The draw reads only the bits its write mask keeps. See fbm_maskCopy.
  var BINDFBCOLOR_MASK_READ = 32

  var TempFBO_DEPAL = 0
  var TempFBO_BLIT = 1
  // For copies of framebuffers (shader blending).
  var TempFBO_COPY = 2
  // For copies when setting color to depth.
  var TempFBO_Z_COPY = 3
  // To copy stencil data: it has a stencil.
  var TempFBO_STENCIL = 4
  // Depth moved within one framebuffer, for rendering at an X offset.
  var TempFBO_DEPTH_SHIFT = 5
  // A copy for draws that read only the bits outside their write mask.
  var TempFBO_MASK_COPY = 7
  // The depth that draws with gstate_c.shaderDepthEqual test against.
  var TempFBO_DEPTH_COPY = 8

  // Draw2DShader
  var DRAW2D_COPY_COLOR = 0
  var DRAW2D_COPY_DEPTH = 1
  var DRAW2D_ENCODE_R16_TO_DEPTH = 2
  var DRAW2D_565_TO_DEPTH = 3
  var DRAW2D_565_TO_DEPTH_DESWIZZLE = 4
  var DRAW2D_COPY_COLOR_RECT2LIN = 5

  // FramebufferNotification
  var NOTIFY_FB_CREATED = 0
  var NOTIFY_FB_UPDATED = 1
  var NOTIFY_FB_DESTROYED = 2

  // Aggressively delete unused framebuffers to save GPU memory.
  var FBO_OLD_AGE = 5
  var FBO_PERIODIC_AGE = 60
  var FBO_OLD_USAGE_FLAG = 15

  // The texture unit of all the passes of this section: the textures that the
  // draws of the game have in the others stay bound.
  var FBM_TEX_UNIT = 7

  // See the header for what each one means. Two of them can be at the same
  // address with different formats: the one with the highest colorBindSeq is the
  // valid one.
  function VirtualFramebuffer() {
    this.fb_address = 0
    this.z_address = 0 // if 0, it is a "RAM" framebuffer
    this.fb_stride = 0
    this.z_stride = 0
    // The format of the PSP. It can not change after the creation.
    this.fb_format = GE_FORMAT_565
    this.fbo = null // from glc_CreateFBO

    // The detected size, in PSP pixels.
    this.width = 0
    this.height = 0
    // The size of the buffer in PSP pixels, not smaller than width and height.
    this.bufferWidth = 0
    this.bufferHeight = 0
    // The size it renders at: the buffer's by renderScaleFactor.
    this.renderWidth = 0
    this.renderHeight = 0
    // What has been drawn, more or less.
    this.drawnWidth = 0
    this.drawnHeight = 0
    // What can be read back without stepping on other memory.
    this.safeWidth = 0
    this.safeHeight = 0
    this.renderScaleFactor = 0

    this.usageFlags = 0

    // To avoid the size going back and forth.
    this.newWidth = 0
    this.newHeight = 0
    this.lastFrameNewSize = 0

    this.clutUpdatedBytes = 0
    // The whole image has already been read back to memory.
    this.memoryUpdated = false
    // It is all in readbackShadow, until the next render to it.
    this.readbackShadowValid = false
    this.readbackShadow = null
    // Created again soon after being decimated.
    this.periodic = false

    this.dirtyAfterDisplay = false
    this.reallyDirtyAfterDisplay = false // takes frame skipping into account

    // A reinterpret changed the alpha, and the stencil hasn't been rebuilt from
    // it yet. The part it changed, in PSP pixels.
    this.stencilFromAlphaPending = false
    this.stencilPendingX1 = 0
    this.stencilPendingY1 = 0
    this.stencilPendingX2 = 0
    this.stencilPendingY2 = 0

    // Sequence numbers of the last time these were bound.
    this.colorBindSeq = 0
    this.depthBindSeq = 0
    // Set when a texture read made this from another framebuffer in a different
    // format: that one's colorBindSeq then.
    this.convertedFromSeq = -1

    // For garbage collection, by frame.
    this.last_frame_used = 0
    this.last_frame_attached = 0
    this.last_frame_render = 0
    this.last_frame_displayed = 0
    this.last_frame_clut = 0
    this.last_frame_failed = 0
    this.last_frame_depth_updated = -1
    this.last_frame_depth_render = -1
  }

  VirtualFramebuffer.prototype.WidthInBytes = function () {
    return this.width * BufferFormatBytesPerPixel(this.fb_format)
  }

  VirtualFramebuffer.prototype.BufferWidthInBytes = function () {
    return this.bufferWidth * BufferFormatBytesPerPixel(this.fb_format)
  }

  VirtualFramebuffer.prototype.FbStrideInBytes = function () {
    return this.fb_stride * BufferFormatBytesPerPixel(this.fb_format)
  }

  VirtualFramebuffer.prototype.ZStrideInBytes = function () {
    return this.z_stride * 2
  }

  VirtualFramebuffer.prototype.Stride = function (channel) {
    return channel === RASTER_COLOR ? this.fb_stride : this.z_stride
  }

  VirtualFramebuffer.prototype.Address = function (channel) {
    return channel === RASTER_COLOR ? this.fb_address : this.z_address
  }

  VirtualFramebuffer.prototype.Format = function (channel) {
    return channel === RASTER_COLOR ? this.fb_format : GE_FORMAT_DEPTH16
  }

  VirtualFramebuffer.prototype.BindSeq = function (channel) {
    return channel === RASTER_COLOR ? this.colorBindSeq : this.depthBindSeq
  }

  // From the stride.
  VirtualFramebuffer.prototype.BufferByteSize = function (channel) {
    return this.BufferByteStride(channel) * this.height
  }

  VirtualFramebuffer.prototype.BufferByteStride = function (channel) {
    return channel === RASTER_COLOR
      ? this.fb_stride * (this.fb_format === GE_FORMAT_8888 ? 4 : 2)
      : this.z_stride * 2
  }

  VirtualFramebuffer.prototype.BufferByteWidth = function (channel) {
    return channel === RASTER_COLOR && this.fb_format === GE_FORMAT_8888
      ? this.width * 4
      : this.width * 2
  }

  // *vfb = *other
  VirtualFramebuffer.prototype.Assign = function (other) {
    var k
    for (k in other) {
      if (other.hasOwnProperty(k)) {
        this[k] = other[k]
      }
    }
    return this
  }

  var fbm_displayFramebufPtr = 0
  // For ConsumeDisplayDirty.
  var fbm_displaySwitchedFromPtr = 0
  var fbm_displaySwitched = false
  var fbm_displaySwitchedReally = false
  var fbm_displayChecksSinceSwitch = 0
  var fbm_displayStride = 0
  var fbm_displayFormat = 0 // GE_FORMAT_565
  var fbm_prevDisplayFramebufPtr = 0
  var fbm_fbBindSeqCount = 0

  var fbm_displayFramebuf = null
  var fbm_prevDisplayFramebuf = null
  var fbm_prevPrevDisplayFramebuf = null
  var fbm_frameLastFramebufUsed = 0
  var fbm_currentRenderVfb = null

  // Framebuffers decimated in the last FBO_PERIODIC_AGE frames. One created again
  // in their place is drawn periodically, and kept for longer.
  var fbm_recentlyDecimated = [] // { fb_address, fb_stride, fb_format, frame }

  var fbm_currentFramebufferCopy = null
  // There's been a TEXFLUSH since that copy was taken.
  var fbm_selfTextureCopyFlushed = false
  // A draw with a write mask only reads the bits the mask keeps, and doesn't
  // change them. So while the same mask draws on, without blending or a logic
  // op, one copy serves every draw.
  var fbm_maskCopy = null
  var fbm_maskCopyVfb = null
  var fbm_maskCopyMask = 0
  // See BindDepthCopyAsTexture.
  var fbm_depthCopy = null
  var fbm_depthCopyVfb = null
  var fbm_depthWrittenInPass = false

  // The end of the memory that may have framebuffers.
  var fbm_framebufColorRangeEnd = 0

  var fbm_useBufferedRendering = true
  var fbm_vfbs = []
  var fbm_bvfbs = [] // blitting framebuffers (for download)
  var fbm_drawPixelsCache = [] // { tex, w, h, frameNumber }
  var fbm_frameNumber = 0

  // Sampled in UpdateRenderSize.
  var fbm_renderWidth = 0
  var fbm_renderHeight = 0
  var fbm_renderScaleFactor = 1
  var fbm_bloomHack = 0

  var fbm_tempFBOs = {} // by key: { fbo, last_frame_used }
  // The render target the depth was last shifted for.
  var fbm_depthShiftedFor = 0
  var fbm_lastRenderAddress = 0
  var fbm_fbosToDelete = []

  var fbm_reinterpretFromTo = []
  var fbm_draw2DPipelines = []
  var fbm_depthReadbackPipeline = null
  var fbm_samplers = null // WebGL 2: [nearest, linear]
  var fbm_samplerBound = -1

  // The pixels on their way from or to GL.
  var fbm_convBuf = null
  var fbm_convBuf32 = null
  var fbm_lut = [null, null, null]

  // The second result of EstimateDrawingSize and FindDisplayVFB.
  var fbm_drawingWidth = 0
  var fbm_drawingHeight = 0
  var fbm_displayOffsetX = 0
  var fbm_displayOffsetY = 0

  // Takes off the uncached and kernel bits, and the mirrors of VRAM.
  function fbm_CleanAddress(addr) {
    addr = addr & 0x3fffffff
    return Memory_IsVRAMAddress(addr) ? addr & 0x041fffff : addr
  }

  function framebufferManager_Init() {
    framebufferManager_NotifyRenderResized()
    if (gl) {
      presentation_Init()
      glc_OnRestore(framebufferManager_DeviceRestore)
    }
  }

  function framebufferManager_Shutdown() {
    framebufferManager_DeviceLost()
    presentation_Shutdown()
    fbm_displayFramebufPtr = 0
    fbm_displaySwitchedFromPtr = 0
    fbm_displaySwitched = false
    fbm_displaySwitchedReally = false
    fbm_displayChecksSinceSwitch = 0
    fbm_displayStride = 0
    fbm_displayFormat = GE_FORMAT_565
    fbm_prevDisplayFramebufPtr = 0
    fbm_fbBindSeqCount = 0
    fbm_frameLastFramebufUsed = 0
    fbm_framebufColorRangeEnd = 0
    fbm_frameNumber = 0
    fbm_renderWidth = 0
    fbm_renderHeight = 0
  }

  // Returns true if the framebuffers have to be made again.
  function framebufferManager_UpdateRenderSize(w, h, scaleFactor) {
    var newRender = fbm_renderWidth !== w || fbm_renderHeight !== h
    var effectiveBloomHack = 0
    var newBuffered = !g_Config.bSkipBufferEffects
    var newSettings
    if (g_CompatFlags.ForceLowerResolutionForEffectsOn) {
      effectiveBloomHack = 3
    }
    newSettings =
      fbm_bloomHack !== effectiveBloomHack ||
      fbm_useBufferedRendering !== newBuffered
    fbm_renderWidth = w
    fbm_renderHeight = h
    fbm_renderScaleFactor = scaleFactor
    fbm_bloomHack = effectiveBloomHack
    fbm_useBufferedRendering = newBuffered
    return newRender || newSettings
  }

  function framebufferManager_BeginFrame() {
    fbm_frameNumber++
    framebufferManager_DecimateFBOs()
    presentation_BeginFrame()
    fbm_currentRenderVfb = null
    framebufferManager_DiscardFramebufferCopy()
  }

  function framebufferManager_EndFrame() {
    // Nothing to do: the calls went to GL as they came.
  }

  function framebufferManager_SetDisplayFramebuffer(framebuf, stride, format) {
    var prevPtr = fbm_displayFramebufPtr
    fbm_displayFramebufPtr = fbm_CleanAddress(framebuf)
    if (fbm_displayFramebufPtr !== prevPtr) {
      fbm_displaySwitchedFromPtr = prevPtr
      fbm_displaySwitched = true
      fbm_displaySwitchedReally = true
      fbm_displayChecksSinceSwitch = 0
    }
    fbm_displayStride = stride
    fbm_displayFormat = format
  }

  function framebufferManager_GetVFBAt(addr) {
    var match = null
    var i
    var vfb
    addr = fbm_CleanAddress(addr)
    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]
      if (
        vfb.fb_address === addr &&
        (!match || vfb.last_frame_render > match.last_frame_render)
      ) {
        match = vfb
      }
    }
    return match
  }

  function framebufferManager_GetExactVFB(addr, stride, format) {
    var newest = null
    var i
    var vfb
    addr = fbm_CleanAddress(addr)
    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]
      if (
        vfb.fb_address === addr &&
        vfb.fb_stride === stride &&
        vfb.fb_format === format &&
        (!newest || vfb.colorBindSeq > newest.colorBindSeq)
      ) {
        newest = vfb
      }
    }
    return newest
  }

  // If there is not the exact one, but one of another format with the same
  // stride, it resolves the newest one to the format that is asked for.
  function framebufferManager_ResolveVFB(addr, stride, format) {
    var byteStride = stride * BufferFormatBytesPerPixel(format)
    var newest = null
    var i
    var vfb
    addr = fbm_CleanAddress(addr)
    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]
      if (
        vfb.fb_address === addr &&
        vfb.FbStrideInBytes() === byteStride &&
        (!newest || vfb.colorBindSeq > newest.colorBindSeq)
      ) {
        newest = vfb
      }
    }
    if (newest && newest.fb_format !== format) {
      return framebufferManager_ResolveFramebufferColorToFormat(newest, format)
    }
    return newest
  }

  function framebufferManager_GetDisplayVFB() {
    return framebufferManager_GetExactVFB(
      fbm_displayFramebufPtr,
      fbm_displayStride,
      fbm_displayFormat
    )
  }

  // The framebuffer holding a display address, at its start or at an offset into
  // it. It never resolves a format, so it's safe for a per-vblank check.
  function framebufferManager_FindDisplayContainingVFB(addr) {
    var match = null
    var i
    var v
    addr = fbm_CleanAddress(addr)
    for (i = 0; i < fbm_vfbs.length; i++) {
      v = fbm_vfbs[i]
      if (
        v.fb_format === fbm_displayFormat &&
        v.fb_stride === fbm_displayStride &&
        addr >= v.fb_address &&
        addr < v.fb_address + v.BufferByteSize(RASTER_COLOR) &&
        (!match || v.fb_address > match.fb_address)
      ) {
        match = v
      }
    }
    return match
  }

  // Whether the displayed framebuffer has a new frame to present since the last
  // call, for FramebufferDirty() (really false) and FramebufferReallyDirty().
  function framebufferManager_ConsumeDisplayDirty(really) {
    var SWITCHING_CHECKS = 8
    var switched = really ? fbm_displaySwitchedReally : fbm_displaySwitched
    var vfb = framebufferManager_GetDisplayVFB()
    // With no framebuffer at exactly this address, present every time.
    var dirty = true
    var containing
    if (really) {
      fbm_displaySwitchedReally = false
    } else {
      fbm_displaySwitched = false
      if (fbm_displayChecksSinceSwitch < 1000) {
        fbm_displayChecksSinceSwitch++
      }
    }
    if (vfb && really) {
      dirty = vfb.reallyDirtyAfterDisplay
      vfb.reallyDirtyAfterDisplay = false
    } else if (vfb) {
      dirty = vfb.dirtyAfterDisplay
      vfb.dirtyAfterDisplay = false
    }

    // A game that shows two parts of one buffer in turn draws its next frame into
    // the same framebuffer it's displaying, so the dirty flags would present each
    // frame twice, or late. While it keeps switching within one framebuffer, only
    // the switches count.
    if (
      fbm_displayChecksSinceSwitch <= SWITCHING_CHECKS &&
      fbm_displaySwitchedFromPtr !== 0
    ) {
      containing = framebufferManager_FindDisplayContainingVFB(
        fbm_displayFramebufPtr
      )
      if (
        containing &&
        framebufferManager_FindDisplayContainingVFB(
          fbm_displaySwitchedFromPtr
        ) === containing
      ) {
        return switched
      }
    }
    return dirty
  }

  // Heuristics to figure out the size of the framebuffer to create. The result is
  // in fbm_drawingWidth and fbm_drawingHeight.
  function framebufferManager_EstimateDrawingSize(
    fb_address,
    fb_stride,
    fb_format,
    viewport_width,
    viewport_height,
    region_width,
    region_height,
    scissor_width,
    scissor_height
  ) {
    var MAX_FRAMEBUF_HEIGHT = 512
    var drawing_width
    var drawing_height
    var nearest_address
    var avail_height
    var bpp = BufferFormatBytesPerPixel(fb_format)
    var i
    var vfb
    var vfb_stride_in_bytes
    var width_in_pixels

    // Games don't always set any of these. Take the greatest parameter that looks
    // valid based on stride.
    if (
      viewport_width > 4 &&
      viewport_width <= fb_stride &&
      viewport_height > 0
    ) {
      drawing_width = viewport_width
      drawing_height = viewport_height
      // Some games specify a viewport with 0.5, but don't have VRAM for 273.
      // 480x272 is the buffer size.
      if (
        viewport_width === 481 &&
        region_width === 480 &&
        viewport_height === 273 &&
        region_height === 272
      ) {
        drawing_width = 480
        drawing_height = 272
      }
      // Sometimes region is set larger than the VRAM for the framebuffer.
      // However, in one game it's correctly set as a larger height (see #7277)
      // with the same width.
      if (
        region_width <= fb_stride &&
        (region_width > drawing_width ||
          (region_width === drawing_width && region_height > drawing_height)) &&
        region_height <= MAX_FRAMEBUF_HEIGHT
      ) {
        drawing_width = region_width
        drawing_height = Math.max(drawing_height, region_height)
      }
      // Scissor is often set to a subsection of the framebuffer, so we pay the
      // least attention to it.
      if (
        scissor_width <= fb_stride &&
        scissor_width > drawing_width &&
        scissor_height <= MAX_FRAMEBUF_HEIGHT
      ) {
        drawing_width = scissor_width
        drawing_height = Math.max(drawing_height, scissor_height)
      }
    } else {
      // If viewport wasn't valid, let's just take the greatest anything
      // regardless of stride.
      drawing_width = Math.min(Math.max(region_width, scissor_width), fb_stride)
      drawing_height = Math.max(region_height, scissor_height)
    }

    if (
      scissor_width === 481 &&
      region_width === 480 &&
      scissor_height === 273 &&
      region_height === 272
    ) {
      drawing_width = 480
      drawing_height = 272
    }

    // Assume no buffer is > 512 tall, it couldn't be textured or displayed fully
    // if so.
    if (drawing_height >= MAX_FRAMEBUF_HEIGHT) {
      if (region_height < MAX_FRAMEBUF_HEIGHT) {
        drawing_height = region_height
      } else if (scissor_height < MAX_FRAMEBUF_HEIGHT) {
        drawing_height = scissor_height
      }
    }

    if (viewport_width !== region_width) {
      // The majority of the time, these are equal. If not, let's check what we
      // know.
      nearest_address = 0xffffffff
      for (i = 0; i < fbm_vfbs.length; i++) {
        vfb = fbm_vfbs[i]
        if (vfb.fb_address > fb_address && vfb.fb_address < nearest_address) {
          nearest_address = vfb.fb_address
        }
      }

      // Unless the game is using overlapping buffers, the next buffer should be
      // far enough away. This catches some cases where we can know this.
      avail_height = Math.floor(
        (nearest_address - fb_address) / (fb_stride * bpp)
      )
      if (avail_height < drawing_height && avail_height === region_height) {
        drawing_width = Math.min(region_width, fb_stride)
        drawing_height = avail_height
      }

      // Some games draw buffers interleaved, with a high stride/region/scissor
      // but default viewport.
      if (
        fb_stride === 1024 &&
        region_width === 1024 &&
        scissor_width === 1024
      ) {
        drawing_width = 1024
      }
    }

    // Let's check if we're in a stride gap of a full-size framebuffer.
    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]
      if (fb_address === vfb.fb_address || vfb.fb_stride !== 512) {
        continue
      }
      vfb_stride_in_bytes = vfb.FbStrideInBytes()
      if (bpp * fb_stride !== vfb_stride_in_bytes) {
        // Mismatching stride in bytes, not interesting
        continue
      }
      if (
        fb_address > vfb.fb_address &&
        fb_address < vfb.fb_address + vfb_stride_in_bytes &&
        vfb.height === drawing_height
      ) {
        // Might have a margin texture! Fix the drawing width if it's too large.
        width_in_pixels = Math.floor(
          (vfb.fb_address + vfb_stride_in_bytes - fb_address) / bpp
        )
        if (width_in_pixels <= 32) {
          drawing_width = Math.min(drawing_width, width_in_pixels)
          break
        }
      }
    }

    fbm_drawingWidth = drawing_width
    fbm_drawingHeight = drawing_height
  }

  // FramebufferHeuristicParams: there is only one, filled for each call.
  var fbm_params = {
    fb_address: 0,
    z_address: 0,
    fb_stride: 0,
    z_stride: 0,
    fb_format: 0,
    isClearingDepth: false,
    isWritingDepth: false,
    isDrawing: false,
    isModeThrough: false,
    isBlending: false,
    viewportWidth: 0,
    viewportHeight: 0,
    regionWidth: 0,
    regionHeight: 0,
    scissorLeft: 0,
    scissorTop: 0,
    scissorRight: 0,
    scissorBottom: 0,
  }

  function GetFramebufferHeuristicInputs(params) {
    var clear = gstate_isModeClear()
    var vpx
    var vpy

    // Only called from rendering, and thus, it's VRAM.
    params.fb_address = gstate_getFrameBufRawAddress() | 0x04000000
    params.fb_stride = gstate_FrameBufStride()
    params.z_address = gstate_getDepthBufRawAddress() | 0x04000000
    params.z_stride = gstate_DepthBufStride()

    if (params.z_address === params.fb_address) {
      // Probably indicates that the game doesn't care about Z for this VFB.
      // Let's avoid matching it for Z copies and other shenanigans.
      params.z_address = 0
      params.z_stride = 0
    }

    params.fb_format = gstate_c.framebufFormat

    params.isClearingDepth = clear && gstate_isClearModeDepthMask()
    // Technically, it may write depth later, but we're trying to detect it only
    // when it's really true.
    params.isWritingDepth =
      gstate_isDepthWriteEnabled() && !params.isClearingDepth
    params.isDrawing =
      !clear || !gstate_isClearModeColorMask() || !gstate_isClearModeAlphaMask()
    params.isModeThrough = gstate_isModeThrough()
    params.isBlending =
      gstate_isAlphaBlendEnabled() ||
      (gstate_isLogicOpEnabled() &&
        gstate_getLogicOp() !== GE_LOGIC_CLEAR &&
        gstate_getLogicOp() !== GE_LOGIC_COPY)

    // Viewport-X1 and Y1 are not the upper left corner, but half the width/height.
    // A bit confusing.
    vpx = gstate_getViewportXScale()
    vpy = gstate_getViewportYScale()

    // Work around problem in F1 Grand Prix, where it draws in through mode with a
    // bogus viewport. We set bad values to 0 which causes the framebuffer size
    // heuristic to rely on the other parameters instead.
    if (vpx !== vpx || vpx > 10000000) {
      vpx = 0
    }
    if (vpy !== vpy || vpy > 10000000) {
      vpy = 0
    }
    params.viewportWidth = (Math.abs(vpx) * 2) | 0
    params.viewportHeight = (Math.abs(vpy) * 2) | 0
    params.regionWidth = gstate_getRegionX2() + 1
    params.regionHeight = gstate_getRegionY2() + 1

    params.scissorLeft = gstate_getScissorX1()
    params.scissorTop = gstate_getScissorY1()
    params.scissorRight = gstate_getScissorX2() + 1
    params.scissorBottom = gstate_getScissorY2() + 1
  }

  // JS: bool *changed only served the software depth raster.
  function framebufferManager_SetRenderFrameBuffer(
    framebufChanged,
    skipDrawReason
  ) {
    if (!framebufChanged && fbm_currentRenderVfb) {
      fbm_currentRenderVfb.last_frame_render = gpuStats.totals.numFlips
      fbm_currentRenderVfb.dirtyAfterDisplay = true
      if (!skipDrawReason) {
        fbm_currentRenderVfb.reallyDirtyAfterDisplay = true
      }
      return fbm_currentRenderVfb
    }
    GetFramebufferHeuristicInputs(fbm_params)
    return framebufferManager_DoSetRenderFrameBuffer(fbm_params, skipDrawReason)
  }

  function framebufferManager_DoSetRenderFrameBuffer(params, skipDrawReason) {
    var flips = gpuStats.totals.numFlips
    var fixed = g_CompatFlags.FixedFramebuffer
    var allowOffset =
      !g_CompatFlags.DisallowFramebufferAtOffset &&
      !g_CompatFlags.SplitFramebufferMargin
    var fixedFb = false
    var normal_vfb = null
    var large_offset_vfb = null
    var vfb = null
    var y_offset = 0
    var x_offset
    var drawing_width
    var drawing_height
    var resized
    var needsRecreate
    var colorByteSize
    var prev
    var byteStride
    var i
    var v

    gstate_Clean(DIRTY_FRAMEBUF)

    // As there are no clear "framebuffer width" and "framebuffer height"
    // registers, we need to infer the size of the current framebuffer somehow.
    framebufferManager_EstimateDrawingSize(
      params.fb_address,
      Math.max(params.fb_stride, 4),
      params.fb_format,
      params.viewportWidth,
      params.viewportHeight,
      params.regionWidth,
      params.regionHeight,
      params.scissorRight,
      params.scissorBottom
    )
    // compat.ini's FixedFramebuffer: always this size, and read and written
    // outside where it's drawn.
    if (fixed) {
      fixedFb =
        params.fb_address === fixed.address && params.fb_stride === fixed.width
      if (fixedFb) {
        fbm_drawingWidth = fixed.width
        fbm_drawingHeight = fixed.height
      }
    }

    if (params.fb_address !== fbm_lastRenderAddress) {
      fbm_lastRenderAddress = params.fb_address
      fbm_depthShiftedFor = 0
      // Moving to an X offset can keep the same framebuffer, and the depth
      // handling has to run again for it.
      gstate_c.usingDepth = false
    }

    // Compatibility hack for Killzone, see issue #6207.
    if (
      g_CompatFlags.SplitFramebufferMargin &&
      params.fb_format === GE_FORMAT_8888
    ) {
      fbm_ApplyKillzoneFramebufferSplit(params)
    } else {
      gstate_SetCurRTOffset(0, 0)
    }
    drawing_width = fbm_drawingWidth
    drawing_height = fbm_drawingHeight

    // Find a matching framebuffer.
    for (i = 0; i < fbm_vfbs.length; i++) {
      v = fbm_vfbs[i]
      if (v.fb_stride !== params.fb_stride || v.fb_format !== params.fb_format) {
        continue
      }
      if (params.fb_address === v.fb_address) {
        if (!normal_vfb) {
          normal_vfb = v
        }
      } else if (allowOffset && params.fb_address > v.fb_address) {
        byteStride = v.FbStrideInBytes()
        if (!normal_vfb && params.fb_address < v.fb_address + byteStride) {
          x_offset = Math.floor(
            (params.fb_address - v.fb_address) /
              BufferFormatBytesPerPixel(v.fb_format)
          )
          if (x_offset < params.fb_stride && v.height >= drawing_height) {
            // Pretty certainly a pure render-to-X-offset.
            normal_vfb = v
            gstate_SetCurRTOffset(x_offset, 0)
            normal_vfb.width = Math.max(
              normal_vfb.width,
              x_offset + drawing_width
            )
            // To prevent the newSize code from being confused.
            drawing_width += x_offset
            break
          }
        } else if (
          g_CompatFlags.FramebufferAllowLargeVerticalOffset &&
          v.fb_stride > 0 &&
          (params.fb_address - v.fb_address) % byteStride === 0 &&
          params.fb_address !== 0x04088000 &&
          v.fb_address !== 0x04000000
        ) {
          // Heuristic to avoid merging the main framebuffers. Breath of Fire III
          // relies on this to render the second framebuffer inside the first one.
          y_offset = (params.fb_address - v.fb_address) / byteStride
          if (y_offset <= v.bufferHeight) {
            large_offset_vfb = v
            break
          }
        }
      }
    }

    if (large_offset_vfb) {
      // These are prioritized over normal VFBs matches, to ensure things work even
      // if the higher-address one is created first.
      vfb = large_offset_vfb
      gstate_SetCurRTOffset(0, y_offset)
      vfb.height = Math.max(vfb.height, y_offset + drawing_height)
      drawing_height += y_offset
    } else if (normal_vfb) {
      vfb = normal_vfb
      if (vfb.z_address === 0 && vfb.z_stride === 0 && params.z_stride !== 0) {
        // Got one that was created by CreateRAMFramebuffer. Since it has no depth
        // buffer, we just recreate it immediately.
        framebufferManager_ResizeFramebufFBO(vfb, vfb.width, vfb.height, true)
      }

      // Keep track, but this isn't really used.
      vfb.z_stride = params.z_stride
      // Heuristic: In throughmode, a higher height could be used. Let's avoid
      // shrinking the buffer.
      if (params.isModeThrough && vfb.width <= params.fb_stride) {
        vfb.width = Math.max(vfb.width, drawing_width)
        vfb.height = Math.max(vfb.height, drawing_height)
      } else {
        vfb.width = drawing_width
        vfb.height = drawing_height
      }
    }

    if (vfb) {
      resized = false
      if (
        drawing_width !== vfb.bufferWidth ||
        drawing_height !== vfb.bufferHeight
      ) {
        // Even if it's not newly wrong, if this is larger we need to resize up.
        if (vfb.width > vfb.bufferWidth || vfb.height > vfb.bufferHeight) {
          framebufferManager_ResizeFramebufFBO(vfb, vfb.width, vfb.height)
          resized = true
        } else if (
          vfb.newWidth !== drawing_width ||
          vfb.newHeight !== drawing_height
        ) {
          // If it's newly wrong, or changing every frame, just keep track.
          vfb.newWidth = drawing_width
          vfb.newHeight = drawing_height
          vfb.lastFrameNewSize = flips
        } else if (vfb.lastFrameNewSize + FBO_OLD_AGE < flips) {
          // Okay, it's changed for a while (and stayed that way.) Let's start
          // over. But only if we really need to, to avoid blinking.
          needsRecreate =
            vfb.bufferWidth > params.fb_stride ||
            vfb.newWidth > vfb.bufferWidth ||
            vfb.newWidth * 2 < vfb.bufferWidth ||
            vfb.newHeight > vfb.bufferHeight ||
            vfb.newHeight * 2 < vfb.bufferHeight

          // Whether we resize or not, change the size parameters so we stop
          // detecting a resize. It might be larger if all drawing has been in
          // throughmode.
          vfb.width = drawing_width
          vfb.height = drawing_height

          if (needsRecreate) {
            framebufferManager_ResizeFramebufFBO(
              vfb,
              vfb.width,
              vfb.height,
              true
            )
            resized = true
            // Let's discard this information, might be wrong now.
            vfb.safeWidth = 0
            vfb.safeHeight = 0
          }
        }
      } else {
        // It's not different, let's keep track of that too.
        vfb.lastFrameNewSize = flips
      }

      if (
        !resized &&
        fbm_renderScaleFactor !== 1 &&
        vfb.renderScaleFactor === 1 &&
        !fbm_ShouldDownloadFramebufferColor(vfb)
      ) {
        // Might be time to change this framebuffer - have we used depth?
        if (
          vfb.usageFlags & FB_USAGE_COLOR_MIXED_DEPTH &&
          !g_CompatFlags.ForceLowerResolutionForEffectsOn
        ) {
          framebufferManager_ResizeFramebufFBO(vfb, vfb.width, vfb.height, true)
        }
      }
    }

    if (!vfb) {
      // None found? Create one.
      gstate_c.usingDepth = false // reset depth buffer tracking

      vfb = new VirtualFramebuffer()
      vfb.fb_address = params.fb_address
      vfb.fb_stride = params.fb_stride
      vfb.z_address = params.z_address
      vfb.z_stride = params.z_stride

      // The other width/height parameters are set in ResizeFramebufFBO below.
      vfb.width = drawing_width
      vfb.height = drawing_height
      vfb.newWidth = drawing_width
      vfb.newHeight = drawing_height
      vfb.lastFrameNewSize = flips
      vfb.fb_format = params.fb_format
      vfb.usageFlags = FB_USAGE_RENDER_COLOR
      for (i = 0; i < fbm_recentlyDecimated.length; i++) {
        v = fbm_recentlyDecimated[i]
        if (
          v.fb_address === vfb.fb_address &&
          v.fb_stride === vfb.fb_stride &&
          v.fb_format === vfb.fb_format
        ) {
          vfb.periodic = true
          fbm_recentlyDecimated.splice(i, 1)
          break
        }
      }

      colorByteSize = vfb.BufferByteSize(RASTER_COLOR)
      if (
        Memory_IsVRAMAddress(params.fb_address) &&
        params.fb_address + colorByteSize > fbm_framebufColorRangeEnd
      ) {
        fbm_framebufColorRangeEnd = params.fb_address + colorByteSize
      }

      // This is where we actually create the framebuffer. ResizeFramebufFBO()
      // makes this framebuffer current, so save first-frame data from the
      // previous render target before the switch.
      if (fbm_useBufferedRendering && fbm_currentRenderVfb) {
        framebufferManager_DownloadFramebufferOnSwitch(fbm_currentRenderVfb)
      }
      framebufferManager_ResizeFramebufFBO(
        vfb,
        drawing_width,
        drawing_height,
        true
      )
      framebufferManager_NotifyRenderFramebufferCreated(vfb)

      // Note that we do not even think about depth right now. That'll be handled
      // on the first depth access, which will call SetDepthFramebuffer.

      framebufferManager_CopyToColorFromOverlappingFramebuffers(vfb)
      fbm_SetVFBColorUpdated(vfb, skipDrawReason)

      INFO_LOG(
        "FrameBuf",
        "Creating FBO for %08x (z: %08x) : %d x %d x %d",
        vfb.fb_address,
        vfb.z_address,
        vfb.width,
        vfb.height,
        vfb.fb_format
      )

      vfb.last_frame_render = flips
      fbm_frameLastFramebufUsed = flips
      fbm_vfbs.push(vfb)
      fbm_currentRenderVfb = vfb

      // Assume that if we're clearing right when switching to a new framebuffer,
      // we don't need to upload. A fixed framebuffer has data outside where this
      // draw goes.
      if (
        fbm_useBufferedRendering &&
        (params.isDrawing || fixedFb) &&
        vfb.fb_stride > 0
      ) {
        gpu_PerformWriteColorFromMemory(params.fb_address, colorByteSize)
        // Alpha was already done by PerformWriteColorFromMemory.
        framebufferManager_PerformWriteStencilFromMemory(
          params.fb_address,
          colorByteSize,
          WriteStencil_STENCIL_IS_ZERO | WriteStencil_IGNORE_ALPHA
        )
      }

      framebufferManager_DiscardFramebufferCopy()

      // We already have it!
    } else if (vfb !== fbm_currentRenderVfb) {
      // Use it as a render target.
      vfb.usageFlags |= FB_USAGE_RENDER_COLOR
      vfb.last_frame_render = flips
      fbm_frameLastFramebufUsed = flips
      vfb.dirtyAfterDisplay = true
      if ((skipDrawReason & SKIPDRAW_SKIPFRAME) === 0) {
        vfb.reallyDirtyAfterDisplay = true
      }

      prev = fbm_currentRenderVfb
      fbm_currentRenderVfb = vfb
      framebufferManager_NotifyRenderFramebufferSwitched(prev, vfb)
      framebufferManager_CopyToColorFromOverlappingFramebuffers(vfb)
      gstate_c.usingDepth = false // reset depth buffer tracking

      framebufferManager_DiscardFramebufferCopy()
    } else {
      // Something changed, but we still got the same framebuffer we were already
      // rendering to.
      vfb.last_frame_render = flips
      fbm_frameLastFramebufUsed = flips
      vfb.dirtyAfterDisplay = true
      if ((skipDrawReason & SKIPDRAW_SKIPFRAME) === 0) {
        vfb.reallyDirtyAfterDisplay = true
      }
      framebufferManager_NotifyRenderFramebufferUpdated(vfb)
    }

    vfb.colorBindSeq = fbm_fbBindSeqCount++
    vfb.convertedFromSeq = -1

    // The whole buffer, not the guessed drawing size: that sizes the viewport, and
    // the GE draws anywhere the scissor lets it (#6379).
    gstate_c.curRTWidth = vfb.bufferWidth
    gstate_c.curRTHeight = vfb.bufferHeight
    gstate_c.curRTRenderWidth = vfb.renderWidth
    gstate_c.curRTRenderHeight = vfb.renderHeight
    return vfb
  }

  // Called on the first use of depth in a render pass.
  function framebufferManager_SetDepthFrameBuffer(isClearingDepth) {
    var cur = fbm_currentRenderVfb
    var newlyUsingDepth
    var boundDepthBuffer
    var boundDepthStride
    var sameDepthBuffer
    var copiedDepth
    var rowBytes
    var strideBytes
    var validBytes
    if (!cur) {
      return
    }

    // First time use of this framebuffer's depth buffer.
    newlyUsingDepth = (cur.usageFlags & FB_USAGE_RENDER_DEPTH) === 0
    cur.usageFlags |= FB_USAGE_RENDER_DEPTH

    boundDepthBuffer = gstate_getDepthBufRawAddress() | 0x04000000
    boundDepthStride = gstate_DepthBufStride()
    sameDepthBuffer = cur.z_address === boundDepthBuffer
    if (!sameDepthBuffer || cur.z_stride !== boundDepthStride) {
      if (cur.fb_address === boundDepthBuffer) {
        // Disallow setting depth buffer to the same address as the color buffer,
        // usually means it's not used.
        boundDepthBuffer = 0
        boundDepthStride = 0
      }
      // Technically, here we should copy away the depth buffer to another
      // framebuffer that uses that z_address, or maybe even write it back to RAM.
      // However, this is rare. Silent Hill is one example, see #16126.
      cur.z_address = boundDepthBuffer
      cur.z_stride = boundDepthStride
    }

    // Rendering at an X offset into a wider buffer moves the depth with the color,
    // but the GE keeps the depth address, so the pass should see the depth at the
    // unshifted position (#16126).
    if (
      !isClearingDepth &&
      fbm_useBufferedRendering &&
      gstate_c.curRTOffsetX > 0 &&
      fbm_depthShiftedFor !== fbm_lastRenderAddress &&
      sameDepthBuffer
    ) {
      fbm_depthShiftedFor = fbm_lastRenderAddress
      framebufferManager_ShiftDepthForOffsetRendering(
        cur,
        gstate_c.curRTOffsetX
      )
    }

    // If this first draw call is anything other than a clear, "resolve" the depth
    // buffer, by copying from any overlapping buffers with fresher content.
    if (!isClearingDepth && fbm_useBufferedRendering) {
      copiedDepth =
        framebufferManager_CopyToDepthFromOverlappingFramebuffers(cur)

      // Need to upload the first line of depth buffers, for Burnout Dominator lens
      // flares. See issue #11100 and comments to #16081. Not over depth just
      // copied from another framebuffer, which is newer than RAM.
      if (newlyUsingDepth && !copiedDepth && glcaps.fragDepth) {
        rowBytes = cur.width * 2
        strideBytes = Math.max(cur.z_stride, cur.width) * 2
        validBytes = Memory_ValidSize(cur.z_address, strideBytes * cur.height)
        if (rowBytes !== 0 && validBytes >= rowBytes) {
          framebufferManager_DrawPixels(
            cur,
            0,
            0,
            cur.z_address,
            GE_FORMAT_DEPTH16,
            cur.z_stride,
            cur.width,
            Math.min(
              cur.height,
              Math.floor((validBytes - rowBytes) / strideBytes) + 1
            ),
            RASTER_DEPTH
          )
        }
      }
    }

    cur.depthBindSeq = fbm_fbBindSeqCount++
  }

  // CopySource
  function fbm_CopySource(vfb, channel, xOffset, yOffset) {
    this.vfb = vfb
    this.channel = channel
    this.xOffset = xOffset
    this.yOffset = yOffset
  }

  function fbm_CompareSources(a, b) {
    return a.vfb.BindSeq(a.channel) - b.vfb.BindSeq(b.channel)
  }

  // Returns true if it copied depth into dest.
  function framebufferManager_CopyToDepthFromOverlappingFramebuffers(dest) {
    var best = null
    var bestChannel = 0
    var bestSeq = -1
    var copied = false
    var seq
    var src
    var i
    // The last one wins, so there's no need for a list of them.
    for (i = 0; i < fbm_vfbs.length; i++) {
      src = fbm_vfbs[i]
      if (src === dest) {
        continue
      }
      if (
        src.fb_address === dest.z_address &&
        src.fb_stride === dest.z_stride &&
        src.fb_format === GE_FORMAT_565
      ) {
        seq = src.colorBindSeq
        if (seq > dest.depthBindSeq && seq >= bestSeq) {
          // Source has newer data than the current buffer, use it.
          best = src
          bestChannel = RASTER_COLOR
          bestSeq = seq
        }
      } else if (
        src.z_address === dest.z_address &&
        src.z_stride === dest.z_stride
      ) {
        seq = src.depthBindSeq
        if (seq > dest.depthBindSeq && seq >= bestSeq) {
          best = src
          bestChannel = RASTER_DEPTH
          bestSeq = seq
        }
      }
    }

    if (best && bestChannel === RASTER_DEPTH) {
      // Good old depth->depth copy.
      copied = framebufferManager_BlitFramebufferDepth(best, dest)
      gpuStats.perFrame.numDepthCopies++
      dest.last_frame_depth_updated = gpuStats.totals.numFlips
    } else if (best && glcaps.fragDepth && best.fbo && dest.fbo) {
      gpuStats.perFrame.numReinterpretCopies++
      best.usageFlags |= FB_USAGE_COLOR_MIXED_DEPTH
      dest.usageFlags |= FB_USAGE_COLOR_MIXED_DEPTH
      framebufferManager_BlitUsingRaster(
        best.fbo,
        0,
        0,
        best.renderWidth,
        best.renderHeight,
        dest.fbo,
        0,
        0,
        best.renderWidth,
        best.renderHeight,
        false,
        dest.renderScaleFactor,
        framebufferManager_Get2DPipeline(
          g_CompatFlags.DeswizzleDepth
            ? DRAW2D_565_TO_DEPTH_DESWIZZLE
            : DRAW2D_565_TO_DEPTH
        )
      )
      copied = true
    }

    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
    return copied
  }

  // Call this after the target has been bound for rendering.
  function framebufferManager_CopyToColorFromOverlappingFramebuffers(dst) {
    var sources = null
    var tookActions = false
    var source
    var strideInBytes
    var yOffset
    var pipeline
    var scaleFactorX
    var dstX1
    var dstY1
    var dstX2
    var dstY2
    var scale
    var src
    var i
    if (!fbm_useBufferedRendering) {
      return
    }

    for (i = 0; i < fbm_vfbs.length; i++) {
      src = fbm_vfbs[i]
      // Discard old and equal potential inputs.
      if (src === dst || src.colorBindSeq < dst.colorBindSeq) {
        continue
      }
      // Made from dst for a texture read, and not written since.
      if (
        src.convertedFromSeq !== -1 &&
        src.convertedFromSeq === dst.colorBindSeq
      ) {
        continue
      }

      source = null
      if (
        src.fb_address === dst.fb_address &&
        src.fb_stride === dst.fb_stride
      ) {
        // Another render target at the exact same location but gotta be a
        // different format or a different stride, otherwise it would be the same,
        // and should have been detected in DoSetRenderFrameBuffer.
        if (src.fb_format !== dst.fb_format) {
          // This will result in reinterpret later, if both formats are 16-bit.
          source = new fbm_CopySource(src, RASTER_COLOR, 0, 0)
        }
      } else if (
        src.fb_stride === dst.fb_stride &&
        src.fb_format === dst.fb_format
      ) {
        strideInBytes = src.FbStrideInBytes()
        // Only pure vertical overlap, like in Juiced 2.
        if (
          g_CompatFlags.AllowLargeFBTextureOffsets &&
          (dst.fb_address - src.fb_address) % strideInBytes === 0
        ) {
          // Buffers are aligned.
          yOffset = (dst.fb_address - src.fb_address) / strideInBytes
          if (yOffset > -src.height && yOffset < dst.height) {
            source = new fbm_CopySource(src, RASTER_COLOR, 0, yOffset)
          }
        }
      } else if (
        src.fb_address === dst.fb_address &&
        src.FbStrideInBytes() === dst.FbStrideInBytes()
      ) {
        // Reinterpret between 16-bit and 32-bit.
        source = new fbm_CopySource(src, RASTER_COLOR, 0, 0)
      }
      if (source) {
        sources = sources || []
        sources.push(source)
      }
    }

    if (sources && gl) {
      sources.sort(fbm_CompareSources)
      for (i = 0; i < sources.length; i++) {
        source = sources[i]
        src = source.vfb

        // Copy a rectangle from the original to the new buffer. Yes, we mean to
        // look at src.width/height for the dest rectangle.
        dstX1 = -source.xOffset * dst.renderScaleFactor
        dstY1 = -source.yOffset * dst.renderScaleFactor
        dstX2 = dstX1 + src.width * dst.renderScaleFactor
        dstY2 = dstY1 + src.height * dst.renderScaleFactor

        scaleFactorX = 1
        if (src.fb_format === dst.fb_format) {
          gpuStats.perFrame.numColorCopies++
          pipeline = framebufferManager_Get2DPipeline(DRAW2D_COPY_COLOR)
        } else {
          // Reinterpret!
          pipeline = framebufferManager_GetReinterpretPipeline(
            src.fb_format,
            dst.fb_format
          )
          scaleFactorX = pipeline.scaleFactorX
          dstX1 = (dstX1 * scaleFactorX) | 0
          dstX2 = (dstX2 * scaleFactorX) | 0
          gpuStats.perFrame.numReinterpretCopies++
        }

        tookActions = true
        dst.convertedFromSeq = -1
        textureCache_InvalidateDepalPasses(dst)
        framebufferManager_BlitUsingRaster(
          src.fbo,
          0,
          0,
          src.width * src.renderScaleFactor,
          src.height * src.renderScaleFactor,
          dst.fbo,
          dstX1,
          dstY1,
          dstX2,
          dstY2,
          false,
          dst.renderScaleFactor,
          pipeline
        )

        if (
          scaleFactorX === 1 &&
          dst.z_address === src.z_address &&
          dst.z_stride === src.z_stride
        ) {
          // We should also copy the depth buffer in this case!
          framebufferManager_BlitFramebufferDepth(src, dst, true)
        }

        if (
          src.fb_format !== dst.fb_format &&
          dst.fb_format !== GE_FORMAT_565
        ) {
          // Rebuilt when a draw first uses it: the rebuild is a draw per stencil
          // bit. Only where the blit wrote.
          scale = dst.renderScaleFactor
          dstX1 = (dstX1 / scale) | 0
          dstY1 = (dstY1 / scale) | 0
          dstX2 = ((dstX2 + scale - 1) / scale) | 0
          dstY2 = ((dstY2 + scale - 1) / scale) | 0
          if (dst.stencilFromAlphaPending) {
            dstX1 = Math.min(dst.stencilPendingX1, dstX1)
            dstY1 = Math.min(dst.stencilPendingY1, dstY1)
            dstX2 = Math.max(dst.stencilPendingX2, dstX2)
            dstY2 = Math.max(dst.stencilPendingY2, dstY2)
          }
          dst.stencilPendingX1 = dstX1
          dst.stencilPendingY1 = dstY1
          dst.stencilPendingX2 = dstX2
          dst.stencilPendingY2 = dstY2
          dst.stencilFromAlphaPending = true
        }
      }
    }

    if (tookActions && fbm_currentRenderVfb && fbm_currentRenderVfb.fbo) {
      glc_BindFramebuffer(fbm_currentRenderVfb.fbo)
    }

    gstate_Dirty(DIRTY_VERTEXSHADER_STATE | DIRTY_FRAGMENTSHADER_STATE)
    textureCache_ForgetLastTexture()
  }

  // JS: float *scaleFactorX is the scaleFactorX of the pipeline.
  function framebufferManager_GetReinterpretPipeline(from, to) {
    var pipeline
    if (from === to) {
      return framebufferManager_Get2DPipeline(DRAW2D_COPY_COLOR)
    }
    pipeline = fbm_reinterpretFromTo[from * 4 + to]
    if (!pipeline) {
      pipeline = fbm_Create2DPipeline(
        fbm_GenerateReinterpretFragmentShader(from, to),
        RASTER_COLOR,
        RASTER_COLOR
      )
      if (IsBufferFormat16Bit(from) && !IsBufferFormat16Bit(to)) {
        // We halve the X coordinates in the destination framebuffer. The shader
        // will collect two pixels worth of input data and merge into one.
        pipeline.scaleFactorX = 0.5
      } else if (!IsBufferFormat16Bit(from) && IsBufferFormat16Bit(to)) {
        // We double the X coordinates in the destination framebuffer. The shader
        // will sample and depending on the X coordinate & 1, use the upper or
        // lower bits.
        pipeline.scaleFactorX = 2
      }
      fbm_reinterpretFromTo[from * 4 + to] = pipeline
    }
    return pipeline
  }

  function framebufferManager_DestroyFramebuf(v) {
    // Notify the texture cache of both the color and depth buffers.
    textureCache_NotifyFramebuffer(v, NOTIFY_FB_DESTROYED)
    if (v.fbo) {
      glc_DeleteFBO(v.fbo)
      v.fbo = null
    }

    // Wipe some pointers
    framebufferManager_DiscardFramebufferCopy()
    if (fbm_currentRenderVfb === v) {
      fbm_currentRenderVfb = null
    }
    if (fbm_displayFramebuf === v) {
      fbm_displayFramebuf = null
    }
    if (fbm_prevDisplayFramebuf === v) {
      fbm_prevDisplayFramebuf = null
    }
    if (fbm_prevPrevDisplayFramebuf === v) {
      fbm_prevPrevDisplayFramebuf = null
    }
    v.readbackShadow = null
  }

  // Returns true if it copied.
  function framebufferManager_BlitFramebufferDepth(src, dst, allowSizeMismatch) {
    // Check that the depth address is even the same before actually blitting.
    var matchingDepthBuffer =
      src.z_address === dst.z_address && src.z_stride !== 0 && dst.z_stride !== 0
    var matchingSize =
      (src.width === dst.width ||
        (src.width === 512 && dst.width === 480) ||
        (src.width === 480 && dst.width === 512)) &&
      src.height === dst.height
    // Copy depth value from the previously bound framebuffer to the current one.
    // These are flip counts, -1 for never.
    var hasNewerDepth =
      src.last_frame_depth_render >= 0 &&
      src.last_frame_depth_render >= dst.last_frame_depth_updated
    var copied
    if (!matchingDepthBuffer || (!matchingSize && !allowSizeMismatch)) {
      return false
    }
    if (!src.fbo || !dst.fbo || !fbm_useBufferedRendering || !hasNewerDepth) {
      // If depth wasn't updated, then we're at least "two degrees" away from the
      // data. This is an optimization: it probably doesn't need to be copied in
      // this case.
      return false
    }

    copied = fbm_CopyDepthRect(
      src.fbo,
      0,
      0,
      dst.fbo,
      0,
      0,
      Math.min(src.renderWidth, dst.renderWidth),
      Math.min(src.renderHeight, dst.renderHeight),
      dst.renderScaleFactor
    )
    if (copied) {
      framebufferManager_RebindFramebuffer()
    }
    return copied
  }

  // Copies a rectangle of depth (in render pixels) between two framebuffers, by
  // whichever means there is.
  // JS: PPSSPP prefers to draw it, where it can. A blit is exact on every GPU.
  function fbm_CopyDepthRect(
    src,
    srcX,
    srcY,
    dst,
    dstX,
    dstY,
    w,
    h,
    scaleFactor
  ) {
    if (!src.hasDepth || !dst.hasDepth) {
      return false
    }
    if (glcaps.webgl2) {
      fbm_BlitRect(
        src,
        srcX,
        srcY,
        srcX + w,
        srcY + h,
        dst,
        dstX,
        dstY,
        dstX + w,
        dstY + h,
        gl.DEPTH_BUFFER_BIT
      )
    } else if (glcaps.fragDepth && glcaps.depthTexture) {
      framebufferManager_BlitUsingRaster(
        src,
        srcX,
        srcY,
        srcX + w,
        srcY + h,
        dst,
        dstX,
        dstY,
        dstX + w,
        dstY + h,
        false,
        scaleFactor,
        framebufferManager_Get2DPipeline(DRAW2D_COPY_DEPTH)
      )
    } else {
      return false
    }
    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
    return true
  }

  // Copies the depth at x in [0, xOffset) to [xOffset, 2 * xOffset), through a
  // temporary buffer.
  function framebufferManager_ShiftDepthForOffsetRendering(vfb, xOffset) {
    var scale = vfb.renderScaleFactor
    var w = Math.min(xOffset, vfb.bufferWidth - xOffset) * scale
    var h = vfb.renderHeight
    var temp
    if (!vfb.fbo || w <= 0) {
      return
    }
    temp = framebufferManager_GetTempFBO(
      TempFBO_DEPTH_SHIFT,
      vfb.renderWidth,
      vfb.renderHeight
    )
    if (!temp) {
      return
    }
    fbm_CopyDepthRect(vfb.fbo, 0, 0, temp, 0, 0, w, h, scale)
    fbm_CopyDepthRect(temp, 0, 0, vfb.fbo, xOffset * scale, 0, w, h, scale)
    gpuStats.perFrame.numDepthCopies++
    framebufferManager_RebindFramebuffer()
    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
  }

  function framebufferManager_NotifyRenderFramebufferCreated(vfb) {
    if (!fbm_useBufferedRendering) {
      // Let's ignore rendering to targets that have not (yet) been displayed.
      gstate_c.skipDrawReason |= SKIPDRAW_NON_DISPLAYED_FB
    }
    textureCache_NotifyFramebuffer(vfb, NOTIFY_FB_CREATED)
    framebufferManager_NotifyRenderFramebufferUpdated(vfb)
  }

  function framebufferManager_NotifyRenderFramebufferUpdated(vfb) {
    if (
      gstate_c.curRTWidth !== vfb.bufferWidth ||
      gstate_c.curRTHeight !== vfb.bufferHeight
    ) {
      gstate_Dirty(DIRTY_FRAMEBUFFER_DIM | DIRTY_VIEWPORTSCISSOR_STATE)
    }
    if (
      gstate_c.curRTRenderWidth !== vfb.renderWidth ||
      gstate_c.curRTRenderHeight !== vfb.renderHeight
    ) {
      gstate_Dirty(DIRTY_PROJMATRIX | DIRTY_FRAMEBUFFER_DIM)
    }
  }

  // Some games will draw to some memory once, and use it as a render-to-texture
  // later. To support this, we save the first frame to memory when we have a safe
  // w/h. Saving each frame would be slow.
  function framebufferManager_DownloadFramebufferOnSwitch(vfb) {
    if (
      vfb &&
      vfb.safeWidth > 0 &&
      vfb.safeHeight > 0 &&
      !(vfb.usageFlags & FB_USAGE_FIRST_FRAME_SAVED) &&
      !vfb.memoryUpdated &&
      !g_CompatFlags.DisableFirstFrameReadback
    ) {
      framebufferManager_ReadFramebufferToMemory(
        vfb,
        0,
        0,
        vfb.safeWidth,
        vfb.safeHeight,
        RASTER_COLOR
      )
      vfb.usageFlags =
        (vfb.usageFlags | FB_USAGE_DOWNLOAD | FB_USAGE_FIRST_FRAME_SAVED) &
        ~FB_USAGE_DOWNLOAD_CLEAR
      vfb.safeWidth = 0
      vfb.safeHeight = 0
    }
  }

  function fbm_ShouldDownloadFramebufferColor(vfb) {
    // The second is the Dangan Ronpa hack.
    return (
      !!g_CompatFlags.ForceEnableGPUReadback ||
      (!!g_CompatFlags.Force04154000Download && vfb.fb_address === 0x04154000)
    )
  }

  function fbm_ShouldDownloadFramebufferDepth(vfb) {
    return (
      !!g_CompatFlags.ReadbackDepth &&
      (vfb.usageFlags & FB_USAGE_RENDER_DEPTH) !== 0 &&
      vfb.width >= 480 &&
      vfb.height >= 272
    )
  }

  function framebufferManager_NotifyRenderFramebufferSwitched(prevVfb, vfb) {
    if (prevVfb) {
      if (
        fbm_ShouldDownloadFramebufferColor(prevVfb) &&
        !prevVfb.memoryUpdated
      ) {
        framebufferManager_ReadFramebufferToMemory(
          prevVfb,
          0,
          0,
          prevVfb.width,
          prevVfb.height,
          RASTER_COLOR
        )
        prevVfb.usageFlags =
          (prevVfb.usageFlags |
            FB_USAGE_DOWNLOAD |
            FB_USAGE_FIRST_FRAME_SAVED) &
          ~FB_USAGE_DOWNLOAD_CLEAR
      } else {
        framebufferManager_DownloadFramebufferOnSwitch(prevVfb)
      }
      if (fbm_ShouldDownloadFramebufferDepth(prevVfb)) {
        framebufferManager_ReadFramebufferToMemory(
          prevVfb,
          0,
          0,
          prevVfb.width,
          prevVfb.height,
          RASTER_DEPTH
        )
      }
    }

    textureCache_ForgetLastTexture()

    if (fbm_useBufferedRendering) {
      if (vfb.fbo) {
        glc_BindFramebuffer(vfb.fbo)
        if (vfb.usageFlags & FB_USAGE_INVALIDATE_DEPTH) {
          vfb.usageFlags &= ~FB_USAGE_INVALIDATE_DEPTH
          glc_Clear(0x100, 0, 0, 0)
          gstate_Dirty(DIRTY_ALL_RENDER_STATE)
        }
      } else if (gl) {
        // This should only happen when creating it failed.
        framebufferManager_ResizeFramebufFBO(vfb, vfb.width, vfb.height, true)
      }
    } else if (vfb.usageFlags & FB_USAGE_DISPLAYED_FRAMEBUFFER) {
      // Let's ignore rendering to targets that have not (yet) been displayed.
      gstate_c.skipDrawReason &= ~SKIPDRAW_NON_DISPLAYED_FB
    } else {
      gstate_c.skipDrawReason |= SKIPDRAW_NON_DISPLAYED_FB
    }
    textureCache_NotifyFramebuffer(vfb, NOTIFY_FB_UPDATED)

    framebufferManager_NotifyRenderFramebufferUpdated(vfb)
  }

  // True if it wrote the rectangle to a framebuffer, so UpdateFromMemory needn't
  // upload the whole one. This is a special case where we have extra information
  // prior to the invalidation, because it's called from sceJpeg, sceMpeg, scePsmf.
  function framebufferManager_PerformWriteFormattedFromMemory(
    addr,
    size,
    stride,
    fmt,
    rectWidth
  ) {
    var vfb = framebufferManager_ResolveVFB(addr, stride, fmt)
    if (!vfb && rectWidth > 0) {
      // Not at the start of a framebuffer, so UpdateFromMemory won't see it.
      framebufferManager_WriteRectFromMemory(addr, size, stride, fmt, rectWidth)
      return true
    }
    if (vfb) {
      // Let's count this as a "render". This will also force us to use the
      // correct format.
      vfb.last_frame_render = gpuStats.totals.numFlips
      vfb.colorBindSeq = fbm_fbBindSeqCount++

      if (vfb.fb_stride < stride) {
        framebufferManager_ResizeFramebufFBO(
          vfb,
          stride,
          Math.floor(size / (BufferFormatBytesPerPixel(fmt) * stride))
        )
        // Resizing may change the viewport/etc.
        gstate_Dirty(DIRTY_VIEWPORTSCISSOR_STATE)
        vfb.fb_stride = stride
        // This might be a bit wider than necessary, but we'll redetect on next
        // render.
        vfb.width = stride
      }
      // With the width known, upload just what was written.
      if (rectWidth > 0 && fbm_useBufferedRendering) {
        framebufferManager_WriteRectFromMemory(
          addr,
          size,
          stride,
          fmt,
          rectWidth
        )
        return true
      }
    }
    return false
  }

  function framebufferManager_WriteRectFromMemory(
    addr,
    size,
    stride,
    fmt,
    rectWidth
  ) {
    var bpp = BufferFormatBytesPerPixel(fmt)
    var byteStride = stride * bpp
    var target = null
    var vfb
    var offset
    var x
    var y
    var w
    var h
    var i
    if (!fbm_useBufferedRendering || byteStride === 0) {
      return
    }
    addr = fbm_CleanAddress(addr)
    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]
      if (
        vfb.fbo &&
        vfb.FbStrideInBytes() === byteStride &&
        addr >= vfb.fb_address &&
        addr < vfb.fb_address + vfb.BufferByteSize(RASTER_COLOR) &&
        (!target || vfb.colorBindSeq > target.colorBindSeq)
      ) {
        target = vfb
      }
    }
    if (!target) {
      return
    }

    offset = addr - target.fb_address
    x = Math.floor((offset % byteStride) / bpp)
    y = Math.floor(offset / byteStride)
    w = Math.min(rectWidth, target.width - x)
    h = Math.min(Math.floor(size / byteStride), target.height - y)
    if (w <= 0 || h <= 0) {
      return
    }

    framebufferManager_FlushBeforeCopy()
    framebufferManager_DrawPixels(
      target,
      x,
      y,
      addr,
      fmt,
      stride,
      w,
      h,
      RASTER_COLOR
    )
    fbm_SetVFBColorUpdated(target, gstate_c.skipDrawReason)
    framebufferManager_RebindFramebuffer()
  }

  function framebufferManager_UpdateFromMemory(addr) {
    var isDisplayBuf
    var vfb
    var fmt
    var i
    addr = fbm_CleanAddress(addr)
    isDisplayBuf =
      addr === framebufferManager_CurrentDisplayFramebufAddr() ||
      addr === framebufferManager_PrevDisplayFramebufAddr()
    if (!Memory_IsValidAddress(fbm_displayFramebufPtr)) {
      return
    }

    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]
      if (vfb.fb_address !== addr) {
        continue
      }
      framebufferManager_FlushBeforeCopy()

      if (fbm_useBufferedRendering && vfb.fbo) {
        fmt = vfb.fb_format
        if (
          vfb.last_frame_render + 1 < gpuStats.totals.numFlips &&
          isDisplayBuf
        ) {
          // If we're not rendering to it, format may be wrong. Use the display's.
          fmt = fbm_displayFormat
        }
        framebufferManager_DrawPixels(
          vfb,
          0,
          0,
          addr,
          fmt,
          vfb.fb_stride,
          vfb.width,
          vfb.height,
          RASTER_COLOR
        )
        fbm_SetVFBColorUpdated(vfb, gstate_c.skipDrawReason)
      } else {
        framebufferManager_DestroyFramebuf(vfb)
        fbm_vfbs.splice(i--, 1)
      }
    }

    framebufferManager_RebindFramebuffer()
    gstate_Dirty(DIRTY_FRAGMENTSHADER_STATE)
  }

  // Draws a rectangle of pixels of the memory at srcAddr. srcStride is in pixels.
  function framebufferManager_DrawPixels(
    vfb,
    dstX,
    dstY,
    srcAddr,
    srcPixelFormat,
    srcStride,
    width,
    height,
    channel
  ) {
    var pixels
    var entry
    var fixed
    var linear
    var pipeline
    if (!gl || (channel === RASTER_DEPTH && !glcaps.fragDepth)) {
      // There's no way to write depth without EXT_frag_depth.
      return
    }
    textureCache_ForgetLastTexture()
    if (vfb && channel === RASTER_COLOR) {
      vfb.convertedFromSeq = -1
      textureCache_InvalidateDepalPasses(vfb)
      if (vfb === fbm_currentRenderVfb) {
        fbm_currentFramebufferCopy = null
      }
    }

    if (!fbm_useBufferedRendering || !vfb) {
      presentation_DrawPixels(
        dstX,
        dstY,
        srcAddr,
        srcPixelFormat,
        srcStride,
        width,
        height
      )
      gstate_Dirty(DIRTY_ALL_RENDER_STATE)
      return
    }
    if (!vfb.fbo) {
      return
    }

    // JS: at the PSP's resolution the pixels go straight to the texture of the
    // framebuffer: no draw, and no other texture.
    if (channel === RASTER_COLOR && vfb.renderScaleFactor === 1) {
      width = Math.min(width, vfb.renderWidth - dstX)
      height = Math.min(height, vfb.renderHeight - dstY)
      if (width > 0 && height > 0 && dstX >= 0 && dstY >= 0) {
        pixels = fbm_ConvertPixels(
          srcAddr,
          srcPixelFormat,
          srcStride,
          width,
          height
        )
        glc_BindTexture(FBM_TEX_UNIT, vfb.fbo.color)
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          dstX,
          dstY,
          width,
          height,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          pixels
        )
        gpuStats.perFrame.numUploads++
      }
      gstate_Dirty(DIRTY_ALL_RENDER_STATE)
      return
    }

    // A fixed framebuffer holds data that's read back.
    fixed = g_CompatFlags.FixedFramebuffer
    linear =
      channel === RASTER_COLOR &&
      !g_CompatFlags.NearestFilteringOnFramebufferCreate &&
      !(fixed && vfb.fb_address === fixed.address)
    if (channel === RASTER_DEPTH) {
      vfb.usageFlags |= FB_USAGE_COLOR_MIXED_DEPTH
    }
    entry = framebufferManager_MakePixelTexture(
      srcAddr,
      srcPixelFormat,
      srcStride,
      width,
      height
    )
    pipeline = framebufferManager_Get2DPipeline(
      channel === RASTER_DEPTH ? DRAW2D_ENCODE_R16_TO_DEPTH : DRAW2D_COPY_COLOR
    )
    glc_BindFramebuffer(vfb.fbo)
    glc_Viewport(0, 0, vfb.renderWidth, vfb.renderHeight)
    fbm_BlitTexture(
      pipeline,
      entry.tex,
      0,
      0,
      1,
      1,
      dstX / vfb.bufferWidth,
      dstY / vfb.bufferHeight,
      (dstX + width) / vfb.bufferWidth,
      (dstY + height) / vfb.bufferHeight,
      linear
    )
    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
  }

  // The part of src a self-texturing draw reads, in fbm_readRect. Returns false
  // for the whole drawn area, when the UVs aren't known.
  var fbm_readRect = null

  function fbm_SelfTextureReadRect(src, flags) {
    var b = gstate_c.vertBounds
    var r
    var texelsPerPixel
    var minU
    var maxU
    r = fbm_readRect = fbm_readRect || new DrawnBounds()
    r.x1 = 0
    r.y1 = 0
    r.x2 = src.drawnWidth
    r.y2 = src.drawnHeight

    // If max is not > min, we probably could not detect it. Skip.
    if (
      (flags & BINDFBCOLOR_MAY_COPY_WITH_UV) !== BINDFBCOLOR_MAY_COPY_WITH_UV ||
      b.maxU <= b.minU
    ) {
      return false
    }
    // One texel more on each side, which bilinear filtering at the edges reads.
    // CLUT8 counts U and the X offset in bytes, several to a pixel.
    texelsPerPixel =
      gstate_getTextureFormat() === GE_TFMT_CLUT8
        ? BufferFormatBytesPerPixel(src.fb_format)
        : 1
    minU = Math.floor(b.minU / texelsPerPixel)
    maxU = Math.floor((b.maxU + texelsPerPixel - 1) / texelsPerPixel)
    r.x1 = Math.max(minU - 1, 0)
    r.y1 = Math.max(b.minV - 1, 0)
    r.x2 = Math.min(maxU + 1, src.drawnWidth)
    r.y2 = Math.min(b.maxV + 1, src.drawnHeight)

    // If we bound a framebuffer, apply the byte offset as pixels to the copy too.
    if (flags & BINDFBCOLOR_APPLY_TEX_OFFSET) {
      minU = (gstate_c.curTextureXOffset / texelsPerPixel) | 0
      r.x1 += minU
      r.x2 += minU
      r.y1 += gstate_c.curTextureYOffset
      r.y2 += gstate_c.curTextureYOffset
    }
    return true
  }

  // The target hasn't changed, but texturing from it should see the latest
  // drawing.
  function framebufferManager_NotifyTexFlush() {
    if (g_CompatFlags.SelfTextureShareCopy) {
      fbm_selfTextureCopyFlushed = true
    } else {
      fbm_currentFramebufferCopy = null
    }
  }

  // Binds the color of a framebuffer to a texture unit, or of a copy of it if it
  // is the one being drawn to. The sampling is up to the caller (glc_SetSampler):
  // it is not known what it was.
  function framebufferManager_BindFramebufferAsColorTexture(
    stage,
    framebuffer,
    flags
  ) {
    var skipCopy = !(flags & BINDFBCOLOR_MAY_COPY)
    var maskRead
    var reuse
    var renderCopy
    var partial

    if (!framebuffer.fbo || !fbm_useBufferedRendering) {
      if (gl) {
        glc_BindTexture(stage, null)
      }
      gstate_c.skipDrawReason |= SKIPDRAW_BAD_FB_TEXTURE
      return false
    }

    // Currently rendering to this framebuffer. Need to make a copy.
    if (!skipCopy && framebuffer === fbm_currentRenderVfb) {
      if (
        fbm_currentFramebufferCopy &&
        (flags & BINDFBCOLOR_UNCACHED) === 0
      ) {
        // The copy stays good until a TEXFLUSH. With SelfTextureCopyTracksDraws,
        // not where it's been drawn over since: the PSP's texture cache only
        // holds a few KB, so a draw reads what was drawn there. Only when the
        // draw's UVs say where it reads. SelfTextureShareCopy also lets the copy
        // outlive a TEXFLUSH.
        reuse = true
        if (g_CompatFlags.SelfTextureCopyTracksDraws) {
          reuse = fbm_SelfTextureReadRect(framebuffer, flags)
            ? !fbm_readRect.Intersects(gstate_c.drawnSinceSelfTextureCopy)
            : !fbm_selfTextureCopyFlushed
        }
        if (reuse) {
          if (g_CompatFlags.SelfTextureShareCopy) {
            // The next draw may read somewhere else.
            gstate_Dirty(DIRTY_TEXTURE_PARAMS)
          }
          glc_BindTexture(stage, fbm_currentFramebufferCopy.color)
          return true
        }
      }
      maskRead = (flags & BINDFBCOLOR_MASK_READ) !== 0
      if (
        maskRead &&
        fbm_maskCopy &&
        fbm_maskCopyVfb === framebuffer &&
        fbm_maskCopyMask === gstate_getColorMask()
      ) {
        glc_BindTexture(stage, fbm_maskCopy.color)
        return true
      }

      // There's a special case we can handle here, where the game is texturing
      // from the same pixels being read, in order to implement a DST*DST blending
      // function, which the PSP can't do. However on the PC we can absolutely do
      // this! Used by Brave Story - New Traveller.
      if (
        g_CompatFlags.DetectDestBlendSquared &&
        gstate_isAlphaBlendEnabled() &&
        gstate_getBlendEq() === GE_BLENDMODE_MUL_AND_ADD &&
        gstate_getBlendFuncA() === GE_SRCBLEND_DSTCOLOR &&
        gstate_getBlendFuncB() === GE_DSTBLEND_FIXB &&
        gstate_getFixB() === 0 &&
        (gstate_getMaterialAmbientRGBA() | 0) === -1
      ) {
        // This is the pure DST*DST case, the SRC color is ignored.
        gstate_c.dstSquared = true
        return true
      }

      renderCopy = framebufferManager_GetTempFBO(
        maskRead ? TempFBO_MASK_COPY : TempFBO_COPY,
        framebuffer.renderWidth,
        framebuffer.renderHeight
      )
      if (renderCopy) {
        partial = framebufferManager_CopyFramebufferForColorTexture(
          renderCopy,
          framebuffer,
          flags
        )
        framebufferManager_RebindFramebuffer()
        glc_BindTexture(stage, renderCopy.color)

        // Only cache the copy if it wasn't a partial copy.
        if (!partial && (flags & BINDFBCOLOR_UNCACHED) === 0) {
          fbm_currentFramebufferCopy = renderCopy
          fbm_selfTextureCopyFlushed = false
          // The draws being flushed are added after they're drawn.
          gstate_c.drawnSinceSelfTextureCopy.Clear()
        }
        if (!partial && maskRead) {
          fbm_maskCopy = renderCopy
          fbm_maskCopyVfb = framebuffer
          fbm_maskCopyMask = gstate_getColorMask()
        }
        gpuStats.perFrame.numCopiesForSelfTex++
        return true
      }
      // Failed to get temp FBO? Weird. WebGL does not draw with the target as a
      // texture.
      glc_BindTexture(stage, null)
      return false
    }
    if (
      framebuffer !== fbm_currentRenderVfb ||
      (flags & BINDFBCOLOR_FORCE_SELF) !== 0
    ) {
      glc_BindTexture(stage, framebuffer.fbo.color)
      return true
    }
    // Here it's an error because for some reason skipCopy is true.
    ERROR_LOG(
      "G3D",
      "Attempting to texture from target (%08x / flags=%d)",
      framebuffer.fb_address,
      flags
    )
    glc_BindTexture(stage, null)
    gstate_c.skipDrawReason |= SKIPDRAW_BAD_FB_TEXTURE
    return false
  }

  // dst is the temporary fbo, of the size of src. Returns whether it only has a
  // part of it.
  function framebufferManager_CopyFramebufferForColorTexture(dst, src, flags) {
    var r
    var x
    var y
    var w
    var h
    if (
      (flags & BINDFBCOLOR_UNCACHED) === 0 &&
      g_CompatFlags.SelfTextureShareCopy
    ) {
      // Later draws can use the copy too, if it has all of the buffer.
      flags &= ~(BINDFBCOLOR_MAY_COPY_WITH_UV & ~BINDFBCOLOR_MAY_COPY)
      // They still have to check that it's good where they read.
      gstate_Dirty(DIRTY_TEXTURE_PARAMS)
    }
    if (fbm_SelfTextureReadRect(src, flags)) {
      // We'll have to reapply these next time since we cropped to UV.
      gstate_Dirty(DIRTY_TEXTURE_PARAMS)
    }
    r = fbm_readRect
    x = r.x1
    y = r.y1
    w = r.x2 - x
    h = r.y2 - y

    if (x < src.drawnWidth && y < src.drawnHeight && w > 0 && h > 0) {
      w = Math.min(w, src.bufferWidth - x)
      h = Math.min(h, src.bufferHeight - y)
      if (w > 0 && h > 0) {
        fbm_CopyColorRect(
          src.fbo,
          x * src.renderScaleFactor,
          y * src.renderScaleFactor,
          dst,
          x * src.renderScaleFactor,
          y * src.renderScaleFactor,
          w * src.renderScaleFactor,
          h * src.renderScaleFactor
        )
        gstate_Dirty(DIRTY_ALL_RENDER_STATE)
      }
      return x !== 0 || y !== 0 || w < src.drawnWidth || h < src.drawnHeight
    }
    return false
  }

  // The table from a 16-bit format to RGBA8 (Common/Data/Convert/ColorConv.cpp).
  function fbm_GetTable(format) {
    var t = fbm_lut[format]
    var i
    var r
    var g
    var b
    var a
    if (t) {
      return t
    }
    t = fbm_lut[format] = new Uint32Array(65536)
    for (i = 0; i < 65536; i++) {
      if (format === GE_FORMAT_4444) {
        r = (i & 15) * 17
        g = ((i >> 4) & 15) * 17
        b = ((i >> 8) & 15) * 17
        a = (i >> 12) * 17
      } else {
        r = i & 31
        r = (r << 3) | (r >> 2)
        if (format === GE_FORMAT_565) {
          g = (i >> 5) & 63
          g = (g << 2) | (g >> 4)
          b = i >> 11
          a = 255
        } else {
          g = (i >> 5) & 31
          g = (g << 3) | (g >> 2)
          b = (i >> 10) & 31
          a = i & 0x8000 ? 255 : 0
        }
        b = (b << 3) | (b >> 2)
      }
      t[i] = (r | (g << 8) | (b << 16) | (a << 24)) >>> 0
    }
    return t
  }

  function fbm_EnsureConvBuf(bytes) {
    if (!fbm_convBuf || fbm_convBuf.length < bytes) {
      fbm_convBuf = new Uint8Array(alignUp(bytes, 65536))
      fbm_convBuf32 = new Uint32Array(fbm_convBuf.buffer)
    }
  }

  // The pixels of the memory as RGBA8, w * h of them, one row after the other. It
  // is a view of the memory when that is already so, and of a shared buffer
  // otherwise. Depth keeps its two bytes in R and G.
  function fbm_ConvertPixels(srcAddr, format, stride, w, h) {
    var o = Memory_Offset(srcAddr)
    var n = 0
    var out
    var table
    var s
    var x
    var y
    if (format === GE_FORMAT_8888 && stride === w) {
      return HEAPU8.subarray(o, o + w * h * 4)
    }
    fbm_EnsureConvBuf(w * h * 4)
    out = fbm_convBuf32
    if (format === GE_FORMAT_8888) {
      for (y = 0; y < h; y++) {
        s = (o >> 2) + y * stride
        for (x = 0; x < w; x++) {
          out[n++] = HEAPU32[s++]
        }
      }
    } else if (format === GE_FORMAT_DEPTH16) {
      for (y = 0; y < h; y++) {
        s = (o >> 1) + y * stride
        for (x = 0; x < w; x++) {
          out[n++] = HEAPU16[s++]
        }
      }
    } else {
      table = fbm_GetTable(format)
      for (y = 0; y < h; y++) {
        s = (o >> 1) + y * stride
        for (x = 0; x < w; x++) {
          out[n++] = table[HEAPU16[s++]]
        }
      }
    }
    return fbm_convBuf.subarray(0, w * h * 4)
  }

  // A texture with those pixels: { tex, w, h }. It is only good until the frame
  // after the next one.
  // JS: PPSSPP hashes the pixels to look for the same ones in its textures. Here
  // the hash would take longer than the upload.
  function framebufferManager_MakePixelTexture(srcAddr, format, stride, w, h) {
    var entry = null
    var pixels = fbm_ConvertPixels(srcAddr, format, stride, w, h)
    var e
    var i
    for (i = 0; i < fbm_drawPixelsCache.length; i++) {
      e = fbm_drawPixelsCache[i]
      if (e.w === w && e.h === h && e.frameNumber < fbm_frameNumber - 3) {
        entry = e
        break
      }
    }
    gpuStats.perFrame.numUploads++
    if (entry) {
      glc_BindTexture(FBM_TEX_UNIT, entry.tex)
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        w,
        h,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels
      )
    } else {
      entry = { tex: gl.createTexture(), w: w, h: h, frameNumber: 0 }
      fbm_drawPixelsCache.push(entry)
      glc_BindTexture(FBM_TEX_UNIT, entry.tex)
      glc_SetSampler(gl.LINEAR, gl.CLAMP_TO_EDGE)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        w,
        h,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels
      )
    }
    entry.frameNumber = fbm_frameNumber
    return entry
  }

  function framebufferManager_DecimateFBOs() {
    var persistent = g_CompatFlags.PersistentFramebuffers
    var frame = gpuStats.totals.numFlips
    var vfb
    var age
    var key
    var i
    framebufferManager_DiscardFramebufferCopy()
    fbm_currentRenderVfb = null

    for (i = 0; i < fbm_fbosToDelete.length; i++) {
      glc_DeleteFBO(fbm_fbosToDelete[i])
    }
    fbm_fbosToDelete.length = 0

    for (i = fbm_recentlyDecimated.length - 1; i >= 0; i--) {
      if (frame - fbm_recentlyDecimated[i].frame > FBO_PERIODIC_AGE) {
        fbm_recentlyDecimated.splice(i, 1)
      }
    }

    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]
      age =
        fbm_frameLastFramebufUsed -
        Math.max(vfb.last_frame_render, vfb.last_frame_used)

      if (
        age === 0 &&
        !vfb.memoryUpdated &&
        fbm_ShouldDownloadFramebufferColor(vfb)
      ) {
        framebufferManager_ReadFramebufferToMemory(
          vfb,
          0,
          0,
          vfb.width,
          vfb.height,
          RASTER_COLOR
        )
        vfb.usageFlags =
          (vfb.usageFlags | FB_USAGE_DOWNLOAD | FB_USAGE_FIRST_FRAME_SAVED) &
          ~FB_USAGE_DOWNLOAD_CLEAR
      }

      // Let's also "decimate" the usageFlags.
      framebufferManager_UpdateFramebufUsage(vfb)

      if (
        vfb !== fbm_displayFramebuf &&
        vfb !== fbm_prevDisplayFramebuf &&
        vfb !== fbm_prevPrevDisplayFramebuf &&
        age > (vfb.periodic ? FBO_PERIODIC_AGE : FBO_OLD_AGE) &&
        !persistent
      ) {
        INFO_LOG(
          "FrameBuf",
          "Decimating FBO for %08x (%dx%d %d), age %d",
          vfb.fb_address,
          vfb.width,
          vfb.height,
          vfb.fb_format,
          age
        )
        fbm_recentlyDecimated.push({
          fb_address: vfb.fb_address,
          fb_stride: vfb.fb_stride,
          fb_format: vfb.fb_format,
          frame: frame,
        })
        framebufferManager_DestroyFramebuf(vfb)
        fbm_vfbs.splice(i--, 1)
      }
    }

    for (key in fbm_tempFBOs) {
      if (fbm_tempFBOs.hasOwnProperty(key)) {
        age = fbm_frameLastFramebufUsed - fbm_tempFBOs[key].last_frame_used
        if (age > FBO_OLD_AGE && !persistent) {
          glc_DeleteFBO(fbm_tempFBOs[key].fbo)
          delete fbm_tempFBOs[key]
        }
      }
    }

    // Do the same for ReadFramebuffersToMemory's VFBs
    for (i = 0; i < fbm_bvfbs.length; i++) {
      vfb = fbm_bvfbs[i]
      age = fbm_frameLastFramebufUsed - vfb.last_frame_render
      if (age > FBO_OLD_AGE && !persistent) {
        framebufferManager_DestroyFramebuf(vfb)
        fbm_bvfbs.splice(i--, 1)
      }
    }

    // And DrawPixels cached textures.
    for (i = 0; i < fbm_drawPixelsCache.length; i++) {
      if (fbm_frameNumber - fbm_drawPixelsCache[i].frameNumber > 10) {
        glc_DeleteTexture(fbm_drawPixelsCache[i].tex)
        fbm_drawPixelsCache.splice(i--, 1)
      }
    }
  }

  // Requires width/height to be set already.
  function framebufferManager_ResizeFramebufFBO(vfb, w, h, force, skipCopy) {
    var old = new VirtualFramebuffer().Assign(vfb)
    var force1x = false
    var copyW
    var copyH

    if (force) {
      vfb.bufferWidth = w
      vfb.bufferHeight = h
    } else {
      if (vfb.bufferWidth >= w && vfb.bufferHeight >= h) {
        return
      }
      // In case it gets thin and wide, don't resize down either side.
      vfb.bufferWidth = Math.max(vfb.bufferWidth, w)
      vfb.bufferHeight = Math.max(vfb.bufferHeight, h)
    }

    if (fbm_bloomHack === 3) {
      // GOW uses 864x272
      force1x =
        vfb.bufferWidth < 480 || vfb.bufferWidth > 800 || vfb.bufferHeight < 272
    }
    if (
      vfb.usageFlags & FB_USAGE_COLOR_MIXED_DEPTH &&
      !g_CompatFlags.ForceLowerResolutionForEffectsOn
    ) {
      force1x = false
    }
    if (g_CompatFlags.Force04154000Download && vfb.fb_address === 0x04154000) {
      force1x = true
    }
    // compat.ini's NativeResolutionFramebuffer, which holds data read back texel
    // by texel.
    if (
      g_CompatFlags.NativeResolutionFramebuffer &&
      vfb.fb_address === g_CompatFlags.NativeResolutionFramebuffer
    ) {
      force1x = true
    }

    vfb.renderScaleFactor = force1x ? 1 : fbm_renderScaleFactor
    vfb.renderWidth = vfb.bufferWidth * vfb.renderScaleFactor
    vfb.renderHeight = vfb.bufferHeight * vfb.renderScaleFactor

    // During hardware rendering, we always render at full color depth even if the
    // game wouldn't on real hardware.
    textureCache_ForgetLastTexture()

    if (!gl || !fbm_useBufferedRendering) {
      if (vfb.fbo) {
        glc_DeleteFBO(vfb.fbo)
        vfb.fbo = null
      }
      if (fbm_useBufferedRendering) {
        // JS: without GL, what comes after creating one.
        framebufferManager_DiscardFramebufferCopy()
        fbm_currentRenderVfb = vfb
      }
      return
    }
    if (
      !old.fbo &&
      vfb.last_frame_failed !== 0 &&
      gpuStats.totals.numFlips - vfb.last_frame_failed < 63
    ) {
      // Don't constantly retry FBOs which failed to create.
      return
    }

    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
    gpuStats.perFrame.numFBOsCreated++

    vfb.fbo = glc_CreateFBO(vfb.renderWidth, vfb.renderHeight, true)
    if (vfb.fbo) {
      glc_BindFramebuffer(vfb.fbo)
      glc_Clear(0x4500, 0, 0, 0)
    }
    if (old.fbo) {
      INFO_LOG(
        "FrameBuf",
        "Resizing FBO for %08x : %dx%d to %dx%d",
        vfb.fb_address,
        old.bufferWidth,
        old.bufferHeight,
        w,
        h
      )
      if (vfb.fbo) {
        copyW = Math.min(old.bufferWidth, vfb.bufferWidth, vfb.width)
        copyH = Math.min(old.bufferHeight, vfb.height, vfb.bufferHeight)
        if (!skipCopy) {
          framebufferManager_BlitFramebuffer(
            vfb,
            0,
            0,
            old,
            0,
            0,
            copyW,
            copyH,
            0,
            RASTER_COLOR
          )
        }
        if (vfb.usageFlags & FB_USAGE_RENDER_DEPTH) {
          framebufferManager_BlitFramebuffer(
            vfb,
            0,
            0,
            old,
            0,
            0,
            copyW,
            copyH,
            0,
            RASTER_DEPTH
          )
        }
        // A color framebuffer from CreateRAMFramebuffer has no depth/stencil
        // buffer to copy from.
        if (
          !skipCopy &&
          vfb.fb_format !== GE_FORMAT_565 &&
          old.fbo.hasDepth &&
          glcaps.webgl2
        ) {
          copyW = Math.min(old.renderWidth, vfb.renderWidth)
          copyH = Math.min(old.renderHeight, vfb.renderHeight)
          fbm_BlitRect(
            old.fbo,
            0,
            0,
            copyW,
            copyH,
            vfb.fbo,
            0,
            0,
            copyW,
            copyH,
            gl.STENCIL_BUFFER_BIT
          )
        }
      }
      fbm_fbosToDelete.push(old.fbo)
      glc_BindFramebuffer(vfb.fbo)
    }
    framebufferManager_DiscardFramebufferCopy()
    fbm_currentRenderVfb = vfb

    if (!vfb.fbo) {
      ERROR_LOG(
        "FrameBuf",
        "Error creating FBO during resize! %dx%d",
        vfb.renderWidth,
        vfb.renderHeight
      )
      vfb.last_frame_failed = gpuStats.totals.numFlips
    }
  }

  // CopyCandidate
  function fbm_CopyCandidate(vfb, y, h) {
    this.vfb = vfb
    this.y = y
    this.h = h
  }

  // Heuristics: lower offsets first, and then the last one bound.
  function fbm_GetBestCopyCandidate(candidates, channel) {
    var best = null
    var c
    var i
    for (i = 0; i < candidates.length; i++) {
      c = candidates[i]
      if (
        !best ||
        c.y < best.y ||
        c.vfb.BindSeq(channel) > best.vfb.BindSeq(channel)
      ) {
        best = c
      }
    }
    return best
  }

  // How many rows are safe to read: the source address, the stride and the height
  // reach us as independent GE registers.
  function fbm_ClampCopyRows(srcAddr, strideInBytes, height) {
    if (height <= 0 || strideInBytes <= 0) {
      return 0
    }
    return Math.min(
      height,
      Math.floor(
        Memory_ValidSize(srcAddr, height * strideInBytes) / strideInBytes
      )
    )
  }

  // This is called from detected memcopies and framebuffer initialization from
  // VRAM. Not block transfers.
  // NOTE: This is very tricky because there's no information about color depth
  // here, so we'll have to make guesses about what underlying framebuffer is the
  // most likely to be the relevant ones.
  function framebufferManager_NotifyFramebufferCopy(
    src,
    dst,
    size,
    flags,
    skipDrawReason
  ) {
    var channel =
      flags & GPUCopyFlag_DEPTH_REQUESTED ? RASTER_DEPTH : RASTER_COLOR
    var srcCandidates = []
    var dstCandidates = []
    var flips = gpuStats.totals.numFlips
    var best
    var dstBuffer = null
    var srcBuffer = null
    var srcY = 0
    var srcH = 0
    var dstY = 0
    var dstH = 0
    var dstW
    var vfb
    var address
    var bufSize
    var byteStride
    var byteWidth
    var offset
    var srcFormat
    var srcStride
    var y
    var h
    var i

    if (size === 0 || !gl) {
      return false
    }

    dst = fbm_CleanAddress(dst)
    src = fbm_CleanAddress(src)

    // First find candidates for the source.
    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]
      if (
        vfb.fb_stride === 0 ||
        flags & (GPUCopyFlag_FORCE_SRC_MATCH_MEM | GPUCopyFlag_MEMSET)
      ) {
        continue
      }
      address = vfb.Address(channel)
      bufSize = vfb.BufferByteSize(channel)
      byteStride = vfb.BufferByteStride(channel)
      byteWidth = vfb.BufferByteWidth(channel)

      // Special path for depth for now.
      if (channel === RASTER_DEPTH) {
        if (src === address && size === bufSize) {
          srcCandidates.push(new fbm_CopyCandidate(vfb, 0, vfb.height))
        } else if (
          address !== 0 &&
          vfb.z_stride !== 0 &&
          src >= address &&
          (src - address) % byteStride === 0 &&
          size % byteStride === 0
        ) {
          // Whole rows within the buffer, like Everybody's Golf 2 reading a
          // portrait's depth.
          y = (src - address) / byteStride
          h = size / byteStride
          if (y + h <= vfb.height) {
            srcCandidates.push(new fbm_CopyCandidate(vfb, y, h))
          }
        }
        continue
      }

      if (
        src >= address &&
        (src + size <= address + bufSize || src === address)
      ) {
        // Heuristic originally from dest below, but just as valid looking for the
        // source. Fixes a misdetection in Brothers in Arms: D-Day, issue #18512.
        if (
          address === dst &&
          ((size === 0x44000 && bufSize === 0x88000) ||
            (size === 0x88000 && bufSize === 0x44000))
        ) {
          continue
        }

        if (
          size > bufSize + 0x1000 &&
          vfb.fb_format !== GE_FORMAT_8888 &&
          vfb.last_frame_render < flips
        ) {
          // Seems likely we are looking at a potential copy of 32-bit pixels (like
          // video) to an old 16-bit buffer, which is very likely simply the wrong
          // target, so skip it. See issue #17740.
          continue
        }

        offset = src - address
        y = Math.floor(offset / byteStride)
        if (
          offset % byteStride === 0 &&
          (size === byteWidth || size % byteStride === 0)
        ) {
          h =
            size === byteWidth ? 1 : Math.min(size / byteStride, vfb.height)
        } else if (offset % byteStride === 0 && size === vfb.fb_stride) {
          // Valkyrie Profile reads 512 bytes at a time, rather than 2048. So,
          // let's whitelist fb_stride also.
          h = 1
        } else if (y === 0 && vfb.usageFlags & FB_USAGE_CLUT) {
          // Okay, last try - it might be a clut.
          h = 1
        } else {
          continue
        }
        srcCandidates.push(new fbm_CopyCandidate(vfb, y, h))
      }
    }

    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]
      if (vfb.fb_stride === 0 || flags & GPUCopyFlag_FORCE_DST_MATCH_MEM) {
        continue
      }
      address = vfb.Address(channel)
      bufSize = vfb.BufferByteSize(channel)
      byteStride = vfb.BufferByteStride(channel)
      byteWidth = vfb.BufferByteWidth(channel)

      // Heuristic to try to prevent potential glitches with video playback.
      if (
        address === dst &&
        ((size === 0x44000 && bufSize === 0x88000) ||
          (size === 0x88000 && bufSize === 0x44000))
      ) {
        // Not likely to be a correct color format copy for this buffer. Ignore it,
        // there will either be RAM that can be displayed from, or another matching
        // buffer with the right format if rendering is going on.
        continue
      }

      // Special path for depth for now.
      if (channel === RASTER_DEPTH) {
        // Let's assume exact matches only for simplicity.
        if (dst === address && size === bufSize) {
          dstCandidates.push(new fbm_CopyCandidate(vfb, 0, vfb.height))
        }
        continue
      }

      if (
        dst >= address &&
        (dst + size <= address + bufSize || dst === address)
      ) {
        offset = dst - address
        if (
          offset % byteStride === 0 &&
          (size <= byteWidth || size % byteStride === 0)
        ) {
          dstCandidates.push(
            new fbm_CopyCandidate(
              vfb,
              offset / byteStride,
              size <= byteWidth ? 1 : Math.min(size / byteStride, vfb.height)
            )
          )
        }
      }
    }

    best = fbm_GetBestCopyCandidate(srcCandidates, channel)
    if (best) {
      srcBuffer = best.vfb
      srcY = best.y
      srcH = best.h
    }
    best = fbm_GetBestCopyCandidate(dstCandidates, channel)
    if (best) {
      dstBuffer = best.vfb
      dstY = best.y
      dstH = best.h
    }

    if (!fbm_useBufferedRendering) {
      // If we're copying into a recently used display buf, it's probably destined
      // for the screen.
      if (
        channel === RASTER_DEPTH ||
        srcBuffer ||
        (dstBuffer !== fbm_displayFramebuf &&
          dstBuffer !== fbm_prevDisplayFramebuf)
      ) {
        return false
      }
    }

    if (
      !dstBuffer &&
      srcBuffer &&
      channel !== RASTER_DEPTH &&
      g_CompatFlags.BlockTransferAllowCreateFB &&
      !(flags & GPUCopyFlag_DISALLOW_CREATE_VFB)
    ) {
      // Note - if we're here, we're in a memcpy, not a block transfer.
      dstBuffer = framebufferManager_CreateRAMFramebuffer(
        dst,
        srcBuffer.width,
        srcBuffer.height,
        srcBuffer.fb_stride,
        srcBuffer.fb_format
      )
      dstY = 0
    }
    if (dstBuffer) {
      dstBuffer.last_frame_used = flips
      if (channel === RASTER_DEPTH && !srcBuffer) {
        dstBuffer.usageFlags |= FB_USAGE_COLOR_MIXED_DEPTH
      }
    }
    if (srcBuffer && channel === RASTER_DEPTH && !dstBuffer) {
      srcBuffer.usageFlags |= FB_USAGE_COLOR_MIXED_DEPTH
    }

    if (dstBuffer && srcBuffer) {
      // An intra-buffer memcpy is not supported.
      if (srcBuffer !== dstBuffer) {
        // Just do the blit!
        framebufferManager_BlitFramebuffer(
          dstBuffer,
          0,
          dstY,
          srcBuffer,
          0,
          srcY,
          srcBuffer.width,
          srcH,
          0,
          channel
        )
        fbm_SetVFBColorUpdated(dstBuffer, skipDrawReason)
        framebufferManager_RebindFramebuffer()
      }
      return false
    }
    if (dstBuffer) {
      if (flags & GPUCopyFlag_MEMSET) {
        gpuStats.perFrame.numClears++
      }
      framebufferManager_FlushBeforeCopy()

      srcFormat =
        channel === RASTER_DEPTH ? GE_FORMAT_DEPTH16 : dstBuffer.fb_format
      srcStride = dstBuffer.Stride(channel)
      dstH = fbm_ClampCopyRows(
        src,
        srcStride * BufferFormatBytesPerPixel(srcFormat),
        dstH
      )
      // A copy of part of a row only covers that part. Drawing the whole width
      // would pull in whatever follows the source.
      dstW = dstBuffer.width
      if (dstH === 1) {
        dstW = Math.min(
          dstW,
          Math.floor(size / BufferFormatBytesPerPixel(srcFormat))
        )
      }
      if (dstH > 0 && dstW > 0) {
        framebufferManager_DrawPixels(
          dstBuffer,
          0,
          dstY,
          src,
          srcFormat,
          srcStride,
          dstW,
          dstH,
          channel
        )
      }
      fbm_SetVFBColorUpdated(dstBuffer, skipDrawReason)
      framebufferManager_RebindFramebuffer()
      // This is a memcpy, let's still copy just in case.
      return false
    }
    if (srcBuffer) {
      framebufferManager_FlushBeforeCopy()
      if (
        srcH !== 0 &&
        srcY + srcH <= srcBuffer.bufferHeight &&
        (!srcBuffer.memoryUpdated || channel === RASTER_DEPTH)
      ) {
        framebufferManager_ReadFramebufferToMemory(
          srcBuffer,
          0,
          srcY,
          srcBuffer.width,
          srcH,
          channel
        )
        gstate_c.textureSyncTimeDomain++
        srcBuffer.usageFlags =
          (srcBuffer.usageFlags | FB_USAGE_DOWNLOAD) & ~FB_USAGE_DOWNLOAD_CLEAR
      }
    }
    return false
  }

  // Dimensions are in bytes, later steps get to convert back into real
  // coordinates as appropriate.
  function BlockTransferRect() {
    this.vfb = null
    this.channel = RASTER_COLOR
    this.x_bytes = 0
    this.y = 0
    this.w_bytes = 0
    this.h = 0
  }

  // This is used when looking for framebuffers for a block transfer. Returns a
  // BlockTransferRect or null.
  // The only known game to block transfer depth buffers is Iron Man, see #16530,
  // so we have a compat flag and pretty limited functionality for that.
  function framebufferManager_FindTransferFramebuffer(
    basePtr,
    stride_pixels,
    x_pixels,
    y,
    w_pixels,
    h,
    bpp,
    destination
  ) {
    var byteStride = stride_pixels * bpp
    var x_bytes = x_pixels * bpp
    var w_bytes = w_pixels * bpp
    var best = null
    var better
    var candidate
    var vfb_byteStride
    var byteOffset
    var memXOffset
    var memYOffset
    var clutFound = false
    var vfb
    var i

    if (!stride_pixels) {
      return null
    }
    basePtr = fbm_CleanAddress(basePtr)

    // We work entirely in bytes when we do the matching, because games don't
    // consistently use bpps that match that of their buffers. Then after matching
    // we try to map the copy to the simplest operation that does what we need.
    for (i = 0; i < fbm_vfbs.length; i++) {
      vfb = fbm_vfbs[i]

      // Two cases so far of games depending on depth copies: Iron Man in issue
      // #16530 (buffer->buffer) and also #17878 where a game does ram->buffer to
      // an auto-swizzling (|0x600000) address, to initialize Z with a pre-rendered
      // depth buffer.
      if (
        g_CompatFlags.BlockTransferDepth &&
        vfb.z_address === basePtr &&
        vfb.BufferByteStride(RASTER_DEPTH) === byteStride
      ) {
        candidate = new BlockTransferRect()
        candidate.vfb = vfb
        candidate.channel = RASTER_DEPTH
        candidate.x_bytes = x_bytes
        candidate.w_bytes = w_bytes
        candidate.y = y
        candidate.h = h
      } else {
        if (
          basePtr < vfb.fb_address ||
          basePtr >= vfb.fb_address + vfb.BufferByteSize(RASTER_COLOR)
        ) {
          continue
        }
        vfb_byteStride = vfb.FbStrideInBytes()
        byteOffset = basePtr - vfb.fb_address
        memXOffset = byteOffset % byteStride
        memYOffset = Math.floor(byteOffset / byteStride)

        // Some games use mismatching bitdepths. But make sure the stride matches.
        // If it doesn't, generally this means we detected the framebuffer with too
        // large a height. Use bufferHeight in case of buffers that resize up and
        // down often per frame (Valkyrie Profile.)

        // If it's outside the vfb by a single pixel, we currently disregard it.
        if (memYOffset + y + h > vfb.bufferHeight) {
          continue
        }

        if (byteOffset === vfb.WidthInBytes() && w_bytes < vfb_byteStride) {
          // Looks like we're in a margin texture of the vfb, which is not the vfb
          // itself. Ignore the match.
          continue
        }

        candidate = new BlockTransferRect()
        candidate.vfb = vfb
        candidate.w_bytes = w_bytes
        candidate.h = h

        if (vfb_byteStride !== byteStride) {
          // Grand Knights History occasionally copies with a mismatching stride
          // but a full line at a time. That's why we multiply by height, not width
          // - this copy is a rectangle with the wrong stride but a line with the
          // correct one. Makes it hard to detect the wrong transfers in e.g. God
          // of War.
          if (
            w_pixels !== stride_pixels ||
            (byteStride * h !== vfb_byteStride &&
              byteStride * h !== vfb.WidthInBytes())
          ) {
            // However, some other games write cluts to framebuffers. Let's catch
            // this and upload. Otherwise reject the match.
            if (!destination || (vfb.usageFlags & FB_USAGE_CLUT) === 0) {
              continue
            }
            candidate.w_bytes = byteStride * h
            h = 1
          } else {
            // This is the Grand Knights History case.
            candidate.w_bytes = byteStride * h
            candidate.h = 1
          }
        }

        candidate.x_bytes = x_bytes + memXOffset
        candidate.y = y + memYOffset
      }

      // Sort candidates by just recency for now, we might add other.
      if (clutFound) {
        continue
      }
      better = !best
      if (!better) {
        if (candidate.channel === best.channel) {
          better =
            candidate.vfb.BindSeq(candidate.channel) >
            best.vfb.BindSeq(candidate.channel)
        } else {
          // Prefer depth over color if the address match is perfect.
          better =
            candidate.channel === RASTER_DEPTH &&
            candidate.vfb.z_address === basePtr
        }
      }
      if (
        candidate.vfb.usageFlags & FB_USAGE_CLUT &&
        candidate.x_bytes === 0 &&
        candidate.y === 0 &&
        destination
      ) {
        // Hack to prioritize copies to clut buffers.
        better = true
        clutFound = true
      }
      if (better) {
        best = candidate
      }
    }
    return best
  }

  function framebufferManager_CreateRAMFramebuffer(
    fbAddress,
    width,
    height,
    stride,
    format
  ) {
    var isDepth = format === GE_FORMAT_DEPTH16
    var vfb = new VirtualFramebuffer()
    var end

    // A target for the destination is missing - so just create one! Make sure this
    // one would be found by the algorithm above so we wouldn't create a new one
    // each frame.
    if (isDepth) {
      vfb.fb_address = 0xffffffff // Invalid address
      vfb.fb_stride = 0
      // marks that if anyone tries to render with depth to this framebuffer, it
      // should be dropped and recreated.
      vfb.z_address = fbAddress
      vfb.z_stride = stride
      vfb.width = width
    } else {
      vfb.fb_address = fbm_CleanAddress(fbAddress) // not necessarily in VRAM!
      vfb.fb_stride = stride
      vfb.width = Math.max(width, stride)
    }
    vfb.height = height
    vfb.newWidth = vfb.width
    vfb.newHeight = vfb.height
    vfb.lastFrameNewSize = gpuStats.totals.numFlips
    vfb.renderScaleFactor =
      g_CompatFlags.NativeResolutionFramebuffer &&
      vfb.fb_address === g_CompatFlags.NativeResolutionFramebuffer
        ? 1
        : fbm_renderScaleFactor
    vfb.renderWidth = vfb.width * vfb.renderScaleFactor
    vfb.renderHeight = vfb.height * vfb.renderScaleFactor
    vfb.bufferWidth = vfb.width
    vfb.bufferHeight = vfb.height
    vfb.fb_format = isDepth ? GE_FORMAT_8888 : format
    vfb.usageFlags = isDepth ? FB_USAGE_RENDER_DEPTH : FB_USAGE_RENDER_COLOR
    if (!isDepth) {
      fbm_SetVFBColorUpdated(vfb, 0)
    }
    textureCache_NotifyFramebuffer(vfb, NOTIFY_FB_CREATED)
    vfb.fbo = glc_CreateFBO(vfb.renderWidth, vfb.renderHeight, isDepth)
    if (vfb.fbo) {
      glc_BindFramebuffer(vfb.fbo)
      glc_Clear(isDepth ? 0x4500 : 0x4000, 0, 0, 0)
      gstate_Dirty(DIRTY_ALL_RENDER_STATE)
      framebufferManager_RebindFramebuffer()
    }
    fbm_vfbs.push(vfb)

    end =
      fbAddress +
      vfb.BufferByteSize(isDepth ? RASTER_DEPTH : RASTER_COLOR)
    if (end > fbm_framebufColorRangeEnd) {
      fbm_framebufColorRangeEnd = end
    }
    return vfb
  }

  // 1:1 pixel size buffers, we resize buffers to these before we read them back.
  function framebufferManager_FindDownloadTempBuffer(vfb, channel) {
    var nvfb = null
    var v
    var i
    for (i = 0; i < fbm_bvfbs.length; i++) {
      v = fbm_bvfbs[i]
      if (
        v.Address(channel) === vfb.Address(channel) &&
        v.Format(channel) === vfb.Format(channel) &&
        v.bufferWidth === vfb.bufferWidth &&
        v.bufferHeight === vfb.bufferHeight
      ) {
        nvfb = v
        if (channel === RASTER_COLOR) {
          v.fb_stride = vfb.fb_stride
        } else {
          v.z_stride = vfb.z_stride
        }
        v.width = vfb.width
        v.height = vfb.height
        break
      }
    }

    // Create a new fbo if none was found for the size
    if (!nvfb) {
      nvfb = new VirtualFramebuffer()
      if (channel === RASTER_COLOR) {
        nvfb.fb_address = vfb.fb_address
        nvfb.fb_stride = vfb.fb_stride
      } else {
        nvfb.z_address = vfb.z_address
        nvfb.z_stride = vfb.z_stride
      }
      nvfb.width = vfb.width
      nvfb.height = vfb.height
      nvfb.renderWidth = vfb.bufferWidth
      nvfb.renderHeight = vfb.bufferHeight
      nvfb.renderScaleFactor = 1 // For readbacks we resize to the original size.
      nvfb.bufferWidth = vfb.bufferWidth
      nvfb.bufferHeight = vfb.bufferHeight
      nvfb.fb_format = vfb.fb_format
      nvfb.drawnWidth = vfb.drawnWidth
      nvfb.drawnHeight = vfb.drawnHeight

      // We always create a color-only framebuffer here - readbacks of depth
      // convert to color while translating the values.
      nvfb.fbo = glc_CreateFBO(nvfb.bufferWidth, nvfb.bufferHeight, false)
      if (!nvfb.fbo) {
        return null
      }
      fbm_bvfbs.push(nvfb)
    }

    nvfb.usageFlags |= FB_USAGE_RENDER_COLOR
    nvfb.last_frame_render = gpuStats.totals.numFlips
    nvfb.dirtyAfterDisplay = true
    return nvfb
  }

  // RGBA8 to a 16-bit format, cutting the low bits.
  function fbm_PackColor(c, format) {
    if (format === GE_FORMAT_565) {
      return ((c >> 3) & 0x1f) | ((c >> 5) & 0x7e0) | ((c >> 8) & 0xf800)
    }
    if (format === GE_FORMAT_5551) {
      return (
        ((c >> 3) & 0x1f) |
        ((c >> 6) & 0x3e0) |
        ((c >> 9) & 0x7c00) |
        ((c >> 16) & 0x8000)
      )
    }
    return (
      ((c >> 4) & 0xf) |
      ((c >> 8) & 0xf0) |
      ((c >> 12) & 0xf00) |
      ((c >> 16) & 0xf000)
    )
  }

  function framebufferManager_ApplyClearToMemory(x1, y1, x2, y2, clearColor) {
    var cur = fbm_currentRenderVfb
    var format = gstate_c.framebufFormat
    var stride = gstate_FrameBufStride()
    var addr = gstate_getFrameBufAddress()
    var heap
    var o
    var y
    if (cur && (cur.usageFlags & FB_USAGE_DOWNLOAD_CLEAR) !== 0) {
      // Already zeroed in memory.
      return
    }
    if (!Memory_IsValidAddress(addr)) {
      return
    }

    o = Memory_Offset(addr)
    if (format === GE_FORMAT_8888) {
      heap = HEAP32
      o = o >> 2
    } else {
      heap = HEAP16
      o = o >> 1
      clearColor = fbm_PackColor(clearColor, format)
    }
    for (y = y1; y < y2; y++) {
      fillArray(heap, clearColor, o + y * stride + x1, o + y * stride + x2)
    }

    // The current content is in memory now, so update the flag.
    if (
      cur &&
      x1 === 0 &&
      y1 === 0 &&
      x2 >= cur.width &&
      y2 >= cur.height
    ) {
      cur.usageFlags |= FB_USAGE_DOWNLOAD_CLEAR
      cur.memoryUpdated = true
    }
  }

  // Returns true if it's sure this is a direct FBO->FBO transfer and it has
  // already handled it. In that case we hardly need to actually copy the bytes in
  // VRAM. If this returns false, a memory copy will happen and
  // NotifyBlockTransferAfter will be called.
  function framebufferManager_NotifyBlockTransferBefore(
    dstBasePtr,
    dstStride,
    dstX,
    dstY,
    srcBasePtr,
    srcStride,
    srcX,
    srcY,
    width,
    height,
    bpp,
    skipDrawReason
  ) {
    var flips = gpuStats.totals.numFlips
    var srcRect
    var dstRect
    var dstDepthSwizzle
    var readbackSmall
    var saveIcon
    var ramFormat
    var buffer_bpp
    var src
    var dst
    var pipeline
    var srcXFactor
    var srcStart
    var safeH
    var scale

    if (!fbm_useBufferedRendering || !gl) {
      return false
    }

    // Skip checking if there's no framebuffers in that area. Make a special
    // exception for obvious transfers to depth buffer, see issue #17878
    dstDepthSwizzle =
      Memory_IsVRAMAddress(dstBasePtr) && (dstBasePtr & 0x600000) === 0x600000
    if (
      !dstDepthSwizzle &&
      !framebufferManager_MayIntersectFramebufferColor(srcBasePtr) &&
      !framebufferManager_MayIntersectFramebufferColor(dstBasePtr)
    ) {
      return false
    }

    // These modify the X/Y/W/H parameters depending on the memory offset of the
    // base pointers from the actual buffers.
    srcRect = framebufferManager_FindTransferFramebuffer(
      srcBasePtr,
      srcStride,
      srcX,
      srcY,
      width,
      height,
      bpp,
      false
    )
    dstRect = framebufferManager_FindTransferFramebuffer(
      dstBasePtr,
      dstStride,
      dstX,
      dstY,
      width,
      height,
      bpp,
      true
    )

    if (
      srcRect &&
      srcRect.channel === RASTER_DEPTH &&
      dstRect &&
      dstRect.channel === RASTER_COLOR &&
      dstRect.vfb.fb_format === GE_FORMAT_8888
    ) {
      // Ignore the found buffer if it's not 16-bit - we create a new more suitable
      // one instead.
      dstRect = null
    }

    // Copying from a framebuffer uses it, as texturing from it does. Otherwise one
    // that's only ever copied from gets decimated.
    if (srcRect) {
      srcRect.vfb.last_frame_used = flips
    }

    // A small copy to RAM is likely read by the CPU, which can't see a buffer we
    // create for it.
    readbackSmall =
      g_CompatFlags.BlockTransferReadbackSmall &&
      !Memory_IsVRAMAddress(dstBasePtr) &&
      width * height <= 64
    // A copy to RAM the size of a save icon (ICON0.PNG) is for the CPU too: Silent
    // Hill: Origins shrinks the screen to it at 04170000 and compresses it to PNG.
    saveIcon =
      !Memory_IsVRAMAddress(dstBasePtr) &&
      (srcBasePtr & 0x041fffff) === 0x04170000 &&
      bpp === 4 &&
      width === 144 &&
      height === 80
    if (
      srcRect &&
      !dstRect &&
      !readbackSmall &&
      !saveIcon &&
      (g_CompatFlags.BlockTransferAllowCreateFB ||
        (g_CompatFlags.IntraVRAMBlockTransferAllowCreateFB &&
          Memory_IsVRAMAddress(srcRect.vfb.fb_address) &&
          Memory_IsVRAMAddress(dstBasePtr)))
    ) {
      dstRect = new BlockTransferRect()
      // Try to guess the appropriate format. We only know the bpp from the block
      // transfer command (16 or 32 bit).
      if (srcRect.channel === RASTER_COLOR) {
        if (bpp === 4) {
          // Only one possibility unless it's doing split pixel tricks (which we
          // could detect through stride maybe).
          ramFormat = GE_FORMAT_8888
        } else if (srcRect.vfb.fb_format !== GE_FORMAT_8888) {
          // We guess that the game will interpret the data the same as it was in
          // the source of the copy. Works in Test Drive Unlimited.
          ramFormat = srcRect.vfb.fb_format
        } else {
          // No info left - just fall back to something. But this is definitely
          // split pixel tricks.
          ramFormat = GE_FORMAT_5551
        }
        dstRect.x_bytes = bpp * dstX
        dstRect.y = dstY
        dstRect.w_bytes = bpp * width
      } else {
        ramFormat = GE_FORMAT_DEPTH16
        dstRect.w_bytes = 2 * width // 2 = depth bpp
        dstRect.channel = RASTER_DEPTH
      }
      dstRect.h = height
      dstRect.vfb = framebufferManager_CreateRAMFramebuffer(
        dstBasePtr,
        dstX + width,
        dstY + height,
        dstStride,
        ramFormat
      )
    }

    if (dstRect) {
      dstRect.vfb.last_frame_used = flips
      // Mark the destination as fresh.
      if (dstRect.channel === RASTER_COLOR) {
        dstRect.vfb.colorBindSeq = fbm_fbBindSeqCount++
      } else {
        dstRect.vfb.depthBindSeq = fbm_fbBindSeqCount++
      }
    }

    if (dstRect && srcRect) {
      if (srcRect.vfb === dstRect.vfb && srcRect.channel === dstRect.channel) {
        // Transfer within the same buffer. This is a simple case because there
        // will be no format conversion or similar shenanigans needed. However, the
        // BPP might still mismatch, but in such a case we can convert the
        // coordinates.
        if (srcX === dstX && srcY === dstY) {
          // Ignore, nothing to do. Tales of Phantasia X does this by accident.
          // Returning true to also skip the memory copy.
          return true
        }

        // We just switch to using the buffer's bpp, since we've already converted
        // the rectangle to byte offsets.
        bpp = BufferFormatBytesPerPixel(srcRect.vfb.Format(srcRect.channel))
        framebufferManager_FlushBeforeCopy()
        framebufferManager_BlitFramebuffer(
          dstRect.vfb,
          dstX,
          dstY,
          srcRect.vfb,
          srcX,
          srcY,
          Math.floor(dstRect.w_bytes / bpp),
          dstRect.h,
          bpp,
          dstRect.channel
        )
        framebufferManager_RebindFramebuffer()
        fbm_SetVFBColorUpdated(dstRect.vfb, skipDrawReason)
        return true // Skip the memory copy.
      }

      // If the formats mismatch badly, we need a resolve. Seen in Silent Hill:
      // Shattered Memories.
      if (
        srcRect.channel === RASTER_COLOR &&
        dstRect.channel === RASTER_COLOR &&
        srcRect.vfb.fb_format !== dstRect.vfb.fb_format
      ) {
        srcRect.vfb = framebufferManager_ResolveFramebufferColorToFormat(
          srcRect.vfb,
          dstRect.vfb.fb_format
        )
      }

      // Straightforward blit between two same-format framebuffers.
      if (
        srcRect.channel === dstRect.channel &&
        srcRect.vfb.Format(srcRect.channel) ===
          dstRect.vfb.Format(dstRect.channel)
      ) {
        // Straight blit will do, but check the bpp, we might need to convert
        // coordinates differently.
        buffer_bpp = BufferFormatBytesPerPixel(
          srcRect.vfb.Format(srcRect.channel)
        )
        framebufferManager_FlushBeforeCopy()
        framebufferManager_BlitFramebuffer(
          dstRect.vfb,
          Math.floor(dstRect.x_bytes / buffer_bpp),
          dstRect.y,
          srcRect.vfb,
          Math.floor(srcRect.x_bytes / buffer_bpp),
          srcRect.y,
          Math.floor(srcRect.w_bytes / buffer_bpp),
          height,
          buffer_bpp,
          srcRect.channel
        )
        framebufferManager_RebindFramebuffer()
        fbm_SetVFBColorUpdated(dstRect.vfb, skipDrawReason)
        return true
      }

      // Getting to the more complex cases. Have not actually seen much of these
      // yet.
      src = srcRect.vfb
      dst = dstRect.vfb
      pipeline = framebufferManager_GetReinterpretPipeline(
        src.fb_format,
        dst.fb_format
      )
      gpuStats.perFrame.numReinterpretCopies++
      framebufferManager_FlushBeforeCopy()
      dst.convertedFromSeq = -1
      textureCache_InvalidateDepalPasses(dst)
      scale = src.renderScaleFactor
      framebufferManager_BlitUsingRaster(
        src.fbo,
        ((srcX * scale) / pipeline.scaleFactorX) | 0,
        srcY * scale,
        (((srcX + width) * scale) / pipeline.scaleFactorX) | 0,
        (srcY + height) * scale,
        dst.fbo,
        dstX * dst.renderScaleFactor,
        dstY * dst.renderScaleFactor,
        (dstX + width) * dst.renderScaleFactor,
        (dstY + height) * dst.renderScaleFactor,
        false,
        dst.renderScaleFactor,
        pipeline
      )
      framebufferManager_RebindFramebuffer()
      fbm_SetVFBColorUpdated(dst, skipDrawReason)
      return true
    }

    if (dstRect) {
      // Handle depth uploads directly here, and let's not bother copying the data.
      // This is compat-flag-gated for now.
      if (dstRect.channel === RASTER_DEPTH) {
        framebufferManager_FlushBeforeCopy()
        srcStart = srcBasePtr + (srcX + srcY * srcStride) * bpp
        safeH = fbm_ClampCopyRows(srcStart, srcStride * bpp, dstRect.h)
        if (safeH > 0) {
          framebufferManager_DrawPixels(
            dstRect.vfb,
            dstX,
            dstY,
            srcStart,
            GE_FORMAT_DEPTH16,
            (srcStride * bpp) / 2,
            Math.floor(dstRect.w_bytes / 2),
            safeH,
            RASTER_DEPTH
          )
        }
        framebufferManager_RebindFramebuffer()
        return true
      }

      // Here we should just draw the pixels into the buffer. Return false to copy
      // the memory first. NotifyBlockTransferAfter will take care of the rest.
      return false
    }
    if (srcRect) {
      if (
        width === 48 &&
        height === 48 &&
        srcY === 224 &&
        srcX === 432 &&
        g_CompatFlags.TacticsOgreEliminateDebugReadback
      ) {
        return false
      }

      framebufferManager_FlushBeforeCopy()
      if (
        !srcRect.vfb.memoryUpdated &&
        srcRect.h > 0 &&
        (srcY === 0 || srcY + srcRect.h <= srcRect.vfb.bufferHeight)
      ) {
        srcXFactor = bpp / BufferFormatBytesPerPixel(srcRect.vfb.fb_format)
        framebufferManager_ReadFramebufferToMemory(
          srcRect.vfb,
          Math.floor(srcX * srcXFactor),
          srcY,
          Math.floor(srcRect.w_bytes * srcXFactor),
          srcRect.h,
          RASTER_COLOR
        )
        gstate_c.textureSyncTimeDomain++
        srcRect.vfb.usageFlags =
          (srcRect.vfb.usageFlags | FB_USAGE_DOWNLOAD) &
          ~FB_USAGE_DOWNLOAD_CLEAR
      }
    }
    return false // Let the bit copy happen
  }

  // This gets called after the memory copy, in case NotifyBlockTransferBefore
  // returned false. Otherwise it doesn't get called.
  function framebufferManager_NotifyBlockTransferAfter(
    dstBasePtr,
    dstStride,
    dstX,
    dstY,
    srcBasePtr,
    srcStride,
    srcX,
    srcY,
    width,
    height,
    bpp,
    skipDrawReason
  ) {
    var addr = fbm_CleanAddress(dstBasePtr)
    var srcRect
    var dstRect
    var vfb
    var renderVfb
    var dstXFactor
    var srcStart
    var w
    var safeH
    if (!gl) {
      return
    }
    // If it's a block transfer direct to the screen, and we're not using buffers,
    // draw immediately. We may still do a partial block draw below if this doesn't
    // pass.
    if (
      !fbm_useBufferedRendering &&
      dstStride >= 480 &&
      width >= 480 &&
      height === 272 &&
      (framebufferManager_PrevDisplayFramebufAddr() === addr ||
        framebufferManager_CurrentDisplayFramebufAddr() === addr) &&
      fbm_IsValidDisplayRange(dstBasePtr, dstStride, fbm_displayFormat)
    ) {
      framebufferManager_FlushBeforeCopy()
      framebufferManager_DrawFramebufferToOutput(
        dstBasePtr,
        dstStride,
        fbm_displayFormat
      )
      return
    }

    if (
      !framebufferManager_MayIntersectFramebufferColor(srcBasePtr) &&
      !framebufferManager_MayIntersectFramebufferColor(dstBasePtr)
    ) {
      return
    }
    srcRect = framebufferManager_FindTransferFramebuffer(
      srcBasePtr,
      srcStride,
      srcX,
      srcY,
      width,
      height,
      bpp,
      false
    )
    dstRect = framebufferManager_FindTransferFramebuffer(
      dstBasePtr,
      dstStride,
      dstX,
      dstY,
      width,
      height,
      bpp,
      true
    )

    // A few games use this INSTEAD of actually drawing the video image to the
    // screen, they just blast it to the backbuffer. Detect this and have the
    // framebuffermanager draw the pixels.
    if (
      !dstRect ||
      srcRect ||
      (!fbm_useBufferedRendering && fbm_currentRenderVfb !== dstRect.vfb)
    ) {
      return
    }

    vfb = dstRect.vfb
    framebufferManager_FlushBeforeCopy()
    srcStart = srcBasePtr + (srcX + srcY * srcStride) * bpp

    dstXFactor = bpp / BufferFormatBytesPerPixel(vfb.fb_format)
    w = Math.floor(dstRect.w_bytes / bpp)
    if (w > vfb.width || dstRect.h > vfb.height) {
      // The buffer isn't big enough, and we have a clear hint of size. Resize.
      // This happens in Valkyrie Profile when uploading video at the ending. Also
      // happens to the CLUT framebuffer in the Burnout Dominator lens flare
      // effect. See #16075. Resizing makes the buffer the current render target,
      // but the game is still drawing to its own, so keep that for the rebind
      // below.
      renderVfb = fbm_currentRenderVfb
      framebufferManager_ResizeFramebufFBO(vfb, w, dstRect.h, false, true)
      fbm_currentRenderVfb = renderVfb
      // Make sure we don't flop back and forth.
      vfb.newWidth = Math.max(w, vfb.width)
      vfb.newHeight = Math.max(dstRect.h, vfb.height)
      vfb.lastFrameNewSize = gpuStats.totals.numFlips
      // Resizing may change the viewport/etc.
      gstate_Dirty(DIRTY_VIEWPORTSCISSOR_STATE)
    }
    safeH = fbm_ClampCopyRows(srcStart, srcStride * bpp, dstRect.h)
    if (safeH > 0) {
      framebufferManager_DrawPixels(
        vfb,
        Math.floor(dstX * dstXFactor),
        dstY,
        srcStart,
        vfb.fb_format,
        Math.floor(srcStride * dstXFactor),
        Math.floor(w * dstXFactor),
        safeH,
        RASTER_COLOR
      )
    }
    fbm_SetVFBColorUpdated(vfb, skipDrawReason)
    framebufferManager_RebindFramebuffer()
  }

  function framebufferManager_SetSafeSize(w, h) {
    var vfb = fbm_currentRenderVfb
    if (vfb) {
      vfb.safeWidth = Math.min(vfb.bufferWidth, Math.max(vfb.safeWidth, w))
      vfb.safeHeight = Math.min(vfb.bufferHeight, Math.max(vfb.safeHeight, h))
    }
  }

  // The canvas changed its size. Every picture looks at it; this shows the last one
  // again, for when the game is paused.
  function framebufferManager_NotifyDisplayResized() {
    if (fbm_useBufferedRendering) {
      presentation_CopyToOutput()
    } else {
      presentation_CopyBackbuffer()
    }
    framebufferManager_RebindFramebuffer()
    gstate_Dirty(DIRTY_ALL)
  }

  // Nothing here keeps a setting, but for the size of the framebuffers:
  // framebufferManager_NotifyRenderResized.
  function framebufferManager_NotifyConfigChanged() {
    gstate_Dirty(DIRTY_VIEWPORTSCISSOR_STATE)
  }

  function framebufferManager_Resized() {
    framebufferManager_NotifyDisplayResized()
  }

  // The internal resolution, or the mode, changed.
  function framebufferManager_NotifyRenderResized() {
    var scaleFactor = presentation_CalculateRenderResolution()
    gstate_c.skipDrawReason &= ~SKIPDRAW_NON_DISPLAYED_FB
    if (
      framebufferManager_UpdateRenderSize(
        480 * scaleFactor,
        272 * scaleFactor,
        scaleFactor
      )
    ) {
      framebufferManager_DestroyAllFBOs()
    }
  }

  function framebufferManager_DestroyAllFBOs() {
    var key
    var i
    framebufferManager_DiscardFramebufferCopy()
    fbm_currentRenderVfb = null
    // Or a new framebuffer at the same address would skip its depth shift.
    fbm_depthShiftedFor = 0
    fbm_lastRenderAddress = 0
    fbm_displayFramebuf = null
    fbm_prevDisplayFramebuf = null
    fbm_prevPrevDisplayFramebuf = null

    for (i = 0; i < fbm_vfbs.length; i++) {
      framebufferManager_DestroyFramebuf(fbm_vfbs[i])
    }
    fbm_vfbs = []
    fbm_recentlyDecimated = []

    for (i = 0; i < fbm_bvfbs.length; i++) {
      framebufferManager_DestroyFramebuf(fbm_bvfbs[i])
    }
    fbm_bvfbs = []

    for (key in fbm_tempFBOs) {
      if (fbm_tempFBOs.hasOwnProperty(key)) {
        glc_DeleteFBO(fbm_tempFBOs[key].fbo)
      }
    }
    fbm_tempFBOs = {}

    for (i = 0; i < fbm_fbosToDelete.length; i++) {
      glc_DeleteFBO(fbm_fbosToDelete[i])
    }
    fbm_fbosToDelete = []

    for (i = 0; i < fbm_drawPixelsCache.length; i++) {
      if (gl) {
        glc_DeleteTexture(fbm_drawPixelsCache[i].tex)
      }
    }
    fbm_drawPixelsCache = []
  }

  // Binds a copy of the current render target's depth, for
  // gstate_c.shaderDepthEqual. The copy is kept until DiscardDepthCopy(), which
  // the caller does when a draw may have changed the depth.
  function framebufferManager_BindDepthCopyAsTexture(stage) {
    var vfb = fbm_currentRenderVfb
    var copy
    if (
      !vfb ||
      !vfb.fbo ||
      !fbm_useBufferedRendering ||
      !glcaps.depthTexture
    ) {
      return false
    }
    if (!fbm_depthCopy || fbm_depthCopyVfb !== vfb) {
      copy = framebufferManager_GetTempFBO(
        TempFBO_DEPTH_COPY,
        vfb.renderWidth,
        vfb.renderHeight
      )
      if (
        !copy ||
        !fbm_CopyDepthRect(
          vfb.fbo,
          0,
          0,
          copy,
          0,
          0,
          vfb.renderWidth,
          vfb.renderHeight,
          vfb.renderScaleFactor
        )
      ) {
        return false
      }
      gpuStats.perFrame.numDepthCopies++
      framebufferManager_RebindFramebuffer()
      fbm_depthCopy = copy
      fbm_depthCopyVfb = vfb
    }
    glc_BindTexture(stage, fbm_depthCopy.depth)
    return true
  }

  function framebufferManager_DiscardDepthCopy() {
    fbm_depthCopy = null
  }

  function framebufferManager_NotifyNewRenderPass() {
    fbm_depthWrittenInPass = false
  }

  function framebufferManager_NotifyDepthWritten() {
    fbm_depthWrittenInPass = true
  }

  function framebufferManager_DepthWrittenInPass() {
    return fbm_depthWrittenInPass
  }

  // Call before a draw to the current render target.
  function framebufferManager_CheckMaskCopy(vfb) {
    // Anything but a draw with the same write mask, without blending or a logic
    // op, can change the bits the copy holds.
    if (
      fbm_maskCopy &&
      (vfb !== fbm_maskCopyVfb ||
        gstate_isModeClear() ||
        gstate_getColorMask() !== fbm_maskCopyMask ||
        gstate_isAlphaBlendEnabled() ||
        (gstate_isLogicOpEnabled() && gstate_getLogicOp() !== GE_LOGIC_COPY))
    ) {
      fbm_maskCopy = null
    }
  }

  function framebufferManager_DiscardFramebufferCopy() {
    fbm_currentFramebufferCopy = null
    fbm_maskCopy = null
    fbm_depthCopy = null
  }

  function framebufferManager_HasSelfTextureCopy() {
    return fbm_currentFramebufferCopy !== null
  }

  // It can change the framebuffer that is bound.
  function framebufferManager_GetTempFBO(reason, w, h) {
    var key = reason * 0x100000000 + w * 0x10000 + h
    var info = fbm_tempFBOs[key]
    var drawTexture
    var fbo
    if (info) {
      info.last_frame_used = gpuStats.totals.numFlips
      return info.fbo
    }
    drawTexture = glc_GetTexture(0)
    fbo = glc_CreateFBO(
      w,
      h,
      reason === TempFBO_STENCIL ||
        reason === TempFBO_DEPTH_SHIFT ||
        reason === TempFBO_DEPTH_COPY
    )
    glc_BindTexture(0, drawTexture)
    if (!fbo) {
      return null
    }
    fbm_tempFBOs[key] = {
      fbo: fbo,
      last_frame_used: gpuStats.totals.numFlips,
    }
    return fbo
  }

  function fbm_CheckUsageFlag(vfb, flag, last_frame) {
    if (
      vfb.usageFlags & flag &&
      fbm_frameLastFramebufUsed - last_frame > FBO_OLD_USAGE_FLAG
    ) {
      vfb.usageFlags &= ~flag
    }
  }

  function framebufferManager_UpdateFramebufUsage(vfb) {
    fbm_CheckUsageFlag(
      vfb,
      FB_USAGE_DISPLAYED_FRAMEBUFFER,
      vfb.last_frame_displayed
    )
    fbm_CheckUsageFlag(vfb, FB_USAGE_TEXTURE, vfb.last_frame_used)
    fbm_CheckUsageFlag(vfb, FB_USAGE_RENDER_COLOR, vfb.last_frame_render)
    fbm_CheckUsageFlag(vfb, FB_USAGE_CLUT, vfb.last_frame_clut)
  }

  // We changed our depth mode, gotta start over.
  function framebufferManager_ClearAllDepthBuffers() {
    var i
    for (i = 0; i < fbm_vfbs.length; i++) {
      fbm_vfbs[i].usageFlags |= FB_USAGE_INVALIDATE_DEPTH
    }
  }

  // Reads a rectangle of the color of an fbo, in the format of the PSP, to dest,
  // a Uint8Array over all of its buffer (HEAPU8), from destOffset on. stride is in
  // pixels.
  function fbm_CopyFramebufferToMemory(
    fbo,
    x,
    y,
    w,
    h,
    format,
    dest,
    destOffset,
    stride
  ) {
    var dest32
    var dest16
    var src
    var o
    var n = 0
    var xp
    var yp
    var c
    fbm_EnsureConvBuf(w * h * 4)
    glc_ReadPixels(fbo, x, y, w, h, fbm_convBuf)
    src = fbm_convBuf32
    if (format === GE_FORMAT_8888) {
      dest32 = dest === HEAPU8 ? HEAPU32 : new Uint32Array(dest.buffer)
      for (yp = 0; yp < h; yp++) {
        o = (destOffset >> 2) + yp * stride
        for (xp = 0; xp < w; xp++) {
          dest32[o++] = src[n++]
        }
      }
      return
    }
    dest16 = dest === HEAPU8 ? HEAPU16 : new Uint16Array(dest.buffer)
    for (yp = 0; yp < h; yp++) {
      o = (destOffset >> 1) + yp * stride
      if (format === GE_FORMAT_565) {
        for (xp = 0; xp < w; xp++) {
          c = src[n++]
          dest16[o++] =
            ((c >> 3) & 0x1f) | ((c >> 5) & 0x7e0) | ((c >> 8) & 0xf800)
        }
      } else {
        for (xp = 0; xp < w; xp++) {
          dest16[o++] = fbm_PackColor(src[n++], format)
        }
      }
    }
  }

  // This reads a channel of a framebuffer into emulated PSP VRAM, taking care of
  // scaling down as needed. With shadow (a Uint8Array), writes there instead, at
  // the same offsets from the buffer's address.
  function framebufferManager_ReadbackFramebuffer(vfb, x, y, w, h, channel, shadow) {
    var nvfb
    var address
    var stride
    var bpp
    var dstByteOffset
    var dstSize
    if (w <= 0 || h <= 0 || !gl) {
      return
    }

    // Note that ReadbackDepthbuffer can stretch on its own while converting data
    // format, so we don't need to downscale in that case.
    if (vfb.renderScaleFactor !== 1 && channel !== RASTER_DEPTH) {
      nvfb = framebufferManager_FindDownloadTempBuffer(vfb, channel)
      if (nvfb) {
        framebufferManager_BlitFramebuffer(
          nvfb,
          x,
          y,
          vfb,
          x,
          y,
          w,
          h,
          0,
          channel
        )
        vfb = nvfb
      }
    }

    address = vfb.Address(channel)
    stride = vfb.Stride(channel)
    bpp = BufferFormatBytesPerPixel(vfb.Format(channel))
    dstByteOffset = (y * stride + x) * bpp
    // Leave the gap between the end of the last line and the full stride.
    dstSize = ((h - 1) * stride + w) * bpp

    if (!shadow && !Memory_IsValidRange(address + dstByteOffset, dstSize)) {
      ERROR_LOG(
        "G3D",
        "ReadbackFramebufferSync would write outside of memory, ignoring"
      )
      return
    }

    // We always need to convert from the framebuffer native format. That's always
    // 8888.
    if (channel === RASTER_DEPTH) {
      framebufferManager_ReadbackDepthbuffer(
        vfb.fbo,
        x * vfb.renderScaleFactor,
        y * vfb.renderScaleFactor,
        w * vfb.renderScaleFactor,
        h * vfb.renderScaleFactor,
        address + dstByteOffset,
        stride,
        w,
        h
      )
    } else {
      fbm_CopyFramebufferToMemory(
        vfb.fbo,
        x,
        y,
        w,
        h,
        vfb.fb_format,
        shadow || HEAPU8,
        shadow ? dstByteOffset : Memory_Offset(address + dstByteOffset),
        stride
      )
    }
    gpuStats.perFrame.numBlockingReadbacks++
  }

  // Reads the rows covering size bytes from the start of the framebuffer at addr.
  // Returns false if there is none.
  function framebufferManager_ReadbackFramebufferRows(addr, size) {
    var vfb = framebufferManager_GetVFBAt(addr)
    var byteStride
    if (!vfb || vfb.fb_stride === 0 || vfb.memoryUpdated) {
      return false
    }
    byteStride = vfb.FbStrideInBytes()
    framebufferManager_ReadFramebufferToMemory(
      vfb,
      0,
      0,
      vfb.width,
      Math.min(Math.floor((size + byteStride - 1) / byteStride), vfb.height),
      RASTER_COLOR
    )
    vfb.usageFlags =
      (vfb.usageFlags | FB_USAGE_DOWNLOAD) & ~FB_USAGE_DOWNLOAD_CLEAR
    gstate_c.textureSyncTimeDomain++
    return true
  }

  function framebufferManager_ReadFramebufferToMemory(vfb, x, y, w, h, channel) {
    var whole
    if (!vfb || !vfb.fbo) {
      return
    }

    // Clamp to bufferWidth. Sometimes block transfers can cause this to hit.
    if (x + w >= vfb.bufferWidth) {
      w = vfb.bufferWidth - x
    }
    if (y + h > vfb.bufferHeight) {
      h = vfb.bufferHeight - y
    }
    whole = x === 0 && y === 0 && w === vfb.width && h === vfb.height
    if (whole) {
      // Mark it as fully downloaded until next render to it.
      if (channel === RASTER_COLOR) {
        vfb.memoryUpdated = true
      }
      vfb.usageFlags |= FB_USAGE_DOWNLOAD
    }

    // Some games read many pieces of a buffer between renders to it (Motorstorm
    // reads about 18 per frame), and each blocking readback waits for the GPU.
    // With ReadbackShadow, read the whole buffer once, and copy the pieces from
    // that. Only the pieces asked for reach PSP memory: the rest of the buffer's
    // range can hold live data.
    if (!whole && channel === RASTER_COLOR && g_CompatFlags.ReadbackShadow) {
      if (vfb.readbackShadowValid && fbm_ReadFromShadow(vfb, x, y, w, h)) {
        return
      }
      vfb.readbackShadow = new Uint8Array(vfb.FbStrideInBytes() * vfb.bufferHeight)
      framebufferManager_ReadbackFramebuffer(
        vfb,
        0,
        0,
        Math.min(vfb.bufferWidth, vfb.fb_stride),
        vfb.bufferHeight,
        channel,
        vfb.readbackShadow
      )
      vfb.readbackShadowValid = true
      vfb.usageFlags |= FB_USAGE_DOWNLOAD
      if (!fbm_ReadFromShadow(vfb, x, y, w, h)) {
        framebufferManager_ReadbackFramebuffer(vfb, x, y, w, h, channel)
      }
    } else {
      framebufferManager_ReadbackFramebuffer(vfb, x, y, w, h, channel)
    }

    textureCache_ForgetLastTexture()
    framebufferManager_RebindFramebuffer()
  }

  // Copies a piece of a color buffer from its readback shadow to PSP memory. False
  // if the shadow doesn't cover it.
  function fbm_ReadFromShadow(vfb, x, y, w, h) {
    var shadow = vfb.readbackShadow
    var bpp = BufferFormatBytesPerPixel(vfb.fb_format)
    var byteStride = vfb.FbStrideInBytes()
    var offset = y * byteStride + x * bpp
    var row
    var o
    if (
      !shadow ||
      w <= 0 ||
      h <= 0 ||
      x < 0 ||
      y < 0 ||
      x + w > Math.min(vfb.bufferWidth, vfb.fb_stride) ||
      y + h > vfb.bufferHeight ||
      shadow.length !== byteStride * vfb.bufferHeight ||
      !Memory_IsValidRange(
        vfb.fb_address + offset,
        (h - 1) * byteStride + w * bpp
      )
    ) {
      return false
    }
    for (row = 0; row < h; row++) {
      o = offset + row * byteStride
      HEAPU8.set(
        shadow.subarray(o, o + w * bpp),
        Memory_Offset(vfb.fb_address) + o
      )
    }
    return true
  }

  // Flush anything not yet drawn before blitting, downloading, or uploading. This
  // might be a stalled list, or unflushed before a block transfer, etc. Only
  // bother if any draws are pending.
  function framebufferManager_FlushBeforeCopy() {
    if (drawEngine_GetNumDrawCalls() > 0) {
      framebufferManager_SetRenderFrameBuffer(
        gstate_IsDirty(DIRTY_FRAMEBUF),
        gstate_c.skipDrawReason
      )
      drawEngine_Flush()
    }
  }

  function framebufferManager_DownloadFramebufferForClut(fb_address, loadBytes) {
    var vfb = framebufferManager_GetVFBAt(fb_address)
    var pixels
    var w
    var h
    if (vfb && vfb.fb_stride !== 0 && vfb.fbo) {
      pixels = Math.floor(loadBytes / BufferFormatBytesPerPixel(vfb.fb_format))
      // The height will be 1 for each stride or part thereof.
      w = Math.min(pixels % vfb.fb_stride, vfb.width)
      h = Math.min(
        Math.floor((pixels + vfb.fb_stride - 1) / vfb.fb_stride),
        vfb.height
      )
      if (w === 0 || h > 1) {
        // Exactly aligned, or more than one row.
        w = Math.min(vfb.fb_stride, vfb.width)
      }

      // We might still have a pending draw to the fb in question, flush if so.
      framebufferManager_FlushBeforeCopy()

      // No need to download if we already have it.
      if (
        w > 0 &&
        h > 0 &&
        !vfb.memoryUpdated &&
        vfb.clutUpdatedBytes < loadBytes
      ) {
        // We intentionally don't try to optimize into a full download here - we
        // don't want to over download. CLUT framebuffers are often incorrectly
        // estimated in size.
        if (w === vfb.width && h === vfb.height) {
          vfb.memoryUpdated = true
        }
        vfb.clutUpdatedBytes = loadBytes

        // This function now handles scaling down internally.
        framebufferManager_ReadbackFramebuffer(vfb, 0, 0, w, h, RASTER_COLOR)

        textureCache_ForgetLastTexture()
        framebufferManager_RebindFramebuffer()
      }
    }
  }

  function framebufferManager_RebindFramebuffer() {
    if (!gl) {
      return
    }
    if (!fbm_useBufferedRendering) {
      presentation_BindBackbuffer()
    } else if (fbm_currentRenderVfb && fbm_currentRenderVfb.fbo) {
      glc_BindFramebuffer(fbm_currentRenderVfb.fbo)
    }
    gstate_Dirty(DIRTY_VERTEXSHADER_STATE | DIRTY_FRAGMENTSHADER_STATE)
  }

  function framebufferManager_DeviceLost() {
    var i
    framebufferManager_DestroyAllFBOs()
    presentation_DeviceLost()
    if (gl) {
      for (i = 0; i < fbm_reinterpretFromTo.length; i++) {
        fbm_ReleasePipeline(fbm_reinterpretFromTo[i])
      }
      for (i = 0; i < fbm_draw2DPipelines.length; i++) {
        fbm_ReleasePipeline(fbm_draw2DPipelines[i])
      }
      fbm_ReleasePipeline(fbm_depthReadbackPipeline)
      if (fbm_samplers) {
        gl.deleteSampler(fbm_samplers[0])
        gl.deleteSampler(fbm_samplers[1])
      }
      stencil_DeviceLost()
    }
    fbm_reinterpretFromTo = []
    fbm_draw2DPipelines = []
    fbm_depthReadbackPipeline = null
    fbm_samplers = null
    fbm_samplerBound = -1
  }

  // The browser gave the context back, with nothing in it. JS: the objects of
  // the old one went with it, and to delete them in this one is a GL error.
  function framebufferManager_DeviceRestore() {
    var i
    for (i = 0; i < fbm_vfbs.length; i++) {
      fbm_vfbs[i].fbo = null
    }
    for (i = 0; i < fbm_bvfbs.length; i++) {
      fbm_bvfbs[i].fbo = null
    }
    fbm_tempFBOs = {}
    fbm_fbosToDelete = []
    fbm_drawPixelsCache = []
    fbm_reinterpretFromTo = []
    fbm_draw2DPipelines = []
    fbm_depthReadbackPipeline = null
    fbm_samplers = null
    presentation_backbuffers[0] = null
    presentation_backbuffers[1] = null
    stencil_writeProgram = null
    framebufferManager_DeviceLost()
    gstate_Dirty(DIRTY_ALL)
  }

  function framebufferManager_BlitFramebuffer(
    dst,
    dstX,
    dstY,
    src,
    srcX,
    srcY,
    w,
    h,
    bpp,
    channel
  ) {
    var srcXFactor
    var dstXFactor
    var srcFbo
    var temp
    var srcX1
    var srcX2
    var srcY1
    var srcY2
    var dstX1
    var dstX2
    var dstY1
    var dstY2
    var n
    if (!dst.fbo || !src.fbo || !fbm_useBufferedRendering) {
      return
    }
    if (channel === RASTER_COLOR) {
      dst.convertedFromSeq = -1
      textureCache_InvalidateDepalPasses(dst)
      if (dst === fbm_currentRenderVfb) {
        fbm_currentFramebufferCopy = null
      }
    }

    // Perform a little bit of clipping first.
    w = Math.min(w, dst.bufferWidth - dstX, src.bufferWidth - srcX)
    h = Math.min(h, dst.bufferHeight - dstY, src.bufferHeight - srcY)
    if (w <= 0 || h <= 0) {
      // The whole rectangle got clipped.
      return
    }

    srcXFactor = src.renderScaleFactor
    n = BufferFormatBytesPerPixel(src.Format(channel))
    if (n !== bpp && bpp !== 0) {
      // If we do this, we're kinda in nonsense territory since the actual formats
      // won't match (unless intentionally blitting black or white).
      srcXFactor = (srcXFactor * bpp) / n
    }
    srcX1 = Math.floor(srcX * srcXFactor)
    srcX2 = Math.floor((srcX + w) * srcXFactor)
    srcY1 = srcY * src.renderScaleFactor
    srcY2 = (srcY + h) * src.renderScaleFactor

    dstXFactor = dst.renderScaleFactor
    n = BufferFormatBytesPerPixel(dst.Format(channel))
    if (n !== bpp && bpp !== 0) {
      dstXFactor = (dstXFactor * bpp) / n
    }
    dstX1 = Math.floor(dstX * dstXFactor)
    dstX2 = Math.floor((dstX + w) * dstXFactor)
    dstY1 = dstY * dst.renderScaleFactor
    dstY2 = (dstY + h) * dst.renderScaleFactor

    if (src === dst && srcX === dstX && srcY === dstY) {
      // Let's just skip a copy where the destination is equal to the source.
      return
    }

    srcFbo = src.fbo
    if (channel === RASTER_DEPTH) {
      if (src === dst) {
        temp = framebufferManager_GetTempFBO(
          TempFBO_DEPTH_SHIFT,
          src.renderWidth,
          src.renderHeight
        )
        if (!temp) {
          return
        }
        fbm_CopyDepthRect(
          srcFbo,
          srcX1,
          srcY1,
          temp,
          srcX1,
          srcY1,
          srcX2 - srcX1,
          srcY2 - srcY1,
          dst.renderScaleFactor
        )
        srcFbo = temp
      }
      if (srcX2 - srcX1 === dstX2 - dstX1 && srcY2 - srcY1 === dstY2 - dstY1) {
        fbm_CopyDepthRect(
          srcFbo,
          srcX1,
          srcY1,
          dst.fbo,
          dstX1,
          dstY1,
          srcX2 - srcX1,
          srcY2 - srcY1,
          dst.renderScaleFactor
        )
      } else if (glcaps.fragDepth && glcaps.depthTexture) {
        framebufferManager_BlitUsingRaster(
          srcFbo,
          srcX1,
          srcY1,
          srcX2,
          srcY2,
          dst.fbo,
          dstX1,
          dstY1,
          dstX2,
          dstY2,
          false,
          dst.renderScaleFactor,
          framebufferManager_Get2DPipeline(DRAW2D_COPY_DEPTH)
        )
      }
      gstate_Dirty(DIRTY_ALL_RENDER_STATE)
      return
    }

    if (src === dst) {
      // WebGL does not copy within a framebuffer.
      temp = framebufferManager_GetTempFBO(
        TempFBO_BLIT,
        src.renderWidth,
        src.renderHeight
      )
      if (!temp) {
        return
      }
      fbm_CopyColorRect(
        srcFbo,
        srcX1,
        srcY1,
        temp,
        srcX1,
        srcY1,
        srcX2 - srcX1,
        srcY2 - srcY1
      )
      srcFbo = temp
    }
    if (srcX2 - srcX1 === dstX2 - dstX1 && srcY2 - srcY1 === dstY2 - dstY1) {
      fbm_CopyColorRect(
        srcFbo,
        srcX1,
        srcY1,
        dst.fbo,
        dstX1,
        dstY1,
        srcX2 - srcX1,
        srcY2 - srcY1
      )
    } else if (glcaps.webgl2) {
      fbm_BlitRect(
        srcFbo,
        srcX1,
        srcY1,
        srcX2,
        srcY2,
        dst.fbo,
        dstX1,
        dstY1,
        dstX2,
        dstY2,
        gl.COLOR_BUFFER_BIT
      )
    } else {
      framebufferManager_BlitUsingRaster(
        srcFbo,
        srcX1,
        srcY1,
        srcX2,
        srcY2,
        dst.fbo,
        dstX1,
        dstY1,
        dstX2,
        dstY2,
        false,
        dst.renderScaleFactor,
        framebufferManager_Get2DPipeline(DRAW2D_COPY_COLOR)
      )
    }
    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
  }

  // Draws a rectangle of a framebuffer on another with a shader. The input is raw
  // pixel coordinates, scale not taken into account. src and dest are of
  // glc_CreateFBO, and can not be the same.
  function framebufferManager_BlitUsingRaster(
    src,
    srcX1,
    srcY1,
    srcX2,
    srcY2,
    dest,
    destX1,
    destY1,
    destX2,
    destY2,
    linearFilter,
    scaleFactor,
    pipeline
  ) {
    var tex
    if (!src || !dest || !pipeline || !pipeline.program) {
      return
    }
    tex = pipeline.readChannel === RASTER_COLOR ? src.color : src.depth
    // We don't filter inputs when writing depth, results will be bad.
    linearFilter = linearFilter && pipeline.writeChannel === RASTER_COLOR

    glc_BindFramebuffer(dest)
    glc_Viewport(0, 0, dest.width, dest.height)
    glc_UseProgram(pipeline.program)
    if (pipeline.uniforms.texSize) {
      gl.uniform2f(pipeline.uniforms.texSize, src.width, src.height)
    }
    if (pipeline.uniforms.scaleFactor) {
      gl.uniform1f(pipeline.uniforms.scaleFactor, scaleFactor)
    }
    fbm_BlitTexture(
      pipeline,
      tex,
      srcX1 / src.width,
      srcY1 / src.height,
      srcX2 / src.width,
      srcY2 / src.height,
      destX1 / dest.width,
      destY1 / dest.height,
      destX2 / dest.width,
      destY2 / dest.height,
      linearFilter
    )
    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
  }

  // If a vfb with the target format exists, resolve it (run
  // CopyToColorFromOverlappingFramebuffers). If it doesn't exist, create it and do
  // the same. Returns the resolved framebuffer.
  function framebufferManager_ResolveFramebufferColorToFormat(src, newFormat) {
    var widthFactor =
      BufferFormatBytesPerPixel(src.fb_format) /
      BufferFormatBytesPerPixel(newFormat)
    var vfb = null
    var width
    var bufferWidth
    var renderVfb
    var copying
    var dest
    var i
    // Look for an identical framebuffer with the new format
    for (i = 0; i < fbm_vfbs.length; i++) {
      dest = fbm_vfbs[i]
      if (
        dest !== src &&
        dest.fb_address === src.fb_address &&
        dest.FbStrideInBytes() === src.FbStrideInBytes() &&
        dest.fb_format === newFormat
      ) {
        vfb = dest
        break
      }
    }

    if (!vfb) {
      // Create a clone!
      vfb = new VirtualFramebuffer().Assign(src)
      vfb.readbackShadow = null
      vfb.readbackShadowValid = false

      // Adjust width by bpp.
      vfb.width = Math.floor(vfb.width * widthFactor)
      vfb.bufferWidth = Math.floor(vfb.bufferWidth * widthFactor)
      vfb.renderWidth = Math.floor(vfb.renderWidth * widthFactor)
      vfb.drawnWidth = Math.floor(vfb.drawnWidth * widthFactor)
      vfb.newWidth = Math.floor(vfb.newWidth * widthFactor)
      vfb.safeWidth = Math.floor(vfb.safeWidth * widthFactor)

      vfb.fb_format = newFormat
      // stride stays the same since it's in pixels.

      vfb.fbo = null
      if (gl && fbm_useBufferedRendering) {
        vfb.fbo = glc_CreateFBO(vfb.renderWidth, vfb.renderHeight, true)
        if (vfb.fbo) {
          glc_BindFramebuffer(vfb.fbo)
          glc_Clear(0x4500, 0, 0, 0)
          gstate_Dirty(DIRTY_ALL_RENDER_STATE)
        }
        framebufferManager_RebindFramebuffer()
      }
      fbm_vfbs.push(vfb)
    } else {
      // One that's already there can be smaller than the source in the new format,
      // and the copy below would keep only part of the source. Nothing past the
      // stride is part of the buffer.
      width = Math.min(Math.floor(src.width * widthFactor), vfb.fb_stride)
      bufferWidth = Math.min(
        Math.floor(src.bufferWidth * widthFactor),
        vfb.fb_stride
      )
      if (vfb.width < width || vfb.height < src.height) {
        vfb.width = Math.max(vfb.width, width)
        vfb.height = Math.max(vfb.height, src.height)
        // The copy below overwrites it. Resizing makes it the render target, but
        // the game is drawing elsewhere.
        renderVfb = fbm_currentRenderVfb
        framebufferManager_ResizeFramebufFBO(
          vfb,
          Math.max(vfb.bufferWidth, bufferWidth),
          Math.max(vfb.bufferHeight, src.bufferHeight),
          false,
          true
        )
        fbm_currentRenderVfb = renderVfb
        framebufferManager_RebindFramebuffer()
        gstate_Dirty(DIRTY_VIEWPORTSCISSOR_STATE)
      }
    }

    // OK, now resolve it so we can texture from it. This will do any necessary
    // reinterprets.
    copying = src.colorBindSeq >= vfb.colorBindSeq
    framebufferManager_CopyToColorFromOverlappingFramebuffers(vfb)
    if (
      copying &&
      IsBufferFormat16Bit(src.fb_format) !== IsBufferFormat16Bit(newFormat)
    ) {
      // Binding src again doesn't need to convert all of it back. Between 16-bit
      // formats we still do: it rounds src, which we keep at 8 bits per channel, to
      // what the PSP would have there.
      vfb.convertedFromSeq = src.colorBindSeq
    }
    // Now we consider the resolved one the latest at the address.
    vfb.colorBindSeq = fbm_fbBindSeqCount++
    return vfb
  }

  // Detects whether we're rendering to the margin. It changes params and
  // fbm_drawingWidth.
  function fbm_ApplyKillzoneFramebufferSplit(params) {
    var margin = false
    var u
    var x
    if (params.scissorRight - params.scissorLeft === 32) {
      // Title screen has this easy case. It also uses non-through verts, so lucky
      // for us that we have this.
      margin = true
    } else if (params.scissorRight !== 480) {
      // Go deep, look at the vertices. Killzone-specific, of course.
      if ((gstate[GE_CMD_VERTEXTYPE] & 0xffffff) === 0x00800102) {
        // through, u16, s16
        u = Memory_Read_U16(gstate_c.vertexAddr)
        x = Memory_Read_U16(gstate_c.vertexAddr + 4)
        // Texturing from surface, writing to margin
        margin = x >= 480 && u < 480
      }
    }

    if (margin) {
      gstate_SetCurRTOffset(-480, 0)
      // Modify the fb_address and z_address too to avoid matching below.
      params.fb_address += 480 * 4
      params.z_address += 480 * 2
      fbm_drawingWidth = 32
    } else {
      gstate_SetCurRTOffset(0, 0)
      fbm_drawingWidth = 480
    }
  }

  // The accessors of the header ------------------------------------------------

  function framebufferManager_PrevDisplayFramebufAddr() {
    return fbm_prevDisplayFramebuf ? fbm_prevDisplayFramebuf.fb_address : 0
  }

  function framebufferManager_CurrentDisplayFramebufAddr() {
    return fbm_displayFramebuf ? fbm_displayFramebuf.fb_address : 0
  }

  function framebufferManager_DisplayFramebufAddr() {
    return fbm_displayFramebufPtr
  }

  function framebufferManager_DisplayFramebufStride() {
    return fbm_displayStride
  }

  function framebufferManager_DisplayFramebufFormat() {
    return fbm_displayFormat
  }

  function framebufferManager_UseBufferedRendering() {
    return fbm_useBufferedRendering
  }

  function framebufferManager_MayIntersectFramebufferColor(start) {
    // Most games only have two framebuffers at the start.
    start = fbm_CleanAddress(start)
    return start < fbm_framebufColorRangeEnd && start >= VRAM_START
  }

  function framebufferManager_GetCurrentRenderVFB() {
    return fbm_currentRenderVfb
  }

  // The list itself: do not change it.
  function framebufferManager_Framebuffers() {
    return fbm_vfbs
  }

  function framebufferManager_NumVFBs() {
    return fbm_vfbs.length
  }

  function framebufferManager_GetRenderWidth() {
    return fbm_currentRenderVfb ? fbm_currentRenderVfb.renderWidth : 480
  }

  function framebufferManager_GetRenderHeight() {
    return fbm_currentRenderVfb ? fbm_currentRenderVfb.renderHeight : 272
  }

  function framebufferManager_GetTargetWidth() {
    return fbm_currentRenderVfb ? fbm_currentRenderVfb.width : 480
  }

  function framebufferManager_GetTargetHeight() {
    return fbm_currentRenderVfb ? fbm_currentRenderVfb.height : 272
  }

  function framebufferManager_GetTargetBufferWidth() {
    return fbm_currentRenderVfb ? fbm_currentRenderVfb.bufferWidth : 480
  }

  function framebufferManager_GetTargetBufferHeight() {
    return fbm_currentRenderVfb ? fbm_currentRenderVfb.bufferHeight : 272
  }

  function framebufferManager_GetTargetStride() {
    return fbm_currentRenderVfb ? fbm_currentRenderVfb.fb_stride : 512
  }

  function framebufferManager_GetTargetFormat() {
    return fbm_currentRenderVfb
      ? fbm_currentRenderVfb.fb_format
      : fbm_displayFormat
  }

  function framebufferManager_SetColorUpdated(skipDrawReason) {
    if (fbm_currentRenderVfb) {
      fbm_SetVFBColorUpdated(fbm_currentRenderVfb, skipDrawReason)
    }
  }

  function fbm_SetVFBColorUpdated(dstBuffer, skipDrawReason) {
    dstBuffer.memoryUpdated = false
    dstBuffer.readbackShadowValid = false
    dstBuffer.clutUpdatedBytes = 0
    dstBuffer.dirtyAfterDisplay = true
    dstBuffer.drawnWidth = dstBuffer.width
    dstBuffer.drawnHeight = dstBuffer.height
    if ((skipDrawReason & SKIPDRAW_SKIPFRAME) === 0) {
      dstBuffer.reallyDirtyAfterDisplay = true
    }
  }

  // Copies of GL --------------------------------------------------------------

  // glBlitFramebuffer, WebGL 2 only: between two framebuffers, never the same one,
  // the nearest pixel. dst stays bound.
  function fbm_BlitRect(src, sx1, sy1, sx2, sy2, dst, dx1, dy1, dx2, dy2, mask) {
    glc_DisableScissor()
    glc_BindFramebuffer(dst)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.fbo)
    gl.blitFramebuffer(
      sx1,
      sy1,
      sx2,
      sy2,
      dx1,
      dy1,
      dx2,
      dy2,
      mask,
      gl.NEAREST
    )
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, dst.fbo)
  }

  // Copies a rectangle of color without changing its size.
  function fbm_CopyColorRect(src, sx, sy, dst, dx, dy, w, h) {
    if (glcaps.webgl2) {
      fbm_BlitRect(
        src,
        sx,
        sy,
        sx + w,
        sy + h,
        dst,
        dx,
        dy,
        dx + w,
        dy + h,
        gl.COLOR_BUFFER_BIT
      )
    } else {
      // JS: WebGL 1 can copy from a framebuffer to a texture: no draw.
      w = Math.min(w, src.width - sx, dst.width - dx)
      h = Math.min(h, src.height - sy, dst.height - dy)
      if (w > 0 && h > 0) {
        glc_BindFramebuffer(src)
        glc_BindTexture(FBM_TEX_UNIT, dst.color)
        gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, dx, dy, sx, sy, w, h)
      }
    }
  }

  // Draw2D --------------------------------------------------------------------

  // Draw2DPipeline: { program, uniforms, readChannel, writeChannel, scaleFactorX }.
  // body is a fragment shader for glc_CompileQuadProgram that samples tex.
  function fbm_Create2DPipeline(body, readChannel, writeChannel) {
    var program = glc_CompileQuadProgram(
      "uniform highp sampler2D tex;\nuniform highp vec2 texSize;\n" +
        "uniform highp float scaleFactor;\nVARYING highp vec2 v_texcoord;\n" +
        body
    )
    var pipeline = {
      program: program,
      uniforms: glc_GetUniforms(program, ["tex", "texSize", "scaleFactor"]),
      readChannel: readChannel,
      writeChannel: writeChannel,
      scaleFactorX: 1,
    }
    if (program) {
      glc_UseProgram(program)
      gl.uniform1i(pipeline.uniforms.tex, FBM_TEX_UNIT)
    }
    return pipeline
  }

  function fbm_ReleasePipeline(pipeline) {
    if (pipeline && pipeline.program) {
      glc_DeleteProgram(pipeline.program)
      pipeline.program = null
    }
  }

  // Binds a texture to the unit of these passes. In WebGL 2 a sampler goes over
  // the parameters of the texture; in WebGL 1 they are changed, and
  // fbm_RestoreSampler puts back those of glc_CreateFBO.
  function fbm_BindPassTexture(tex, linear) {
    glc_BindTexture(FBM_TEX_UNIT, tex)
    if (glcaps.webgl2) {
      if (!fbm_samplers) {
        fbm_samplers = [
          fbm_CreateSampler(gl.NEAREST),
          fbm_CreateSampler(gl.LINEAR),
        ]
        fbm_samplerBound = -1
      }
      linear = linear ? 1 : 0
      if (fbm_samplerBound !== linear) {
        fbm_samplerBound = linear
        gl.bindSampler(FBM_TEX_UNIT, fbm_samplers[linear])
      }
    } else {
      glc_SetSampler(linear ? gl.LINEAR : gl.NEAREST, gl.CLAMP_TO_EDGE)
    }
  }

  function fbm_CreateSampler(filter) {
    var s = gl.createSampler()
    gl.samplerParameteri(s, gl.TEXTURE_MIN_FILTER, filter)
    gl.samplerParameteri(s, gl.TEXTURE_MAG_FILTER, filter)
    gl.samplerParameteri(s, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.samplerParameteri(s, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return s
  }

  function fbm_RestoreSampler(linear) {
    if (!glcaps.webgl2 && !linear) {
      glc_SetSampler(gl.LINEAR, gl.CLAMP_TO_EDGE)
    }
  }

  // Draw2D::Blit: tex from u0, v0 to u1, v1, on a rectangle of the viewport. All
  // the coordinates go from 0 to 1. The framebuffer and the viewport are set.
  function fbm_BlitTexture(
    pipeline,
    tex,
    u0,
    v0,
    u1,
    v1,
    x0,
    y0,
    x1,
    y1,
    linear
  ) {
    var depth = pipeline.writeChannel === RASTER_DEPTH
    if (!pipeline.program) {
      return
    }
    glc_SetPassState()
    if (depth) {
      glc_ColorMask(false, false, false, false)
      glc_SetDepth(true, true, 0x0207) // gl.ALWAYS
    }
    glc_UseProgram(pipeline.program)
    fbm_BindPassTexture(tex, linear)
    glc_DrawQuad(
      x0 * 2 - 1,
      y0 * 2 - 1,
      x1 * 2 - 1,
      y1 * 2 - 1,
      u0,
      v0,
      u1,
      v1
    )
    fbm_RestoreSampler(linear || pipeline.readChannel === RASTER_DEPTH)
  }

  var FBM_565_TO_DEPTH =
    "  highp float depthValue = floor(rgb.x * 31.99) + floor(rgb.y * 63.99) * 32.0 +\n" +
    "    floor(rgb.z * 31.99) * 2048.0;\n" +
    "  FRAGDEPTH = depthValue / 65535.0;\n"

  // Returns null where it needs to write the depth and there is no way.
  function framebufferManager_Get2DPipeline(shader) {
    var pipeline = fbm_draw2DPipelines[shader]
    var body
    var readChannel = RASTER_COLOR
    var writeChannel = RASTER_DEPTH
    if (pipeline) {
      return pipeline
    }
    if (
      !gl ||
      (!glcaps.fragDepth &&
        shader !== DRAW2D_COPY_COLOR &&
        shader !== DRAW2D_COPY_COLOR_RECT2LIN)
    ) {
      return null
    }
    body = "  FRAGCOLOR = vec4(0.0);\n"
    switch (shader) {
      case DRAW2D_COPY_COLOR:
        writeChannel = RASTER_COLOR
        body = "  FRAGCOLOR = TEXTURE2D(tex, v_texcoord);\n"
        break
      case DRAW2D_COPY_COLOR_RECT2LIN:
        writeChannel = RASTER_COLOR
        body =
          "  vec2 tSize = texSize / scaleFactor;\n" +
          "  vec2 pixels = v_texcoord * tSize;\n" +
          "  float u = mod(pixels.x, tSize.x);\n" +
          "  float v = floor(pixels.x / tSize.x);\n" +
          "  FRAGCOLOR = TEXTURE2D(tex, vec2(u, v) / tSize);\n"
        break
      case DRAW2D_COPY_DEPTH:
        readChannel = RASTER_DEPTH
        body += "  FRAGDEPTH = TEXTURE2D(tex, v_texcoord).x;\n"
        break
      case DRAW2D_ENCODE_R16_TO_DEPTH:
        // JS: WebGL has no R16: the two bytes come in R and G.
        body +=
          "  highp vec2 bytes = floor(TEXTURE2D(tex, v_texcoord).xy * 255.0 + 0.5);\n" +
          "  FRAGDEPTH = (bytes.x + bytes.y * 256.0) / 65535.0;\n"
        break
      case DRAW2D_565_TO_DEPTH:
        // Unlike when just copying a depth buffer, here we're generating new depth
        // values so we'll have to apply the scaling.
        body +=
          "  highp vec3 rgb = TEXTURE2D(tex, v_texcoord).xyz;\n" +
          FBM_565_TO_DEPTH
        break
      case DRAW2D_565_TO_DEPTH_DESWIZZLE:
        body +=
          "  highp vec2 coord = v_texcoord * texSize;\n" +
          "  float strip = 4.0 * scaleFactor;\n" +
          "  float in_strip = mod(coord.y, strip);\n" +
          "  coord.y = coord.y - in_strip + strip - in_strip;\n" +
          "  coord /= texSize;\n" +
          "  highp vec3 rgb = TEXTURE2D(tex, coord).xyz;\n" +
          FBM_565_TO_DEPTH
        break
    }
    pipeline = fbm_Create2DPipeline(
      "void main() {\n" + body + "}\n",
      readChannel,
      writeChannel
    )
    fbm_draw2DPipelines[shader] = pipeline
    return pipeline
  }

  // ReinterpretFramebuffer.cpp. A float holds integers up to 16 million, and these
  // go to 65535, so one version without integer operations serves both WebGLs.
  var FBM_PACK = [
    // GE_FORMAT_565
    "float packColor(vec4 val) {\n" +
      "  return floor(val.r * 31.99) + floor(val.g * 63.99) * 32.0 +\n" +
      "    floor(val.b * 31.99) * 2048.0;\n}\n",
    // GE_FORMAT_5551
    "float packColor(vec4 val) {\n" +
      "  float color = floor(val.r * 31.99) + floor(val.g * 31.99) * 32.0 +\n" +
      "    floor(val.b * 31.99) * 1024.0;\n" +
      "  if (val.a >= 0.5) color += 32768.0;\n" +
      "  return color;\n}\n",
    // GE_FORMAT_4444
    "float packColor(vec4 val) {\n" +
      "  return (floor(val.r * 15.99) + floor(val.g * 15.99) * 16.0) +\n" +
      "    (floor(val.b * 15.99) * 256.0 + floor(val.a * 15.99) * 4096.0);\n}\n",
    // GE_FORMAT_8888
    "float packColor(vec2 val) {\n" +
      "  return floor(val.r * 255.99) + floor(val.g * 255.99) * 256.0;\n}\n",
  ]

  var FBM_UNPACK = [
    "vec4 unpackColor(float color) {\n" +
      "  return vec4(mod(floor(color), 32.0) / 31.0,\n" +
      "    mod(floor(color / 32.0), 64.0) / 63.0,\n" +
      "    mod(floor(color / 2048.0), 32.0) / 31.0, 1.0);\n}\n",
    "vec4 unpackColor(float color) {\n" +
      "  return vec4(mod(floor(color), 32.0) / 31.0,\n" +
      "    mod(floor(color / 32.0), 32.0) / 31.0,\n" +
      "    mod(floor(color / 1024.0), 32.0) / 31.0, floor(color / 32768.0));\n}\n",
    "vec4 unpackColor(float color) {\n" +
      "  return vec4(mod(floor(color), 16.0), mod(floor(color / 16.0), 16.0),\n" +
      "    mod(floor(color / 256.0), 16.0), mod(floor(color / 4096.0), 16.0)) / 15.0;\n}\n",
    "vec4 unpackColor(float colorLeft, float colorRight) {\n" +
      "  return vec4(mod(floor(colorLeft), 256.0), mod(floor(colorLeft / 256.0), 256.0),\n" +
      "    mod(floor(colorRight), 256.0), mod(floor(colorRight / 256.0), 256.0)) / 255.0;\n}\n",
  ]

  function fbm_GenerateReinterpretFragmentShader(from, to) {
    var s = FBM_PACK[from] + FBM_UNPACK[to] + "void main() {\n"
    if (IsBufferFormat16Bit(from) && IsBufferFormat16Bit(to)) {
      s +=
        "  FRAGCOLOR = unpackColor(packColor(TEXTURE2D(tex, v_texcoord)));\n"
    } else if (IsBufferFormat16Bit(from)) {
      // 16-to-32-bit (two pixels, draw size is halved). A 32-bit PSP pixel is two
      // 16-bit ones side by side. At a higher render scale, this render pixel is k
      // pixels into its PSP pixel, and takes its halves from the render pixels k
      // into each of the two 16-bit PSP pixels, which keeps the detail within a PSP
      // pixel.
      s +=
        "  float d = floor(v_texcoord.x * texSize.x * 0.5);\n" +
        "  float pspX = floor(d / scaleFactor);\n" +
        "  float k = d - pspX * scaleFactor;\n" +
        "  vec4 valLeft = TEXTURE2D(tex, vec2((2.0 * pspX * scaleFactor + k + 0.5) / texSize.x, v_texcoord.y));\n" +
        "  vec4 valRight = TEXTURE2D(tex, vec2(((2.0 * pspX + 1.0) * scaleFactor + k + 0.5) / texSize.x, v_texcoord.y));\n" +
        "  FRAGCOLOR = unpackColor(packColor(valLeft), packColor(valRight));\n"
    } else {
      // 32-to-16-bit (half of the pixel, draw size is doubled). The 16-bit PSP
      // pixel this render pixel is k pixels into is a half of 32-bit PSP pixel
      // pspX / 2, so read the render pixel k into that one, and pick the half by
      // the PSP pixel (not the render pixel).
      s +=
        "  float d = floor(v_texcoord.x * texSize.x * 2.0);\n" +
        "  float pspX = floor(d / scaleFactor);\n" +
        "  float k = d - pspX * scaleFactor;\n" +
        "  vec4 val = TEXTURE2D(tex, vec2((floor(pspX * 0.5) * scaleFactor + k + 0.5) / texSize.x, v_texcoord.y));\n" +
        "  float u = mod(pspX, 2.0);\n" +
        "  FRAGCOLOR = unpackColor(u == 0.0 ? packColor(val.rg) : packColor(val.ba));\n"
    }
    return s + "}\n"
  }

  // DepthBufferCommon.cpp ------------------------------------------------------

  // Reads w x h of the depth of an fbo to destW x destH values of 16 bits at an
  // address, through a shader that packs them in a color.
  function framebufferManager_ReadbackDepthbuffer(
    fbo,
    x,
    y,
    w,
    h,
    address,
    stride,
    destW,
    destH
  ) {
    var scaleX = destW / w
    var scaleY = destH / h
    var blitW = Math.floor(fbo.width * scaleX)
    var blitH = Math.floor(fbo.height * scaleY)
    var blitFBO
    var n = 0
    var o
    var xp
    var yp
    if (!fbo.depthIsTexture) {
      return false
    }
    if (!fbm_depthReadbackPipeline) {
      fbm_depthReadbackPipeline = fbm_Create2DPipeline(
        "void main() {\n" +
          "  highp float depth = TEXTURE2D(tex, v_texcoord).r;\n" +
          // Depth is stored as z / 65536 (clears as z / 65535), so the PSP's z is
          // the top 16 of 24 bits of depth * 2^24. Clamp just below 1.0 so a
          // cleared 65535 doesn't wrap to 0.
          "  highp float clamped = clamp(depth, 0.0, 16777215.0 / 16777216.0);\n" +
          "  highp vec2 enc = floor(mod(vec2(65536.0, 256.0) * clamped, 256.0)) / 255.0;\n" +
          "  FRAGCOLOR = vec4(enc, 0.0, 1.0);\n" +
          "}\n",
        RASTER_DEPTH,
        RASTER_COLOR
      )
    }
    blitFBO = framebufferManager_GetTempFBO(TempFBO_Z_COPY, blitW, blitH)
    if (!blitFBO || !fbm_depthReadbackPipeline.program) {
      return false
    }
    glc_BindFramebuffer(blitFBO)
    glc_Viewport(0, 0, blitW, blitH)
    fbm_BlitTexture(
      fbm_depthReadbackPipeline,
      fbo.depth,
      0,
      0,
      1,
      1,
      0,
      0,
      1,
      1,
      false
    )
    fbm_EnsureConvBuf(destW * destH * 4)
    glc_ReadPixels(
      blitFBO,
      Math.floor(x * scaleX),
      Math.floor(y * scaleY),
      destW,
      destH,
      fbm_convBuf
    )
    for (yp = 0; yp < destH; yp++) {
      o = (Memory_Offset(address) >> 1) + yp * stride
      for (xp = 0; xp < destW; xp++) {
        HEAPU16[o++] = fbm_convBuf32[n++] & 0xffff
      }
    }
    textureCache_ForgetLastTexture()
    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
    return true
  }
