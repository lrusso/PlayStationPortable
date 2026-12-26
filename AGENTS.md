# AGENTS.md

Notes for AI agents (and people) working on this project. Read it whole before writing code.

## What this is

A translation of PPSSPP (`../ppsspp`, GPL 2.0 or later) to plain ES5 JavaScript: the emulator alone, without its interface. `PlayStationPortable.htm` opens from disk (`file://`), the user picks a game (the page and the `README.md` take only `.iso`: the user asked for it; the emulator also runs CSO, PBP, PRX and ELF, which the tests need), and the page calls `embedPlayStationPortable(config)`. All the settings go in that call and have defaults (section `config.js`): there is no settings screen, menu, or storage.

- The source is `PlayStationPortable.js`: all the code in one file, with one section for each part of PPSSPP. A section starts with a line `//### kirk.js ###...` and its header comment lists them all (CONTENTS). In comments and docs, a name like `kirk.js` means that section. All the sections share the scope of one function: a top level `var` or `function` is seen by every section. (Until 2026-12-26 each section was a file of `src/`, joined by `tools/build.js`; the user had both removed. Do not split it again.)
- The page loads `PlayStationPortable.min.js`, which `node tools/minify.js` makes from `PlayStationPortable.js`. **Run it after every change**, or the page runs the old code. Never change `PlayStationPortable.min.js` by hand.
- **The port gives the same values as PPSSPP**: results, timing, pictures and sound, also where PPSSPP is not like a real PSP. No fixes or improvements of our own. A difference is for the user to decide: when one can not be avoided (the browser has no such thing), tell the user, and write it in a `// JS:` comment.
- **One difference is there because the user asked for it**: above 1x (`internalResolution`) PPSSPP shows thin lines around the sprites, and the port does not (`swt_KeepInside` in `softwaretransform.js`). At 1x nothing changes. To compare pictures with PPSSPP above 1x, set `g_Config.bKeepSpritesInside` to false. It covers rectangles, and pairs of triangles in through mode that make a sprite; not those that are turned, nor triangles in 3D.
- Never write in `../ppsspp` or in the user's other repositories: they are read only. No game data in this project.
- `LICENSE.TXT` is PPSSPP's (GPL 2). `LICENSE-OTHERS.TXT` tells which sections have another license (GPL 3, LGPL 2.1, BSD, zlib) and where its text is: code ported from another work needs its line there. `tools/minify.js` puts the license notice in `PlayStationPortable.min.js`.
- The user writes in Spanish. Code, comments and docs are in English.

## Rules of the code

1. **ES5 only**, syntax and library: no `let`, arrows, classes, template strings, `Map`, `Promise`, `Math.imul`, `[].fill`, typed array methods other than `set` and `subarray`. Typed arrays are allowed. No WebAssembly, no workers, no libraries. `node tools/check.js --load` must say "no problems". Something newer that only some browsers have is taken as a property and tested (`window["VideoDecoder"]`), and there must be another way without it.
2. Style: two spaces, no semicolons, double quotes, `var` at the top of the function, `===`, braces always. The user's Prettier and ESLint (`tools/prettier.js`, `tools/eslint.js`) must find nothing: `x = x + 1` instead of `x++` (allowed alone in the update of a `for`), `x = x + y` instead of `x += y`, one variable per `var`, no name that hides another one, `_` before an argument that is not used, `err` for an unused `catch`. What PPSSPP has and nothing uses stays, with `// eslint-disable-next-line no-unused-vars`.
3. Each section starts with a comment that names the C++ files it comes from. Keep the function names and the order of the C++ code. Short comments, only where the code needs them.
4. **Performance matters**: this runs 60 frames per second. In hot code (CPU, vertices, textures, audio) allocate nothing, use typed arrays and `| 0`, no closures, no `arguments`, no `try` inside loops. **No change may make the port slower**, not even a fix: the user asked for it. Measure a game before and after (`browser.js`), and if it costs time, tell the user before leaving it in.
5. Leave out: the interface, debugger, what surrounds the saved states (slots, rewind, undo), reporting, replacements and cheats, texture packs, post-processing, VR, the software renderer and the depth raster on the CPU (compatibility flags `ForceSoftwareRenderer` and `SoftwareRasterDepth`), real network, PSX (POPS), plugins, VSH, gamepads and joysticks (the user wants the keyboard only; the analog stick of the PSP itself stays, moved with keys).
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
| `std::string`, `const char *`                 | a string, from `utf8Decode` (a byte that is not UTF-8 is 0xdc00 + byte)     |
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

