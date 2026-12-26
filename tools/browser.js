#!/usr/bin/env node
// Runs the emulator in headless Chrome, for what needs WebGL, sound or video.
//
// Chrome is always started with --mute-audio: headless Chrome plays through the
// speakers of the computer otherwise. The page still makes its sound.
//
// Usage: node tools/browser.js [options] [FILE]
//   FILE           the game, given to embedPlayStationPortable as gameFile, in a
//                  Blob, that is read while the game runs as the File of the page
//   --buffer       give it in an ArrayBuffer, all in memory
//   --config JSON  more options of embedPlayStationPortable
//   --steps JSON   what to do, a list of:
//                  {"wait": ms}  {"until": "expression", "timeout": ms}
//                  {"down": "KeyX"}  {"up": "KeyX"}  {"press": "Enter"}
//                  (with "ctrl": true, Ctrl is held down)
//                  {"click": [x, y]}
//                  {"choose": "FILE"}  what the next file dialogs will answer
//                  {"shot": "name"}  a PNG of the page in --out
//                  {"eval": "expression inside the emulator"}  prints its value;
//                  not with --page, whose script has no hook for the tests
//                  {"evalPage": "expression in the page"}
//   --page FILE    open this page instead (FILE is then not used)
//   --webgl1       the browser has no WebGL 2
//   --es5          before the page loads, take away the library that came after
//                  ES5 (Promise, Math.imul, [].fill...: see es5only.js), to run
//                  as in a browser that only has ES5
//   --out DIR      default tools/out
//   --port N       debugging port (default: a free one)
//
// Several can run at once: each one has its own port and profile.
"use strict"
var childProcess = require("child_process")
var fs = require("fs")
var http = require("http")
var os = require("os")
var path = require("path")
var source = require("./source.js")

var CHROME =
  process.env.CHROME ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
var opts = { out: path.join(__dirname, "out"), config: "{}", steps: "[]" }
var argv = process.argv.slice(2)
var i
for (i = 0; i < argv.length; i++) {
  if (["--config", "--steps", "--page", "--out", "--port"].indexOf(argv[i]) >= 0) {
    opts[argv[i].slice(2)] = argv[i + 1]
    i = i + 1
  } else if (argv[i].slice(0, 2) === "--") {
    opts[argv[i].slice(2)] = true
  } else {
    opts.file = argv[i]
  }
}
fs.mkdirSync(opts.out, { recursive: true })

function sleep(ms) {
  return new Promise(function (done) {
    setTimeout(done, ms)
  })
}

// The game goes to the page over a local server: it is too big for the
// debugging connection.
function serve(html) {
  var server = http.createServer(function (req, res) {
    if (req.url === "/game") {
      fs.createReadStream(opts.file).pipe(res)
    } else if (req.url === "/emu.js") {
      res.setHeader("Content-Type", "text/javascript")
      res.end(emulator)
    } else if (req.url === "/") {
      res.setHeader("Content-Type", "text/html")
      res.end(html)
    } else {
      res.statusCode = 404
      res.end()
    }
  })
  return new Promise(function (done) {
    server.listen(0, "127.0.0.1", function () {
      done(server)
    })
  })
}

var emulator = source.read({ test: true })
var PAGE =
  "<!doctype html><html><body style='margin:0;background:#000'>" +
  "<div id='game' style='width:960px;height:544px'></div>" +
  "<script>window.PSP_TEST_HOOK=function(r){window.emu=r}</script>" +
  "<script src='emu.js'></script></body></html>"

function locate(text) {
  return String(text).replace(/https?:[^ )]*emu\.js:(\d+)/g, function (_all, n) {
    return source.locate(Number(n))
  })
}

