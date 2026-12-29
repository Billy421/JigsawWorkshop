# Jigsaw Workshop

A client-side **TypeScript + WebGL 2** jigsaw puzzle web application that runs completely locally in your browser — no backend or account required.

- **Live Demo:** [Play Jigsaw Workshop on GitHub Pages](https://billy421.github.io/JigsawWorkshop/)
- **Offline Download:** Download the latest portable ZIP from [GitHub Releases](https://github.com/Billy421/JigsawWorkshop/releases/latest), unzip it, and open `index.html` directly in your browser (no Node.js or web server required).

> **Languages:** The UI and built-in online help (`F1` or `?`) are available in **English and German** (detected automatically from your browser language, switchable anytime in **Display → Language**, or via `?lang=en` / `?lang=de`).

---

## Features

### WebGL 2 Rendering & Tactile Feel
- Hardware-accelerated WebGL 2 rendering with realistic 2.5D die-cut bevels and visible cut-edge thickness
- Contact shadows, lifted shadows while dragging, and smooth lift/drop animations
- Configurable table surfaces (felt, cutting mat, slate, wood, cork, linen, travertine, watercolor paper, or solid color) with automatic contrast recommendation
- Synthesized cardboard and wood click sounds via the Web Audio API (no external audio assets required)
- Puzzle completion celebration with upright/center animation, light sweep, and chord

### Cut Styles, Woodcut Whimsies & Custom Shapes
- Multiple piece-generation algorithms: **Classic**, **Woodcut** (Voronoi), and **One Point**
- Built-in `.jpt` cut presets plus an interactive **Shape Editor** with live preview and `.jpt` XML import/export
- Optional **Whimsy** figure pieces with selectable themes
- Custom outer silhouettes for woodcut puzzles: built-in shapes, custom `.svg` contours, automatic alpha-channel contour detection for transparent PNG/WebP images, and in-browser subject cutout (Flood-Fill, GrabCut, or optional on-demand SAM AI segmentation) with brush and manual contour editing

### Gameplay & Sorting Boxes
- Resolution-aware piece count slider up to **10,000 pieces**
- Optional grid start layout and random piece rotation
- Floating, zoomable, aspect-locked **Reference Image** (`Space`)
- Undo/Redo history (up to 1,000 steps)
- Color-coded sorting boxes `1`–`9` plus expandable boxes `A`–`Z` with custom names/colors, hover previews, and a quick drop-target mode
- Full mouse and touchpad support (smooth wheel/pinch zoom, rotation accumulator, edge auto-scroll, arrow/zoom keys, multi-select)

### Image Sources & Local Library
- **Local images:** JPEG, PNG, WebP, AVIF via file picker, drag & drop, or clipboard paste (`Ctrl+V`)
- **Built-in sample image:** Ready to play immediately (CC0 from Wikimedia Commons)
- **License-free online search:** Wikimedia Commons, SMK Art Museum (CC0), NASA / Space (Public Domain via Wikimedia), plus optional Pexels and Pixabay (using your own free API key stored locally)
- **Local IndexedDB library:** Automatic saving with countdown, manual save (`Ctrl+S`), puzzle/image management, gameplay statistics & progress charts, and exact-same-pieces replay
- **Import / Export:** Portable `.jgwz` bundles (state, original image, cut config, box names, and stats) and classic `.jgw` save files

---

## Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (LTS / 20+ recommended) and npm
- A modern browser with **WebGL 2** support

### Commands

```bash
# Install dependencies
npm install

# Start the local development server (http://localhost:5173)
npm run dev

# Type-check and build the production bundle into dist/
npm run build

# Preview the production build locally
npm run preview

# Run the unit test suite
npm test
```

### Portable Single-File Build
Running `npm run build` uses a custom Vite plugin (`vite.config.ts`) that inlines JS, CSS, and built-in `.jpt` styles into `dist/index.html` and emits `dist/sample-data.js` alongside `dist/sample.jpg`. This allows opening `dist/index.html` directly via `file://` without a web server while keeping thumbnail previews working offline.

---

## URL Options

Optional query parameters can be appended to the URL (and combined, e.g. `?cheat&perf&debug`):

| Parameter | Description |
| --- | --- |
| `?lang=en` / `?lang=de` | Overrides the interface and online-help language for the current session (without overwriting your saved preference). |
| `?cheat` | Enables helper tools in the toolbar (hint, sort edges to box 9, unrotate, shape editor, colors, background image overlay, neighbor connections). |
| `?perf` | Shows a compact performance overlay (FPS, CPU frame time, draw calls) in the bottom-right corner. |
| `?debug` | Enables the debug popover with individual overlay toggles (bounding circles, polygon/clip/grid bounds, box free rectangles) and wireframe modes for tiles, die-cut bevels, and cut edges. |

---

## Privacy & External Requests

- **Local-first storage:** Your own images, saved puzzles, statistics, settings, and optional Pexels/Pixabay API keys are stored exclusively in your browser (`IndexedDB` / `localStorage`). Nothing is uploaded to any Jigsaw Workshop server, and there is no tracking or analytics.
- **External requests (on demand only):**
  - Online image searches connect directly from your browser to the selected provider (Wikimedia Commons, SMK, NASA via Wikimedia, Pexels, or Pixabay).
  - The optional interactive AI cutout (**SAM**) loads `@huggingface/transformers@3.5.1` from jsDelivr CDN and the `Xenova/slimsam-77-uniform` model only when explicitly activated.

---

## Credits

- **Built-in sample image (`public/sample.jpg`):** *Autumnal Retreat in Old Quebec - A Canvas of Fading Reds and Vibrant Oranges* by **Wilfredo Rodríguez (Wilfredor)** via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Autumnal_Retreat_in_Old_Quebec-_A_Canvas_of_Fading_Reds_and_Vibrant_Oranges.jpg), dedicated to the public domain under **CC0 1.0**.
- **Runtime dependency:** [`earcut`](https://github.com/mapbox/earcut) (ISC License).

---

## License

This project is licensed under the [MIT License](./LICENSE).