- `PSP_Init({ name, data: ArrayBuffer or File, headless, output: function (text), hostFile: function (name) })` boots a game or a program; throws an `Error` with a message for the user if it can not. `PSP_Shutdown()`.
- `coreState`: `CORE_RUNNING_CPU`, `CORE_NEXTFRAME`, `CORE_POWERDOWN`, `CORE_RUNTIME_ERROR`, `CORE_RUNNING_GE`.
- The game is read from the disk while it runs (`CachingFileLoader`, which PPSSPP uses for the games that come from a network: blocks of 64 KB, here 16 MB of them, and up to 1 MB read ahead without stopping the game). The page gives the `File`, and keeps no copy: the tab takes some 250 MB less with a disc of 312 MB. What is not there yet is read at once with a synchronous request to a `blob:` address (`LocalFile_Read`), the only way without workers: some 0.5 ms, 5 ms for 1 MB. At real speed nearly all is read ahead. If a browser does not allow it, `embed_openFile` reads the whole file into memory. Everything that reads the game goes through `View(position, size)`, or `ReadAt` to copy it into an array that exists already.
- `Core_RunFor(us)` runs that many emulated microseconds, or less if the state changes. `Core_RunFrame()` runs to the next vblank.
- `Core_Block()`, `Core_Unblock()`: a counter. While it is above 0 the emulation stands still (`Core_RunFor` returns at once). For what the browser only does later (a decoded video frame).
- `Core_SwitchToGe()`, `Core_HLEError(text)`, `Core_SendDebugOutput(text)` (to `output`).
- The CPU: `mips_RunLoopUntil(globalTicks)` runs until the ticks or a change of `coreState`; `mips_InvalidateICacheRange(addr, size)`, `mips_ClearJitCache()`. Both the interpreter and the JIT have them, chosen by `g_Config.iCpuCore`.
- Instructions leave the registers in `R`, `F`, `V` when a syscall runs, with `R[REG_PC]` at the instruction to go on from.
- The rounding mode and flush to zero of `fcr31` count for the FPU and the VFPU, as in PPSSPP, which puts the computer in that mode (a PSP does not do it for the VFPU). Nearly no game sets one, so nothing looks at it until `fpu_hasModes` is true: `fpu_checkModes(fcr31)` sets it, and drops the compiled code. Then a region of the JIT is compiled for the usual mode, for flush to zero alone, or for any (`region.mode`). New float code in the JIT uses `jit_math`, `jit_operand` and `jit_fromInt`; in the interpreter, `fpu_operand`, `fpu_add`... or the `vfpu_X_bits`.
- The browser keeps the text of all the code that the JIT makes, so it is short. The general registers are variables of one letter: write them with `jit_r(number)` or `jit_gpr[number]`. A piece in `jit_loose` left out an `fr()`, a `+` or a `|0` that its only use does not need, and `jit_tighten` puts it back when there is another use: get the values with `jit_f`, `jit_term` and the like, never from the text of `jit_out`.
- A block that is already inside a region (but the start of a loop, or where a call returns to) gets one of its own only after 256 more runs (`JIT_INSIDE`): each one was a copy of the rest of the function, and together some 40% of the code. The names of `jit_temp` are used again in the nodes that do not go on from the one before (`jit_state.temps`), and the arrays that a region uses 4 times or more are variables of it (`jit_aliases`): before the `var` list, write `R_` and not `R`.
- The registers are all in one buffer (`mips_state`): `R`, `F`, `V` and the like are views of it. A state is loaded into them, and they are never replaced.
- Never detach an `ArrayBuffer` (`transfer`, a transfer list): from the first one on, V8 checks every access to a typed array, and the fight ran 5% slower. What is big is let go by dropping it.

