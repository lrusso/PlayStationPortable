# AGENTS.md

Notes for AI agents (and people) working on this project. Read it whole before writing code.

## What this is

A translation of PPSSPP (`../ppsspp`, GPL 2.0 or later) to plain ES5 JavaScript: the emulator alone, without its interface. `PlayStationPortable.htm` opens from disk (`file://`), the user picks a game, and the page calls `embedPlayStationPortable(config)`. All the settings go in that call and have defaults (section `config.js`): there is no settings screen, menu, or storage. Its model is `../Doom` (`Doom.htm`, `embedDoom`).

- The source is `PlayStationPortable.js`: all the code in one file, as `Doom.js`, with one section for each part of PPSSPP. A section starts with a line `//### kirk.js ###...` and its header comment lists them all (CONTENTS). In comments and docs, a name like `kirk.js` means that section. All the sections share the scope of one function: a top level `var` or `function` is seen by every section. (Until 2026-12-26 each section was a file of `src/`, joined by `tools/build.js`; the user had both removed. Do not split it again.)
- The page loads `PlayStationPortable.min.js`, which `node tools/minify.js` makes from `PlayStationPortable.js`. **Run it after every change**, or the page runs the old code. Never change `PlayStationPortable.min.js` by hand.
- Never write in `../ppsspp` or `../Doom`: they are read only. No game data in this project.
- `LICENSE.TXT` is PPSSPP's (GPL 2). `LICENSE-OTHERS.TXT` tells which sections have another license (GPL 3, LGPL 2.1, BSD, zlib) and where its text is: code ported from another work needs its line there. `tools/minify.js` puts the license notice in `PlayStationPortable.min.js`.
- The user writes in Spanish. Code, comments and docs are in English.

## Rules of the code

1. **ES5 only**, syntax and library: no `let`, arrows, classes, template strings, `Map`, `Promise`, `Math.imul`, `[].fill`, typed array methods other than `set` and `subarray`. Typed arrays are allowed. No WebAssembly, no workers, no libraries. `node tools/check.js --load` must say "no problems". Something newer that only some browsers have is taken as a property and tested (`window["VideoDecoder"]`), and there must be another way without it.
2. Style of Doom.js: two spaces, no semicolons, double quotes, `var` at the top of the function, `===`, braces always. The user's Prettier and ESLint (`tools/prettier.js`, `tools/eslint.js`, the same as in `../Doom`) must find nothing: `x = x + 1` instead of `x++` (allowed alone in the update of a `for`), `x = x + y` instead of `x += y`, one variable per `var`, no name that hides another one, `_` before an argument that is not used, `err` for an unused `catch`. What PPSSPP has and nothing uses stays, with `// eslint-disable-next-line no-unused-vars`.
3. Each section starts with a comment that names the C++ files it comes from. Keep the function names and the order of the C++ code. Short comments, only where the code needs them.
4. **Performance matters**: this runs 60 frames per second. In hot code (CPU, vertices, textures, audio) allocate nothing, use typed arrays and `| 0`, no closures, no `arguments`, no `try` inside loops.
5. Leave out: the interface, debugger, save states (`DoState`), reporting, replacements and cheats, texture packs, post-processing, VR, real network, PSX (POPS), plugins, VSH, gamepads and joysticks (the user wants the keyboard only; the analog stick of the PSP itself stays, moved with keys).
6. No stubs that pretend: a system function that is not done is `null` in the table (the emulator reports it), or does exactly what PPSSPP's own stub does.

## How the C++ is translated

**The interface between sections is that of PPSSPP's headers.** Call the functions of other sections by their C++ name with these rules, even if they are not written yet (`node tools/check.js` lists what is missing):

| C++                                           | JavaScript                                                                  |
| --------------------------------------------- | --------------------------------------------------------------------------- |
| `Namespace::Func`, `Class::StaticFunc`        | `Namespace_Func` (`Memory::Read_U32` is `Memory_Read_U32`)                  |
| a class with one instance                     | functions with a prefix, see the table below                                |
| other classes                                 | constructor and prototype, same method names                                |
| `static` names in a .cpp                      | a prefix of your section if the name is common                              |
| `MIPSState *mips`                             | nothing, there is one CPU: `R`, `F`, `V`... (`mipsstate.js`)                |
| pointers, `PSPPointer<T>`                     | an address (Number); structs of the PSP are read and written by offset      |
| `u32`                                         | an int32 (`\| 0`) or its unsigned value: compare with `>>> 0` on both sides |
| `u64`, `s64`                                  | a Number (exact to 2^53)                                                    |
| `std::string`, `const char *`                 | a string                                                                    |
| `u32 &error` outputs                          | `Get` returns null; the caller returns the error of the type                |
| templates over a type (`Get<PSPThread>(uid)`) | `kernelObjects.Get(uid, SCE_KERNEL_TMID_Thread)`                            |
| enums and constants                           | `var` with the same name, defined by the section that owns the header       |
| `hleLogError(Log::X, value, ...)`             | `value` (add `ERROR_LOG("X", ...)` where it helps to debug)                 |

