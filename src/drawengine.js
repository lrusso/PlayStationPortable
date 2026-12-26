  // GPU/Common/DrawEngineCommon.cpp, GPU/GLES/DrawEngineGLES.cpp,
  // GPU/Common/IndexGenerator.cpp: queues the draws, merges them, decodes their
  // vertices and draws them. (The software depth raster is left out.)
  //
  // The interface for the other sections. An output pointer of the C++ is a
  // global of this section, read right after the call. "verts" and "inds" are
  // PSP addresses (Numbers); inds = 0 when the draw has no indices.
  //
  // For gpucommon.js:
  //   drawEngine_GetVertexDecoder(vertTypeID) -> dec: dec.VertexSize(), dec.posoff
  //   drawEngine_TestBoundingBoxThrough(prim, verts, inds, count, dec, vertType,
  //     flags) -> bool; sets drawEngine_bytesRead, drawEngine_clipInfoFlags
  //   drawEngine_TestBoundingBoxFast(cullMatrix, verts, inds, count, dec,
  //     vertType) -> bool; sets drawEngine_clipInfoFlags
  //   drawEngine_UncheckedClipInfoFlags() -> flags
  //   drawEngine_SubmitPrim(verts, inds, prim, count, dec, vertTypeID,
  //     clockwise, clipInfoFlags) -> bool; sets drawEngine_bytesRead
  //   drawEngine_SkipPrim(prim, count, dec); sets drawEngine_bytesRead
  //   drawEngine_ExtendNonIndexedPrim(cmdAddr, stallAddr, dec, vertTypeID,
  //     clockwise, isTriangle, clipInfoFlags, maxVerts) -> commands executed;
  //     cmdAddr and stallAddr are byte addresses; sets drawEngine_bytesRead
  //   drawEngine_SubmitCurve(verts, inds, surface, vertType), with surface =
  //     new BezierSurface() or new SplineSurface() (spline.js) and the fields of
  //     the C++ (tess_u, num_points_u, type_u...); sets drawEngine_bytesRead
  //   drawEngine_TestBoundingBox(verts, inds, count, dec, vertType) -> bool
  //   drawEngine_EstimateThroughPrimSafeSize(verts, inds, prim, count, dec,
  //     vertType) -> bool; sets drawEngine_safeWidth, drawEngine_safeHeight
  //   drawEngine_DispatchSubmitImm(prim, buffer, vertexCount, cullMode,
  //     continuation): buffer is an array of { x, y, z, pos_w, u, v, uv_w, fog,
  //     color0_32, color1_32 }
  //   drawEngine_Flush, FlushSkin, HasQueuedDraws, Init, Shutdown, BeginFrame,
  //     EndFrame, NotifyConfigChanged, GetNumDrawCalls
  // For statemapping.js, which has drawEngine_ApplyDrawState(prim) and
  // drawEngine_ApplyDrawStateLate(setStencil, stencilValue):
  //   drawEngine_pipelineState (new ComputedPipelineState()),
  //   drawEngine_vpAndScissor, drawEngine_stencilState, drawEngine_fboTexBound,
  //   drawEngine_dirtyRequiresRecheck, drawEngine_UpdateEverUsedEqualDepth(func),
  //   drawEngine_ApplyFramebufferRead() -> FBO_TEX_*,
  //   drawEngine_ShaderReadBindFlags()
  // For the shaders: shaderManager_ApplyVertexShader(useHWTransform, vertexType,
  //   clipInfoFlags, drawEngine_vsid) -> an object with useHWTransform, or null;
  //   shaderManager_ApplyFragmentShader(drawEngine_vsid, vshader,
  //   drawEngine_pipelineState, clipInfoFlags, pixelMapped) -> null if it fails.
  //   Attributes: 0 position (vec3, vec4 in software), 1 texcoord (vec2, vec3
  //   in software), 2 color0, 3 color1 (software only), 4 normal, 7 fog
  //   (software only). There are no weights: the decoder skins. 5 and 6 are
  //   cpulit0 and cpulit1 (ATTR_CPU_LIT0 and 1 of the C++), there only when
  //   clipInfoFlags has ClipInfoFlags_CpuLit.
  //
  // JS: left out: the software depth raster, virtual reality, the camera hacks
  // and the functions for the debugger. "de_" is private to this section.

  // DrawEngineCommon.h: FBOTexState
  var FBO_TEX_NONE = 0
  var FBO_TEX_COPY_BIND_TEX = 1
  var FBO_TEX_READ_FRAMEBUFFER = 2

  // How many vertices the buffers hold.
  var VERTEX_BUFFER_MAX = 65536
  // JS: WebGL 2 always takes the index 65535 as a restart of the primitive, so what
  // is merged or expanded stops before it.
  var DE_VERTS_MAX = 65535
  // How many points, lines or rectangles fit, with 4 vertices each.
  var DE_QUADS_MAX = 16383
  var DE_INDEX_BUFFER_COUNT = 65536 * 6 * 6
  var DE_DEFERRED_VERTS = 128
  var DE_DEFERRED_INDS = 512

  // de_vertClass
  var VERT_BEHIND_NEAR = 1
  var VERT_BEYOND_FAR = 2

  // The outputs of the functions (see above).
  var drawEngine_bytesRead = 0
  var drawEngine_clipInfoFlags = 0
  var drawEngine_behindNear = false
  var drawEngine_safeWidth = 0
  var drawEngine_safeHeight = 0

  var drawEngine_pipelineState = null
  var drawEngine_vpAndScissor = null
  var drawEngine_stencilState = null
  var drawEngine_fboTexBound = false
  var drawEngine_dirtyRequiresRecheck = 0
  var drawEngine_vsid = null

  // The big buffers, made once.
  var de_decoded = null
  var de_decIndex = null
  var de_transformed = null
  var de_transformedExpanded = null
  var de_bboxCorners = null
  var de_bboxTemp = null
  var de_bboxVerts = null

  var de_decoders = {}
  var de_useHWTransform = true
  var de_everUsedEqualDepth = false

  var de_drawVerts = []
  var de_drawVertexOffsets = new Int32Array(DE_DEFERRED_VERTS)
  var de_drawInds = []
  var de_dec = null
  var de_lastVType = null
  var de_numDrawVerts = 0
  var de_numDrawInds = 0
  var de_vertexCountInDrawCalls = 0
  // How many vertices software transform expands the queued points, lines and
  // rectangles to (4 per point, line or rectangle).
  var de_expandedVerts = 0
  // How many vertices DecodeVerts will produce for the queued draws.
  var de_numVertsToDecode = 0
  var de_decodeVertsCounter = 0
  var de_decodeIndsCounter = 0
  var de_seenPrims = 0
  var de_anyCCWOrIndexed = false
  var de_numDecodedVerts = 0
  var de_prevPrim = GE_PRIM_INVALID

  var de_flags = 0 // clipInfoFlags_
  var de_lastFlags = 0
  var de_lastUseHwTransform = true
  var de_lastCpuLit = false

  // What DecodeIndsAndGetData returns.
  var de_prim = 0
  var de_vertexCount = 0
  var de_useElements = false

  // Of the vertices themselves (see drawEngine_SubmitCurve and SubmitImm): their
  // address is an offset in host, a VertexBuffer, when there is one, and that of
  // the indices an offset in de_decIndex.
  function DeferredVerts() {
    this.verts = 0
    this.host = null
    this.uvScale = new UVScale()
    this.vertexCount = 0
    this.indexLowerBound = 0
    this.indexUpperBound = 0
    // Already in decoded form (a tessellated curve).
    this.predecoded = false
  }

  function DeferredInds() {
    this.inds = 0
    this.host = null
    this.vertexCount = 0
    this.vertDecodeIndex = 0 // in de_drawVerts, to look up the offset
    this.indexType = 0
    this.prim = 0
    this.clockwise = true
    this.offset = 0
  }

  // GPUStateSIMDUtil.h
  function LoadUVScaleOffset(out) {
    out.uScale = getFloat24(gstate[0x48])
    out.vScale = getFloat24(gstate[0x49])
    out.uOff = getFloat24(gstate[0x4a])
    out.vOff = getFloat24(gstate[0x4b])
  }

  // ShaderId.h. Both of these assume that it is not through mode.
  // Each side on its own, like the clip planes: Pursuit Force's sky has min 0 and
  // max 300, and the PSP drops it past 300.
  function needFragmentMinMaxClipping() {
    return gstate_getDepthRangeMin() !== 0 || gstate_getDepthRangeMax() !== 0xffff
  }

  // If the depth clip isn't enabled, clamping does not happen, instead fragments are
  // culled as normal.
  function needFragmentDepthClamp() {
    return (
      (gstate_getDepthRangeMin() === 0 || gstate_getDepthRangeMax() === 0xffff) &&
      gstate_isDepthClipEnabled()
    )
  }

  // The vertices and indices for the GPU ----------------------------------------
  //
  // JS: instead of the push buffers, every upload takes a buffer of its own, of a
  // size that is a power of 2, that no draw has used for some frames: the GPU is
  // done with it, so writing it neither waits nor makes the browser copy it. There
  // end up being as many as those frames need.
  var DE_FRAMES_IN_FLIGHT = 3
  var DE_MIN_CLASS = 11 // 2 KB
  var de_frame = 0
  var de_vertexRings = []
  var de_indexRings = []
  var de_zeroCpuLitBuffer = null

  function StreamRing(size) {
    this.size = size
    this.buffers = []
    this.frames = []
    // The next one to use: always the one unused for the longest.
    this.pos = 0
  }

  // target: gl.ARRAY_BUFFER or gl.ELEMENT_ARRAY_BUFFER. data: a Uint8Array, for
  // size bytes from its start. The buffer stays bound.
  function de_Upload(target, data, size) {
    var isIndex = target === 0x8893
    var rings = isIndex ? de_indexRings : de_vertexRings
    var c = Math.max(32 - clz32(size - 1), DE_MIN_CLASS)
    var ring = rings[c]
    var pos
    var b
    if (!ring) {
      ring = rings[c] = new StreamRing(1 << c)
    }
    pos = ring.pos
    if (
      ring.buffers.length === 0 ||
      ring.frames[pos] > de_frame - DE_FRAMES_IN_FLIGHT
    ) {
      b = gl.createBuffer()
      ring.buffers.splice(pos, 0, b)
      ring.frames.splice(pos, 0, de_frame)
    } else {
      b = ring.buffers[pos]
      ring.frames[pos] = de_frame
      if (isIndex) {
        glc_BindElementBuffer(b)
      } else {
        glc_BindArrayBuffer(b)
      }
      b = null
    }
    ring.pos = pos + 1 < ring.buffers.length ? pos + 1 : 0
    if (b) {
      if (isIndex) {
        glc_BindElementBuffer(b)
      } else {
        glc_BindArrayBuffer(b)
      }
      gl.bufferData(target, ring.size, 0x88e8) // DYNAMIC_DRAW
    }
    if (glcaps.webgl2) {
      gl.bufferSubData(target, 0, data, 0, size)
    } else {
      gl.bufferSubData(target, 0, data.subarray(0, size))
    }
  }

  // Deletes what hasn't been used for a while, or everything.
  function de_TrimRings(rings, all) {
    var i
    var j
    var ring
    for (i = 0; i < rings.length; i++) {
      ring = rings[i]
      if (!ring) {
        continue
      }
      for (j = ring.buffers.length - 1; j >= 0; j--) {
        if (all || ring.frames[j] < de_frame - 120) {
          glc_DeleteBuffer(ring.buffers[j])
          ring.buffers.splice(j, 1)
          ring.frames.splice(j, 1)
          if (j < ring.pos) {
            ring.pos--
          }
        }
      }
      if (ring.pos >= ring.buffers.length) {
        ring.pos = 0
      }
    }
  }

  // The formats of the attributes (GLComp): type, count, normalized, by DEC_*.
  // JS: the counts of the 8 and 16-bit normals are 4, as there.
  var de_attribType = [
    0, 0x1406, 0x1406, 0x1406, 0x1406, 0x1400, 0x1402, 0x1401, 0x1401, 0x1401,
    0x1401, 0x1403, 0x1403, 0x1403, 0x1403,
  ]
  var de_attribCount = [0, 1, 2, 3, 4, 4, 4, 1, 2, 3, 4, 1, 2, 3, 4]

  function de_Attrib(location, fmt, stride, offset) {
    if (fmt !== DEC_NONE) {
      gl.vertexAttribPointer(
        location,
        de_attribCount[fmt],
        de_attribType[fmt],
        fmt > DEC_FLOAT_4,
        stride,
        offset
      )
      return 1 << location
    }
    return 0
  }

  // Of the array buffer that is bound. Returns the mask of the attributes.
  function drawEngine_SetupDecFmtForDraw(fmt) {
    var stride = fmt.stride
    return (
      de_Attrib(0, DEC_FLOAT_3, stride, fmt.posoff) |
      de_Attrib(1, fmt.uvfmt, stride, fmt.uvoff) |
      de_Attrib(2, fmt.c0fmt, stride, fmt.c0off) |
      de_Attrib(3, fmt.c1fmt, stride, fmt.c1off) |
      de_Attrib(4, fmt.nrmfmt, stride, fmt.nrmoff)
    )
  }

  // IndexGenerator --------------------------------------------------------------

  var de_indexCount = 0

  function IndexGenerator_PrimCompatible(prim1, prim2) {
    if (prim1 === GE_PRIM_INVALID || prim2 === GE_PRIM_KEEP_PREVIOUS) {
      return true
    }
    return (
      IndexGenerator_GeneralPrim(prim1) === IndexGenerator_GeneralPrim(prim2)
    )
  }

  function IndexGenerator_GeneralPrim(prim) {
    switch (prim) {
      case GE_PRIM_LINE_STRIP:
        return GE_PRIM_LINES
      case GE_PRIM_TRIANGLE_STRIP:
      case GE_PRIM_TRIANGLE_FAN:
        return GE_PRIM_TRIANGLES
      default:
        return prim
    }
  }

  // The indices are cut to 16 bits when they are stored.
  function IndexGenerator_AddPrim(prim, count, offset, clockwise) {
    var out = de_decIndex
    var o = de_indexCount
    var v1 = clockwise ? 1 : 2
    var v2 = clockwise ? 2 : 1
    var end
    var i
    switch (prim) {
      case GE_PRIM_POINTS:
        end = offset + count
        for (i = offset; i < end; i++) {
          out[o++] = i
        }
        break
      case GE_PRIM_LINES:
      case GE_PRIM_RECTANGLES:
        // Disregard the last one if there's an odd number.
        end = offset + (count & ~1)
        for (i = offset; i < end; i++) {
          out[o++] = i
        }
        break
      case GE_PRIM_LINE_STRIP:
        end = offset + count - 1
        for (i = offset; i < end; i++) {
          out[o] = i
          out[o + 1] = i + 1
          o += 2
        }
        break
      case GE_PRIM_TRIANGLES:
        end = offset + count
        for (i = offset; i < end; i += 3) {
          out[o] = i
          out[o + 1] = i + v1
          out[o + 2] = i + v2
          o += 3
        }
        break
      case GE_PRIM_TRIANGLE_STRIP:
        // Every other triangle is wound the other way. When clockwise, the last vertex
        // of each one, the provoking one, stays the last.
        end = offset + count - 2
        for (i = offset; i + 1 < end; i += 2) {
          out[o] = i
          out[o + 1] = i + v1
          out[o + 2] = i + v2
          out[o + 3] = i + v2
          out[o + 4] = i + v1
          out[o + 5] = i + 3
          o += 6
        }
        if (i < end) {
          out[o] = i
          out[o + 1] = i + v1
          out[o + 2] = i + v2
          o += 3
        }
        break
      case GE_PRIM_TRIANGLE_FAN:
        end = offset + count - 2
        for (i = offset; i < end; i++) {
          out[o] = offset
          out[o + 1] = i + v1
          out[o + 2] = i + v2
          o += 3
        }
        break
    }
    de_indexCount = o
  }

  // inds: the array to read, from p on, every step elements. (Of the 32-bit indices
  // it reads the low half: the PSP ignores the upper 16 bits.)
  function IndexGenerator_TranslatePrim(prim, count, inds, p, step, offset, clockwise) {
    var out = de_decIndex
    var o = de_indexCount
    var v1 = clockwise ? step : 2 * step
    var v2 = clockwise ? 2 * step : step
    var end
    var first
    var t
    switch (prim) {
      case GE_PRIM_POINTS:
        end = p + count * step
        for (; p < end; p += step) {
          out[o++] = offset + inds[p]
        }
        break
      case GE_PRIM_LINES:
      case GE_PRIM_RECTANGLES:
        end = p + (count & ~1) * step
        for (; p < end; p += step) {
          out[o++] = offset + inds[p]
        }
        break
      case GE_PRIM_LINE_STRIP:
        end = p + (count - 1) * step
        for (; p < end; p += step) {
          out[o] = offset + inds[p]
          out[o + 1] = offset + inds[p + step]
          o += 2
        }
        break
      case GE_PRIM_TRIANGLES:
        // Round to whole triangles.
        end = p + (count - (count % 3)) * step
        for (; p < end; p += 3 * step) {
          out[o] = offset + inds[p]
          out[o + 1] = offset + inds[p + v1]
          out[o + 2] = offset + inds[p + v2]
          o += 3
        }
        break
      case GE_PRIM_TRIANGLE_STRIP:
        end = p + (count - 2) * step
        for (; p < end; p += step) {
          out[o] = offset + inds[p]
          out[o + 1] = offset + inds[p + v1]
          out[o + 2] = offset + inds[p + v2]
          o += 3
          t = v1
          v1 = v2
          v2 = t
        }
        break
      case GE_PRIM_TRIANGLE_FAN:
        if (count > 0) {
          first = offset + inds[p]
          end = p + (count - 2) * step
          for (; p < end; p += step) {
            out[o] = first
            out[o + 1] = offset + inds[p + v1]
            out[o + 2] = offset + inds[p + v2]
            o += 3
          }
        }
        break
    }
    de_indexCount = o
  }

  // IndexConverter: where the indices of a draw are. Leaves the array in de_idxHeap
  // (null: no indices), the position of the first one and the step.
  var de_idxHeap = null
  var de_idxPos = 0
  var de_idxStep = 0

  function de_OpenIndices(indexType, inds, host) {
    if (indexType === 0) {
      de_idxHeap = null
      return
    }
    if (host) {
      de_idxHeap = de_decIndex
      de_idxPos = inds >> 1
      de_idxStep = 1
      return
    }
    de_idxPos = Memory_Offset(inds)
    de_idxStep = 1
    if (indexType === 1) {
      de_idxHeap = HEAPU8
      return
    }
    de_idxHeap = HEAPU16
    de_idxPos = de_idxPos >> 1
    if (indexType === 3) {
      de_idxPos = de_idxPos & ~1
      de_idxStep = 2
    }
  }

  // Lifecycle -----------------------------------------------------------------

  function drawEngine_Init() {
    var i
    if (!de_decoded) {
      GEMath_Init()
      de_decoded = new VertexBuffer(VERTEX_BUFFER_MAX * 2 * 36)
      de_decIndex = new Uint16Array(DE_INDEX_BUFFER_COUNT)
      de_transformed = new VertexBuffer(VERTEX_BUFFER_MAX * 40)
      de_transformedExpanded = new VertexBuffer(3 * VERTEX_BUFFER_MAX * 40)
      de_bboxCorners = new VertexBuffer(1026 * 36)
      de_bboxTemp = new VertexBuffer(1026 * 36)
      de_bboxVerts = new Float32Array(1024 * 3)
      for (i = 0; i < DE_DEFERRED_VERTS; i++) {
        de_drawVerts.push(new DeferredVerts())
      }
      for (i = 0; i < DE_DEFERRED_INDS; i++) {
        de_drawInds.push(new DeferredInds())
      }
      drawEngine_pipelineState = new ComputedPipelineState()
      drawEngine_vpAndScissor = new ViewportAndScissor()
      drawEngine_stencilState = new GenericStencilFuncState()
      drawEngine_vsid = new ShaderID()
    }
    de_Reset()
    de_prevPrim = GE_PRIM_INVALID
    de_flags = 0
    de_lastFlags = 0
    de_lastUseHwTransform = true
    de_lastCpuLit = false
    de_everUsedEqualDepth = false
    drawEngine_fboTexBound = false
    drawEngine_dirtyRequiresRecheck = 0
    drawEngine_NotifyConfigChanged()
  }

  function drawEngine_Shutdown() {
    de_Reset()
    if (gl && !glcaps.lost) {
      de_TrimRings(de_vertexRings, true)
      de_TrimRings(de_indexRings, true)
      if (de_zeroCpuLitBuffer) {
        glc_DeleteBuffer(de_zeroCpuLitBuffer)
      }
    }
    drawEngine_DeviceLost()
    de_decoders = {}
    de_dec = null
    de_lastVType = null
    drawEngine_ClearSplineBezierWeights()
  }

  function drawEngine_DeviceLost() {
    de_vertexRings = []
    de_indexRings = []
    de_zeroCpuLitBuffer = null
    drawEngine_fboTexBound = false
  }

  function drawEngine_DeviceRestore() {}

  function drawEngine_NotifyConfigChanged() {
    de_lastVType = null
    de_dec = null
    de_decoders = {}
    de_useHWTransform = g_Config.bHardwareTransform !== false
  }

  function drawEngine_BeginFrame() {
    de_frame++
    if ((de_frame & 63) === 0 && gl && !glcaps.lost) {
      de_TrimRings(de_vertexRings, false)
      de_TrimRings(de_indexRings, false)
    }
  }

  function drawEngine_EndFrame() {}

  // Note that vertTypeID should be computed using GetVertTypeID().
  function drawEngine_GetVertexDecoder(vertTypeID) {
    var dec = de_decoders[vertTypeID]
    if (!dec) {
      dec = de_decoders[vertTypeID] = new VertexDecoder()
      dec.SetVertexType(vertTypeID)
    }
    return dec
  }

  // Most flushes find nothing queued, so gpu_Flush() asks before.
  function drawEngine_HasQueuedDraws() {
    return de_numDrawVerts !== 0
  }

  function drawEngine_GetNumDrawCalls() {
    return de_numDrawVerts
  }

  function drawEngine_FlushSkin() {
    if (de_dec !== null && de_dec.skinInDecode) {
      de_DecodeVerts(de_dec)
    }
  }

  function drawEngine_UpdateEverUsedEqualDepth(comp) {
    if (
      comp === GE_COMP_EQUAL ||
      comp === GE_COMP_NOTEQUAL ||
      comp === GE_COMP_LEQUAL ||
      comp === GE_COMP_GEQUAL
    ) {
      de_everUsedEqualDepth = true
    }
  }

  function drawEngine_ApplyFramebufferRead() {
    gstate_Dirty(DIRTY_SHADERBLEND)
    if (gstate_Use(GPU_USE_FRAMEBUFFER_FETCH)) {
      return FBO_TEX_READ_FRAMEBUFFER
    }
    gpuStats.perFrame.numCopiesForShaderBlend++
    return FBO_TEX_COPY_BIND_TEX
  }

  function drawEngine_ShaderReadBindFlags() {
    // The mask forces blending and the logic op into the shader too, so check what
    // the GE asks for.
    var maskOnly =
      drawEngine_pipelineState.maskState.applyFramebufferRead &&
      !gstate_isAlphaBlendEnabled() &&
      !(gstate_isLogicOpEnabled() && gstate_getLogicOp() !== GE_LOGIC_COPY)
    return (
      BINDFBCOLOR_MAY_COPY |
      (maskOnly ? BINDFBCOLOR_MASK_READ : 0) |
      BINDFBCOLOR_UNCACHED
    )
  }

  // Immediate vertices ----------------------------------------------------------

  // Instead of plumbing through properly (we'd need to inject these pretransformed
  // vertices in the middle of the software transform, which would take a lot of
  // refactoring), we'll cheat and just turn these into through vertices.
  // Since the only known use is Thrillville and it only uses it to clear, we just
  // use color and pos.
  var de_immBuffer = null

  function drawEngine_DispatchSubmitImm(prim, buffer, vertexCount, cullMode, continuation) {
    var dirty =
      DIRTY_VERTEXSHADER_STATE |
      DIRTY_FRAGMENTSHADER_STATE |
      DIRTY_RASTER_STATE |
      DIRTY_VIEWPORTSCISSOR_STATE
    var vertTypeID = GetVertTypeID(
      GE_VTYPE_TC_FLOAT | GE_VTYPE_POS_FLOAT | GE_VTYPE_COL_8888 | GE_VTYPE_THROUGH,
      0
    )
    var prevThrough = gstate_isModeThrough()
    var clockwise = !gstate_isCullEnabled() || gstate_getCullMode() === cullMode
    var i
    var o
    var v
    if (!de_immBuffer) {
      de_immBuffer = new VertexBuffer(32 * 24)
    }
    vertexCount = Math.min(vertexCount, 32)
    for (i = 0; i < vertexCount; i++) {
      v = buffer[i]
      o = i * 6
      // Since we're sending through, scale back up to w/h.
      de_immBuffer.F32[o] = v.u * gstate_getTextureWidth(0)
      de_immBuffer.F32[o + 1] = v.v * gstate_getTextureHeight(0)
      de_immBuffer.S32[o + 2] = v.color0_32
      de_immBuffer.F32[o + 3] = v.x
      de_immBuffer.F32[o + 4] = v.y
      de_immBuffer.F32[o + 5] = v.z
    }

    // Code checks this reg directly, not just the vtype ID.
    if (!prevThrough) {
      gstate[0x12] |= GE_VTYPE_THROUGH
      gstate_Dirty(dirty)
    }

    drawEngine_SubmitPrim(
      0,
      0,
      prim,
      vertexCount,
      drawEngine_GetVertexDecoder(vertTypeID),
      vertTypeID,
      clockwise,
      de_flags,
      de_immBuffer
    )
    drawEngine_Flush()

    if (!prevThrough) {
      gstate[0x12] &= ~GE_VTYPE_THROUGH
      gstate_Dirty(dirty)
    }
  }

  // Bounding boxes --------------------------------------------------------------

  // This does the simplest and safest test possible: If all points of a bbox is
  // outside a single of our clipping planes, we reject the box. Tighter bounds would
  // be desirable but would take more calculations. The name is a slight misnomer,
  // because any bounding shape will work, not just boxes.
  function drawEngine_TestBoundingBox(vdata, inds, vertexCount, dec, vertType) {
    var V = de_bboxVerts
    var C = de_bboxCorners.F32
    var m = gstate_c.worldviewproj
    var pos = vertType & GE_VTYPE_POS_MASK
    var in0 = 0
    var in1 = 0
    var in2 = 0
    var in3 = 0
    var in4 = 0
    var in5 = 0
    var left
    var top
    var right
    var bottom
    var xScale
    var yScale
    var xCenter
    var yCenter
    var uvScale
    var stride
    var ip
    var i
    var o
    var p
    var x
    var y
    var z
    var w
    // The scratch buffer is sized for 1024 vertices.
    if (vertexCount > 1024) {
      return true
    }

    // BBOX games:
    // - Outrun 2006
    // - Tekken 6  (FLOAT only)
    // - Smash Court Tennis 3 (All formats)
    // - Need for Speed Carbon
    if (
      inds !== 0 ||
      (vertType & (GE_VTYPE_WEIGHT_MASK | GE_VTYPE_MORPHCOUNT_MASK)) !== 0
    ) {
      // Simplify away indices, bones, and morph before proceeding. Need for Speed
      // Carbon ends up on this path! With a single bone weight.
      GetIndexBounds(inds, vertexCount, inds !== 0 ? vertType : 0)
      if (indexUpperBound > 1024) {
        // The index values are the game's, so the vertexCount cap doesn't bound
        // them. A bbox test over this many verts is counter-productive anyway - say
        // it's visible.
        return true
      }
      uvScale = new UVScale() // We don't care about UV.
      NormalizeVertices(
        de_bboxCorners,
        de_bboxTemp,
        vdata,
        indexLowerBound,
        indexUpperBound,
        uvScale,
        dec,
        vertType
      )
      de_OpenIndices(
        inds !== 0 ? (vertType & GE_VTYPE_IDX_MASK) >> GE_VTYPE_IDX_SHIFT : 0,
        inds,
        null
      )
      ip = de_idxPos
      for (i = 0; i < vertexCount; i++) {
        p = (de_idxHeap ? de_idxHeap[ip] : i) * SV_WORDS
        ip += de_idxStep
        V[i * 3] = C[p + 6]
        V[i * 3 + 1] = C[p + 7]
        V[i * 3 + 2] = C[p + 8]
      }
    } else {
      // Simple, most common case.
      stride = dec.VertexSize()
      p = Memory_Offset(vdata) + dec.posoff
      for (i = 0; i < vertexCount; i++) {
        o = i * 3
        if (pos === GE_VTYPE_POS_8BIT) {
          V[o] = HEAP8[p] / 128
          V[o + 1] = HEAP8[p + 1] / 128
          V[o + 2] = HEAP8[p + 2] / 128
        } else if (pos === GE_VTYPE_POS_16BIT) {
          V[o] = HEAP16[p >> 1] / 32768
          V[o + 1] = HEAP16[(p >> 1) + 1] / 32768
          V[o + 2] = HEAP16[(p >> 1) + 2] / 32768
        } else if (pos === GE_VTYPE_POS_FLOAT) {
          V[o] = HEAPF32[p >> 2]
          V[o + 1] = HEAPF32[(p >> 2) + 1]
          V[o + 2] = HEAPF32[(p >> 2) + 2]
        }
        p += stride
      }
    }

    // Unclear why the top/left is off by a pixel.
    left =
      gstate_getOffsetX() + Math.max(gstate_getRegionX1(), gstate_getScissorX1()) - 1
    top =
      gstate_getOffsetY() + Math.max(gstate_getRegionY1(), gstate_getScissorY1()) - 1
    right =
      gstate_getOffsetX() + Math.min(gstate_getRegionX2(), gstate_getScissorX2()) + 1
    bottom =
      gstate_getOffsetY() + Math.min(gstate_getRegionY2(), gstate_getScissorY2()) + 1

    // This is strange, it seems if the draw box is at all outside the 4096x4096
    // coordinate space, all checks pass. It seems very odd that the hardware would
    // have checks for this.
    if (right >= 4096 || bottom >= 4096 || left < 1 || top < 1) {
      return true
    }

    xScale = gstate_getViewportXScale()
    yScale = gstate_getViewportYScale()
    xCenter = gstate_getViewportXCenter()
    yCenter = gstate_getViewportYCenter()
    // TODO: How accurate should we be?
    for (i = 0; i < vertexCount; i++) {
      o = i * 3
      // The same operations in the same order as Vec3ByMatrix44, in floats.
      x = de_Row(V, o, m, 0)
      y = de_Row(V, o, m, 1)
      z = de_Row(V, o, m, 2)
      w = de_Row(V, o, m, 3)
      if (z >= -w) {
        in4++
      }
      if (z <= w) {
        in5++
      }
      x = fround(fround(x * xScale) + fround(xCenter * w))
      y = fround(fround(y * yScale) + fround(yCenter * w))
      if (x >= fround(left * w)) {
        in0++
      }
      if (x <= fround(right * w)) {
        in1++
      }
      if (y >= fround(top * w)) {
        in2++
      }
      if (y <= fround(bottom * w)) {
        in3++
      }
    }
    // Whether all verts were outside one side.
    if (in0 === 0 || in1 === 0 || in2 === 0 || in3 === 0) {
      return false
    }
    return !gstate_isDepthClipEnabled() || (in4 !== 0 && in5 !== 0)
  }

  // A component of a position by a 4x4 matrix.
  function de_Row(V, o, m, c) {
    return fround(
      fround(fround(V[o] * m[c]) + fround(V[o + 1] * m[c + 4])) +
        fround(fround(V[o + 2] * m[c + 8]) + m[c + 12])
    )
  }

  // Whether ClipCullPrims can clip every triangle of a draw with this state, not
  // needing the clip distance.
  function de_CpuCanClipAll() {
    var uvGen = gstate_getUVGenMode()
    var normalTexGen =
      uvGen === GE_TEXMAP_ENVIRONMENT_MAP ||
      (uvGen === GE_TEXMAP_TEXTURE_MATRIX &&
        gstate_getUVProjMode() === GE_PROJMAP_NORMALIZED_NORMAL)
    return !(gstate_isTextureMapEnabled() && normalTexGen)
  }

  // Whether screen Z from minProjZ to maxProjZ reaches past a depth range that isn't
  // the full one.
  function de_ReachesPastDepthRange(minProjZ, maxProjZ) {
    var min = gstate_getDepthRangeMin()
    var max = gstate_getDepthRangeMax()
    return (min !== 0 && minProjZ < min) || (max !== 0xffff && maxProjZ > max)
  }

  // The results of a bounding box scan: whether any vertex is inside each side of the
  // clipping cube (all: 63), and outside the Z sides; the range of the depth.
  var de_boxInside = 0
  var de_boxOutsideZ = false
  var de_boxBehindNear = false
  var de_boxMinZ = 0
  var de_boxMaxZ = 0

  // H: the array to read, from p on, every stride elements, multiplied by scale.
  // I: the indices (null: none), from ip on.
  function de_ScanBoundingBox(H, p, stride, scale, I, ip, istep, count, m, depthClip) {
    var m0 = m[0]
    var m1 = m[1]
    var m2 = m[2]
    var m3 = m[3]
    var m4 = m[4]
    var m5 = m[5]
    var m6 = m[6]
    var m7 = m[7]
    var m8 = m[8]
    var m9 = m[9]
    var m10 = m[10]
    var m11 = m[11]
    var m12 = m[12]
    var m13 = m[13]
    var m14 = m[14]
    var m15 = m[15]
    var zScale = gstate_getViewportZScale()
    var inside = 0
    var outsideZ = false
    var anyBehind = false
    var behind
    var minZ = Infinity
    var maxZ = -Infinity
    var i
    var q
    var px
    var py
    var pz
    var x
    var y
    var z
    var w
    var d
    for (i = 0; i < count; i++) {
      if (I !== null) {
        q = p + I[ip] * stride
        ip += istep
      } else {
        q = p + i * stride
      }
      px = H[q] * scale
      py = H[q + 1] * scale
      pz = H[q + 2] * scale
      x = px * m0 + py * m4 + (pz * m8 + m12)
      y = px * m1 + py * m5 + (pz * m9 + m13)
      // JS: in floats, as the C++, so that a flat draw stays flat.
      z = fround(
        fround(fround(px * m2) + fround(py * m6)) + fround(fround(pz * m10) + m14)
      )
      w = fround(
        fround(fround(px * m3) + fround(py * m7)) + fround(fround(pz * m11) + m15)
      )
      if (x + w >= 0) {
        inside |= 1
      }
      if (w - x >= 0) {
        inside |= 2
      }
      if (y + w >= 0) {
        inside |= 4
      }
      if (w - y >= 0) {
        inside |= 8
      }
      // We need to add the same culling epsilons as when setting up the cull
      // distances in the vertex shader, so we don't over-cull here.
      d = 0.0000304 / w
      x = z + w + d
      y = w - z + d
      if (x >= 0) {
        inside |= 16
      }
      if (y >= 0) {
        inside |= 32
      }
      if (x < 0 || y < 0) {
        outsideZ = true
      }
      behind = z + w < 0
      if (behind) {
        anyBehind = true
        if (depthClip) {
          // What's behind the near plane is clipped away before it's drawn, so its
          // screen Z (which behind the eye is meaningless) doesn't count, and the near
          // plane's does instead (see TestBoundingBoxFast).
          continue
        }
      }
      // NaN compares false, so it's never picked.
      z = fround(fround(zScale * z) / w)
      if (z < minZ) {
        minZ = z
      }
      if (z > maxZ) {
        maxZ = z
      }
    }
    de_boxInside = inside
    de_boxOutsideZ = outsideZ
    de_boxBehindNear = anyBehind
    de_boxMinZ = minZ
    de_boxMaxZ = maxZ
  }

  // This culls collections of points against the six planes, and computes the min and
  // max of Z. That is then used to determine if we need to drop down to software
  // transform+clip or we can hand off to hardware, with whatever capabilities are
  // available. A less accurate version of TestBoundingBox, but faster. Can have more
  // false positives.
  //
  // NOTE: This doesn't handle through mode (morph or skinning can be handled if
  // they're implemented in software during decode).
  //
  // host: a VertexBuffer that vdata is an offset in, for the control points of a
  // curve, which the CPU doesn't cull. Also sets drawEngine_behindNear.
  function drawEngine_TestBoundingBoxFast(
    cullMatrix,
    vdata,
    idata,
    vertexCount,
    dec,
    vertType,
    host
  ) {
    var depthClip = gstate_isDepthClipEnabled()
    var p = (host ? vdata : Memory_Offset(vdata)) + dec.posoff
    var stride = dec.VertexSize()
    var minProjZ
    var maxProjZ
    var minVertexZ
    var maxVertexZ
    var vpZOffset
    var clipsNear
    var nearZ
    var flags
    var clipPlanesDoIt
    var hardwareClipsZ
    var correctCullAfterClip
    var gpuDoesZ
    var flatZ
    var flatInside
    if (vertexCount === 0) {
      return false
    }
    de_OpenIndices((vertType & GE_VTYPE_IDX_MASK) >> GE_VTYPE_IDX_SHIFT, idata, null)
    switch (vertType & GE_VTYPE_POS_MASK) {
      case GE_VTYPE_POS_FLOAT:
        de_ScanBoundingBox(
          host ? host.F32 : HEAPF32,
          p >> 2,
          stride >> 2,
          1,
          de_idxHeap,
          de_idxPos,
          de_idxStep,
          vertexCount,
          cullMatrix,
          depthClip
        )
        break
      case GE_VTYPE_POS_16BIT:
        de_ScanBoundingBox(
          HEAP16,
          p >> 1,
          stride >> 1,
          1 / 32768,
          de_idxHeap,
          de_idxPos,
          de_idxStep,
          vertexCount,
          cullMatrix,
          depthClip
        )
        break
      case GE_VTYPE_POS_8BIT:
        de_ScanBoundingBox(
          HEAP8,
          p,
          stride,
          1 / 128,
          de_idxHeap,
          de_idxPos,
          de_idxStep,
          vertexCount,
          cullMatrix,
          depthClip
        )
        break
      default:
        // This position is reached in Kenka Banchou: Tokyo Battle Royale framedumps.
        // Pos = 0, so invalid draw.
        return false
    }
    if (de_boxInside !== 63) {
      // All vertices were outside one side of the clipping cube. We can skip the draw
      // entirely.
      return false
    }
    drawEngine_behindNear = de_boxBehindNear

    vpZOffset = gstate_getViewportZCenter()
    minProjZ = fround(de_boxMinZ + vpZOffset)
    maxProjZ = fround(de_boxMaxZ + vpZOffset)
    // Of the vertices themselves, without what clipping makes.
    minVertexZ = minProjZ
    maxVertexZ = maxProjZ
    clipsNear = depthClip && de_boxBehindNear
    // Where clipping puts the vertices it makes (z = -w).
    nearZ = fround(vpZOffset - gstate_getViewportZScale())
    if (clipsNear) {
      minProjZ = Math.min(minProjZ, nearZ)
      maxProjZ = Math.max(maxProjZ, nearZ)
    }

    flags = ClipInfoFlags_Valid
    if (gstate_Use(GPU_USE_SCREEN_LINEAR_COLOR) && !de_boxBehindNear) {
      flags |= ClipInfoFlags_NoNearClip
    }

    // If nothing is outside the box, the "inversion" cases (vertices hit the boundary
    // after clipping like Flatout, Sengoku Cannon) cannot happen, and soft clipping is
    // only needed if the viewport is smaller than the valid Z range.
    if (de_ReachesPastDepthRange(minProjZ, maxProjZ)) {
      // Without clip distances, implement min/max in the fragment shader.
      flags |= gstate_Use(GPU_USE_CLIP_DISTANCE)
        ? ClipInfoFlags_MinMaxZClip
        : ClipInfoFlags_MinMaxZDiscard
    }

    // With both of the viewport's Z planes on the min/max clip planes, those clip
    // exactly like the GE, and also take away what's entirely beyond the far plane,
    // which otherwise only cull distances can (Naruto Shippuden: Ultimate Ninja
    // Impact's grass, whose depth then matches the ground's).
    clipPlanesDoIt = gstate_c.viewportZPlanesOnClipPlanes && depthClip
    hardwareClipsZ =
      gstate_Use(GPU_USE_CLIP_DISTANCE) &&
      (clipPlanesDoIt ||
        (gstate_Use(GPU_USE_CULL_DISTANCE) && gstate_c.viewportNearPlaneMatchesOutput))
    // The GPU clips and culls like the GE then, except for range culling the parts
    // clipping makes, which the games flagged CorrectCullAfterClip need.
    correctCullAfterClip = !!g_CompatFlags.CorrectCullAfterClip
    gpuDoesZ = hardwareClipsZ && !correctCullAfterClip
    // Otherwise the CPU clips at the near plane and culls like the GE, including the
    // range culling after clipping, and the vertices stay on hardware transform, the
    // same math as the other passes over the surface: mixing in software transform made
    // those depth tests fail on PowerVR. What it can't clip is left to the clip
    // distance.
    if (
      !host &&
      !gpuDoesZ &&
      (!clipPlanesDoIt || correctCullAfterClip) &&
      depthClip &&
      (gstate_Use(GPU_USE_CLIP_DISTANCE) || de_CpuCanClipAll())
    ) {
      if (de_boxOutsideZ) {
        flags |= ClipInfoFlags_CpuCull
      }
    } else if (de_boxOutsideZ && !gpuDoesZ) {
      // Some vertices were outside the Z clipping planes. Clip againt Z=-W in software
      // (and do culling, too). Without cull distances the shader can't cull, and
      // triangles entirely beyond the far plane would be depth clamped and drawn (the
      // stands over the pitch in FIFA Soccer). Without clip distances it can't clip
      // against the near plane (Test Drive's hills over the sky, on old Mali).
      flags |= ClipInfoFlags_SoftClipCull
    }

    flatZ = minProjZ === maxProjZ
    if (flatZ) {
      // Probably a 2D draw. Send it through software transform!
      flags |= ClipInfoFlags_FlatZ | ClipInfoFlags_SoftClipCull
    }

    if (needFragmentDepthClamp()) {
      // A clip space Z of exactly 0 stays 0 when interpolated, so a flat draw on the
      // limit isn't clipped, and doesn't need the fragment shader clamp, which is slow
      // on big draws like skies. Where the near plane is at -W, rounding can still put
      // parts of it outside.
      flatInside =
        flatZ &&
        gstate_Use(GPU_USE_ZERO_TO_ONE_DEPTH) &&
        minProjZ >= 0 &&
        maxProjZ <= 65535
      if (gstate_Use(GPU_USE_DEPTH_CLAMP)) {
        if (minProjZ < 0 || maxProjZ > 65535) {
          flags |= ClipInfoFlags_DepthClamp
        }
      } else if (
        !flatInside &&
        (minVertexZ <= 0 ||
          maxVertexZ >= 65535 ||
          (clipsNear && (nearZ < 0 || nearZ > 65535)))
      ) {
        // Including vertices right on the limit (Puyo Puyo Fever 2's flat Z = 0
        // ground): hardware clamp keeps what rounding puts just outside, the clip
        // without it doesn't. On the near plane, losing that is the near clip.
        flags |= ClipInfoFlags_DepthClampFragment
      }
    }

    drawEngine_clipInfoFlags = flags
    return true
  }

  // For a draw too big or complex for TestBoundingBoxFast: the fallbacks it would need
  // on a GPU that lacks depth clamp or clip distances, assuming the worst, or nothing
  // (not Valid) if none are needed. Never CpuCull or SoftClipCull: without the
  // bounding box test, nothing says the draw crosses a Z plane.
  function drawEngine_UncheckedClipInfoFlags() {
    var flags = 0
    var skinned = (gstate[0x12] & GE_VTYPE_WEIGHT_MASK) !== 0
    if (gstate_isModeThrough() || gstate_isModeClear()) {
      return flags
    }
    // Hardware depth clamp and clip planes are always on for these, so do the same with
    // the fallbacks, except the depth clamp on skinned draws. It writes gl_FragDepth,
    // which turns off early depth testing (10% of God of War's time at 3x on a
    // Mali-G57), and characters rarely reach the near or far plane.
    if (needFragmentDepthClamp() && !gstate_Use(GPU_USE_DEPTH_CLAMP) && !skinned) {
      flags |= ClipInfoFlags_Valid | ClipInfoFlags_DepthClampFragment
    }
    if (needFragmentMinMaxClipping() && !gstate_Use(GPU_USE_CLIP_DISTANCE)) {
      // The discard costs fill rate (a quarter of the frame in Tekken 6 at 4x on Mali),
      // and skinned draws are rarely past the range, so they're checked once decoded.
      // Morphed ones are rare, and keep it.
      flags |=
        ClipInfoFlags_Valid |
        (skinned ? ClipInfoFlags_MinMaxZCheck : ClipInfoFlags_MinMaxZDiscard)
    }
    return flags
  }

  function de_CheckSkinnedMinMaxZ(useHWTransform) {
    var fmt
    var minProjZ
    var maxProjZ
    var vpZOffset
    var nearZ
    if (
      (de_flags & ClipInfoFlags_Valid) === 0 ||
      (de_flags & ClipInfoFlags_MinMaxZCheck) === 0
    ) {
      return
    }
    de_flags &= ~ClipInfoFlags_MinMaxZCheck
    if (!useHWTransform) {
      de_flags |= ClipInfoFlags_MinMaxZDiscard
      return
    }
    // Then the screen Z of each, as in TestBoundingBoxFast.
    de_DecodeVerts(de_dec)
    if (de_numDecodedVerts === 0) {
      return
    }
    fmt = de_dec.decFmt
    de_ScanBoundingBox(
      de_decoded.F32,
      fmt.posoff >> 2,
      fmt.stride >> 2,
      1,
      null,
      0,
      0,
      de_numDecodedVerts,
      gstate_c.cullMatrix,
      gstate_isDepthClipEnabled()
    )
    vpZOffset = gstate_getViewportZCenter()
    minProjZ = de_boxMinZ + vpZOffset
    maxProjZ = de_boxMaxZ + vpZOffset
    if (gstate_isDepthClipEnabled() && de_boxBehindNear) {
      nearZ = vpZOffset - gstate_getViewportZScale()
      minProjZ = Math.min(minProjZ, nearZ)
      maxProjZ = Math.max(maxProjZ, nearZ)
    }
    if (de_ReachesPastDepthRange(minProjZ, maxProjZ)) {
      de_flags |= ClipInfoFlags_MinMaxZDiscard
    }
  }

  // The range of the positions of a draw in through mode. With rectangles, that of Z is
  // of every second vertex, since the Z for the whole rect is taken from the 2nd.
  var de_minX = 0
  var de_minY = 0
  var de_minZ = 0
  var de_maxX = 0
  var de_maxY = 0
  var de_maxZ = 0

  function de_ScanThrough(rects, vdata, idata, vertexCount, dec, vertType) {
    var pos = vertType & GE_VTYPE_POS_MASK
    var stride = dec.VertexSize()
    var base = Memory_Offset(vdata) + dec.posoff
    var minX = Infinity
    var minY = Infinity
    var minZ = Infinity
    var maxX = -Infinity
    var maxY = -Infinity
    var maxZ = -Infinity
    var I
    var ip
    var istep
    var i
    var p
    var x
    var y
    var z
    de_OpenIndices((vertType & GE_VTYPE_IDX_MASK) >> GE_VTYPE_IDX_SHIFT, idata, null)
    I = de_idxHeap
    ip = de_idxPos
    istep = de_idxStep
    for (i = 0; i < vertexCount; i++) {
      if (I !== null) {
        p = base + I[ip] * stride
        ip += istep
      } else {
        p = base + i * stride
      }
      if (pos === GE_VTYPE_POS_16BIT) {
        p = p >> 1
        x = HEAP16[p]
        y = HEAP16[p + 1]
        z = HEAPU16[p + 2]
      } else if (pos === GE_VTYPE_POS_FLOAT) {
        p = p >> 2
        x = HEAPF32[p]
        y = HEAPF32[p + 1]
        z = HEAPF32[p + 2]
      } else {
        // Through mode doesn't really support 8-bit though.
        x = HEAPU8[p]
        y = HEAPU8[p + 1]
        z = HEAPU8[p + 2]
      }
      if (x < minX) {
        minX = x
      }
      if (x > maxX) {
        maxX = x
      }
      if (y < minY) {
        minY = y
      }
      if (y > maxY) {
        maxY = y
      }
      if (!rects || (i & 1) === 1) {
        if (z < minZ) {
          minZ = z
        }
        if (z > maxZ) {
          maxZ = z
        }
      }
    }
    de_minX = minX
    de_minY = minY
    de_minZ = minZ
    de_maxX = maxX
    de_maxY = maxY
    de_maxZ = maxZ
  }

  // 2D bounding box test against scissor. For through mode, we only check FlatZ.
  // JS: the bounds of what it draws (DrawnBounds) are up to gpucommon.js.
  function drawEngine_TestBoundingBoxThrough(
    prim,
    vdata,
    idata,
    vertexCount,
    dec,
    vertType,
    flags
  ) {
    flags |= ClipInfoFlags_Valid
    drawEngine_clipInfoFlags = flags
    drawEngine_bytesRead = dec.VertexSize() * vertexCount
    if ((vertType & GE_VTYPE_POS_MASK) === 0) {
      return false
    }
    de_ScanThrough(
      prim === GE_PRIM_RECTANGLES,
      vdata,
      idata,
      vertexCount,
      dec,
      vertType
    )
    if (
      de_maxX < gstate_getScissorX1() ||
      de_maxY < gstate_getScissorY1() ||
      de_minX > gstate_getScissorX2() + 1 ||
      de_minY > gstate_getScissorY2() + 1
    ) {
      return false
    }
    if (de_minZ === de_maxZ) {
      drawEngine_clipInfoFlags = flags | ClipInfoFlags_FlatZ
    }
    return true
  }

  function drawEngine_EstimateThroughPrimSafeSize(
    verts,
    inds,
    prim,
    vertexCount,
    dec,
    vertType
  ) {
    var x2 = gstate_getScissorX2() + 1
    var y2 = gstate_getScissorY2() + 1
    if (prim !== GE_PRIM_RECTANGLES && prim !== GE_PRIM_TRIANGLES) {
      return false
    }
    if (
      (vertType & GE_VTYPE_THROUGH_MASK) === 0 ||
      (vertType & (GE_VTYPE_WEIGHT_MASK | GE_VTYPE_MORPHCOUNT_MASK)) !== 0
    ) {
      return false
    }
    if (
      (vertType & GE_VTYPE_POS_MASK) === 0 ||
      (vertType & GE_VTYPE_POS_MASK) === GE_VTYPE_POS_8BIT
    ) {
      // 8-bit positions count as 0, and then nothing is left of it.
      return false
    }
    de_ScanThrough(false, verts, inds, vertexCount, dec, vertType)
    if (
      de_maxX <= gstate_getScissorX1() ||
      de_maxY <= gstate_getScissorY1() ||
      de_minX >= x2 ||
      de_minY >= y2
    ) {
      return false
    }
    drawEngine_safeWidth = Math.min(Math.max(Math.ceil(de_maxX), 0), x2)
    drawEngine_safeHeight = Math.min(Math.max(Math.ceil(de_maxY), 0), y2)
    return drawEngine_safeWidth > 0 && drawEngine_safeHeight > 0
  }

  // Clipping on the CPU, on hardware transform -----------------------------------
  //
  // CpuClip: a hardware transformed draw that the CPU clips and culls
  // (ClipInfoFlags_CpuCull), lighting on the CPU what it clips if needed.

  var de_clipActive = false
  // The draw has the stream of CPU-lit colors, for the shader to use on the vertices
  // clipping made. Every lit draw has it where the CPU lights, so they all share one
  // shader.
  var de_clipCpuLit = false
  // Whether de_cpuLitStream has something for it (otherwise it is all zeroes).
  var de_clipHasStream = false
  var de_clipNumVerts = 0

  var de_clipPos = new Float32Array(0)
  var de_vertClass = new Uint8Array(0)
  var de_clipInds = new Uint16Array(0)
  var de_cpuLitDone = null
  // Per original vertex, its colors when lit on the CPU, for the vertices clipping
  // makes from it.
  var de_cpuLitColors = null
  // 8 bytes per vertex: cpulit0 and cpulit1.
  var de_cpuLitStream = null

  // Where the edge from the inside vertex a crosses the near plane to the outside
  // vertex b, like the software transform's clipper computes it.
  function de_NearPlaneT(a, b) {
    var P = de_clipPos
    var az = P[a * 4 + 2]
    var aw = P[a * 4 + 3]
    var denominator = fround(
      fround(P[b * 4 + 2] - az) + fround(P[b * 4 + 3] - aw)
    )
    var t = Math.abs(denominator) > 0.000001 ? fround(-az - aw) / denominator : 0
    return t < 0 ? 0 : t > 1 ? 1 : fround(t)
  }

  function de_NearPointOutsideRange(a, b, t) {
    var P = de_clipPos
    var x = P[a * 4] + (P[b * 4] - P[a * 4]) * t
    var y = P[a * 4 + 1] + (P[b * 4 + 1] - P[a * 4 + 1]) * t
    var w = P[a * 4 + 3] + (P[b * 4 + 3] - P[a * 4 + 3]) * t
    var sx = (x * gstate_getViewportXScale()) / w + gstate_getViewportXCenter()
    var sy = (y * gstate_getViewportYScale()) / w + gstate_getViewportYCenter()
    return !(sx >= 0 && sy >= 0 && sx < 4096 && sy < 4096)
  }

  // Away from zero, as roundf.
  function de_Round(f) {
    return f < 0 ? -Math.floor(0.5 - f) : Math.floor(f + 0.5)
  }

  // dst, a and b are offsets in bytes, in the VertexBuffers D (dst) and S.
  function LerpComponent(fmt, D, dst, S, a, b, t) {
    var A
    var O
    var n
    var i
    if (fmt === DEC_NONE) {
      return
    }
    if (fmt <= DEC_FLOAT_4) {
      A = S.F32
      O = D.F32
      n = fmt
      dst = dst >> 2
      a = a >> 2
      b = b >> 2
      for (i = 0; i < n; i++) {
        O[dst + i] = A[a + i] + fround(A[b + i] - A[a + i]) * t
      }
      return
    }
    if (fmt === DEC_S8_3) {
      A = S.S8
      O = D.S8
      n = 3
    } else if (fmt === DEC_S16_3) {
      A = S.S16
      O = D.S16
      n = 3
    } else if (fmt <= DEC_U8_4) {
      A = S.U8
      O = D.U8
      n = fmt - DEC_U8_1 + 1
    } else {
      A = S.U16
      O = D.U16
      n = fmt - DEC_U16_1 + 1
    }
    if (A.BYTES_PER_ELEMENT === 2) {
      dst = dst >> 1
      a = a >> 1
      b = b >> 1
    }
    for (i = 0; i < n; i++) {
      O[dst + i] = de_Round(A[a + i] + (A[b + i] - A[a + i]) * t)
    }
  }

  // Before the vertex shader is picked, which lighting on the CPU changes.
  function de_BeginCpuClip(useHWTransform) {
    de_clipActive =
      useHWTransform &&
      (de_flags & ClipInfoFlags_Valid) !== 0 &&
      (de_flags & ClipInfoFlags_CpuCull) !== 0
    // With lighting, the CPU lights the ends of the edges it clips, so the vertices
    // clipping makes get interpolated lit colors like on the GE. All lit draws have the
    // stream for them then, so whether one is clipped doesn't change its shader.
    de_clipCpuLit = useHWTransform && de_CpuLightsClipped()
    de_clipHasStream = false
    de_clipNumVerts = 0
    if (de_clipCpuLit !== de_lastCpuLit) {
      // Different vertex shader and vertex layout.
      gstate_Dirty(DIRTY_VERTEXSHADER_STATE)
      de_lastCpuLit = de_clipCpuLit
    }
  }

  // Whether lit draws get the stream of CPU-lit colors: where the CPU lights the
  // triangles it clips. With the clip distance, the GPU clips lit draws after lighting
  // like the GE, but can't range cull what clipping makes.
  function de_CpuLightsClipped() {
    return (
      gstate_isLightingEnabled() &&
      (!gstate_Use(GPU_USE_CLIP_DISTANCE) || !!g_CompatFlags.CorrectCullAfterClip)
    )
  }

  // Decodes the vertices into de_decoded and the indices into de_decIndex, then clips
  // and culls them there.
  function de_DecodeClipCull() {
    var origVerts
    de_DecodeVerts(de_dec)
    de_DecodeIndsAndGetData(true)
    origVerts = de_numDecodedVerts
    de_clipNumVerts = origVerts
    de_vertexCount = de_ClipCullPrims(de_prim, de_dec.decFmt, de_vertexCount)
    de_clipHasStream = de_clipCpuLit && de_clipNumVerts > origVerts
  }

  // The state of a run of ClipCullPrims.
  var de_clipFmt = null
  var de_clipStride = 0
  var de_clipVertCount = 0
  var de_clipOrigVerts = 0
  var de_clipFlat = false
  var de_clipProvoking = 0
  var de_clipLmode = false

  // Lights a vertex on the CPU, once, like the software transform. Its colors stay
  // unused (cpulit1.a = 0), as the shader lights it too: only the vertices made from
  // it take them.
  function de_LightVertex(v) {
    var S = de_decoded.F32
    var fmt = de_clipFmt
    var world = gstate_worldMatrix
    var lit = lighter_out
    var C = de_cpuLitColors.S32
    var o = v * de_clipStride
    var p
    var x
    var y
    var z
    var wx
    var wy
    var wz
    var nx = 0
    var ny = 0
    var nz = 1
    var len
    var color
    if (de_cpuLitDone[v] !== 0) {
      return
    }
    de_cpuLitDone[v] = 1
    color =
      fmt.c0fmt !== 0
        ? de_decoded.S32[(o + fmt.c0off) >> 2]
        : gstate_getMaterialAmbientRGBA() | 0
    if (fmt.nrmfmt !== 0) {
      p = o + fmt.nrmoff
      if (fmt.nrmfmt === DEC_FLOAT_3) {
        x = S[p >> 2]
        y = S[(p >> 2) + 1]
        z = S[(p >> 2) + 2]
      } else if (fmt.nrmfmt === DEC_S16_3) {
        x = de_decoded.S16[p >> 1] / 32768
        y = de_decoded.S16[(p >> 1) + 1] / 32768
        z = de_decoded.S16[(p >> 1) + 2] / 32768
      } else {
        x = de_decoded.S8[p] / 128
        y = de_decoded.S8[p + 1] / 128
        z = de_decoded.S8[p + 2] / 128
      }
      if (gstate_areNormalsReversed()) {
        x = -x
        y = -y
        z = -z
      }
      nx = x * world[0] + y * world[3] + z * world[6]
      ny = x * world[1] + y * world[4] + z * world[7]
      nz = x * world[2] + y * world[5] + z * world[8]
      len = Math.sqrt(nx * nx + ny * ny + nz * nz)
      if (len === 0) {
        nz = 1
      } else {
        nx /= len
        ny /= len
        nz /= len
      }
    }
    p = (o + fmt.posoff) >> 2
    x = S[p]
    y = S[p + 1]
    z = S[p + 2]
    wx = x * world[0] + y * world[3] + z * world[6] + world[9]
    wy = x * world[1] + y * world[4] + z * world[7] + world[10]
    wz = x * world[2] + y * world[5] + z * world[8] + world[11]
    Lighter_Light(color, wx, wy, wz, nx, ny, nz)
    if (de_clipLmode) {
      C[v * 2] =
        swt_ToU8(lit[0]) |
        (swt_ToU8(lit[1]) << 8) |
        (swt_ToU8(lit[2]) << 16) |
        (swt_ToU8(lit[3]) << 24)
      C[v * 2 + 1] =
        swt_ToU8(lit[4]) | (swt_ToU8(lit[5]) << 8) | (swt_ToU8(lit[6]) << 16)
    } else {
      C[v * 2] =
        swt_ToU8(lit[0] + lit[4]) |
        (swt_ToU8(lit[1] + lit[5]) << 8) |
        (swt_ToU8(lit[2] + lit[6]) << 16) |
        (swt_ToU8(lit[3]) << 24)
      C[v * 2 + 1] = 0
    }
  }

  // The colors of the vertex being made at dst, from vertex a and b (outside) at t.
  function de_SetColors(dst, a, b, t) {
    var fmt = de_clipFmt
    var stride = de_clipStride
    var d
    if (de_clipFlat) {
      a = de_clipProvoking
      b = a
      t = 0
    }
    if (de_clipCpuLit) {
      de_LightVertex(a)
      de_LightVertex(b)
      if (de_clipVertCount === de_clipOrigVerts) {
        // The original vertices keep the shader's lighting.
        fillArray(de_cpuLitStream.S32, 0, 0, de_clipOrigVerts * 2)
      }
      d = de_clipVertCount * 8
      LerpComponent(DEC_U8_4, de_cpuLitStream, d, de_cpuLitColors, a * 8, b * 8, t)
      LerpComponent(
        DEC_U8_4,
        de_cpuLitStream,
        d + 4,
        de_cpuLitColors,
        a * 8 + 4,
        b * 8 + 4,
        t
      )
      // Use them.
      de_cpuLitStream.U8[d + 7] = 255
    }
    a *= stride
    b *= stride
    LerpComponent(
      fmt.c0fmt,
      de_decoded,
      dst + fmt.c0off,
      de_decoded,
      a + fmt.c0off,
      b + fmt.c0off,
      t
    )
    LerpComponent(
      fmt.c1fmt,
      de_decoded,
      dst + fmt.c1off,
      de_decoded,
      a + fmt.c1off,
      b + fmt.c1off,
      t
    )
  }

  function de_MakeVertex(a, b, t) {
    var fmt = de_clipFmt
    var stride = de_clipStride
    var V = de_decoded
    var dst = de_clipVertCount * stride
    de_SetColors(dst, a, b, t)
    a *= stride
    b *= stride
    LerpComponent(
      DEC_FLOAT_3,
      V,
      dst + fmt.posoff,
      V,
      a + fmt.posoff,
      b + fmt.posoff,
      t
    )
    LerpComponent(
      fmt.nrmfmt,
      V,
      dst + fmt.nrmoff,
      V,
      a + fmt.nrmoff,
      b + fmt.nrmoff,
      t
    )
    LerpComponent(fmt.uvfmt, V, dst + fmt.uvoff, V, a + fmt.uvoff, b + fmt.uvoff, t)
    LerpComponent(fmt.w0fmt, V, dst + fmt.w0off, V, a + fmt.w0off, b + fmt.w0off, t)
    LerpComponent(fmt.w1fmt, V, dst + fmt.w1off, V, a + fmt.w1off, b + fmt.w1off, t)
    return de_clipVertCount++
  }

  // For flat shading: vertex v, with the provoking vertex's colors.
  function de_CopyVertex(v) {
    var words = de_clipStride >> 2
    var S = de_decoded.S32
    var d = de_clipVertCount * words
    var s = v * words
    var i
    for (i = 0; i < words; i++) {
      S[d + i] = S[s + i]
    }
    de_SetColors(d * 4, v, v, 0)
    return de_clipVertCount++
  }

  // With ClipInfoFlags_CpuCull, clips the triangles that cross the near plane, adding
  // vertices to de_decoded, and drops the primitives the GE culls: those entirely
  // beyond the far plane, and the clipped triangles outside the guardband. Takes and
  // changes de_clipNumVerts and the indices in de_decIndex; returns their new count.
  function de_ClipCullPrims(prim, fmt, indexCount) {
    var V = de_decoded.F32
    var inds = de_decIndex
    var m = gstate_c.worldviewproj
    var stride = fmt.stride >> 2
    var origVerts = de_clipNumVerts
    var P
    var vertClass
    var out
    var o = 0
    var i
    var j
    var p
    var n
    var z
    var w
    var farDist
    var beyondFar
    var perPrim
    var culled
    var rangeCulling
    var canClip
    var reversed
    var maxVerts
    var c0
    var c1
    var c2
    var i0
    var i1
    var i2
    var numOutside
    var from0
    var from1
    var to0
    var to1
    var t0
    var t1
    var made0
    var made1
    var a
    var b
    // The indices are forced (DecodeIndsAndGetData), which makes strips and fans
    // lists.
    switch (prim) {
      case GE_PRIM_TRIANGLES:
        perPrim = 3
        break
      case GE_PRIM_LINES:
        perPrim = 2
        break
      case GE_PRIM_POINTS:
        perPrim = 1
        break
      default:
        return indexCount
    }

    // Grown, never shrunk.
    if (de_vertClass.length < origVerts) {
      de_clipPos = new Float32Array(origVerts * 4 + 4096)
      de_vertClass = new Uint8Array(origVerts + 1024)
    }
    P = de_clipPos
    vertClass = de_vertClass
    p = fmt.posoff >> 2
    for (i = 0; i < origVerts; i++) {
      P[i * 4] = de_Row(V, p, m, 0)
      P[i * 4 + 1] = de_Row(V, p, m, 1)
      z = de_Row(V, p, m, 2)
      w = de_Row(V, p, m, 3)
      P[i * 4 + 2] = z
      P[i * 4 + 3] = w
      // The same as the far cull distance in the vertex shader. With w > 0 and
      // w - z >= 0 it can't be negative, so the division (in front of the far plane,
      // mostly) is skipped there.
      farDist = w - z
      beyondFar = (farDist < 0 || w <= 0) && farDist + 0.0000304 / w < 0
      vertClass[i] =
        (z < -w ? VERT_BEHIND_NEAR : 0) | (beyondFar ? VERT_BEYOND_FAR : 0)
      p += stride
    }

    if (perPrim !== 3) {
      for (i = 0; i + perPrim <= indexCount; i += perPrim) {
        culled = true
        for (j = 0; j < perPrim; j++) {
          culled = culled && (vertClass[inds[i + j]] & VERT_BEYOND_FAR) !== 0
        }
        if (!culled) {
          for (j = 0; j < perPrim; j++) {
            inds[o++] = inds[i + j]
          }
        }
      }
      return o
    }

    // Triangles crossing the near plane get clipped here like the GE does it
    // (ProcessTriangle in Clipper.cpp, from gpu/probe exp43, exp44), into one
    // triangle, or two, (p, a, b) and (p, b, n), with o behind the plane. Each is then
    // range culled on the vertices clipping made. The shader can't do that: it exempts
    // the vertices behind the near plane. The new vertices are interpolated from the
    // decoded ones, so the GPU transforms them like the rest. That's only right where
    // the vertex outputs are linear in them: the GE interpolates the lit colors, so
    // with lighting, the ends of the clipped edges are lit here, and the new vertices
    // take those colors. Normal-based texgen is left to the GPU's clip distance,
    // culling only what is culled whole.
    rangeCulling =
      gstate_Use(GPU_USE_VS_RANGE_CULLING) && gstate_c.submitType === SubmitType_DRAW
    canClip =
      de_CpuCanClipAll() && (!gstate_isLightingEnabled() || de_clipCpuLit)
    reversed = de_BatchTrianglesReversed()
    maxVerts = Math.min(DE_VERTS_MAX, Math.floor(V.length / stride))
    de_clipFmt = fmt
    de_clipStride = fmt.stride
    de_clipVertCount = origVerts
    de_clipOrigVerts = origVerts
    // With flat shading, the triangles clipping makes all take the colors of the
    // provoking vertex (the last) of the triangle they came from, like
    // ProcessTriangle. Each has a vertex clipping made last, whose colors are set to
    // those, or n, which is copied with them unless it's the provoking vertex itself.
    // The triangles keep their vertex order, which the depth they rasterize at can
    // depend on.
    de_clipFlat = gstate_getShadeMode() === GE_SHADE_FLAT
    if (de_clipCpuLit) {
      if (!de_cpuLitStream) {
        de_cpuLitStream = new VertexBuffer(VERTEX_BUFFER_MAX * 8)
        de_cpuLitColors = new VertexBuffer(VERTEX_BUFFER_MAX * 8)
        de_cpuLitDone = new Uint8Array(VERTEX_BUFFER_MAX)
      }
      Lighter_Init(de_dec.VertexType())
      de_clipLmode = gstate_isUsingSecondaryColor()
      fillArray(de_cpuLitDone, 0, 0, origVerts)
    }

    // A triangle becomes at most two.
    if (de_clipInds.length < indexCount * 2) {
      de_clipInds = new Uint16Array(indexCount * 2 + 4096)
    }
    out = de_clipInds
    for (i = 0; i + 3 <= indexCount; i += 3) {
      i0 = inds[i]
      i1 = inds[i + 1]
      i2 = inds[i + 2]
      c0 = vertClass[i0]
      c1 = vertClass[i1]
      c2 = vertClass[i2]
      if ((c0 & c1 & c2) !== 0) {
        // All behind the near plane, or all beyond the far one.
        continue
      }
      if (((c0 | c1 | c2) & VERT_BEHIND_NEAR) === 0) {
        out[o] = i0
        out[o + 1] = i1
        out[o + 2] = i2
        o += 3
        continue
      }
      c0 &= VERT_BEHIND_NEAR
      c1 &= VERT_BEHIND_NEAR
      c2 &= VERT_BEHIND_NEAR
      numOutside = c0 + c1 + c2

      // The two vertices clipping makes, each from an inside vertex to an outside one.
      if (numOutside === 1) {
        if (c0 !== 0) {
          to0 = i0
          from0 = i2
          from1 = i1
        } else if (c1 !== 0) {
          to0 = i1
          from0 = i0
          from1 = i2
        } else {
          to0 = i2
          from0 = i1
          from1 = i0
        }
        if (reversed) {
          p = from0
          from0 = from1
          from1 = p
        }
        to1 = to0
      } else {
        if (c0 === 0) {
          from0 = i0
          to0 = i1
          to1 = i2
        } else if (c1 === 0) {
          from0 = i1
          to0 = i2
          to1 = i0
        } else {
          from0 = i2
          to0 = i0
          to1 = i1
        }
        from1 = from0
      }
      t0 = de_NearPlaneT(from0, to0)
      t1 = de_NearPlaneT(from1, to1)
      made0 = rangeCulling && de_NearPointOutsideRange(from0, to0, t0)
      made1 = rangeCulling && de_NearPointOutsideRange(from1, to1, t1)

      if (!canClip || de_clipVertCount + 3 > maxVerts) {
        // Leave the clipping to the GPU, culling only if every part would be culled:
        // b is in both halves.
        if (!(numOutside === 1 ? made1 : made0 || made1)) {
          out[o] = i0
          out[o + 1] = i1
          out[o + 2] = i2
          o += 3
        }
        continue
      }

      de_clipProvoking = i2
      if (numOutside === 2) {
        if (made0 || made1) {
          continue
        }
        a = de_MakeVertex(from0, to0, t0)
        b = de_MakeVertex(from1, to1, t1)
        out[o] = from0
        out[o + 1] = a
        out[o + 2] = b
        o += 3
        continue
      }

      if (made1) {
        continue
      }
      a = made0 ? 0 : de_MakeVertex(from0, to0, t0)
      b = de_MakeVertex(from1, to1, t1)
      // Keep the winding we were given.
      if (!made0) {
        out[o] = from0
        out[o + 1] = reversed ? b : a
        out[o + 2] = reversed ? a : b
        o += 3
      }
      n = from1
      if (de_clipFlat && !reversed && n !== i2) {
        n = de_CopyVertex(n)
      }
      out[o] = from0
      out[o + 1] = reversed ? n : b
      out[o + 2] = reversed ? b : n
      o += 3
    }

    o = Math.min(o, inds.length - (inds.length % 3))
    for (i = 0; i < o; i++) {
      inds[i] = out[i]
    }
    de_clipNumVerts = de_clipVertCount
    return o
  }

  // The queue ------------------------------------------------------------------

  // How many vertices software transform turns a prim into, for the prims it expands
  // to quads.
  function ExpandedVertexCount(prim, vertexCount) {
    switch (prim) {
      case GE_PRIM_POINTS:
        return vertexCount * 4
      case GE_PRIM_LINES:
      case GE_PRIM_RECTANGLES:
        return (vertexCount >> 1) * 4
      case GE_PRIM_LINE_STRIP:
        return vertexCount > 1 ? (vertexCount - 1) * 4 : 0
      default:
        return 0
    }
  }

  // A cull mode change flushes, so all draws in a batch share this.
  function de_BatchTrianglesReversed() {
    return de_numDrawInds > 0 && !de_drawInds[0].clockwise
  }

  // Takes a list of consecutive PRIM opcodes, and extends the current draw call to
  // include them. This is just a performance optimization.
  // maxVerts: how many vertices fit in valid memory from the current vertex address.
  function drawEngine_ExtendNonIndexedPrim(
    cmd,
    stall,
    dec,
    vertTypeID,
    clockwise,
    isTriangle,
    clipInfoFlags,
    maxVerts
  ) {
    var start = cmd
    var prevDrawVerts = de_numDrawVerts - 1
    var dv = de_drawVerts[prevDrawVerts]
    var first = dv.vertexCount
    var offset = first
    var numDrawInds = de_numDrawInds
    var data
    var prim
    var vertexCount
    var expanded
    var di
    if (clipInfoFlags & ClipInfoFlags_Valid) {
      de_flags |= clipInfoFlags
    }
    if (!clockwise) {
      de_anyCCWOrIndexed = true
    }
    while (cmd < stall) {
      data = HEAP32[cmd >> 2]
      if ((data & 0xfff80000) !== 0x04000000) {
        break
      }
      prim = (data >> 16) & 7
      if (IsTrianglePrim(prim) !== isTriangle) {
        break
      }
      vertexCount = data & 0xffff
      expanded = ExpandedVertexCount(prim, vertexCount)
      if (
        numDrawInds >= DE_DEFERRED_INDS ||
        de_vertexCountInDrawCalls + offset + vertexCount > DE_VERTS_MAX ||
        de_numVertsToDecode + (offset - first) + vertexCount > DE_VERTS_MAX ||
        de_expandedVerts + expanded > DE_VERTS_MAX
      ) {
        break
      }
      // The vertices would run off the end of memory. Execute_Prim drops the draw.
      if (offset - first + vertexCount > maxVerts) {
        break
      }
      de_expandedVerts += expanded
      di = de_drawInds[numDrawInds++]
      di.inds = 0
      di.host = null
      di.indexType = 0
      di.prim = prim
      di.clockwise = clockwise
      di.vertexCount = vertexCount
      di.vertDecodeIndex = prevDrawVerts
      di.offset = offset
      de_seenPrims |= 1 << prim
      offset += vertexCount
      cmd += 4
    }
    de_numDrawInds = numDrawInds
    dv.vertexCount = offset
    dv.indexUpperBound = offset - 1
    offset -= first
    de_vertexCountInDrawCalls += offset
    de_numVertsToDecode += offset
    drawEngine_bytesRead = offset * dec.VertexSize()
    return (cmd - start) >> 2
  }

  // This isn't exactly right, if we flushed, since prims can straddle previous calls.
  // But it generally works for common usage.
  function de_KeepPrim(prim) {
    if (prim === GE_PRIM_KEEP_PREVIOUS) {
      // Has to be set to something, let's assume POINTS (0) if no previous.
      if (de_prevPrim === GE_PRIM_INVALID) {
        de_prevPrim = GE_PRIM_POINTS
      }
      return de_prevPrim
    }
    de_prevPrim = prim
    return prim
  }

  function drawEngine_SkipPrim(prim, vertexCount, dec) {
    if (!IndexGenerator_PrimCompatible(de_prevPrim, prim)) {
      drawEngine_Flush()
    }
    de_KeepPrim(prim)
    drawEngine_bytesRead = vertexCount * dec.VertexSize()
  }

  // The indices of a curve are in de_decIndex; the rest, in memory.
  function de_GetIndexBounds(inds, vertexCount, vertTypeID, host) {
    var lower = 0xffff
    var upper = 0
    var i
    var end
    var v
    if (!host || inds === 0) {
      GetIndexBounds(inds, vertexCount, inds === 0 ? 0 : vertTypeID)
      return
    }
    i = inds >> 1
    for (end = i + vertexCount; i < end; i++) {
      v = de_decIndex[i]
      if (v < lower) {
        lower = v
      }
      if (v > upper) {
        upper = v
      }
    }
    indexLowerBound = lower
    indexUpperBound = upper
  }

  // Whether an indexed draw can share the previous draw's vertex decode, by widening
  // its index range.
  function de_CanExtendDecode(verts, inds, dec, host) {
    var last
    if (
      inds === 0 ||
      de_numDrawVerts <= de_decodeVertsCounter ||
      dec.skinInDecode
    ) {
      return false
    }
    last = de_drawVerts[de_numDrawVerts - 1]
    return last.verts === verts && last.host === host
  }

  // Returns whether it queued something.
  // host: for vertices that are not in memory, the VertexBuffer they are in. verts is
  // then an offset in it, and inds one in de_decIndex, both in bytes.
  function drawEngine_SubmitPrim(
    verts,
    inds,
    prim,
    vertexCount,
    dec,
    vertTypeID,
    clockwise,
    clipInfoFlags,
    host
  ) {
    var indexType = (vertTypeID & GE_VTYPE_IDX_MASK) >> GE_VTYPE_IDX_SHIFT
    var realPrim = prim
    var lowerBound = 0
    var upperBound = 0
    var decodeGrowth = 0
    var expanded
    var last
    var di
    var dv
    var rem
    host = host || null
    if (prim === GE_PRIM_KEEP_PREVIOUS) {
      realPrim = de_prevPrim === GE_PRIM_INVALID ? GE_PRIM_POINTS : de_prevPrim
    }
    expanded = ExpandedVertexCount(realPrim, vertexCount)
    if (expanded > DE_VERTS_MAX) {
      return de_SubmitInParts(
        verts,
        inds,
        realPrim,
        vertexCount,
        dec,
        vertTypeID,
        clockwise,
        clipInfoFlags,
        host
      )
    }

    // The index count doesn't bound how many vertices DecodeVerts will produce (the
    // index range can be sparse), so track that separately, as the growth of the range
    // to decode.
    if (vertexCount > 0) {
      de_GetIndexBounds(inds, vertexCount, vertTypeID, host)
      lowerBound = indexLowerBound
      upperBound = indexUpperBound
      decodeGrowth = upperBound - lowerBound + 1
      if (de_CanExtendDecode(verts, inds, dec, host)) {
        last = de_drawVerts[de_numDrawVerts - 1]
        decodeGrowth =
          Math.max(upperBound, last.indexUpperBound) -
          Math.min(lowerBound, last.indexLowerBound) -
          (last.indexUpperBound - last.indexLowerBound)
      }
    }

    if (
      !IndexGenerator_PrimCompatible(de_prevPrim, prim) ||
      de_numDrawVerts >= DE_DEFERRED_VERTS ||
      de_numDrawInds >= DE_DEFERRED_INDS ||
      de_vertexCountInDrawCalls + vertexCount > DE_VERTS_MAX ||
      de_numVertsToDecode + decodeGrowth > DE_VERTS_MAX ||
      de_expandedVerts + expanded > DE_VERTS_MAX
    ) {
      drawEngine_Flush()
    }

    if (clipInfoFlags & ClipInfoFlags_Valid) {
      if (de_flags !== clipInfoFlags) {
        drawEngine_Flush()
      }
      de_flags = clipInfoFlags
    }

    prim = de_KeepPrim(prim)

    // If vtype has changed, setup the vertex decoder.
    if (vertTypeID !== de_lastVType) {
      de_dec = dec
      de_lastVType = vertTypeID
    }
    drawEngine_bytesRead = vertexCount * de_dec.VertexSize()

    // Check that we have enough vertices to form the requested primitive.
    if (vertexCount < 3) {
      if (
        vertexCount <= 0 ||
        (vertexCount < 2 && prim > 0) ||
        (prim > GE_PRIM_LINE_STRIP && prim !== GE_PRIM_RECTANGLES)
      ) {
        return false
      }
    } else if (prim === GE_PRIM_TRIANGLES) {
      // Make sure the vertex count is divisible by 3, round down. See issue #7503
      rem = vertexCount % 3
      if (rem !== 0) {
        vertexCount -= rem
        de_GetIndexBounds(inds, vertexCount, vertTypeID, host)
        lowerBound = indexLowerBound
        upperBound = indexUpperBound
      }
    }

    di = de_drawInds[de_numDrawInds++]
    di.inds = inds
    di.host = host
    di.indexType = indexType
    di.prim = prim
    di.clockwise = clockwise
    if (indexType !== 0 || !clockwise) {
      de_anyCCWOrIndexed = true
    }
    di.vertexCount = vertexCount
    di.offset = 0

    if (de_CanExtendDecode(verts, inds, de_dec, host)) {
      // Same vertex pointer as a previous un-decoded draw call - let's just extend the
      // decode!
      di.vertDecodeIndex = de_numDrawVerts - 1
      dv = de_drawVerts[de_numDrawVerts - 1]
      de_numVertsToDecode -= dv.indexUpperBound - dv.indexLowerBound
      if (lowerBound < dv.indexLowerBound) {
        dv.indexLowerBound = lowerBound
      }
      if (upperBound > dv.indexUpperBound) {
        dv.indexUpperBound = upperBound
      }
      de_numVertsToDecode += dv.indexUpperBound - dv.indexLowerBound
    } else {
      // Record a new draw, and a new index gen.
      di.vertDecodeIndex = de_numDrawVerts
      dv = de_drawVerts[de_numDrawVerts++]
      dv.verts = verts
      dv.host = host
      dv.vertexCount = vertexCount
      LoadUVScaleOffset(dv.uvScale)
      dv.indexLowerBound = lowerBound
      dv.indexUpperBound = upperBound
      dv.predecoded = false
      de_numVertsToDecode += upperBound - lowerBound + 1
    }

    de_vertexCountInDrawCalls += vertexCount
    de_expandedVerts += ExpandedVertexCount(prim, vertexCount)
    de_seenPrims |= 1 << prim

    if (
      prim === GE_PRIM_RECTANGLES &&
      (gstate_getTextureAddress(0) & 0x3fffffff) ===
        (gstate_getFrameBufAddress() & 0x3fffffff)
    ) {
      // This prevents issues with consecutive self-renders in Ridge Racer.
      gstate_Dirty(DIRTY_TEXTURE_PARAMS)
      drawEngine_Flush()
    }
    return true
  }

  // Software transform can't expand this many in one draw, so submit it in parts.
  // Points, lines and rectangles are independent of each other; consecutive parts of a
  // line strip share a vertex.
  function de_SubmitInParts(
    verts,
    inds,
    prim,
    vertexCount,
    dec,
    vertTypeID,
    clockwise,
    clipInfoFlags,
    host
  ) {
    var strip = prim === GE_PRIM_LINE_STRIP ? 1 : 0
    var partSize =
      prim === GE_PRIM_POINTS || strip ? DE_QUADS_MAX : DE_QUADS_MAX * 2
    var indexShift = ((vertTypeID & GE_VTYPE_IDX_MASK) >> GE_VTYPE_IDX_SHIFT) - 1
    var any = false
    var start
    for (start = 0; start < vertexCount - strip; start += partSize) {
      if (
        drawEngine_SubmitPrim(
          inds !== 0 ? verts : verts + start * dec.VertexSize(),
          inds !== 0 ? inds + (start << indexShift) : 0,
          prim,
          Math.min(partSize + strip, vertexCount - start),
          dec,
          vertTypeID,
          clockwise,
          clipInfoFlags,
          host
        )
      ) {
        any = true
      }
    }
    drawEngine_bytesRead = vertexCount * dec.VertexSize()
    return any
  }

  // Into de_decoded. This is able to continue a partial decode: we don't necessarily
  // start from zero here (although we do most of the time).
  function de_DecodeVerts(dec) {
    var i = de_decodeVertsCounter
    var stride = dec.decFmt.stride
    var numDecodedVerts = de_numDecodedVerts
    var dv
    var count
    var from
    var to
    for (; i < de_numDrawVerts; i++) {
      dv = de_drawVerts[i]
      de_drawVertexOffsets[i] = numDecodedVerts - dv.indexLowerBound
      count = dv.indexUpperBound - dv.indexLowerBound + 1
      if (count + numDecodedVerts > VERTEX_BUFFER_MAX) {
        // SubmitPrim flushes before this can happen.
        break
      }
      to = numDecodedVerts * stride
      if (dv.predecoded) {
        from = dv.verts + dv.indexLowerBound * stride
        if (from !== to) {
          de_decoded.U8.set(
            de_decoded.U8.subarray(from, from + count * stride),
            to
          )
        }
      } else {
        // Decode the verts (and at the same time apply morphing/skinning). Simple.
        dec.DecodeVerts(
          de_decoded,
          to,
          dv.verts + dv.indexLowerBound * dec.size,
          dv.uvScale,
          count,
          dv.host
        )
      }
      numDecodedVerts += count
    }
    de_numDecodedVerts = numDecodedVerts
    de_decodeVertsCounter = i
  }

  // We've already collapsed subsequent draws with the same vertex pointer, so no
  // tricky logic here anymore. Returns how many indices there are.
  function de_DecodeInds() {
    var i = de_decodeIndsCounter
    var di
    var offset
    for (; i < de_numDrawInds; i++) {
      di = de_drawInds[i]
      offset = de_drawVertexOffsets[di.vertDecodeIndex] + di.offset
      if (di.indexType === 0) {
        IndexGenerator_AddPrim(di.prim, di.vertexCount, offset, di.clockwise)
      } else {
        de_OpenIndices(di.indexType, di.inds, di.host)
        IndexGenerator_TranslatePrim(
          di.prim,
          di.vertexCount,
          de_idxHeap,
          de_idxPos,
          de_idxStep,
          offset,
          di.clockwise
        )
      }
    }
    de_decodeIndsCounter = i
    return de_indexCount
  }

  function de_CollectedPureDraw() {
    if (de_anyCCWOrIndexed) {
      return false
    }
    switch (de_seenPrims) {
      case 1 << GE_PRIM_TRIANGLE_STRIP:
        return de_numDrawInds === 1
      case 1 << GE_PRIM_LINES:
      case 1 << GE_PRIM_POINTS:
      case 1 << GE_PRIM_TRIANGLES:
        return true
      default:
        return false
    }
  }

  // Leaves de_prim, de_vertexCount and de_useElements.
  function de_DecodeIndsAndGetData(forceIndexed) {
    if (!forceIndexed && de_CollectedPureDraw()) {
      de_prim = de_drawInds[0].prim
      de_vertexCount = de_numDecodedVerts
      de_useElements = false
    } else {
      de_vertexCount = de_DecodeInds()
      de_prim = IndexGenerator_GeneralPrim(de_drawInds[0].prim)
      de_useElements = true
    }
  }

  function drawEngine_CanUseHardwareTransform(prim) {
    return (
      de_useHWTransform &&
      !gstate_isModeThrough() &&
      prim !== GE_PRIM_RECTANGLES &&
      prim > GE_PRIM_LINE_STRIP
    )
  }

  // Flush ------------------------------------------------------------------------

  function de_Reset() {
    var bounds = gstate_c.vertBounds
    de_indexCount = 0
    de_numDecodedVerts = 0
    de_numDrawVerts = 0
    de_numDrawInds = 0
    de_vertexCountInDrawCalls = 0
    de_expandedVerts = 0
    de_numVertsToDecode = 0
    de_decodeIndsCounter = 0
    de_decodeVertsCounter = 0
    de_seenPrims = 0
    de_anyCCWOrIndexed = false
    de_flags = 0
    gstate_c.vertexFullAlpha = true
    // Now seems as good a time as any to reset the min/max coords, which we may examine
    // later.
    bounds.minU = 512
    bounds.minV = 512
    bounds.maxU = 0
    bounds.maxV = 0
  }

  function de_ResetAfterDraw() {
    var stats = gpuStats.perFrame
    stats.numFlushes++
    stats.numDrawCalls += de_numDrawInds
    stats.numVertexDecodes += de_numDrawVerts
    stats.numVertsSubmitted += de_vertexCountInDrawCalls
    stats.numVertsDecoded += de_numDecodedVerts
    de_Reset()
    gstate_c.drawnSinceSelfTextureCopy.Add(gstate_c.queuedSelfTextureDraws)
    gstate_c.queuedSelfTextureDraws.Clear()
  }

  function de_UpdateVertexFullAlpha() {
    var hasColor = (de_lastVType & GE_VTYPE_COL_MASK) !== 0
    if (!gstate_c.vertexFullAlpha) {
      return
    }
    if (gstate_isModeThrough()) {
      gstate_c.vertexFullAlpha = hasColor || gstate_getMaterialAmbientA() === 255
    } else {
      gstate_c.vertexFullAlpha =
        ((hasColor && (gstate[0x53] & 1) !== 0) ||
          gstate_getMaterialAmbientA() === 255) &&
        (!gstate_isLightingEnabled() || gstate_getAmbientA() === 255)
    }
  }

  // Dispatches the queued-up draws.
  function drawEngine_Flush() {
    if (de_numDrawVerts === 0) {
      return
    }
    if (gl === null || glcaps.lost) {
      gpuStats.perFrame.numVertsDrawn += de_vertexCountInDrawCalls
      de_ResetAfterDraw()
      return
    }
    de_DoFlush()
    de_ResetAfterDraw()
    framebufferManager_SetColorUpdated(gstate_c.skipDrawReason)
  }

  function de_DoFlush() {
    var prim = de_prevPrim
    var useHWTransform = drawEngine_CanUseHardwareTransform(prim)
    var changed
    var vshader
    if (useHWTransform && !glcaps.webgl2 && de_NeedsProvokingVertex()) {
      // JS: there are no flat varyings in WebGL 1, see de_UnshareFlat.
      useHWTransform = false
    }
    if (
      (de_flags & ClipInfoFlags_Valid) !== 0 &&
      (de_flags & ClipInfoFlags_SoftClipCull) !== 0
    ) {
      useHWTransform = false
    }
    de_CheckSkinnedMinMaxZ(useHWTransform)
    if (de_flags !== de_lastFlags) {
      changed = de_flags ^ de_lastFlags
      if (changed & (ClipInfoFlags_DepthClampFragment | ClipInfoFlags_MinMaxZDiscard)) {
        gstate_Dirty(
          DIRTY_VERTEXSHADER_STATE | DIRTY_FRAGMENTSHADER_STATE | DIRTY_RASTER_STATE
        )
      }
      if (changed & ClipInfoFlags_NoNearClip) {
        gstate_Dirty(DIRTY_VERTEXSHADER_STATE)
      }
      if (changed & ClipInfoFlags_FlatZ) {
        gstate_Dirty(DIRTY_TEXTURE_PARAMS)
      }
      de_lastFlags = de_flags
    }
    if (useHWTransform !== de_lastUseHwTransform) {
      gstate_Dirty(
        DIRTY_VERTEXSHADER_STATE | DIRTY_FRAGMENTSHADER_STATE | DIRTY_RASTER_STATE
      )
      de_lastUseHwTransform = useHWTransform
    }

    de_BeginCpuClip(useHWTransform)
    vshader = shaderManager_ApplyVertexShader(
      useHWTransform,
      de_dec.VertexType(),
      de_clipCpuLit ? de_flags | ClipInfoFlags_CpuLit : de_flags,
      drawEngine_vsid
    )
    if (!vshader) {
      // Both the requested shader and the software transform fallback failed to
      // compile. Not much we can do here, let's skip drawing.
      return
    }
    // In case shader compilation failed and it fell back.
    if (vshader.useHWTransform) {
      de_FlushHardware(vshader)
    } else {
      de_FlushSoftware(vshader)
    }
  }

  // Whether the texture has to be applied before the draw.
  function de_TextureIsDirty() {
    if (
      gstate_IsDirty(DIRTY_TEXTURE_IMAGE | DIRTY_TEXTURE_PARAMS) &&
      !gstate_isModeClear() &&
      gstate_isTextureMapEnabled()
    ) {
      return true
    }
    if (gstate_getTextureAddress(0) === ((gstate_getFrameBufRawAddress() | 0x04000000) >>> 0)) {
      // This catches the case of clearing a texture. (#10957)
      gstate_Dirty(DIRTY_TEXTURE_IMAGE)
    }
    return false
  }

  function de_FlushHardware(vshader) {
    var fmt = de_dec.decFmt
    var textureResult
    var mask
    if (de_clipActive) {
      de_DecodeClipCull()
    } else {
      de_DecodeVerts(de_dec)
      de_clipNumVerts = de_numDecodedVerts
      de_DecodeIndsAndGetData(false)
    }
    gpuStats.perFrame.numVertsDrawn += de_vertexCount
    de_UpdateVertexFullAlpha()

    if (de_TextureIsDirty()) {
      textureResult = textureCache_ApplyTexture(true)
      textureCache_ApplySampler(
        textureResult,
        (de_flags & ClipInfoFlags_FlatZ) !== 0,
        false
      )
      gstate_Clean(DIRTY_TEXTURE_IMAGE | DIRTY_TEXTURE_PARAMS)
    }

    // Need to ApplyDrawState after ApplyTexture because depal can launch a render pass
    // and that wrecks the state.
    drawEngine_ApplyDrawState(de_prim)
    drawEngine_ApplyDrawStateLate(false, 0)
    if (
      !shaderManager_ApplyFragmentShader(
        drawEngine_vsid,
        vshader,
        drawEngine_pipelineState,
        de_flags,
        false
      )
    ) {
      // Failed to link. No program is bound, so drawing would use whatever was bound
      // before.
      return
    }
    if (de_vertexCount === 0) {
      return
    }

    de_Upload(0x8892, de_decoded.U8, de_clipNumVerts * fmt.stride)
    mask = drawEngine_SetupDecFmtForDraw(fmt)
    if (de_clipCpuLit) {
      if (de_clipHasStream) {
        de_Upload(0x8892, de_cpuLitStream.U8, de_clipNumVerts * 8)
      } else {
        de_BindZeroCpuLit()
      }
      mask |= de_Attrib(5, DEC_U8_4, 8, 0) | de_Attrib(6, DEC_U8_4, 8, 4)
    }
    glc_EnableAttribs(mask)
    if (de_useElements) {
      de_DrawIndexed(0, de_vertexCount)
    } else {
      gl.drawArrays(
        de_prim === GE_PRIM_TRIANGLE_STRIP ? 0x0005 : 0x0004,
        0,
        de_vertexCount
      )
    }
  }

  // The stream for the lit draws that nothing was clipped of.
  function de_BindZeroCpuLit() {
    if (de_zeroCpuLitBuffer) {
      glc_BindArrayBuffer(de_zeroCpuLitBuffer)
      return
    }
    de_zeroCpuLitBuffer = gl.createBuffer()
    glc_BindArrayBuffer(de_zeroCpuLitBuffer)
    gl.bufferData(0x8892, VERTEX_BUFFER_MAX * 8, 0x88e4)
  }

  // Triangles, with the count indices of de_decIndex from start on.
  function de_DrawIndexed(start, count) {
    var data = de_indexBytes
    if (!data) {
      data = de_indexBytes = new Uint8Array(de_decIndex.buffer)
    }
    if (start !== 0) {
      data = new Uint8Array(de_decIndex.buffer, start * 2, count * 2)
    }
    de_Upload(0x8893, data, count * 2)
    gl.drawElements(0x0004, count, 0x1403, 0)
  }

  var de_indexBytes = null
  var de_swParams = null
  var de_swResult = null

  function de_FlushSoftware(vshader) {
    var params = de_swParams
    var result = de_swResult
    var flatZ = (de_flags & ClipInfoFlags_FlatZ) !== 0
    var textureNeedsApply
    var textureResult = null
    var vertexCount
    var action
    var prim
    var unshared
    if (!params) {
      params = de_swParams = new SoftwareTransformParams()
      result = de_swResult = new SoftwareTransformResult()
      params.decoded = de_decoded
      params.transformed = de_transformed
      params.transformedExpanded = de_transformedExpanded
      // Clear in OpenGL respects scissor rects, so we'll use it.
      params.allowClear = true
      params.allowSeparateAlphaClear = true
    }
    gpuStats.perFrame.numSoftTransformedDraws++
    de_DecodeVerts(de_dec)
    vertexCount = de_DecodeInds()
    de_UpdateVertexFullAlpha()
    prim = IndexGenerator_GeneralPrim(de_drawInds[0].prim)
    // JS: the count is not cut for WebGL 1: it is of indices, which 16 bits don't
    // limit.

    textureNeedsApply = de_TextureIsDirty()
    if (textureNeedsApply) {
      gstate_Clean(DIRTY_TEXTURE_IMAGE | DIRTY_TEXTURE_PARAMS)
      gstate_c.dstSquared = false
      textureResult = textureCache_ApplyTexture(true)
    }

    params.everUsedEqualDepth = de_everUsedEqualDepth
    params.clipInfoFlags = de_flags
    params.trianglesReversed = de_BatchTrianglesReversed()
    result.setStencil = false
    result.stencilValue = 0
    result.pixelMapped = false
    result.indsStart = 0
    result.drawVertexCount = 0
    result.drawIndexCount = 0
    action = RunSoftwareTransform(
      params,
      prim,
      de_dec.VertexType(),
      de_dec.decFmt,
      de_numDecodedVerts,
      DE_VERTS_MAX,
      vertexCount,
      de_decIndex,
      0,
      de_decIndex.length,
      result
    )
    if (textureNeedsApply) {
      textureCache_ApplySampler(textureResult, flatZ, result.pixelMapped)
      if (gstate_c.dstSquared) {
        gstate_Dirty(DIRTY_BLEND_STATE)
      }
    }

    // Need to ApplyDrawState after ApplyTexture because depal can launch a render pass
    // and that wrecks the state.
    drawEngine_ApplyDrawState(prim)
    drawEngine_ApplyDrawStateLate(result.setStencil, result.stencilValue)
    if (
      !shaderManager_ApplyFragmentShader(
        drawEngine_vsid,
        vshader,
        drawEngine_pipelineState,
        de_flags,
        result.pixelMapped
      )
    ) {
      // Not much we can do here. Let's skip drawing.
      return
    }

    if (action === SW_DRAW_INDEXED) {
      if (result.drawIndexCount === 0) {
        return
      }
      unshared = !glcaps.webgl2 && de_NeedsProvokingVertex()
      if (unshared) {
        de_UnshareFlat(result)
        de_Upload(0x8892, de_flatVerts.U8, result.drawIndexCount * 40)
      } else {
        de_Upload(0x8892, result.drawBuffer.U8, result.drawVertexCount * 40)
      }
      gl.vertexAttribPointer(0, 4, 0x1406, false, 40, 0)
      gl.vertexAttribPointer(1, 3, 0x1406, false, 40, 16)
      gl.vertexAttribPointer(2, 4, 0x1401, true, 40, 32)
      gl.vertexAttribPointer(3, 4, 0x1401, true, 40, 36)
      gl.vertexAttribPointer(7, 1, 0x1406, false, 40, 28)
      glc_EnableAttribs(0x8f)
      if (unshared) {
        gl.drawArrays(0x0004, 0, result.drawIndexCount)
      } else {
        de_DrawIndexed(result.indsStart, result.drawIndexCount)
      }
      gpuStats.perFrame.numVertsDrawn += result.drawIndexCount
    } else if (action === SW_CLEAR) {
      de_Clear(result.color, result.depth)
    }
  }

  // Flat shading only changes the color, and only when it differs per vertex (a vertex
  // color, or lighting). It reaches the output through the RGB writes and the alpha and
  // color tests (alpha and stencil writes come from the stencil ops).
  function de_NeedsProvokingVertex() {
    if (gstate_getShadeMode() !== GE_SHADE_FLAT) {
      return false
    }
    if ((de_lastVType & GE_VTYPE_COL_MASK) === 0 && !gstate_isLightingEnabled()) {
      return false
    }
    return (
      gstate_isModeClear() ||
      (gstate[0xe8] & 0xffffff) !== 0xffffff ||
      gstate_isAlphaTestEnabled() ||
      gstate_isColorTestEnabled()
    )
  }

  // JS: for flat shading without flat varyings (WebGL 1), triangles that share no
  // vertices, with the colors of the last one in all three. They're drawn without
  // indices, so there can be more than 65536 of them.
  var de_flatVerts = null

  function de_UnshareFlat(result) {
    var count = result.drawIndexCount
    var S = result.drawBuffer.S32
    var start = result.indsStart
    var D
    var i
    var j
    var k
    var s
    var c
    var d = 0
    if (!de_flatVerts || de_flatVerts.U8.length < count * 40) {
      de_flatVerts = new VertexBuffer(Math.max(count, 4096) * 40)
    }
    D = de_flatVerts.S32
    for (i = 0; i + 2 < count; i += 3) {
      c = de_decIndex[start + i + 2] * 10
      for (j = 0; j < 3; j++) {
        s = de_decIndex[start + i + j] * 10
        for (k = 0; k < 8; k++) {
          D[d + k] = S[s + k]
        }
        D[d + 8] = S[c + 8]
        D[d + 9] = S[c + 9]
        d += 10
      }
    }
  }

  // The scissor is that of ApplyDrawState.
  function de_Clear(clearColor, clearDepth) {
    var colorMask = gstate_isClearModeColorMask()
    var alphaMask = gstate_isClearModeAlphaMask()
    var depthMask = gstate_isClearModeDepthMask()
    var target = 0
    if (colorMask || alphaMask) {
      target |= 0x4000
      // Without this, we will clear RGB when clearing stencil, which breaks games.
      glc_ColorMask(colorMask, colorMask, colorMask, alphaMask)
      gl.clearColor(
        (clearColor & 0xff) / 255,
        ((clearColor >>> 8) & 0xff) / 255,
        ((clearColor >>> 16) & 0xff) / 255,
        (clearColor >>> 24) / 255
      )
    }
    if (alphaMask) {
      target |= 0x0400
      glc_SetStencil(true, 0x0207, 0xff, 0xff, 0xff, 0x1e01, 0x1e01, 0x1e01)
      gl.clearStencil(clearColor >>> 24)
    }
    if (depthMask) {
      target |= 0x0100
      glc_SetDepth(true, true, 0x0207)
      gl.clearDepth(clearDepth)
    }
    if (target !== 0) {
      gl.clear(target)
    }
    if (
      gstate_Use(GPU_USE_CLEAR_RAM_HACK) &&
      colorMask &&
      (alphaMask || gstate_c.framebufFormat === GE_FORMAT_565)
    ) {
      framebufferManager_ApplyClearToMemory(
        gstate_getScissorX1(),
        gstate_getScissorY1(),
        gstate_getScissorX2() + 1,
        gstate_getScissorY2() + 1,
        clearColor
      )
    }
    // Make sure the color mask gets re-applied.
    gstate_Dirty(DIRTY_BLEND_STATE | DIRTY_DEPTHSTENCIL_STATE)
  }
