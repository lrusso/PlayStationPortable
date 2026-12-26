  // GPU/Common/SplineCommon.cpp, SplineCommon.h: Bezier and spline surfaces, made
  // into triangles on the CPU.
  //
  // JS: the SIMD versions are left out. The control points, which the C++ pads to
  // whole vectors, are SPL_POINT_WORDS floats in spl_points.

  function half_ceil(x) {
    return (x + 1) >> 1
  }

  // SurfaceInfo. The caller fills these.
  function spl_InitSurface(s) {
    s.tess_u = 0
    s.tess_v = 0
    s.num_points_u = 0
    s.num_points_v = 0
    s.num_patches_u = 0
    s.num_patches_v = 0
    s.type_u = 0
    s.type_v = 0
    s.primType = GE_PATCHPRIM_TRIANGLES
    s.patchFacing = false
    // Evaluate as the GE does, bit exact but slower.
    s.geExact = false
  }

  function spl_BaseInit(s) {
    // If specified as 0, uses 1.
    s.tess_u = Math.max(s.tess_u, 1)
    s.tess_v = Math.max(s.tess_v, 1)
  }

  // Only the larger factor, so a lopsided patch keeps at least one step along its
  // short axis.
  function spl_ReduceLargerTess(s) {
    if (s.tess_u >= s.tess_v) {
      s.tess_u--
    } else {
      s.tess_v--
    }
  }

  function BezierSurface() {
    spl_InitSurface(this)
    this.num_verts_per_patch = 0
  }

  BezierSurface.prototype.isSpline = false

  BezierSurface.prototype.Init = function (maxVertices) {
    spl_BaseInit(this)
    // Downsample until it fits, in case crazy tessellation factors are sent.
    while (
      (this.tess_u + 1) * (this.tess_v + 1) * this.num_patches_u * this.num_patches_v >
        maxVertices &&
      (this.tess_u > 1 || this.tess_v > 1)
    ) {
      spl_ReduceLargerTess(this)
    }
    this.num_verts_per_patch = (this.tess_u + 1) * (this.tess_v + 1)
  }

  BezierSurface.prototype.GetTessStart = function (patch) {
    return 0
  }

  BezierSurface.prototype.GetPointIndex = function (patch_u, patch_v) {
    return patch_v * 3 * this.num_points_u + patch_u * 3
  }

  BezierSurface.prototype.GetIndexU = function (patch_u, tile_u) {
    return tile_u
  }

  BezierSurface.prototype.GetIndexV = function (patch_v, tile_v) {
    return tile_v
  }

  BezierSurface.prototype.GetIndex = function (index_u, index_v, patch_u, patch_v) {
    return (
      index_v * (this.tess_u + 1) +
      index_u +
      this.num_verts_per_patch * (patch_v * this.num_patches_u + patch_u)
    )
  }

  // Into indices from o on. Returns where they end.
  BezierSurface.prototype.BuildIndex = function (indices, o) {
    var patch_u
    var patch_v
    for (patch_u = 0; patch_u < this.num_patches_u; patch_u++) {
      for (patch_v = 0; patch_v < this.num_patches_v; patch_v++) {
        o = spl_BuildIndex(
          indices,
          o,
          this.tess_u,
          this.tess_v,
          this.tess_u,
          this.primType,
          (patch_v * this.num_patches_u + patch_u) * this.num_verts_per_patch
        )
      }
    }
    return o
  }

  function SplineSurface() {
    spl_InitSurface(this)
    this.num_vertices_u = 0
  }

  SplineSurface.prototype.isSpline = true

  SplineSurface.prototype.Init = function (maxVertices) {
    spl_BaseInit(this)
    // Downsample until it fits, in case crazy tessellation factors are sent.
    while (
      (this.num_patches_u * this.tess_u + 1) * (this.num_patches_v * this.tess_v + 1) >
        maxVertices &&
      (this.tess_u > 1 || this.tess_v > 1)
    ) {
      spl_ReduceLargerTess(this)
    }
    this.num_vertices_u = this.num_patches_u * this.tess_u + 1
  }

  SplineSurface.prototype.GetTessStart = function (patch) {
    return patch === 0 ? 0 : 1
  }

  SplineSurface.prototype.GetPointIndex = function (patch_u, patch_v) {
    return patch_v * this.num_points_u + patch_u
  }

  SplineSurface.prototype.GetIndexU = function (patch_u, tile_u) {
    return patch_u * this.tess_u + tile_u
  }

  SplineSurface.prototype.GetIndexV = function (patch_v, tile_v) {
    return patch_v * this.tess_v + tile_v
  }

  SplineSurface.prototype.GetIndex = function (index_u, index_v, patch_u, patch_v) {
    return index_v * this.num_vertices_u + index_u
  }

  SplineSurface.prototype.BuildIndex = function (indices, o) {
    return spl_BuildIndex(
      indices,
      o,
      this.num_patches_u * this.tess_u,
      this.num_patches_v * this.tess_v,
      this.tess_u,
      this.primType,
      0
    )
  }

  // patch_u is the number of quads per patch along u.
  function spl_BuildIndex(indices, o, num_u, num_v, patch_u, prim_type, total) {
    var lines = prim_type === GE_PATCHPRIM_LINES
    var u
    var v
    var idx0
    var idx2
    for (v = 0; v < num_v; v++) {
      for (u = 0; u < num_u; u++) {
        idx0 = v * (num_u + 1) + u + total // Top left
        idx2 = (v + 1) * (num_u + 1) + u + total // Bottom left
        if (lines) {
          // A zigzag per quad: left edge down, the diagonal up to the top right, right
          // edge down (gpu/probe exp175, exact: line colors and lit start pixels show
          // the directions, and overlapping pixels the order). The right edge only on a
          // patch's last column, as the next quad's left edge is the same line (exp257,
          // counted with additive blending).
          indices[o] = idx0
          indices[o + 1] = idx2
          indices[o + 2] = idx2
          indices[o + 3] = idx0 + 1
          o += 4
          if ((u + 1) % patch_u === 0) {
            indices[o] = idx0 + 1
            indices[o + 1] = idx2 + 1
            o += 2
          }
        } else {
          indices[o] = idx0
          indices[o + 1] = idx2
          indices[o + 2] = idx0 + 1
          indices[o + 3] = idx0 + 1
          indices[o + 4] = idx2
          indices[o + 5] = idx2 + 1
          o += 6
        }
      }
    }
    return o
  }

  // As the GE does it -----------------------------------------------------------
  //
  // Bezier patches as the GE evaluates them (gpu/probe exp48-51, exp139-140, bit
  // exact). The parameter is k/256, rounded toward the middle of the patch, and
  // columns (v) are evaluated before rows (u), by de Casteljau. Positions and texture
  // coordinates: each lerp in 16-bit fixed point at the larger operand's exponent, both
  // operands truncated toward zero to that grid, then a + floor((b - a) k / 256). At
  // k = 0 or 256 a lerp passes its operand through unchanged. Colors: the same lerp on
  // (c << 7) | 0x7F per channel, result >> 7. Normals (exp142-143): the cross product
  // (as the matrix unit sums it) of two tangents, each the difference of the de
  // Casteljau's last two points: along u, the row's; along v, those of the columns
  // evaluated along u.
  function BezierParam256(i, n) {
    return 2 * i <= n
      ? Math.floor((256 * i) / n)
      : 256 - Math.floor((256 * (n - i)) / n)
  }

  // A mantissa (24 bits) shifted to 16 bits at exponent e, truncated toward zero.
  function spl_ToFixed(bits, ex, e) {
    var m
    if (ex === 0 || e - ex >= 16) {
      return 0
    }
    m = ((bits & 0x7fffff) | 0x800000) >> (e - ex + 8)
    return bits < 0 ? -m : m
  }

  function GEBezierLerp(a, b, k) {
    var ba
    var bb
    var ea
    var eb
    var e
    var fa
    if (k === 0) {
      return a
    } else if (k === 256) {
      return b
    }
    i_f32[0] = a
    i_f32[1] = b
    ba = i_s32[0]
    bb = i_s32[1]
    ea = (ba >> 23) & 0xff
    eb = (bb >> 23) & 0xff
    e = ea > eb ? ea : eb
    if (e === 0) {
      return 0
    }
    fa = spl_ToFixed(ba, ea, e)
    // Exact.
    return ge_ldexp(
      fa + (((spl_ToFixed(bb, eb, e) - fa) * k) >> 8),
      e - 127 - 15
    )
  }

  // The de Casteljau's last two points, which the normal's tangents come from.
  var spl_ab = 0
  var spl_bc = 0

  function GEBezierEval(p0, p1, p2, p3, k) {
    var a = GEBezierLerp(p0, p1, k)
    var b = GEBezierLerp(p1, p2, k)
    var c = GEBezierLerp(p2, p3, k)
    var l = GEBezierLerp(a, b, k)
    var r = GEBezierLerp(b, c, k)
    spl_ab = l
    spl_bc = r
    return GEBezierLerp(l, r, k)
  }

  function spl_LerpColor(a, b, k) {
    return a + (((b - a) * k) >> 8)
  }

  function GEBezierEvalColor(p0, p1, p2, p3, k) {
    var a = spl_LerpColor(p0, p1, k)
    var b = spl_LerpColor(p1, p2, k)
    var c = spl_LerpColor(p2, p3, k)
    return spl_LerpColor(spl_LerpColor(a, b, k), spl_LerpColor(b, c, k), k)
  }

  // Splines as the GE evaluates them (gpu/probe exp144-145, bit exact): de Boor at
  // t = k/256 (k as for Bezier) with the lerps above. Each blending factor
  // (t - K[i]) / span comes from the nearer of its two knots, in 1/256: floor(d / span)
  // from the left one, 256 - floor(d / span) from the right. A segment's last point is
  // the next one's first (k = 0). An open end repeats its knot four times, a closed one
  // keeps the unit spacing.
  // Returns { seg, k, alpha }, with alpha at level 1 for knots l-2, l-1, l, level 2 for
  // l-1, l, level 3 for l (l = seg + 3).
  function spl_Knot(i, numPatches, type) {
    if (i < 3 && type & 1) {
      return 0
    }
    if (i > numPatches + 3 && type & 2) {
      return numPatches
    }
    return i - 3
  }

  function GESplineParamAt(index, tess, numPatches, type) {
    var p = {
      seg: Math.floor(index / tess),
      k: BezierParam256(index % tess, tess),
      alpha: [],
    }
    var is = [-2, -1, 0, -1, 0, 0]
    var rs = [1, 1, 1, 2, 2, 3]
    var n
    var i
    var span
    var dl
    var dr
    if (p.seg === numPatches) {
      p.seg = numPatches - 1
      p.k = 256
    }
    for (n = 0; n < 6; n++) {
      i = p.seg + 3 + is[n]
      span =
        spl_Knot(i + 4 - rs[n], numPatches, type) - spl_Knot(i, numPatches, type)
      dl = 256 * (p.seg - spl_Knot(i, numPatches, type)) + p.k
      dr = 256 * span - dl
      p.alpha.push(
        span === 0
          ? 0
          : dl <= dr
            ? (dl / span) | 0
            : 256 - ((dr / span) | 0)
      )
    }
    return p
  }

  function GESplineEval(d0, d1, d2, d3, a) {
    var l0 = GEBezierLerp(d0, d1, a[0])
    var l1 = GEBezierLerp(d1, d2, a[1])
    var l2 = GEBezierLerp(d2, d3, a[2])
    var m0 = GEBezierLerp(l0, l1, a[3])
    var m1 = GEBezierLerp(l1, l2, a[4])
    spl_ab = m0
    spl_bc = m1
    return GEBezierLerp(m0, m1, a[5])
  }

  function GESplineEvalColor(d0, d1, d2, d3, a) {
    var l0 = spl_LerpColor(d0, d1, a[0])
    var l1 = spl_LerpColor(d1, d2, a[1])
    var l2 = spl_LerpColor(d2, d3, a[2])
    return spl_LerpColor(
      spl_LerpColor(l0, l1, a[3]),
      spl_LerpColor(l1, l2, a[4]),
      a[5]
    )
  }

  // One control point: pos, color (0-255) and uv.
  var SPL_POINT_WORDS = 9

  // One control column of a patch evaluated at some v: pos, uv, ab, bc (for the normal)
  // and the color (15 bits).
  var SPL_COLUMN_WORDS = 15

  // What a step along an axis is: k for a Bezier, and also the blending factors for a
  // spline.
  function spl_EvalGE(surface, param, p0, p1, p2, p3) {
    return surface.isSpline
      ? GESplineEval(p0, p1, p2, p3, param.alpha)
      : GEBezierEval(p0, p1, p2, p3, param.k)
  }

  function spl_EvalColorGE(surface, param, p0, p1, p2, p3) {
    return surface.isSpline
      ? GESplineEvalColor(p0, p1, p2, p3, param.alpha)
      : GEBezierEvalColor(p0, p1, p2, p3, param.k)
  }

  function spl_ParamsGE(surface, tess, numPatches, type) {
    var params = []
    var count = surface.isSpline ? tess * numPatches : tess
    var i
    for (i = 0; i <= count; i++) {
      params.push(
        surface.isSpline
          ? GESplineParamAt(i, tess, numPatches, type)
          : { seg: 0, k: BezierParam256(i, tess), alpha: null }
      )
    }
    return params
  }

  // JS: TessellateSplineGE and TessellateBezierGE in one: a spline is like one patch of
  // many segments. Each control column at the vertex's v, then the row of those at its
  // u.
  function spl_TessellateGE(out, surface, points, defcolor, nrm, col, tex) {
    var spline = surface.isSpline
    var paramsU = spl_ParamsGE(
      surface,
      surface.tess_u,
      surface.num_patches_u,
      surface.type_u
    )
    var paramsV = spl_ParamsGE(
      surface,
      surface.tess_v,
      surface.num_patches_v,
      surface.type_v
    )
    var numColumns = spline ? surface.num_points_u : 4
    var columns = new Float64Array(numColumns * SPL_COLUMN_WORDS)
    var patches_u = spline ? 1 : surface.num_patches_u
    var patches_v = spline ? 1 : surface.num_patches_v
    var pitch = surface.num_points_u * SPL_POINT_WORDS
    var W = SPL_COLUMN_WORDS
    var tu = [0, 0, 0]
    var tv = [0, 0, 0]
    var patch_u
    var patch_v
    var iu
    var iv
    var pu
    var pv
    var base
    var c
    var j
    var p
    var q
    var o
    var color
    var bc
    for (patch_u = 0; patch_u < patches_u; patch_u++) {
      for (patch_v = 0; patch_v < patches_v; patch_v++) {
        base = spline
          ? 0
          : surface.GetPointIndex(patch_u, patch_v) * SPL_POINT_WORDS
        for (iv = 0; iv < paramsV.length; iv++) {
          pv = paramsV[iv]
          for (c = 0; c < numColumns; c++) {
            p = base + pv.seg * pitch + c * SPL_POINT_WORDS
            q = c * W
            for (j = 0; j < 9; j++) {
              if (j >= 3 && j < 7) {
                if (col) {
                  columns[q + 8 + j] = spl_EvalColorGE(
                    surface,
                    pv,
                    (points[p + j] << 7) | 0x7f,
                    (points[p + pitch + j] << 7) | 0x7f,
                    (points[p + pitch * 2 + j] << 7) | 0x7f,
                    (points[p + pitch * 3 + j] << 7) | 0x7f
                  )
                }
              } else if (j < 3 || tex) {
                columns[q + (j < 3 ? j : j - 4)] = spl_EvalGE(
                  surface,
                  pv,
                  points[p + j],
                  points[p + pitch + j],
                  points[p + pitch * 2 + j],
                  points[p + pitch * 3 + j]
                )
                if (j < 3) {
                  columns[q + 5 + j] = spl_ab
                  columns[q + 8 + j] = spl_bc
                }
              }
            }
          }

          for (iu = 0; iu < paramsU.length; iu++) {
            pu = paramsU[iu]
            o = surface.GetIndex(iu, iv, patch_u, patch_v) * SV_WORDS
            q = pu.seg * W
            for (j = 0; j < 3; j++) {
              out.F32[o + 6 + j] = spl_RowGE(surface, pu, columns, q + j)
              if (nrm) {
                tu[j] = GEAdd(spl_bc, -spl_ab)
                bc = spl_RowGE(surface, pu, columns, q + 8 + j)
                tv[j] = GEAdd(bc, -spl_RowGE(surface, pu, columns, q + 5 + j))
              }
            }
            if (col) {
              color = 0
              for (j = 0; j < 4; j++) {
                color |=
                  (spl_EvalColorGE(
                    surface,
                    pu,
                    columns[q + 11 + j],
                    columns[q + W + 11 + j],
                    columns[q + W * 2 + 11 + j],
                    columns[q + W * 3 + 11 + j]
                  ) >>
                    7) <<
                  (8 * j)
              }
              out.S32[o + 2] = color
            } else {
              out.S32[o + 2] = defcolor
            }
            if (tex) {
              out.F32[o] = spl_RowGE(surface, pu, columns, q + 3)
              out.F32[o + 1] = spl_RowGE(surface, pu, columns, q + 4)
            } else {
              // Generated: the parameter itself (exp140).
              out.F32[o] = patch_u + pu.seg + pu.k / 256
              out.F32[o + 1] = patch_v + pv.seg + pv.k / 256
            }
            if (nrm) {
              // Unnormalized: lighting normalizes it. Vertex normals are unused
              // (exp142).
              for (j = 0; j < 3; j++) {
                GEProduct(0, tu[(j + 1) % 3], tv[(j + 2) % 3])
                GEProduct(1, -tu[(j + 2) % 3], tv[(j + 1) % 3])
                bc = GERowSum(2)
                out.F32[o + 3 + j] = surface.patchFacing ? -bc : bc
              }
            } else {
              out.F32[o + 3] = 0
              out.F32[o + 4] = 0
              out.F32[o + 5] = 1
            }
          }
        }
      }
    }
  }

  function spl_RowGE(surface, param, columns, q) {
    return spl_EvalGE(
      surface,
      param,
      columns[q],
      columns[q + SPL_COLUMN_WORDS],
      columns[q + SPL_COLUMN_WORDS * 2],
      columns[q + SPL_COLUMN_WORDS * 3]
    )
  }

  // In floats --------------------------------------------------------------------
  //
  // The weights: the four basis weights and their derivatives at each tessellation step
  // along one axis, 8 floats each.

  var spl_bezierWeights = {}
  var spl_splineWeights = {}

  function spl_BezierWeights(tess) {
    var w = spl_bezierWeights[tess]
    var i
    var o
    var t
    if (w) {
      return w
    }
    w = spl_bezierWeights[tess] = new Float32Array((tess + 1) * 8)
    for (i = 0; i <= tess; i++) {
      o = i * 8
      t = i / tess
      // Bernstein 3D basis polynomial
      w[o] = (1 - t) * (1 - t) * (1 - t)
      w[o + 1] = 3 * t * (1 - t) * (1 - t)
      w[o + 2] = 3 * t * t * (1 - t)
      w[o + 3] = t * t * t
      // Derivative
      w[o + 4] = -3 * (1 - t) * (1 - t)
      w[o + 5] = 9 * t * t - 12 * t + 3
      w[o + 6] = 3 * (2 - 3 * t) * t
      w[o + 7] = 3 * t * t
    }
    return w
  }

  // KnotDiv: 1 / the lengths of the knot intervals 3-0, 4-1, 5-2, 3-1 and 4-2 (3-2 is
  // always 1).
  function spl_CalcKnots(n, type, knots, divs) {
    var i
    // Basic theory (-2 to +3), optimized with KnotDiv (-2 to +0)
    for (i = 0; i < n + 2; i++) {
      knots.push(i - 2)
    }
    for (i = 0; i < n; i++) {
      divs.push([1 / 3, 1 / 3, 1 / 3, 1 / 2, 1 / 2])
    }
    // The first edge is open
    if ((type & 1) !== 0) {
      knots[0] = 0
      knots[1] = 0
      divs[0][0] = 1
      divs[0][1] = 1 / 2
      divs[0][3] = 1
      if (n > 1) {
        divs[1][0] = 1 / 2
      }
    }
    // The last edge is open
    if ((type & 2) !== 0) {
      // With a single patch whose first edge is open too, that knot interval is 1, not
      // 2.
      divs[n - 1][1] = n === 1 && (type & 1) !== 0 ? 1 : 1 / 2
      divs[n - 1][2] = 1
      divs[n - 1][4] = 1
      if (n > 1) {
        divs[n - 2][2] = 1 / 2
      }
    }
  }

  function spl_SplineWeights(tess, count, type) {
    var key = tess | (count << 8) | (type << 16)
    var w = spl_splineWeights[key]
    var knots = []
    var divs = []
    var n = count - 3
    var i
    var j
    var o
    var t
    var t0
    var t1
    var t2
    var div
    var f30
    var f41
    var f52
    var f31
    var f42
    var f32
    var a
    var b
    var c
    var d
    if (w) {
      return w
    }
    w = spl_splineWeights[key] = new Float32Array((tess * n + 1) * 8)
    spl_CalcKnots(n, type, knots, divs)
    for (i = 0; i < n; i++) {
      div = divs[i]
      for (j = i === 0 ? 0 : 1; j <= tess; j++) {
        o = (i * tess + j) * 8
        t = (i * tess + j) / tess
        t0 = t - knots[i]
        t1 = t - knots[i + 1]
        t2 = t - knots[i + 2]

        f30 = t0 * div[0]
        f41 = t1 * div[1]
        f52 = t2 * div[2]
        f31 = t1 * div[3]
        f42 = t2 * div[4]
        f32 = t2

        a = (1 - f30) * (1 - f31)
        b = f31 * f41
        c = (1 - f41) * (1 - f42)
        d = f42 * f52

        w[o] = a * (1 - f32) // (1-f30)*(1-f31)*(1-f32)
        w[o + 1] = 1 - a - b + (a + b + c - 1) * f32
        w[o + 2] = b + (1 - b - c - d) * f32
        w[o + 3] = d * f32 // f32*f42*f52

        // Derivative
        a = (1 - f31) * (1 - f32) * div[0]
        b = (f31 * (1 - f32) + (1 - f42) * f32) * div[1]
        c = f42 * f32 * div[2]
        w[o + 4] = 3 * (0 - a)
        w[o + 5] = 3 * (a - b)
        w[o + 6] = 3 * (b - c)
        w[o + 7] = 3 * (c - 0)
      }
    }
    return w
  }

  function drawEngine_ClearSplineBezierWeights() {
    spl_bezierWeights = {}
    spl_splineWeights = {}
  }

  // The four columns that a row of vertices is made from: pos, its derivative along v,
  // color and uv (12 numbers), each.
  var spl_cols = new Float64Array(48)

  // To the nearest, and the even one of two.
  function spl_ColorByte(f) {
    var i
    f = fround(f)
    if (!(f > 0)) {
      return 0
    }
    if (f >= 255) {
      return 255
    }
    i = (f + 0.5) | 0
    return i - f === 0.5 ? i & ~1 : i
  }

  // Each patch is evaluated one row of vertices (fixed v) at a time: first the four
  // control point rows are folded into four columns with the v weights, then those are
  // weighted along u.
  // Returns whether every vertex has alpha 255.
  function spl_Tessellate(
    out,
    surface,
    points,
    defcolor,
    nrm,
    col,
    tex,
    uvScale,
    wu,
    wv
  ) {
    var O = out.F32
    var OI = out.S32
    var K = spl_cols
    var tess_u = surface.tess_u
    var tess_v = surface.tess_v
    var pitch = surface.num_points_u * SPL_POINT_WORDS
    var fullAlpha = true
    var patch_u
    var patch_v
    var tile_u
    var tile_v
    var base
    var p
    var q
    var j
    var k
    var o
    var a
    var b0
    var b1
    var b2
    var b3
    var d0
    var d1
    var d2
    var d3
    var ux
    var uy
    var uz
    var vx
    var vy
    var vz
    var mx
    var my
    var mz
    var nx
    var ny
    var nz
    var lenU2
    var lenV2
    var sign
    var u
    var v
    for (patch_u = 0; patch_u < surface.num_patches_u; patch_u++) {
      for (patch_v = 0; patch_v < surface.num_patches_v; patch_v++) {
        base = surface.GetPointIndex(patch_u, patch_v) * SPL_POINT_WORDS
        for (tile_v = surface.GetTessStart(patch_v); tile_v <= tess_v; tile_v++) {
          q = surface.GetIndexV(patch_v, tile_v) * 8
          b0 = wv[q]
          b1 = wv[q + 1]
          b2 = wv[q + 2]
          b3 = wv[q + 3]
          d0 = wv[q + 4]
          d1 = wv[q + 5]
          d2 = wv[q + 6]
          d3 = wv[q + 7]
          for (k = 0; k < 4; k++) {
            p = base + k * SPL_POINT_WORDS
            q = k * 12
            for (j = 0; j < 9; j++) {
              // pos at 0, color at 6, uv at 10.
              K[q + (j < 3 ? j : j + 3)] =
                points[p + j] * b0 +
                points[p + pitch + j] * b1 +
                points[p + pitch * 2 + j] * b2 +
                points[p + pitch * 3 + j] * b3
              if (j < 3) {
                K[q + 3 + j] =
                  points[p + j] * d0 +
                  points[p + pitch + j] * d1 +
                  points[p + pitch * 2 + j] * d2 +
                  points[p + pitch * 3 + j] * d3
              }
            }
          }

          o =
            surface.GetIndex(
              surface.GetIndexU(patch_u, surface.GetTessStart(patch_u)),
              surface.GetIndexV(patch_v, tile_v),
              patch_u,
              patch_v
            ) * SV_WORDS
          for (tile_u = surface.GetTessStart(patch_u); tile_u <= tess_u; tile_u++) {
            q = surface.GetIndexU(patch_u, tile_u) * 8
            b0 = wu[q]
            b1 = wu[q + 1]
            b2 = wu[q + 2]
            b3 = wu[q + 3]
            O[o + 6] = K[0] * b0 + K[12] * b1 + K[24] * b2 + K[36] * b3
            O[o + 7] = K[1] * b0 + K[13] * b1 + K[25] * b2 + K[37] * b3
            O[o + 8] = K[2] * b0 + K[14] * b1 + K[26] * b2 + K[38] * b3
            nx = 0
            ny = 0
            nz = 1
            if (nrm) {
              d0 = wu[q + 4]
              d1 = wu[q + 5]
              d2 = wu[q + 6]
              d3 = wu[q + 7]
              ux = K[0] * d0 + K[12] * d1 + K[24] * d2 + K[36] * d3
              uy = K[1] * d0 + K[13] * d1 + K[25] * d2 + K[37] * d3
              uz = K[2] * d0 + K[14] * d1 + K[26] * d2 + K[38] * d3
              vx = K[3] * b0 + K[15] * b1 + K[27] * b2 + K[39] * b3
              vy = K[4] * b0 + K[16] * b1 + K[28] * b2 + K[40] * b3
              vz = K[5] * b0 + K[17] * b1 + K[29] * b2 + K[41] * b3
              nx = uy * vz - uz * vy
              ny = uz * vx - ux * vz
              nz = ux * vy - uy * vx
              lenU2 = ux * ux + uy * uy + uz * uz
              lenV2 = vx * vx + vy * vy + vz * vz
              if (Math.min(lenU2, lenV2) <= Math.max(lenU2, lenV2) * 1e-8) {
                // A pole: a patch edge whose control points all meet at one point, like
                // the top of a dome. One derivative vanishes there, so the cross product
                // is zero, or with animated control points just rounding noise, and the
                // normal would be NaN or random (dark patches on Pac-Man Arrangement's
                // ghosts, #12354). Use the limit instead: next to an edge where
                // dP/dv = 0, dP/dv ~ (u - u_edge) * d2P/dudv.
                mx = K[3] * d0 + K[15] * d1 + K[27] * d2 + K[39] * d3
                my = K[4] * d0 + K[16] * d1 + K[28] * d2 + K[40] * d3
                mz = K[5] * d0 + K[17] * d1 + K[29] * d2 + K[41] * d3
                if (lenV2 <= lenU2) {
                  sign = tile_u * 2 > tess_u ? -1 : 1
                  nx = (uy * mz - uz * my) * sign
                  ny = (uz * mx - ux * mz) * sign
                  nz = (ux * my - uy * mx) * sign
                } else {
                  // Which way the limit normal points, when the pole is along v.
                  sign = tile_v * 2 > tess_v ? -1 : 1
                  nx = (my * vz - mz * vy) * sign
                  ny = (mz * vx - mx * vz) * sign
                  nz = (mx * vy - my * vx) * sign
                }
              }
              // Normalize, or 0,0,1 if there's nothing to normalize.
              a = Math.sqrt(nx * nx + ny * ny + nz * nz)
              if (a > 0) {
                nx /= a
                ny /= a
                nz /= a
              } else {
                nx = 0
                ny = 0
                nz = 1
              }
              if (surface.patchFacing) {
                nx = -nx
                ny = -ny
                nz = -nz
              }
            }
            O[o + 3] = nx
            O[o + 4] = ny
            O[o + 5] = nz

            if (col) {
              a = spl_ColorByte(K[9] * b0 + K[21] * b1 + K[33] * b2 + K[45] * b3)
              if (a < 255) {
                fullAlpha = false
              }
              OI[o + 2] =
                spl_ColorByte(K[6] * b0 + K[18] * b1 + K[30] * b2 + K[42] * b3) |
                (spl_ColorByte(K[7] * b0 + K[19] * b1 + K[31] * b2 + K[43] * b3) <<
                  8) |
                (spl_ColorByte(K[8] * b0 + K[20] * b1 + K[32] * b2 + K[44] * b3) <<
                  16) |
                (a << 24)
            } else {
              OI[o + 2] = defcolor
            }

            if (tex) {
              u = K[10] * b0 + K[22] * b1 + K[34] * b2 + K[46] * b3
              v = K[11] * b0 + K[23] * b1 + K[35] * b2 + K[47] * b3
            } else {
              // Generate texcoord
              u = patch_u + tile_u / tess_u
              v = patch_v + tile_v / tess_v
            }
            O[o] = u * uvScale.uScale + uvScale.uOff
            O[o + 1] = v * uvScale.vScale + uvScale.vOff
            o += SV_WORDS
          }
        }
      }
    }
    return col ? fullAlpha : defcolor >>> 24 === 0xff
  }

  // Applied to the UVs, so the vertices come out the way the vertex decoder would decode
  // them.
  var spl_uvScale = new UVScale()
  var spl_points = new Float32Array(0)

  // Whether every vertex has alpha 255, which the vertex decoder tracks in
  // gstate_c.vertexFullAlpha.
  function SoftwareTessellation(out, surface, origVertType, points, defcolor, uvScale) {
    // Shade mapping uses the normal even with lighting off (gpu/probe exp143).
    var nrm =
      (origVertType & GE_VTYPE_NRM_MASK) !== 0 ||
      gstate_isLightingEnabled() ||
      gstate_getUVGenMode() === GE_TEXMAP_ENVIRONMENT_MAP
    var col = (origVertType & GE_VTYPE_COL_MASK) !== 0
    var tex = (origVertType & GE_VTYPE_TC_MASK) !== 0
    if (surface.geExact) {
      spl_TessellateGE(out, surface, points, defcolor, nrm, col, tex)
      return true
    }
    return spl_Tessellate(
      out,
      surface,
      points,
      defcolor,
      nrm,
      col,
      tex,
      uvScale,
      surface.isSpline
        ? spl_SplineWeights(surface.tess_u, surface.num_points_u, surface.type_u)
        : spl_BezierWeights(surface.tess_u),
      surface.isSpline
        ? spl_SplineWeights(surface.tess_v, surface.num_points_v, surface.type_v)
        : spl_BezierWeights(surface.tess_v)
    )
  }

  // control_points, indices: addresses, the second 0 if there are none.
  function drawEngine_SubmitCurve(control_points, indices, surface, vertType) {
    var neutral = spl_uvScale
    var origVertType = vertType
    var num_points = surface.num_points_u * surface.num_points_v
    var lower = 0
    var upper = num_points - 1
    var C = de_transformedExpanded
    var clipInfoFlags = 0
    var bytesRead
    var origDecoder
    var decoder
    var vertTypeID
    var predecoded
    var outOffset
    var outStart
    var out
    var count
    var indsStart
    var defcolor
    var fullAlpha
    var uvGenMode
    var prim
    var i
    var j
    var o
    var p
    drawEngine_bytesRead = 0
    // Real hardware seems to draw nothing when given < 4 either U or V. This would
    // result in num_patches_u / num_patches_v being 0.
    if (surface.num_points_u < 4 || surface.num_points_v < 4) {
      return
    }

    // Where we can, tessellate straight into decoded form, where DecodeVerts would put
    // it, so there's no second decode. Through mode is left to the decoder, which also
    // tracks the UV bounds there. Anything already queued would decode on top of the
    // output, but nothing is. The GE-exact evaluation doesn't apply the UV scale or
    // track alpha, so it goes through the decoder. Nor can a curve of lines or points
    // too large to expand in one draw: SubmitPrim splits those, flushing between the
    // parts, and the flushes decode over the output.
    surface.Init(DE_VERTS_MAX)
    prim = PatchPrimToPrim(surface.primType)
    predecoded =
      ExpandedVertexCount(
        prim,
        6 *
          surface.num_patches_u *
          surface.tess_u *
          surface.num_patches_v *
          surface.tess_v
      ) <= DE_VERTS_MAX &&
      !surface.geExact &&
      (vertType & GE_VTYPE_THROUGH) === 0 &&
      !drawEngine_HasQueuedDraws()
    // The other half of de_decoded otherwise.
    outOffset = predecoded ? 0 : VERTEX_BUFFER_MAX * 36

    if (indices !== 0) {
      GetIndexBounds(indices, num_points, vertType)
      lower = indexLowerBound
      upper = indexUpperBound
    }
    origDecoder = drawEngine_GetVertexDecoder(
      GetVertTypeID(vertType, gstate_getUVGenMode())
    )
    bytesRead = num_points * origDecoder.VertexSize()
    drawEngine_bytesRead = bytesRead

    // Simplify away bones and morph before proceeding.
    // JS: into the buffers of the software transform, which nothing uses until the
    // flush.
    neutral.uScale = 1
    neutral.vScale = 1
    neutral.uOff = 0
    neutral.vOff = 0
    vertType = NormalizeVertices(
      C,
      de_transformed,
      control_points,
      lower,
      upper,
      neutral,
      origDecoder,
      vertType
    )
    decoder = drawEngine_GetVertexDecoder(vertType)

    // The same culling check as for PRIM. A patch lies within the convex hull of its
    // control points, so testing those is enough to skip one that's entirely outside.
    // Software clipping transforms the whole tessellated patch on the CPU, so it's only
    // used where nothing else works: a GPU without clip distances can't clip at the
    // PSP's near plane, and a patch reaching behind it stretches across the screen (Test
    // Drive Unlimited's hills over the sky, on a Mali-G57). The rest is left to the GPU.
    if ((origVertType & GE_VTYPE_THROUGH) === 0) {
      if (
        !drawEngine_TestBoundingBoxFast(
          gstate_c.cullMatrix,
          lower * SV_WORDS * 4,
          0,
          upper - lower + 1,
          decoder,
          vertType & ~GE_VTYPE_IDX_MASK,
          C
        )
      ) {
        gpuStats.perFrame.numCulledDraws++
        return
      }
      clipInfoFlags = drawEngine_clipInfoFlags
      if (!drawEngine_behindNear || gstate_Use(GPU_USE_CLIP_DISTANCE)) {
        clipInfoFlags &= ~ClipInfoFlags_SoftClipCull
      }
    }

    // ControlPoints::Convert, which also gets rid of the indices.
    if (spl_points.length < num_points * SPL_POINT_WORDS) {
      spl_points = new Float32Array(num_points * SPL_POINT_WORDS)
    }
    de_OpenIndices(
      indices !== 0 ? (origVertType & GE_VTYPE_IDX_MASK) >> GE_VTYPE_IDX_SHIFT : 0,
      indices,
      null
    )
    for (i = 0; i < num_points; i++) {
      p =
        (de_idxHeap !== null ? de_idxHeap[de_idxPos + i * de_idxStep] : i) * SV_WORDS
      o = i * SPL_POINT_WORDS
      for (j = 0; j < 3; j++) {
        spl_points[o + j] = C.F32[p + 6 + j]
      }
      for (j = 0; j < 4; j++) {
        spl_points[o + 3 + j] = C.U8[(p + 2) * 4 + j]
      }
      spl_points[o + 7] = C.F32[p]
      spl_points[o + 8] = C.F32[p + 1]
      if (i === 0) {
        defcolor = C.S32[p + 2]
      }
    }

    if (predecoded) {
      uvGenMode = gstate_getUVGenMode()
      if (
        uvGenMode === GE_TEXMAP_TEXTURE_COORDS ||
        uvGenMode === GE_TEXMAP_UNKNOWN
      ) {
        LoadUVScaleOffset(neutral)
      }
    }

    // Run the tessellation!
    out = predecoded ? de_decoded : spl_UpperHalf()
    outStart = predecoded ? 0 : outOffset
    fullAlpha = SoftwareTessellation(
      out,
      surface,
      origVertType,
      spl_points,
      defcolor,
      neutral
    )
    // In the upper half of de_decIndex: when SubmitPrim splits the curve, the flushes
    // between the parts generate indices in the lower half, over the parts still to come
    // (NFS Most Wanted's music visualizer, #22104).
    indsStart = de_decIndex.length >> 1
    count = surface.BuildIndex(de_decIndex, indsStart) - indsStart

    vertTypeID = GetVertTypeID(
      (vertType & ~GE_VTYPE_IDX_MASK) | GE_VTYPE_IDX_16BIT,
      gstate_getUVGenMode()
    )
    if (count > 0) {
      if (
        drawEngine_SubmitPrim(
          outStart,
          indsStart * 2,
          prim,
          count,
          drawEngine_GetVertexDecoder(vertTypeID),
          vertTypeID,
          true,
          clipInfoFlags,
          de_decoded
        ) &&
        predecoded
      ) {
        de_drawVerts[de_numDrawVerts - 1].predecoded = true
        if (!fullAlpha) {
          gstate_c.vertexFullAlpha = false
        }
      }
    }
    drawEngine_Flush()
    drawEngine_bytesRead = bytesRead
  }

  // de_decoded from its middle on.
  var spl_upperHalf = null

  function spl_UpperHalf() {
    var start = VERTEX_BUFFER_MAX * 36
    if (!spl_upperHalf) {
      spl_upperHalf = {
        F32: new Float32Array(de_decoded.buffer, start),
        S32: new Int32Array(de_decoded.buffer, start),
      }
    }
    return spl_upperHalf
  }
