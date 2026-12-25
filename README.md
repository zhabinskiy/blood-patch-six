# Patch Six

A small 3D game for the browser: plug six coloured cables into the matching holes. Every cable you
connect adds a layer to the music, and every round you finish brings another device to the desk.

### [▶ Play in browser](https://patch-six.tino.works/)

![The desk: a mixer board with six coloured cables, and a black box with six holes](docs/screenshot.jpg)

Written in [Blood](https://github.com/anomalyco/blood) and compiled to WebAssembly. There are no
model, texture or audio files: the models, textures and sounds are all generated when the page loads.

## How to play

| To | Do this |
| --- | --- |
| Pick up a cable | Click it. The tip follows your cursor. |
| Plug it in | Click the hole of the same colour. Dragging and releasing works too. |
| Drop it | Click an empty part of the desk. |
| Pull it out | Click a connected cable. |
| Shape the sound | Drag the knobs on the mixer. Double-click one to reset it. The switches below turn each effect on and off, and **POWER** and **MUTE** do what they say. |
| Compare two setups | Click the **A/B** switch. Each side remembers its own knobs and switches. |
| Get the next device | Finish all six and bring it in. The colours then spread over every device on the desk. |
| Patch freely | Finish all four rounds, or press **Skip to free patching** after any of them. Any cable then fits any hole. |
| Find the blends | In free patching, share the cables between exactly two devices. Each pair has its own extra layer. |

On a phone, drag a cable or its coloured mixer output directly onto the matching socket.
You can also tap the colour and then the socket. The camera moves closer to the first box
and follows your drag when more devices arrive. Reduced motion keeps the camera still.

The speaker button turns sound on and off. The counter in the top left shows the frame rate; click it
for details about rendering and audio. The game needs a browser with WebGL 2, and works with touch.

## Run it

The finished game is one self-contained file, `dist/index.html`, and it is kept in the repository.
The files next to it are only its icons and the picture shown when the link is shared.
Open it in a browser, or serve the folder:

```bash
python3 -m http.server --directory dist 8000
```

Then visit <http://localhost:8000>.

## Change it

You need Blood 0.0.19, Clang and LLD 20 or newer, and Python 3. `build.sh` looks for `clang-20`
and falls back to Homebrew LLVM. Set `BLOOD_CC` and `BLOOD_WASM_LD` to override the compiler
and linker. Run `blood pkg fetch` once in a new checkout to verify the locked dependencies.

```bash
./build.sh
```

```bash
blood test
```

`build.sh` rewrites `dist/index.html`. Commit that file with your change, so the
playable copy stays current. `./build.sh extra` also builds `build/hand.html`, an experiment where
you choose devices from a hand of cards.

| Folder | What is in it |
| --- | --- |
| `core/` | The game itself, tested natively: rope physics (`cables`), rules, feel and camera (`play`), the devices (`units`, `devices`) and their music (`tracks`), the banner between rounds (`banner`), knobs and switches (`dials`), models (`mesh`, `parts`, `layout`), engraving and wood (`art`), and `sound`. |
| `web/` | The browser side: the renderer (`view`), cable surface (`cord`), page exports (`exports`), browser imports (`gl`), GLSL (`shaders`), plus `host.js` and `page.html`. |

## Rendering and performance

The renderer uses temporal anti-aliasing. It combines samples across frames and stops drawing once
the picture settles. On desktop, it estimates the display refresh rate from browser frame times
and adjusts the scene resolution to keep up. On phones, the game limits rendering to 30 fps, holds
resolution steady for each viewport size and prepares audio as devices arrive.

Run `node tests/mobile.mjs` after building to test the compiled game in portrait and landscape.

To measure a repeatable cable drag, run this command with Node.js from the repository root.

```bash
node tests/benchmark.mjs
```

Open `build/benchmark.html` in the browser you want to test. Keep the tab visible and the pointer still.
After a four-second warm-up, the test measures ten seconds of rendered frames. It reports average fps,
95th percentile and worst frame times, output size and final scene resolution. Pass another built HTML
file as an argument to test an earlier version. Use the same window size, display and browser for both.

## Licence

[MIT](LICENSE). The game includes code from [Blood](https://github.com/anomalyco/blood) and icons from
[Lucide](https://lucide.dev); their licences are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
