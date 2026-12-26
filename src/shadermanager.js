  // GPU/GLES/ShaderManagerGLES.cpp and GPU/Common/ShaderUniforms.cpp: the shaders
  // by id, the programs by pair of shaders, and their uniforms.
  // JS: there is no cache of shaders on disk.
  //
  // shaderManager_ApplyVertexShader and shaderManager_ApplyFragmentShader, in this
  // order, leave the program for the draw in use, with its uniforms up to date.

  // The slots of the textures.
  var TEX_SLOT_PSP_TEXTURE = 0
  var TEX_SLOT_SHADERBLEND_SRC = 1
  var TEX_SLOT_ALPHATEST = 2
  var TEX_SLOT_CLUT = 3

  // The names of the attributes by location.
  var shaderManager_attribs = [
    "position",
    "texcoord",
    "color0",
    "color1",
    "normal",
    "cpulit0",
    "cpulit1",
    "fog",
  ]

  // The uniforms. The first ones are the matrices.
  var U_PROJ = 0
  var U_WORLD = 1
  var U_VIEW = 2
  var U_TEXMTX = 3
  var U_XYWH = 4
  var U_VPSCALE = 5
  var U_VPOFFSET = 6
  var U_RASTEROFFSET = 7
  var U_MINZMAXZ = 8
  var U_TEXENV = 9
  var U_FOGCOLOR = 10
  var U_FOGCOEF = 11
  var U_ALPHACOLORREF = 12
  var U_ALPHACOLORMASK = 13
  var U_COLORWRITEMASK = 14
  var U_STENCILREPLACEVALUE = 15
  var U_BLENDFIXA = 16
  var U_BLENDFIXB = 17
  var U_FBOTEXSIZE = 18
  var U_AMBIENT = 19
  var U_MATAMBIENTALPHA = 20
  var U_MATDIFFUSE = 21
  var U_MATSPECULAR = 22
  var U_MATEMISSIVE = 23
  var U_UVSCALEOFFSET = 24
  var U_TEXCLAMP = 25
  var U_TEXCLAMPOFF = 26
  var U_TEXNOALPHAMUL = 27
  var U_LIGHTCONTROL = 28
  var U_DEPAL = 29
  var U_MIPBIAS = 30
  var U_TEXLODBIAS = 31
  var U_LIGHTS = 32 // 7 for each light: pos, dir, att, angle, colors
  var shaderManager_uniformNames = [
    "u_proj",
    "u_world",
    "u_view",
    "u_texmtx",
    "u_xywh",
    "u_vpScale",
    "u_vpOffset",
    "u_rasterOffset",
    "u_minZmaxZ",
    "u_texenv",
    "u_fogcolor",
    "u_fogcoef",
    "u_alphacolorref",
    "u_alphacolormask",
    "u_colorWriteMask",
    "u_stencilReplaceValue",
    "u_blendFixA",
    "u_blendFixB",
    "u_fbotexSize",
    "u_ambient",
    "u_matambientalpha",
    "u_matdiffuse",
    "u_matspecular",
    "u_matemissive",
    "u_uvscaleoffset",
    "u_texclamp",
    "u_texclampoff",
    "u_texNoAlphaMul",
    "u_lightControl",
    "u_depal_mask_shift_off_fmt",
    "u_mipBias",
    "u_texLodBias",
  ]
  var shaderManager_lightNames = [
    "u_lightpos",
    "u_lightdir",
    "u_lightatt",
    "u_lightangle_spotCoef",
    "u_lightambient",
    "u_lightdiffuse",
    "u_lightspecular",
  ]
  var U_COUNT = 60

  // From the two words of a key to an object. JS: it is asked for at every change
  // of state, so there are no strings: open addressing in typed arrays.
  function ShaderTable() {
    this.size = 256
    this.count = 0
    this.lo = new Int32Array(this.size)
    this.hi = new Int32Array(this.size)
    this.values = []
    this.values.length = this.size
  }

  ShaderTable.prototype.slot = function (lo, hi) {
    var mask = this.size - 1
    var h = imul(lo ^ imul(hi, 0x9e3779b1), 0x85ebca6b)
    var i = (h ^ (h >>> 15)) & mask
    while (
      this.values[i] !== undefined &&
      (this.lo[i] !== lo || this.hi[i] !== hi)
    ) {
      i = (i + 1) & mask
    }
    return i
  }

  // undefined when there is none.
  ShaderTable.prototype.get = function (lo, hi) {
    return this.values[this.slot(lo, hi)]
  }

  ShaderTable.prototype.set = function (lo, hi, value) {
    var i = this.slot(lo, hi)
    var old
    if (this.values[i] === undefined) {
      this.count++
      this.lo[i] = lo
      this.hi[i] = hi
    }
    this.values[i] = value
    if (this.count * 2 > this.size) {
      old = { lo: this.lo, hi: this.hi, values: this.values }
      this.size *= 2
      this.count = 0
      this.lo = new Int32Array(this.size)
      this.hi = new Int32Array(this.size)
      this.values = []
      this.values.length = this.size
      for (i = 0; i < old.values.length; i++) {
        if (old.values[i] !== undefined) {
          this.set(old.lo[i], old.hi[i], old.values[i])
        }
      }
    }
  }

  var shaderManager_vsCache = null
  var shaderManager_fsCache = null
  var shaderManager_linkedCache = null // by the index of the two shaders
  var shaderManager_programs = [] // the linked shaders
  // The dirty uniforms of each program, by its index.
  var shaderManager_dirty = new Int32Array(64)
  var shaderManager_numShaders = 0
  var shaderManager_lastShader = null
  var shaderManager_lastVShaderSame = false
  var shaderManager_switchDirty = 0 // for all but the last shader
  var shaderManager_lastVSID = new VShaderID()
  var shaderManager_lastFSID = new FShaderID()
  var shaderManager_tempID = new VShaderID()

  // Shader. gen: a GeneratedShader.
  function ShaderGLES(gen, isFragment, useHWTransform) {
    this.index = shaderManager_numShaders++
    this.shader = glc_CompileShader(
      isFragment ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER,
      gen.source
    )
    this.useHWTransform = useHWTransform
    this.uniformMask = gen.uniformMask
    this.attrMask = gen.attrMask
    this.clipDistances = gen.clipDistances
  }

  // LinkedShader. program is null if the browser does not take it.
  function LinkedShader(vs, fs) {
    var i
    var j
    var names = shaderManager_uniformNames
    var program = glc_LinkProgram(vs.shader, fs.shader, shaderManager_attribs)
    this.vs = vs
    this.fs = fs
    this.program = program
    this.useHWTransform = vs.useHWTransform
    this.attrMask = vs.attrMask
    this.clipDistances = vs.clipDistances
    this.availableUniforms = vs.uniformMask | fs.uniformMask
    this.locs = []
    // What the program has now, not to set again the same value: many of the bits
    // of gstate_c.dirty stand for more than one uniform.
    this.values = fillArray(new Float32Array(U_COUNT * 4), NaN)
    this.matrices = fillArray(new Float32Array(4 * 16), NaN)
    this.uints = fillArray(new Float64Array(U_LIGHTS), -1)
    this.index = shaderManager_programs.length
    shaderManager_programs.push(this)
    if (this.index >= shaderManager_dirty.length) {
      i = new Int32Array(shaderManager_dirty.length * 2)
      i.set(shaderManager_dirty)
      shaderManager_dirty = i
    }
    shaderManager_dirty[this.index] = DIRTY_ALL_UNIFORMS
    if (!program) {
      return
    }

    glc_UseProgram(program)
    for (i = 0; i < names.length; i++) {
      this.locs.push(gl.getUniformLocation(program, names[i]))
    }
    for (i = 0; i < 4; i++) {
      for (j = 0; j < shaderManager_lightNames.length; j++) {
        this.locs.push(
          gl.getUniformLocation(program, shaderManager_lightNames[j] + i)
        )
      }
    }
    // A location that is null is ignored.
    gl.uniform1i(gl.getUniformLocation(program, "tex"), TEX_SLOT_PSP_TEXTURE)
    gl.uniform1i(
      gl.getUniformLocation(program, "fbotex"),
      TEX_SLOT_SHADERBLEND_SRC
    )
    gl.uniform1i(gl.getUniformLocation(program, "testtex"), TEX_SLOT_ALPHATEST)
    gl.uniform1i(gl.getUniformLocation(program, "pal"), TEX_SLOT_CLUT)
    // Used in the shader for range culling.
    gl.uniform1f(gl.getUniformLocation(program, "u_NaN"), NaN)
  }

  // The values for the next SetUniform.
  var sm_v = new Float32Array(4)
  var sm_v3 = sm_v.subarray(0, 3)
  var sm_m = new Float32Array(16)

  // Sets the first n floats of sm_v.
  function sm_SetF(ls, u, n) {
    var loc = ls.locs[u]
    var c = ls.values
    var v = sm_v
    var o = u << 2
    if (loc === null) {
      return
    }
    if (n === 4) {
      if (
        c[o] === v[0] &&
        c[o + 1] === v[1] &&
        c[o + 2] === v[2] &&
        c[o + 3] === v[3]
      ) {
        return
      }
      c[o + 3] = v[3]
      gl.uniform4f(loc, v[0], v[1], v[2], v[3])
    } else if (n === 3) {
      if (c[o] === v[0] && c[o + 1] === v[1] && c[o + 2] === v[2]) {
        return
      }
      gl.uniform3f(loc, v[0], v[1], v[2])
    } else {
      if (c[o] === v[0] && c[o + 1] === v[1]) {
        return
      }
      gl.uniform2f(loc, v[0], v[1])
    }
    c[o] = v[0]
    c[o + 1] = v[1]
    c[o + 2] = v[2]
  }

  function sm_Set1F(ls, u, value) {
    var loc = ls.locs[u]
    if (loc !== null) {
      sm_v[0] = value
      if (ls.values[u << 2] !== sm_v[0]) {
        ls.values[u << 2] = sm_v[0]
        gl.uniform1f(loc, value)
      }
    }
  }

  function sm_Set2F(ls, u, x, y) {
    sm_v[0] = x
    sm_v[1] = y
    sm_SetF(ls, u, 2)
  }

  function sm_Set4F(ls, u, x, y, z, w) {
    sm_v[0] = x
    sm_v[1] = y
    sm_v[2] = z
    sm_v[3] = w
    sm_SetF(ls, u, 4)
  }

  function sm_SetU(ls, u, value) {
    var loc = ls.locs[u]
    value = value >>> 0
    if (loc !== null && ls.uints[u] !== value) {
      ls.uints[u] = value
      gl.uniform1ui(loc, value)
    }
  }

  function sm_SetColor3(ls, u, color) {
    sm_v[0] = (color & 0xff) / 255
    sm_v[1] = ((color >> 8) & 0xff) / 255
    sm_v[2] = ((color >> 16) & 0xff) / 255
    sm_SetF(ls, u, 3)
  }

  function sm_SetColor3Extra(ls, u, color, extra) {
    sm_v[0] = (color & 0xff) / 255
    sm_v[1] = ((color >> 8) & 0xff) / 255
    sm_v[2] = ((color >> 16) & 0xff) / 255
    sm_v[3] = extra
    sm_SetF(ls, u, 4)
  }

  // Three floats of 24 bits from the registers.
  function sm_SetFloat24x3(ls, u, reg, normalize) {
    sm_v[0] = getFloat24(gstate[reg])
    sm_v[1] = getFloat24(gstate[reg + 1])
    sm_v[2] = getFloat24(gstate[reg + 2])
    if (normalize) {
      Vec3NormalizeOr001(sm_v3)
    }
    sm_SetF(ls, u, 3)
  }

  function sm_SetMatrix(ls, u, m) {
    var loc = ls.locs[u]
    var c = ls.matrices
    var o = u << 4
    var i = 0
    if (loc === null) {
      return
    }
    while (i < 16 && c[o + i] === m[i]) {
      i++
    }
    if (i < 16) {
      c.set(m, o)
      gl.uniformMatrix4fv(loc, false, m)
    }
  }

  function sm_SetMatrix4x3(ls, u, m4x3) {
    if (ls.locs[u] !== null) {
      ConvertMatrix4x3To4x4Transposed(sm_m, m4x3)
      sm_SetMatrix(ls, u, sm_m)
    }
  }

  // The program is in use.
  function shaderManager_UpdateUniforms(ls, pixelMapped) {
    var dirty = shaderManager_dirty[ls.index] & ls.availableUniforms
    var a
    var b
    var i
    var u
    shaderManager_dirty[ls.index] = 0
    if (dirty === 0) {
      return
    }

    // JS: a bit is shared by several uniforms, and those the program does not have
    // have no location, which is asked first where the value costs something.
    if (dirty & DIRTY_DEPAL && ls.locs[U_DEPAL] !== null) {
      sm_SetU(ls, U_DEPAL, PackDepalBits(pixelMapped))
    }

    // Update any dirty uniforms before we draw
    if (dirty & DIRTY_PROJMATRIX) {
      sm_SetMatrix(ls, U_PROJ, GetRenderProjMatrix())
    }
    if (dirty & DIRTY_FRAMEBUFFER_DIM) {
      sm_Set4F(
        ls,
        U_XYWH,
        gstate_c.curRTOffsetX,
        gstate_c.curRTOffsetY,
        2 / gstate_c.curRTWidth,
        2 / gstate_c.curRTHeight
      )
    }
    if (dirty & DIRTY_TEXENV) {
      sm_SetColor3(ls, U_TEXENV, gstate[GE_CMD_TEXENVCOLOR])
    }
    if (dirty & DIRTY_TEX_ALPHA_MUL && ls.locs[U_TEXNOALPHAMUL] !== null) {
      sm_Set2F(
        ls,
        U_TEXNOALPHAMUL,
        gstate_isTextureAlphaUsed() &&
          !(
            gstate_c.textureSolidAlpha &&
            gstate_getTextureFunction() !== GE_TEXFUNC_REPLACE
          )
          ? 0
          : 1,
        gstate_isColorDoublingEnabled() ? 2 : 1
      )
    }
    if (dirty & DIRTY_ALPHACOLORREF) {
      a = gstate_getColorTestRef()
      b = gstate_getAlphaTestRef() & gstate_getAlphaTestMask()
      if (glcaps.bitwiseOps) {
        sm_SetU(ls, U_ALPHACOLORREF, a | (b << 24))
      } else {
        // Unscaled: 0 - 255, not 0 - 1.
        sm_Set4F(
          ls,
          U_ALPHACOLORREF,
          a & 0xff,
          (a >> 8) & 0xff,
          (a >> 16) & 0xff,
          b
        )
      }
    }
    if (dirty & DIRTY_ALPHACOLORMASK) {
      sm_SetU(
        ls,
        U_ALPHACOLORMASK,
        gstate_getColorTestMask() | (gstate_getAlphaTestMask() << 24)
      )
    }
    if (dirty & DIRTY_COLORWRITEMASK) {
      sm_SetU(ls, U_COLORWRITEMASK, ~gstate_getColorMask())
    }
    if (dirty & DIRTY_FOGCOLOR) {
      sm_SetColor3(ls, U_FOGCOLOR, gstate[GE_CMD_FOGCOLOR])
    }
    if (dirty & DIRTY_FOGCOEF) {
      UpdateFogCoef(sm_v)
      sm_SetF(ls, U_FOGCOEF, 2)
    }
    if (dirty & DIRTY_UVSCALEOFFSET) {
      UpdateUVScaleOff(sm_v)
      sm_SetF(ls, U_UVSCALEOFFSET, 4)
    }

    if (dirty & DIRTY_TEXCLAMP && ls.locs[U_TEXCLAMP] !== null) {
      CalcTexClamp(ls)
    }

    if (dirty & DIRTY_MIPBIAS) {
      a = gstate_getTexLevelOffset16() / 16
      sm_Set1F(ls, U_MIPBIAS, (a + 0.5) / (gstate_getTextureMaxLevel() + 1))
      // For GPU_USE_SHADER_LOD_BIAS: the sampler applies the bias only in auto
      // mode.
      sm_Set1F(
        ls,
        U_TEXLODBIAS,
        gstate_getTexLevelMode() === GE_TEXLEVEL_MODE_AUTO ? a : 0
      )
    }

    // Transform
    if (dirty & DIRTY_WORLDMATRIX) {
      sm_SetMatrix4x3(ls, U_WORLD, gstate_worldMatrix)
    }
    if (dirty & DIRTY_VIEWMATRIX) {
      sm_SetMatrix4x3(ls, U_VIEW, GetRenderViewMatrix())
    }
    if (dirty & DIRTY_TEXMATRIX) {
      sm_SetMatrix4x3(ls, U_TEXMTX, gstate_tgenMatrix)
    }

    if (dirty & DIRTY_RASTER_OFFSET) {
      sm_Set2F(ls, U_RASTEROFFSET, gstate_getOffsetX(), gstate_getOffsetY())
      sm_Set2F(
        ls,
        U_MINZMAXZ,
        gstate_getDepthRangeMin(),
        gstate_getDepthRangeMax()
      )
    }

    if (dirty & DIRTY_VIEWPORT_UNIFORMS && ls.locs[U_VPSCALE] !== null) {
      gstate_getViewportOffset(sm_v)
      sm_SetF(ls, U_VPOFFSET, 3)
      gstate_getViewportScale(sm_v)
      sm_SetF(ls, U_VPSCALE, 3)
    }

    if (dirty & DIRTY_STENCILREPLACEVALUE) {
      sm_Set1F(ls, U_STENCILREPLACEVALUE, gstate_getStencilTestRef() / 255)
    }

    if (dirty & DIRTY_SHADERBLEND) {
      sm_SetColor3(ls, U_BLENDFIXA, gstate_getFixA())
      sm_SetColor3(ls, U_BLENDFIXB, gstate_getFixB())
    }
    if (
      dirty & (DIRTY_SHADERBLEND | DIRTY_FRAMEBUFFER_DIM) &&
      ls.locs[U_FBOTEXSIZE] !== null
    ) {
      sm_Set2F(
        ls,
        U_FBOTEXSIZE,
        1 / gstate_c.curRTRenderWidth,
        1 / gstate_c.curRTRenderHeight
      )
    }

    // Lighting
    if (dirty & DIRTY_LIGHT_CONTROL && ls.locs[U_LIGHTCONTROL] !== null) {
      sm_SetU(ls, U_LIGHTCONTROL, PackLightControlBits())
    }
    if (dirty & DIRTY_AMBIENT) {
      sm_SetColor3Extra(
        ls,
        U_AMBIENT,
        gstate[GE_CMD_AMBIENTCOLOR],
        gstate_getAmbientA() / 255
      )
    }
    if (dirty & DIRTY_MATAMBIENTALPHA) {
      sm_SetColor3Extra(
        ls,
        U_MATAMBIENTALPHA,
        gstate[GE_CMD_MATERIALAMBIENT],
        gstate_getMaterialAmbientA() / 255
      )
    }
    if (dirty & DIRTY_MATDIFFUSE) {
      sm_SetColor3(ls, U_MATDIFFUSE, gstate[GE_CMD_MATERIALDIFFUSE])
    }
    if (dirty & DIRTY_MATEMISSIVE) {
      sm_SetColor3(ls, U_MATEMISSIVE, gstate[GE_CMD_MATERIALEMISSIVE])
    }
    if (dirty & DIRTY_MATSPECULAR && ls.locs[U_MATSPECULAR] !== null) {
      sm_SetColor3Extra(
        ls,
        U_MATSPECULAR,
        gstate[GE_CMD_MATERIALSPECULAR],
        PSPLightExponent(gstate_getMaterialSpecularCoef())
      )
    }

    if (dirty & (DIRTY_LIGHT0 | DIRTY_LIGHT1 | DIRTY_LIGHT2 | DIRTY_LIGHT3)) {
      for (i = 0; i < 4; i++) {
        u = U_LIGHTS + i * 7
        if (dirty & (DIRTY_LIGHT0 << i) && ls.locs[u] !== null) {
          // Prenormalize for cheaper calculations in shader
          sm_SetFloat24x3(
            ls,
            u,
            GE_CMD_LX0 + i * 3,
            gstate_isDirectionalLight(i)
          )
          sm_SetFloat24x3(ls, u + 1, GE_CMD_LDX0 + i * 3, true)
          sm_SetFloat24x3(ls, u + 2, GE_CMD_LKA0 + i * 3, false)
          if (ls.locs[u + 3] !== null) {
            sm_Set2F(
              ls,
              u + 3,
              getFloat24(gstate[GE_CMD_LKO0 + i]), // lcutoff
              PSPLightExponent(getFloat24(gstate[GE_CMD_LKS0 + i])) // lconv
            )
          }
          sm_SetColor3(ls, u + 4, gstate[GE_CMD_LAC0 + i * 3])
          sm_SetColor3(ls, u + 5, gstate[GE_CMD_LDC0 + i * 3])
          sm_SetColor3(ls, u + 6, gstate[GE_CMD_LSC0 + i * 3])
        }
      }
    }
  }

  // ShaderUniforms.cpp --------------------------------------------------------

  function UpdateFogCoef(out) {
    out[0] = getFloat24(gstate[GE_CMD_FOG1])
    out[1] = getFloat24(gstate[GE_CMD_FOG2])
    // The PSP just ignores infnan here (ignoring IEEE), so take it down to a valid
    // float. Workaround for
    // https://github.com/hrydgard/ppsspp/issues/5384#issuecomment-38365988
    // Not really sure what a sensible value might be, but let's try 64k.
    if (out[0] - out[0] !== 0) {
      out[0] = gstate[GE_CMD_FOG1] & 0x800000 ? -65535 : 65535
    }
    if (out[1] - out[1] !== 0) {
      out[1] = gstate[GE_CMD_FOG2] & 0x800000 ? -65535 : 65535
    }
  }

  function UpdateUVScaleOff(out) {
    if (gstate_c.textureIsFramebuffer) {
      out[0] = gstate_getTextureWidth(0) / gstate_c.curTextureWidth
      out[1] = gstate_getTextureHeight(0) / gstate_c.curTextureHeight
    } else {
      out[0] = 1
      out[1] = 1
    }
    out[2] = 0
    out[3] = 0
  }

  // The part of a video texture the frame fills: 480x272, or more where more was
  // written there (see ApplyTextureFinish of the texture cache). The VSH's UMD
  // Video player converts 480 rows, and its strips wrap around a texture they fill
  // the width of. A smaller frame doesn't shrink it: Judie no Atelier draws more of
  // the texture than its 368-wide video, and what's in memory past the frame (black)
  // is what should show there, not the frame's last column stretched.
  function VideoFrameWidth() {
    return gstate_c.videoColumns > 480 ? gstate_c.videoColumns : 480
  }

  function VideoFrameHeight() {
    return gstate_c.videoRows > 272 ? gstate_c.videoRows : 272
  }

  function VideoClampsS() {
    return gstate_getTextureWidth(0) > VideoFrameWidth()
  }

  function VideoClampsT() {
    return gstate_getTextureHeight(0) > VideoFrameHeight()
  }

  function CalcTexClamp(ls) {
    var invW = 1 / gstate_c.curTextureWidth
    var invH = 1 / gstate_c.curTextureHeight
    var w = gstate_getTextureWidth(0)
    var h = gstate_getTextureHeight(0)
    if (gstate_c.textureIsVideo) {
      // Only the video frame itself, whatever is in memory around it may be
      // garbage.
      w = Math.min(w, VideoFrameWidth())
      h = Math.min(h, VideoFrameHeight())
    }

    // First wrap xy, then half texel xy (for clamp.)
    sm_Set4F(ls, U_TEXCLAMP, w * invW, h * invH, invW * 0.5, invH * 0.5)
    sm_Set2F(
      ls,
      U_TEXCLAMPOFF,
      gstate_c.curTextureXOffset * invW,
      gstate_c.curTextureYOffset * invH
    )
  }

  function DirtyDepalForDraw(pixelMapped) {
    // The locked byte only holds for the draw the software transform worked it out
    // for. Through mode always goes through it, so a value left over from a culled
    // draw can't reach a hardware transformed one.
    var lockedByte = gstate_isModeThrough() ? gstate_c.nextDepalLockedByte : 0
    gstate_c.nextDepalLockedByte = 0
    if (
      gstate_c.shaderDepalMode !== ShaderDepalMode_OFF &&
      (pixelMapped !== gstate_c.depalPixelMapped ||
        lockedByte !== gstate_c.depalLockedByte)
    ) {
      gstate_c.dirty |= DIRTY_DEPAL
    }
    gstate_c.depalLockedByte = lockedByte
  }

  function PackDepalBits(pixelMapped) {
    var format = gstate_c.depalTextureFormat
    var val =
      gstate_getClutIndexMask() |
      (gstate_getClutIndexShift() << 8) |
      ((gstate_getClutIndexStartPos() >> 4) << 16) |
      (format << 24)
    // NOTE: This must follow similar logic to GetSamplingParams of the texture
    // cache.
    var bilinear = gstate_isMagnifyFilteringEnabled() && !pixelMapped
    // GE_FORMAT_CLUT8 is a texture from memory, the other formats are
    // framebuffers.
    var filtering =
      format === GE_FORMAT_CLUT8
        ? GetTextureFilteringSetting()
        : GetFramebufferTextureFilteringSetting()
    gstate_c.depalPixelMapped = pixelMapped
    if (filtering === TEX_FILTER_FORCE_NEAREST) {
      bilinear = false
    } else if (filtering === TEX_FILTER_FORCE_LINEAR && CanForceBilinear()) {
      bilinear = true
    }
    if (bilinear) {
      // Poke in a bilinear filter flag in the top bit.
      val |= 0x80000000
    }
    if (gstate_c.shaderDepalMode === ShaderDepalMode_CLUT8) {
      if (gstate_c.depalSmoothClut8) {
        val |= 0x40000000
      }
      if (gstate_c.depalLockedByte) {
        // Bits 24-26 are the format.
        val |= 0x08000000 | ((gstate_c.depalLockedByte - 1) << 28)
      }
    }
    return val
  }

  // For "light ubershader" bits.
  function PackLightControlBits() {
    // Bit organization
    // Bottom 4 bits are enable bits for each light.
    // Then, for each light, comes 2 bits for "comp" and 2 bits for "type".
    // At the end, at bit 20, we put the three material update bits.
    var lightControl = 0
    var type
    var i
    for (i = 0; i < 4; i++) {
      if (gstate_isLightChanEnabled(i)) {
        lightControl |= 1 << i
      }
      type = gstate_getLightType(i)
      if (type === 3) {
        // Don't want to handle this degenerate case in the shader.
        type = 0
      }
      lightControl |= gstate_getLightComputation(i) << (4 + i * 4)
      lightControl |= type << (4 + i * 4 + 2)
    }
    // Material update is 3 bits.
    return lightControl | (gstate_getMaterialUpdate() << 20)
  }

  // ShaderManagerGLES -----------------------------------------------------------

  function shaderManager_Init() {
    shaderManager_Clear(false)
  }

  function shaderManager_Shutdown() {
    shaderManager_Clear(true)
  }

  function shaderManager_ClearShaders() {
    shaderManager_Clear(true)
  }

  // What was in the lost context is already gone.
  function shaderManager_DeviceLost() {
    shaderManager_Clear(false)
    fragmentTestCache_Clear(false)
  }

  function shaderManager_DeviceRestore() {
    shaderManager_Clear(false)
  }

  function shaderManager_Clear(deleteThem) {
    var tables = [shaderManager_vsCache, shaderManager_fsCache]
    var i
    var j
    var values
    if (deleteThem && gl) {
      for (i = 0; i < shaderManager_programs.length; i++) {
        if (shaderManager_programs[i].program) {
          glc_DeleteProgram(shaderManager_programs[i].program)
        }
      }
      for (i = 0; i < 2; i++) {
        values = tables[i] ? tables[i].values : []
        for (j = 0; j < values.length; j++) {
          if (values[j]) {
            gl.deleteShader(values[j].shader)
          }
        }
      }
    }
    shaderManager_vsCache = new ShaderTable()
    shaderManager_fsCache = new ShaderTable()
    shaderManager_linkedCache = new ShaderTable()
    shaderManager_programs = []
    shaderManager_numShaders = 0
    shaderManager_lastShader = null
    shaderManager_lastFSID.set_invalid()
    shaderManager_lastVSID.set_invalid()
    gstate_Dirty(DIRTY_VERTEXSHADER_STATE | DIRTY_FRAGMENTSHADER_STATE)
  }

  // null if it fails to generate the code (a bad id). An error of the browser shows
  // when it is linked.
  function shaderManager_CompileFragmentShader(id) {
    var gen = GenerateFragmentShader(id)
    if (!gen) {
      ERROR_LOG(
        "G3D",
        "Failed to generate fragment shader with ID %s",
        id.ToDebugString()
      )
      return null
    }
    return new ShaderGLES(gen, true, false)
  }

  function shaderManager_CompileVertexShader(id) {
    var gen = GenerateVertexShader(id)
    if (!gen) {
      ERROR_LOG("G3D", "VS shader gen error: %s", id.ToDebugString())
      return null
    }
    return new ShaderGLES(gen, false, id.Bit(VS_BIT_USE_HW_TRANSFORM))
  }

  function shaderManager_ApplyVertexShader(
    useHWTransform,
    vertexType,
    clipInfoFlags,
    vsid
  ) {
    var vs
    if (gstate_c.dirty & DIRTY_VERTEXSHADER_STATE) {
      gstate_c.dirty &= ~DIRTY_VERTEXSHADER_STATE
      ComputeVertexShaderID(vsid, vertexType, useHWTransform, clipInfoFlags)
      // JS: PPSSPP forgets the last shader here, which only makes it look for it
      // again if the id is the same.
    } else {
      vsid.copyFrom(shaderManager_lastVSID)
    }

    if (
      shaderManager_lastShader !== null &&
      vsid.equals(shaderManager_lastVSID)
    ) {
      shaderManager_lastVShaderSame = true
      return shaderManager_lastShader.vs // Already all set.
    }
    shaderManager_lastVShaderSame = false
    shaderManager_lastVSID.copyFrom(vsid)

    vs = shaderManager_vsCache.get(vsid.lo, vsid.hi)
    if (vs !== undefined) {
      return vs
    }

    // Vertex shader not in cache. Let's compile it.
    vs = shaderManager_CompileVertexShader(vsid)
    if (!vs) {
      ERROR_LOG(
        "G3D",
        "Vertex shader generation failed, falling back to software transform"
      )
      // Can still work with software transform.
      ComputeVertexShaderID(
        shaderManager_tempID,
        vertexType,
        false,
        clipInfoFlags
      )
      vs = shaderManager_CompileVertexShader(shaderManager_tempID)
    }
    shaderManager_vsCache.set(vsid.lo, vsid.hi, vs)
    return vs
  }

  // Returns the LinkedShader, or null if there is nothing to draw with.
  function shaderManager_ApplyFragmentShader(
    vsid,
    vs,
    pipelineState,
    clipInfoFlags,
    pixelMapped
  ) {
    var fsid = shaderManager_lastFSID
    var last = shaderManager_lastShader
    var sameFS = true
    var dirty
    var fs
    var ls
    var lo
    var hi
    var i
    DirtyDepalForDraw(pixelMapped)
    dirty = gstate_c.dirty & DIRTY_ALL_UNIFORMS
    if (dirty) {
      if (last !== null) {
        shaderManager_dirty[last.index] |= dirty
      }
      shaderManager_switchDirty |= dirty
      gstate_c.dirty &= ~DIRTY_ALL_UNIFORMS
    }

    // JS: in 5551 the shader itself depends on the stencil's reference (0 or 1), and
    // a new one only makes its uniform dirty: PPSSPP keeps the old shader.
    if (
      gstate_c.dirty & DIRTY_FRAGMENTSHADER_STATE ||
      (dirty & DIRTY_STENCILREPLACEVALUE &&
        gstate_c.framebufFormat === GE_FORMAT_5551)
    ) {
      gstate_c.dirty &= ~DIRTY_FRAGMENTSHADER_STATE
      lo = fsid.lo
      hi = fsid.hi
      ComputeFragmentShaderID(fsid, pipelineState, clipInfoFlags)
      sameFS = fsid.lo === lo && fsid.hi === hi
    }

    if (last !== null && shaderManager_lastVShaderSame && sameFS) {
      glc_UseProgram(last.program)
      glc_SetClipDistances(last.clipDistances)
      shaderManager_UpdateUniforms(last, pixelMapped)
      return last
    }

    fs = shaderManager_fsCache.get(fsid.lo, fsid.hi)
    if (fs === undefined) {
      // Fragment shader not in cache. Let's compile it. If it fails, still insert
      // it so we don't end up spamming generation.
      fs = shaderManager_CompileFragmentShader(fsid)
      shaderManager_fsCache.set(fsid.lo, fsid.hi, fs)
    }

    // Deferred dirtying! Let's see if we can make this even more clever later.
    if (shaderManager_switchDirty !== 0) {
      for (i = 0; i < shaderManager_programs.length; i++) {
        shaderManager_dirty[i] |= shaderManager_switchDirty
      }
      shaderManager_switchDirty = 0
    }

    shaderManager_lastShader = null
    if (!vs || !fs) {
      // Can't draw. This shouldn't really happen (but can happen if fragment shader
      // generation fails)
      return null
    }

    // Okay, we have both shaders. Let's see if there's a linked one.
    ls = shaderManager_linkedCache.get(vs.index, fs.index)
    if (ls === undefined) {
      ls = new LinkedShader(vs, fs)
      gpuStats.totals.numPipelinesCreated++
      shaderManager_linkedCache.set(vs.index, fs.index, ls)
    }
    if (ls.program === null) {
      return null
    }
    glc_UseProgram(ls.program)
    glc_SetClipDistances(ls.clipDistances)
    shaderManager_UpdateUniforms(ls, pixelMapped)
    shaderManager_lastShader = ls
    return ls
  }
