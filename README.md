# Projector AR Studio

Turn any projector into a light show that fits your room. Map walls, drawers and lamps, then run everything from your phone.

![Projector AR Studio demo](docs/demo.gif)

## Quick start

You need Node 22 or newer, and a projector connected to your computer.

```sh
npm install && npm start
```

The terminal prints two links. Use another port with `PORT=4000 npm start`.

| Page | Open it on | What it does |
| --- | --- | --- |
| `/projector` | The computer (`http://localhost:3333/projector`) | Draws the show. Drag the window to the projector and press `F` for fullscreen. |
| `/remote` | Your phone, on the same Wi-Fi | Switches scenes, triggers splashes, and sets brightness, sound and tempo. Scan the QR code on the projector page to open it. |

Both pages stay in sync over a WebSocket. You can open more than one of each.

## Map your room with your phone

1. On the phone, tap **Scan room**. The projector shows four square markers, one near each corner of its picture.
2. Hold the phone **right beside the projector lens** and take a photo that shows all four. From anywhere else, near and far objects will not line up.
3. The app finds the markers and works out how photo pixels map to projector pixels. If it misses one, tap it in the photo yourself, in any order.
4. Tap a dashed shape or any object. Or tap **Draw corners** and mark the four corners. Pick a role: wall, drawer, furniture or spotlight.
5. The shape lights up on the real object while you adjust it. **Save** keeps it, **Cancel** changes nothing.

The photo never leaves your phone.

Prefer the mouse? Press `C` on the projector page and drag corners by hand.

## Scenes

| Scene | Look |
| --- | --- |
| Starry Drop | Night sky, a falling drop, neon drawers |
| BASS Club | Neon graffiti, lightning, speaker cones |
| Analog Studio | Rainbow arch, vortex, VU meters |
| Altbau Glow | Warm brick light for quiet evenings |
| Nubes | A painted evening where two little clouds share a mate, kiss and dance. It has its own soundtrack and looks best with a **wall** shape. |

## Music

- **Demo beat** follows the tempo slider.
- **Live mic** follows the music in the room. The computer listens, not the phone. Browsers allow the mic on `localhost` only, so keep that page open. It passes the music on to every other screen, such as a cast projector.

## Keys on the projector page

| Key | Does |
| --- | --- |
| `F` | Fullscreen |
| `Space` | Play / pause |
| `←` `→` | Previous / next scene |
| `S` | Splash |
| `B` | Blackout |
| `C` | Calibration on / off |
| `H` | Keep controls open; while calibrating, hide or show the panel |

While calibrating, with a shape selected:

| Key | Does |
| --- | --- |
| Arrows | Move 1 px (`Shift`: 10 px) |
| `Tab` | Next corner or handle |
| `D` / `Delete` | Duplicate / delete |
| `Cmd/Ctrl+Z` | Undo |
| `Alt` + drag | Move without snapping |
| `Esc` | Deselect |

## Good to know

- Anyone on your Wi-Fi can open the remote. There is no password, so do not put the app on the open internet.
- Your room is saved in `room-layout.json`, which git ignores. Set `ROOM_LAYOUT_PATH` to use another file.
- Before the first scan is saved, the old room is copied to `room-layout.json.before-scan`. To go back, stop the app, copy it over `room-layout.json`, and start again.

## Development

```sh
npm run dev    # live reload
npm test       # unit tests
npm run build  # type check and production build
```

Built with TypeScript, React, Vite, Express and `ws`. All visuals are canvas drawings and all sounds are made in the browser.

## License

[MIT](LICENSE)
