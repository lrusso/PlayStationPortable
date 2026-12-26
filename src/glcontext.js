  // Common/GPU/OpenGL/ (GLFeatures.cpp, GLRenderManager.cpp, GLQueueRunner.cpp,
  // thin3d_gl.cpp): the WebGL context, what it can do, and its state.
  //
  // JS: there is no render thread and no queue of steps: the calls go straight
  // to the browser, which has its own queue. Every glc_ function that sets
  // something skips it when it is already set, so nobody else may call
  // gl.bindTexture, gl.useProgram, gl.enable... (or glc_Invalidate() after it).
  //
  // The convention is that of PPSSPP on OpenGL: the first row of a framebuffer
  // (y = 0 for GL, the bottom) is the top of the PSP's screen. Only the copy to
  // the canvas (presentation.js) flips it.
  //
  // UNPACK_ALIGNMENT is always 1.
  var gl = null
  var glcaps = {
    webgl2: false,
    maxTextureSize: 2048,
    maxTextureUnits: 8,
    anisotropy: 0, // the maximum, 0 if there is none
    depthTexture: false, // the depth of an FBO is a texture
    minMaxBlend: false,
    fragDepth: false,
    npot: false, // sizes that are not powers of 2 can repeat and have mipmaps
    uint32Index: false,
    drawBuffers: false,
    highpFragment: true,
    derivatives: false,
    floatTexture: false,
    colorBufferFloat: false,
    texture3D: false,
    bitwiseOps: false, // integers in the shaders
    clipDistance: false, // WEBGL_clip_cull_distance: gl_ClipDistance (3 or more)
    cullDistance: false, // and gl_CullDistance
    depthClamp: false, // EXT_depth_clamp
    dualSource: false, // WEBGL_blend_func_extended
    lost: false,
  }

  // The names of the extensions that glcaps comes from. The tools can take some
  // out here to test the ways without them.
  var glc_disabledExtensions = {}

  var GLC_TEXTURE_UNITS = 8
  var GL_CLIP_DISTANCE0 = 0x3000
  var GL_DEPTH_CLAMP = 0x864f

  var glc_canvas = null
  var glc_ext = {}
  var glc_restoreFuncs = []
  var glc_lostFuncs = []

  // What is set. -1 and undefined: not known.
  var glc_program
  var glc_textures = []
  var glc_textureTargets = []
  var glc_activeUnit = -1
  var glc_fbo
  var glc_arrayBuffer
  var glc_elementBuffer
  var glc_attribs = -1
  var glc_viewport = new Int32Array(4)
  var glc_scissorOn = -1
  var glc_scissor = new Int32Array(4)
  var glc_blendOn = -1
  var glc_blendFuncs = new Int32Array(4)
  var glc_blendEqs = new Int32Array(2)
  var glc_blendColor = new Float32Array(4)
  var glc_colorMask = -1
  var glc_depthTest = -1
  var glc_depthWrite = -1
  var glc_depthFunc = -1
  var glc_depthNear = -1
  var glc_depthFar = -1
  var glc_stencilOn = -1
  var glc_stencilFunc = new Int32Array(3)
  var glc_stencilWriteMask = -1
  var glc_stencilOps = new Int32Array(3)
  var glc_cullOn = -1
  var glc_cullFace = -1
  var glc_depthClampOn = -1
  var glc_clipMask = -1
  var glc_ditherOn = -1

  // For glc_DrawQuad.
  var glc_quadBuffer = null
  var glc_quadData = new Float32Array(16)
  var glc_quadProgram = null
  var glc_quadUniforms = null

  function glc_GetExtension(name) {
    if (glc_disabledExtensions[name]) {
      return null
    }
    return (
      gl.getExtension(name) ||
      gl.getExtension("WEBKIT_" + name) ||
      gl.getExtension("MOZ_" + name)
    )
  }

  // CheckGLExtensions
  function glc_CheckExtensions() {
    var e = glc_ext
    var precision
    var n
    e.lose = gl.getExtension("WEBGL_lose_context")
    e.aniso = glc_GetExtension("EXT_texture_filter_anisotropic")
    glcaps.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048
    glcaps.maxTextureUnits = Math.min(
      gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) || 8,
      GLC_TEXTURE_UNITS
    )
    glcaps.anisotropy = e.aniso
      ? gl.getParameter(e.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 0
      : 0
    precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)
    glcaps.highpFragment = !precision || precision.precision >= 23
    if (glcaps.webgl2) {
      glcaps.depthTexture = true
      glcaps.minMaxBlend = true
      glcaps.fragDepth = true
      glcaps.npot = true
      glcaps.uint32Index = true
      glcaps.drawBuffers = true
      glcaps.derivatives = true
      glcaps.floatTexture = true
      glcaps.colorBufferFloat = !!glc_GetExtension("EXT_color_buffer_float")
      glcaps.texture3D = true
      glcaps.bitwiseOps = true
      e.clip = glc_GetExtension("WEBGL_clip_cull_distance")
      n = e.clip ? gl.getParameter(e.clip.MAX_CLIP_DISTANCES_WEBGL) : 0
      glcaps.clipDistance = n >= 3
      n = e.clip
        ? gl.getParameter(e.clip.MAX_COMBINED_CLIP_AND_CULL_DISTANCES_WEBGL)
        : 0
      glcaps.cullDistance = glcaps.clipDistance && n >= 5
      e.depthClamp = glc_GetExtension("EXT_depth_clamp")
      glcaps.depthClamp = !!e.depthClamp
      e.dualSource = glc_GetExtension("WEBGL_blend_func_extended")
      glcaps.dualSource = !!e.dualSource
      return
    }
    e.depthTexture = glc_GetExtension("WEBGL_depth_texture")
    e.minMax = glc_GetExtension("EXT_blend_minmax")
    e.drawBuffers = glc_GetExtension("WEBGL_draw_buffers")
    glcaps.depthTexture = !!e.depthTexture
    glcaps.minMaxBlend = !!e.minMax
    glcaps.fragDepth = !!glc_GetExtension("EXT_frag_depth")
    glcaps.npot = false
    glcaps.uint32Index = !!glc_GetExtension("OES_element_index_uint")
    glcaps.drawBuffers = !!e.drawBuffers
    glcaps.derivatives = !!glc_GetExtension("OES_standard_derivatives")
    glcaps.floatTexture = !!glc_GetExtension("OES_texture_float")
    glcaps.colorBufferFloat = !!glc_GetExtension("WEBGL_color_buffer_float")
    glcaps.texture3D = false
    glcaps.bitwiseOps = false
    glcaps.clipDistance = false
    glcaps.cullDistance = false
    glcaps.depthClamp = false
    glcaps.dualSource = false
  }

  // canvas: where the picture goes. Returns whether there is WebGL.
  function GLContext_Init(canvas) {
    var options = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    }
    var names = ["webgl2", "webgl", "experimental-webgl"]
    var i
    GLContext_Shutdown()
    if (g_Config.sRenderer === "webgl1") {
      names = ["webgl", "experimental-webgl"]
    } else if (g_Config.sRenderer === "webgl2") {
      names = ["webgl2"]
    }
    for (i = 0; i < names.length && !gl; i++) {
      try {
        gl = canvas.getContext(names[i], options)
      } catch (e) {
        gl = null
      }
    }
    if (!gl) {
      ERROR_LOG("G3D", "There is no WebGL")
      return false
    }
    // A canvas keeps the context it had: names[i - 1] may not be what it is.
    glcaps.webgl2 =
      typeof window.WebGL2RenderingContext !== "undefined" &&
      gl instanceof window.WebGL2RenderingContext
    glcaps.lost = false
    glc_canvas = canvas
    canvas.addEventListener("webglcontextlost", glc_OnContextLost, false)
    canvas.addEventListener("webglcontextrestored", glc_OnContextRestored, false)
    glc_InitContext()
    INFO_LOG(
      "G3D",
      "%s: %s",
      glcaps.webgl2 ? "WebGL 2" : "WebGL 1",
      gl.getParameter(gl.RENDERER)
    )
    return true
  }

  function glc_InitContext() {
    glc_CheckExtensions()
    glc_quadBuffer = null
    glc_quadProgram = null
    glc_Invalidate()
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.frontFace(gl.CCW)
  }

  function GLContext_Shutdown() {
    if (glc_canvas) {
      glc_canvas.removeEventListener("webglcontextlost", glc_OnContextLost, false)
      glc_canvas.removeEventListener(
        "webglcontextrestored",
        glc_OnContextRestored,
        false
      )
      if (gl && !glcaps.lost) {
        if (glc_quadBuffer) {
          gl.deleteBuffer(glc_quadBuffer)
        }
        if (glc_quadProgram) {
          gl.deleteProgram(glc_quadProgram)
        }
      }
    }
    glc_quadBuffer = null
    glc_quadProgram = null
    glc_canvas = null
    glc_ext = {}
    glc_restoreFuncs = []
    glc_lostFuncs = []
    gl = null
  }

  // The browser can take the context away (the computer slept, the driver
  // restarted) and give it back empty. The game goes on: while it is lost every
  // call does nothing, and then the caches start over.
  function glc_OnContextLost(event) {
    var i
    event.preventDefault()
    glcaps.lost = true
    WARN_LOG("G3D", "The WebGL context was lost")
    for (i = 0; i < glc_lostFuncs.length; i++) {
      glc_lostFuncs[i]()
    }
  }

  function glc_OnContextRestored() {
    var i
    glcaps.lost = false
    glc_InitContext()
    for (i = 0; i < glc_restoreFuncs.length; i++) {
      glc_restoreFuncs[i]()
    }
  }

  // func is called when the context comes back, with all its objects gone:
  // forget them (deleting them is harmless) and make them again when needed.
  // The order is that of the calls to glc_OnRestore.
  function glc_OnRestore(func) {
    if (glc_restoreFuncs.indexOf(func) < 0) {
      glc_restoreFuncs.push(func)
    }
  }

  function glc_OnLost(func) {
    if (glc_lostFuncs.indexOf(func) < 0) {
      glc_lostFuncs.push(func)
    }
  }

  // Forgets what is set, so that the next call of each function goes through.
  function glc_Invalidate() {
    var i
    for (i = 0; i < GLC_TEXTURE_UNITS; i++) {
      glc_textures[i] = undefined
      glc_textureTargets[i] = 0
    }
    glc_program = undefined
    glc_activeUnit = -1
    glc_fbo = undefined
    glc_arrayBuffer = undefined
    glc_elementBuffer = undefined
    glc_attribs = -1
    glc_viewport[2] = -1
    glc_scissorOn = -1
    glc_scissor[2] = -1
    glc_blendOn = -1
    glc_blendFuncs[0] = -1
    glc_blendEqs[0] = -1
    glc_blendColor[0] = -1
    glc_colorMask = -1
    glc_depthTest = -1
    glc_depthWrite = -1
    glc_depthFunc = -1
    glc_depthNear = -1
    glc_depthFar = -1
    glc_stencilOn = -1
    glc_stencilFunc[0] = -1
    glc_stencilWriteMask = -1
    glc_stencilOps[0] = -1
    glc_cullOn = -1
    glc_cullFace = -1
    glc_depthClampOn = -1
    glc_clipMask = -1
    glc_ditherOn = -1
  }

  // State ---------------------------------------------------------------------

  function glc_UseProgram(p) {
    if (glc_program !== p) {
      glc_program = p
      gl.useProgram(p)
    }
  }

  function glc_ActiveTexture(unit) {
    if (glc_activeUnit !== unit) {
      glc_activeUnit = unit
      gl.activeTexture(gl.TEXTURE0 + unit)
    }
  }

  // tex can be null. target: gl.TEXTURE_2D if it is left out. The unit is the
  // active one afterwards, so gl.texImage2D, gl.texParameteri... can follow.
  function glc_BindTexture(unit, tex, target) {
    target = target === undefined ? 0x0de1 : target
    if (glc_activeUnit !== unit) {
      glc_activeUnit = unit
      gl.activeTexture(0x84c0 + unit)
    }
    if (glc_textures[unit] !== tex || glc_textureTargets[unit] !== target) {
      glc_textures[unit] = tex
      glc_textureTargets[unit] = target
      gl.bindTexture(target, tex)
    }
  }

  // The texture of a unit (GetTextureBinding), to put it back later.
  function glc_GetTexture(unit) {
    return glc_textures[unit] || null
  }

  function glc_CreateTexture() {
    return gl.createTexture()
  }

  // Deletes a texture, and forgets it in the units that had it.
  function glc_DeleteTexture(tex) {
    var i
    if (!tex) {
      return
    }
    for (i = 0; i < GLC_TEXTURE_UNITS; i++) {
      if (glc_textures[i] === tex) {
        glc_textures[i] = undefined
      }
    }
    gl.deleteTexture(tex)
  }

  // f: what glc_CreateFBO returns, a WebGLFramebuffer, or null for the canvas.
  function glc_BindFramebuffer(f) {
    var fbo = f ? f.fbo || f : null
    if (glc_fbo !== fbo) {
      glc_fbo = fbo
      gl.bindFramebuffer(0x8d40, fbo)
    }
  }

  function glc_BindArrayBuffer(b) {
    if (glc_arrayBuffer !== b) {
      glc_arrayBuffer = b
      gl.bindBuffer(0x8892, b)
    }
  }

  function glc_BindElementBuffer(b) {
    if (glc_elementBuffer !== b) {
      glc_elementBuffer = b
      gl.bindBuffer(0x8893, b)
    }
  }

  function glc_DeleteBuffer(b) {
    if (glc_arrayBuffer === b) {
      glc_arrayBuffer = undefined
    }
    if (glc_elementBuffer === b) {
      glc_elementBuffer = undefined
    }
    gl.deleteBuffer(b)
  }

  function glc_Viewport(x, y, w, h) {
    var v = glc_viewport
    x = x | 0
    y = y | 0
    w = w | 0
    h = h | 0
    if (v[0] !== x || v[1] !== y || v[2] !== w || v[3] !== h) {
      v[0] = x
      v[1] = y
      v[2] = w
      v[3] = h
      gl.viewport(x, y, w, h)
    }
  }

  // Also turns the scissor on.
  function glc_Scissor(x, y, w, h) {
    var v = glc_scissor
    x = x | 0
    y = y | 0
    w = w | 0
    h = h | 0
    if (glc_scissorOn !== 1) {
      glc_scissorOn = 1
      gl.enable(0x0c11)
    }
    if (v[0] !== x || v[1] !== y || v[2] !== w || v[3] !== h) {
      v[0] = x
      v[1] = y
      v[2] = w
      v[3] = h
      gl.scissor(x, y, w, h)
    }
  }

  function glc_DisableScissor() {
    if (glc_scissorOn !== 0) {
      glc_scissorOn = 0
      gl.disable(0x0c11)
    }
  }

  // The equations and factors are those of GL. They are not looked at when on is
  // false.
  function glc_SetBlend(on, eqC, eqA, srcC, dstC, srcA, dstA) {
    var f = glc_blendFuncs
    if (!on) {
      if (glc_blendOn !== 0) {
        glc_blendOn = 0
        gl.disable(0x0be2)
      }
      return
    }
    if (glc_blendOn !== 1) {
      glc_blendOn = 1
      gl.enable(0x0be2)
    }
    if (glc_blendEqs[0] !== eqC || glc_blendEqs[1] !== eqA) {
      glc_blendEqs[0] = eqC
      glc_blendEqs[1] = eqA
      gl.blendEquationSeparate(eqC, eqA)
    }
    if (f[0] !== srcC || f[1] !== dstC || f[2] !== srcA || f[3] !== dstA) {
      f[0] = srcC
      f[1] = dstC
      f[2] = srcA
      f[3] = dstA
      gl.blendFuncSeparate(srcC, dstC, srcA, dstA)
    }
  }

  function glc_BlendColor(r, g, b, a) {
    var c = glc_blendColor
    r = fround(r)
    g = fround(g)
    b = fround(b)
    a = fround(a)
    if (c[0] !== r || c[1] !== g || c[2] !== b || c[3] !== a) {
      c[0] = r
      c[1] = g
      c[2] = b
      c[3] = a
      gl.blendColor(r, g, b, a)
    }
  }

  function glc_ColorMask(r, g, b, a) {
    var m = (r ? 1 : 0) | (g ? 2 : 0) | (b ? 4 : 0) | (a ? 8 : 0)
    if (glc_colorMask !== m) {
      glc_colorMask = m
      gl.colorMask(!!r, !!g, !!b, !!a)
    }
  }

  // Without the test nothing is written either, as in GL.
  function glc_SetDepth(test, write, func) {
    test = test ? 1 : 0
    write = write ? 1 : 0
    if (glc_depthTest !== test) {
      glc_depthTest = test
      if (test) {
        gl.enable(0x0b71)
      } else {
        gl.disable(0x0b71)
      }
    }
    if (!test) {
      return
    }
    if (glc_depthWrite !== write) {
      glc_depthWrite = write
      gl.depthMask(write === 1)
    }
    if (glc_depthFunc !== func) {
      glc_depthFunc = func
      gl.depthFunc(func)
    }
  }

  function glc_DepthRange(n, f) {
    if (glc_depthNear !== n || glc_depthFar !== f) {
      glc_depthNear = n
      glc_depthFar = f
      gl.depthRange(n, f)
    }
  }

  function glc_SetStencil(on, func, ref, readMask, writeMask, sfail, zfail, zpass) {
    var f = glc_stencilFunc
    var o = glc_stencilOps
    if (!on) {
      if (glc_stencilOn !== 0) {
        glc_stencilOn = 0
        gl.disable(0x0b90)
      }
      return
    }
    if (glc_stencilOn !== 1) {
      glc_stencilOn = 1
      gl.enable(0x0b90)
    }
    if (f[0] !== func || f[1] !== ref || f[2] !== readMask) {
      f[0] = func
      f[1] = ref
      f[2] = readMask
      gl.stencilFunc(func, ref, readMask)
    }
    if (glc_stencilWriteMask !== writeMask) {
      glc_stencilWriteMask = writeMask
      gl.stencilMask(writeMask)
    }
    if (o[0] !== sfail || o[1] !== zfail || o[2] !== zpass) {
      o[0] = sfail
      o[1] = zfail
      o[2] = zpass
      gl.stencilOp(sfail, zfail, zpass)
    }
  }

  // face: gl.FRONT or gl.BACK. The front is counterclockwise.
  function glc_SetCull(on, face) {
    if (!on) {
      if (glc_cullOn !== 0) {
        glc_cullOn = 0
        gl.disable(0x0b44)
      }
      return
    }
    if (glc_cullOn !== 1) {
      glc_cullOn = 1
      gl.enable(0x0b44)
    }
    if (glc_cullFace !== face) {
      glc_cullFace = face
      gl.cullFace(face)
    }
  }

  function glc_SetDither(on) {
    on = on ? 1 : 0
    if (glc_ditherOn !== on) {
      glc_ditherOn = on
      if (on) {
        gl.enable(0x0bd0)
      } else {
        gl.disable(0x0bd0)
      }
    }
  }

  function glc_SetDepthClamp(on) {
    on = on ? 1 : 0
    if (glcaps.depthClamp && glc_depthClampOn !== on) {
      glc_depthClampOn = on
      if (on) {
        gl.enable(GL_DEPTH_CLAMP)
      } else {
        gl.disable(GL_DEPTH_CLAMP)
      }
    }
  }

  // Which clip planes the vertex shader of the program writes, one bit each.
  function glc_SetClipDistances(mask) {
    var i
    var diff
    if (!glcaps.clipDistance || glc_clipMask === mask) {
      return
    }
    diff = glc_clipMask < 0 ? 7 : glc_clipMask ^ mask
    for (i = 0; i < 3; i++) {
      if (diff & (1 << i)) {
        if (mask & (1 << i)) {
          gl.enable(GL_CLIP_DISTANCE0 + i)
        } else {
          gl.disable(GL_CLIP_DISTANCE0 + i)
        }
      }
    }
    glc_clipMask = mask
  }

  // mask: bit n for attribute n. Their pointers are up to the caller.
  function glc_EnableAttribs(mask) {
    var diff = glc_attribs < 0 ? 0xff : glc_attribs ^ mask
    var i
    if (diff === 0) {
      return
    }
    for (i = 0; i < 8; i++) {
      if (diff & (1 << i)) {
        if (mask & (1 << i)) {
          gl.enableVertexAttribArray(i)
        } else {
          gl.disableVertexAttribArray(i)
        }
      }
    }
    glc_attribs = mask
  }

  // Everything off and all the channels written: for blits and other passes of
  // our own. The scissor too.
  function glc_SetPassState() {
    glc_SetBlend(false, 0, 0, 0, 0, 0, 0)
    glc_ColorMask(true, true, true, true)
    glc_SetDepth(false, false, 0)
    glc_SetStencil(false, 0, 0, 0, 0, 0, 0, 0)
    glc_SetCull(false, 0)
    glc_DisableScissor()
    glc_SetClipDistances(0)
    glc_SetDepthClamp(false)
    glc_SetDither(false)
  }

  // Clears the whole of what is bound. mask: gl.COLOR_BUFFER_BIT and the others.
  // color: 0xAABBGGRR. depth: 0 to 1. It writes all the channels and bits.
  function glc_Clear(mask, color, depth, stencil) {
    glc_DisableScissor()
    if (mask & 0x4000) {
      glc_ColorMask(true, true, true, true)
      gl.clearColor(
        (color & 0xff) / 255,
        ((color >>> 8) & 0xff) / 255,
        ((color >>> 16) & 0xff) / 255,
        ((color >>> 24) & 0xff) / 255
      )
    }
    if (mask & 0x100) {
      glc_depthWrite = 1
      gl.depthMask(true)
      gl.clearDepth(depth)
    }
    if (mask & 0x400) {
      glc_stencilWriteMask = 0xff
      gl.stencilMask(0xff)
      gl.clearStencil(stencil)
    }
    gl.clear(mask)
  }

  // Framebuffers --------------------------------------------------------------

  // RGBA8 with, if withDepth, a depth of 24 bits and a stencil of 8. The depth is
  // a texture when glcaps.depthTexture, and a renderbuffer otherwise. The sampling
  // is linear and clamped for the color, nearest for the depth.
  // The binding of the framebuffer changes, and so does that of the unit 0.
  // Returns null if it can not be made.
  function glc_CreateFBO(w, h, withDepth) {
    var f = {
      fbo: null,
      color: null,
      depth: null,
      width: w,
      height: h,
      depthIsTexture: false,
      hasDepth: !!withDepth,
    }
    var status
    f.fbo = gl.createFramebuffer()
    f.color = gl.createTexture()
    glc_BindTexture(0, f.color)
    glc_SetSampler(gl.LINEAR, gl.CLAMP_TO_EDGE)
    if (glcaps.webgl2) {
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h)
    } else {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        w,
        h,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null
      )
    }
    if (withDepth && glcaps.depthTexture) {
      f.depthIsTexture = true
      f.depth = gl.createTexture()
      glc_BindTexture(0, f.depth)
      glc_SetSampler(gl.NEAREST, gl.CLAMP_TO_EDGE)
      if (glcaps.webgl2) {
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH24_STENCIL8, w, h)
      } else {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.DEPTH_STENCIL,
          w,
          h,
          0,
          gl.DEPTH_STENCIL,
          glc_ext.depthTexture.UNSIGNED_INT_24_8_WEBGL,
          null
        )
      }
    } else if (withDepth) {
      f.depth = gl.createRenderbuffer()
      gl.bindRenderbuffer(gl.RENDERBUFFER, f.depth)
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_STENCIL, w, h)
      gl.bindRenderbuffer(gl.RENDERBUFFER, null)
    }
    glc_BindTexture(0, null)
    glc_BindFramebuffer(f)
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      f.color,
      0
    )
    if (f.depthIsTexture) {
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.DEPTH_STENCIL_ATTACHMENT,
        gl.TEXTURE_2D,
        f.depth,
        0
      )
    } else if (withDepth) {
      gl.framebufferRenderbuffer(
        gl.FRAMEBUFFER,
        gl.DEPTH_STENCIL_ATTACHMENT,
        gl.RENDERBUFFER,
        f.depth
      )
    }
    status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
    if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
      ERROR_LOG("G3D", "Framebuffer %dx%d not complete: %04x", w, h, status)
      glc_DeleteFBO(f)
      return null
    }
    return f
  }

  function glc_DeleteFBO(f) {
    if (!f || !gl) {
      return
    }
    if (glc_fbo === f.fbo) {
      glc_fbo = undefined
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }
    gl.deleteFramebuffer(f.fbo)
    glc_DeleteTexture(f.color)
    if (f.depthIsTexture) {
      glc_DeleteTexture(f.depth)
    } else if (f.depth) {
      gl.deleteRenderbuffer(f.depth)
    }
    f.fbo = null
    f.color = null
    f.depth = null
  }

  // The filter and the wrap of the texture that is bound, both ways.
  function glc_SetSampler(filter, wrap) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
  }

  // Copies a rectangle of the color of src to one of dst (from glc_CreateFBO;
  // dst can be null, the canvas, whose height is needed to flip it: use
  // glc_DrawQuad for that). src and dst must not be the same. It leaves dst
  // bound and the state of glc_SetPassState.
  function glc_BlitColor(src, sx, sy, sw, sh, dst, dx, dy, dw, dh, linear) {
    glc_SetPassState()
    if (glcaps.webgl2) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.fbo)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst.fbo)
      gl.blitFramebuffer(
        sx,
        sy,
        sx + sw,
        sy + sh,
        dx,
        dy,
        dx + dw,
        dy + dh,
        gl.COLOR_BUFFER_BIT,
        linear && (sw !== dw || sh !== dh) ? gl.LINEAR : gl.NEAREST
      )
      glc_fbo = dst.fbo
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo)
      return
    }
    glc_UseBlitProgram()
    glc_BindFramebuffer(dst)
    glc_BindTexture(0, src.color)
    linear = linear && (sw !== dw || sh !== dh)
    glc_SetSampler(linear ? gl.LINEAR : gl.NEAREST, gl.CLAMP_TO_EDGE)
    glc_Viewport(dx, dy, dw, dh)
    glc_DrawQuad(
      -1,
      -1,
      1,
      1,
      sx / src.width,
      sy / src.height,
      (sx + sw) / src.width,
      (sy + sh) / src.height
    )
    glc_SetSampler(gl.LINEAR, gl.CLAMP_TO_EDGE)
  }

  // Copies all the depth and stencil between two framebuffers of the same size.
  // Returns false if it can not be done (WebGL 1 has no way to copy a stencil;
  // the depth alone can be drawn with FRAGDEPTH from the depth texture).
  function glc_BlitDepthStencil(src, dst) {
    if (
      !glcaps.webgl2 ||
      !src.hasDepth ||
      !dst.hasDepth ||
      src.width !== dst.width ||
      src.height !== dst.height
    ) {
      return false
    }
    glc_SetPassState()
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.fbo)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst.fbo)
    gl.blitFramebuffer(
      0,
      0,
      src.width,
      src.height,
      0,
      0,
      src.width,
      src.height,
      gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT,
      gl.NEAREST
    )
    glc_fbo = dst.fbo
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo)
    return true
  }

  // RGBA8 to a Uint8Array of w * h * 4. f: from glc_CreateFBO. The row y of the
  // PSP is the row y of the result. The binding stays as it was.
  function glc_ReadPixels(f, x, y, w, h, out) {
    var before = glc_fbo
    glc_BindFramebuffer(f)
    gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out)
    if (before !== undefined) {
      glc_BindFramebuffer(before)
    }
  }

  // Shaders -------------------------------------------------------------------

  // What goes before a shader that is written once for both versions:
  //   ATTRIBUTE, VARYING   attribute and varying
  //   TEXTURE2D(s, uv)     texture2D
  //   FRAGCOLOR            gl_FragColor
  //   FRAGDEPTH            gl_FragDepth, where glcaps.fragDepth
  //   HAS_INTS             defined where there are integers, texelFetch...
  // Floats are highp.
  function glc_ShaderHeader(isFragment) {
    var s = ""
    if (glcaps.webgl2) {
      s = "#version 300 es\nprecision highp float;\nprecision highp int;\n"
      s += "#define HAS_INTS 1\n#define TEXTURE2D texture\n"
      if (!isFragment) {
        return s + "#define ATTRIBUTE in\n#define VARYING out\n"
      }
      return (
        s +
        "#define VARYING in\n#define FRAGCOLOR fragColor0\n" +
        "#define FRAGDEPTH gl_FragDepth\nout vec4 fragColor0;\n"
      )
    }
    if (isFragment) {
      if (glcaps.fragDepth) {
        s += "#extension GL_EXT_frag_depth : enable\n"
        s += "#define FRAGDEPTH gl_FragDepthEXT\n"
      }
      if (glcaps.derivatives) {
        s += "#extension GL_OES_standard_derivatives : enable\n"
      }
      s += "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\n"
      s += "precision mediump float;\n#endif\n#define FRAGCOLOR gl_FragColor\n"
    } else {
      s += "precision highp float;\n#define ATTRIBUTE attribute\n"
    }
    return s + "#define VARYING varying\n#define TEXTURE2D texture2D\n"
  }

  // type: gl.VERTEX_SHADER or gl.FRAGMENT_SHADER. The source is whole. Returns
  // null if it does not compile.
  function glc_CompileShader(type, source) {
    var shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    return shader
  }

  function glc_ReportShader(shader, isFragment) {
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      ERROR_LOG(
        "G3D",
        "%s shader: %s\n%s",
        isFragment ? "Fragment" : "Vertex",
        gl.getShaderInfoLog(shader),
        gl.getShaderSource(shader)
      )
    }
  }

  // attribs: the names of the attributes in the order of their locations; a hole
  // (null) for a location that is not used. Returns null if it fails.
  function glc_LinkProgram(vs, fs, attribs) {
    var program = gl.createProgram()
    var i
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    for (i = 0; i < attribs.length; i++) {
      if (attribs[i]) {
        gl.bindAttribLocation(program, i, attribs[i])
      }
    }
    gl.linkProgram(program)
    // Asking about each shader would make the browser wait for it: only the
    // program is asked about.
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      glc_ReportShader(vs, false)
      glc_ReportShader(fs, true)
      ERROR_LOG("G3D", "Program: %s", gl.getProgramInfoLog(program))
      gl.deleteProgram(program)
      return null
    }
    return program
  }

  // vs, fs: with or without glc_ShaderHeader. The program can be null if it does
  // not compile (ERROR_LOG has the reason).
  function glc_CompileProgram(vs, fs, attribs) {
    var v
    var f
    var program
    if (vs.indexOf("#define VARYING") < 0) {
      vs = glc_ShaderHeader(false) + vs
    }
    if (fs.indexOf("#define VARYING") < 0) {
      fs = glc_ShaderHeader(true) + fs
    }
    v = glc_CompileShader(gl.VERTEX_SHADER, vs)
    f = glc_CompileShader(gl.FRAGMENT_SHADER, fs)
    program = glc_LinkProgram(v, f, attribs)
    gl.deleteShader(v)
    gl.deleteShader(f)
    return program
  }

  function glc_DeleteProgram(p) {
    if (glc_program === p) {
      glc_program = undefined
    }
    gl.deleteProgram(p)
  }

  // An object with the location of each name (null for those it does not have).
  function glc_GetUniforms(program, names) {
    var out = {}
    var i
    for (i = 0; i < names.length; i++) {
      out[names[i]] = program ? gl.getUniformLocation(program, names[i]) : null
    }
    return out
  }

  // Quads ---------------------------------------------------------------------

  // The vertex shader for glc_DrawQuad, and its attributes. It gives v_texcoord
  // (a highp vec2) to the fragment shader.
  var glc_quadVS =
    "ATTRIBUTE vec2 a_position;\n" +
    "ATTRIBUTE vec2 a_texcoord;\n" +
    "VARYING vec2 v_texcoord;\n" +
    "void main() {\n" +
    "  v_texcoord = a_texcoord;\n" +
    "  gl_Position = vec4(a_position, 0.0, 1.0);\n" +
    "}\n"
  var glc_quadAttribs = ["a_position", "a_texcoord"]

  // A program of glc_quadVS and a fragment shader.
  function glc_CompileQuadProgram(fs) {
    return glc_CompileProgram(glc_quadVS, fs, glc_quadAttribs)
  }

  // The program that just copies the texture of the unit 0.
  function glc_UseBlitProgram() {
    if (!glc_quadProgram) {
      glc_quadProgram = glc_CompileQuadProgram(
        "uniform sampler2D u_tex;\n" +
          "VARYING vec2 v_texcoord;\n" +
          "void main() {\n" +
          "  FRAGCOLOR = TEXTURE2D(u_tex, v_texcoord);\n" +
          "}\n"
      )
      glc_quadUniforms = glc_GetUniforms(glc_quadProgram, ["u_tex"])
      glc_UseProgram(glc_quadProgram)
      gl.uniform1i(glc_quadUniforms.u_tex, 0)
    }
    glc_UseProgram(glc_quadProgram)
  }

  // Draws a rectangle with the program that is set (its vertex shader is
  // glc_quadVS): x0, y0 to x1, y1 in clip space (-1 to 1; the first row of a
  // framebuffer is -1), with the texture from u0, v0 to u1, v1. Without
  // arguments, all of the viewport with all of the texture.
  // It binds a buffer and changes the pointers of the attributes 0 and 1.
  function glc_DrawQuad(x0, y0, x1, y1, u0, v0, u1, v1) {
    var d = glc_quadData
    if (x0 === undefined) {
      x0 = -1
      y0 = -1
      x1 = 1
      y1 = 1
    }
    if (u0 === undefined) {
      u0 = 0
      v0 = 0
      u1 = 1
      v1 = 1
    }
    d[0] = x0
    d[1] = y0
    d[2] = u0
    d[3] = v0
    d[4] = x1
    d[5] = y0
    d[6] = u1
    d[7] = v0
    d[8] = x0
    d[9] = y1
    d[10] = u0
    d[11] = v1
    d[12] = x1
    d[13] = y1
    d[14] = u1
    d[15] = v1
    glc_DrawQuadData(d, gl.TRIANGLE_STRIP, 4)
  }

  // The same with any vertices: x, y, u, v each, in a Float32Array.
  function glc_DrawQuadData(data, mode, count) {
    if (!glc_quadBuffer) {
      glc_quadBuffer = gl.createBuffer()
    }
    glc_BindArrayBuffer(glc_quadBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW)
    glc_EnableAttribs(3)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8)
    gl.drawArrays(mode, 0, count)
  }