### Graphics (glcontext.js)

WebGL 2, or WebGL 1 when there is none (`g_Config.sRenderer` can force one). `gl` is the context, null in Node: then the GE lists run (timing, signals, interrupts) and nothing is drawn. `glcaps` tells what there is: `{ webgl2, maxTextureSize, anisotropy, depthTexture, minMaxBlend, fragDepth, npot, uint32Index, drawBuffers }`.

All the GL state goes through `glc_*`, which skip what is already set: `glc_UseProgram(p)`, `glc_BindTexture(unit, tex)`, `glc_BindFramebuffer(fbo)`, `glc_BindArrayBuffer(b)`, `glc_BindElementBuffer(b)`, `glc_Viewport(x,y,w,h)`, `glc_Scissor(x,y,w,h)`, `glc_SetBlend(on, eqC, eqA, srcC, dstC, srcA, dstA)`, `glc_BlendColor(r,g,b,a)`, `glc_ColorMask(r,g,b,a)`, `glc_SetDepth(test, write, func)`, `glc_DepthRange(n,f)`, `glc_SetStencil(on, func, ref, readMask, writeMask, sfail, zfail, zpass)`, `glc_SetCull(on, face)`, `glc_EnableAttribs(mask)`, `glc_Invalidate()` (forget what is set). Objects: `glc_CreateFBO(w, h, withDepth)` returns `{ fbo, color, depth, width, height }`, `glc_DeleteFBO`, `glc_CompileProgram(vs, fs, attribs)`. Shaders are written once for both versions with the macros of `glc_ShaderHeader(isFragment)`: `ATTRIBUTE`, `VARYING`, `TEXTURE2D`, `FRAGCOLOR`.

Two things look different in WebGL 1, and stay so:

- Color masks by bit and logic operations are not done in the shader, as in PPSSPP on a card without integers there. It was written with floats, and taken out because each of those draws took longer.
- There is no limit for the level of a texture, so what is far away (the floor of a fight) is a bit more blurred.

### Sound and input

`webaudio.js`: `WebAudio_Init()`, `WebAudio_Push(int16, frames)` (44100 Hz stereo, from `__AudioUpdate`), `WebAudio_SetEnabled(on)`, `WebAudio_Resume()` (inside a gesture of the user). Blocks are `AudioBuffer`s scheduled one after the other: no worklet and no ScriptProcessor. Input goes in through `__CtrlUpdateButtons(set, clear)` and `__CtrlSetAnalogXY(stick, x, y)`.

Speed and keys were measured in December 2026, because the user felt the menus and the music too fast and the combinations of keys too hard. Both are as in PPSSPP, so nothing was changed:

- The menus make the same system calls at the same ticks, and what the browser gives to the sound card (Chrome, and WebKit) has the tempo and the pitch of PPSSPP. The loads are much shorter than in a real PSP, as in PPSSPP (`iIOTimingMethod`).
- The emulator gives no margin to a combination: the game reads the buttons once in each vblank, and the margin is its own. In Shin Budokai the throw (square and cross) takes the square up to 3 frames after the cross, and none if the square goes first. One key for several buttons, and waiting some milliseconds to join the keys, were offered to the user, who did not want them.

### Video

The game videos (PSMF: H.264 Main and ATRAC3+) need no H.264 decoder of ours: checked with `Dragon Ball Z - Shin Budokai.iso`, Chrome decodes its 480x272 video a frame at a time through WebCodecs, in 0.4 ms, also from `file://`. `videodecoder.js` uses `window["VideoDecoder"]` when there is one, and otherwise an MP4 made in memory for a `<video>`. A game with `mpeg.prx` on its disc runs it, as in PPSSPP, and it calls our `sceVideocodec`; for the others `sceMpeg` is ours. The sound does need decoders: that of `ext/at3_standalone` for ATRAC3 and ATRAC3+, and those of `mp3.js` and `aac.js` (AAC-LC only).