/* eslint-disable no-console */
async function main() {
  var server = await serve(PAGE)
  var profile = fs.mkdtempSync(path.join(os.tmpdir(), "psp-chrome-"))
  var chrome = childProcess.spawn(
    CHROME,
    [
      "--headless=new",
      "--mute-audio",
      "--no-first-run",
      "--no-default-browser-check",
      "--allow-file-access-from-files",
      "--window-size=960,544",
      "--remote-debugging-port=" + (opts.port || 0),
      "--user-data-dir=" + profile,
      "about:blank",
    ],
    { stdio: "ignore" }
  )
  var failed = false
  var id = 0
  var waiting = {}
  var portFile = path.join(profile, "DevToolsActivePort")
  var ws
  var n

  function finish() {
    chrome.kill()
    server.close()
    setTimeout(function () {
      fs.rmSync(profile, { recursive: true, force: true })
      process.exit(failed ? 1 : 0)
    }, 500)
  }
  process.on("SIGINT", finish)
  process.on("SIGTERM", finish)

  function send(method, params) {
    return new Promise(function (done) {
      id = id + 1
      waiting[id] = done
      ws.send(JSON.stringify({ id: id, method: method, params: params || {} }))
    })
  }

  async function evaluate(expression) {
    var r = await send("Runtime.evaluate", {
      expression: expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (r.error || r.result.exceptionDetails) {
      failed = true
      console.log(
        "ERROR " +
          locate(
            r.error
              ? r.error.message
              : (r.result.exceptionDetails.exception || {}).description ||
                  r.result.exceptionDetails.text
          )
      )
      return undefined
    }
    return r.result.result.value
  }

  // Real events: Chrome only lets the sound start in a gesture of the user.
  function key(type, code, ctrl) {
    var codes = {
      Space: 32,
      Enter: 13,
      Escape: 27,
      Tab: 9,
      Backspace: 8,
      ArrowLeft: 37,
      ArrowUp: 38,
      ArrowRight: 39,
      ArrowDown: 40,
    }
    return send("Input.dispatchKeyEvent", {
      type: type === "keydown" ? "rawKeyDown" : "keyUp",
      code: code,
      key: /^(Key|Digit)/.test(code) ? code.slice(-1).toLowerCase() : code,
      windowsVirtualKeyCode: codes[code] || code.charCodeAt(code.length - 1),
      modifiers: ctrl ? 2 : 0,
    })
  }

  async function click(x, y) {
    var types = ["mousePressed", "mouseReleased"]
    var k
    for (k = 0; k < 2; k++) {
      await send("Input.dispatchMouseEvent", {
        type: types[k],
        x: x,
        y: y,
        button: "left",
        clickCount: 1,
      })
    }
  }

  var chosen = null

  try {
    for (n = 0; n < 100 && !fs.existsSync(portFile); n++) {
      await sleep(100)
    }
    var port = fs.readFileSync(portFile, "utf8").split("\n")[0]
    var list = await (await fetch("http://127.0.0.1:" + port + "/json")).json()
    ws = new WebSocket(
      list.filter(function (t) {
        return t.type === "page"
      })[0].webSocketDebuggerUrl
    )
    await new Promise(function (done) {
      ws.onopen = done
    })
    ws.onmessage = function (event) {
      var m = JSON.parse(event.data)
      if (m.id && waiting[m.id]) {
        waiting[m.id](m)
        delete waiting[m.id]
      } else if (m.method === "Runtime.consoleAPICalled") {
        console.log(
          "console." +
            m.params.type +
            ": " +
            m.params.args
              .map(function (a) {
                return a.value === undefined ? a.description : a.value
              })
              .join(" ")
        )
      } else if (m.method === "Runtime.exceptionThrown") {
        failed = true
        console.log(
          "EXCEPTION " +
            locate(
              (m.params.exceptionDetails.exception || {}).description ||
                m.params.exceptionDetails.text
            )
        )
      } else if (m.method === "Page.fileChooserOpened") {
        send("DOM.setFileInputFiles", {
          files: [chosen],
          backendNodeId: m.params.backendNodeId,
        })
      } else if (m.method === "Log.entryAdded") {
        console.log("log: " + m.params.entry.level + " " + m.params.entry.text)
      }
    }
    await send("Runtime.enable")
    await send("Log.enable")
    await send("Page.enable")
    if (opts.es5) {
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: require("./es5only.js").source,
      })
    }
    if (opts.webgl1) {
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source:
          "var g=HTMLCanvasElement.prototype.getContext;" +
          "HTMLCanvasElement.prototype.getContext=function(t){" +
          "return t==='webgl2'?null:g.apply(this,arguments)}",
      })
    }
    // What the page downloads goes to --out
    await send("Page.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: path.resolve(opts.out),
    })
    // --window-size counts the frame of the window
    await send("Emulation.setDeviceMetricsOverride", {
      width: 960,
      height: 544,
      deviceScaleFactor: 1,
      mobile: false,
    })
    await send("Page.navigate", {
      url: opts.page
        ? "file://" + path.resolve(opts.page)
        : "http://127.0.0.1:" + server.address().port + "/",
    })
    await sleep(500)
    for (n = 0; n < 100; n++) {
      if ((await evaluate("document.readyState")) === "complete") {
        break
      }
      await sleep(100)
    }
    if (opts.file && !opts.page) {
      await evaluate(
        "fetch('/game').then(function(r){return r." +
          (opts.buffer ? "arrayBuffer" : "blob") +
          "()}).then(function(b){" +
          "var c=" +
          opts.config +
          ";c.container='game';c.gameFile=b;" +
          "c.cbStarted=function(){window.started=true};" +
          "embedPlayStationPortable(c)})"
      )
    }
    for (n = 0; n < JSON.parse(opts.steps).length; n++) {
      var step = JSON.parse(opts.steps)[n]
      if (step.wait) {
        await sleep(step.wait)
      }
      if (step.until) {
        var end = Date.now() + (step.timeout || 60000)
        while (!(await evaluate("!!(" + step.until + ")")) && Date.now() < end) {
          await sleep(100)
        }
        if (Date.now() >= end) {
          failed = true
          console.log("TIMEOUT until " + step.until)
        }
      }
      if (step.down || step.press) {
        await key("keydown", step.down || step.press, step.ctrl)
      }
      if (step.press) {
        await sleep(100)
      }
      if (step.up || step.press) {
        await key("keyup", step.up || step.press, step.ctrl)
      }
      if (step.choose) {
        chosen = path.resolve(step.choose)
        await send("Page.setInterceptFileChooserDialog", { enabled: true })
      }
      if (step.click) {
        await click(step.click[0], step.click[1])
      }
      if (step.eval && opts.page) {
        failed = true
        console.log("eval only works in the page of this tool, without --page")
      } else if (step.eval) {
        console.log(
          "eval " +
            step.eval +
            " = " +
            JSON.stringify(
              await evaluate("window.emu(" + JSON.stringify(step.eval) + ")")
            )
        )
      }
      if (step.evalPage) {
        console.log(
          "page " +
            step.evalPage +
            " = " +
            JSON.stringify(await evaluate(step.evalPage))
        )
      }
      if (step.shot) {
        var shot = await send("Page.captureScreenshot", { format: "png" })
        var file = path.join(opts.out, step.shot + ".png")
        fs.writeFileSync(file, Buffer.from(shot.result.data, "base64"))
        console.log("shot " + file)
      }
    }
  } catch (e) {
    failed = true
    console.log(e)
  }
  finish()
}
main()
