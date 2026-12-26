# PlayStation Portable

A PSP emulator that runs in pure JavaScript pre-ECMAScript 2015 (no WebAssembly): a port of [PPSSPP](https://github.com/hrydgard/ppsspp) without its interface. Open `PlayStationPortable.htm`, click the red icon and choose the game (`ISO`, `CSO`, `PBP`, `PRX` or `ELF`). It draws with WebGL 2, or with WebGL 1 when the browser has no WebGL 2.

No games are included. It is played with the keyboard. There is no multiplayer, and nothing is kept between visits: the saves of the memory stick are downloaded and uploaded as a file.

## How to use it:

Only `container` and `gameFile` are needed: everything else has a default.

```js
embedPlayStationPortable({
  container: "game",
  gameFile: isoFile,
  cbStarted: function cbStarted() {
    console.log("Game started.")
  },
})
```

| Parameter            |    Type     | Required | Default value | Description                                                                                                                                                                                                                             |
| :------------------- | :---------: | :------: | :-----------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| container            |   string    |   yes    |       –       | Target element ID.                                                                                                                                                                                                                      |
| gameFile             | ArrayBuffer |   yes    |       –       | The game.                                                                                                                                                                                                                               |
| savegameFile         | ArrayBuffer |    no    |       –       | Saves to start with (the ZIP of `downloadSavegamePlayStationPortable`).                                                                                                                                                                 |
| fonts                |   object    |    no    |       –       | More fonts of the PSP: `{ "jpn0.pgf": ArrayBuffer }`. The Latin ones are included; the Japanese (`jpn0.pgf`) and Korean (`kr0.pgf`) ones, which few games use, are not because of their size (PPSSPP has them in `assets/flash0/font`). |
| renderer             |   string    |    no    |    `auto`     | `auto`, `webgl2` or `webgl1`.                                                                                                                                                                                                           |
| internalResolution   |   number    |    no    |       1       | Times 480x272, from 1 to 8.                                                                                                                                                                                                             |
| textureFiltering     |   string    |    no    |    `auto`     | `auto`, `nearest`, `linear` or `best`.                                                                                                                                                                                                  |
| anisotropicFiltering |   number    |    no    |       4       | From 0 (off) to 4 (16x).                                                                                                                                                                                                                |
| screenFilter         |   string    |    no    |   `linear`    | How the picture is scaled to the page: `linear` or `nearest`.                                                                                                                                                                           |
| screenStretch        |   boolean   |    no    |     true      | Fill the whole element (false keeps the proportions).                                                                                                                                                                                   |
| frameSkip            |   number    |    no    |       0       | Frames not drawn after each one drawn, from 0 to 8.                                                                                                                                                                                     |
| autoFrameSkip        |   boolean   |    no    |     false     | Skip frames only when the computer can not keep up.                                                                                                                                                                                     |
| skipBufferEffects    |   boolean   |    no    |     false     | Faster, without the effects that read the screen back.                                                                                                                                                                                  |
| hardwareTransform    |   boolean   |    no    |     true      | Transform the vertices in the GPU.                                                                                                                                                                                                      |
| soundEnabled         |   boolean   |    no    |     true      | Sound on at the start.                                                                                                                                                                                                                  |
| soundVolume          |   number    |    no    |      100      | From 0 to 100.                                                                                                                                                                                                                          |
| reverbVolume         |   number    |    no    |      100      | From 0 to 100.                                                                                                                                                                                                                          |
| cpuCore              |   string    |    no    |     `jit`     | `jit`, or `interpreter` (slow, for tests).                                                                                                                                                                                              |
| cpuSpeed             |   number    |    no    |       0       | MHz of the emulated CPU (0: what the game asks for).                                                                                                                                                                                    |
| fastMemory           |   boolean   |    no    |     true      | Fewer checks of the memory accesses.                                                                                                                                                                                                    |
| pspModel             |   string    |    no    |    `slim`     | `fat` (PSP-1000) or `slim`.                                                                                                                                                                                                             |
| language             |   string    |    no    |   `english`   | `japanese`, `english`, `french`, `spanish`, `german`, `italian`, `dutch`, `portuguese`, `russian`, `korean`, `chinese traditional` or `chinese simplified`.                                                                             |
| nickname             |   string    |    no    |   `PPSSPP`    | The name of the user in the PSP.                                                                                                                                                                                                        |
| confirmButton        |   string    |    no    |    `cross`    | `cross` or `circle`.                                                                                                                                                                                                                    |
| dateFormat           |   string    |    no    |  `yyyymmdd`   | `yyyymmdd`, `mmddyyyy` or `ddmmyyyy`.                                                                                                                                                                                                   |
| timeFormat           |   string    |    no    |     `24h`     | `24h` or `12h`.                                                                                                                                                                                                                         |
| timeZone             |   number    |    no    |       0       | Minutes from UTC.                                                                                                                                                                                                                       |
| daylightSavings      |   boolean   |    no    |     false     | Daylight saving time.                                                                                                                                                                                                                   |
| logLevel             |   number    |    no    |       0       | Messages in the console, from 0 (none) to 5.                                                                                                                                                                                            |
| up                   |   string    |    no    |   Up arrow    | Up.                                                                                                                                                                                                                                     |
| down                 |   string    |    no    |  Down arrow   | Down.                                                                                                                                                                                                                                   |
| left                 |   string    |    no    |  Left arrow   | Left.                                                                                                                                                                                                                                   |
| right                |   string    |    no    |  Right arrow  | Right.                                                                                                                                                                                                                                  |
| cross                |   string    |    no    |       Z       | Cross.                                                                                                                                                                                                                                  |
| circle               |   string    |    no    |       X       | Circle.                                                                                                                                                                                                                                 |
| square               |   string    |    no    |       A       | Square.                                                                                                                                                                                                                                 |
| triangle             |   string    |    no    |       S       | Triangle.                                                                                                                                                                                                                               |
| leftTrigger          |   string    |    no    |       Q       | L.                                                                                                                                                                                                                                      |
| rightTrigger         |   string    |    no    |       W       | R.                                                                                                                                                                                                                                      |
| start                |   string    |    no    |     Space     | Start.                                                                                                                                                                                                                                  |
| select               |   string    |    no    |       V       | Select.                                                                                                                                                                                                                                 |
| analogUp             |   string    |    no    |       I       | Analog stick up.                                                                                                                                                                                                                        |
| analogDown           |   string    |    no    |       K       | Analog stick down.                                                                                                                                                                                                                      |
| analogLeft           |   string    |    no    |       J       | Analog stick left.                                                                                                                                                                                                                      |
| analogRight          |   string    |    no    |       L       | Analog stick right.                                                                                                                                                                                                                     |
| cbStarted            |  function   |    no    |       –       | Called when the first picture is ready, or when the game can not start.                                                                                                                                                                 |

The keys are codes of `KeyboardEvent.code` (`"ArrowUp"`, `"KeyZ"`...).

## Special keys:

| Keys     | Function                                       | Description                             |
| :------- | :--------------------------------------------- | :-------------------------------------- |
| CTRL + 1 | `downloadSavegamePlayStationPortable`          | Download the saves of the memory stick. |
| CTRL + 2 | `uploadSavegamePlayStationPortable`            | Upload them.                            |
| CTRL + 3 | `toggleSoundPlayStationPortable`               | Sound on and off.                       |
| CTRL + F | `requestEmulatorFullscreenPlayStationPortable` | Full screen.                            |

`togglePausePlayStationPortable` pauses the game and resumes it.

## Development:

The source is `PlayStationPortable.js`. After a change:

```
node tools/minify.js     # makes PlayStationPortable.min.js, which the page loads
```

`node tools/check.js --load` checks that the code is pure ES5, syntax and library (it needs `npm install` in `tools/`). `node tools/prettier fix` formats the code and `node tools/eslint` checks its style, both from the project folder. `AGENTS.md` explains the rest.

## This is a modified version of PPSSPP:

https://github.com/hrydgard/ppsspp