### Saved states

`downloadSavegamePlayStationPortable` and `uploadSavegamePlayStationPortable` (Ctrl+1 and Ctrl+2) give and take the state of the whole game, a `.ppst` file. **It has the bytes of PPSSPP**: a state made by PPSSPP opens here, and one made here opens in PPSSPP. The files of the memory stick are not in it, as in PPSSPP.

- `serializer.js` has the functions that write and read (`Do_u32`, `DoVector`...): its header comment tells how the `Do(p, x)` of the C++ is written here. `savestate.js` has the file (it writes Zstandard, and reads Snappy and Zstandard) and the order of the sections. Each section has its own `DoState` functions, with the C++ names.
- Who adds a variable that PPSSPP saves adds it to its `DoState`. Who adds one that only the port has (a cache, a copy) makes it right when `p.mode === MODE_READ`: a state is loaded in the middle of a game that runs.
- States of older versions of PPSSPP are read too, but for the first versions of eight sections (the comment of `state_failureMessage` lists them): `p.Section(name, version, oldest)` gives the version that the state has, and the code has the branches of the C++ for the old ones. When a section grows in `../ppsspp`, its number and its fields change here too.
- A state is made and loaded between two frames, when `SaveState_CanRun()`.
- The time that it takes to make or load one is not owed to the game (`embed_frame` returns after `embed_runState`), as in PPSSPP. Otherwise five frames run at once.
- To test: load a state made by PPSSPP, save it again and compare the bytes; and save, load in a new copy of the emulator and run both: they must go on being equal, but for the buffers of the sound, whose decoder is not in the state. Press no button in the frame of the save: one that arrives a frame later in the copy changes the game, and it looks like a mistake of the state.

## What is easy to get wrong

Twenty reviewers compared the port with PPSSPP, part by part, twice in December 2026. Most of what they found was one of these:

- **State read once.** The C++ asks `gstate_c.IsDirty(...)` every time. A copy (`var dirty = gstate_c.dirty`) is old after a call that can draw or bind something: read it again there.
- **Order of `Flush()` and `Dirty()`.** What is queued is drawn first, and only then is the state made dirty: the other way round the old batch uses up the flag.
- **Doubles.** A result that is compared with a limit (depth, screen, clipping) needs `fround` at every step of the C++, not only at the end.
- **Text.** The PSP has bytes. Look for a byte in `utf8Encode(name)` and not in the characters, cut lengths in bytes (`utf8Cut`), and compare and order names by their bytes too: names in Shift-JIS have to survive a round trip.
- **Addresses.** Check the whole range before a copy (`Memory_IsValidRange`), and add the offset before folding the mirrors of the VRAM. In the C++ an unsigned subtraction or division of addresses never gives less than 0.
- **Objects used again.** A player, decoder or parser that opens a second time must start with what the C++ resets, and keep what it keeps.
- **Events and time.** Every event of the C++ has to exist here too, also those that seem to do nothing (network, sound of the host, cheats): each one ends the slice of the CPU, and without it the games run a few ticks ahead or behind.
- **A new option** goes in `embed.js` (a key, in `input.js`), in `PlayStationPortable.htm` and in the table of `README.md`, with the minified file made at the same time: the page stops at an option that the file does not know.
- **The link in `README.md`** to the example names lines of `PlayStationPortable.htm` (the call of `embedPlayStationPortable`): correct them when that file changes, also after `prettier fix`.

## Tools

After a change: `prettier fix`, `eslint`, `minify.js`, `check.js --load` (it reads the minified file too), `runtests.js`, and a game in `browser.js`, with `--webgl1` too if it touches the graphics.