Shared pieces that exist already (read them): `common.js` (`imul`, `fround`, `u64`, `lo32`, `hi32`, logging), `config.js`, `memmap.js` (`HEAP32`...; writes are `Memory_Write_U32(value, address)`), `errorcodes.js`, `coretiming.js`, `mipsstate.js`, `hle.js` (tables of system functions: read its header comment), `kernelobjects.js`.

Each HLE section registers its modules in a function with the name of the C++ one (`Register_sceCtrl`), and has its `__CtrlInit` and `__CtrlShutdown`. `hletables.js` calls every `Register_*` in the order of `HLETables.cpp`, and `kernel.js` (`__KernelInit`) every `__*Init` in the order of `sceKernel.cpp`; both skip the functions that do not exist, with `typeof X === "function"`.

| Prefix                         | C++ object                                                                                                                                                                                         | Section                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `gstate[cmd]`, `gstate_getX()` | `gstate`, its `Uint32Array(256)` and accessors; matrices are Float32Array: `gstate_worldMatrix`, `viewMatrix`, `projMatrix`, `tgenMatrix`, `boneMatrix`                                            | gestate                   |
| `gstate_c`                     | an object with the fields of `GPUStateCache`; `gstate_c.dirty` holds the `DIRTY_*` bits (they fit in 32 bits: `gestate.js` renumbers them); `gstate_Dirty(bits)`, `gstate_IsDirty`, `gstate_Clean` | gestate                   |
| `gpu_X`                        | `gpu` (`GPUCommon`, `GPUCommonHW`, `GPU_GLES`)                                                                                                                                                     | gpucommon                 |
| `drawEngine_X`                 | `DrawEngineCommon`, `DrawEngineGLES`                                                                                                                                                               | drawengine                |
| `textureCache_X`               | `TextureCacheCommon`, `TextureCacheGLES`                                                                                                                                                           | texturecache              |
| `framebufferManager_X`         | `FramebufferManagerCommon`, `FramebufferManagerGLES`, `PresentationCommon`                                                                                                                         | framebuffer, presentation |
| `shaderManager_X`              | `ShaderManagerGLES`                                                                                                                                                                                | shadermanager             |
| `glc_X`                        | instead of thin3d and the render manager                                                                                                                                                           | glcontext                 |
| `pspFileSystem_X`              | `MetaFileSystem`                                                                                                                                                                                   | filesystem                |

### The core (core.js)

- `PSP_Init({ name, data: ArrayBuffer, headless, output: function (text), hostFile: function (name) })` boots a game or a program; throws an `Error` with a message for the user if it can not. `PSP_Shutdown()`.
- `coreState`: `CORE_RUNNING_CPU`, `CORE_NEXTFRAME`, `CORE_POWERDOWN`, `CORE_RUNTIME_ERROR`, `CORE_RUNNING_GE`.
- `Core_RunFor(us)` runs that many emulated microseconds, or less if the state changes. `Core_RunFrame()` runs to the next vblank.
- `Core_Block()`, `Core_Unblock()`: a counter. While it is above 0 the emulation stands still (`Core_RunFor` returns at once). For what the browser only does later (a decoded video frame).
- `Core_SwitchToGe()`, `Core_HLEError(text)`, `Core_SendDebugOutput(text)` (to `output`).
- The CPU: `mips_RunLoopUntil(globalTicks)` runs until the ticks or a change of `coreState`; `mips_InvalidateICacheRange(addr, size)`, `mips_ClearJitCache()`. Both the interpreter and the JIT have them, chosen by `g_Config.iCpuCore`.
- Instructions leave the registers in `R`, `F`, `V` when a syscall runs, with `R[REG_PC]` at the instruction to go on from.

### Graphics (glcontext.js)

