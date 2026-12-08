# PopupBookAR

Prototype augmented reality for civic engagement, exploring two ideas:

- **World Lens** — see public data (trees, permits, crashes, boundaries) where it is in the world around you,
  with layers discovered through ArcGIS Hub.
- **Community Designer** — design a neighbourhood park on a table top with physical cards that pop up into
  3D models, a budget, and a score.

The project has two implementations:

| | Where | Status |
|---|---|---|
| **Web prototype** | [`web/`](web/) | Working. This is where ideas are tried first. |
| **Unity app** | `Assets/`, `Packages/`, `ProjectSettings/` | Compiles on Unity 6, but art assets are missing (see below). The native app will be rebuilt from the web prototype once its design settles. |

## Web prototype

**Live:** https://ajturner.github.io/PopupBookAR/ (rebuilt and published by GitHub Actions on each merge to
`main` that touches `web/`). Open it on a phone to use the camera, location and compass; no local server needed.

```bash
cd web
npm install
npm run dev          # http://localhost:5173
```

Both experiences run on a laptop with no camera or sensors: the lens opens in a preview around the
U.S. Capitol, and the designer opens on a virtual table with draggable cards.

To use a phone's camera, location and compass the page must be served over HTTPS:

```bash
npm run dev:phone    # HTTPS on your local network with a self-signed certificate
```

| Command | What it does |
|---|---|
| `npm test` | Unit tests: geographic math, Hub result ranking, game rules, marker pose solving |
| `npm run build` | Type-check and build to `web/dist` (static files, deployable anywhere) |
| `npm run test:e2e` | Drives the built site in headless Chromium. Needs network access for the lens checks; first run needs `npx playwright install chromium` |

### World Lens

- **Near you**: finds the Hub sites whose area covers your location and searches the most-used one for
  feature layers. Every layer is asked how many features it has within 250 m; layers are sorted by that,
  and the ones with nothing nearby are tucked away.
- **Sources**: choose which Hub sites to look in. *Near you* ranks local sites by how much they are used,
  *Favorites* are sites you have starred, and *Search* finds a site by name, place or address
  (e.g. `opendata.dc.gov`). Several sources are searched together. A source that doesn't cover where you
  are is skipped until it does.
- **Events near you**: upcoming public Hub events within 3 km appear as their own purple markers.
- Sources, favorites and the layers you had on are remembered on the device. Signing in to ArcGIS, to
  share them across devices, is not built yet.
- Each layer describes itself (geometry type, id and label fields, symbol colour), so adding one needs no
  configuration. Points become pins; lines and polygon boundaries are drawn on the ground.
- Three viewing modes, chosen automatically:
  - **AR** (WebXR `immersive-ar`): Chrome on an ARCore-capable Android phone.
  - **Camera**: camera feed steered by the compass, for iPhone and other browsers without WebXR.
  - **Preview**: drag to look around; no permissions needed.
- Markers are aligned to true north from the compass, with a manual trim under **Align**. Compass and
  location readings are steadied so the view doesn't shake: in AR, north is a running average of the
  compass against the phone's own motion tracking.
- **Match a marker** (under **Align**): tap a marker, then tap where the thing it marks really is, and
  everything moves to fit. A second match at least 5 m away corrects rotation too. Matches last until you
  re-anchor or change mode.
- In AR the phone finds the real ground instead of assuming its height, and holds the scene to a world
  anchor so it follows the phone's own tracking corrections (Chrome on Android, where supported).
- The nearest features in view are named on screen with their distance. Labels keep a constant size, never
  overlap, and stack in rows where features line up.
- Further away means smaller and fainter, and rings on the ground mark 10, 25, 50 and 100 m. Markers are
  not hidden behind real buildings: that needs depth sensing, which is not built.
- Lines are drawn as ribbons on the ground and areas get a low wall along their boundary; both are named
  at the point nearest you. The areas you are standing in are named at the top of the view.
- The lens reads [Parfocal](https://github.com/ajturner/parfocal) links, the URL convention shared with FieldKey,
  NatureScope, explore and PocketMaps. For example:
  `lens.html?lat=38.8929&lng=-77.0021&label=Capitol+Hill&src.trees=dc-trees&subject=inaturalist/taxon/54768&filter.trees.DBH=10..`
  opens at that place (not your own location, unless you are within 5 km of it), shows DC's street trees 10 inches
  across or wider, and highlights American hornbeams in gold. `from` and `return` add a button back to the app that
  sent you. `src=` also takes a layer URL, an ArcGIS Online item id or a Hub site (`src=opendata.dc.gov`; the older
  `catalog=` still works). Layers from a link aren't remembered for the next visit.
- A tree's details link on to FieldKey ("Learn to recognize it") and NatureScope ("The story of this spot") at the
  tree's own position. The lens never puts your location into a link.
- `web/src/shared/parfocal.ts` and `parfocal-sources.json` are copied unchanged from the Parfocal repo; update them
  there and copy them again.

### Community Designer

- Cards carry ArUco markers. Print the deck from the **Print cards** page at 100% scale.
- The whole game is data in [`web/src/designer/deck.ts`](web/src/designer/deck.ts): card costs, what each
  contributes to Play, Nature, Comfort, Access and Community, and how neighbouring cards help or hinder.
- **Save design** downloads the layout and its score as JSON. Submitting designs to a Hub site is not built yet.

### Not yet verified

Everything above is exercised automatically in a desktop browser, including the camera code paths with a
simulated camera. **Nothing has been tried on a physical phone yet**, so AR mode, compass alignment and
tracking of printed cards under real lighting are untested.

## Next steps

The running list is in [`TODO.md`](TODO.md).

## Unity app

The plan for turning the prototype into a native app is in
[`docs/native-app-plan.md`](docs/native-app-plan.md).

Open the repository root with **Unity 6000.6.11f1**. Packages (AR Foundation 6.6, ARKit, ARCore) resolve
from `Packages/manifest.json`.

Scripts compile, and `PopupBookAR ▸ Validate Scenes and Prefabs` in the editor menu (or
`Unity -batchmode -quit -projectPath . -executeMethod ProjectSetup.ConfigureAndValidate`) reports what
scenes and prefabs are missing. The app cannot run yet because these were never committed:

- the card reference image library used by the Community Designer scene
- the 3D models, materials and audio behind the prefabs
- the TextMesh Pro font asset used by marker labels

Before a device build, also install the iOS or Android build module and enable ARKit / ARCore under
**Project Settings ▸ XR Plug-in Management**.