- `node tools/minify.js`: makes `PlayStationPortable.min.js` with Terser (through `npx`).
- `tools/source.js`: what the tools share: it reads `PlayStationPortable.js` (with a hook at its end for the tests, which the file does not have) and tells the section of a line.
- `node tools/prettier fix`, from the project folder: formats every `.js`, `.htm` and `.md`. It also reads the minified file: run `node tools/minify.js` after it.
- `node tools/eslint`, from the project folder.
- `node tools/check.js [--file section] [--load]`: the ES5 checker: syntax and library of ES5 (also of the minified file and of the script of the page), repeated and missing names, variables used too early, storage. `--load` runs the file with the library of ES5 only (`tools/es5only.js`). A later part of the library that is used only when the browser has it must be in its list `OPTIONAL`. It needs acorn (`npm install` in `tools/`); take `tools/node_modules` away before `node tools/prettier fix`, which would format it.
- `node tools/headless.js`: runs a program or game in Node (see its header). With `--es5` (`runtests.js` and `browser.js` have it too) the emulator only has the library of ES5, and the code that the JIT and the vertex decoder make is checked.
- `node tools/runtests.js [NAME]... [--core interpreter]`: the programs of pspautotests that PPSSPP passes, by area. It needs their `.prx` files (`--tests DIR`: the submodule of `../ppsspp` is empty until it is fetched), and the `test.py` of PPSSPP (`--ppsspp DIR` for a copy of the project in another place). It gives 453 of 544, and the same failures with `--core interpreter` and with `--es5`: 57 of `gpu/` (most need a screen; `ge/get` gives what PPSSPP gives with OpenGL), 33 of `net/` (there is no network) and `video/mpeg/cscmirror`.
- `node tools/makecompat.js [--check]`: writes the tables of compatibility flags of `core.js` from `compat.ini`, with the flags that the code reads. Run it when a section starts to read another one.
- `node tools/makefonts.js`: writes the fonts of `flash0fonts.js` (all those of PPSSPP, also the Japanese and the Korean) and the one that `ppge.js` uses for the dialogs. They are most of the size of the minified file.
- `node tools/browser.js`: runs a game in headless Chrome, always muted (see its header). It gives the game as the page does, to be read while it runs; `--buffer` gives it all in memory. **Any Chrome started for a test must have `--mute-audio`**: the user asked for it.
  - The page that it makes has no Ctrl+1 and Ctrl+2: only `PlayStationPortable.htm` has them. To load a state there, `{"choose": "FILE.ppst"}` and `{"evalPage": "uploadSavegamePlayStationPortable()"}`, after a `press`, and look at a picture to know that it was loaded.

To compare with PPSSPP itself, build its `PPSSPPHeadless` from a copy outside of `../ppsspp`, and run the same `.prx` in both: the text must be the same, also where both differ from the `.expected` file. Always give it `--memstick=DIR`, or it writes in the user's `~/.config/ppsspp`. For pictures, `--graphics=gles --screenshot-save=FILE`. In WebGL 2 a depth just on a limit may come out in another way because of the driver: look at it again without the extensions before calling it an error. In triangles seen from the side Chrome may choose another level of a texture than the OpenGL of the Mac: a few hundred loose pixels in a 3D scene, the same when the draw is repeated alone in a page of its own. `PPSSPPHeadless` draws the text of the dialogs with another font than the application, which is the one that the port follows. Its JIT also counts a few ticks in another way than its interpreter: compare the timing with `--cpu=interpreter`. `--save-state=FILE` saves at 0.7 of `--timeout-emulated`.

The JIT of the port only compiles what ran 32 times, so a short program tests the interpreter. To test the JIT with it, set `JIT_THRESHOLD` and `JIT_WARM` to 1 in a copy.

To measure speed, run the old and the new version by turns, and compare the total time of the same stretch of the game. A game that runs as fast as it can fills the queue of the graphics process of Chrome: there the longest frames and the memory of that process tell nothing. Look at both at real speed (60 frames per second), and at the size of the JavaScript heap at the same emulated moment.

Tried in December 2026 to make it faster, and left out: keeping the hash of a texture or the colors of a palette from one draw to the next (nearly never the same), a hash of our own for the textures (nobody tested it, and other contents would collide), keeping the matrix of a skinned vertex while its weights are the same (slower when they change), and looking for zeros in the memory of a new framebuffer to not upload them (longer in that frame when there are none).

What was tried and left out, and every intended difference with PPSSPP, goes in a `// JS:` comment.
