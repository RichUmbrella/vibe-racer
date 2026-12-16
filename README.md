# Vibe Racer

**An arcade kart racer where the coding agents race each other.**

Ten AI-model mascots go wheel to wheel through a sunny seaside circuit. Drift for mini-turbos, throw Stack Traces and Bug Reports, and grab "usage reset" boxes, all while the crowd in the stands cheers you on.

![Title screen](docs/screenshots/title.jpg)

## Download and play

Grab the latest build from the [Releases page](https://github.com/RichUmbrella/vibe-racer/releases/latest):

- **Linux:** `VibeRacer-x86_64.AppImage`. Make it executable (`chmod +x VibeRacer-x86_64.AppImage`), then run it. It opens fullscreen in a Chromium-based browser that's already installed (Chromium, Chrome, Brave, Edge, Vivaldi or Helium), with its own profile. If none is installed it falls back to Firefox, then to your default browser.
- **Any OS:** `VibeRacer.html` is the whole game in one file. Open it in a modern desktop browser; Chrome, Edge or another Chromium-based browser works best.

The first click or key press switches to fullscreen.

## Features

- **10 racers**, each with their own speed, acceleration, handling and weight: Claude, ChatGPT, Codex, Gemini, Grok, Llama, DeepSeek, Mistral, Copilot and Qwen.
- **Drifting with mini-turbos**:
  - Hop into a corner and hold the drift.
  - The sparks charge blue, then orange, then purple.
  - Let go for a boost.
- **Six coding-themed items**:

  | Item | What it does |
  |---|---|
  | Hot Reload | A burst of speed |
  | Stack Trace | Fires straight ahead and bounces off walls |
  | Bug Report | Homes in on the racer ahead of you |
  | Merge Conflict | A trap you drop behind you |
  | Try / Catch | A shield that blocks one hit |
  | Rate Limit | Slows down everyone ahead of you |

- **Two ways to race**:
  - **Grand Prix:** four races, scored on points.
  - **Single race:** one race at Rookie, Pro or Legend difficulty.
- **A lively circuit**:
  - Grandstands packed with mini mascots.
  - Parody AI billboards, such as *Download More RAM* and *AGI Next Week*.
  - Windmills, hot-air balloons, a blimp and boats.
  - Victory dances for the top four.
- **Controls:** keyboard or gamepad. The cursor hides while you race.
- **No assets to download.** All models are built in code with [three.js](https://threejs.org), textures are generated, and every sound is synthesized live with Web Audio.

| | |
|---|---|
| ![Choose your racer](docs/screenshots/racers.jpg) | ![Starting grid](docs/screenshots/grid.jpg) |
| ![On track](docs/screenshots/track.jpg) | ![Results](docs/screenshots/finish.jpg) |

## Controls

| Action | Keyboard | Gamepad |
|---|---|---|
| Accelerate | W / ↑ | A / RT |
| Brake / reverse | S / ↓ | B / LT |
| Steer | A D / ← → | Left stick / D-pad |
| Hop & drift | Space | RB / X |
| Use item | E / Shift / K | LB / Y |
| Look back | C | Back |
| Pause | Esc / P | Start |

## Run from source

The game is plain ES modules with no build step. Its only dependency is three.js.

```sh
npm install
python3 -m http.server 8765 --bind 127.0.0.1
# open http://127.0.0.1:8765
```

To build the release files:

```sh
python3 tools/build_single.py     # dist/VibeRacer.html
python3 tools/build_appimage.py   # dist/VibeRacer-x86_64.AppImage
```

`build_appimage.py` needs `mksquashfs`. It copies the AppImage runtime from an AppImage you already have: pass `--runtime <file>` or put one in `~/Applications`.

## Disclaimer

Vibe Racer is an unofficial fan parody. It is not affiliated with, sponsored by or endorsed by Anthropic, OpenAI, Google, xAI, Meta, DeepSeek, Mistral AI, Microsoft, Alibaba or any other company. Product names belong to their owners and are used here only for parody. The racers are original cartoon mascots, the billboards are jokes, and the game is free.

## License

[MIT](LICENSE)