WebGL 2, or WebGL 1 when there is none (`g_Config.sRenderer` can force one). `gl` is the context, null in Node: then the GE lists run (timing, signals, interrupts) and nothing is drawn. `glcaps` tells what there is: `{ webgl2, maxTextureSize, anisotropy, depthTexture, minMaxBlend, fragDepth, npot, uint32Index, drawBuffers }`.

All the GL state goes through `glc_*`, which skip what is already set: `glc_UseProgram(p)`, `glc_BindTexture(unit, tex)`, `glc_BindFramebuffer(fbo)`, `glc_BindArrayBuffer(b)`, `glc_BindElementBuffer(b)`, `glc_Viewport(x,y,w,h)`, `glc_Scissor(x,y,w,h)`, `glc_SetBlend(on, eqC, eqA, srcC, dstC, srcA, dstA)`, `glc_BlendColor(r,g,b,a)`, `glc_ColorMask(r,g,b,a)`, `glc_SetDepth(test, write, func)`, `glc_DepthRange(n,f)`, `glc_SetStencil(on, func, ref, readMask, writeMask, sfail, zfail, zpass)`, `glc_SetCull(on, face)`, `glc_EnableAttribs(mask)`, `glc_Invalidate()` (forget what is set). Objects: `glc_CreateFBO(w, h, withDepth)` returns `{ fbo, color, depth, width, height }`, `glc_DeleteFBO`, `glc_CompileProgram(vs, fs, attribs)`. Shaders are written once for both versions with the macros of `glc_ShaderHeader(isFragment)`: `ATTRIBUTE`, `VARYING`, `TEXTURE2D`, `FRAGCOLOR`.

### Sound and input

`webaudio.js`: `WebAudio_Init()`, `WebAudio_Push(int16, frames)` (44100 Hz stereo, from `__AudioUpdate`), `WebAudio_SetEnabled(on)`, `WebAudio_Resume()` (inside a gesture of the user). Blocks are `AudioBuffer`s scheduled one after the other: no worklet and no ScriptProcessor. Input goes in through `__CtrlUpdateButtons(set, clear)` and `__CtrlSetAnalogXY(stick, x, y)`.

### Video

The game videos (PSMF: H.264 Main and ATRAC3+) need no H.264 decoder of ours: checked with `Dragon Ball Z - Shin Budokai.iso`, Chrome decodes its 480x272 video a frame at a time through WebCodecs, in 0.4 ms, also from `file://`. `videodecoder.js` uses `window["VideoDecoder"]` when there is one, and otherwise an MP4 made in memory for a `<video>`. ATRAC3 and ATRAC3+ do need a decoder: that of `ext/at3_standalone`.

## Tools

- `node tools/minify.js`: makes `PlayStationPortable.min.js` with Terser (through `npx`, as in Doom).
- `tools/source.js`: what the tools share: it reads `PlayStationPortable.js` (with a hook at its end for the tests, which the file does not have) and tells the section of a line.
- `node tools/prettier fix`, from the project folder: formats every `.js`, `.htm` and `.md`. It also reads the minified file: run `node tools/minify.js` after it.
- `node tools/eslint`, from the project folder.
- `node tools/check.js [--file section] [--load]`: the ES5 checker of the Doom port, adapted: syntax and library of ES5 (also of the minified file and of the script of the page), repeated and missing names, variables used too early, storage. `--load` runs the file with the library of ES5 only (`tools/es5only.js`). A later part of the library that is used only when the browser has it must be in its list `OPTIONAL`. It needs acorn (`npm install` in `tools/`); take `tools/node_modules` away before `node tools/prettier fix`, which would format it.
- `node tools/headless.js`: runs a program or game in Node (see its header). With `--es5` (`runtests.js` and `browser.js` have it too) the emulator only has the library of ES5, and the code that the JIT and the vertex decoder make is checked.
- `node tools/runtests.js [NAME]... [--core interpreter]`: the programs of pspautotests that PPSSPP passes, by area. It needs their `.prx` files (`--tests DIR`: the submodule of `../ppsspp` is empty until it is fetched). Without a screen, those of `gpu/` that read pixels fail.
- `node tools/makecompat.js [--check]`: writes the tables of compatibility flags of `core.js` from `compat.ini`, with the flags that the code reads. Run it when a section starts to read another one.
- `node tools/makefonts.js`: writes the table of `flash0fonts.js`.
- `node tools/browser.js`: runs a game in headless Chrome, always muted (see its header). **Any Chrome started for a test must have `--mute-audio`**: the user asked for it.

What was tried and left out, and every intended difference with PPSSPP, goes in a `// JS:` comment.
