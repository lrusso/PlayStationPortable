  // GPU/Common/VertexShaderGenerator.cpp: the GLSL of a vertex shader from its
  // id, for GLSL ES 3.00 (WebGL 2) and 1.00 (WebGL 1).
  //
  // Depth range and viewport
  //
  // After the multiplication with the projection matrix, we have a 4D vector in
  // clip space, with Z from -1 to 1. The viewport is a center and a scale, so
  // z * ViewportZScale + ViewportZCenter is the Z of the GE, in [0, 65535].
  //
  // Depth is not clipped to the viewport, but does clip to "minz" and "maxz". It
  // may also be clamped to 0 and 65535 if a depth clamping/clipping flag is set
  // (x/y clipping is performed only if depth needs to be clamped.)
  //
  // Additionally, depth is clipped to negative z based on vec.z (before viewport),
  // at -1.
  //
  // All this above is for full transform mode. In through mode, the Z coordinate
  // just goes straight through and there is no perspective division.

  // What the generators return: the source and what the shader uses.
  function GeneratedShader() {
    this.source = ""
    this.uniformMask = 0 // DIRTY_* of the uniforms it has
    this.attrMask = 0 // by attribute location
    this.clipDistances = 0 // the gl_ClipDistance it writes, 1 bit each
  }

  // N.L of a light for shade mapping, with L the light vector as lighting sees it
  // (zero stays zero), or the half vector if the light does specular. Whether
  // lighting or the light is on doesn't matter.
  function vs_ShadeLight(id, ls, name, uberShader) {
    var type
    var comp
    var s
    if (uberShader) {
      return (
        "  vec3 " + name + " = u_lightpos" + ls + ";\n" +
        "  if (((u_lightControl >> " + (4 + 4 * ls + 2) + "u) & 0x3u) != 0x0u) " +
        name + " = u_lightpos" + ls + " - worldpos;\n" +
        "  " + name + " = normalizeOr000(" + name + ");\n" +
        "  if (((u_lightControl >> " + (4 + 4 * ls) + "u) & 0x3u) == 0x1u) " +
        name + " = normalizeOr000(" + name + " + viewDir);\n"
      )
    }
    type = id.Bits(VS_BIT_LIGHT0_TYPE + 4 * ls, 2)
    comp = vs_LightComp(id, ls)
    if (type === GE_LIGHTTYPE_DIRECTIONAL) {
      // Prenormalized.
      s = "  vec3 " + name + " = u_lightpos" + ls + ";\n"
    } else {
      s =
        "  vec3 " + name + " = normalizeOr000(u_lightpos" + ls + " - worldpos);\n"
    }
    if (comp === GE_LIGHTCOMP_BOTH) {
      s += "  " + name + " = normalizeOr000(" + name + " + viewDir);\n"
    }
    return s
  }

  function vs_LightComp(id, i) {
    return id.Bits(VS_BIT_LIGHT0_COMP + 4 * i, 2)
  }

  // Generic code that can calculate any combination of lights specified in
  // u_lightControl, which is computed in PackLightControlBits().
  function vs_UberLight(i) {
    return (
      "  if ((u_lightControl & " + (1 << i) + "u) != 0x0u) {\n" +
      "    comp = (u_lightControl >> " + (4 + 4 * i) + "u) & 0x3u;\n" +
      "    type = (u_lightControl >> " + (4 + 4 * i + 2) + "u) & 0x3u;\n" +
      "    toLight = u_lightpos" + i + ";\n" +
      "    if (type != 0x0u) {\n" + // GE_LIGHTTYPE_DIRECTIONAL
      "      toLight -= worldpos;\n" +
      "      distSq = dot(toLight, toLight);\n" +
      "      invDist = inversesqrt(distSq);\n" +
      "      distance = distSq * invDist;\n" +
      "      toLight *= invDist;\n" +
      "      attenuation = clamp(1.0 / dot(u_lightatt" + i +
      ", vec3(1.0, distance, distSq)), 0.0, 1.0);\n" +
      "      if (type == 0x01u) {\n" + // GE_LIGHTTYPE_POINT
      "        lightScale = attenuation;\n" +
      "      } else {\n" + // GE_LIGHTTYPE_SPOT
      "        angle = dot(u_lightdir" + i + ", toLight);\n" +
      "        if (angle >= u_lightangle_spotCoef" + i + ".x) {\n" +
      "          lightScale = attenuation * pspPow(angle, u_lightangle_spotCoef" +
      i + ".y);\n" +
      "        } else {\n" +
      "          lightScale = 0.0;\n" +
      "        }\n" +
      "      }\n" +
      "    } else {\n" +
      "      lightScale = 1.0;\n" +
      "    }\n" +
      "    ldot = dot(toLight, worldnormal);\n" +
      "    if (comp == 0x2u) {\n" + // GE_LIGHTCOMP_ONLYPOWDIFFUSE
      "      ldot = pspPow(ldot, u_matspecular.a);\n" +
      "    }\n" +
      "    diffuse = (u_lightdiffuse" + i + " * diffuseColor) * max(ldot, 0.0);\n" +
      // Must allow for the >= case, since the u_matspecular.a <= 0.0 case relies
      // on it.
      "    if (comp == 0x1u && ldot >= 0.0) {\n" +
      "      vec3 halfVec = toLight + viewDir;\n" +
      "      float halfInvLen = inversesqrt(dot(halfVec, halfVec));\n" +
      "      ldot = pspPow(dot(halfVec, worldnormal) * halfInvLen, u_matspecular.a);\n" +
      "      lightSum1 += u_lightspecular" + i +
      " * specularColor * ldot * lightScale;\n" +
      "    }\n" +
      "    lightSum0.rgb += (u_lightambient" + i +
      " * ambientColor.rgb + diffuse) * lightScale;\n" +
      "  }\n"
    )
  }

  // The code for one enabled light.
  function vs_Light(id, i) {
    var type = id.Bits(VS_BIT_LIGHT0_TYPE + 4 * i, 2)
    var comp = vs_LightComp(id, i)
    var timesLightScale = type === GE_LIGHTTYPE_DIRECTIONAL ? "" : " * lightScale"
    var s
    if (type === GE_LIGHTTYPE_DIRECTIONAL) {
      // We prenormalize light positions for directional lights.
      s = "  toLight = u_lightpos" + i + ";\n"
    } else {
      s =
        "  toLight = u_lightpos" + i + " - worldpos;\n" +
        // Use inversesqrt() for better performance on mobile GPUs.
        // distance = sqrt(distSq), and toLight * inversesqrt(distSq) normalizes it.
        "  distSq = dot(toLight, toLight);\n" +
        "  invDist = inversesqrt(distSq);\n" +
        "  distance = distSq * invDist;\n" +
        "  toLight *= invDist;\n"
    }

    s += "  ldot = dot(toLight, worldnormal);\n"
    if (comp === GE_LIGHTCOMP_ONLYPOWDIFFUSE) {
      // pow(0.0, 0.0) may be undefined, but the PSP seems to treat it as 1.0.
      // Seen in Tales of the World: Radiant Mythology (#2424.)
      s += "  ldot = pspPow(ldot, u_matspecular.a);\n"
    }

    // Attenuation
    if (type === GE_LIGHTTYPE_POINT) {
      s +=
        "  lightScale = clamp(1.0 / dot(u_lightatt" + i +
        ", vec3(1.0, distance, distSq)), 0.0, 1.0);\n"
    } else if (type !== GE_LIGHTTYPE_DIRECTIONAL) {
      s +=
        "  angle = dot(u_lightdir" + i + ", toLight);\n" +
        "  if (angle >= u_lightangle_spotCoef" + i + ".x) {\n" +
        "    lightScale = clamp(1.0 / dot(u_lightatt" + i +
        ", vec3(1.0, distance, distSq)), 0.0, 1.0)" +
        " * pspPow(angle, u_lightangle_spotCoef" + i + ".y);\n" +
        "  } else {\n" +
        "    lightScale = 0.0;\n" +
        "  }\n"
    }

    s +=
      "  diffuse = (u_lightdiffuse" + i + " * diffuseColor) * max(ldot, 0.0);\n"
    if (comp === GE_LIGHTCOMP_BOTH) {
      s +=
        "  if (ldot >= 0.0) {\n" +
        "    vec3 halfVec = toLight + viewDir;\n" +
        "    float halfInvLen = inversesqrt(dot(halfVec, halfVec));\n" +
        "    ldot = pspPow(dot(halfVec, worldnormal) * halfInvLen, u_matspecular.a);\n" +
        "    if (ldot > 0.0)\n" +
        "      lightSum1 += u_lightspecular" + i + " * specularColor * ldot" +
        timesLightScale + ";\n" +
        "  }\n"
    }
    return (
      s + "  lightSum0.rgb += (u_lightambient" + i +
      " * ambientColor.rgb + diffuse)" + timesLightScale + ";\n"
    )
  }

  // Returns a GeneratedShader, or null (and a line in the log) if this shader can
  // not be done in the language: the caller then transforms in software.
  function GenerateVertexShader(id) {
    var out = new GeneratedShader()
    var es3 = glcaps.webgl2
    // Highp costs nothing here, and the fragment shader can then pick it up where
    // it needs it (CLUT8 depal).
    var highpTexcoord = gstate_Use(GPU_USE_FULL_PRECISION_IN_FRAGMENT)
    var isModeThrough = id.Bit(VS_BIT_IS_THROUGH)
    var useHWTransform = id.Bit(VS_BIT_USE_HW_TRANSFORM)
    var useClipDistance = gstate_Use(GPU_USE_CLIP_DISTANCE)
    var clipNearPlane = useClipDistance && useHWTransform
    // If clip planes are available, we want to use them for min/max.
    var clipMinMax = useClipDistance && !isModeThrough
    var rangeCulling = id.Bit(VS_BIT_VERTEX_RANGE_CULLING)
    // Range culling is gated on draw type, we don't want to do this culling for
    // splines apparently.
    var depthCullEnable =
      gstate_Use(GPU_USE_CULL_DISTANCE) &&
      !isModeThrough &&
      rangeCulling &&
      useHWTransform

    var lmode = id.Bit(VS_BIT_LMODE)
    var uvGenMode = id.Bits(VS_BIT_UVGEN_MODE, 2)
    var doTextureTransform = uvGenMode === GE_TEXMAP_TEXTURE_MATRIX
    // this is only valid for some settings of uvGenMode
    var uvProjMode = id.Bits(VS_BIT_UVPROJ_MODE, 2)
    var doShadeMapping = uvGenMode === GE_TEXMAP_ENVIRONMENT_MAP
    var doFlatShading = id.Bit(VS_BIT_FLATSHADE)

    var hasColor = id.Bit(VS_BIT_HAS_COLOR)
    var hasNormal = id.Bit(VS_BIT_HAS_NORMAL) && useHWTransform
    var hasTexcoord = id.Bit(VS_BIT_HAS_TEXCOORD) || !useHWTransform
    var flip = id.Bit(VS_BIT_NORM_REVERSE) ? "-" : ""
    var ls0 = id.Bits(VS_BIT_LS0, 2)
    var ls1 = id.Bits(VS_BIT_LS1, 2)
    var enableLighting = id.Bit(VS_BIT_LIGHTING_ENABLE)
    // Colors lit on the CPU come in cpulit0 and cpulit1, and are used where
    // cpulit1.a is set.
    var cpuLit = id.Bit(VS_BIT_CPU_LIT) && useHWTransform && enableLighting
    var matUpdate = id.Bits(VS_BIT_MATERIAL_UPDATE, 3)

    var lightUberShader = id.Bit(VS_BIT_LIGHT_UBERSHADER) && enableLighting
    // With the ubershader, shade mapping reads its lights' type and computation
    // from u_lightControl.
    var shadeUberShader = id.Bit(VS_BIT_LIGHT_UBERSHADER) && doShadeMapping

    // Should we do the min/max discard in the shader and/or or use depth clamping?
    // In both cases we need to just forward
    var fsMinmaxDiscard = id.Bit(VS_BIT_FS_MINMAX_DISCARD)
    var fsDepthClamp = id.Bit(VS_BIT_FS_DEPTH_CLAMP)

    // JS: WebGL 1 has no flat, so there the colors are interpolated.
    var shading = es3 && doFlatShading ? "flat " : ""

    // The GE interpolates colors and fog linearly in screen space. Perspective-
    // correct varyings give that when they carry value * w and w (v_fogdepth.y),
    // which the fragment shader divides: both are linear in clip space, so it also
    // holds where the GPU clips. Not at the near plane, where the GE gives the
    // vertices clipping makes colors interpolated in clip space, so draws crossing
    // it keep perspective-correct colors (w = 1). Only in the games flagged
    // ScreenLinearColors.
    var screenLinearVaryings = gstate_Use(GPU_USE_SCREEN_LINEAR_COLOR)
    var scaleByW = screenLinearVaryings && id.Bit(VS_BIT_SCREEN_LINEAR)
    // Must match the fragment shader.
    var colorPrecision = screenLinearVaryings ? "highp" : "lowp"
    var fogType = screenLinearVaryings ? "vec2" : "float"

    var attribute = es3 ? "in " : "attribute "
    var varying = es3 ? "out " : "varying "
    var texCoordInVec3 = false
    var doLight = [LIGHT_OFF, LIGHT_OFF, LIGHT_OFF, LIGHT_OFF]
    var diffuseIsZero = true
    var specularIsZero = true
    var distanceNeeded = false
    var anySpots = false
    var uniforms = 0
    var attrs = 0
    var type
    var comp
    var temp
    var i
    var s = ""

    if ((lightUberShader || shadeUberShader) && !glcaps.bitwiseOps) {
      ERROR_LOG(
        "G3D",
        "Light ubershader requires bitwise ops in shader language"
      )
      return null
    }

    if (useHWTransform) {
      for (i = 0; i < 4; i++) {
        if (doShadeMapping && (i === ls0 || i === ls1)) {
          doLight[i] = LIGHT_SHADE
        }
        if (enableLighting && id.Bit(VS_BIT_LIGHT0_ENABLE + i)) {
          doLight[i] = LIGHT_FULL
        }
      }
    }

    // Attributes. XYZW clip space coordinate in software transform.
    s += attribute + (useHWTransform ? "vec3" : "vec4") + " position;\n"
    attrs |= 1 << 0
    if (hasNormal) {
      s += attribute + "mediump vec3 normal;\n"
      attrs |= 1 << 4
    }
    if (!useHWTransform) {
      s += attribute + "highp float fog;\n"
      attrs |= 1 << 7
    }
    if (hasTexcoord) {
      texCoordInVec3 = !useHWTransform && doTextureTransform && !isModeThrough
      s += attribute + (texCoordInVec3 ? "vec3" : "vec2") + " texcoord;\n"
      attrs |= 1 << 1
    }
    if (hasColor || !useHWTransform) {
      s += attribute + "lowp vec4 color0;\n"
      attrs |= 1 << 2
      if (lmode && !useHWTransform) {
        // only software transform supplies color1 as vertex data
        s += attribute + "lowp vec3 color1;\n"
        attrs |= 1 << 3
      }
    }
    if (cpuLit) {
      s += attribute + "lowp vec4 cpulit0;\n" + attribute + "lowp vec4 cpulit1;\n"
      attrs |= (1 << 5) | (1 << 6)
    }

    // Uniforms.
    s += "uniform vec4 u_xywh;\nuniform float u_NaN;\n"
    uniforms |= DIRTY_FRAMEBUFFER_DIM
    // highp to match the fragment shader's (see there).
    s += "uniform highp vec2 u_minZmaxZ;\n"
    uniforms |= DIRTY_RASTER_OFFSET // this flag is shared with raster offset.
    if (!isModeThrough) {
      s += "uniform vec2 u_rasterOffset;\n"
    }

    if (useHWTransform) {
      s +=
        "uniform vec3 u_vpScale;\n" +
        "uniform vec3 u_vpOffset;\n" +
        "uniform mat4 u_proj;\n" +
        "uniform mat4 u_world;\n" +
        "uniform mat4 u_view;\n"
      uniforms |=
        DIRTY_VIEWPORT_UNIFORMS |
        DIRTY_PROJMATRIX |
        DIRTY_WORLDMATRIX |
        DIRTY_VIEWMATRIX
      if (doTextureTransform) {
        s += "uniform mediump mat4 u_texmtx;\n"
        uniforms |= DIRTY_TEXMATRIX
      }
      s += "uniform vec4 u_uvscaleoffset;\n"
      uniforms |= DIRTY_UVSCALEOFFSET

      if (lightUberShader || shadeUberShader) {
        s += "uniform uint u_lightControl;\n"
        uniforms |= DIRTY_LIGHT_CONTROL
      }
      for (i = 0; i < 4; i++) {
        if (lightUberShader || doLight[i] !== LIGHT_OFF) {
          // This is needed for shade mapping
          s += "uniform vec3 u_lightpos" + i + ";\n"
          uniforms |= DIRTY_LIGHT0 << i
        }
        if (lightUberShader || doLight[i] === LIGHT_FULL) {
          type = id.Bits(VS_BIT_LIGHT0_TYPE + 4 * i, 2)
          comp = vs_LightComp(id, i)
          if (lightUberShader || type !== GE_LIGHTTYPE_DIRECTIONAL) {
            s += "uniform mediump vec3 u_lightatt" + i + ";\n"
          }
          if (
            lightUberShader ||
            type === GE_LIGHTTYPE_SPOT ||
            type === GE_LIGHTTYPE_UNKNOWN
          ) {
            s +=
              "uniform mediump vec3 u_lightdir" + i + ";\n" +
              "uniform mediump vec2 u_lightangle_spotCoef" + i + ";\n"
          }
          s +=
            "uniform lowp vec3 u_lightambient" + i + ";\n" +
            "uniform lowp vec3 u_lightdiffuse" + i + ";\n"
          if (lightUberShader || comp === GE_LIGHTCOMP_BOTH) {
            s += "uniform lowp vec3 u_lightspecular" + i + ";\n"
          }
        }
      }
      if (enableLighting) {
        s += "uniform lowp vec4 u_ambient;\n"
        uniforms |= DIRTY_AMBIENT
        if (lightUberShader || (matUpdate & 2) === 0 || !hasColor) {
          s += "uniform lowp vec3 u_matdiffuse;\n"
          uniforms |= DIRTY_MATDIFFUSE
        }
        // Specular coef is contained in alpha.
        // JS: PPSSPP has it as lowp, but the coefficient goes up to 128 or more.
        s +=
          "uniform mediump vec4 u_matspecular;\n" +
          "uniform lowp vec3 u_matemissive;\n"
        uniforms |= DIRTY_MATSPECULAR | DIRTY_MATEMISSIVE
      }
      s += "uniform lowp vec4 u_matambientalpha;\n" // matambient + matalpha
      uniforms |= DIRTY_MATAMBIENTALPHA
    }
    s += "uniform highp vec2 u_fogcoef;\n"
    uniforms |= DIRTY_FOGCOEF

    // Varyings.
    s += shading + varying + colorPrecision + " vec4 v_color0;\n"
    if (lmode) {
      s += shading + varying + colorPrecision + " vec3 v_color1;\n"
    }
    s += varying + (highpTexcoord ? "highp" : "mediump") + " vec3 v_texcoord;\n"
    // See the fragment shader generator
    s +=
      varying + (screenLinearVaryings ? "highp " : "mediump ") + fogType +
      " v_fogdepth;\n"
    if (fsMinmaxDiscard || fsDepthClamp) {
      s += varying + "highp vec2 v_zw;\n"
    }

    if (useHWTransform) {
      s +=
        "vec3 normalizeOr001(vec3 v) {\n" +
        "   float len2 = dot(v, v);\n" +
        "   return len2 == 0.0 ? vec3(0.0, 0.0, 1.0) : (v * inversesqrt(len2));\n" +
        "}\n" +
        "vec3 normalizeOr000(vec3 v) {\n" +
        "   float len2 = dot(v, v);\n" +
        "   return len2 == 0.0 ? splat3(0.0) : (v * inversesqrt(len2));\n" +
        "}\n" +
        // The GE's pow for lighting: 1 for e <= 0, else 0 for x <= 0. Otherwise
        // exp2(e * log2(x)) with log2 and exp2 each a straight line between powers
        // of two, which is what reading a float's bits as an integer gives:
        // exponent plus mantissa, scaled by 2^23. Without bit casts, a true pow is
        // close enough.
        "float pspPow(float x, float e) {\n"
      if (es3) {
        // 1065353216 is 1.0's bits.
        s +=
          "   float t = max(e, 0.0) * float(floatBitsToInt(max(x, 1e-30)) - 1065353216) + 1065353216.0;\n" +
          "   return x > 0.0 || e <= 0.0 ? intBitsToFloat(int(max(t, 0.0))) : 0.0;\n"
      } else {
        s += "   return e <= 0.0 ? 1.0 : pow(max(x, 0.0), e);\n"
      }
      s += "}\n"
    }

    s += "void main() {\n  bool zClipped = false;\n"

    if (!useHWTransform) {
      // Simple pass-through of vertex data to fragment shader
      s += texCoordInVec3
        ? "  v_texcoord = texcoord;\n"
        : "  v_texcoord = vec3(texcoord, 1.0);\n"
      s += "  v_color0 = color0;\n"
      if (lmode) {
        s += "  v_color1 = color1;\n"
      }
      s += screenLinearVaryings
        ? "  v_fogdepth = vec2(fog, 1.0);\n"
        : "  v_fogdepth = fog;\n"

      // If non-through, the viewport has already been applied here.
      s += "  vec4 outPos = position;\n"
      if (fsMinmaxDiscard) {
        s += "  v_zw = vec2(outPos.z * outPos.w, outPos.w);\n"
      }
    } else {
      // Step 1: World Transform (bones/skinning is now always handled in decode)
      s += "  vec3 worldpos = mul(vec4(position, 1.0), u_world).xyz;\n"
      s +=
        "  mediump vec3 worldnormal = normalizeOr001(mul(vec4(" +
        (hasNormal ? flip + "normal, 0.0" : "0.0, 0.0, " + flip + "1.0, 0.0") +
        "), u_world).xyz);\n"
      if (enableLighting || doShadeMapping) {
        // The viewer is at infinity along view space +z: in world space, the view
        // matrix's third column.
        s += "  mediump vec3 viewDir = normalizeOr001(u_view[2].xyz);\n"
      }

      s +=
        "  vec4 viewPos = vec4(mul(vec4(worldpos, 1.0), u_view).xyz, 1.0);\n" +
        // Final view and projection transforms.
        "  vec4 outPos = mul(u_proj, viewPos);\n" +
        // We're in clip space, so here we check for clipping. We check if the
        // actual hardware will clip. If so, we skip the "range culling" (x and y
        // out-of-bounds checks) since they wouldn't have happened, most likely.
        // NOTE: There are some games that depend on clipping already having been
        // done when checking the range culling. We can't handle that here, we use
        // the software transform pipeline for that.
        "  if (outPos.z < -outPos.w) {\n" +
        "    zClipped = true;\n" +
        "  }\n"
      if (fsDepthClamp) {
        // For the rasterizer's Z below: 0 at the near plane, so it still clips
        // there, and past W only beyond 65535 * W, so nothing else is clipped. The
        // fragment shader writes the real depth.
        s += "  float nearPlaneZ = (outPos.z + outPos.w) * (1.0 / 65536.0);\n"
      }
      // Then we actually add the clip plane.
      if (clipNearPlane) {
        s += "  gl_ClipDistance[2] = outPos.z + outPos.w;\n"
        out.clipDistances |= 4
      }

      if (depthCullEnable) {
        // Before the viewport, discard any primitives that are fully outside the
        // clipping volume in Z.
        // NOTE: We add a small offset to the clip distance to allow hex 0x3F8000XX
        // (up to 1.0000304) where XX are arbitrary.
        s +=
          "  gl_CullDistance[0] = outPos.z + outPos.w + 0.0000304 / outPos.w;\n" +
          "  gl_CullDistance[1] = outPos.w - outPos.z + 0.0000304 / outPos.w;\n"
      }

      // Perform the perspective projection and viewport transform. (We'll have to
      // undo the division before passing the coordinate along).
      // In software transform mode, this is performed in on the CPU.
      s +=
        "  float recip = 1.0 / outPos.w;\n" +
        "  outPos.xyz = (outPos.xyz * u_vpScale.xyz) * recip + u_vpOffset.xyz;\n"

      if (fsMinmaxDiscard) {
        s += "  v_zw = vec2(outPos.z * outPos.w, outPos.w);\n"
      }

      if (lightUberShader && hasColor) {
        s +=
          "  vec4 ambientColor = ((u_lightControl & (1u << 20)) != 0u) ? color0 : u_matambientalpha;\n" +
          "  vec3 diffuseColor = ((u_lightControl & (1u << 21)) != 0u) ? color0.rgb : u_matdiffuse;\n" +
          "  vec3 specularColor = ((u_lightControl & (1u << 22)) != 0u) ? color0.rgb : u_matspecular.rgb;\n"
      } else if (enableLighting) {
        // This path also takes care of the lightUberShader && !hasColor path,
        // because all comparisons fail.
        s +=
          "  vec4 ambientColor = " +
          (matUpdate & 1 && hasColor ? "color0" : "u_matambientalpha") +
          ";\n  vec3 diffuseColor = " +
          (matUpdate & 2 && hasColor ? "color0" : "u_matdiffuse") +
          ".rgb;\n  vec3 specularColor = " +
          (matUpdate & 4 && hasColor ? "color0" : "u_matspecular") +
          ".rgb;\n"
      }

      if (enableLighting) {
        s +=
          "  lowp vec4 lightSum0 = u_ambient * ambientColor + vec4(u_matemissive, 0.0);\n"

        for (i = 0; i < 4; i++) {
          if (doLight[i] === LIGHT_FULL) {
            type = id.Bits(VS_BIT_LIGHT0_TYPE + 4 * i, 2)
            diffuseIsZero = false
            if (vs_LightComp(id, i) === GE_LIGHTCOMP_BOTH) {
              specularIsZero = false
            }
            if (type !== GE_LIGHTTYPE_DIRECTIONAL) {
              distanceNeeded = true
            }
            if (type === GE_LIGHTTYPE_SPOT || type === GE_LIGHTTYPE_UNKNOWN) {
              anySpots = true
            }
          }
        }

        if (lightUberShader) {
          anySpots = true
          diffuseIsZero = false
          specularIsZero = false
          distanceNeeded = true
        }

        if (!specularIsZero) {
          s += "  lowp vec3 lightSum1 = splat3(0.0);\n"
        }
        if (!diffuseIsZero) {
          s +=
            "  vec3 toLight;\n" +
            "  lowp vec3 diffuse;\n" +
            "  mediump float ldot;\n"
        }
        if (distanceNeeded) {
          s +=
            "  float distance;\n" +
            "  float distSq;\n" +
            "  float invDist;\n" +
            "  lowp float lightScale;\n"
        }
        if (anySpots) {
          s += "  mediump float angle;\n"
        }

        if (lightUberShader) {
          s += "  uint comp; uint type; float attenuation;\n"
          for (i = 0; i < 4; i++) {
            s += vs_UberLight(i)
          }
        } else {
          // Generate specific code for calculating the enabled lights only.
          for (i = 0; i < 4; i++) {
            if (doLight[i] === LIGHT_FULL) {
              s += vs_Light(id, i)
            }
          }
        }

        // Sum up ambient, emissive here.
        if (lmode) {
          s += "  v_color0 = clamp(lightSum0, 0.0, 1.0);\n"
          // v_color1 only exists when lmode = 1.
          s += specularIsZero
            ? "  v_color1 = splat3(0.0);\n"
            : "  v_color1 = clamp(lightSum1, 0.0, 1.0);\n"
        } else {
          s += specularIsZero
            ? "  v_color0 = clamp(lightSum0, 0.0, 1.0);\n"
            : "  v_color0 = clamp(vec4(lightSum0.rgb + lightSum1, lightSum0.a), 0.0, 1.0);\n"
        }
        if (cpuLit) {
          // Without lmode, the CPU summed the specular into cpulit0.
          s += "  if (cpulit1.a > 0.5) {\n    v_color0 = cpulit0;\n"
          if (lmode) {
            s += "    v_color1 = cpulit1.rgb;\n"
          }
          s += "  }\n"
        }
      } else {
        // Lighting doesn't affect color.
        s += hasColor
          ? "  v_color0 = color0;\n"
          : "  v_color0 = u_matambientalpha;\n"
        if (lmode) {
          s += "  v_color1 = splat3(0.0);\n"
        }
      }

      // Step 3: UV generation
      switch (uvGenMode) {
        case GE_TEXMAP_TEXTURE_MATRIX: // Projection mapping.
          switch (uvProjMode) {
            case GE_PROJMAP_POSITION: // Use model space XYZ as source
              temp = "vec4(position, 1.0)"
              break
            case GE_PROJMAP_UV: // Use unscaled UV as source
              temp = hasTexcoord
                ? "vec4(texcoord.xy, 0.0, 1.0)"
                : "vec4(0.0, 0.0, 0.0, 1.0)"
              break
            case GE_PROJMAP_NORMALIZED_NORMAL:
              // Use normalized transformed normal as source
              temp = hasNormal
                ? "length(normal) == 0.0 ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(normalize(" +
                  flip + "normal), 1.0)"
                : "vec4(0.0, 0.0, 1.0, 1.0)"
              break
            default: // GE_PROJMAP_NORMAL
              // Use non-normalized transformed normal as source
              temp = hasNormal
                ? "vec4(" + flip + "normal, 1.0)"
                : "vec4(0.0, 0.0, 1.0, 1.0)"
              break
          }
          // Transform by texture matrix. XYZ as we are doing projection mapping.
          s +=
            "  v_texcoord = mul((" + temp +
            "), u_texmtx).xyz * vec3(u_uvscaleoffset.xy, 1.0);\n"
          break

        case GE_TEXMAP_ENVIRONMENT_MAP:
          // Shade mapping - use dots from light sources.
          s +=
            vs_ShadeLight(id, ls0, "shadeL0", shadeUberShader) +
            vs_ShadeLight(id, ls1, "shadeL1", shadeUberShader) +
            "  v_texcoord = vec3(u_uvscaleoffset.xy * vec2(1.0 + dot(shadeL0, worldnormal), 1.0 + dot(shadeL1, worldnormal)) * 0.5, 1.0);\n"
          break

        default:
          // GE_TEXMAP_TEXTURE_COORDS: Scale-offset. Easy.
          // GE_TEXMAP_UNKNOWN: Not sure what this is, but Riviera uses it.
          // Treating as coords works.
          if (!isModeThrough) {
            s += hasTexcoord
              ? "  v_texcoord = vec3(texcoord.xy * u_uvscaleoffset.xy, 0.0);\n"
              : "  v_texcoord = splat3(0.0);\n"
          } else {
            s += hasTexcoord
              ? "  v_texcoord = vec3(texcoord.xy * u_uvscaleoffset.xy + u_uvscaleoffset.zw, 0.0);\n"
              : "  v_texcoord = vec3(u_uvscaleoffset.zw, 0.0);\n"
          }
          break
      }

      // Compute fogdepth
      s += screenLinearVaryings
        ? "  v_fogdepth = vec2((viewPos.z + u_fogcoef.x) * u_fogcoef.y, 1.0);\n"
        : "  v_fogdepth = (viewPos.z + u_fogcoef.x) * u_fogcoef.y;\n"
    }

    if (!isModeThrough) {
      // Cull against X and Y limits. It's not clear what the limits should be in
      // through mode though, although I'm sure they exist.
      if (rangeCulling) {
        s +=
          "  if (!zClipped && (outPos.x < 0.0 || outPos.y < 0.0 || outPos.x >= 4096.0 || outPos.y >= 4096.0 || outPos.w < -1.0)) {\n" +
          // Discard the whole triangle by setting one vertex to NaN.
          "    outPos = vec4(u_NaN, u_NaN, u_NaN, u_NaN);\n" +
          "  }\n"
      }

      // Apply raster offset after the range culling.
      s += "  outPos.xy -= u_rasterOffset.xy;\n"
    }

    if (clipMinMax) {
      // NOTE: When changing this test, don't forget to change the test in the
      // fragment shader fallback too.
      // We use clipping, where available, to implement min/max Z. 1.0 is used to
      // disable the clip plane.
      // Note: outPos.z need to be multiplied by outPos.w to undo the division,
      // which shouldn't be in effect here.
      // Due to us having a bit too much precision, we round the value to 15 bits.
      // The min check rounded down fixes the Test Drive map problem, and the max
      // check rounded down fixes Taiko no Tatsujin.
      s +=
        "  float clipZNear = floor(outPos.z * 0.5 + 0.5) * 2.0;\n" +
        "  float clipZFar = floor(outPos.z * 0.5) * 2.0;\n" +
        "  gl_ClipDistance[0] = u_minZmaxZ.x > 0.0 ? (clipZNear - u_minZmaxZ.x) * outPos.w : 1.0;\n" +
        "  gl_ClipDistance[1] = u_minZmaxZ.y < 65535.0 ? (u_minZmaxZ.y - clipZFar) * outPos.w : 1.0;\n"
      out.clipDistances |= 3
    }

    // Snap screen Z to 1/8 and W to 16 significant bits. Hardware and software
    // transform (which does the matrices on the CPU) differ by a few ulps here,
    // which is enough to fail an equal-depth GEQUAL test when a frame mixes the
    // two, as with draws that cross the near plane on GPUs without cull distances
    // (DBZ Tenkaichi Tag Team's outlines, Naruto's grass). This is for the two to
    // agree, not PSP behavior. Z steps of a whole unit break decals (Star Wars
    // Lethal Alliance).
    s += "  outPos.z = floor(outPos.z * 8.0 + 0.5) * 0.125;\n"
    if (g_CompatFlags.SnapVertexXY && !isModeThrough) {
      // The GE puts vertices on a 1/16 pixel grid, so two draws of the same
      // geometry rasterize the same even when their matrices round differently, and
      // an EQUAL depth test between them passes. Not for all games.
      s += "  outPos.xy = floor(outPos.xy * 16.0 + 0.5) * 0.0625;\n"
    }
    if (es3) {
      s +=
        "  outPos.w = uintBitsToFloat((floatBitsToUint(outPos.w) + 128u) & 4294967040u);\n"
    }

    // Convert to NDC space, using the framebuffer offset and (inverse size * 2)
    // stored in u_xywh.
    s +=
      "  outPos.xy = (((outPos.xy + u_xywh.xy) * u_xywh.zw) - vec2(1.0, 1.0)) * outPos.w;\n"

    if (gstate_Use(GPU_ROUND_DEPTH_TO_16BIT)) {
      // Actually 15-bit. Truncate here fixes Afterburner (similarly to the min/max
      // clipping above).
      s += "  outPos.z = floor(outPos.z * 0.5) * 2.0;\n"
    }

    if (fsDepthClamp) {
      // After the rounding, so the fragment shader clamps the Z that hardware depth
      // clamp would. With fsMinmaxDiscard too, this replaces its unrounded Z: the
      // same for the max side, which rounds down anyway, and up to 2 off for the
      // min one, which only meets the clamp when max is 65535.
      s += "  v_zw = vec2(outPos.z * outPos.w, outPos.w);\n"
    }

    // It seems that depth values of 65535.6 should survive. Seen in NBA2K12 for
    // example. So even if it seems like 65535 would make more sense, we divide by
    // 65536 here.
    s += "  outPos.z *= outPos.w * (1.0 / 65536.0);\n"

    if (gstate_Use(GPU_USE_NONBUFFERED_FLIP)) {
      s += "  outPos.y *= -1.0;\n"
    }
    s += "  gl_Position = outPos;\n"

    if (scaleByW) {
      // Divided by the interpolated w in the fragment shader, for screen-linear
      // values.
      if (!doFlatShading) {
        s += "  v_color0 *= outPos.w;\n"
        if (lmode) {
          s += "  v_color1 *= outPos.w;\n"
        }
      }
      s += "  v_fogdepth *= outPos.w;\n"
    }

    if (fsDepthClamp) {
      // Overwrite Z with a value that only the near plane clips. Then we will
      // overwrite the Z in the fragment shader with the per-pixel value computed
      // from the interpolated v_zw.
      // Software transform has clipped against the near plane already, so put it in
      // the middle of the depth range.
      s += useHWTransform
        ? "  gl_Position.z = nearPlaneZ;\n"
        : "  gl_Position.z = 0.5 * outPos.w;\n"
    }

    // Convert from 0->1 to -1->1 depth range.
    s += "  gl_Position.z = gl_Position.z * 2.0 - gl_Position.w;\n}\n"

    out.source =
      gen_Header(
        false,
        out.clipDistances || depthCullEnable
          ? "#extension GL_ANGLE_clip_cull_distance : require\n"
          : ""
      ) + s
    out.uniformMask = uniforms
    out.attrMask = attrs
    return out
  }
