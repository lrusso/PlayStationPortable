  // GPU/GPUCommon.cpp, GPU/GPUCommonHW.cpp, GPU/GLES/GPU_GLES.cpp, GPU/GPU.cpp:
  // the display lists of the GE: their queue, the loop that runs the commands,
  // signals and interrupts, matrices, draws and block transfers.
  //
  // JS: there is one GPU, so the methods of GPUCommon, GPUCommonHW and GPU_GLES
  // are all gpu_*. Without WebGL (gl === null, in Node) the lists run the same,
  // with their timing, and nothing is drawn. Left out: the debugger, the
  // recorder, the depth raster on the CPU, save states and statistics.
  //
  // An output parameter of the C++ is a global, read right after the call:
  // gpu_runList. Addresses are Numbers, ticks too (Infinity instead of -1).
  var GPU_DISPLAY_LIST_MAX_COUNT = 64
  var GPU_DISPLAY_LIST_STACK = 32
  var GPU_MAX_IMMBUFFER_SIZE = 32
  // How many flips a video range stays known after the last frame written to it.
  var GPU_VIDEO_DECIMATE_AGE = 4

  function DisplayList(id) {
    var i
    this.id = id
    this.startpc = 0
    this.pc = 0
    this.stall = 0
    this.state = PSP_GE_DL_STATE_NONE
    this.signal = PSP_GE_SIGNAL_NONE
    this.subIntrBase = 0
    this.subIntrToken = 0
    // baseAddr: the BASE command word a signal CALL saved, so never 0. A plain
    // CALL stores 0.
    this.stack = []
    for (i = 0; i < GPU_DISPLAY_LIST_STACK; i++) {
      this.stack.push({ pc: 0, offsetAddr: 0, baseAddr: 0 })
    }
    this.stackptr = 0
    this.interrupted = false
    this.waitUntilTicks = 0
    this.interruptsEnabled = false
    this.pendingInterrupt = false
    this.started = false
    this.context = 0
    this.offsetAddr = 0
    this.bboxResult = false
    this.stackAddr = 0
  }

  // The GE keeps CALL return addresses in two registers and skips a CALL beyond
  // that. A signal CALL saves and clears them in the firmware, and its RET
  // restores them.
  DisplayList.prototype.HardwareCallDepth = function () {
    var depth = 0
    var i
    for (i = this.stackptr - 1; i >= 0 && this.stack[i].baseAddr === 0; --i) {
      depth++
    }
    return depth
  }

  // Whether there is a GPU that draws: with WebGL, from GPU_Init to GPU_Shutdown.
  var gpu_active = false
  var gpu_nextListID = 0
  var gpu_dls = []
  var gpu_currentList = null
  var gpu_dlQueue = [] // ids
  var gpu_interruptRunning = false
  var gpu_state = GPUSTATE_RUNNING // gpuState
  var gpu_isbreak = false
  var gpu_drawCompleteTicks = 0
  var gpu_busyTicks = 0
  var gpu_downcount = 0
  var gpu_startingTicks = 0
  var gpu_cycleLastPC = 0
  var gpu_cyclesExecuted = 0
  var gpu_paceListStartTicks = 0
  var gpu_interruptsEnabled = false
  var gpu_displayResized = false
  var gpu_renderResized = false
  var gpu_configChanged = false
  var gpu_curFramebufferDirty = false
  var gpu_copyPrepared = false
  var gpu_lastDraw = DRAW_UNKNOWN
  var gpu_lastPrim = GE_PRIM_INVALID
  var gpu_vertexCost = 0
  var gpu_edramTranslation = 0x400
  var gpu_videos = [] // { addr, size, flips, rowBytes }
  var gpu_runList = false

  // Immediate vertices (TransformedVertex)
  var gpu_immBuffer = []
  var gpu_immCount = 0
  var gpu_immPrim = GE_PRIM_INVALID
  var gpu_immFlags = 0
  var gpu_immFirstSent = false
  var gpu_flushPrimCount = [1, 2, 0, 3, 0, 0, 2, 0]

  // gstate as signed words, which compare faster with those of HEAP32.
  var gpu_cmdmem = new Int32Array(gstate.buffer)

  // The commands: what each one does when it runs. The ones that are not here do
  // nothing but store their word: they are read by others later (TEXSCALEU,
  // TRANSFERSRC...), or do nothing at all.
  // [flags, dirty bits, commands]
  var gpu_commandTable = [
    [
      FLAG_EXECUTE,
      0,
      [
        GE_CMD_OFFSETADDR, GE_CMD_ORIGIN, GE_CMD_JUMP, GE_CMD_CALL, GE_CMD_RET,
        GE_CMD_END, GE_CMD_VADDR, GE_CMD_IADDR, GE_CMD_BJUMP,
        GE_CMD_BOUNDINGBOX, GE_CMD_PRIM, GE_CMD_BEZIER, GE_CMD_SPLINE,
        GE_CMD_TEXFLUSH, GE_CMD_TRANSFERSTART, GE_CMD_WORLDMATRIXNUMBER,
        GE_CMD_WORLDMATRIXDATA, GE_CMD_VIEWMATRIXNUMBER, GE_CMD_VIEWMATRIXDATA,
        GE_CMD_PROJMATRIXNUMBER, GE_CMD_PROJMATRIXDATA, GE_CMD_TGENMATRIXNUMBER,
        GE_CMD_TGENMATRIXDATA, GE_CMD_BONEMATRIXNUMBER, GE_CMD_BONEMATRIXDATA,
        GE_CMD_VAP,
      ],
    ],
    [
      FLAG_EXECUTEONCHANGE,
      0,
      [GE_CMD_VERTEXTYPE],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE | FLAG_EXECUTE,
      0,
      [GE_CMD_LOADCLUT, GE_CMD_TEXSIZE0],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_FRAMEBUF | DIRTY_TEXTURE_PARAMS,
      [GE_CMD_FRAMEBUFPTR],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_FRAMEBUF | DIRTY_TEXTURE_PARAMS | DIRTY_VIEWPORTSCISSOR_STATE,
      [GE_CMD_FRAMEBUFWIDTH, GE_CMD_REGION1],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_FRAMEBUF | DIRTY_TEXTURE_PARAMS | DIRTY_BLEND_STATE |
        DIRTY_DEPTHSTENCIL_STATE | DIRTY_FRAGMENTSHADER_STATE,
      [GE_CMD_FRAMEBUFPIXFORMAT],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      0,
      [
        GE_CMD_ZBUFPTR, GE_CMD_ZBUFWIDTH, GE_CMD_CLUTADDR, GE_CMD_CLUTADDRUPPER,
        GE_CMD_PATCHDIVISION, GE_CMD_PATCHPRIMITIVE, GE_CMD_PATCHCULLENABLE,
        GE_CMD_ANTIALIASENABLE,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_FOGCOLOR,
      [GE_CMD_FOGCOLOR],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_FOGCOEF,
      [GE_CMD_FOG1, GE_CMD_FOG2],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_BLEND_STATE | DIRTY_DEPTHSTENCIL_STATE | DIRTY_RASTER_STATE |
        DIRTY_VIEWPORTSCISSOR_STATE | DIRTY_VERTEXSHADER_STATE |
        DIRTY_FRAGMENTSHADER_STATE,
      [GE_CMD_CLEARMODE],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_VERTEXSHADER_STATE | DIRTY_FRAGMENTSHADER_STATE,
      [
        GE_CMD_TEXTUREMAPENABLE, GE_CMD_LIGHTINGENABLE, GE_CMD_LIGHTMODE,
        GE_CMD_TEXMAPMODE,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_FRAGMENTSHADER_STATE,
      [
        GE_CMD_FOGENABLE, GE_CMD_COLORTEST, GE_CMD_ALPHATESTENABLE,
        GE_CMD_COLORTESTENABLE,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_TEXTURE_PARAMS | DIRTY_FRAGMENTSHADER_STATE,
      [GE_CMD_TEXMODE, GE_CMD_TEXWRAP],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_VERTEXSHADER_STATE,
      [
        GE_CMD_TEXSHADELS, GE_CMD_REVERSENORMAL, GE_CMD_LIGHTENABLE0,
        GE_CMD_LIGHTENABLE1, GE_CMD_LIGHTENABLE2, GE_CMD_LIGHTENABLE3,
        GE_CMD_MATERIALUPDATE, GE_CMD_PATCHFACING,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_VERTEXSHADER_STATE | DIRTY_FRAGMENTSHADER_STATE |
        DIRTY_RASTER_STATE,
      [GE_CMD_SHADEMODE, GE_CMD_DEPTHCLIPENABLE],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_FRAGMENTSHADER_STATE | DIRTY_TEX_ALPHA_MUL,
      [GE_CMD_TEXFUNC],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_ALPHACOLORMASK | DIRTY_FRAGMENTSHADER_STATE,
      [GE_CMD_COLORTESTMASK],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_VERTEXSHADER_STATE | DIRTY_LIGHT0,
      [GE_CMD_LIGHTTYPE0],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_VERTEXSHADER_STATE | DIRTY_LIGHT1,
      [GE_CMD_LIGHTTYPE1],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_VERTEXSHADER_STATE | DIRTY_LIGHT2,
      [GE_CMD_LIGHTTYPE2],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_VERTEXSHADER_STATE | DIRTY_LIGHT3,
      [GE_CMD_LIGHTTYPE3],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_TEXTURE_PARAMS,
      [
        GE_CMD_TEXFILTER, GE_CMD_TEXSIZE1, GE_CMD_TEXSIZE2, GE_CMD_TEXSIZE3,
        GE_CMD_TEXSIZE4, GE_CMD_TEXSIZE5, GE_CMD_TEXSIZE6, GE_CMD_TEXSIZE7,
        GE_CMD_TEXLODSLOPE, GE_CMD_TEXADDR1, GE_CMD_TEXADDR2, GE_CMD_TEXADDR3,
        GE_CMD_TEXADDR4, GE_CMD_TEXADDR5, GE_CMD_TEXADDR6, GE_CMD_TEXADDR7,
        GE_CMD_TEXBUFWIDTH1, GE_CMD_TEXBUFWIDTH2, GE_CMD_TEXBUFWIDTH3,
        GE_CMD_TEXBUFWIDTH4, GE_CMD_TEXBUFWIDTH5, GE_CMD_TEXBUFWIDTH6,
        GE_CMD_TEXBUFWIDTH7,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_ALPHACOLORREF | DIRTY_ALPHACOLORMASK | DIRTY_FRAGMENTSHADER_STATE,
      [GE_CMD_ALPHATEST],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_ALPHACOLORREF | DIRTY_FRAGMENTSHADER_STATE,
      [GE_CMD_COLORREF],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_TEXENV,
      [GE_CMD_TEXENVCOLOR],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_RASTER_STATE,
      [GE_CMD_CULL, GE_CMD_CULLFACEENABLE, GE_CMD_DITHERENABLE],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_BLEND_STATE | DIRTY_DEPTHSTENCIL_STATE |
        DIRTY_FRAGMENTSHADER_STATE,
      [GE_CMD_STENCILOP, GE_CMD_STENCILTESTENABLE],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_STENCILREPLACEVALUE | DIRTY_BLEND_STATE | DIRTY_DEPTHSTENCIL_STATE,
      [GE_CMD_STENCILTEST],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_BLEND_STATE | DIRTY_FRAGMENTSHADER_STATE,
      [
        GE_CMD_ALPHABLENDENABLE, GE_CMD_BLENDMODE, GE_CMD_BLENDFIXEDA,
        GE_CMD_BLENDFIXEDB, GE_CMD_LOGICOP, GE_CMD_LOGICOPENABLE,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_BLEND_STATE | DIRTY_FRAGMENTSHADER_STATE |
        DIRTY_DEPTHSTENCIL_STATE | DIRTY_COLORWRITEMASK,
      [GE_CMD_MASKRGB, GE_CMD_MASKALPHA],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_DEPTHSTENCIL_STATE | DIRTY_FRAGMENTSHADER_STATE,
      [GE_CMD_ZTEST, GE_CMD_ZTESTENABLE, GE_CMD_ZWRITEDISABLE],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_TEXTURE_IMAGE,
      [GE_CMD_TEXFORMAT, GE_CMD_TEXADDR0, GE_CMD_TEXBUFWIDTH0],
    ],
    [
      FLAG_EXECUTEONCHANGE,
      DIRTY_TEXTURE_PARAMS,
      [GE_CMD_TEXLEVEL],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_TEXTURE_PARAMS | DIRTY_DEPAL,
      [GE_CMD_CLUTFORMAT],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE | FLAG_EXECUTEONCHANGE,
      0,
      [
        GE_CMD_MORPHWEIGHT0, GE_CMD_MORPHWEIGHT1, GE_CMD_MORPHWEIGHT2,
        GE_CMD_MORPHWEIGHT3, GE_CMD_MORPHWEIGHT4, GE_CMD_MORPHWEIGHT5,
        GE_CMD_MORPHWEIGHT6, GE_CMD_MORPHWEIGHT7,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_RASTER_OFFSET,
      [GE_CMD_OFFSETX, GE_CMD_OFFSETY],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_FRAMEBUF | DIRTY_TEXTURE_PARAMS | DIRTY_CULL_MATRIX |
        DIRTY_VIEWPORT_UNIFORMS | DIRTY_VIEWPORTSCISSOR_STATE,
      [GE_CMD_VIEWPORTXSCALE, GE_CMD_VIEWPORTYSCALE],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_FRAMEBUF | DIRTY_TEXTURE_PARAMS | DIRTY_CULL_MATRIX |
        DIRTY_VIEWPORT_UNIFORMS,
      [
        GE_CMD_VIEWPORTXCENTER, GE_CMD_VIEWPORTYCENTER, GE_CMD_VIEWPORTZSCALE,
        GE_CMD_VIEWPORTZCENTER,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_RASTER_STATE | DIRTY_RASTER_OFFSET | DIRTY_VERTEXSHADER_STATE |
        DIRTY_FRAGMENTSHADER_STATE,
      [GE_CMD_MINZ, GE_CMD_MAXZ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_FRAMEBUF | DIRTY_TEXTURE_PARAMS | DIRTY_CULL_MATRIX |
        DIRTY_VIEWPORTSCISSOR_STATE,
      [GE_CMD_REGION2, GE_CMD_SCISSOR1, GE_CMD_SCISSOR2],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_AMBIENT,
      [GE_CMD_AMBIENTCOLOR, GE_CMD_AMBIENTALPHA],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_MATDIFFUSE,
      [GE_CMD_MATERIALDIFFUSE],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_MATEMISSIVE,
      [GE_CMD_MATERIALEMISSIVE],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_MATAMBIENTALPHA,
      [GE_CMD_MATERIALAMBIENT, GE_CMD_MATERIALALPHA],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_MATSPECULAR,
      [GE_CMD_MATERIALSPECULAR, GE_CMD_MATERIALSPECULARCOEF],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_LIGHT0,
      [
        GE_CMD_LX0, GE_CMD_LY0, GE_CMD_LZ0, GE_CMD_LDX0, GE_CMD_LDY0,
        GE_CMD_LDZ0, GE_CMD_LKA0, GE_CMD_LKB0, GE_CMD_LKC0, GE_CMD_LKS0,
        GE_CMD_LKO0, GE_CMD_LAC0, GE_CMD_LDC0, GE_CMD_LSC0,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_LIGHT1,
      [
        GE_CMD_LX1, GE_CMD_LY1, GE_CMD_LZ1, GE_CMD_LDX1, GE_CMD_LDY1,
        GE_CMD_LDZ1, GE_CMD_LKA1, GE_CMD_LKB1, GE_CMD_LKC1, GE_CMD_LKS1,
        GE_CMD_LKO1, GE_CMD_LAC1, GE_CMD_LDC1, GE_CMD_LSC1,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_LIGHT2,
      [
        GE_CMD_LX2, GE_CMD_LY2, GE_CMD_LZ2, GE_CMD_LDX2, GE_CMD_LDY2,
        GE_CMD_LDZ2, GE_CMD_LKA2, GE_CMD_LKB2, GE_CMD_LKC2, GE_CMD_LKS2,
        GE_CMD_LKO2, GE_CMD_LAC2, GE_CMD_LDC2, GE_CMD_LSC2,
      ],
    ],
    [
      FLAG_FLUSHBEFOREONCHANGE,
      DIRTY_LIGHT3,
      [
        GE_CMD_LX3, GE_CMD_LY3, GE_CMD_LZ3, GE_CMD_LDX3, GE_CMD_LDY3,
        GE_CMD_LDZ3, GE_CMD_LKA3, GE_CMD_LKB3, GE_CMD_LKC3, GE_CMD_LKS3,
        GE_CMD_LKO3, GE_CMD_LAC3, GE_CMD_LDC3, GE_CMD_LSC3,
      ],
    ],
  ]
  var gpu_cmdFlags = new Uint8Array(256)
  var gpu_cmdDirty = new Int32Array(256)

  function gpu_BuildCmdInfo() {
    var i
    var j
    var row
    fillArray(gpu_cmdFlags, 0)
    fillArray(gpu_cmdDirty, 0)
    for (i = 0; i < gpu_commandTable.length; i++) {
      row = gpu_commandTable[i]
      for (j = 0; j < row[2].length; j++) {
        gpu_cmdFlags[row[2][j]] = row[0]
        gpu_cmdDirty[row[2][j]] = row[1]
      }
    }
  }

  function gpu_UpdateCmdInfo() {
    var remove = DIRTY_LIGHT_CONTROL
    var add = DIRTY_VERTEXSHADER_STATE
    var i
    // Reconfigure for light ubershader or not.
    if (gstate_Use(GPU_USE_LIGHT_UBERSHADER)) {
      remove = DIRTY_VERTEXSHADER_STATE
      add = DIRTY_LIGHT_CONTROL
    }
    for (i = 0; i < 4; i++) {
      gpu_cmdDirty[GE_CMD_LIGHTENABLE0 + i] &= ~remove
      gpu_cmdDirty[GE_CMD_LIGHTENABLE0 + i] |= add
      gpu_cmdDirty[GE_CMD_LIGHTTYPE0 + i] &= ~remove
      gpu_cmdDirty[GE_CMD_LIGHTTYPE0 + i] |= add
    }
    gpu_cmdDirty[GE_CMD_MATERIALUPDATE] &= ~remove
    gpu_cmdDirty[GE_CMD_MATERIALUPDATE] |= add
  }

  // The start and the end -----------------------------------------------------

  // GPU_Init, and the constructors of GPUCommon, GPUCommonHW and GPU_GLES.
  function GPU_Init() {
    var i
    gpu_dls = []
    for (i = 0; i < GPU_DISPLAY_LIST_MAX_COUNT; i++) {
      gpu_dls.push(new DisplayList(i))
    }
    gpu_immBuffer = []
    for (i = 0; i < GPU_MAX_IMMBUFFER_SIZE; i++) {
      gpu_immBuffer.push({
        x: 0,
        y: 0,
        z: 0,
        pos_w: 0,
        u: 0,
        v: 0,
        uv_w: 0,
        fog: 0,
        color0_32: 0,
        color1_32: 0,
      })
    }
    gpu_immCount = 0
    gpu_immPrim = GE_PRIM_INVALID
    gpu_immFirstSent = false
    gpu_lastDraw = DRAW_UNKNOWN
    gpu_lastPrim = GE_PRIM_INVALID
    gpu_vertexCost = 0
    gpu_edramTranslation = 0x400
    gpu_curFramebufferDirty = false
    gpu_copyPrepared = false
    gpu_state = GPUSTATE_RUNNING
    gstate_Reset()
    gstate_c_Reset()
    gpuStats_Reset()
    gpu_BuildCmdInfo()
    gpu_ResetQueue()
    gpu_ResetMatrices()
    gstate_Dirty(DIRTY_ALL)
    gstate_SetUseFlags(gpu_CheckGPUFeatures())
    gstate_c.useFlagsChanged = false
    gpu_UpdateCmdInfo()
    if (gl) {
      shaderManager_Init()
      framebufferManager_Init()
      textureCache_Init()
      drawEngine_Init()
      textureCache_NotifyConfigChanged()
      gpu_active = true
      glc_OnLost(gpu_DeviceLost)
      glc_OnRestore(gpu_DeviceRestore)
    } else {
      drawEngine_Init()
    }
    return true
  }

  function GPU_Shutdown() {
    if (gpu_active) {
      framebufferManager_Shutdown()
      drawEngine_Shutdown()
      textureCache_Shutdown()
      shaderManager_Shutdown()
      gpu_active = false
    }
    gstate_SetUseFlags(0)
    gpu_currentList = null
    gpu_dlQueue = []
    gpu_videos = []
  }

  function gpu_CheckGPUFeatures() {
    var features = 0
    var compat = g_CompatFlags
    if (!gl) {
      return 0
    }
    if (glcaps.anisotropy > 0 && g_Config.iAnisotropyLevel > 0) {
      features |= GPU_USE_ANISOTROPY
    }
    if (glcaps.dualSource) {
      features |= GPU_USE_DUALSOURCE_BLEND
    }
    if (glcaps.minMaxBlend) {
      features |= GPU_USE_BLEND_MINMAX
    }
    // The next three are the critical features that let us correctly emulate PSP
    // behavior without fallbacks.
    if (glcaps.clipDistance) {
      features |= GPU_USE_CLIP_DISTANCE
    }
    if (glcaps.cullDistance) {
      features |= GPU_USE_CULL_DISTANCE
    }
    if (glcaps.highpFragment) {
      features |= GPU_USE_FULL_PRECISION_IN_FRAGMENT
      if (compat.ScreenLinearColors) {
        features |= GPU_USE_SCREEN_LINEAR_COLOR
      }
    }
    if (glcaps.fragDepth) {
      features |= GPU_USE_FRAGMENT_DEPTH_WRITE
    }
    if (glcaps.depthClamp) {
      features |= GPU_USE_DEPTH_CLAMP
    }
    if (glcaps.depthTexture) {
      features |= GPU_USE_DEPTH_TEXTURE
    }
    if (glcaps.webgl2) {
      features |= GPU_USE_SAMPLER_LOD_CONTROL
    }
    // JS: the samplers of WebGL have no bias in any version, but the shaders do.
    // PPSSPP has it in neither place on GLES 2.
    features |= GPU_USE_SHADER_LOD_BIAS
    if (!g_Config.bSkipBufferEffects) {
      features |= GPU_USE_SHADER_BLENDING
    }
    if (glcaps.bitwiseOps) {
      features |= GPU_USE_LIGHT_UBERSHADER
    } else {
      features |= GPU_USE_FRAGMENT_TEST_CACHE
    }
    if (compat.ClearToRAM) {
      features |= GPU_USE_CLEAR_RAM_HACK
    }
    if (!compat.DisableRangeCulling) {
      features |= GPU_USE_VS_RANGE_CULLING
    }
    if (!(features & GPU_USE_CLIP_DISTANCE)) {
      // Hardware depth clamp turns off clipping at the near plane too, which the
      // vertex shader can then only do with a clip plane. The fragment shader
      // fallback keeps it.
      features &= ~GPU_USE_DEPTH_CLAMP
    }
    features |= GPU_USE_16BIT_FORMATS
    // CheckGPUFeaturesLate
    if (compat.PixelDepthRounding && glcaps.webgl2) {
      // Use fragment rounding on where available otherwise.
      features |= GPU_ROUND_FRAGMENT_DEPTH_TO_16BIT
    } else if (compat.PixelDepthRounding || compat.VertexDepthRounding) {
      features |= GPU_ROUND_DEPTH_TO_16BIT
    }
    if (g_Config.bSkipBufferEffects) {
      features |= GPU_USE_NONBUFFERED_FLIP
    }
    return features
  }

  function gpu_CheckConfigChanged() {
    if (gpu_configChanged) {
      textureCache_ClearNextFrame()
      gstate_SetUseFlags(gpu_CheckGPUFeatures())
      drawEngine_NotifyConfigChanged()
      textureCache_NotifyConfigChanged()
      framebufferManager_NotifyConfigChanged()
      gpu_configChanged = false
    }
  }

  function gpu_CheckDisplayResized() {
    if (gpu_displayResized) {
      framebufferManager_NotifyDisplayResized()
      gpu_displayResized = false
    }
  }

  function gpu_CheckRenderResized() {
    if (gpu_renderResized) {
      framebufferManager_NotifyRenderResized()
      gpu_renderResized = false
    }
  }

  function gpu_NotifyConfigChanged() {
    gpu_configChanged = true
  }

  function gpu_NotifyRenderResized() {
    gpu_renderResized = true
  }

  function gpu_NotifyDisplayResized() {
    gpu_displayResized = true
  }

  function gpu_Flush() {
    if (gl !== null && drawEngine_HasQueuedDraws()) {
      drawEngine_Flush()
    }
  }

  // GPUCommon::BeginHostFrame and GPU_GLES::BeginHostFrame
  function gpu_BeginHostFrame() {
    gpuStats_ResetFrame()
    gpu_ReapplyGfxState()
    // TODO: Assume config may have changed - maybe move to resize.
    gstate_Dirty(DIRTY_ALL)
    if (!gl) {
      return
    }
    gpu_UpdateCmdInfo()
    gpu_CheckConfigChanged()
    gpu_CheckDisplayResized()
    // Skip Buffer Effects only takes effect on a render resize.
    if (framebufferManager_UseBufferedRendering() === g_Config.bSkipBufferEffects) {
      gpu_renderResized = true
    }
    gpu_CheckRenderResized()
    drawEngine_BeginFrame()
    textureCache_StartFrame()
    framebufferManager_BeginFrame()
    if (gstate_c.useFlagsChanged) {
      // This most likely means that saw equal depth changed.
      WARN_LOG("G3D", "Shader use flags changed, clearing all shaders")
      shaderManager_ClearShaders()
      framebufferManager_ClearAllDepthBuffers()
      gstate_c.useFlagsChanged = false
    }
  }

  function gpu_EndHostFrame() {
    if (gl) {
      drawEngine_EndFrame()
    }
  }

  function gpu_ResetQueue() {
    var i
    var dl
    for (i = 0; i < GPU_DISPLAY_LIST_MAX_COUNT; ++i) {
      dl = gpu_dls[i]
      dl.startpc = 0
      dl.pc = 0
      dl.stall = 0
      dl.state = PSP_GE_DL_STATE_NONE
      dl.signal = PSP_GE_SIGNAL_NONE
      dl.stackptr = 0
      dl.interrupted = false
      dl.waitUntilTicks = 0
      dl.interruptsEnabled = false
      dl.pendingInterrupt = false
      dl.started = false
      dl.context = 0
      dl.offsetAddr = 0
      dl.bboxResult = false
      dl.stackAddr = 0
    }
    // This is what sceKernelLoadExec gets, and whatever the old executable still
    // had queued goes with it.
    gpu_dlQueue = []
    gpu_nextListID = 0
    gpu_currentList = null
    gpu_interruptRunning = false
    gpu_isbreak = false
    gpu_drawCompleteTicks = 0
    gpu_busyTicks = 0
    gpu_interruptsEnabled = true
    gpu_videos = []
  }

  function gpu_Reinitialize() {
    gpu_ResetQueue()
    // The GE driver starts over as well, and the first thing it does is run a
    // list that sets every register to zero, and all the matrices.
    gstate_Reset()
    gstate_c.offsetAddr = 0
    gstate_c.vertexAddr = 0
    gstate_c.indexAddr = 0
    gpu_ResetMatrices()
    gstate_Dirty(DIRTY_ALL)
    if (gpu_active) {
      textureCache_Clear(true)
      framebufferManager_DestroyAllFBOs()
    }
  }

  // Timing --------------------------------------------------------------------

  function gpu_EstimatePerVertexCost() {
    // This is all pure guesswork. GTA wants a low value to run smooth, GoW wants
    // a high value (otherwise it thinks things went too fast and starts doing all
    // the work over again).
    var cost = 20
    var morphCount
    var i
    if (gstate[0x17] & 1) {
      cost += 10
      for (i = 0; i < 4; i++) {
        if (gstate[0x18 + i] & 1) {
          cost += 7
        }
      }
    }
    if (gstate_getUVGenMode() !== GE_TEXMAP_TEXTURE_COORDS) {
      cost += 20
    }
    morphCount = gstate_getNumMorphWeights()
    if (morphCount > 1) {
      cost += 5 * morphCount
    }
    return cost
  }

  // The blit rates were measured with nothing else running. In a game, other
  // threads and SAS mixing compete with the GE for main RAM, making RAM texture
  // fetches 10-20% slower. Assume a typical load.
  var GPU_RAM_TEXTURE_CONTENTION = 1.17

  // Fill time for a through mode rectangle draw textured from a decoded video
  // frame. Zero for anything else. We don't model fill rate in general, but a
  // movie player can be paced by it.
  function gpu_EstimateFillCycles(prim, verts, inds, count, dec, vertType) {
    var texAddr
    var format
    var is32Bit
    var narrow
    var wide
    var stride
    var base
    var left
    var top
    var right
    var bottom
    var ns = 0
    var i
    var p0
    var p1
    var x0
    var x1
    var y0
    var y1
    var width
    var w
    if (
      prim !== GE_PRIM_RECTANGLES ||
      !(vertType & GE_VTYPE_THROUGH) ||
      (vertType & GE_VTYPE_POS_MASK) !== GE_VTYPE_POS_16BIT
    ) {
      return 0
    }
    // Clears aren't charged. A draw without texture coordinates doesn't sample
    // the texture even if texturing is still enabled from an earlier draw.
    if (
      gpu_videos.length === 0 ||
      gstate_isModeClear() ||
      !gstate_isTextureMapEnabled() ||
      (vertType & GE_VTYPE_TC_MASK) === 0
    ) {
      return 0
    }
    texAddr = gstate_getTextureAddress(0) & 0x3fffffff
    if (!gpu_IsVideo(texAddr)) {
      return 0
    }
    // All measured on a PSP (pspautotests gpu/timing/blittiming), in nanoseconds
    // per pixel at 222/111MHz: an unswizzled texture drawn 1:1. The texture cache
    // copes with rectangles up to 128 texels wide and thrashes from 160.
    format = gstate_getTextureFormat()
    if (format > GE_TFMT_8888) {
      return 0
    }
    is32Bit = format === GE_TFMT_8888
    if (Memory_IsVRAMAddress(texAddr)) {
      narrow = is32Bit ? 13 : 8.3
      wide = is32Bit ? 76.1 : 38.3
    } else {
      narrow = (is32Bit ? 66.3 : 34.9) * GPU_RAM_TEXTURE_CONTENTION
      wide = (is32Bit ? 503.5 : 253) * GPU_RAM_TEXTURE_CONTENTION
    }
    stride = dec.VertexSize()
    base = Memory_Offset(verts) + dec.posoff
    left = gstate_getScissorX1()
    top = gstate_getScissorY1()
    right = gstate_getScissorX2() + 1
    bottom = gstate_getScissorY2() + 1
    for (i = 0; i + 1 < count; i += 2) {
      p0 = (base + stride * gpu_ConvertIndex(vertType, inds, i)) >> 1
      p1 = (base + stride * gpu_ConvertIndex(vertType, inds, i + 1)) >> 1
      x0 = Math.max(left, Math.min(HEAP16[p0], HEAP16[p1]))
      x1 = Math.min(right, Math.max(HEAP16[p0], HEAP16[p1]))
      y0 = Math.max(top, Math.min(HEAP16[p0 + 1], HEAP16[p1 + 1]))
      y1 = Math.min(bottom, Math.max(HEAP16[p0 + 1], HEAP16[p1 + 1]))
      if (x1 > x0 && y1 > y0) {
        // The cache sees the part inside the scissor. Measured 144 texels wide
        // falls halfway, so interpolate between 128 and 160.
        width = x1 - x0
        w = Math.max(0, Math.min((width - 128) / 32, 1))
        ns += width * (y1 - y0) * (narrow + w * (wide - narrow))
      }
    }
    // Measured at the default clocks; the GE speeds up with the rest.
    return Math.floor((usToCycles(PowerScaleFromDefaultClock(1000)) * ns) / 1e6)
  }

  // IndexConverter
  function gpu_ConvertIndex(vertType, inds, i) {
    switch (vertType & GE_VTYPE_IDX_MASK) {
      case 0x0800:
        return HEAPU8[Memory_Offset(inds + i)]
      case 0x1000:
        return HEAPU16[Memory_Offset(inds + i * 2) >> 1]
      case 0x1800:
        // The PSP supports 32-bit indices in name only.
        return HEAPU16[Memory_Offset(inds + i * 4) >> 1]
    }
    return i
  }

  // The memory that a video decoder has written frames into recently, or copies
  // of such frames. -----------------------------------------------------------

  function gpu_IsVideo(addr) {
    var i
    var info
    addr &= 0x3fffffff
    for (i = 0; i < gpu_videos.length; i++) {
      info = gpu_videos[i]
      if (addr >= info.addr && addr < info.addr + info.size) {
        return true
      }
    }
    return false
  }

  // How many bytes of video frame there are from addr on, 0 if addr isn't in one.
  function gpu_VideoBytesFrom(addr) {
    var bytes = 0
    var i
    var info
    addr &= 0x3fffffff
    for (i = 0; i < gpu_videos.length; i++) {
      info = gpu_videos[i]
      if (addr >= info.addr && addr < info.addr + info.size) {
        bytes = Math.max(bytes, info.addr + info.size - addr)
      }
    }
    return bytes
  }

  // How much of the first row of a texture at addr the video frames written there
  // cover, in bytes, counting from addr. 0 if not known.
  function gpu_VideoRowBytesFrom(addr, rowBytes) {
    var covered = 0
    var i
    var info
    addr &= 0x3fffffff
    for (i = 0; i < gpu_videos.length; i++) {
      info = gpu_videos[i]
      // The frames that start in the first row, which strips converted side by
      // side do.
      if (
        info.rowBytes !== 0 &&
        info.addr >= addr &&
        info.addr < addr + rowBytes
      ) {
        covered = Math.max(covered, info.addr - addr + info.rowBytes)
      }
    }
    return covered
  }

  function gpu_VideoIsPlaying() {
    return gpu_videos.length !== 0
  }

  function gpu_NoteVideoRange(addr, size, rowBytes) {
    var flips = gpuStats.totals.numFlips
    var i
    var info
    var end
    addr &= 0x3fffffff
    // A copy that touches or overlaps a copied range extends it. Infected copies
    // each converted frame into VRAM one row per sceDmacMemcpy.
    if (rowBytes === 0) {
      for (i = 0; i < gpu_videos.length; i++) {
        info = gpu_videos[i]
        if (
          info.rowBytes === 0 &&
          addr <= info.addr + info.size &&
          info.addr <= addr + size
        ) {
          end = Math.max(info.addr + info.size, addr + size)
          info.addr = Math.min(info.addr, addr)
          info.size = end - info.addr
          info.flips = flips
          return
        }
      }
    }
    // The same few buffers arrive over and over: refresh the one we have.
    for (i = 0; i < gpu_videos.length; i++) {
      info = gpu_videos[i]
      if (info.addr === addr) {
        info.size = size
        info.flips = flips
        info.rowBytes = rowBytes
        return
      }
    }
    gpu_videos.push({
      addr: addr,
      size: size,
      flips: flips,
      rowBytes: rowBytes,
    })
  }

  // So the list doesn't grow unboundedly, and a buffer reused for something else
  // once the movie is over stops being treated as video.
  function gpu_DecimateVideos() {
    var i
    for (i = gpu_videos.length - 1; i >= 0; i--) {
      if (
        gpu_videos[i].flips + GPU_VIDEO_DECIMATE_AGE <
        gpuStats.totals.numFlips
      ) {
        gpu_videos.splice(i, 1)
      }
    }
  }

  // A block copy of a video frame is still a video frame, and games do move them
  // around: Dragon Ball Z - Shin Budokai converts into RAM, copies the result into
  // VRAM and textures from there.
  function gpu_NotifyVideoCopy(dest, src, size) {
    if (size > 0 && gpu_videos.length !== 0 && gpu_IsVideo(src)) {
      gpu_NoteVideoRange(dest, size, 0)
    }
  }

  // The queue -----------------------------------------------------------------

  function gpu_getList(listid) {
    return gpu_dls[listid] || null
  }

  function gpu_IsValidListId(listid) {
    return listid >= 0 && listid < GPU_DISPLAY_LIST_MAX_COUNT
  }

  function gpu_GetListTicks(listid) {
    return gpu_IsValidListId(listid) ? gpu_dls[listid].waitUntilTicks : -1
  }

  function gpu_EnableInterrupts(enable) {
    gpu_interruptsEnabled = enable
  }

  function gpu_RemoveFromQueue(listid) {
    var i = gpu_dlQueue.indexOf(listid)
    if (i >= 0) {
      gpu_dlQueue.splice(i, 1)
    }
  }

  function gpu_PopDLQueue() {
    var running
    if (gpu_dlQueue.length !== 0) {
      gpu_dlQueue.shift()
      if (gpu_dlQueue.length !== 0) {
        running =
          !!gpu_currentList && gpu_currentList.state === PSP_GE_DL_STATE_RUNNING
        gpu_currentList = gpu_dls[gpu_dlQueue[0]]
        if (running) {
          gpu_currentList.state = PSP_GE_DL_STATE_RUNNING
        }
      } else {
        gpu_currentList = null
      }
    }
  }

  function gpu_BusyDrawing() {
    var state
    // This is about whether the GE is executing right now, not whether lists are
    // queued. It's stopped for the duration of a finish callback, and of a signal
    // callback unless that's a CONTINUE one, which the GE doesn't wait for.
    if (gpu_interruptRunning) {
      if (
        !(
          gpu_state === GPUSTATE_INTERRUPT &&
          gpu_currentList &&
          gpu_currentList.signal === PSP_GE_SIGNAL_HANDLER_CONTINUE
        )
      ) {
        return false
      }
    }
    state = gpu_DrawSync(1)
    if (state === PSP_GE_LIST_DRAWING || state === PSP_GE_LIST_STALLING) {
      if (gpu_currentList && gpu_currentList.state !== PSP_GE_DL_STATE_PAUSED) {
        return true
      }
    }
    return false
  }

  function gpu_DrawSync(mode) {
    var top = null
    var i
    mode |= 0
    gpuStats.perFrame.numDrawSyncs++
    if (mode < 0 || mode > 1) {
      return SCE_KERNEL_ERROR_INVALID_MODE
    }
    if (mode === 0) {
      if (!__KernelIsDispatchEnabled()) {
        return SCE_KERNEL_ERROR_CAN_NOT_WAIT
      }
      if (__IsInInterrupt()) {
        return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
      }
      if (gpu_drawCompleteTicks > CoreTiming_GetTicks()) {
        __GeWaitCurrentThread(GPU_SYNC_DRAW, 1, "GeDrawSync")
      } else {
        for (i = 0; i < GPU_DISPLAY_LIST_MAX_COUNT; ++i) {
          if (gpu_dls[i].state === PSP_GE_DL_STATE_COMPLETED) {
            gpu_dls[i].state = PSP_GE_DL_STATE_NONE
          }
        }
      }
      return 0
    }
    // If there's no current list, it must be complete.
    for (i = 0; i < gpu_dlQueue.length; i++) {
      if (gpu_dls[gpu_dlQueue[i]].state !== PSP_GE_DL_STATE_COMPLETED) {
        top = gpu_dls[gpu_dlQueue[i]]
        break
      }
    }
    if (!top) {
      return PSP_GE_LIST_COMPLETED
    }
    // The firmware compares the stall address against the hardware's pc, which a
    // list that's still waiting behind a completed one hasn't touched yet.
    if (top.state !== PSP_GE_DL_STATE_QUEUED && top.pc === top.stall) {
      return PSP_GE_LIST_STALLING
    }
    return PSP_GE_LIST_DRAWING
  }

  function gpu_ListSync(listid, mode) {
    var dl
    mode |= 0
    gpuStats.perFrame.numListSyncs++
    if (listid < 0 || listid >= GPU_DISPLAY_LIST_MAX_COUNT) {
      return SCE_KERNEL_ERROR_INVALID_ID
    }
    if (mode < 0 || mode > 1) {
      return SCE_KERNEL_ERROR_INVALID_MODE
    }
    dl = gpu_dls[listid]
    if (mode === 1) {
      switch (dl.state) {
        case PSP_GE_DL_STATE_QUEUED:
          return dl.interrupted ? PSP_GE_LIST_PAUSED : PSP_GE_LIST_QUEUED
        case PSP_GE_DL_STATE_RUNNING:
          return dl.pc === dl.stall ? PSP_GE_LIST_STALLING : PSP_GE_LIST_DRAWING
        case PSP_GE_DL_STATE_COMPLETED:
          return PSP_GE_LIST_COMPLETED
        case PSP_GE_DL_STATE_PAUSED:
          return PSP_GE_LIST_PAUSED
        default:
          return SCE_KERNEL_ERROR_INVALID_ID
      }
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    if (__IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    if (dl.waitUntilTicks > CoreTiming_GetTicks()) {
      __GeWaitCurrentThread(GPU_SYNC_LIST, listid, "GeListSync")
    }
    return PSP_GE_LIST_COMPLETED
  }

  function gpu_GetStack(index, stackPtr) {
    var entry
    if (!gpu_currentList) {
      // Seems like it doesn't return an error code?
      return 0
    }
    if (gpu_currentList.stackptr <= index) {
      return SCE_KERNEL_ERROR_INVALID_INDEX
    }
    if (index >= 0 && Memory_IsValidRange(stackPtr, 4)) {
      entry = gpu_currentList.stack[index]
      // Not really sure what most of these values are.
      Memory_Write_U32(0, stackPtr)
      Memory_Write_U32(entry.pc + 4, stackPtr + 4)
      Memory_Write_U32(entry.offsetAddr, stackPtr + 8)
      Memory_Write_U32(entry.baseAddr, stackPtr + 28)
    }
    return gpu_currentList.stackptr
  }

  // More DATA commands than a projection matrix has don't change it, but the CPU
  // sees them in its first elements (matrixVisible, of the software renderer).
  var gpu_projExtra = new Int32Array(16)
  var gpu_projExtraMask = 0

  function gpu_CopyMatrix24(result, mtx, start, count, cmdbits) {
    var i
    for (i = 0; i < count; ++i) {
      Memory_Write_U32((mtx[start + i] >>> 8) | cmdbits, result + i * 4)
    }
  }

  // result: an address of the PSP. false if there is no such matrix.
  function gpu_GetMatrix24(type, result, cmdbits) {
    var i
    if (type >= GE_MTX_BONE0 && type <= GE_MTX_BONE7) {
      gpu_CopyMatrix24(result, gstate_boneMatrixI, type * 12, 12, cmdbits)
    } else if (type === GE_MTX_TEXGEN) {
      gpu_CopyMatrix24(result, gstate_tgenMatrixI, 0, 12, cmdbits)
    } else if (type === GE_MTX_WORLD) {
      gpu_CopyMatrix24(result, gstate_worldMatrixI, 0, 12, cmdbits)
    } else if (type === GE_MTX_VIEW) {
      gpu_CopyMatrix24(result, gstate_viewMatrixI, 0, 12, cmdbits)
    } else if (type === GE_MTX_PROJECTION) {
      gpu_CopyMatrix24(result, gstate_projMatrixI, 0, 16, cmdbits)
      for (i = 0; i < 16; i++) {
        if (gpu_projExtraMask & (1 << i)) {
          Memory_Write_U32(gpu_projExtra[i] | cmdbits, result + i * 4)
        }
      }
    } else {
      return false
    }
    return true
  }

  function gpu_ResetMatrices() {
    // This means we restored a context. Assume all the matrices changed, so dirty
    // things related to them.
    gpu_projExtraMask = 0
    gstate_Dirty(
      DIRTY_WORLDMATRIX |
        DIRTY_VIEWMATRIX |
        DIRTY_PROJMATRIX |
        DIRTY_TEXMATRIX |
        DIRTY_FRAGMENTSHADER_STATE
    )
  }

  // Returns the id or an error. Sets gpu_runList. args: the address of a
  // PspGeListArgs { size, context, numStacks, stackAddr }, or 0.
  function gpu_EnqueueList(listpc, stall, subIntrBase, args, head) {
    var id = -1
    var currentTicks = CoreTiming_GetTicks()
    var hasArgs = args !== 0 && Memory_IsValidRange(args, 16)
    var hasStack = hasArgs && Memory_Read_U32(args) >>> 0 >= 16
    var stackAddr = hasStack ? Memory_Read_U32(args + 12) : 0
    var context
    var other
    var possible
    var dl
    var i
    gpu_runList = false
    if (((listpc | stall) & 3) !== 0 || !Memory_IsValidAddress(listpc)) {
      ERROR_LOG("G3D", "sceGeListEnqueue: invalid address %08x", listpc)
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }
    // If args->size is below 16, it's the old struct without stack info.
    if (hasStack && Memory_Read_U32(args + 8) >>> 0 >= 256) {
      ERROR_LOG("G3D", "invalid stack depth %d", Memory_Read_U32(args + 8))
      return SCE_KERNEL_ERROR_INVALID_SIZE
    }
    // The firmware walks the queue looking for the same list or the same stack,
    // but only minds for newer SDKs. See docs/sceGe.md.
    if (sceKernelGetCompiledSdkVersion() >>> 0 > 0x01ffffff) {
      for (i = 0; i < gpu_dlQueue.length; i++) {
        other = gpu_dls[gpu_dlQueue[i]]
        // On hardware the FINISH interrupt is immediate, so a list that's only
        // waiting for us to deliver it is already off the queue. Once the finish
        // callback is running the list is COMPLETED, and does count.
        if (
          other.pendingInterrupt &&
          other.state !== PSP_GE_DL_STATE_COMPLETED &&
          gpu_state === GPUSTATE_DONE
        ) {
          continue
        }
        // This is the address it was enqueued at (or stopped at by sceGeBreak),
        // not where it has got to since.
        if (other.startpc === (listpc & 0x0fffffff)) {
          ERROR_LOG("G3D", "Enqueue: list address %08x already used", listpc)
          return 0x80000021
        }
        // Lists that haven't started executing yet are free to share a stack.
        if (stackAddr !== 0 && other.stackAddr === stackAddr && other.started) {
          ERROR_LOG("G3D", "Enqueue: stack address %08x already used", stackAddr)
          return 0x80000021
        }
      }
    }
    for (i = 0; i < GPU_DISPLAY_LIST_MAX_COUNT; ++i) {
      possible = gpu_dls[(i + gpu_nextListID) % GPU_DISPLAY_LIST_MAX_COUNT]
      if (possible.pendingInterrupt) {
        continue
      }
      if (possible.state === PSP_GE_DL_STATE_NONE) {
        id = possible.id
        break
      }
      if (
        possible.state === PSP_GE_DL_STATE_COMPLETED &&
        possible.waitUntilTicks < currentTicks
      ) {
        id = possible.id
      }
    }
    if (id < 0) {
      ERROR_LOG("G3D", "No DL ID available to enqueue")
      return SCE_KERNEL_ERROR_OUT_OF_MEMORY
    }
    gpu_nextListID = id + 1

    dl = gpu_dls[id]
    dl.startpc = listpc & 0x0fffffff
    dl.pc = listpc & 0x0fffffff
    dl.stall = stall & 0x0fffffff
    dl.subIntrBase = Math.max(subIntrBase, -1)
    dl.stackptr = 0
    dl.signal = PSP_GE_SIGNAL_NONE
    dl.interrupted = false
    dl.waitUntilTicks = Infinity
    dl.interruptsEnabled = gpu_interruptsEnabled
    dl.started = false
    dl.offsetAddr = 0
    dl.bboxResult = false
    dl.stackAddr = stackAddr
    // The whole 512-word context is saved and restored there.
    context = hasArgs ? Memory_Read_U32(args + 4) : 0
    dl.context = Memory_IsValidRange(context, 512 * 4) ? context : 0

    if (head) {
      if (gpu_currentList) {
        if (gpu_currentList.state !== PSP_GE_DL_STATE_PAUSED) {
          return SCE_KERNEL_ERROR_INVALID_VALUE
        }
        gpu_currentList.state = PSP_GE_DL_STATE_QUEUED
        // Make sure we clear the signal so we don't try to pause it again.
        gpu_currentList.signal = PSP_GE_SIGNAL_NONE
      }
      dl.state = PSP_GE_DL_STATE_PAUSED
      gpu_currentList = dl
      gpu_dlQueue.unshift(id)
    } else if (gpu_currentList) {
      dl.state = PSP_GE_DL_STATE_QUEUED
      gpu_dlQueue.push(id)
      // This can come from the finish callback of what was the last list, so
      // we're not done after all.
      gpu_drawCompleteTicks = Infinity
    } else {
      dl.state = PSP_GE_DL_STATE_RUNNING
      gpu_currentList = dl
      gpu_dlQueue.unshift(id)
      gpu_drawCompleteTicks = Infinity
      gpu_runList = true
    }
    gpuStats.perFrame.numEnqueue++
    return id
  }

  function gpu_DequeueList(listid) {
    var dl
    if (
      !gpu_IsValidListId(listid) ||
      gpu_dls[listid].state === PSP_GE_DL_STATE_NONE
    ) {
      return SCE_KERNEL_ERROR_INVALID_ID
    }
    dl = gpu_dls[listid]
    // Anything that has started executing is off limits, which includes completed
    // lists until sceGeDrawSync recycles them.
    if (dl.started || dl.state === PSP_GE_DL_STATE_COMPLETED) {
      return SCE_KERNEL_ERROR_BUSY
    }
    dl.state = PSP_GE_DL_STATE_NONE
    if (listid === gpu_dlQueue[0]) {
      gpu_PopDLQueue()
    } else {
      gpu_RemoveFromQueue(listid)
    }
    dl.waitUntilTicks = 0
    __GeTriggerWait(GPU_SYNC_LIST, listid)
    return 0
  }

  // Sets gpu_runList.
  function gpu_UpdateStall(listid, newstall) {
    var dl
    gpu_runList = false
    if (
      !gpu_IsValidListId(listid) ||
      gpu_dls[listid].state === PSP_GE_DL_STATE_NONE
    ) {
      return SCE_KERNEL_ERROR_INVALID_ID
    }
    dl = gpu_dls[listid]
    if (dl.state === PSP_GE_DL_STATE_COMPLETED) {
      return SCE_KERNEL_ERROR_ALREADY
    }
    // The GE fetches whole words, and an unaligned stall would never equal the PC.
    dl.stall = newstall & 0x0ffffffc
    gpuStats.perFrame.numUpdateStall++
    gpu_runList = true
    return 0
  }

  // Sets gpu_runList.
  function gpu_Continue() {
    var list = gpu_currentList
    gpu_runList = false
    if (!list) {
      return 0
    }
    if (list.state === PSP_GE_DL_STATE_PAUSED) {
      if (!gpu_isbreak) {
        // The PAUSE signal has been seen, but the FINISH that delivers it hasn't.
        // There's no getting out of this on hardware if the list is stalled in
        // between, short of sceGeBreak(1).
        if (list.signal === PSP_GE_SIGNAL_HANDLER_PAUSE) {
          return SCE_KERNEL_ERROR_BUSY
        }
        list.state = PSP_GE_DL_STATE_RUNNING
        list.signal = PSP_GE_SIGNAL_NONE
        // We have a list now, so it's not complete.
        gpu_drawCompleteTicks = Infinity
      } else {
        list.state = PSP_GE_DL_STATE_QUEUED
        list.signal = PSP_GE_SIGNAL_NONE
      }
    } else if (list.state === PSP_GE_DL_STATE_RUNNING) {
      return sceKernelGetCompiledSdkVersion() >>> 0 >= 0x02000000
        ? 0x80000020
        : -1
    } else {
      return sceKernelGetCompiledSdkVersion() >>> 0 >= 0x02000000
        ? 0x80000004
        : -1
    }
    gpu_runList = true
    return 0
  }

  function gpu_Break(mode) {
    var list = gpu_currentList
    var i
    if (mode < 0 || mode > 1) {
      return SCE_KERNEL_ERROR_INVALID_MODE
    }
    if (!list) {
      return SCE_KERNEL_ERROR_ALREADY
    }
    if (mode === 1) {
      // Clear the queue
      gpu_dlQueue = []
      for (i = 0; i < GPU_DISPLAY_LIST_MAX_COUNT; ++i) {
        gpu_dls[i].state = PSP_GE_DL_STATE_NONE
        gpu_dls[i].signal = PSP_GE_SIGNAL_NONE
      }
      // This resets the GE, and an interrupt that was raised but couldn't be taken
      // yet goes with it: no callback for a list that reached its FINISH with
      // interrupts off. One that we just haven't got around to raising is another
      // matter, the game would have had that callback long ago.
      __GeCancelRaisedInterrupts(gpu_interruptRunning)
      gpu_nextListID = 0
      gpu_currentList = null
      return 0
    }
    if (
      list.state === PSP_GE_DL_STATE_NONE ||
      list.state === PSP_GE_DL_STATE_COMPLETED
    ) {
      return sceKernelGetCompiledSdkVersion() >>> 0 >= 0x02000000
        ? 0x80000004
        : -1
    }
    if (list.state === PSP_GE_DL_STATE_PAUSED) {
      if (
        sceKernelGetCompiledSdkVersion() >>> 0 > 0x02000010 &&
        list.signal !== PSP_GE_SIGNAL_HANDLER_PAUSE
      ) {
        return SCE_KERNEL_ERROR_ALREADY
      }
      return SCE_KERNEL_ERROR_BUSY
    }
    if (list.state === PSP_GE_DL_STATE_QUEUED) {
      list.state = PSP_GE_DL_STATE_PAUSED
      return list.id
    }
    if (list.signal === PSP_GE_SIGNAL_SYNC) {
      list.pc += 8
    }
    // The firmware keeps the pc to resume at where the list's address was, so
    // that's now what a new list is compared against in sceGeListEnQueue.
    list.startpc = list.pc
    list.interrupted = true
    list.state = PSP_GE_DL_STATE_PAUSED
    list.signal = PSP_GE_SIGNAL_HANDLER_SUSPEND
    // On hardware, the break sets off a finish interrupt of its own, and until
    // that has been taken, sceGeContinue only marks the list to be started by it.
    // From a thread that's immediate, so this is only ever seen from a callback,
    // or with interrupts off. gpu_InterruptEnd is where it ends.
    gpu_isbreak = __IsInInterrupt() || !__InterruptsEnabled()
    return list.id
  }

  function gpu_PSPFrame() {
    gpu_immCount = 0
    gpu_DecimateVideos()
  }

  // How many commands can run from pc: up to the stall, and never past the end of
  // memory.
  function gpu_ListDowncount(pc, stall) {
    var n = Memory_ValidSize(pc, 0x3ffffffc) >>> 2
    var toStall
    if (stall !== 0) {
      toStall = (stall - pc) >>> 2
      if (toStall < n) {
        n = toStall
      }
    }
    return n
  }

  // Counts the cycles of the commands run since the last update, up to currentPC,
  // and continues at newPC: the commands between are skipped (a jump), not run.
  function gpu_UpdatePC(currentPC, newPC) {
    // Rough estimate, 2 CPU ticks (it's double the clock rate) per GPU
    // instruction.
    gpu_cyclesExecuted += 2 * ((currentPC - gpu_cycleLastPC) >>> 2)
    gpu_cycleLastPC = newPC
    // Exit the runloop and recalculate things. This happens a lot in some games.
    gpu_downcount = gpu_currentList
      ? gpu_ListDowncount(newPC, gpu_currentList.stall)
      : 0
  }

  // The commands are embedded in the command memory so we can just reexecute the
  // words. To be safe we pass -1 (0xffffffff) as the diff.
  function gpu_ReapplyGfxState() {
    var i
    for (i = GE_CMD_VERTEXTYPE; i < GE_CMD_BONEMATRIXNUMBER; i++) {
      if (i !== GE_CMD_ORIGIN && i !== GE_CMD_OFFSETADDR) {
        gpu_ExecuteOp(gpu_cmdmem[i], -1)
      }
    }
    // Can't write to bonematrixnumber here
    for (i = GE_CMD_MORPHWEIGHT0; i <= GE_CMD_PATCHFACING; i++) {
      gpu_ExecuteOp(gpu_cmdmem[i], -1)
    }
    // There are a few here in the middle that we shouldn't execute...
    for (i = GE_CMD_VIEWPORTXSCALE; i < GE_CMD_TRANSFERSTART; i++) {
      if (i !== GE_CMD_TEXSYNC && i !== GE_CMD_TEXFLUSH) {
        gpu_ExecuteOp(gpu_cmdmem[i], -1)
      }
    }
    // Let's just skip the transfer size stuff, it's just values.
  }

  function gpu_SetAddrTranslation(value) {
    var old = gpu_edramTranslation
    gpu_edramTranslation = value
    return old
  }

  function gpu_GetAddrTranslation() {
    return gpu_edramTranslation
  }

  function gpu_UpdateState(state) {
    gpu_state = state
    if (state !== GPUSTATE_RUNNING) {
      gpu_downcount = 0
    }
  }

  // This is called from the various sceGe functions.
  function gpu_ProcessDLQueue() {
    var listIndex
    var list
    gpu_startingTicks = CoreTiming_GetTicks()
    gpu_cyclesExecuted = 0
    // Still busy with earlier work (e.g. the part of a list before its stall
    // address): run the list now, but account for its time from when the GE gets
    // free.
    if (gpu_startingTicks < gpu_busyTicks) {
      gpu_cyclesExecuted = gpu_busyTicks - gpu_startingTicks
    }
    while (gpu_dlQueue.length !== 0) {
      listIndex = gpu_dlQueue[0]
      list = gpu_dls[listIndex]
      if (list.state === PSP_GE_DL_STATE_PAUSED) {
        return
      }
      // A SIGNAL or FINISH stops the hardware, and it's the interrupt handler that
      // gets it going again: on the same list after a signal, or on the next one
      // after running the finish callback. So until we've delivered that
      // interrupt, nothing runs, whoever asks. See docs/sceGe.md.
      if (list.pendingInterrupt) {
        return
      }
      gpu_currentList = list
      if (!list.started && list.context !== 0) {
        gstate_Save(list.context)
      }
      if (!list.started) {
        gpu_paceListStartTicks = gpu_startingTicks + gpu_cyclesExecuted
      }
      list.started = true
      gstate_c.offsetAddr = list.offsetAddr
      if (!Memory_IsValidAddress(list.pc)) {
        // Nothing to execute here, and leaving it at the head of the queue would
        // block everything behind it for good.
        ERROR_LOG("G3D", "List %d has a bad pc %08x", listIndex, list.pc)
        gpu_CompleteFailedList(list)
        gpu_RemoveFromQueue(listIndex)
        continue
      }
      gpu_cycleLastPC = list.pc
      gpu_cyclesExecuted += 60
      gpu_downcount = gpu_ListDowncount(list.pc, list.stall)
      list.state = PSP_GE_DL_STATE_RUNNING
      list.interrupted = false
      gpu_state = list.pc === list.stall ? GPUSTATE_STALL : GPUSTATE_RUNNING

      while (gpu_state === GPUSTATE_RUNNING) {
        if (list.pc === list.stall) {
          gpu_state = GPUSTATE_STALL
          gpu_downcount = 0
        } else if (gpu_downcount === 0 && !Memory_IsValidAddress(list.pc)) {
          // Ran (or jumped) off the end of memory. There's nothing more to run.
          ERROR_LOG("G3D", "List %d ran off at %08x", listIndex, list.pc)
          gpu_state = GPUSTATE_ERROR
          break
        }
        gpu_FastRunLoop(list)
        gpu_downcount = gpu_ListDowncount(list.pc, list.stall)
        if (gpu_state === GPUSTATE_STALL && list.pc !== list.stall) {
          // Unstalled (Can this happen?)
          gpu_state = GPUSTATE_RUNNING
        }
      }

      // FinishDeferred: reads the vertices that are pending.
      gpu_Flush()

      // We haven't run the op at list.pc, so it shouldn't count.
      if (gpu_cycleLastPC !== list.pc) {
        gpu_UpdatePC(list.pc - 4, list.pc)
      }
      list.offsetAddr = gstate_c.offsetAddr

      if (gpu_state === GPUSTATE_DONE) {
        if (list.pendingInterrupt) {
          // The list stays at the head of the queue until its finish callback has
          // run, and the next list isn't started before that. gpu_InterruptEnd
          // takes it off the queue.
          if (gpu_dlQueue.length === 1) {
            // That was all the drawing there is though, and this is when it was
            // done. A sceGeDrawSync that comes after this, but before we get to
            // deliver the interrupt, shouldn't wait.
            gpu_drawCompleteTicks = gpu_startingTicks + gpu_cyclesExecuted
            gpu_busyTicks = Math.max(gpu_busyTicks, gpu_drawCompleteTicks)
            __GeTriggerSync(GPU_SYNC_DRAW, 1, gpu_drawCompleteTicks)
          }
          return
        }
      } else if (gpu_state === GPUSTATE_ERROR) {
        // The list can't continue. It's removed from the queue below.
        gpu_CompleteFailedList(list)
      } else {
        if (gpu_state === GPUSTATE_STALL) {
          // Resume work on this same display list later. The GE is still busy with
          // what it has done so far, so the next run starts after that, not when
          // the stall is lifted.
          gpu_busyTicks = Math.max(
            gpu_busyTicks,
            gpu_startingTicks + gpu_cyclesExecuted
          )
        }
        return
      }

      // Some other list could've taken the spot while we dilly-dallied around, so
      // we need the check. Yes, this does happen.
      if (list.state !== PSP_GE_DL_STATE_QUEUED) {
        // At the end, we can remove it from the queue and continue.
        gpu_RemoveFromQueue(listIndex)
      }
    }
    gpu_currentList = null
    gpu_drawCompleteTicks = gpu_startingTicks + gpu_cyclesExecuted
    gpu_busyTicks = Math.max(gpu_busyTicks, gpu_drawCompleteTicks)
    __GeTriggerSync(GPU_SYNC_DRAW, 1, gpu_drawCompleteTicks)
  }

  // Runs the word again as if it had just come (ExecuteOp).
  function gpu_ExecuteOp(op, diff) {
    var cmd = op >>> 24
    var flags = gpu_cmdFlags[cmd]
    if (
      flags & FLAG_EXECUTE ||
      (diff !== 0 && flags & FLAG_EXECUTEONCHANGE)
    ) {
      gpu_ExecuteCmd(cmd, op, diff)
    } else if (diff !== 0) {
      gstate_c.dirty |= gpu_cmdDirty[cmd]
    }
  }

  // The commands with a function. The numbers are those of ge_constants.h.
  function gpu_ExecuteCmd(cmd, op, diff) {
    switch (cmd) {
      case 0x01: // VADDR
        gstate_c.vertexAddr = gstate_getRelativeAddress(op & 0x00ffffff)
        break
      case 0x02: // IADDR
        gstate_c.indexAddr = gstate_getRelativeAddress(op & 0x00ffffff)
        break
      case 0x04:
        gpu_Execute_Prim(op)
        break
      case 0x05:
        gpu_Execute_Bezier(op)
        break
      case 0x06:
        gpu_Execute_Spline(op)
        break
      case 0x07:
        gpu_Execute_BoundingBox(op)
        break
      case 0x08:
        gpu_Execute_Jump(op)
        break
      case 0x09:
        gpu_Execute_BJump(op)
        break
      case 0x0a:
        gpu_Execute_Call(op)
        break
      case 0x0b:
        gpu_Execute_Ret()
        break
      case 0x0c:
        gpu_Execute_End(op)
        break
      case 0x12:
        gpu_Execute_VertexTypeSkinning(op, diff)
        break
      case 0x13: // OFFSETADDR
        gstate_c.offsetAddr = op << 8
        break
      case 0x14: // ORIGIN
        if (gpu_currentList) {
          gstate_c.offsetAddr = gpu_currentList.pc
        }
        break
      case 0x2a:
        gpu_LoadMtx(op, 0x7f, 96, gstate_boneMatrixI, 0x2b, 0)
        break
      case 0x2b:
        gpu_LoadMtxData(op, 96, gstate_boneMatrixI, 0x2a, 0)
        break
      case 0x2c:
      case 0x2d:
      case 0x2e:
      case 0x2f:
      case 0x30:
      case 0x31:
      case 0x32:
      case 0x33: // MORPHWEIGHT
        gstate_c.morphWeights[cmd - 0x2c] = getFloat24(op)
        break
      case 0x3a:
        gpu_LoadMtx(op, 0xf, 12, gstate_worldMatrixI, 0x3b, GPU_DIRTY_WORLD)
        break
      case 0x3b:
        gpu_LoadMtxData(op, 12, gstate_worldMatrixI, 0x3a, GPU_DIRTY_WORLD)
        break
      case 0x3c:
        gpu_LoadMtx(op, 0xf, 12, gstate_viewMatrixI, 0x3d, GPU_DIRTY_VIEW)
        break
      case 0x3d:
        gpu_LoadMtxData(op, 12, gstate_viewMatrixI, 0x3c, GPU_DIRTY_VIEW)
        break
      case 0x3e:
        gpu_LoadMtx(op, 0xf, 16, gstate_projMatrixI, 0x3f, GPU_DIRTY_PROJ)
        break
      case 0x3f:
        gpu_LoadMtxData(op, 16, gstate_projMatrixI, 0x3e, GPU_DIRTY_PROJ)
        break
      case 0x40:
        gpu_LoadMtx(op, 0xf, 12, gstate_tgenMatrixI, 0x41, GPU_DIRTY_TGEN)
        break
      case 0x41:
        gpu_LoadMtxData(op, 12, gstate_tgenMatrixI, 0x40, GPU_DIRTY_TGEN)
        break
      case 0xb8:
        gpu_Execute_TexSize0(diff)
        break
      case 0xc4:
        gpu_Execute_LoadClut()
        break
      case 0xc8:
        gpu_Execute_TexLevel(diff)
        break
      case 0xcb: // TEXFLUSH
        // Games call this when they need the effect of drawing to be visible to
        // texturing.
        if (gl) {
          framebufferManager_NotifyTexFlush()
        }
        break
      case 0xea:
        gpu_Execute_BlockTransferStart()
        break
      case 0xf7:
        gpu_Execute_ImmVertexAlphaPrim(op)
        break
    }
  }

  // Runs up to gpu_downcount commands. Most of them set again what is already
  // set, and only cost the comparison.
  function gpu_FastRunLoop(list) {
    var mem = HEAP32
    var cmdmem = gpu_cmdmem
    var cmdFlags = gpu_cmdFlags
    var cmdDirty = gpu_cmdDirty
    var dc = gpu_downcount
    var pc = list.pc
    var i
    var op
    var cmd
    var flags
    var diff
    if (!Memory_IsValidAddress(pc)) {
      // We're having some serious problems here, just bail and try to limp along.
      gpu_downcount = 0
      return
    }
    // The index of the word at pc
    i = Memory_Offset(pc) >> 2
    for (; dc > 0; --dc) {
      op = mem[i]
      cmd = op >>> 24
      flags = cmdFlags[cmd]
      diff = op ^ cmdmem[cmd]
      if (diff !== 0) {
        if (flags & 2) {
          // FLAG_FLUSHBEFOREONCHANGE
          gpu_Flush()
        }
        cmdmem[cmd] = op
        if ((flags & 12) === 0) {
          gstate_c.dirty |= cmdDirty[cmd]
          pc += 4
          i++
          continue
        }
      } else if ((flags & 4) === 0) {
        pc += 4
        i++
        continue
      }
      list.pc = pc
      gpu_downcount = dc
      gpu_ExecuteCmd(cmd, op, diff)
      dc = gpu_downcount
      if (list.pc !== pc) {
        pc = list.pc
        i = (Memory_Offset(pc + 4) >> 2) - 1
      }
      pc += 4
      i++
    }
    list.pc = pc
    gpu_downcount = 0
  }

  // The commands --------------------------------------------------------------

  function gpu_Execute_Jump(op) {
    var target = gstate_getRelativeAddress(op & 0x00fffffc)
    if (!Memory_IsValidAddress(target)) {
      ERROR_LOG("G3D", "JUMP to illegal address %08x", target)
      gpu_UpdateState(GPUSTATE_ERROR)
      return
    }
    gpu_UpdatePC(gpu_currentList.pc, target - 4)
    // pc will be increased after we return, counteract that
    gpu_currentList.pc = target - 4
  }

  function gpu_Execute_BJump(op) {
    var target
    if (!gpu_currentList.bboxResult) {
      // bounding box jump.
      target = gstate_getRelativeAddress(op & 0x00fffffc)
      gpuStats.perFrame.numBBOXJumps++
      if (Memory_IsValidAddress(target)) {
        gpu_UpdatePC(gpu_currentList.pc, target - 4)
        gpu_currentList.pc = target - 4
      } else {
        ERROR_LOG("G3D", "BJUMP to illegal address %08x", target)
        gpu_UpdateState(GPUSTATE_ERROR)
      }
    }
  }

  function gpu_Execute_Call(op) {
    var target = gstate_getRelativeAddress(op & 0x00fffffc)
    // JS: what bIgnoreBadMemAccess (on by default) does: ignore it.
    if (!Memory_IsValidAddress(target)) {
      ERROR_LOG("G3D", "CALL to illegal address %08x", target)
      return
    }
    gpu_DoExecuteCall(target)
  }

  // Many games will CALL a bone matrix (!). Whether that is what there is at
  // target, and the stall is not in it.
  function gpu_IsBoneMatrixCall(target) {
    var i = Memory_Offset(target) >> 2
    var stall = gpu_currentList.stall
    return (
      HEAP32[i] >>> 24 === 0x2b &&
      HEAP32[i + 11] >>> 24 === 0x2b &&
      HEAP32[i + 12] >>> 24 === 0x0b &&
      (gstate[0x2a] & 0x00ffffff) <= 96 - 12 &&
      (target > stall || target + 12 * 4 < stall) &&
      Memory_IsValidRange(target, 13 * 4)
    )
  }

  function gpu_DoExecuteCall(target) {
    var list = gpu_currentList
    var entry
    // Soul Calibur: Broken Destiny reaches its lighting setup for weapon trails
    // with a third CALL, so on hardware they stay unlit.
    if (list.HardwareCallDepth() >= 2) {
      return
    }
    if (gpu_IsBoneMatrixCall(target)) {
      gpu_FastLoadBoneMatrix(target)
      return
    }
    if (list.stackptr === GPU_DISPLAY_LIST_STACK) {
      ERROR_LOG("G3D", "CALL: Stack full!")
      return
    }
    entry = list.stack[list.stackptr++]
    entry.pc = list.pc + 4
    entry.offsetAddr = gstate_c.offsetAddr
    // The base address is NOT saved/restored for a regular call, and 0 marks it
    // as one.
    entry.baseAddr = 0
    gpu_UpdatePC(list.pc, target - 4)
    list.pc = target - 4
  }

  function gpu_Execute_Ret() {
    var list = gpu_currentList
    var entry
    var target
    if (list.stackptr !== 0) {
      entry = list.stack[--list.stackptr]
      gstate_c.offsetAddr = entry.offsetAddr
      // We always clear the top (uncached/etc.) bits
      target = entry.pc & 0x0fffffff
      gpu_UpdatePC(list.pc, target - 4)
      list.pc = target - 4
    }
  }

  function gpu_Execute_End(op) {
    var list = gpu_currentList
    var prev = 0
    gpu_Flush()
    if (Memory_IsValidAddress(list.pc - 4)) {
      prev = Memory_Read_U32(list.pc - 4)
    }
    gpu_UpdatePC(list.pc, list.pc)
    // Count in a few extra cycles on END.
    gpu_cyclesExecuted += 60
    if (prev >>> 24 === GE_CMD_SIGNAL) {
      gpu_EndSignal(list, prev, op)
    } else if (prev >>> 24 === GE_CMD_FINISH) {
      gpu_EndFinish(list, prev)
    }
  }

  // Raises the interrupt of the list, when it is done with what came before.
  function gpu_TriggerInterrupt(list) {
    if (
      list.interruptsEnabled &&
      __GeTriggerInterrupt(
        list.id,
        list.pc,
        gpu_startingTicks + gpu_cyclesExecuted
      )
    ) {
      list.pendingInterrupt = true
      return true
    }
    return false
  }

  // SIGNAL, then END (in Execute_End)
  function gpu_EndSignal(list, prev, op) {
    var behaviour = (prev >>> 16) & 0xff
    var signal = prev & 0xffff
    var enddata = op & 0xffff
    var trigger = false
    var target
    var entry
    list.subIntrToken = signal
    switch (behaviour) {
      case PSP_GE_SIGNAL_HANDLER_SUSPEND:
        // Suspend the list, and call the signal handler. When it's done, resume.
        // Before sdkver 0x02000010, listsync should return paused.
        if (sceKernelGetCompiledSdkVersion() >>> 0 <= 0x02000010) {
          list.state = PSP_GE_DL_STATE_PAUSED
        }
        list.signal = behaviour
        trigger = true
        break
      case PSP_GE_SIGNAL_HANDLER_CONTINUE:
        // Resume the list right away, then call the handler.
        list.signal = behaviour
        trigger = true
        break
      case PSP_GE_SIGNAL_HANDLER_PAUSE:
        // Pause the list instead of ending at the next FINISH. Call the handler
        // with the PAUSE signal value at that FINISH. The list reads as paused
        // from here on, though it keeps executing until that FINISH. If it stalls
        // before it, it's stuck: only a running list's stall address is updated.
        list.signal = behaviour
        list.state = PSP_GE_DL_STATE_PAUSED
        break
      case PSP_GE_SIGNAL_SYNC:
        // Acts as a memory barrier, never calls any user code.
        list.signal = behaviour
        break
      case PSP_GE_SIGNAL_JUMP:
      case PSP_GE_SIGNAL_RJUMP:
      case PSP_GE_SIGNAL_OJUMP:
      case PSP_GE_SIGNAL_CALL:
      case PSP_GE_SIGNAL_RCALL:
      case PSP_GE_SIGNAL_OCALL:
        list.signal = behaviour
        // pc will be increased after we return, counteract that.
        target = (((signal << 16) | enddata) & 0xfffffffc) - 4
        if (
          behaviour === PSP_GE_SIGNAL_RJUMP ||
          behaviour === PSP_GE_SIGNAL_RCALL
        ) {
          target += list.pc - 4
        } else if (
          behaviour === PSP_GE_SIGNAL_OJUMP ||
          behaviour === PSP_GE_SIGNAL_OCALL
        ) {
          target = gstate_getRelativeAddress(target)
        }
        target = target >>> 0
        if (
          (behaviour === PSP_GE_SIGNAL_CALL ||
            behaviour === PSP_GE_SIGNAL_RCALL ||
            behaviour === PSP_GE_SIGNAL_OCALL) &&
          list.stackptr === GPU_DISPLAY_LIST_STACK
        ) {
          ERROR_LOG("G3D", "Signal with Call: stack full")
        } else if (!Memory_IsValidAddress(target)) {
          ERROR_LOG("G3D", "Signal with Jump or Call: bad address %08x", target)
          gpu_UpdateState(GPUSTATE_ERROR)
        } else {
          if (
            behaviour === PSP_GE_SIGNAL_CALL ||
            behaviour === PSP_GE_SIGNAL_RCALL ||
            behaviour === PSP_GE_SIGNAL_OCALL
          ) {
            entry = list.stack[list.stackptr++]
            entry.pc = list.pc
            entry.offsetAddr = gstate_c.offsetAddr
            entry.baseAddr = gstate[0x10] | (GE_CMD_BASE << 24)
          }
          gpu_UpdatePC(list.pc, target)
          list.pc = target
        }
        break
      case PSP_GE_SIGNAL_RET:
        list.signal = behaviour
        if (list.stackptr === 0) {
          ERROR_LOG("G3D", "Signal with Return: stack empty")
        } else {
          entry = list.stack[--list.stackptr]
          gstate_c.offsetAddr = entry.offsetAddr
          gstate[0x10] = entry.baseAddr
          gpu_UpdatePC(list.pc, entry.pc)
          list.pc = entry.pc
        }
        break
      default:
        ERROR_LOG("G3D", "Unknown signal %x", behaviour)
        trigger = true
        break
    }
    if (trigger && gpu_TriggerInterrupt(list)) {
      gpu_UpdateState(GPUSTATE_INTERRUPT)
    }
  }

  // FINISH, then END (in Execute_End)
  function gpu_EndFinish(list, prev) {
    var doneTicks
    if (list.signal === PSP_GE_SIGNAL_HANDLER_PAUSE) {
      list.state = PSP_GE_DL_STATE_PAUSED
      if (gpu_TriggerInterrupt(list)) {
        gpu_UpdateState(GPUSTATE_INTERRUPT)
      }
      return
    }
    if (list.signal === PSP_GE_SIGNAL_SYNC) {
      list.signal = PSP_GE_SIGNAL_NONE
      // TODO: Technically this should still cause an interrupt. Probably for
      // memory sync.
      return
    }
    gpu_FlushImm()
    list.subIntrToken = prev & 0xffff
    gpu_UpdateState(GPUSTATE_DONE)
    if (__DisplayLimitTo30FPS()) {
      // Make the GE look slow enough that the frame misses the next vblank. Games
      // that drop to 30fps when they can't make 60 then do.
      doneTicks = gpu_startingTicks + gpu_cyclesExecuted
      gpu_cyclesExecuted +=
        __DisplayPaceFrameEnd(gpu_paceListStartTicks, doneTicks) - doneTicks
    }
    // With an interrupt, the context is restored once the finish callback has run,
    // which gets to see the state the list left behind. See gpu_InterruptEnd.
    if (!gpu_TriggerInterrupt(list)) {
      // No interrupt to wait for, so this is it.
      gpu_CompleteFailedList(list)
    }
  }

  // Ends a list with no interrupt. Also one dropped on an error: it still has to
  // complete like a finished one, or its ID is never freed and sceGeListSync on it
  // never returns.
  function gpu_CompleteFailedList(list) {
    if (list.started && list.context !== 0) {
      gstate_Restore(list.context)
      gpu_ReapplyGfxState()
      // Don't restore the context again.
      list.started = false
    }
    list.state = PSP_GE_DL_STATE_COMPLETED
    list.waitUntilTicks = gpu_startingTicks + gpu_cyclesExecuted
    gpu_busyTicks = Math.max(gpu_busyTicks, list.waitUntilTicks)
    __GeTriggerSync(GPU_SYNC_LIST, list.id, list.waitUntilTicks)
  }

  function gpu_Execute_BoundingBox(op) {
    var count = op & 0xffff
    var list = gpu_currentList
    var vertType = gstate[0x12]
    var useInds = (vertType & GE_VTYPE_IDX_MASK) !== 0
    var verts = gstate_c.vertexAddr
    var inds = useInds ? gstate_c.indexAddr : 0
    var dec
    var size
    var bytesRead
    var skipSize
    // Just resetting, nothing to check bounds for.
    if (count === 0) {
      list.bboxResult = false
      return
    }
    // Approximate based on timings of several counts on a PSP.
    gpu_cyclesExecuted += count * 22
    dec = drawEngine_GetVertexDecoder(vertType)
    size = dec.VertexSize()
    bytesRead = (useInds ? 1 : size) * count
    if (
      !Memory_IsValidRange(verts, bytesRead) ||
      (useInds && !IsValidDrawRange(verts, inds, count, vertType, size))
    ) {
      ERROR_LOG("G3D", "Bad bounding box data: %06x", count)
      // Data seems invalid. Let's assume the box test passed.
      list.bboxResult = true
      return
    }
    gpu_UpdateMatrixProducts()
    // Test if the bounding box is within the drawing region. The PSP only seems to
    // vary the result based on a single range of 0x100.
    if (count > 0x200) {
      // The second to last set of 0x100 is checked (even for odd counts.)
      skipSize = (count - 0x200) * size
      // The indices were only range-checked against the unshifted vertex address.
      list.bboxResult =
        (useInds &&
          !IsValidDrawRange(verts + skipSize, inds, 0x100, vertType, size)) ||
        drawEngine_TestBoundingBox(verts + skipSize, inds, 0x100, dec, vertType)
    } else {
      list.bboxResult = drawEngine_TestBoundingBox(
        verts,
        inds,
        count > 0x100 ? count - 0x100 : count,
        dec,
        vertType
      )
    }
    gstate_AdvanceVerts(vertType, count, bytesRead)
  }

  // Immediate vertices --------------------------------------------------------

  function gpu_Execute_ImmVertexAlphaPrim(op) {
    var prim = (op >> 8) & 0x7
    var offsetX = 0x8000
    var offsetY = 0x8000
    var v
    // Safety check.
    if (gpu_immCount >= GPU_MAX_IMMBUFFER_SIZE) {
      return
    }
    if (prim !== GE_PRIM_KEEP_PREVIOUS) {
      // Flush before changing the prim type. Only continue can be used to continue
      // a prim.
      gpu_FlushImm()
    }
    v = gpu_immBuffer[gpu_immCount++]
    // ThrillVille does a clear with this, additional parameters found via tests.
    // The current vtype affects how the coordinate is processed.
    if (!gstate_isModeThrough()) {
      offsetX = gstate_getOffsetX16()
      offsetY = gstate_getOffsetY16()
    }
    v.x = ((gstate[0xf0] & 0xffff) - offsetX) / 16
    v.y = ((gstate[0xf1] & 0xffff) - offsetY) / 16
    v.z = gstate[0xf2] & 0xffff
    v.pos_w = 1
    v.u = getFloat24(gstate[0xf3])
    v.v = getFloat24(gstate[0xf4])
    v.uv_w = getFloat24(gstate[0xf5])
    v.color0_32 = (gstate[0xf6] & 0xffffff) | (gstate[0xf7] << 24)
    v.fog = (gstate[0xf8] & 0xff) / 255
    v.color1_32 = gstate[0xf9] & 0xffffff
    if (prim !== GE_PRIM_KEEP_PREVIOUS) {
      gpu_immPrim = prim
      // Flags seem to only be respected from the first prim.
      gpu_immFlags = op & 0x00fff800
      gpu_immFirstSent = false
    } else if (gpu_immPrim !== GE_PRIM_INVALID) {
      // Instead of finding a proper point to flush, we just emit prims when we
      // can.
      if (gpu_immCount === gpu_flushPrimCount[gpu_immPrim & 7]) {
        gpu_FlushImm()
      }
    }
  }

  function gpu_FlushImm() {
    var first
    var vfb
    var flags
    var changed
    var saved
    var i
    var cmds
    if (gpu_immCount === 0 || gpu_immPrim === GE_PRIM_INVALID) {
      return
    }
    if (
      !gl ||
      gstate_c.skipDrawReason & (SKIPDRAW_SKIPFRAME | SKIPDRAW_NON_DISPLAYED_FB)
    ) {
      // No idea how many cycles to skip, heh.
      gpu_immCount = 0
      return
    }
    // Ignore immediate point primitives with a X/Y of 0. These are accidentally
    // created when games clear the graphics state.
    first = gpu_immBuffer[0]
    if (
      gpu_immCount === 1 &&
      gpu_immPrim === GE_PRIM_POINTS &&
      first.x === 0 &&
      first.y === 0 &&
      first.z === 0 &&
      first.color0_32 === 0
    ) {
      gpu_immCount = 0
      return
    }
    gpu_SetDrawType(DRAW_PRIM, gpu_immPrim)
    gstate_c.framebufFormat = gstate_FrameBufFormat()
    vfb = framebufferManager_SetRenderFrameBuffer(
      gstate_IsDirty(DIRTY_FRAMEBUF),
      gstate_c.skipDrawReason
    )
    if (vfb) {
      gpu_CheckDepthUsage(vfb)
      framebufferManager_RebuildStencilIfPending(vfb)
      framebufferManager_CheckMaskCopy(vfb)
    }

    flags = gpu_immFlags
    changed =
      ((flags & GE_IMM_TEXTURE) !== 0) !== gstate_isTextureMapEnabled() ||
      ((flags & GE_IMM_CULLENABLE) !== 0) !== gstate_isCullEnabled() ||
      ((flags & GE_IMM_DITHER) !== 0) !== gstate_isDitherEnabled() ||
      ((flags & GE_IMM_SHADING) !== 0) !==
        (gstate_getShadeMode() === GE_SHADE_GOURAUD) ||
      ((flags & GE_IMM_FOG) !== 0) !== gstate_isFogEnabled()
    // Always flush, even if the flags match: DispatchSubmitImm switches to through
    // mode and a different vertex decoder, which would otherwise apply to the
    // draws already queued.
    gpu_Flush()
    if (changed) {
      cmds = [
        [GE_CMD_ANTIALIASENABLE, GE_IMM_ANTIALIAS],
        [GE_CMD_SHADEMODE, GE_IMM_SHADING],
        [GE_CMD_CULLFACEENABLE, GE_IMM_CULLENABLE],
        [GE_CMD_TEXTUREMAPENABLE, GE_IMM_TEXTURE],
        [GE_CMD_FOGENABLE, GE_IMM_FOG],
        [GE_CMD_DITHERENABLE, GE_IMM_DITHER],
      ]
      saved = []
      for (i = 0; i < cmds.length; i++) {
        saved.push(gstate[cmds[i][0]])
        gstate[cmds[i][0]] =
          (cmds[i][0] << 24) | ((flags & cmds[i][1]) !== 0 ? 1 : 0)
      }
      gstate_Dirty(GPU_DIRTY_IMM)
    }
    drawEngine_DispatchSubmitImm(
      gpu_immPrim,
      gpu_immBuffer,
      gpu_immCount,
      (flags & GE_IMM_CULLFACE) !== 0 ? 1 : 0,
      gpu_immFirstSent
    )
    gpu_immCount = 0
    gpu_immFirstSent = true
    if (changed) {
      gpu_Flush()
      for (i = 0; i < cmds.length; i++) {
        gstate[cmds[i][0]] = (cmds[i][0] << 24) | (saved[i] & 1)
      }
      gstate_Dirty(GPU_DIRTY_IMM)
    }
  }

  // Matrices ------------------------------------------------------------------

  var GPU_DIRTY_IMM =
    DIRTY_VERTEXSHADER_STATE |
    DIRTY_FRAGMENTSHADER_STATE |
    DIRTY_RASTER_STATE |
    DIRTY_VIEWPORTSCISSOR_STATE |
    DIRTY_UVSCALEOFFSET
  var GPU_DIRTY_WORLD =
    DIRTY_WORLDMATRIX | DIRTY_WORLD_VIEW_PROJ_MATRIX | DIRTY_CULL_MATRIX
  var GPU_DIRTY_VIEW =
    DIRTY_VIEWMATRIX |
    DIRTY_WORLD_VIEW_PROJ_MATRIX |
    DIRTY_VIEW_PROJ_MATRIX |
    DIRTY_CULL_MATRIX
  var GPU_DIRTY_PROJ =
    DIRTY_PROJMATRIX |
    DIRTY_WORLD_VIEW_PROJ_MATRIX |
    DIRTY_VIEW_PROJ_MATRIX |
    DIRTY_CULL_MATRIX
  // We check the matrix to see if we need projection.
  var GPU_DIRTY_TGEN = DIRTY_TEXMATRIX | DIRTY_FRAGMENTSHADER_STATE

  function gpu_FastLoadBoneMatrix(target) {
    gstate_FastLoadBoneMatrix(target)
    // One to reset the counter, 12 to load the matrix, and a return.
    gpu_cyclesExecuted += 2 * 14
  }

  // Execute_WorldMtxNum and the other four: the number of a matrix, almost always
  // followed by its data, which is loaded here. mask: of the index. size: of the
  // matrix. dst: the matrix as Int32. dirty: 0 for the bones, which don't flush
  // since the skinning is always done when decoding.
  function gpu_LoadMtx(op, mask, size, dst, dataCmd, dirty) {
    var list = gpu_currentList
    var num = op & mask
    var end = size - num
    var changed = false
    var n = 0
    var pc
    var src
    var word
    if (!list) {
      gstate[op >>> 24] = (op & 0xff000000) | num
      return
    }
    pc = list.pc
    // Stalling in the middle of a matrix would be stupid, I doubt this check is
    // necessary.
    if (
      end > 0 &&
      !(pc < list.stall && pc + end * 4 >= list.stall) &&
      Memory_IsValidRange(pc + 4, end * 4)
    ) {
      src = Memory_Offset(pc + 4) >> 2
      while (n < end) {
        word = HEAP32[src + n]
        if (word >>> 24 !== dataCmd) {
          break
        }
        word = word << 8
        if (dst[num + n] !== word) {
          if (!changed && dirty !== 0) {
            gpu_Flush()
          }
          changed = true
          dst[num + n] = word
        }
        n++
      }
      if (changed) {
        gstate_c.dirty |= dirty
      }
      if (gpu_projExtraMask !== 0 && dst === gstate_projMatrixI) {
        gpu_projExtraMask &= ~(((1 << n) - 1) << num)
      }
    }
    gstate[op >>> 24] = (op & 0xff000000) | (num + n)
    // Skip over the loaded data, it's done now.
    list.pc = pc + n * 4
    gpu_UpdatePC(list.pc, list.pc)
  }

  // Execute_WorldMtxData and the other four. It's uncommon to get here, see above.
  function gpu_LoadMtxData(op, size, dst, numCmd, dirty) {
    var num = gstate[numCmd] & 0x00ffffff
    var newVal = op << 8
    if (num < size && newVal !== dst[num]) {
      if (dirty !== 0) {
        gpu_Flush()
      }
      dst[num] = newVal
      gstate_c.dirty |= dirty
    }
    if (numCmd === GE_CMD_PROJMATRIXNUMBER) {
      if (num >= 16) {
        gpu_projExtra[num & 15] = op & 0x00ffffff
        gpu_projExtraMask |= 1 << (num & 15)
      } else {
        gpu_projExtraMask &= ~(1 << num)
      }
    }
    num++
    gstate[numCmd] = (numCmd << 24) | (num & 0x00ffffff)
    gstate[op >>> 24] = op & 0xff000000
  }

  // a: 4x3, b: 4x4. First a, then b.
  function gpu_Mul4x3By4x4(out, a, b) {
    var i
    var j
    var a0
    var a1
    var a2
    for (i = 0, j = 0; i < 16; i += 4, j += 3) {
      a0 = a[j]
      a1 = a[j + 1]
      a2 = a[j + 2]
      out[i] = a0 * b[0] + a1 * b[4] + a2 * b[8]
      out[i + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9]
      out[i + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10]
      out[i + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11]
    }
    out[12] += b[12]
    out[13] += b[13]
    out[14] += b[14]
    out[15] += b[15]
  }

  var gpu_applyViewport = new Float32Array(16)

  function gpu_UpdateMatrixProducts() {
    // We clean the dirty flags at the end.
    var dirty = gstate_c.dirty
    if (
      !(
        dirty &
        (DIRTY_WORLD_VIEW_PROJ_MATRIX |
          DIRTY_VIEW_PROJ_MATRIX |
          DIRTY_CULL_MATRIX)
      )
    ) {
      return
    }
    if (dirty & DIRTY_VIEW_PROJ_MATRIX) {
      gpu_Mul4x3By4x4(gstate_c.viewproj, gstate_viewMatrix, gstate_projMatrix)
    }
    if (dirty & DIRTY_WORLD_VIEW_PROJ_MATRIX) {
      gpu_Mul4x3By4x4(
        gstate_c.worldviewproj,
        gstate_worldMatrix,
        gstate_c.viewproj
      )
    }
    if (dirty & DIRTY_CULL_MATRIX) {
      gpu_UpdateCullMatrix()
    }
    // It's just a bit operation, cheaper to clean all three together.
    gstate_Clean(
      DIRTY_WORLD_VIEW_PROJ_MATRIX | DIRTY_VIEW_PROJ_MATRIX | DIRTY_CULL_MATRIX
    )
  }

  function gpu_OnClipPlane(planeZ, zMin, zMax) {
    return (
      (zMin > 0 && Math.abs(planeZ - zMin) <= 1) ||
      (zMax < 65535 && Math.abs(planeZ - zMax) <= 1)
    )
  }

  function gpu_UpdateCullMatrix() {
    // Modify the transform matrix to take the viewport into account before
    // culling. This is not necessary for most games, but there are games that rely
    // on outside-viewport draws (such as Dante's Inferno's post processing
    // effects), and we don't want to cull those.
    var xCenter = gstate_getViewportXCenter()
    var yCenter = gstate_getViewportYCenter()
    var xScale = gstate_getViewportXScale()
    var yScale = gstate_getViewportYScale()
    var scissorX2 = gstate_getScissorX2()
    var scissorY2 = gstate_getScissorY2()
    var m = gpu_applyViewport
    var minX
    var minY
    var maxX
    var maxY
    var invX
    var invY
    var zScale
    var zCenter
    var zMin
    var zMax
    var frontPlane
    // Check for weird scaling that can make graphics extend beyond the viewport.
    // NOTE: These checks are not bullet proof.
    if (
      xCenter !== 2048 ||
      yCenter !== 2048 ||
      xScale < (scissorX2 + 1) >> 1 ||
      Math.abs(yScale) < (scissorY2 + 1) >> 1
    ) {
      // Note that the PSP does not clip against the viewport. Region1 (rate) is
      // used as an X1/Y1 here, matching PSP behavior. Apply the viewport to our
      // scissor/region + offset range.
      minX =
        gstate_getOffsetX() +
        Math.max(gstate_getRegionX1(), gstate_getScissorX1())
      minY =
        gstate_getOffsetY() +
        Math.max(gstate_getRegionY1(), gstate_getScissorY1())
      maxX =
        gstate_getOffsetX() + Math.min(gstate_getRegionX2(), scissorX2)
      maxY =
        gstate_getOffsetY() + Math.min(gstate_getRegionY2(), scissorY2)
      minX = (minX - xCenter) / xScale
      minY = (minY - yCenter) / yScale
      maxX = (maxX - xCenter) / xScale
      maxY = (maxY - yCenter) / yScale
      invX = 1 / (maxX - minX)
      invY = 1 / (maxY - minY)
      // Scale to the viewport's size, and offset to the viewport's centers.
      m[0] = 2 * invX
      m[5] = 2 * invY
      m[10] = 1
      m[15] = 1
      m[12] = -(maxX + minX) * invX
      m[13] = -(maxY + minY) * invY
      Matrix4ByMatrix4(gstate_c.cullMatrix, gstate_c.worldviewproj, m)
    } else {
      // No funny business, just use worldviewproj for culling.
      gstate_c.cullMatrix.set(gstate_c.worldviewproj)
    }

    // Now, check the Z range. If the viewport matches the limits of Z, we can
    // avoid the need to do near clipping in many cases since the host hardware
    // will take care of it automatically.
    zScale = gstate_getViewportZScale()
    zCenter = gstate_getViewportZCenter()
    zMin = gstate_getDepthRangeMin()
    zMax = gstate_getDepthRangeMax()
    frontPlane = zCenter - Math.abs(zScale)
    gstate_c.viewportNearPlaneMatchesOutput =
      frontPlane === zMin || frontPlane === zMin + 1
    // The near plane (z = -w) and the far plane (z = w) in screen Z.
    gstate_c.viewportZPlanesOnClipPlanes =
      gpu_OnClipPlane(zCenter - zScale, zMin, zMax) &&
      gpu_OnClipPlane(zCenter + zScale, zMin, zMax)
  }

  // Interrupts ----------------------------------------------------------------

  function gpu_InterruptStart() {
    gpu_interruptRunning = true
  }

  function gpu_InterruptEnd(listid) {
    var dl = gpu_dls[listid]
    var wokeThreads
    gpu_interruptRunning = false
    gpu_isbreak = false
    dl.pendingInterrupt = false
    // TODO: Unless the signal handler could change it?
    if (
      dl.state === PSP_GE_DL_STATE_COMPLETED ||
      dl.state === PSP_GE_DL_STATE_NONE
    ) {
      if (dl.started && dl.context !== 0) {
        gstate_Restore(dl.context)
        gpu_ReapplyGfxState()
      }
      // Make sure the list isn't still queued since it's now completed.
      if (gpu_dlQueue.length !== 0) {
        if (listid === gpu_dlQueue[0]) {
          gpu_PopDLQueue()
        } else {
          gpu_RemoveFromQueue(listid)
        }
      }
      // If that was the last list, threads in sceGeDrawSync are woken before the
      // ones waiting for this list. Not for a list sceGeBreak(1) has reset though,
      // that doesn't wake anyone.
      if (gpu_dlQueue.length === 0 && dl.state === PSP_GE_DL_STATE_COMPLETED) {
        wokeThreads = __GeTriggerWait(GPU_SYNC_DRAW, 1)
        gpu_SyncEnd(GPU_SYNC_DRAW, 1, wokeThreads)
      }
      dl.waitUntilTicks = 0
      __GeTriggerWait(GPU_SYNC_LIST, listid)
    }
  }

  function gpu_SyncEnd(waitType, listid, wokeThreads) {
    var i
    if (waitType === GPU_SYNC_DRAW && wokeThreads) {
      for (i = 0; i < GPU_DISPLAY_LIST_MAX_COUNT; ++i) {
        if (gpu_dls[i].state === PSP_GE_DL_STATE_COMPLETED) {
          gpu_dls[i].state = PSP_GE_DL_STATE_NONE
        }
      }
    }
  }

  // Drawing -------------------------------------------------------------------

  function gpu_SetDrawType(type, prim) {
    if (type !== gpu_lastDraw) {
      // We always flush when drawing splines/beziers so no need to do so here.
      gstate_c.dirty |= DIRTY_UVSCALEOFFSET | DIRTY_VERTEXSHADER_STATE
      gpu_lastDraw = type
    }
    // Prim == RECTANGLES can cause CanUseHardwareTransform to flip, so we need to
    // dirty. Also, culling may be affected so dirty raster state.
    if (prim !== gpu_lastPrim) {
      if (prim === GE_PRIM_RECTANGLES || gpu_lastPrim === GE_PRIM_RECTANGLES) {
        gstate_c.dirty |= DIRTY_RASTER_STATE | DIRTY_VERTEXSHADER_STATE
      }
      gpu_lastPrim = prim
    }
  }

  function gpu_CheckDepthUsage(vfb) {
    var reading = false
    var clearing = false
    var writing = false
    if (gstate_c.usingDepth) {
      return
    }
    if (gstate_isModeClear()) {
      clearing = gstate_isClearModeDepthMask()
      writing = clearing
    } else if (gstate_isDepthTestEnabled()) {
      writing = gstate_isDepthWriteEnabled()
      reading = gstate_getDepthTestFunction() > GE_COMP_ALWAYS
    }
    if (!writing && !reading) {
      return
    }
    gstate_c.usingDepth = true
    gstate_c.clearingDepth = clearing
    // SetDepthFrameBuffer copies in depth from a framebuffer sharing it, if that's
    // newer than this one's. A pass that tests against the depth it finds gets
    // that checked before this buffer's depth counts as used this frame:
    // Brooktown High clears depth through another framebuffer as the last thing in
    // a frame, and the next frame tests against it. A pass that only writes depth
    // doesn't need the copy.
    if (!reading) {
      gpu_MarkDepthUsed(vfb, writing)
    }
    framebufferManager_SetDepthFrameBuffer(clearing)
    gpu_MarkDepthUsed(vfb, writing)
  }

  function gpu_MarkDepthUsed(vfb, writing) {
    vfb.last_frame_depth_render = gpuStats.totals.numFlips
    if (writing) {
      vfb.last_frame_depth_updated = gpuStats.totals.numFlips
    }
  }

  // A cached self-texturing copy goes stale where later draws write (see
  // BindFramebufferAsColorTexture). Tracks those draws, and the ones about to be
  // flushed with a draw that takes a copy. Only with SelfTextureCopyTracksDraws.
  // JS: always the whole scissor, not the bounds of the vertices.
  function gpu_NoteSelfTextureDraw(vfb) {
    var hasCopy = framebufferManager_HasSelfTextureCopy()
    var selfTexture = false
    var bounds
    var texAddr
    if (!hasCopy && gstate_isTextureMapEnabled() && !gstate_isModeClear()) {
      texAddr = gstate_getTextureAddress(0) & 0x3fffffff
      if (Memory_IsVRAMAddress(texAddr)) {
        texAddr &= 0x041fffff
      }
      selfTexture =
        texAddr >= vfb.fb_address &&
        texAddr < vfb.fb_address + vfb.FbStrideInBytes() * vfb.bufferHeight
    }
    if (!hasCopy && !selfTexture) {
      return
    }
    bounds = new DrawnBounds()
    bounds.x1 = gstate_getScissorX1() + gstate_c.curRTOffsetX
    bounds.y1 = gstate_getScissorY1() + gstate_c.curRTOffsetY
    bounds.x2 = gstate_getScissorX2() + 1 + gstate_c.curRTOffsetX
    bounds.y2 = gstate_getScissorY2() + 1 + gstate_c.curRTOffsetY
    gstate_c.queuedSelfTextureDraws.Add(bounds)
  }

  // See the documentation for gstate_c.blueToAlpha.
  function gpu_CheckBlueToAlpha() {
    var blueToAlpha = false
    if (
      gstate_c.framebufFormat === GE_FORMAT_565 &&
      gstate_getColorMask() === 0x0fffff &&
      !gstate_isLogicOpEnabled()
    ) {
      blueToAlpha = true
      gstate_c.framebufFormat = GE_FORMAT_4444
    }
    if (blueToAlpha !== gstate_c.blueToAlpha) {
      gstate_c.blueToAlpha = blueToAlpha
      gstate_Dirty(
        DIRTY_FRAMEBUF | DIRTY_FRAGMENTSHADER_STATE | DIRTY_BLEND_STATE
      )
    }
    return blueToAlpha
  }

  // The framebuffer for a draw, null without WebGL. Check skipDrawReason after.
  function gpu_SetRenderFrameBuffer() {
    return framebufferManager_SetRenderFrameBuffer(
      gstate_IsDirty(DIRTY_FRAMEBUF),
      gstate_c.skipDrawReason
    )
  }

  function gpu_PrepareFramebuffer(vfb) {
    gpu_CheckDepthUsage(vfb)
    framebufferManager_RebuildStencilIfPending(vfb)
    framebufferManager_CheckMaskCopy(vfb)
  }

  // This drives all drawing. All other state we just buffer up, then we apply it
  // only when it's time to draw. As most PSP games set state redundantly ALL THE
  // TIME, this is a huge optimization.
  function gpu_Execute_Prim(op) {
    // Upper bits are ignored.
    var prim = (op >> 16) & 7
    var count = op & 0xffff
    var draw = gl !== null
    var through = gstate_isModeThrough()
    var vertType = gstate[0x12]
    var hasInds = (vertType & GE_VTYPE_IDX_MASK) !== 0
    var isTriangle = IsTrianglePrim(prim)
    var canExtend = isTriangle && !hasInds && draw
    var compat = g_CompatFlags
    var vfb = null
    var blueToAlpha = false
    var flags = 0
    var bytesRead = 0
    var totalVertCount = count
    var tracksSelfTexture = false
    var readsFramebuffer
    var discardLines
    var cullMode
    var vertTypeID
    var dec
    var verts
    var inds
    var cycles
    var i

    gpu_FlushImm()
    if (draw) {
      gpu_UpdateMatrixProducts()
    }
    gpu_SetDrawType(DRAW_PRIM, prim)

    // Discard AA lines as we can't do anything that makes sense with these anyway:
    // in Persona 3 Portable, DOA Paradise and Summon Night 5, while still keeping
    // AA lines in Echochrome. They're skipped like culled draws, so the pointers
    // still move past them and the time is still taken.
    discardLines =
      (prim === GE_PRIM_LINE_STRIP || prim === GE_PRIM_LINES) &&
      gstate_isAntiAliasEnabled() &&
      gstate_getTextureFunction() === GE_TEXFUNC_REPLACE

    // Update cached framebuffer format. We store it in the cache so it can be
    // modified for blue-to-alpha, next.
    gstate_c.framebufFormat = gstate_FrameBufFormat()

    // Draws nothing, and the vertex address doesn't have to be valid (NFS Most
    // Wanted sends one with it 0 every frame).
    if (count === 0) {
      return
    }
    if (!Memory_IsValidAddress(gstate_c.vertexAddr)) {
      ERROR_LOG("G3D", "Bad vertex address %08x!", gstate_c.vertexAddr)
      return
    }
    if (compat.BlueToAlpha) {
      blueToAlpha = gpu_CheckBlueToAlpha()
    }
    if (compat.SplitFramebufferMargin) {
      i = vertType & 0xffffff
      // Through, u16 uv, u16 pos (the framebuffer effect in-game); through, 8888
      // color, s16 pos (clearing in the margin of the title screen); float uv,
      // float pos (drawing in the margin of the title screen).
      if (i === 0x00800102 || i === 0x0080011c || i === 0x00000183) {
        // Need to re-check the framebuffer every one of these draws, to update the
        // split if needed.
        gstate_Dirty(DIRTY_FRAMEBUF)
      }
    }

    // This also makes skipping drawing very effective.
    if (draw) {
      vfb = gpu_SetRenderFrameBuffer()
      if (blueToAlpha && vfb) {
        vfb.usageFlags |= FB_USAGE_BLUE_TO_ALPHA
      }
    }
    // JS: without WebGL nobody cleans the flag, so it is estimated every time.
    if (gstate_c.dirty & DIRTY_VERTEXSHADER_STATE) {
      gpu_vertexCost = gpu_EstimatePerVertexCost()
    }

    // Must check this after SetRenderFrameBuffer so we know
    // SKIPDRAW_NON_DISPLAYED_FB.
    if (
      gstate_c.skipDrawReason & (SKIPDRAW_SKIPFRAME | SKIPDRAW_NON_DISPLAYED_FB)
    ) {
      // Rough estimate, not sure what's correct.
      gpu_cyclesExecuted += gpu_vertexCost * count
      if (gstate_isModeClear()) {
        gpuStats.perFrame.numClears++
      }
      return
    }
    if (vfb) {
      gpu_PrepareFramebuffer(vfb)
    }

    cullMode = gstate_getCullMode()
    vertTypeID = GetVertTypeID(vertType, gstate_getUVGenMode())
    dec = drawEngine_GetVertexDecoder(vertTypeID)
    verts = gstate_c.vertexAddr
    inds = hasInds ? gstate_c.indexAddr : 0
    // Nothing is mapped past the end of RAM or VRAM. This checks the range of the
    // indices as well.
    if (
      !IsValidDrawRange(
        verts,
        gstate_c.indexAddr,
        count,
        vertType,
        dec.VertexSize()
      )
    ) {
      ERROR_LOG("G3D", "Bad vertex range %08x (%d vertices)!", verts, count)
      return
    }

    // This is the check for Evangelion JO, whose menu text is rendered into small
    // framebuffers that are then used as textures, so they need to reach memory on
    // the first frame. Only for buffers smaller than the screen. A partial
    // readback of a screen-sized one leaves a strip of stale pixels in VRAM, which
    // GTA's Japanese versions then display for a few frames when pausing.
    // TODO: Make this less specific.
    if (
      vfb &&
      through &&
      (vfb.width < 480 || vfb.height < 272) &&
      gstate_isTextureMapEnabled() &&
      (gstate_getColorMask() | 0) !== -1 &&
      gstate_getScissorX1() === 0 &&
      gstate_getScissorY1() === 0 &&
      Memory_IsVRAMAddress(gstate_getFrameBufAddress())
    ) {
      // First-frame readback can happen before queued draws reach backend
      // transform.
      if (
        drawEngine_EstimateThroughPrimSafeSize(
          verts,
          inds,
          prim,
          count,
          dec,
          vertType
        )
      ) {
        framebufferManager_SetSafeSize(
          drawEngine_safeWidth,
          drawEngine_safeHeight
        )
      }
    }

    // Through mode early-out. Very beneficial for Fate Extra CCC (due to avoiding
    // texture loads). Also we take the opportunity to check for flat draws, where
    // we can detect sprites (to fix filter artifacts).
    if (through) {
      if (draw) {
        if (
          !drawEngine_TestBoundingBoxThrough(
            prim,
            verts,
            inds,
            count,
            dec,
            vertType,
            0
          )
        ) {
          gpuStats.perFrame.numCulledDraws++
          cycles = gpu_vertexCost * count
          gpuStats.perFrame.vertexGPUCycles += cycles
          gpu_cyclesExecuted += cycles
          // We still have to advance vertex/index pointers!
          gstate_AdvanceVerts(vertType, count, drawEngine_bytesRead)
          return
        }
        flags = drawEngine_clipInfoFlags
      }
      gpu_cyclesExecuted += gpu_EstimateFillCycles(
        prim,
        verts,
        inds,
        count,
        dec,
        vertType
      )
    }
    if (vfb && compat.SelfTextureCopyTracksDraws) {
      tracksSelfTexture = true
      gpu_NoteSelfTextureDraw(vfb)
    }

    // A logic op done in the shader reads a copy of the framebuffer taken when the
    // batch is drawn.
    readsFramebuffer =
      !!compat.SeparateLogicOpDraws &&
      draw &&
      gstate_isLogicOpEnabled() &&
      gstate_getLogicOp() !== GE_LOGIC_COPY

    if (!draw || discardLines) {
      // Still need to advance bytesRead.
      drawEngine_SkipPrim(prim, count, dec)
      bytesRead = drawEngine_bytesRead
      canExtend = false
    } else if (
      (vertType & GPU_VTYPE_UNCHECKED) === 0 &&
      !drawEngine_TestBoundingBoxFast(
        gstate_c.cullMatrix,
        verts,
        inds,
        count,
        dec,
        vertType
      )
    ) {
      // Culled in software.
      gpuStats.perFrame.numCulledDraws++
      drawEngine_SkipPrim(prim, count, dec)
      bytesRead = drawEngine_bytesRead
      canExtend = false
    } else {
      // GPU_VTYPE_UNCHECKED means the bounding box test is skipped, not that the
      // draw passed it. Those get UncheckedClipInfoFlags(), so they're never
      // clipped or culled on the CPU either.
      if ((vertType & GPU_VTYPE_UNCHECKED) === 0) {
        flags = drawEngine_clipInfoFlags
      } else if (!(flags & ClipInfoFlags_Valid)) {
        flags = drawEngine_UncheckedClipInfoFlags()
      }
      if (
        readsFramebuffer &&
        prim === GE_PRIM_RECTANGLES &&
        count > 2 &&
        !hasInds
      ) {
        // Its rectangles can overlap too.
        for (i = 0; i + 1 < count; i += 2) {
          drawEngine_SubmitPrim(
            verts + i * dec.VertexSize(),
            0,
            prim,
            2,
            dec,
            vertTypeID,
            true,
            flags
          )
          drawEngine_Flush()
          bytesRead += drawEngine_bytesRead
        }
        canExtend = false
      } else {
        if (
          !drawEngine_SubmitPrim(
            verts,
            inds,
            prim,
            count,
            dec,
            vertTypeID,
            true,
            flags
          )
        ) {
          canExtend = false
        }
        bytesRead = drawEngine_bytesRead
      }
    }

    // After drawing, we advance the vertexAddr (when non indexed) or indexAddr
    // (when indexed). Some games rely on this, they don't bother reloading VADDR
    // and IADDR. The VADDR/IADDR registers are NOT updated.
    gstate_AdvanceVerts(vertType, count, bytesRead)

    if (readsFramebuffer) {
      drawEngine_Flush()
    }
    if (!readsFramebuffer && !tracksSelfTexture) {
      totalVertCount += gpu_FollowingPrims(
        dec,
        vertTypeID,
        isTriangle,
        canExtend,
        discardLines,
        cullMode,
        flags
      )
    }
    if (draw) {
      drawEngine_FlushSkin()
    }

    cycles = gpu_vertexCost * totalVertCount
    gpuStats.perFrame.vertexGPUCycles += cycles
    if (!compat.FastEmulatedGPU) {
      gpu_cyclesExecuted += cycles
    }
  }

  // The bounding box test isn't done for these.
  var GPU_VTYPE_UNCHECKED =
    GE_VTYPE_THROUGH_MASK | GE_VTYPE_MORPHCOUNT_MASK | GE_VTYPE_WEIGHT_MASK

  // The inner loop of Execute_Prim: PRIMs are often followed by more PRIMs. Save
  // some work and submit them immediately, without going through all the mess
  // above for each one. A special case is Earth Defence Force 2 that changes
  // culling mode between each prim, we just change the triangle winding right here
  // to still be able to join draw calls. Returns how many vertices they had.
  function gpu_FollowingPrims(
    dec,
    vertTypeID,
    isTriangle,
    canExtend,
    discardLines,
    cullMode,
    firstFlags
  ) {
    var draw = gl !== null
    var list = gpu_currentList
    var cmdmem = gpu_cmdmem
    var vertType = cmdmem[0x12]
    var total = 0
    // Offsets in the heap
    var start = Memory_Offset(list.pc + 4)
    var src = start
    var stall = start + gpu_ListDowncount(list.pc + 4, 0) * 4
    var stallAddr = list.stall
    var data
    var prim
    var count
    var clockwise
    var flags
    var verts
    var inds
    var n
    var target
    // Without a stall ahead, stop at the end of memory.
    if (stallAddr !== 0) {
      n = Memory_Offset(stallAddr)
      if (n >= start && n < stall) {
        stall = n
      }
    }

    loop: while (src < stall) {
      data = HEAP32[src >> 2]
      switch (data >>> 24) {
        case 0x04: // PRIM
          prim = (data >> 16) & 7
          if (IsTrianglePrim(prim) !== isTriangle || discardLines) {
            // Can't join over this boundary. Might as well exit and get this on
            // the next time around.
            break loop
          }
          count = data & 0xffff
          clockwise = !gstate_isCullEnabled() || gstate_getCullMode() === cullMode
          if (canExtend) {
            // Non-indexed draws can be cheaply merged if vertexAddr hasn't
            // changed, that means the vertices are consecutive in memory. We also
            // ignore culling here which is not ideal: the merged draws take the
            // first one's flags.
            n = drawEngine_ExtendNonIndexedPrim(
              src,
              stall,
              dec,
              vertTypeID,
              clockwise,
              isTriangle,
              firstFlags,
              Math.floor(
                Memory_ValidSize(gstate_c.vertexAddr, 0x3fffffff) /
                  dec.VertexSize()
              )
            )
            if (n === 0) {
              break loop
            }
            src += (n - 1) * 4
            gstate_c.vertexAddr += drawEngine_bytesRead
            total += count
            break
          }
          verts = gstate_c.vertexAddr
          if (
            !IsValidDrawRange(
              verts,
              gstate_c.indexAddr,
              count,
              vertType,
              dec.VertexSize()
            )
          ) {
            // Bad index or vertex range, leave it to Execute_Prim.
            break loop
          }
          if ((vertType & GE_VTYPE_IDX_MASK) !== 0) {
            inds = gstate_c.indexAddr
          } else {
            inds = 0
            // We can extend again after submitting a normal draw.
            canExtend = isTriangle && draw
          }
          if (!draw) {
            if (vertType & GE_VTYPE_THROUGH_MASK) {
              gpu_cyclesExecuted += gpu_EstimateFillCycles(
                prim,
                verts,
                inds,
                count,
                dec,
                vertType
              )
            }
            drawEngine_SkipPrim(prim, count, dec)
          } else if (
            (vertType & GPU_VTYPE_UNCHECKED) === 0 &&
            !drawEngine_TestBoundingBoxFast(
              gstate_c.cullMatrix,
              verts,
              inds,
              count,
              dec,
              vertType
            )
          ) {
            gpuStats.perFrame.numCulledDraws++
            drawEngine_SkipPrim(prim, count, dec)
            canExtend = false
          } else {
            if ((vertType & GPU_VTYPE_UNCHECKED) === 0) {
              flags = drawEngine_clipInfoFlags
            } else {
              flags = drawEngine_UncheckedClipInfoFlags()
            }
            // JS: the draws that extend this one take its flags.
            firstFlags = flags
            if (vertType & GE_VTYPE_THROUGH_MASK) {
              gpu_cyclesExecuted += gpu_EstimateFillCycles(
                prim,
                verts,
                inds,
                count,
                dec,
                vertType
              )
            }
            if (
              !drawEngine_SubmitPrim(
                verts,
                inds,
                prim,
                count,
                dec,
                vertTypeID,
                clockwise,
                flags
              )
            ) {
              canExtend = false
            }
          }
          gstate_AdvanceVerts(vertType, count, drawEngine_bytesRead)
          total += count
          break
        case 0x12: // VERTEXTYPE
          // don't mask upper bits, vertType is unmasked
          if (data !== vertType) {
            if ((data ^ vertType) & ~GE_VTYPE_WEIGHTCOUNT_MASK) {
              break loop
            }
            if (draw) {
              drawEngine_FlushSkin()
            }
            canExtend = false
            vertType = data
            vertTypeID = GetVertTypeID(vertType, gstate_getUVGenMode())
            dec = drawEngine_GetVertexDecoder(vertTypeID)
          }
          break
        case 0x01: // VADDR
          cmdmem[0x01] = data
          verts = gstate_getRelativeAddress(data & 0x00ffffff)
          if (gstate_c.vertexAddr !== verts) {
            canExtend = false
            gstate_c.vertexAddr = verts
          }
          break
        case 0x02: // IADDR
          cmdmem[0x02] = data
          gstate_c.indexAddr = gstate_getRelativeAddress(data & 0x00ffffff)
          break
        case 0x13: // OFFSETADDR
          cmdmem[0x13] = data
          gstate_c.offsetAddr = data << 8
          break
        case 0x1d: // CULLFACEENABLE
          // Earth Defence Force 2
          if (cmdmem[0x1d] !== data) {
            break loop
          }
          break
        case 0x9b: // CULL
          // flip face by indices for triangles
          cullMode = data & 1
          break
        case 0x10: // BASE
        case 0xcb: // TEXFLUSH
        case 0x00: // NOP
        case 0xff: // NOP_FF
        case 0x2a: // BONEMATRIXNUMBER
          cmdmem[data >>> 24] = data
          break
        case 0x48: // TEXSCALEU
        case 0x49: // TEXSCALEV
        case 0x4a: // TEXOFFSETU
        case 0x4b: // TEXOFFSETV
          // We don't "dirty-check" - we could avoid setting canExtend = false, but
          // usually when texscale commands are in line with the prims like this,
          // they actually have an effect and requires us to stop extending strips
          // anyway.
          cmdmem[data >>> 24] = data
          canExtend = false
          break
        case 0xc8: // TEXLEVEL
          // Same Gran Turismo hack from Execute_TexLevel
          if (
            (data & 3) !== GE_TEXLEVEL_MODE_AUTO &&
            (0x00ff0000 & data) !== 0
          ) {
            break loop
          }
          if ((data ^ cmdmem[0xc8]) & 0x00ff0000) {
            // Like Execute_TexLevel. The bias is a uniform with
            // GPU_USE_SHADER_LOD_BIAS.
            gstate_c.dirty |= DIRTY_MIPBIAS
          }
          cmdmem[0xc8] = data
          break
        case 0x0a: // CALL
          // A bone matrix probably. If not we bail.
          target = gstate_getRelativeAddress(data & 0x00fffffc)
          if (list.HardwareCallDepth() >= 2 || !gpu_IsBoneMatrixCall(target)) {
            break loop
          }
          if (draw) {
            drawEngine_FlushSkin()
          }
          canExtend = false
          gpu_FastLoadBoneMatrix(target)
          break
        case 0xa8: // TEXBUFWIDTH0
        case 0xa0: // TEXADDR0
          // Keep going if these commands don't change state.
          if (data !== cmdmem[data >>> 24]) {
            break loop
          }
          break
        default:
          // All other commands might need a flush or something, stop here.
          break loop
      }
      src += 4
    }

    if (draw) {
      drawEngine_FlushSkin()
    }
    cmdmem[0x12] = vertType
    // Skip over the commands we just read out manually.
    if (src > start) {
      list.pc += src - start
      gpu_UpdatePC(list.pc, list.pc)
      // flush back cull mode
      if (cullMode !== gstate_getCullMode()) {
        // We rewrote everything to the old cull mode, so flush first.
        gpu_Flush()
        // Now update things for next time.
        cmdmem[0x9b] ^= 1
        gstate_c.dirty |= DIRTY_RASTER_STATE
      }
    }
    return total
  }

  function gpu_Execute_Bezier(op) {
    gpu_ExecuteCurve(op, false)
  }

  function gpu_Execute_Spline(op) {
    gpu_ExecuteCurve(op, true)
  }

  function gpu_ExecuteCurve(op, isSpline) {
    var vfb = null
    var vertType = gstate[0x12]
    var inds = (vertType & GE_VTYPE_IDX_MASK) !== 0 ? gstate_c.indexAddr : 0
    var numU = op & 0xff
    var numV = (op >> 8) & 0xff
    var count = numU * numV
    var dec
    var surface
    // We don't dirty on normal changes anymore as we prescale, but it's needed for
    // splines/bezier.
    gstate_c.framebufFormat = gstate_FrameBufFormat()
    if (gl) {
      gpu_UpdateMatrixProducts()
      // This also make skipping drawing very effective.
      vfb = gpu_SetRenderFrameBuffer()
    }
    if (
      gstate_c.skipDrawReason & (SKIPDRAW_SKIPFRAME | SKIPDRAW_NON_DISPLAYED_FB)
    ) {
      return
    }
    if (vfb) {
      gpu_PrepareFramebuffer(vfb)
    }
    if (!Memory_IsValidAddress(gstate_c.vertexAddr)) {
      ERROR_LOG("G3D", "Bad vertex address %08x!", gstate_c.vertexAddr)
      return
    }
    dec = drawEngine_GetVertexDecoder(
      GetVertTypeID(vertType, gstate_getUVGenMode())
    )
    if (
      !IsValidDrawRange(
        gstate_c.vertexAddr,
        gstate_c.indexAddr,
        count,
        vertType,
        dec.VertexSize()
      )
    ) {
      ERROR_LOG("G3D", "Bad control point range %08x!", gstate_c.vertexAddr)
      return
    }
    // Can't flush after setting gstate_c.submitType below since it'll be a mess -
    // it must be done already.
    gpu_Flush()

    if (isSpline) {
      gpu_SetDrawType(
        DRAW_SPLINE,
        PatchPrimToPrim(gstate_getPatchPrimitiveType())
      )
    } else {
      gpu_SetDrawType(
        DRAW_BEZIER,
        PatchPrimToPrim(gstate_getPatchPrimitiveType())
      )
    }
    if (!gl) {
      gstate_AdvanceVerts(vertType, count, count * dec.VertexSize())
      return
    }

    if (isSpline) {
      surface = new SplineSurface()
      surface.type_u = (op >> 16) & 3
      surface.type_v = (op >> 18) & 3
      surface.num_patches_u = numU - 3
      surface.num_patches_v = numV - 3
    } else {
      surface = new BezierSurface()
      surface.num_patches_u = ((numU - 1) / 3) | 0
      surface.num_patches_v = ((numV - 1) / 3) | 0
    }
    surface.tess_u = gstate_getPatchDivisionU()
    surface.tess_v = gstate_getPatchDivisionV()
    surface.num_points_u = numU
    surface.num_points_v = numV
    surface.primType = gstate_getPatchPrimitiveType()
    surface.patchFacing = (gstate[GE_CMD_PATCHFACING] & 1) !== 0
    surface.geExact = !!g_CompatFlags.AccurateSplines

    // We need to dirty UVSCALEOFFSET here because we look at the submit type when
    // setting that uniform.
    gstate_Dirty(
      DIRTY_RASTER_STATE | DIRTY_VERTEXSHADER_STATE | DIRTY_UVSCALEOFFSET
    )
    gstate_c.submitType = isSpline ? SubmitType_SPLINE : SubmitType_BEZIER
    if (vfb && g_CompatFlags.SelfTextureCopyTracksDraws) {
      gpu_NoteSelfTextureDraw(vfb)
    }
    drawEngine_SubmitCurve(gstate_c.vertexAddr, inds, surface, vertType)
    gstate_Dirty(
      DIRTY_RASTER_STATE | DIRTY_VERTEXSHADER_STATE | DIRTY_UVSCALEOFFSET
    )
    gstate_c.submitType = SubmitType_DRAW

    // After drawing, we advance pointers - see SubmitPrim which does the same.
    gstate_AdvanceVerts(vertType, count, drawEngine_bytesRead)
  }

  // Don't flush when the weight count changes.
  function gpu_Execute_VertexTypeSkinning(op, diff) {
    if (diff & ~GE_VTYPE_WEIGHTCOUNT_MASK) {
      // Restore and flush
      gpu_cmdmem[0x12] ^= diff
      gpu_Flush()
      gpu_cmdmem[0x12] ^= diff
      gstate_c.dirty |= DIRTY_VERTEXSHADER_STATE
    }
    if (diff & GE_VTYPE_THROUGH_MASK) {
      gstate_c.dirty |=
        DIRTY_RASTER_STATE |
        DIRTY_VERTEXSHADER_STATE |
        DIRTY_VIEWPORTSCISSOR_STATE |
        DIRTY_FRAGMENTSHADER_STATE
    }
  }

  // Render to texture may have overridden the width/height. Don't reset it unless
  // the size is different / the texture has changed.
  function gpu_Execute_TexSize0(diff) {
    if (
      diff !== 0 ||
      gstate_c.dirty & (DIRTY_TEXTURE_IMAGE | DIRTY_TEXTURE_PARAMS)
    ) {
      gstate_c.curTextureWidth = gstate_getTextureWidth(0)
      gstate_c.curTextureHeight = gstate_getTextureHeight(0)
      // We will need to reset the texture now.
      gstate_c.dirty |= DIRTY_TEXTURE_PARAMS
    }
  }

  // If you change the rules here, don't forget to update gpu_FollowingPrims.
  function gpu_Execute_TexLevel(diff) {
    if (diff === -1) {
      return
    }
    gpu_cmdmem[0xc8] ^= diff
    if (diff & 0xff0000) {
      // Piggyback on this flag for 3D textures.
      gstate_c.dirty |= DIRTY_MIPBIAS
    }
    if (
      gstate_getTexLevelMode() !== GE_TEXLEVEL_MODE_AUTO &&
      (0x00ff0000 & gpu_cmdmem[0xc8]) !== 0
    ) {
      gpu_Flush()
    }
    gpu_cmdmem[0xc8] ^= diff
    gstate_c.dirty |= DIRTY_TEXTURE_PARAMS | DIRTY_FRAGMENTSHADER_STATE
  }

  function gpu_Execute_LoadClut() {
    gstate_c.dirty |= DIRTY_TEXTURE_PARAMS
    if (gl) {
      textureCache_LoadClut(gstate_getClutAddress(), gstate_getClutLoadBytes())
    }
  }

  // Block transfers -----------------------------------------------------------

  // The state of BlockTransferOverlappingRow
  var gpu_slotBlock = new Int32Array(4)
  var gpu_slotUsed = new Int32Array(4)
  var gpu_slotWritten = new Int32Array(4)
  var gpu_slotData = new Uint8Array(64)
  var gpu_blockRead = new Uint8Array(64)

  function gpu_WriteOutSlot(i) {
    var written = gpu_slotWritten[i]
    var p
    var k
    if (gpu_slotUsed[i] === 0 || written === 0) {
      return
    }
    p = Memory_Offset(gpu_slotBlock[i] << 4)
    for (k = 0; k < 16; ++k) {
      if (written & (1 << k)) {
        HEAPU8[p + k] = gpu_slotData[i * 16 + k]
      }
    }
  }

  // One row of a block transfer whose source and destination overlap, as the GE
  // copies it. The source is read in whole aligned 16-byte blocks, four at a time
  // from the row's first block, and each byte placed at its destination address in
  // a buffer of four 16-byte slots (indexed by destination address bits 4-5,
  // tagged by destination block), only the bytes inside the transfer marked
  // written. Placing into a slot tagged with another block writes that block's
  // written bytes to memory and retags the slot, keeping its bytes. Reading a
  // source block that its slot is tagged with takes the slot's bytes as they are,
  // stale ones included. The slots are written out after the row.
  function gpu_BlockTransferOverlappingRow(srcAddr, dstAddr, bytes) {
    var firstBlock = srcAddr >> 4
    var lastBlock = (srcAddr + bytes - 1) >> 4
    var delta = dstAddr - srcAddr
    var group
    var count
    var block
    var slot
    var from
    var addr
    var dst
    var i
    var k
    for (i = 0; i < 4; i++) {
      gpu_slotBlock[i] = 0
      gpu_slotUsed[i] = 0
      gpu_slotWritten[i] = 0
    }
    for (i = 0; i < 64; i++) {
      gpu_slotData[i] = 0
    }
    for (group = firstBlock; group <= lastBlock; group += 4) {
      count = Math.min(4, lastBlock - group + 1)
      for (i = 0; i < count; ++i) {
        block = group + i
        slot = block & 3
        if (
          gpu_slotUsed[slot] !== 0 &&
          gpu_slotBlock[slot] === block &&
          gpu_slotWritten[slot] !== 0
        ) {
          for (k = 0; k < 16; k++) {
            gpu_blockRead[i * 16 + k] = gpu_slotData[slot * 16 + k]
          }
        } else {
          from = Memory_Offset(block << 4)
          for (k = 0; k < 16; k++) {
            gpu_blockRead[i * 16 + k] = HEAPU8[from + k]
          }
        }
      }
      for (i = 0; i < count; ++i) {
        for (k = 0; k < 16; ++k) {
          addr = ((group + i) << 4) + k
          dst = addr + delta
          slot = (dst >> 4) & 3
          if (gpu_slotUsed[slot] === 0 || gpu_slotBlock[slot] !== dst >> 4) {
            gpu_WriteOutSlot(slot)
            gpu_slotUsed[slot] = 1
            gpu_slotBlock[slot] = dst >> 4
            gpu_slotWritten[slot] = 0
          }
          gpu_slotData[slot * 16 + (dst & 15)] = gpu_blockRead[i * 16 + k]
          if (addr >= srcAddr && addr - srcAddr < bytes) {
            gpu_slotWritten[slot] |= 1 << (dst & 15)
          }
        }
      }
    }
    for (i = 0; i < 4; i++) {
      gpu_WriteOutSlot(i)
    }
  }

  // How many bytes there are from a to where its 2 MB of VRAM end.
  function gpu_MirrorRoom(a) {
    return (a & 0x3f800000) === VRAM_START
      ? VRAM_SIZE - (a & (VRAM_SIZE - 1))
      : 0x7fffffff
  }

  // memmove between addresses of the PSP. The mirrors of VRAM are not next to each
  // other in the heap, so a range that goes through more than one is split.
  function gpu_Memmove(dst, src, size) {
    var n
    var d
    var s
    var end
    while (size > 0) {
      n = Math.min(size, gpu_MirrorRoom(dst), gpu_MirrorRoom(src))
      d = Memory_Offset(dst)
      s = Memory_Offset(src)
      if (n <= 256 && ((d | s | n) & 3) === 0 && (d + n <= s || s + n <= d)) {
        // The rows of a small transfer: no views.
        d >>= 2
        s >>= 2
        end = s + (n >> 2)
        while (s < end) {
          HEAP32[d++] = HEAP32[s++]
        }
      } else {
        HEAPU8.set(HEAPU8.subarray(s, s + n), d)
      }
      dst += n
      src += n
      size -= n
    }
  }

  // For VRAM, we wrap around when outside valid memory (mirrors still work.)
  function gpu_WrapVRAM(a) {
    return (a & 0x04800000) === 0x04800000 ? a - 0x00800000 : a
  }

  // A row where the source or the destination go past the end of VRAM. We can wrap
  // at any point, so along with overlap this gets a bit complicated. We're just
  // going to do this the slow and easy way.
  function gpu_BlockTransferWrappedRow(srcLine, dstLine, bytes) {
    var srcPos = srcLine
    var dstPos = dstLine
    var i
    var chunk
    var srcValid
    var dstValid
    var both
    var exclusive
    var wrapped
    for (i = 0; i < bytes; i += 64) {
      chunk = Math.min(64, bytes - i)
      srcValid = Memory_ValidSize(srcPos, chunk)
      dstValid = Memory_ValidSize(dstPos, chunk)
      // First chunk, for which both are valid.
      both = Math.min(srcValid, dstValid)
      gpu_Memmove(dstPos, srcPos, both)
      // Now, whichever side has more valid (or the rest, if only one side must
      // wrap.)
      exclusive = Math.max(srcValid, dstValid) - both
      if (srcValid >= dstValid) {
        gpu_Memmove(VRAM_START, srcLine + both, exclusive)
      } else {
        gpu_Memmove(dstLine + both, VRAM_START, exclusive)
      }
      // Finally, if both src and dst wrapped, that portion.
      wrapped = chunk - both - exclusive
      if (srcValid >= dstValid) {
        gpu_Memmove(VRAM_START + exclusive, VRAM_START, wrapped)
      } else {
        gpu_Memmove(VRAM_START, VRAM_START + exclusive, wrapped)
      }
      srcPos = gpu_WrapVRAM(srcPos + chunk)
      dstPos = gpu_WrapVRAM(dstPos + chunk)
    }
  }

  // This is a block transfer between RAM and VRAM, or vice versa.
  function gpu_Execute_BlockTransferStart() {
    gpu_Flush()
    gstate_c.framebufFormat = gstate_FrameBufFormat()
    gpu_DoBlockTransfer(gstate_c.skipDrawReason)
  }

  function gpu_DoBlockTransfer(skipDrawReason) {
    var srcBase = gpu_WrapVRAM(gstate_getTransferSrcAddress())
    var srcStride = gstate_getTransferSrcStride()
    var dstBase = gpu_WrapVRAM(gstate_getTransferDstAddress())
    var dstStride = gstate_getTransferDstStride()
    var srcX = gstate_getTransferSrcX()
    var srcY = gstate_getTransferSrcY()
    var dstX = gstate_getTransferDstX()
    var dstY = gstate_getTransferDstY()
    var width = gstate_getTransferWidth()
    var height = gstate_getTransferHeight()
    var bpp = gstate_getTransferBpp()
    gpuStats.perFrame.numBlockTransfers++
    // Tell the framebuffer manager to take action if possible. If it does the
    // entire thing, there is nothing to copy.
    if (
      !gl ||
      !framebufferManager_NotifyBlockTransferBefore(
        dstBase,
        dstStride,
        dstX,
        dstY,
        srcBase,
        srcStride,
        srcX,
        srcY,
        width,
        height,
        bpp,
        skipDrawReason
      )
    ) {
      gpu_CopyBlock(
        srcBase + (srcY * srcStride + srcX) * bpp,
        srcStride * bpp,
        dstBase + (dstY * dstStride + dstX) * bpp,
        dstStride * bpp,
        width * bpp,
        height
      )
      if (gl) {
        // Fixes Gran Turismo's funky text issue, since it overwrites the current
        // texture.
        textureCache_Invalidate(
          dstBase + (dstY * dstStride + dstX) * bpp,
          height * dstStride * bpp,
          GPU_INVALIDATE_HINT
        )
        framebufferManager_NotifyBlockTransferAfter(
          dstBase,
          dstStride,
          dstX,
          dstY,
          srcBase,
          srcStride,
          srcX,
          srcY,
          width,
          height,
          bpp,
          skipDrawReason
        )
      }
    }
    // TODO: Correct timing appears to be 1.9, but erring a bit low since some of
    // our other timing is inaccurate.
    gpu_cyclesExecuted += Math.floor((height * width * bpp * 16) / 10)
  }

  // The copy itself. Strides and widths in bytes.
  function gpu_CopyBlock(src, srcStride, dst, dstStride, bytes, height) {
    var srcSize = (height - 1) * srcStride + bytes
    var dstSize = (height - 1) * dstStride + bytes
    var overlap = src + srcSize > dst && dst + dstSize > src
    var srcValid = Memory_IsValidRange(src, srcSize)
    var dstValid = Memory_IsValidRange(dst, dstSize)
    var srcWraps = Memory_IsVRAMAddress(src) && !srcValid
    var dstWraps = Memory_IsVRAMAddress(dst) && !dstValid
    var s
    var d
    var y
    if (!(srcValid || srcWraps) || !(dstValid || dstWraps)) {
      // This seems to cause the GE to require a break/reset on a PSP. Looking at
      // reports, this is entirely noise from garbage executed as display lists.
      ERROR_LOG("G3D", "Block transfer invalid: %08x -> %08x", src, dst)
      return
    }
    if (!overlap && srcValid && dstValid) {
      if (srcStride === dstStride && bytes === srcStride) {
        // Simple case: just a straight copy, no overlap or wrapping.
        gpu_Memmove(dst, src, bytes * height)
        return
      }
      for (y = 0; y < height; y++) {
        gpu_Memmove(dst + y * dstStride, src + y * srcStride, bytes)
      }
      return
    }
    // This path means we have either src/dst overlap, OR one or both of src and
    // dst wrap. This should be uncommon so it's the slowest path.
    for (y = 0; y < height; y++) {
      // If we already passed a wrap, we can use the quicker path.
      s = gpu_WrapVRAM(src + y * srcStride)
      d = gpu_WrapVRAM(dst + y * dstStride)
      if (!Memory_IsValidRange(s, bytes) || !Memory_IsValidRange(d, bytes)) {
        // There's a wrap inside this line.
        gpu_BlockTransferWrappedRow(s, d, bytes)
      } else if (
        s < d + bytes &&
        d < s + bytes &&
        gpu_WholeBlocksValid(s, bytes) &&
        gpu_WholeBlocksValid(d, bytes)
      ) {
        gpu_BlockTransferOverlappingRow(s, d, bytes)
      } else {
        gpu_Memmove(d, s, bytes)
      }
    }
  }

  // The whole blocks the GE reads and writes.
  function gpu_WholeBlocksValid(a, bytes) {
    var start = a & ~15
    return Memory_IsValidRange(start, ((a + bytes + 15) & ~15) - start)
  }

  // What the rest of the emulator does to the memory ---------------------------

  // Returns whether the copy has been made.
  function gpu_PerformMemoryCopy(dest, src, size, flags) {
    var valid
    if (!gpu_active || size === 0 || !Memory_IsValidAddress(dest)) {
      // If dest is not a valid address, just ignore.
      return false
    }
    // Check for invalid memory range. Should we reject? For now, let's clamp it.
    valid = Memory_ValidSize(dest, size)
    if (valid < size) {
      ERROR_LOG("G3D", "PerformMemoryCopy: bad range %08x, size %d", dest, size)
      size = valid
    }
    // Track stray copies of a framebuffer in RAM. MotoGP does this. Depth buffers
    // are usually above the color range, so requested depth copies always go
    // through.
    if (
      flags & GPUCopyFlag_DEPTH_REQUESTED ||
      framebufferManager_MayIntersectFramebufferColor(src) ||
      framebufferManager_MayIntersectFramebufferColor(dest)
    ) {
      if (
        !framebufferManager_NotifyFramebufferCopy(
          src,
          dest,
          size,
          flags,
          gstate_c.skipDrawReason
        )
      ) {
        // We use matching values in PerformReadbackToMemory and
        // PerformWriteColorFromMemory. Since they're identical we don't need to
        // copy.
        if (dest !== src && Memory_IsValidRange(src, size)) {
          gpu_Memmove(dest, src, size)
        }
      }
      gpu_InvalidateCache(dest, size, GPU_INVALIDATE_HINT)
      return true
    }
    gpu_InvalidateCache(dest, size, GPU_INVALIDATE_HINT)
    return false
  }

  // Returns whether the memory has been set.
  function gpu_PerformMemorySet(dest, v, size) {
    var valid
    if (!gpu_active || size === 0 || !Memory_IsValidAddress(dest)) {
      return false
    }
    valid = Memory_ValidSize(dest, size)
    if (valid < size) {
      ERROR_LOG("G3D", "PerformMemorySet: bad range %08x, size %d", dest, size)
      size = valid
    }
    // This may indicate a memset, usually to 0, of a framebuffer.
    if (framebufferManager_MayIntersectFramebufferColor(dest)) {
      Memory_Memset(dest, v, size)
      if (
        !framebufferManager_NotifyFramebufferCopy(
          dest,
          dest,
          size,
          GPUCopyFlag_MEMSET,
          gstate_c.skipDrawReason
        )
      ) {
        gpu_InvalidateCache(dest, size, GPU_INVALIDATE_HINT)
      }
      return true
    }
    // Or perhaps a texture, let's invalidate.
    gpu_InvalidateCache(dest, size, GPU_INVALIDATE_HINT)
    return false
  }

  function gpu_PerformDelayedReadbackToMemory(dest, size) {
    if (!gpu_active) {
      return false
    }
    // OLD_DATA_OK: what was read of an earlier frame does.
    return framebufferManager_ReadbackFramebufferRows(dest, size, true)
  }

  function gpu_PerformReadbackToMemory(dest, size) {
    if (Memory_IsVRAMAddress(dest)) {
      return gpu_PerformMemoryCopy(
        dest,
        dest,
        size,
        GPUCopyFlag_FORCE_DST_MATCH_MEM
      )
    }
    return false
  }

  function gpu_PerformWriteColorFromMemory(dest, size) {
    if (Memory_IsVRAMAddress(dest)) {
      return gpu_PerformMemoryCopy(
        dest,
        dest,
        size,
        GPUCopyFlag_FORCE_SRC_MATCH_MEM | GPUCopyFlag_DEBUG_NOTIFIED
      )
    }
    return false
  }

  function gpu_PerformWriteFormattedFromMemory(
    addr,
    size,
    frameWidth,
    format,
    rectWidth
  ) {
    var written = false
    gpu_NoteVideoRange(
      addr,
      size,
      rectWidth * BufferFormatBytesPerPixel(format)
    )
    if (gpu_active && Memory_IsVRAMAddress(addr)) {
      written = framebufferManager_PerformWriteFormattedFromMemory(
        addr,
        size,
        frameWidth,
        format,
        rectWidth
      )
    }
    // SAFE also uploads a whole framebuffer starting at addr from memory, which a
    // written rectangle makes unnecessary. FORCE invalidates the textures the same
    // way without it.
    gpu_InvalidateCache(
      addr,
      size,
      written ? GPU_INVALIDATE_FORCE : GPU_INVALIDATE_SAFE
    )
  }

  function gpu_PerformWriteRectFromMemory(addr, stride, width, height, format) {
    var bpp = BufferFormatBytesPerPixel(format)
    if (gpu_active && Memory_IsVRAMAddress(addr)) {
      framebufferManager_WriteRectFromMemory(
        addr,
        height * stride * bpp,
        stride,
        format,
        width
      )
    }
    gpu_InvalidateCache(
      addr,
      ((height - 1) * stride + width) * bpp,
      GPU_INVALIDATE_SAFE
    )
  }

  function gpu_PerformReadbackStencilToMemory(dest, size) {
    return (
      gpu_active &&
      Memory_IsVRAMAddress(dest) &&
      framebufferManager_MayIntersectFramebufferColor(dest) &&
      framebufferManager_ReadbackStencilToMemory(dest, size)
    )
  }

  function gpu_PerformWriteStencilFromMemory(dest, size, flags) {
    if (gpu_active && framebufferManager_MayIntersectFramebufferColor(dest)) {
      framebufferManager_PerformWriteStencilFromMemory(dest, size, flags)
      return true
    }
    return false
  }

  function gpu_InvalidateCache(addr, size, type) {
    if (!gpu_active) {
      return
    }
    if (size > 0) {
      textureCache_Invalidate(addr, size, type)
    } else {
      textureCache_InvalidateAll(type)
    }
    // Vempire invalidates (with writeback) after drawing, but before blitting.
    if (
      type === GPU_INVALIDATE_SAFE &&
      framebufferManager_MayIntersectFramebufferColor(addr)
    ) {
      framebufferManager_UpdateFromMemory(addr, size)
    }
  }

  // The display ---------------------------------------------------------------

  function gpu_SetDisplayFramebuffer(framebuf, stride, format) {
    if (gpu_active) {
      framebufferManager_SetDisplayFramebuffer(framebuf, stride, format)
    }
  }

  // JS: hleEnterVblank (display.js) asks this once for each flip, and here is where
  // the flips are counted: gpuStats.totals.numFlips, the clock of the caches.
  function gpu_FramebufferDirty() {
    var dirty = !gpu_active || framebufferManager_ConsumeDisplayDirty(false)
    if (dirty) {
      gpuStats.totals.numFlips++
    }
    return dirty
  }

  function gpu_FramebufferReallyDirty() {
    return !gpu_active || framebufferManager_ConsumeDisplayDirty(true)
  }

  function gpu_SetCurFramebufferDirty(dirty) {
    gpu_curFramebufferDirty = dirty
  }

  function gpu_PrepareCopyDisplayToOutput() {
    if (gpu_active) {
      // Flush anything left over.
      gpu_Flush()
      framebufferManager_PrepareCopyDisplayToOutput(gpu_curFramebufferDirty)
    }
    gpu_copyPrepared = true
  }

  // JS: prepares the copy too when the caller hasn't.
  function gpu_CopyDisplayToOutput() {
    if (!gpu_copyPrepared) {
      gpu_PrepareCopyDisplayToOutput()
    }
    gpu_copyPrepared = false
    if (gpu_active) {
      framebufferManager_CopyDisplayToOutput()
    }
    gpu_curFramebufferDirty = false
  }

  function gpu_PresentedThisFrame() {
    return gpu_active && framebufferManager_PresentedThisFrame()
  }

  function gpu_GetFramebufferManagerCommon() {
    return gpu_active
  }

  // The WebGL context was lost, and it came back: with nothing in it. The texture
  // cache and the framebuffer manager hear of it on their own.
  function gpu_DeviceLost() {
    if (gpu_active) {
      shaderManager_DeviceLost()
      drawEngine_DeviceLost()
    }
  }

  function gpu_DeviceRestore() {
    if (!gpu_active) {
      return
    }
    gpu_displayResized = true // re-check display bounds.
    gpu_renderResized = true
    shaderManager_DeviceRestore()
    drawEngine_DeviceRestore()
    gstate_SetUseFlags(gpu_CheckGPUFeatures())
    gpu_UpdateCmdInfo()
    gstate_Dirty(DIRTY_ALL)
  }
