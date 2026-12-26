# PlayStation Portable

A PlayStation Portable emulator designed for running in pure JavaScript pre-ECMAScript 2015 (no WebAssembly). Simply open the link below, click the red icon, and select the `ISO`, `CSO`, `PBP`, `PRX` or `ELF` file that you want to play; it will be loaded automatically. The multiplayer mode is not available in this project.

## Links:

- [PlayStation Portable](https://lrusso.github.io/PlayStationPortable/PlayStationPortable.htm)

## How to use it:

An example of loading a local file can be found [here](https://github.com/lrusso/PlayStationPortable/blob/main/PlayStationPortable.htm#L163-L211).

```js
embedPlayStationPortable({
  container: "game",
  gameFile: isoFile,
  renderer: "auto",
  internalResolution: 2,
  textureFiltering: "auto",
  screenFilter: "linear",
  screenStretch: true,
  soundEnabled: true,
  soundVolume: 100,
  language: "english",
  nickname: "PPSSPP",
  confirmButton: "cross",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  cross: "KeyZ",
  circle: "KeyX",
  square: "KeyA",
  triangle: "KeyS",
  leftTrigger: "KeyQ",
  rightTrigger: "KeyW",
  start: "Space",
  select: "KeyV",
  analogUp: "KeyI",
  analogDown: "KeyK",
  analogLeft: "KeyJ",
  analogRight: "KeyL",
  analogLimiter: "ShiftRight",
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
| analogLimiter        |   string    |    no    |  Right Shift  | Held, the analog stick goes only 60% of the way (to walk and not run).                                                                                                                                                                  |
| cbStarted            |  function   |    no    |       –       | Called when the first picture is ready, or when the game can not start.                                                                                                                                                                 |

## Special keys:

| Action          | macOS Shortcut | Windows Shortcut | Safari Shortcut |
| :-------------- | :------------: | :--------------: | :-------------: |
| Download saves  |  Command + 1   |     Ctrl + 1     |    Ctrl + 1     |
| Upload saves    |  Command + 2   |     Ctrl + 2     |    Ctrl + 2     |
| Toggle sound    |  Command + 3   |     Ctrl + 3     |    Ctrl + 3     |
| Fullscreen mode |  Command + F   |     Ctrl + F     |    Ctrl + F     |

## This is a modified version of PPSSPP:

https://github.com/hrydgard/ppsspp
