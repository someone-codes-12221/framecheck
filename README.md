# framecheck

Engine-agnostic `<canvas>` and WebGL visual verification CLI with contact-sheet generation, blank/frozen frame detection, pixel diffing, and MCP server mode.

DOM test tools can't tell whether a `<canvas>` or WebGL scene is actually animating, and feeding raw full-resolution screenshots into AI coding agents burns context tokens. `framecheck` captures a burst of frames from any URL or local HTML path, stitches them into one compact contact-sheet PNG, flags blank/frozen sequences and runtime errors, and returns crisp JSON or exit codes.

Works with vanilla HTML5 Canvas, Three.js, PixiJS, Phaser, and any WebGL app.

## Demo

![2D arena contact sheet](docs/demo-real-game.png)
*2x2 contact sheet captured from [fixtures/scene-demo.html](fixtures/scene-demo.html) (`--frames 4 --interval-ms 250`, exit `0`, `canvasFound: true`, zero blank/frozen frames or errors).*

| Animated (`exit 0`) | Frozen (`exit 1`) |
| --- | --- |
| ![Animated contact sheet](docs/demo-animated.png) | ![Frozen contact sheet](docs/demo-frozen.png) |
| Moving shape passes blank/freeze checks | Identical frames flagged with amber border |

## Quickstart

> **Note:** Publishing to the npm registry is pending; install or run directly from GitHub in the meantime.

```bash
# 1. Install Chromium for playwright-core (one-time)
npx playwright-core install chromium

# 2. Verify a live URL or local HTML file/directory
npx github:someone-codes-12221/framecheck http://localhost:5173
npx github:someone-codes-12221/framecheck fixtures/animated.html --frames 4 --interval-ms 120 --json
```

## CLI Reference

```text
Usage:
  framecheck <url> [--frames 6] [--interval-ms 250] [--selector canvas]
                   [--width 1280] [--height 720] [--out framecheck-sheet.png]
                   [--cols 3] [--click <selector>] [--wait-ms 0]
                   [--fail-on-blank] [--fail-on-freeze] [--fail-on-error] [--json]
  framecheck diff <baseline.png> <current.png> [--out framecheck-diff.png]
                  [--threshold 0.05] [--json]
  framecheck mcp

Commands:
  <url>           Capture animated frames, detect blank/frozen frames & errors
  diff            Compare baseline.png against current.png
  mcp             Run zero-dependency JSON-RPC 2.0 stdio MCP server

Options:
  -h, --help      Show this help message and exit
  -v, --version   Show version and exit
```

### Start Screens / Menus

Use `--click` and `--wait-ms` to dismiss a title overlay or start button before capturing frames:

```bash
npx -y github:someone-codes-12221/framecheck http://localhost:5173 --click "#title-play-btn" --wait-ms 500 --json
```

### Exit Codes

| Code | Meaning |
| --- | --- |
| `0` | Healthy — no blank/frozen frames, no console/page errors, or diff within threshold |
| `1` | Visual QA failure — blank canvas, frozen animation, console/page error, or pixel diff exceeded |
| `2` | Invalid CLI arguments, missing file, dimension mismatch, navigation failure, or runtime error |

## MCP Server Mode

Add `framecheck` to your MCP client configuration (exposes `framecheck` — including `click` and `waitMs` — and `framecheck_diff` tools over newline-delimited JSON-RPC 2.0 stdio):

```json
{
  "mcpServers": {
    "framecheck": {
      "command": "npx",
      "args": ["-y", "github:someone-codes-12221/framecheck", "mcp"]
    }
  }
}
```

## GitHub Actions Example

```yaml
name: visual-qa
on: [push, pull_request]
jobs:
  framecheck:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npx playwright-core install --with-deps chromium
      - run: npx -y github:someone-codes-12221/framecheck dist/index.html --frames 6 --interval-ms 200 --json
```

## Contributing

1. Run `npm install` and `npx playwright-core install chromium`.
2. Run `npm test` to build with strict TypeScript and run all unit, CLI, and MCP tests.
3. Keep `process.stdout` strictly reserved for JSON / JSON-RPC when `--json` or `mcp` mode is active.

## License

[MIT](LICENSE)
