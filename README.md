# Beach Buggy Turbo

A complete browser-based 3D arcade racing game built with Three.js and Vite. Race a detailed beach buggy around a closed island circuit against seven AI rivals.

## Run

```bash
npm install
npm run dev
```

Open the Vite preview URL. For a production build:

```bash
npm run build
npm run preview
```

## Controls

- **Steer:** tilt your phone after enabling **GYRO STEERING**, use the on-screen left/right buttons, or use **← → / A D** on a keyboard.
- **Brake:** hold the red **BRAKE** button, or press **↓ / S / Space**. Braking while steering initiates a drift.
- **Throttle:** always on during a race, as in the requested arcade control scheme.
- **Pause:** **Esc** or **P**.
- **Quality:** use the menu button to cycle High, Medium, and Low rendering settings.

On iOS, gyroscope access requires permission from a user gesture. Tap **ENABLE GYRO STEERING** to grant it. Tap the gyro button while it is active to re-calibrate straight-ahead steering.

## Game features

- Closed Catmull-Rom island circuit with kerbs, tire barriers, start gantry, checker line, boost pads, laps, positions, best-lap timing, wrong-way warning, and minimap.
- Eight distinct buggies with animated wheels, steering, body roll, brake lights, emissive underglow, exhaust flames, and AI racing lines.
- High-poly rounded bodywork and procedural PBR surfaces with generated albedo, normal, and roughness maps.
- Instanced palms, rocks, grass, tire stacks, umbrellas, crates, and cones.
- PMREM image-based lighting from a procedural sky, shadow mapping, ACES filmic tone mapping, bloom, emissive materials, and clearcoat paint.
- A planar-reflection ocean with animated ripples and sun glitter, plus distance fog, mist billboards, light shafts, clouds, smoke, dust, sparks, and boost particles.
- Quality presets reduce reflection, shadow, bloom, and pixel-ratio costs on smaller devices.

## Source layout

- `src/main.js` — renderer, game state, race logic, camera, HUD, and post-processing
- `src/vehicle.js` — arcade vehicle physics, AI, boosts, and lap progress
- `src/car.js` — procedural buggy model and material-batched geometry
- `src/track.js` — circuit spline, road, barriers, gantry, and boost pads
- `src/world.js` — island, reflective ocean, vegetation, props, fog, and clouds
- `src/textures.js` — procedural PBR texture generation
- `src/controls.js` — gyroscope, touch, and keyboard input
- `src/particles.js` — GPU point-sprite particle pools
- `src/sky.js` — sky dome and image-based lighting environment

All visual assets are generated locally; the game does not require external model or texture downloads.
