  // Core/MIPS/IR/IRJit.cpp, IRFrontend.cpp, IRCompALU.cpp, IRCompBranch.cpp,
  // IRCompFPU.cpp, IRCompLoadStore.cpp and Core/MIPS/JitCommon: the recompiler,
  // from Allegrex code to JavaScript. The VFPU is in jitvfpu.js.
  //
  // JS: PPSSPP has nothing like this one. What is here instead of its IR:
  //
  // - Code runs first in the interpreter, one basic block at a time, and the
  //   times each block starts are counted. When one gets to JIT_THRESHOLD, the
  //   blocks that can be reached from it, and that have run, are compiled into
  //   one JavaScript function: a region. The function returns the pc to go on
  //   from, and jit_run looks up the next one.
  // - The branches of a region become loops and breaks of labeled blocks, from
  //   its dominator tree ("Beyond Relooper", Ramsey 2022), so that a loop of the
  //   game is a loop for the optimizer of the browser.
  // - The general registers are local variables: they are loaded at the start and
  //   the ones that changed are stored at the exits. The registers of the FPU
  //   and the VFPU are in local variables inside a basic block, as a float, as
  //   the bits of it, or both, and are stored at its end.
  // - The events happen at the same instruction as in the interpreter, which
  //   looks at downcount at the end of each block. A region starts, or goes round
  //   a loop, only if there are cycles left for its longest way to the next check.
  //   If not, jit_finishSlice goes on block by block.
  // - The source is made with new Function(names, code): what the code uses are
  //   parameters of an outer function, which optimizers take as constants. A page
  //   that forbids this (Content-Security-Policy) gets the interpreter.

  var JIT_THRESHOLD = 32 // runs of a block before it is compiled
  var JIT_WARM = 4 // and before that, if compiled code calls it
  var JIT_MAX_NODES = 48 // basic blocks in a region
  var JIT_MAX_WEIGHT = 480 // instructions, a VFPU one counts as 4
  var JIT_MAX_NODE_OPS = 96
  var JIT_MAX_DEPTH = 64 // regions that wait for one they called
  // With less cycles than this in the slice, code that is not compiled runs by
  // the blocks of the interpreter.
  var JIT_SLICE_END = 2000

  // For each word of RAM, what is known of the code that starts there: the
  // number of its region (> 0), minus the times it ran (to JIT_COUNTED),
  // JIT_NEVER if it is always for the interpreter, or JIT_STALE minus the number
  // of a region that has to be compared with the memory before it runs again.
  var JIT_COUNTED = -0x100000
  var JIT_NEVER = -0x10000000
  var JIT_STALE = -0x20000000
  var jit_blockAt = null

  var jit_funcs = [null]
  var jit_regions = [null]
  var jit_pages = [] // the numbers of the regions with code in each 4 KB
  var jit_queue = []
  var jit_batch = null // the regions that are being compiled
  var jit_heap = null
  var jit_off = false // new Function is not allowed
  // Code was invalidated under regions that wait for a call to end: they have to
  // be left at once, and R[REG_PC] has where to go on.
  var jit_unwind = false
  var jit_limit = 0 // the ticks where mips_RunLoopUntil has to stop

  // The names that the code sees, and their values.
  var jit_names = null
  var jit_values = null

  // Drops everything.
  function jit_reset() {
    var memory = jit_memoryHelpers(HEAP32, HEAPU8)
    var vfpu = jit_vfpuHelpers(V, VI, VFPU_VREGS, VFPU_MREGS, fround)
    var all = [
      ["R", R],
      ["F", F],
      ["FI", FI],
      ["V", V],
      ["VI", VI],
      ["C", VFPU_CTRL],
      ["D", downcount],
      ["H8", HEAP8],
      ["HU8", HEAPU8],
      ["H16", HEAP16],
      ["HU16", HEAPU16],
      ["H32", HEAP32],
      ["HF32", HEAPF32],
      ["F0", i_f32],
      ["I0", i_s32],
      ["fr", fround],
      ["im", imul],
      ["cz", clz32],
      ["fl", Math.floor],
      ["ce", Math.ceil],
      ["sq", Math.sqrt],
      ["ab", Math.abs],
      ["SYS", jit_syscall],
      ["PFX", jit_finishPrefix],
      ["GEN", jit_generalize],
      ["END", jit_finishSlice],
      ["J", jit_jump],
      ["G", null], // jit_funcs
      ["DIV0", jit_divFlags],
      ["UL", memory.load],
      ["US", memory.store],
      ["SR8", int_slowRead8],
      ["SR16", int_slowRead16],
      ["SR32", int_slowRead32],
      ["SW8", int_slowWrite8],
      ["SW16", int_slowWrite16],
      ["SW32", int_slowWrite32],
      ["MK", vfpu_minmax_key],
    ]
    var i
    for (i = 0; i < vfpu.length; i++) {
      all.push(vfpu[i])
    }
    jit_names = []
    jit_values = []
    for (i = 0; i < all.length; i++) {
      jit_names.push(all[i][0])
      jit_values.push(all[i][1])
    }
    jit_heap = HEAP
    jit_blockAt = new Int32Array(g_MemorySize >> 2)
    jit_funcs = [null]
    jit_values[jit_names.indexOf("G")] = jit_funcs
    jit_regions = [null]
    jit_pages = []
    jit_queue = []
    for (i = 0; i < g_MemorySize >> 12; i++) {
      jit_pages.push(null)
    }
  }

  // A word at any address, in two reads or four writes. Made here so that the
  // heap is a constant for the optimizer.
  function jit_memoryHelpers(H32, HU8) {
    return {
      load: function (a) {
        var s = (a & 3) << 3
        a = a >> 2
        return s === 0 ? H32[a] | 0 : (H32[a] >>> s) | (H32[a + 1] << (32 - s))
      },
      store: function (a, v) {
        if ((a & 3) === 0) {
          H32[a >> 2] = v
        } else {
          HU8[a] = v
          HU8[a + 1] = v >> 8
          HU8[a + 2] = v >> 16
          HU8[a + 3] = v >>> 24
        }
      },
    }
  }

  // The regions of the pages of a range have to be checked before they run again:
  // most of the time their code did not change, so this is cheap to call.
  function mips_InvalidateICacheRange(address, length) {
    var start = address & MEM_MASK
    var end = start + (length >>> 0) - 1
    var page
    var last
    var list
    var region
    var i
    if (jit_blockAt === null || length === 0 || end < RAM_START) {
      return
    }
    // What waits to be compiled starts to count again: some programs write the
    // new code after this.
    for (i = 0; i < jit_queue.length; i++) {
      if (jit_queue[i] >= start && jit_queue[i] <= end) {
        jit_blockAt[(jit_queue[i] - RAM_START) >> 2] = 0
      }
    }
    page = start < RAM_START ? 0 : (start - RAM_START) >> 12
    last = Math.min(Math.floor((end - RAM_START) / 4096), jit_pages.length - 1)
    for (; page <= last; page++) {
      list = jit_pages[page]
      if (list !== null) {
        jit_pages[page] = null
        for (i = 0; i < list.length; i++) {
          region = jit_regions[list[i]]
          if (region !== null && !region.stale) {
            region.stale = true
            jit_blockAt[(region.pc - RAM_START) >> 2] = JIT_STALE - region.id
            jit_funcs[region.id] = region.stub
            jit_unwind = true
          }
        }
      }
    }
  }

  function mips_ClearJitCache() {
    if (jit_heap !== HEAP) {
      jit_blockAt = null
      jit_heap = null
      return
    }
    mips_InvalidateICacheRange(0, 0x3fffffff)
  }

  // Compares the code of a stale region with the memory. If it is still the same
  // the region is good again, if not it is dropped.
  function jit_revive(id) {
    var region = jit_regions[id]
    var at = (region.pc - RAM_START) >> 2
    var i
    if (!jit_codeIsSame(region)) {
      jit_regions[id] = null
      jit_blockAt[at] = 0
      return
    }
    region.stale = false
    jit_blockAt[at] = id
    jit_funcs[id] = region.func
    jit_addToPages(region)
  }

  // region.code has pairs: where a run of words starts in the heap and how many
  // there are, followed by the words.
  function jit_codeIsSame(region) {
    var code = region.code
    var i = 0
    var at
    var end
    while (i < code.length) {
      at = code[i]
      end = i + 2 + code[i + 1]
      for (i += 2; i < end; i++, at++) {
        if (code[i] !== HEAP32[at]) {
          return false
        }
      }
    }
    return true
  }

  function jit_addToPages(region) {
    var code = region.code
    var i = 0
    var page
    var last
    while (i < code.length) {
      page = (code[i] - (RAM_START >> 2)) >> 10
      last = (code[i] + code[i + 1] - 1 - (RAM_START >> 2)) >> 10
      for (; page <= last; page++) {
        if (jit_pages[page] === null) {
          jit_pages[page] = [region.id]
        } else if (jit_pages[page].indexOf(region.id) < 0) {
          jit_pages[page].push(region.id)
        }
      }
      i += 2 + code[i + 1]
    }
  }

  // What compiled code calls.

  // R[REG_PC] is already the pc to go on from, and downcount is up to date.
  function jit_syscall(op) {
    CallSyscall(op)
    downcount[0] -= 1
    jit_limitSlice()
    if (coreState !== CORE_RUNNING_CPU) {
      CoreTiming_ForceCheck()
    } else if (MayHavePrefix()) {
      return jit_finishPrefix(R[REG_PC])
    }
    return jit_unwind ? R[REG_PC] | 1 : R[REG_PC]
  }

  // A jump or call to a pc that was not compiled when the region was, or that is
  // only known now. It returns the pc if it can not go there.
  function jit_jump(pc, depth) {
    var id
    if (depth < JIT_MAX_DEPTH) {
      id = jit_blockAt[(pc - RAM_START) >> 2] | 0
      if (id > 0) {
        return jit_funcs[id]((depth + 1) | 0)
      }
    }
    return pc
  }

  // What the regions that call a stale one find in its place.
  function jit_makeStub(pc) {
    return function (depth) {
      return jit_jump(pc, depth)
    }
  }

  // Regions are compiled for the default prefixes. When one ends (or a thread
  // comes back) with a prefix waiting for its instruction, the interpreter goes
  // on until it is used.
  function jit_finishPrefix(pc) {
    R[REG_PC] = pc
    while (
      downcount[0] >= 0 &&
      MayHavePrefix() &&
      coreState === CORE_RUNNING_CPU
    ) {
      int_runBlock()
    }
    if (coreState !== CORE_RUNNING_CPU) {
      CoreTiming_ForceCheck()
    }
    jit_limitSlice()
    return jit_unwind ? R[REG_PC] | 1 : R[REG_PC]
  }

  // One block of the interpreter, when the slice is about to end.
  function jit_finishSlice(pc) {
    if (downcount[0] < 0) {
      return pc
    }
    R[REG_PC] = pc
    int_runBlock()
    if (MayHavePrefix() || coreState !== CORE_RUNNING_CPU) {
      return jit_finishPrefix(R[REG_PC])
    }
    jit_limitSlice()
    return jit_unwind ? R[REG_PC] | 1 : R[REG_PC]
  }

  // The float arithmetic of a region is for the usual mode of the FPU: to the
  // nearest and without flush to zero. The first time that it runs in another
  // mode, it is compiled again with the functions of the interpreter, which look
  // at fcr31.
  function jit_generalize(id) {
    var region = jit_regions[id]
    region.general = true
    jit_compile([region])
    return region.pc
  }

  // The flags of a division in fcr31, as in Int_divs.
  function jit_divFlags(a, b) {
    var fcr31 = R[REG_FCR31] & ~FCR31_CAUSE_DIV_BY_ZERO
    if (b === 0 && a !== 0 && a - a === 0) {
      fcr31 |= FCR31_CAUSE_DIV_BY_ZERO
      if ((fcr31 & FCR31_ENABLE_DIV_BY_ZERO) === 0) {
        fcr31 |= FCR31_FLAG_DIV_BY_ZERO
      }
    }
    R[REG_FCR31] = fcr31
  }

  // Runs one basic block in the interpreter: to the first branch and its delay
  // slot, or to a syscall.
  function jit_interpretBlock() {
    var pc = R[REG_PC]
    var cycles = 0
    var a
    var op
    var i
    for (;;) {
      a = pc & 0x3fffffff
      if ((pc & 3) !== 0 || (a - RAM_START) >>> 0 >= g_MemorySize) {
        downcount[0] -= cycles
        Interpreter_RunOne()
        break
      }
      op = HEAP32[a >> 2]
      i = int_index(op)
      if (int_kind[i] !== INT_KIND_NORMAL) {
        downcount[0] -= cycles
        Interpreter_RunOne()
        // Not taken: the delay slot is the next instruction.
        if (
          int_kind[i] === INT_KIND_BRANCH &&
          R[REG_PC] === ((pc + 4) | 0) &&
          coreState === CORE_RUNNING_CPU
        ) {
          Interpreter_RunOne()
        }
        break
      }
      int_func[i](op)
      cycles += int_cycles[i]
      pc = (pc + 4) | 0
      R[REG_PC] = pc
    }
    if (coreState !== CORE_RUNNING_CPU) {
      CoreTiming_ForceCheck()
    }
  }

  // For a pc without a compiled region. v is what jit_blockAt has. Returns the pc
  // to go on from.
  function jit_cold(pc, v) {
    var at = pc - RAM_START
    R[REG_PC] = pc
    if ((pc & 3) === 0 && at >>> 0 < g_MemorySize) {
      at = at >> 2
      if (v > JIT_COUNTED) {
        v--
        jit_blockAt[at] = v
        if (v === -JIT_THRESHOLD) {
          jit_queue.push(pc)
        }
        // They are compiled at the next slice, several at a time, unless this one
        // can not wait.
        if (v === -JIT_THRESHOLD * 8) {
          jit_compileQueue()
          if (jit_blockAt[at] > 0) {
            return pc
          }
        }
      } else if (v <= JIT_STALE) {
        jit_revive(JIT_STALE - v)
        return pc
      }
    }
    if (downcount[0] < JIT_SLICE_END) {
      return jit_finishSlice(pc)
    }
    jit_interpretBlock()
    if (MayHavePrefix()) {
      return jit_finishPrefix(R[REG_PC])
    }
    jit_limitSlice()
    return R[REG_PC]
  }

  // The slice ends at jit_limit, as if there was an event: not to look at the
  // clock at each block. A system function may start another slice.
  function jit_limitSlice() {
    var rest = jit_limit - CoreTiming_GetTicks()
    if (rest < downcount[0] && downcount[0] >= 0) {
      rest = (rest < 0 ? -1 : Math.floor(rest)) - downcount[0]
      ct_slicelength += rest
      downcount[0] += rest
    }
  }

  // Runs until downcount is below 0. Whatever changes coreState makes it so.
  function jit_run() {
    var blockAt = jit_blockAt
    var funcs = jit_funcs
    var pc = R[REG_PC]
    var id
    jit_unwind = false
    while (downcount[0] >= 0) {
      id = blockAt[(pc - RAM_START) >> 2] | 0
      pc = id > 0 ? funcs[id](0) : jit_cold(pc, id)
      if (jit_unwind) {
        jit_unwind = false
        pc = R[REG_PC]
      }
    }
    R[REG_PC] = pc
  }

  // JS: PPSSPP only leaves this loop when coreState changes. Here it also ends at
  // the first event after globalTicks, as in the interpreter.
  function mips_RunLoopUntil(globalTicks) {
    if (g_Config.iCpuCore !== CPU_CORE_JIT || jit_off) {
      Interpreter_RunLoopUntil(globalTicks)
      return
    }
    if (jit_heap !== HEAP || jit_pages.length !== g_MemorySize >> 12) {
      jit_reset()
    }
    if (R[REG_INDELAYSLOT] !== 0 && coreState === CORE_RUNNING_CPU) {
      Interpreter_RunOne()
    }
    while (coreState === CORE_RUNNING_CPU) {
      CoreTiming_Advance()
      if (coreState !== CORE_RUNNING_CPU) {
        break
      }
      if (jit_queue.length !== 0) {
        jit_compileQueue()
      }
      // Past it already, a whole slice runs, as in the interpreter.
      jit_limit =
        CoreTiming_GetTicks() > globalTicks ? Infinity : globalTicks
      jit_limitSlice()
      if (MayHavePrefix()) {
        jit_finishPrefix(R[REG_PC])
      }
      jit_run()
      if (CoreTiming_GetTicks() > globalTicks) {
        return
      }
    }
  }

  // The blocks that ran enough, all in one call of Function.
  function jit_compileQueue() {
    var queue = jit_queue
    var list = []
    var at
    var i
    jit_queue = []
    for (i = 0; i < queue.length; i++) {
      at = (queue[i] - RAM_START) >> 2
      if (
        jit_blockAt[at] <= -JIT_THRESHOLD &&
        jit_blockAt[at] > JIT_COUNTED
      ) {
        list.push(jit_newRegion(queue[i]))
      }
    }
    if (list.length !== 0) {
      jit_compile(list)
    }
  }

  function jit_newRegion(pc) {
    var region = {
      id: jit_regions.length,
      pc: pc,
      general: false, // follows the mode of the FPU
      stale: false,
      code: null,
      instructions: 0,
      func: null,
      stub: jit_makeStub(pc),
    }
    jit_regions.push(region)
    jit_funcs.push(region.stub)
    jit_blockAt[(pc - RAM_START) >> 2] = JIT_COUNTED - region.id
    return region
  }

  // Compiles the regions of the list, which grows with what they call. If it is
  // not possible they are left for the interpreter.
  function jit_compile(list) {
    var calls = {}
    var names = jit_names.slice()
    var values = jit_values.slice()
    var good = []
    var text = "return["
    var region
    var source
    var made
    var i
    jit_batch = list
    for (i = 0; i < list.length; i++) {
      region = list[i]
      source = jit_translate(region, calls)
      if (source === null) {
        // Starts with an instruction that is never compiled.
        jit_blockAt[(region.pc - RAM_START) >> 2] = JIT_NEVER
        jit_regions[region.id] = null
      } else {
        text += (good.length ? ",\n" : "") + source
        good.push(region)
      }
    }
    if (good.length === 0) {
      return
    }
    // The functions of the interpreter that they call.
    for (i in calls) {
      names.push("K" + i)
      values.push(int_func[i])
    }
    try {
      made = Function(names.join(","), text + "]").apply(null, values)
    } catch (e) {
      ERROR_LOG("JIT", "Function: %s", String(e))
      // A syntax error is a mistake of the compiler, and only of this region.
      jit_off = jit_off || !(e instanceof SyntaxError)
      for (i = 0; i < good.length; i++) {
        jit_blockAt[(good[i].pc - RAM_START) >> 2] = JIT_NEVER
        jit_funcs[good[i].id] = good[i].stub
        jit_regions[good[i].id] = null
      }
      return
    }
    for (i = 0; i < good.length; i++) {
      region = good[i]
      region.stale = false
      region.func = made[i]
      jit_funcs[region.id] = region.func
      jit_blockAt[(region.pc - RAM_START) >> 2] = region.id
      jit_addToPages(region)
    }
  }

  // The nodes of a region: basic blocks. The key of a node is its pc, and pc + 1
  // for the delay slot of a likely branch, which is a node by itself since it only
  // runs when the branch is taken.

  // How a node ends:
  var JIT_END_JUMP = 0 // goes on at .a
  var JIT_END_BRANCH = 1 // at .a if the condition is true, or else at .b
  var JIT_END_LEAVE = 2 // j or jal to code out of the region, jr, jalr
  var JIT_END_SYSCALL = 3 // at .a, or where .op (a jump) goes
  var JIT_END_STOP = 4 // the interpreter goes on, or another region
  var JIT_END_CALL = 5 // jal or jalr: goes on at .a if the call returns there

  function jit_newNode(key) {
    return {
      key: key,
      pc: key & ~1,
      ops: [],
      end: JIT_END_STOP,
      op: 0, // the branch
      opPC: 0,
      delay: null, // the instruction in its delay slot, or null
      likely: 0, // the cycles of the delay slot, when it is another node
      syscall: 0,
      a: 0,
      b: 0,
      toA: null, // the nodes, null if it leaves the region
      toB: null,
      words: 0, // read from memory
      preds: [],
      order: -1, // in reverse postorder
      idom: null,
      header: false, // of a loop
      loops: null, // by order: the loops where it is
      children: null, // of the dominator tree
      labeled: false,
      use: 0, // general registers, and the four special ones
      def: 0,
      use2: 0,
      def2: 0,
      modIn: 0, // may have changed since the start of the region
      modIn2: 0,
      modOut: 0,
      modOut2: 0,
      liveIn: 0,
      liveIn2: 0,
      pending: false, // a prefix that no instruction used
      cycles: 0, // of the longest way to the end of the region or a loop
      state: null, // jit_state at its end
    }
  }

  // Instructions that end a region, for the interpreter: what moves the pc or
  // looks at the clock, and what changes a prefix to an unknown value.
  function jit_isOdd(op) {
    switch (op >>> 26) {
      case 16: // cop0
      case 28: // mfic, mtic
        return true
      case 47: // cache: the one that invalidates instructions
        return ((op >>> 16) & 31) === 8
      case 18: // mtvc
        return ((op >>> 21) & 31) === 7 && (op & 0xff) >= 128 && (op & 0xff) < 131
      case 52: // vmtvc
        return ((op >>> 16) & 0x3ff) === 0x51 && (op & 0x7f) < 3
    }
    return false
  }

  // ctc1 to fcr31 may change the mode of the FPU.
  function jit_changesMode(op) {
    return op >>> 21 === 0x226 && ((op >>> 11) & 31) === 31
  }

  function jit_wasRun(pc) {
    var at = pc - RAM_START
    return at >>> 0 < g_MemorySize && jit_blockAt[at >> 2] !== 0
  }

  // Reads the instructions of a new node, to its end or to another node.
  function jit_scan(node, owner) {
    var pc = node.pc
    var op
    var next
    var kind
    var kindNext
    var link
    var top
    for (;;) {
      if (
        (pc - RAM_START) >>> 0 >= g_MemorySize - 8 ||
        (owner[pc] !== undefined && pc !== node.pc) ||
        node.ops.length >= JIT_MAX_NODE_OPS
      ) {
        node.end = JIT_END_JUMP
        node.a = pc
        break
      }
      op = HEAP32[pc >> 2]
      kind = int_kind[int_index(op)]
      if (kind === INT_KIND_NORMAL) {
        if (jit_isOdd(op)) {
          node.a = pc
          break
        }
        owner[pc] = node
        node.ops.push(op)
        pc += 4
        if (jit_changesMode(op)) {
          node.a = pc
          break
        }
        continue
      }
      node.a = pc
      top = op >>> 26
      if (kind === INT_KIND_END && top === 0 && (op & 63) === 12) {
        owner[pc] = node
        node.end = JIT_END_SYSCALL
        node.syscall = op
        node.a = pc + 4
        pc += 4
        break
      }
      if (kind !== INT_KIND_BRANCH) {
        break
      }
      next = HEAP32[(pc + 4) >> 2]
      kindNext = int_kind[int_index(next)]
      if (
        (top === 20 || top === 21) &&
        (op & 0xffff) === 1 &&
        (next & 0xfc00003f) === 0x0d
      ) {
        // beql or bnel over a break, the check of a division: drops both.
        owner[pc] = node
        owner[pc + 4] = node
        node.ops.push(0, 0)
        pc += 8
        continue
      }
      node.op = op
      node.opPC = pc
      if (
        kindNext === INT_KIND_END &&
        (next & 0xfc00003f) === 0x0c &&
        (top === 2 || top === 3 || (top === 0 && (op & 62) === 8))
      ) {
        // The usual form of a stub: jr ra with a syscall in the delay slot.
        node.end = JIT_END_SYSCALL
        node.syscall = next
      } else if (
        kindNext !== INT_KIND_NORMAL ||
        jit_isOdd(next) ||
        jit_changesMode(next)
      ) {
        break
      } else {
        node.delay = next
        jit_scanBranch(node, op, pc)
      }
      owner[pc] = node
      pc += 8
      break
    }
    node.words = (pc - node.pc) >> 2
  }

  // Sets the targets of a branch or jump with an ordinary delay slot.
  function jit_scanBranch(node, op, pc) {
    var top = op >>> 26
    var rs = (op >>> 21) & 31
    var rt = (op >>> 16) & 31
    var sure = false
    var taken = false
    node.end = JIT_END_BRANCH
    node.a = pc + 4 + ((op << 16) >> 14)
    node.b = pc + 8
    if (top === 0 || top === 3) {
      node.end = JIT_END_LEAVE
      return
    }
    if (top === 2) {
      node.end = JIT_END_JUMP
      node.a = ((pc & 0xf0000000) | ((op & 0x03ffffff) << 2)) >>> 0
      return
    }
    // The ones that are always or never taken.
    if (top === 4 || top === 20 || top === 5 || top === 21) {
      sure = rs === rt
      taken = (top & 1) === 0
    } else if (top === 6 || top === 22 || top === 7 || top === 23) {
      sure = rs === 0
      taken = (top & 1) === 0
    } else if (top === 1) {
      sure = rs === 0
      taken = (rt & 1) === 1
    }
    if (sure && taken) {
      node.end = JIT_END_JUMP
    } else if (sure && !jit_isLikely(op)) {
      node.end = JIT_END_JUMP
      node.a = node.b
    } else if (node.a === node.b && !jit_isLikely(op)) {
      node.end = JIT_END_JUMP
    }
  }

  function jit_isLikely(op) {
    var top = op >>> 26
    return (
      (top >= 20 && top <= 23) ||
      ((top === 1 || top === 17 || top === 18) && (op & (1 << 17)) !== 0)
    )
  }

  // A branch into the middle of a node cuts it in two.
  function jit_split(node, pc) {
    var second = jit_newNode(pc)
    var n = (pc - node.pc) >> 2
    second.ops = node.ops.slice(n)
    second.end = node.end
    second.op = node.op
    second.opPC = node.opPC
    second.delay = node.delay
    second.likely = node.likely
    second.syscall = node.syscall
    second.a = node.a
    second.b = node.b
    second.words = node.words - n
    node.ops.length = n
    node.end = JIT_END_JUMP
    node.op = 0
    node.delay = null
    node.a = pc
    node.words = n
    return second
  }

  // Finds the nodes that can be reached from entry and that have run. Returns
  // null if not even the first instruction can be compiled.
  function jit_collect(entry) {
    var nodes = {}
    var owner = {}
    var skip = {}
    var work = [entry]
    var first = 0
    var weight = 0
    var list = []
    var node
    var second
    var key
    var i
    while (
      first < work.length &&
      list.length < JIT_MAX_NODES &&
      weight < JIT_MAX_WEIGHT
    ) {
      key = work[first++]
      if (nodes[key] || skip[key]) {
        continue
      }
      node = owner[key]
      if (node !== undefined) {
        if (key - node.pc >= node.words * 4 || (key - node.pc) >> 2 > node.ops.length) {
          skip[key] = true
          continue
        }
        second = jit_split(node, key)
        for (i = 0; i < second.words; i++) {
          if (owner[key + i * 4] === node) {
            owner[key + i * 4] = second
          }
        }
        nodes[key] = second
        list.push(second)
        continue
      }
      node = jit_newNode(key)
      jit_scan(node, owner)
      if (node.end === JIT_END_STOP && node.ops.length === 0) {
        skip[key] = true
        continue
      }
      nodes[key] = node
      list.push(node)
      weight += node.ops.length + 2
      for (i = 0; i < node.ops.length; i++) {
        if ((int_info[int_index(node.ops[i])].flags & IS_VFPU) !== 0) {
          weight += 3
        }
      }
      if (node.end === JIT_END_BRANCH && jit_isLikely(node.op)) {
        // The delay slot is a node.
        second = jit_newNode(node.opPC + 5)
        second.ops.push(node.delay)
        second.end = JIT_END_JUMP
        second.a = node.a
        nodes[second.key] = second
        list.push(second)
        node.likely = int_cycles[int_index(node.delay)]
        node.delay = null
        node.a = second.key
        if (jit_wasRun(second.a)) {
          work.push(second.a)
        }
        if (jit_wasRun(node.b)) {
          work.push(node.b)
        }
      } else if (node.end === JIT_END_BRANCH) {
        if (jit_wasRun(node.a)) {
          work.push(node.a)
        }
        if (jit_wasRun(node.b)) {
          work.push(node.b)
        }
      } else if (node.end === JIT_END_JUMP) {
        if (node.op === 0 || jit_wasRun(node.a)) {
          work.push(node.a)
        }
      } else if (
        node.end === JIT_END_LEAVE &&
        (node.op >>> 26 === 3 || (node.op & 63) === 9) &&
        jit_wasRun(node.opPC + 8)
      ) {
        node.end = JIT_END_CALL
        node.a = node.opPC + 8
        work.push(node.a)
      }
    }
    if (list.length === 0) {
      return null
    }
    for (i = 0; i < list.length; i++) {
      node = list[i]
      jit_checkPending(node)
      if (
        node.end === JIT_END_JUMP ||
        node.end === JIT_END_BRANCH ||
        node.end === JIT_END_CALL
      ) {
        if (!node.pending) {
          node.toA = nodes[node.a] || null
          node.toB = node.end === JIT_END_BRANCH ? nodes[node.b] || null : null
        }
      }
    }
    return { entry: nodes[entry], list: list }
  }

  // Whether a node ends with a prefix that no instruction used. Then what follows
  // is for the interpreter.
  function jit_checkPending(node) {
    var pending = false
    var n = node.ops.length
    var i
    var op
    for (i = 0; i <= n; i++) {
      op = i < n ? node.ops[i] : node.delay
      if (op !== null) {
        if (op >>> 26 === 55 && ((op >>> 24) & 3) !== 3) {
          pending = true
        } else if ((int_info[int_index(op)].flags & OUT_EAT_PREFIX) !== 0) {
          pending = false
        } else if (op >>> 26 === 63 && op >>> 16 !== 0xffff) {
          pending = false
        }
      }
    }
    node.pending = pending
    if (pending && node.end === JIT_END_BRANCH && node.delay === null) {
      // A likely branch: the interpreter runs it too.
      node.end = JIT_END_STOP
      node.a = node.opPC
      node.words -= 2
    }
  }

  // Numbers the nodes in reverse postorder, finds the dominators and the loops.
  // A branch back to a node that does not dominate it can not be a loop: it
  // becomes an exit, and everything starts again.
  function jit_analyze(region) {
    var order
    var again
    var node
    var target
    var changed
    var idom
    var i
    var j
    var k
    do {
      again = false
      order = jit_order(region)
      order[0].idom = order[0]
      do {
        changed = false
        for (i = 1; i < order.length; i++) {
          node = order[i]
          idom = null
          for (j = 0; j < node.preds.length; j++) {
            if (node.preds[j].idom !== null) {
              idom =
                idom === null
                  ? node.preds[j]
                  : jit_intersect(idom, node.preds[j])
            }
          }
          if (node.idom !== idom) {
            node.idom = idom
            changed = true
          }
        }
      } while (changed)
      for (i = 0; i < order.length; i++) {
        node = order[i]
        for (k = 0; k < 2; k++) {
          target = k === 0 ? node.toA : node.toB
          if (
            target !== null &&
            target.order <= node.order &&
            jit_intersect(target, node) !== target
          ) {
            if (k === 0) {
              node.toA = null
            } else {
              node.toB = null
            }
            again = true
          }
        }
      }
    } while (again)
    region.order = order
    for (i = 0; i < order.length; i++) {
      node = order[i]
      for (j = 0; j < node.preds.length; j++) {
        if (node.preds[j].order >= node.order) {
          node.header = true
          jit_markLoop(node, node.preds[j])
        }
      }
    }
    for (i = 1; i < order.length; i++) {
      jit_place(order[i], order)
    }
  }

  function jit_order(region) {
    var post = []
    var stack = [region.entry]
    var node
    var i
    var list = region.list
    for (i = 0; i < list.length; i++) {
      list[i].order = -1
      list[i].idom = null
      list[i].preds = []
      list[i].header = false
      list[i].loops = {}
      list[i].children = []
      list[i].labeled = false
    }
    // -1 not seen, -2 its targets are being visited, -3 done
    while (stack.length !== 0) {
      node = stack[stack.length - 1]
      if (node.order === -1) {
        node.order = -2
        if (node.toA !== null && node.toA.order === -1) {
          stack.push(node.toA)
        }
        if (node.toB !== null && node.toB.order === -1) {
          stack.push(node.toB)
        }
      } else {
        stack.pop()
        if (node.order === -2) {
          node.order = -3
          post.push(node)
        }
      }
    }
    post.reverse()
    for (i = 0; i < post.length; i++) {
      post[i].order = i
    }
    for (i = 0; i < post.length; i++) {
      node = post[i]
      if (node.toA !== null) {
        node.toA.preds.push(node)
      }
      if (node.toB !== null && node.toB !== node.toA) {
        node.toB.preds.push(node)
      }
    }
    return post
  }

  function jit_intersect(a, b) {
    while (a !== b) {
      while (a.order > b.order) {
        a = a.idom
      }
      while (b.order > a.order) {
        b = b.idom
      }
    }
    return a
  }

  // The natural loop of a branch from node back to header.
  function jit_markLoop(header, node) {
    var stack = [node]
    var i
    header.loops[header.order] = true
    while (stack.length !== 0) {
      node = stack.pop()
      if (!node.loops[header.order]) {
        node.loops[header.order] = true
        for (i = 0; i < node.preds.length; i++) {
          stack.push(node.preds[i])
        }
      }
    }
  }

  // Where the code of a node goes: inside its dominator, or after the outermost
  // loop that it is not a part of. It needs a label if it can not go right where
  // the only branch to it is.
  function jit_place(node, order) {
    var parent = node.idom
    var forward = 0
    var i
    for (i = 0; i < node.preds.length; i++) {
      if (node.preds[i].order < node.order) {
        forward++
      }
    }
    node.labeled = forward > 1
    for (i = 0; i < node.order; i++) {
      if (parent.loops[i] && !node.loops[i]) {
        parent = order[i]
        node.labeled = true
        break
      }
    }
    parent.children.push(node)
  }

  // The registers that an instruction reads and writes, in jit_use and jit_def:
  // the general ones, and in jit_use2 and jit_def2 lo, hi, fpcond and the CC of
  // the VFPU.
  var JIT_LO = 1
  var JIT_HI = 2
  var JIT_FC = 4
  var JIT_CC = 8
  var jit_use = 0
  var jit_def = 0
  var jit_use2 = 0
  var jit_def2 = 0

  function jit_registers(op) {
    var info = int_info[int_index(op)]
    var flags = info.flags
    var flags2 = info.flags2
    var use = 0
    var def = 0
    var use2 = 0
    var def2 = 0
    var top = op >>> 26
    if ((flags & IN_RS) !== 0) {
      use |= 1 << ((op >>> 21) & 31)
    }
    if ((flags & IN_RT) !== 0) {
      use |= 1 << ((op >>> 16) & 31)
    }
    if ((flags & IS_CONDMOVE) !== 0) {
      use |= 1 << ((op >>> 11) & 31)
    }
    if ((flags & OUT_RT) !== 0) {
      def |= 1 << ((op >>> 16) & 31)
    }
    if ((flags & OUT_RD) !== 0) {
      def |= 1 << ((op >>> 11) & 31)
    }
    if ((flags & OUT_RA) !== 0) {
      def |= 1 << 31
    }
    if ((flags2 & IN_LO) !== 0) {
      use2 |= JIT_LO
    }
    if ((flags2 & IN_HI) !== 0) {
      use2 |= JIT_HI
    }
    if ((flags2 & OUT_LO) !== 0) {
      def2 |= JIT_LO
    }
    if ((flags2 & OUT_HI) !== 0) {
      def2 |= JIT_HI
    }
    if ((flags & IN_FPUFLAG) !== 0) {
      use2 |= JIT_FC
    }
    if ((flags & OUT_FPUFLAG) !== 0) {
      def2 |= JIT_FC
      if (top === 17 && !jit_changesMode(op) && ((op >>> 21) & 31) === 6) {
        def2 = 0
      }
    }
    if ((flags & IS_VFPU) !== 0) {
      if (top === 18 && (flags & IS_CONDBRANCH) === 0) {
        // mfvc and mtvc
        if ((op & 0xff) === 128 + VFPU_CTRL_CC) {
          if ((flags & OUT_RT) !== 0) {
            use2 |= JIT_CC
          } else {
            def2 |= JIT_CC
          }
        }
      } else if ((flags & OUT_VFPU_PREFIX) !== 0) {
        if ((op & 0x7f) === VFPU_CTRL_CC) {
          def2 |= JIT_CC
        }
      } else if ((flags & OUT_VFPU_CC) !== 0) {
        // vcmp changes some of its bits.
        use2 |= JIT_CC
        def2 |= JIT_CC
      } else if ((flags & IN_VFPU_CC) !== 0) {
        use2 |= JIT_CC
      }
    }
    jit_use = use & ~1
    jit_def = def & ~1
    jit_use2 = use2
    jit_def2 = def2
  }

  // What each node may leave changed, and what it needs from before.
  function jit_flow(region) {
    var order = region.order
    var changed
    var node
    var live
    var live2
    var i
    var j
    function add(op) {
      if (op !== null) {
        jit_registers(op)
        node.use |= jit_use & ~node.def
        node.def |= jit_def
        node.use2 |= jit_use2 & ~node.def2
        node.def2 |= jit_def2
      }
    }
    for (i = 0; i < order.length; i++) {
      node = order[i]
      for (j = 0; j < node.ops.length; j++) {
        add(node.ops[j])
      }
      if (node.op !== 0 && node.end !== JIT_END_STOP) {
        add(node.op)
      }
      add(node.delay)
      node.modOut = node.def
      node.modOut2 = node.def2
    }
    do {
      changed = false
      for (i = 0; i < order.length; i++) {
        node = order[i]
        for (j = 0; j < node.preds.length; j++) {
          // A call stores them all.
          if (node.preds[j].end !== JIT_END_CALL) {
            node.modIn |= node.preds[j].modOut
            node.modIn2 |= node.preds[j].modOut2
          }
        }
        if (
          (node.modIn & ~node.modOut) !== 0 ||
          (node.modIn2 & ~node.modOut2) !== 0
        ) {
          node.modOut |= node.modIn
          node.modOut2 |= node.modIn2
          changed = true
        }
      }
    } while (changed)
    do {
      changed = false
      for (i = order.length - 1; i >= 0; i--) {
        node = order[i]
        live = 0
        live2 = 0
        if (
          node.toA === null ||
          node.end === JIT_END_CALL ||
          (node.toB === null && node.end === JIT_END_BRANCH)
        ) {
          // An exit stores them. After a call they are read again.
          live = node.modOut
          live2 = node.modOut2
        }
        if (node.toA !== null && node.end !== JIT_END_CALL) {
          live |= node.toA.liveIn
          live2 |= node.toA.liveIn2
        }
        if (node.toB !== null) {
          live |= node.toB.liveIn
          live2 |= node.toB.liveIn2
        }
        live = node.use | (live & ~node.def)
        live2 = node.use2 | (live2 & ~node.def2)
        if (node.header) {
          // It checks downcount, and may leave there.
          live |= node.modIn
          live2 |= node.modIn2
        }
        if (live !== node.liveIn || live2 !== node.liveIn2) {
          node.liveIn = live
          node.liveIn2 = live2
          changed = true
        }
      }
    } while (changed)
  }

  // The cycles that may pass from the start of each node until the next check of
  // downcount: at the head of a loop, after a call, or out of the region.
  function jit_measure(order) {
    var node
    var longest
    var i
    for (i = order.length - 1; i >= 0; i--) {
      node = order[i]
      longest = 0
      if (
        node.toA !== null &&
        !node.toA.header &&
        node.end !== JIT_END_CALL
      ) {
        longest = node.toA.cycles
      }
      if (node.toB !== null && !node.toB.header) {
        longest = Math.max(longest, node.toB.cycles)
      }
      node.cycles = longest + jit_cycles(node)
    }
  }

  // Making the source. The pieces of it are joined at the end, without the loads
  // that nothing used.
  var jit_out = []
  var jit_modeChecks = [] // where they go in jit_out
  var jit_unused = {}
  var jit_temps = []
  var jit_region = null
  var jit_calls = null
  var jit_fast = true

  // What is known at the point where code is being added:
  //   c[r]: the value of a general register, or null
  //   b[r]: the variable with the address in it, ready to be used, or null
  //   k[r]: { text, regs }: the condition that made it 1 or 0, or null
  //   x[n]: the value of a float register, or null: 0-31 are those of the FPU, and
  //         32-159 those of the VFPU (V[n - 32]). dirty[n] if it is not stored.
  //   fc: the condition of the last c.cond.s, or null
  //   cc: the condition that is in bits 0, 4 and 5 of CC, or null
  //   hi: the product that hi is the high word of, or null
  //   s, t, d: the prefixes
  var jit_state = null

  function jit_newState() {
    var s = {
      c: [],
      b: [],
      k: [],
      x: [],
      dirty: [],
      fc: null,
      cc: null,
      hi: null,
      s: 0xe4,
      t: 0xe4,
      d: 0,
    }
    var i
    for (i = 0; i < 32; i++) {
      s.c.push(null)
      s.b.push(null)
      s.k.push(null)
    }
    s.c[0] = 0
    for (i = 0; i < 160; i++) {
      s.x.push(null)
      s.dirty.push(false)
    }
    return s
  }

  function jit_copyState(from) {
    var s = jit_newState()
    var i
    for (i = 0; i < 32; i++) {
      s.c[i] = from.c[i]
      s.b[i] = from.b[i]
      s.k[i] = from.k[i]
    }
    // The values are copied since a conversion in one branch is not done in the
    // other.
    for (i = 0; i < 160; i++) {
      if (from.x[i] !== null) {
        s.x[i] = jit_value(
          from.x[i].f,
          from.x[i].i,
          from.x[i].fPiece,
          from.x[i].iPiece
        )
      }
    }
    s.fc = from.fc
    s.cc = from.cc
    return s
  }

  function jit_emit(text) {
    jit_out.push(text)
  }

  // A place for a look at the mode of the FPU, if the region ends up needing it.
  function jit_emitMode() {
    jit_modeChecks.push(jit_out.length)
    jit_out.push("")
  }

  function jit_temp(letter) {
    var name = letter + jit_temps.length
    jit_temps.push(name)
    return name
  }

  // A load that is left out if nobody marks it as used.
  function jit_emitUnused(name, text) {
    jit_unused[jit_out.length] = name
    jit_out.push(name + "=" + text + ";")
    return jit_out.length - 1
  }

  // The value of a float register: f is an expression for the float and i for its
  // bits, null if it would have to be converted. They only use variables that
  // never change, so they can be used anywhere later. If the load that gives it
  // is not used so far, its piece is there.
  function jit_value(f, i, fPiece, iPiece) {
    return { f: f, i: i, fPiece: fPiece || 0, iPiece: iPiece || 0 }
  }

  function jit_literal(n) {
    return n < 0 ? "(" + n + ")" : String(n)
  }

  // A value that is always the same, from its bits.
  function jit_constant(bits) {
    var f
    i_s32[0] = bits
    f = i_f32[0]
    if (f !== f) {
      return jit_value(null, jit_literal(bits | 0))
    }
    return jit_value(
      f === Infinity
        ? "(1/0)"
        : f === -Infinity
          ? "(-1/0)"
          : f === 0 && 1 / f < 0
            ? "(-0)"
            : jit_literal(f),
      jit_literal(bits | 0)
    )
  }

  function jit_f(v) {
    var i
    if (v.f === null) {
      i = jit_i(v)
      v.f = jit_temp("t")
      jit_emit("I0[0]=" + i + ";" + v.f + "=F0[0];")
    } else if (v.fPiece !== 0) {
      delete jit_unused[v.fPiece]
      v.fPiece = 0
    }
    return v.f
  }

  function jit_i(v) {
    var f
    if (v.i === null) {
      f = jit_f(v)
      v.i = jit_temp("i")
      jit_emit("F0[0]=" + f + ";" + v.i + "=I0[0];")
    } else if (v.iPiece !== 0) {
      delete jit_unused[v.iPiece]
      v.iPiece = 0
    }
    return v.i
  }

  // Whether the float costs less than the bits.
  function jit_hasFloat(v) {
    return v.i === null || (v.f !== null && v.fPiece === 0 && v.iPiece !== 0)
  }

  function jit_newFloat(text) {
    var name = jit_temp("t")
    jit_emit(name + "=" + text + ";")
    return jit_value(name, null)
  }

  function jit_newBits(text) {
    var name = jit_temp("i")
    jit_emit(name + "=" + text + ";")
    return jit_value(null, name)
  }

  function jit_read(n) {
    var v = jit_state.x[n]
    var f
    var i
    if (v === null) {
      f = jit_temp("t")
      i = jit_temp("i")
      v = jit_value(
        f,
        i,
        jit_emitUnused(f, n < 32 ? "F[" + n + "]" : "V[" + (n - 32) + "]"),
        jit_emitUnused(i, n < 32 ? "FI[" + n + "]" : "VI[" + (n - 32) + "]")
      )
      jit_state.x[n] = v
    }
    return v
  }

  function jit_write(n, v) {
    jit_state.x[n] = v
    jit_state.dirty[n] = true
  }

  // Stores the float registers that changed, from first to last.
  function jit_flush(first, last) {
    var n
    for (n = first; n <= last; n++) {
      if (jit_state.dirty[n]) {
        jit_store(n)
      }
    }
  }

  function jit_store(n) {
    var v = jit_state.x[n]
    if (jit_hasFloat(v)) {
      jit_emit(
        (n < 32 ? "F[" + n : "V[" + (n - 32)) + "]=" + jit_f(v) + ";"
      )
    } else {
      jit_emit(
        (n < 32 ? "FI[" + n : "VI[" + (n - 32)) + "]=" + jit_i(v) + ";"
      )
    }
    jit_state.dirty[n] = false
  }

  // Forgets the variables of float registers: something else wrote them.
  function jit_forget(first, last) {
    var n
    for (n = first; n <= last; n++) {
      jit_state.x[n] = null
      jit_state.dirty[n] = false
    }
  }

  // A general register, as an operand.
  function jit_r(r) {
    var c = jit_state.c[r]
    return c === null ? "r" + r : jit_literal(c)
  }

  // Forgets what was known of a register that changes.
  function jit_changed(r) {
    var k
    var i
    jit_state.c[r] = null
    jit_state.b[r] = null
    jit_state.k[r] = null
    for (i = 1; i < 32; i++) {
      k = jit_state.k[i]
      if (k !== null && ((k.regs >>> r) & 1) !== 0) {
        jit_state.k[i] = null
      }
    }
  }

  function jit_set(r, text) {
    if (r !== 0) {
      jit_emit("r" + r + "=" + text + ";")
      jit_changed(r)
    }
  }

  function jit_setConstant(r, n) {
    if (r !== 0) {
      jit_emit("r" + r + "=" + n + ";")
      jit_changed(r)
      jit_state.c[r] = n
    }
  }

  // Sets to 1 or 0, and keeps the condition for a branch that looks at it.
  function jit_setCondition(r, text, regs) {
    if (r !== 0) {
      jit_set(r, text + "?1:0")
      if (((regs >>> r) & 1) === 0) {
        jit_state.k[r] = { text: text, regs: regs & ~1 }
      }
    }
  }

  function jit_move(rd, rs) {
    var c = jit_state.c[rs]
    var b = jit_state.b[rs]
    if (c !== null) {
      jit_setConstant(rd, c)
    } else if (rd !== rs && rd !== 0) {
      jit_set(rd, "r" + rs)
      jit_state.b[rd] = b
    }
  }

  // The place in the heap of rs + imm: a number, or an expression. The address
  // loses the bits of the mirrors, and the mirrors of VRAM are folded, once for
  // each value that a register has in a block.
  function jit_address(rs, imm) {
    var b
    if (jit_state.c[rs] !== null) {
      return Memory_Offset(jit_state.c[rs] + imm)
    }
    b = jit_state.b[rs]
    if (b === null) {
      b = jit_temp("b")
      jit_state.b[rs] = b
      jit_emit(b + "=r" + rs + "&268435455;")
      if (rs !== MIPS_REG_SP) {
        // 0x04200000 to 0x047fffff. The stack is never there.
        jit_emit(
          "if(" + b + "-69206016>>>0<6291456)" + b + "&=69206015;"
        )
      }
    }
    return imm === 0 ? b : imm < 0 ? b + imm : b + "+" + imm
  }

  function jit_index(rs, imm, shift) {
    var a = jit_address(rs, imm)
    if (typeof a === "number") {
      return String(a >> shift)
    }
    return shift === 0 ? a : a + ">>" + shift
  }

  // Without fast memory, the full address for the functions that check it.
  function jit_fullAddress(rs, imm) {
    return jit_state.c[rs] !== null
      ? String((jit_state.c[rs] + imm) | 0)
      : "r" + rs + (imm < 0 ? imm : "+" + imm) + "|0"
  }

  // Loads and stores by their opcode, 32 to 43.
  function jit_load(top, rs, imm) {
    var a
    if (!jit_fast) {
      a = jit_fullAddress(rs, imm)
      switch (top) {
        case 32:
          return "SR8(" + a + ")<<24>>24"
        case 33:
          return "SR16(" + a + ")<<16>>16"
        case 36:
          return "SR8(" + a + ")"
        case 37:
          return "SR16(" + a + ")"
      }
      return "SR32(" + a + ")"
    }
    switch (top) {
      case 32:
        return "H8[" + jit_index(rs, imm, 0) + "]|0"
      case 33:
        return "H16[" + jit_index(rs, imm, 1) + "]|0"
      case 36:
        return "HU8[" + jit_index(rs, imm, 0) + "]|0"
      case 37:
        return "HU16[" + jit_index(rs, imm, 1) + "]|0"
    }
    return "H32[" + jit_index(rs, imm, 2) + "]|0"
  }

  function jit_storeWord(top, rs, imm, text) {
    if (!jit_fast) {
      jit_emit(
        (top === 40 ? "SW8(" : top === 41 ? "SW16(" : "SW32(") +
          jit_fullAddress(rs, imm) +
          "," +
          text +
          ");"
      )
      return
    }
    jit_emit(
      (top === 40
        ? "HU8[" + jit_index(rs, imm, 0)
        : top === 41
          ? "HU16[" + jit_index(rs, imm, 1)
          : "H32[" + jit_index(rs, imm, 2)) +
        "]=" +
        text +
        ";"
    )
  }

  // A float register from memory.
  function jit_loadFloat(n, rs, imm) {
    var index
    var f
    var i
    if (!jit_fast) {
      jit_write(n, jit_newBits(jit_load(35, rs, imm)))
      return
    }
    index = jit_index(rs, imm, 2)
    f = jit_temp("t")
    i = jit_temp("i")
    jit_write(
      n,
      jit_value(
        f,
        i,
        jit_emitUnused(f, "+HF32[" + index + "]"),
        jit_emitUnused(i, "H32[" + index + "]|0")
      )
    )
  }

  function jit_storeFloat(n, rs, imm) {
    var v = jit_read(n)
    var text
    if (jit_fast && jit_hasFloat(v)) {
      text = jit_f(v)
      jit_emit("HF32[" + jit_index(rs, imm, 2) + "]=" + text + ";")
    } else {
      jit_storeWord(43, rs, imm, jit_i(v))
    }
  }

  // Calls the function of the interpreter, with what it reads stored before and
  // what it changes loaded after.
  function jit_fallback(op) {
    var index = int_index(op)
    var flags = int_info[index].flags
    var i
    var use
    var use2
    var def
    var def2
    jit_registers(op)
    use = jit_use
    use2 = jit_use2
    def = jit_def
    def2 = jit_def2
    if (((use2 | def2) & (JIT_LO | JIT_HI)) !== 0) {
      jit_finishHi()
    }
    if ((flags & IS_VFPU) !== 0) {
      jit_flush(32, 159)
      // The others leave the prefix for the next one, and do not look at it.
      if ((flags & OUT_EAT_PREFIX) !== 0) {
        jit_storePrefixes()
        jit_eatPrefixes()
      }
    } else if ((flags & IS_FPU) !== 0) {
      jit_flush(0, 31)
    }
    jit_storeRegisters(use, use2)
    jit_calls[index] = true
    jit_emit("K" + index + "(" + op + ");")
    for (i = 1; i < 32; i++) {
      if (((def >>> i) & 1) !== 0) {
        jit_set(i, "R[" + i + "]")
      }
    }
    if ((def2 & JIT_LO) !== 0) {
      jit_emit("lo=R[33];")
    }
    if ((def2 & JIT_HI) !== 0) {
      jit_emit("hi=R[34];")
    }
    if ((def2 & JIT_FC) !== 0) {
      jit_emit("fc=R[36];")
      jit_state.fc = null
    }
    if ((def2 & JIT_CC) !== 0) {
      jit_emit("cc=C[3];")
      jit_state.cc = null
    }
    if ((flags & IS_VFPU) !== 0) {
      jit_forget(32, 159)
    } else if ((flags & IS_FPU) !== 0) {
      jit_forget(0, 31)
    }
  }

  // The prefixes that are not the default, for the interpreter.
  function jit_storePrefixes() {
    if (jit_state.s !== 0xe4) {
      jit_emit("C[0]=" + jit_state.s + ";")
    }
    if (jit_state.t !== 0xe4) {
      jit_emit("C[1]=" + jit_state.t + ";")
    }
    if (jit_state.d !== 0) {
      jit_emit("C[2]=" + jit_state.d + ";")
    }
  }

  function jit_storeRegisters(mask, mask2) {
    var i
    for (i = 1; i < 32; i++) {
      if (((mask >>> i) & 1) !== 0) {
        jit_emit(
          "R[" +
            i +
            "]=" +
            (jit_state === null || jit_state.c[i] === null
              ? "r" + i
              : jit_state.c[i]) +
            ";"
        )
      }
    }
    if ((mask2 & JIT_LO) !== 0) {
      jit_emit("R[33]=lo;")
    }
    if ((mask2 & JIT_HI) !== 0) {
      jit_emit("R[34]=hi;")
    }
    if ((mask2 & JIT_FC) !== 0) {
      jit_emit("R[36]=fc;")
    }
    if ((mask2 & JIT_CC) !== 0) {
      jit_emit("C[3]=cc;")
    }
  }

  // The high word of a product is only worked out if something needs it before it
  // changes again. See int_mulhi.
  function jit_product(op, unsigned) {
    var a = jit_temp("i")
    var b = jit_temp("i")
    var lo = jit_temp("i")
    jit_emit(
      a +
        "=" +
        jit_r((op >>> 21) & 31) +
        ";" +
        b +
        "=" +
        jit_r((op >>> 16) & 31) +
        ";" +
        lo +
        "=im(" +
        a +
        "," +
        b +
        ");"
    )
    if (unsigned) {
      a = "(" + a + ">>>0)"
      b = "(" + b + ">>>0)"
    }
    return {
      lo: lo,
      hi:
        "fl((" + a + "*" + b + "-(" + lo + ">>>0))/4294967296+.5)",
    }
  }

  function jit_finishHi() {
    if (jit_state.hi !== null) {
      jit_emit("hi=" + jit_state.hi + "|0;")
      jit_state.hi = null
    }
  }

  // One instruction, that is not a branch.
  function jit_op(op) {
    var top = op >>> 26
    var rs = (op >>> 21) & 31
    var rt = (op >>> 16) & 31
    var imm = (op << 16) >> 16
    var a
    var b
    var c
    switch (top) {
      case 0:
        jit_opSpecial(op, rs, rt, (op >>> 11) & 31, (op >>> 6) & 31)
        return
      case 8: // addi
      case 9: // addiu
        if (jit_state.c[rs] !== null) {
          jit_setConstant(rt, (jit_state.c[rs] + imm) | 0)
        } else if (imm === 0) {
          jit_move(rt, rs)
        } else {
          jit_set(rt, "r" + rs + (imm < 0 ? imm : "+" + imm) + "|0")
        }
        return
      case 10: // slti
        jit_setCondition(rt, jit_r(rs) + "<" + jit_literal(imm), 1 << rs)
        return
      case 11: // sltiu
        if (imm === 1) {
          jit_setCondition(rt, jit_r(rs) + "===0", 1 << rs)
        } else {
          jit_setCondition(rt, jit_r(rs) + ">>>0<" + (imm >>> 0), 1 << rs)
        }
        return
      case 12: // andi
        jit_set(rt, jit_r(rs) + "&" + (op & 0xffff))
        return
      case 13: // ori
        if (jit_state.c[rs] !== null) {
          jit_setConstant(rt, jit_state.c[rs] | (op & 0xffff))
        } else {
          jit_set(rt, jit_r(rs) + "|" + (op & 0xffff))
        }
        return
      case 14: // xori
        jit_set(rt, jit_r(rs) + "^" + (op & 0xffff))
        return
      case 15: // lui
        jit_setConstant(rt, op << 16)
        return
      case 17:
        jit_opCop1(op, rs, rt)
        return
      case 31:
        jit_opSpecial3(op, rs, rt)
        return
      case 32: // lb
      case 33: // lh
      case 35: // lw
      case 36: // lbu
      case 37: // lhu
        if (rt !== 0) {
          jit_set(rt, jit_load(top, rs, imm))
        }
        return
      case 34: // lwl
      case 38: // lwr
        if (rt !== 0) {
          a = jit_temp("i")
          b = jit_temp("i")
          c = jit_wordAt(rs, imm, a, b)
          jit_set(
            rt,
            top === 34
              ? jit_r(rt) + "&16777215>>>" + b + "|" + c + "<<24-" + b
              : jit_r(rt) + "&-256<<24-" + b + "|" + c + ">>>" + b
          )
        }
        return
      case 40: // sb
      case 41: // sh
      case 43: // sw
        jit_storeWord(top, rs, imm, jit_r(rt))
        return
      case 42: // swl
      case 46: // swr
        if (!jit_fast) {
          jit_fallback(op)
          return
        }
        a = jit_temp("i")
        b = jit_temp("i")
        c = jit_wordAt(rs, imm, a, b)
        jit_emit(
          c +
            "=" +
            (top === 42
              ? jit_r(rt) + ">>>24-" + b + "|" + c + "&-256<<" + b
              : jit_r(rt) + "<<" + b + "|" + c + "&16777215>>>24-" + b) +
            ";"
        )
        return
      case 47: // cache
        return
      case 48: // ll
        if (rt !== 0) {
          jit_set(rt, jit_load(35, rs, imm))
        }
        jit_emit("R[37]=1;")
        return
      case 49: // lwc1
        jit_loadFloat(rt, rs, imm)
        return
      case 56: // sc
        if (jit_fast) {
          a = jit_index(rs, imm, 2)
          jit_emit("if(R[37]!==0)H32[" + a + "]=" + jit_r(rt) + ";")
        } else {
          a = jit_fullAddress(rs, imm)
          jit_emit("if(R[37]!==0)SW32(" + a + "," + jit_r(rt) + ");")
        }
        jit_set(rt, "R[37]!==0?1:0")
        return
      case 57: // swc1
        jit_storeFloat(rt, rs, imm)
        return
    }
    if ((int_info[int_index(op)].flags & IS_VFPU) !== 0) {
      jit_vfpu(op, top, rs, rt, imm)
      return
    }
    jit_fallback(op)
  }

  // The aligned word of an address that may not be, for lwl and the others. The
  // variable a gets the address and b the bits to shift.
  function jit_wordAt(rs, imm, a, b) {
    jit_emit(
      a +
        "=" +
        (jit_fast ? jit_address(rs, imm) : jit_fullAddress(rs, imm)) +
        ";" +
        b +
        "=(" +
        a +
        "&3)<<3;"
    )
    return jit_fast ? "H32[" + a + ">>2]" : "SR32(" + a + "&-4)"
  }

  function jit_opSpecial(op, rs, rt, rd, sa) {
    var c = jit_state.c
    var a
    var b
    switch (op & 63) {
      case 0: // sll
        if (rd === 0) {
          return
        }
        if (c[rt] !== null) {
          jit_setConstant(rd, c[rt] << sa)
        } else if (sa === 0) {
          jit_move(rd, rt)
        } else {
          jit_set(rd, "r" + rt + "<<" + sa)
        }
        return
      case 2: // srl, rotr
        a = jit_r(rt)
        if (sa === 0) {
          jit_move(rd, rt)
        } else if ((rs & 1) !== 0) {
          jit_set(rd, a + ">>>" + sa + "|" + a + "<<" + (32 - sa))
        } else {
          jit_set(rd, a + ">>>" + sa)
        }
        return
      case 3: // sra
        jit_set(rd, jit_r(rt) + ">>" + sa)
        return
      case 4: // sllv
        jit_set(rd, jit_r(rt) + "<<" + jit_r(rs))
        return
      case 6: // srlv, rotrv
        a = jit_r(rt)
        b = jit_r(rs)
        if ((sa & 1) !== 0) {
          jit_set(rd, a + ">>>" + b + "|" + a + "<<(-" + b + "&31)")
        } else {
          jit_set(rd, a + ">>>" + b + "|0")
        }
        return
      case 7: // srav
        jit_set(rd, jit_r(rt) + ">>" + jit_r(rs))
        return
      case 10: // movz
        jit_set(rd, jit_r(rt) + "===0?" + jit_r(rs) + ":" + jit_r(rd))
        return
      case 11: // movn
        jit_set(rd, jit_r(rt) + "!==0?" + jit_r(rs) + ":" + jit_r(rd))
        return
      case 15: // sync
        return
      case 16: // mfhi
        jit_finishHi()
        jit_set(rd, "hi")
        return
      case 17: // mthi
        jit_state.hi = null
        jit_emit("hi=" + jit_r(rs) + ";")
        return
      case 18: // mflo
        jit_set(rd, "lo")
        return
      case 19: // mtlo
        jit_emit("lo=" + jit_r(rs) + ";")
        return
      case 22: // clz
        jit_set(rd, "cz(" + jit_r(rs) + ")")
        return
      case 23: // clo
        jit_set(rd, "cz(~" + jit_r(rs) + ")")
        return
      case 24: // mult
      case 25: // multu
        a = jit_product(op, (op & 1) !== 0)
        jit_emit("lo=" + a.lo + ";")
        jit_state.hi = a.hi
        return
      case 26: // div
        a = jit_r(rs)
        b = jit_r(rt)
        jit_state.hi = null
        jit_emit(
          "if(" +
            b +
            "!==0){lo=" +
            a +
            "/" +
            b +
            "|0;hi=" +
            a +
            "%" +
            b +
            "|0}else{lo=" +
            a +
            "<0?1:-1;hi=" +
            a +
            "}"
        )
        return
      case 27: // divu
        a = jit_r(rs)
        b = jit_r(rt)
        jit_state.hi = null
        jit_emit(
          "if(" +
            b +
            "!==0){lo=(" +
            a +
            ">>>0)/(" +
            b +
            ">>>0)|0;hi=(" +
            a +
            ">>>0)%(" +
            b +
            ">>>0)|0}else{lo=" +
            a +
            ">>>0<=65535?65535:-1;hi=" +
            a +
            "}"
        )
        return
      case 28: // madd
      case 29: // maddu
        jit_finishHi()
        a = jit_product(op, (op & 1) !== 0)
        b = jit_temp("t")
        jit_emit(
          b +
            "=(lo>>>0)+(" +
            a.lo +
            ">>>0);hi=hi+" +
            a.hi +
            "+(" +
            b +
            ">=4294967296?1:0)|0;lo=" +
            b +
            "|0;"
        )
        return
      case 46: // msub
      case 47: // msubu
        jit_finishHi()
        a = jit_product(op, (op & 1) !== 0)
        jit_emit(
          "hi=hi-" +
            a.hi +
            "-(lo>>>0<" +
            a.lo +
            ">>>0?1:0)|0;lo=lo-" +
            a.lo +
            "|0;"
        )
        return
      case 32: // add
      case 33: // addu
        if (c[rs] !== null && c[rt] !== null) {
          jit_setConstant(rd, (c[rs] + c[rt]) | 0)
        } else if (c[rt] === 0) {
          jit_move(rd, rs)
        } else if (c[rs] === 0) {
          jit_move(rd, rt)
        } else {
          jit_set(rd, jit_r(rs) + "+" + jit_r(rt) + "|0")
        }
        return
      case 34: // sub
      case 35: // subu
        jit_set(rd, jit_r(rs) + "-" + jit_r(rt) + "|0")
        return
      case 36: // and
        jit_set(rd, jit_r(rs) + "&" + jit_r(rt))
        return
      case 37: // or
        if (c[rt] === 0) {
          jit_move(rd, rs)
        } else if (c[rs] === 0) {
          jit_move(rd, rt)
        } else {
          jit_set(rd, jit_r(rs) + "|" + jit_r(rt))
        }
        return
      case 38: // xor
        jit_set(rd, jit_r(rs) + "^" + jit_r(rt))
        return
      case 39: // nor
        jit_set(rd, "~(" + jit_r(rs) + "|" + jit_r(rt) + ")")
        return
      case 42: // slt
        jit_setCondition(
          rd,
          jit_r(rs) + "<" + jit_r(rt),
          (1 << rs) | (1 << rt)
        )
        return
      case 43: // sltu
        if (rs === 0) {
          jit_setCondition(rd, jit_r(rt) + "!==0", 1 << rt)
        } else {
          jit_setCondition(
            rd,
            jit_r(rs) + ">>>0<" + jit_r(rt) + ">>>0",
            (1 << rs) | (1 << rt)
          )
        }
        return
      case 44: // max
        jit_set(
          rd,
          jit_r(rs) + ">" + jit_r(rt) + "?" + jit_r(rs) + ":" + jit_r(rt)
        )
        return
      case 45: // min
        jit_set(
          rd,
          jit_r(rs) + "<" + jit_r(rt) + "?" + jit_r(rs) + ":" + jit_r(rt)
        )
        return
    }
    jit_fallback(op)
  }

  function jit_opSpecial3(op, rs, rt) {
    var rd = (op >>> 11) & 31
    var sa = (op >>> 6) & 31
    var mask = -1 >>> (31 - rd)
    var x
    switch (op & 63) {
      case 0: // ext
        jit_set(
          rt,
          (sa === 0 ? jit_r(rs) : jit_r(rs) + ">>>" + sa) + "&" + (mask | 0)
        )
        return
      case 4: // ins
        mask = mask >>> sa
        jit_set(
          rt,
          jit_r(rt) +
            "&" +
            ~(mask << sa) +
            "|(" +
            jit_r(rs) +
            "&" +
            (mask | 0) +
            ")<<" +
            sa
        )
        return
      case 24:
        return
      case 32:
        x = jit_r(rt)
        if ((sa & 0x10) !== 0) {
          if ((sa & 4) !== 0) {
            break // bitrev
          }
          // seh, seb
          jit_set(rd, (sa & 8) !== 0 ? x + "<<16>>16" : x + "<<24>>24")
          return
        }
        if (rd === 0) {
          return
        }
        jit_set(rd, x + ">>>8&16711935|(" + x + "&16711935)<<8") // wsbh
        if ((sa & 1) !== 0) {
          jit_set(rd, "r" + rd + ">>>16|r" + rd + "<<16") // wsbw
        }
        return
    }
    jit_fallback(op)
  }

  // From a float to an int32: past the limits it is the limit, and NaN is the
  // largest. x is a variable.
  function jit_saturate(x) {
    return (
      x +
      "<2147483648?" +
      x +
      ">-2147483648?" +
      x +
      "|0:-2147483648:2147483647"
    )
  }

  // Half to the even one.
  function jit_roundEven(x) {
    var t = jit_temp("t")
    var u = jit_temp("t")
    jit_emit(
      t +
        "=fl(" +
        x +
        ");" +
        u +
        "=" +
        x +
        "-" +
        t +
        ";if(" +
        u +
        ">.5||" +
        u +
        "===.5&&" +
        t +
        "%2!==0)" +
        t +
        "=" +
        t +
        "+1;"
    )
    return t
  }

  function jit_opCop1(op, rs, rt) {
    var fs = (op >>> 11) & 31
    var fd = (op >>> 6) & 31
    var v
    var a
    var b
    switch (rs) {
      case 0: // mfc1
        if (rt !== 0) {
          jit_set(rt, jit_i(jit_read(fs)))
        }
        return
      case 2: // cfc1
        if (rt === 0) {
          return
        }
        if (fs === 31) {
          jit_emit("R[35]=R[35]&-8388609|fc<<23;")
          jit_set(rt, "R[35]")
        } else {
          jit_setConstant(rt, fs === 0 ? FCR0_VALUE : 0)
        }
        return
      case 4: // mtc1
        jit_write(
          fs,
          jit_state.c[rt] !== null
            ? jit_constant(jit_state.c[rt])
            : jit_newBits("r" + rt)
        )
        return
      case 6: // ctc1
        if (fs === 31) {
          jit_emit(
            "R[35]=" +
              jit_r(rt) +
              "&25296895;fc=" +
              jit_r(rt) +
              ">>>23&1;"
          )
          jit_state.fc = null
        }
        return
      case 16:
        break
      case 20: // cvt.s.w
        if (jit_region.general) {
          jit_fallback(op)
          return
        }
        jit_region.float = true
        jit_write(fd, jit_newFloat("fr(" + jit_i(jit_read(fs)) + ")"))
        return
      default:
        jit_fallback(op)
        return
    }
    switch (op & 63) {
      case 0: // add.s
      case 1: // sub.s
      case 2: // mul.s
      case 3: // div.s
      case 4: // sqrt.s
      case 36: // cvt.w.s
        if (jit_region.general) {
          jit_fallback(op)
          return
        }
        jit_region.float = true
        break
    }
    switch (op & 63) {
      case 0:
        a = jit_f(jit_read(fs))
        b = jit_f(jit_read(rt))
        jit_write(fd, jit_newFloat("fr(" + a + "+" + b + ")"))
        return
      case 1:
        a = jit_f(jit_read(fs))
        b = jit_f(jit_read(rt))
        jit_write(fd, jit_newFloat("fr(" + a + "-" + b + ")"))
        return
      case 2:
        a = jit_f(jit_read(fs))
        b = jit_f(jit_read(rt))
        v = jit_newFloat("fr(" + a + "*" + b + ")")
        jit_checkNaN(v)
        jit_write(fd, v)
        return
      case 3:
        a = jit_f(jit_read(fs))
        b = jit_f(jit_read(rt))
        v = jit_newFloat("fr(" + a + "/" + b + ")")
        jit_checkNaN(v)
        jit_emit(
          "if(" + b + "===0||(R[35]&32768)!==0)DIV0(" + a + "," + b + ");"
        )
        jit_write(fd, v)
        return
      case 4:
        v = jit_newFloat("fr(sq(" + jit_f(jit_read(fs)) + "))")
        jit_checkNaN(v)
        jit_write(fd, v)
        return
      case 5: // abs.s
        jit_write(fd, jit_abs(jit_read(fs)))
        return
      case 6: // mov.s
        jit_write(fd, jit_read(fs))
        return
      case 7: // neg.s
        jit_write(fd, jit_negate(jit_read(fs)))
        return
      case 12: // round.w.s
      case 36: // cvt.w.s
        a = jit_roundEven(jit_f(jit_read(fs)))
        jit_write(fd, jit_newBits(jit_saturate(a)))
        return
      case 13: // trunc.w.s
        a = jit_f(jit_read(fs))
        jit_write(fd, jit_newBits(jit_saturate(a)))
        return
      case 14: // ceil.w.s
      case 15: // floor.w.s
        a = jit_temp("t")
        b = jit_f(jit_read(fs))
        jit_emit(a + "=" + ((op & 1) !== 0 ? "fl(" : "ce(") + b + ");")
        jit_write(fd, jit_newBits(jit_saturate(a)))
        return
    }
    if ((op & 63) >= 48) {
      jit_compare(op, fs, rt)
      return
    }
    jit_fallback(op)
  }

  // A new NaN is positive in the PSP and in ARM, and negative in x86. A float that
  // is a NaN is then changed for the one of JavaScript.
  // JS: PPSSPP does the same for mul.s, sqrt.s and nothing else.
  var jit_nanIsNegative = (function (zero) {
    i_f32[0] = zero / zero
    return i_s32[0] < 0
  })(0)

  function jit_checkNaN(v) {
    if (jit_nanIsNegative) {
      jit_emit("if(" + v.f + "!==" + v.f + "){I0[0]=2143289344;" + v.f + "=F0[0]}")
    }
  }

  function jit_abs(v) {
    return jit_value(
      v.f === null ? null : "ab(" + v.f + ")",
      v.i === null ? null : "(" + v.i + "&2147483647)",
      v.fPiece,
      v.iPiece
    )
  }

  function jit_negate(v) {
    return jit_value(
      v.f === null ? null : "(-" + v.f + ")",
      v.i === null ? null : "(" + v.i + "^-2147483648)",
      v.fPiece,
      v.iPiece
    )
  }

  // c.cond.s
  function jit_compare(op, fs, ft) {
    var a
    var b
    var text
    jit_state.fc = null
    if ((op & 7) === 0) {
      jit_emit("fc=0;")
      return
    }
    a = jit_f(jit_read(fs))
    b = jit_f(jit_read(ft))
    switch (op & 7) {
      case 1: // un
        text = "(" + a + "!==" + a + "||" + b + "!==" + b + ")"
        break
      case 2: // eq
        text = a + "===" + b
        break
      case 3: // ueq
        text = "!(" + a + "<" + b + "||" + a + ">" + b + ")"
        break
      case 4: // olt
        text = a + "<" + b
        break
      case 5: // ult
        text = "!(" + a + ">=" + b + ")"
        break
      case 6: // ole
        text = a + "<=" + b
        break
      case 7: // ule
        text = "!(" + a + ">" + b + ")"
        break
    }
    jit_emit("fc=" + text + "?1:0;")
    jit_state.fc = text
  }

  // The condition of a branch: { yes, no }, two expressions. The general registers
  // that they use are left in jit_use.
  function jit_condition(op) {
    var top = op >>> 26
    var rs = (op >>> 21) & 31
    var rt = (op >>> 16) & 31
    var a
    var b
    var k
    var flip = false
    jit_use = (1 << rs) & ~1
    if (top === 17 || top === 18) {
      // bc1f, bc1t; bvf, bvt
      jit_use = 0
      if (top === 17) {
        a = jit_state.fc === null ? "fc!==0" : jit_state.fc
      } else {
        b = (op >>> 18) & 7
        a =
          jit_state.cc !== null && (b === 0 || b === 4 || b === 5)
            ? jit_state.cc
            : "(cc&" + (1 << b) + ")!==0"
      }
      flip = (rt & 1) === 0
      b = "!(" + a + ")"
    } else {
      a = jit_r(rs)
      switch (top) {
        case 4:
        case 5:
        case 20:
        case 21:
          if (jit_state.c[rs] === 0) {
            rs = rt
            rt = 0
          }
          if (jit_state.c[rt] === 0 && jit_state.k[rs] !== null) {
            k = jit_state.k[rs]
            jit_use = k.regs
            a = k.text
            b = "!(" + a + ")"
            flip = (top & 1) === 0
          } else {
            jit_use = ((1 << rs) | (1 << rt)) & ~1
            a = jit_r(rs)
            b = a + "!==" + jit_r(rt)
            a = a + "===" + jit_r(rt)
            flip = (top & 1) === 1
          }
          break
        case 6:
        case 22:
          b = a + ">0"
          a = a + "<=0"
          break
        case 7:
        case 23:
          b = a + "<=0"
          a = a + ">0"
          break
        default:
          // bltz, bgez
          b = a + ">=0"
          a = a + "<0"
          flip = (rt & 1) === 1
      }
    }
    return flip ? { yes: b, no: a } : { yes: a, no: b }
  }

  // The code that leaves the region from the end of a node. target is an
  // expression.
  function jit_exit(node, target) {
    jit_storeRegisters(node.modOut, node.modOut2)
    if (node.pending) {
      jit_storePrefixes()
      jit_emit("D[0]=d;return PFX(" + target + ")")
    } else if (node.end === JIT_END_STOP || target === "r31&-4") {
      jit_emit("D[0]=d;return " + target)
    } else {
      jit_emit("D[0]=d;return " + jit_callTo(target))
    }
  }

  // A call to the region of a target: right to its function if there is one.
  function jit_callTo(target) {
    var v = 0
    var at = Number(target) - RAM_START // NaN if it is not a constant
    if (at >= 0 && at < g_MemorySize) {
      v = jit_blockAt[at >> 2]
      if (v <= JIT_STALE) {
        v = JIT_STALE - v
      } else if (v > JIT_NEVER && v < JIT_COUNTED) {
        v = JIT_COUNTED - v // in this same batch
      } else if (v <= -JIT_WARM && v > JIT_COUNTED) {
        // It is going to be: a direct call is much faster if the function is
        // there from the start.
        v = jit_newRegion(Number(target))
        jit_batch.push(v)
        v = v.id
      }
      if (v > 0) {
        return "(n<" + JIT_MAX_DEPTH + "?G[" + v + "](n+1|0):" + target + ")"
      }
    }
    return "J(" + target + ",n)"
  }

  // Calls a function, and goes on after it if that is where it returns to. It
  // may also stop halfway: at an event, at code that is not compiled, or because
  // another thread goes on.
  function jit_callNode(node, target) {
    var to = node.toA
    var names = ["lo=R[33];", "hi=R[34];", "fc=R[36];", "cc=C[3];"]
    var i
    jit_storeRegisters(node.modOut, node.modOut2)
    jit_emit("D[0]=d;p=" + jit_callTo(target) + ";if(p!==" + node.a)
    // It may have changed the mode of the FPU: filled in later.
    jit_emitMode()
    jit_emit(")return p;d=D[0];")
    if (!to.header) {
      jit_emit("if(d<" + to.cycles + ")return END(" + to.pc + ");")
    }
    for (i = 1; i < 32; i++) {
      if (((to.liveIn >>> i) & 1) !== 0) {
        jit_emit("r" + i + "=R[" + i + "];")
      }
    }
    for (i = 0; i < 4; i++) {
      if (((to.liveIn2 >> i) & 1) !== 0) {
        jit_emit(names[i])
      }
    }
    jit_state = jit_newState()
    node.state = jit_state
    jit_goto(node, to, node.a)
  }

  // Goes from the end of a node to another one, or to the pc of an exit.
  function jit_goto(node, to, key) {
    if (to === null) {
      // The delay slot of a likely branch is always in the region.
      jit_exit(node, String(key))
    } else if (to.order <= node.order) {
      jit_emit("continue L" + to.order)
    } else if (to.labeled) {
      jit_emit("break B" + to.order)
    } else {
      jit_tree(to)
    }
  }

  function jit_isShort(node, to) {
    return to === null || to.order <= node.order || to.labeled
  }

  // The cycles of the instructions of a node, with its branch.
  function jit_cycles(node) {
    var cycles = 0
    var i
    for (i = 0; i < node.ops.length; i++) {
      cycles += int_cycles[int_index(node.ops[i])]
    }
    if (node.op !== 0 && node.end !== JIT_END_STOP) {
      // The likely ones pay their delay slot also when they skip it.
      cycles += int_cycles[int_index(node.op)] + node.likely
    }
    if (node.delay !== null) {
      cycles += int_cycles[int_index(node.delay)]
    }
    return (node.key & 1) !== 0 ? 0 : cycles
  }

  function jit_ops(node) {
    var ops = node.ops
    var i
    var op
    var next
    var low
    for (i = 0; i < ops.length; i++) {
      op = ops[i]
      if (op === 0) {
        continue
      }
      next = i + 1 < ops.length ? ops[i + 1] : 0
      // lwl and lwr, or swl and swr, of the same word that is not aligned.
      if (
        jit_fast &&
        ((op ^ next) & 0xffff0000) === 0x10000000 &&
        (op >>> 26 === 34 ||
          op >>> 26 === 38 ||
          op >>> 26 === 42 ||
          op >>> 26 === 46)
      ) {
        low = op >>> 28 === 9 || op >>> 28 === 11 ? op : next
        if (
          (((op ^ next ^ low) << 16) >> 16) - ((low << 16) >> 16) === 3 &&
          ((op >>> 21) & 31) !== ((op >>> 16) & 31) &&
          ((op >>> 16) & 31) !== 0
        ) {
          next = jit_address((op >>> 21) & 31, (low << 16) >> 16)
          if (op >>> 26 < 40) {
            jit_set((op >>> 16) & 31, "UL(" + next + ")")
          } else {
            jit_emit("US(" + next + "," + jit_r((op >>> 16) & 31) + ");")
          }
          i++
          continue
        }
      }
      // lvl.q and lvr.q, or svl.q and svr.q, of the same vector.
      if (
        jit_fast &&
        (op >>> 26 === 53 || op >>> 26 === 61) &&
        ((op ^ next) & 0xffff0003) === 2
      ) {
        low = (op & 2) !== 0 ? op : next
        if (
          (((op ^ next ^ low) << 16) >> 16) - ((low << 16) >> 16) === 10
        ) {
          jit_vfpu(
            low & ~2,
            (op >>> 26) + 1,
            (op >>> 21) & 31,
            (op >>> 16) & 31,
            ((low & ~2) << 16) >> 16
          )
          i++
          continue
        }
      }
      jit_op(op)
    }
  }

  function jit_node(node) {
    var op = node.op
    var top = op >>> 26
    var rs = (op >>> 21) & 31
    var cycles = jit_cycles(node)
    var condition = null
    var target = null
    var name
    var uses
    jit_state =
      node.preds.length === 1 && !node.header
        ? jit_copyState(node.preds[0].state)
        : jit_newState()
    jit_ops(node)
    if (node.end === JIT_END_BRANCH) {
      condition = jit_condition(op)
      uses = jit_use
      if (node.delay !== null || (top === 1 && (op & (1 << 20)) !== 0)) {
        jit_def = 0
        jit_def2 = 0
        if (node.delay !== null) {
          jit_registers(node.delay)
        }
        if (top === 1 && (op & (1 << 20)) !== 0) {
          jit_def |= 1 << 31
        }
        if (
          (uses & jit_def) !== 0 ||
          (top === 17 && (jit_def2 & JIT_FC) !== 0) ||
          (top === 18 && (jit_def2 & JIT_CC) !== 0)
        ) {
          // The delay slot or the link change what it looks at.
          name = jit_temp("c")
          jit_emit(name + "=" + condition.yes + ";")
          condition.yes = name
          condition.no = "!" + name
        }
      }
    } else if (
      (node.end === JIT_END_LEAVE ||
        node.end === JIT_END_CALL ||
        node.end === JIT_END_SYSCALL) &&
      op !== 0
    ) {
      if (top === 0) {
        // The register is read before the link and the delay slot.
        if (jit_state.c[rs] !== null) {
          target = String(jit_state.c[rs] & ~3)
        } else {
          target = "r" + rs + "&-4"
          jit_def = 0
          if (node.delay !== null) {
            jit_registers(node.delay)
          }
          if (
            ((jit_def >>> rs) & 1) !== 0 ||
            ((op & 63) === 9 && ((op >>> 11) & 31) === rs)
          ) {
            name = jit_temp("i")
            jit_emit(name + "=" + target + ";")
            target = name
          }
        }
      } else {
        target = String(
          (node.opPC & 0xf0000000) | ((op & 0x03ffffff) << 2)
        )
      }
    }
    if (op !== 0 && node.end !== JIT_END_STOP) {
      if (top === 3 || (top === 1 && (op & (1 << 20)) !== 0)) {
        jit_setConstant(MIPS_REG_RA, node.opPC + 8)
      } else if (top === 0 && (op & 63) === 9) {
        jit_setConstant((op >>> 11) & 31, node.opPC + 8)
      }
    }
    if (node.delay !== null && node.delay !== 0) {
      jit_op(node.delay)
    }
    jit_finishHi()
    jit_flush(0, 159)
    if (cycles !== 0) {
      jit_emit("d=d-" + cycles + "|0;")
    }
    node.state = jit_state
    switch (node.end) {
      case JIT_END_JUMP:
        jit_goto(node, node.toA, node.a)
        break
      case JIT_END_BRANCH:
        // The one that takes less goes inside the if.
        if (
          jit_isShort(node, node.toA) ||
          !jit_isShort(node, node.toB)
        ) {
          jit_emit("if(" + condition.yes + "){")
          jit_goto(node, node.toA, node.a)
          jit_state = node.state
          jit_emit("}")
          jit_goto(node, node.toB, node.b)
        } else {
          jit_emit("if(" + condition.no + "){")
          jit_goto(node, node.toB, node.b)
          jit_state = node.state
          jit_emit("}")
          jit_goto(node, node.toA, node.a)
        }
        break
      case JIT_END_LEAVE:
        jit_exit(node, target)
        break
      case JIT_END_CALL:
        if (node.toA === null) {
          jit_exit(node, target)
        } else {
          jit_callNode(node, target)
        }
        break
      case JIT_END_SYSCALL:
        jit_storeRegisters(node.modOut, node.modOut2)
        jit_storePrefixes()
        jit_emit(
          "R[32]=" +
            (target === null ? node.a : target) +
            ";D[0]=d;return SYS(" +
            node.syscall +
            ")"
        )
        break
      case JIT_END_STOP:
        jit_exit(node, String(node.a))
        break
    }
  }

  // The code of a node and of the ones under it in the tree. Those with a label
  // follow a block with their name, which a break leaves.
  function jit_tree(node) {
    var outer = []
    var inner = []
    var i
    var child
    for (i = 0; i < node.children.length; i++) {
      child = node.children[i]
      if (child.labeled) {
        if (node.header && !child.loops[node.order]) {
          outer.push(child)
        } else {
          inner.push(child)
        }
      }
    }
    jit_blocks(node, outer, inner)
  }

  // Lists are in reverse postorder, so the last one goes outermost.
  function jit_blocks(node, list, inner) {
    var last
    if (list.length !== 0) {
      last = list.pop()
      jit_emit("B" + last.order + ":{")
      jit_blocks(node, list, inner)
      jit_emit("}")
      jit_tree(last)
    } else if (inner !== null && node.header) {
      jit_emit("L" + node.order + ":for(;;){if(d<" + node.cycles + "){")
      jit_state = null
      jit_storeRegisters(node.modIn, node.modIn2)
      jit_emit("D[0]=d;return END(" + node.pc + ")}")
      jit_blocks(node, inner, null)
      jit_emit("}")
    } else if (inner !== null) {
      jit_blocks(node, inner, null)
    } else {
      jit_node(node)
    }
  }

  // The source of a region, or null. calls gets the indexes of the functions of
  // the interpreter that it needs.
  function jit_translate(region, calls) {
    var graph = jit_collect(region.pc)
    var entry
    var first
    var second
    var text
    var names
    var used
    var list
    var i
    if (graph === null) {
      return null
    }
    region.entry = graph.entry
    region.list = graph.list
    region.float = false
    jit_analyze(region)
    jit_flow(region)
    jit_measure(region.order)
    jit_out = [""]
    jit_modeChecks = []
    jit_unused = {}
    jit_temps = []
    jit_region = region
    jit_calls = calls
    jit_fast = g_Config.bFastMemory
    jit_tree(region.order[0])

    // The start: the registers it needs, and 0 in the others, so that a variable
    // is never anything but an integer.
    entry = region.order[0]
    first = 0
    second = 0
    for (i = 0; i < region.order.length; i++) {
      first |= region.order[i].use | region.order[i].def
      second |= region.order[i].use2 | region.order[i].def2
    }
    text =
      "(function b" +
      region.pc.toString(16) +
      "(n){var d=D[0];if(d<" +
      entry.cycles +
      ")return END(" +
      region.pc +
      ");"
    if (region.float) {
      text += "if((R[35]&16777219)!==0)return GEN(" + region.id + ");"
      for (i = 0; i < jit_modeChecks.length; i++) {
        jit_out[jit_modeChecks[i]] = "||(R[35]&16777219)!==0"
      }
    }
    list = jit_modeChecks.length !== 0 ? ["p=0"] : []
    for (i = 1; i < 32; i++) {
      if (((first >>> i) & 1) !== 0) {
        list.push(
          "r" +
            i +
            (((entry.liveIn >>> i) & 1) !== 0 ? "=R[" + i + "]" : "=0")
        )
      }
    }
    names = ["lo", "R[33]", "hi", "R[34]", "fc", "R[36]", "cc", "C[3]"]
    for (i = 0; i < 4; i++) {
      if (((second >> i) & 1) !== 0) {
        list.push(
          names[i * 2] +
            "=" +
            (((entry.liveIn2 >> i) & 1) !== 0 ? names[i * 2 + 1] : "0")
        )
      }
    }
    used = {}
    for (i in jit_unused) {
      used[jit_unused[i]] = true
      jit_out[i] = ""
    }
    for (i = 0; i < jit_temps.length; i++) {
      if (!used[jit_temps[i]]) {
        list.push(jit_temps[i])
      }
    }
    if (list.length !== 0) {
      text += "var " + list.join(",") + ";"
    }
    text += jit_out.join("") + "})"
    region.code = jit_codeOf(region)
    region.entry = null
    region.list = null
    region.order = null
    return text
  }

  // The words that were read, to know later if they changed.
  function jit_codeOf(region) {
    var order = region.order
    var code = []
    var node
    var i
    var j
    region.instructions = 0
    for (i = 0; i < order.length; i++) {
      node = order[i]
      if ((node.key & 1) === 0 && node.words > 0) {
        code.push((node.pc & MEM_MASK) >> 2, node.words)
        for (j = 0; j < node.words; j++) {
          code.push(HEAP32[((node.pc & MEM_MASK) >> 2) + j])
        }
        region.instructions += node.words
      }
    }
    return new Int32Array(code)
  }
