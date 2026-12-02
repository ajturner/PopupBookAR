# Native app: architecture and plan

Status: proposed, December 2026. Nothing in this document is built yet.

## Why go native

The web prototype in [`web/`](../web) proves the experience, and is where the design keeps changing.
It has two limits that only a native app removes:

- **Positioning.** A phone's GPS is 5–10 m off and its compass 10–20° off, so a tree's marker sits
  metres from the tree. The web app softens this with smoothing and with matching markers by hand.
  A visual positioning service places the phone to about a metre and a degree or two, automatically.
- **iPhone and iPad.** Safari has no WebXR, so on Apple devices the web app runs in camera mode only:
  the view is steered by the compass, with no motion tracking, no ground detection and no world
  anchor. Those web features exist but only run in Chrome on Android. The test devices for this
  project are an iPhone and an iPad, so they cannot be exercised here at all.

## Decisions

| Decision | Choice | Why |
|---|---|---|
| Engine | Unity 6 with AR Foundation | The project already exists and compiles (AR Foundation 6.6.2, ARKit and ARCore packages installed). One codebase for iOS and Android. |
| Positioning | ARCore Geospatial API, through ARCore Extensions for AR Foundation | Works on iOS as well as Android. Matches the camera image against Street View imagery; also provides terrain and rooftop heights and building shapes for occlusion. |
| First platform | iOS (iPhone, then iPad layout) | The devices on hand are Apple. Android follows from the same project when a device is available. |
| Where design happens | The web prototype | A change shows on a phone in seconds. Native takes over only what the web cannot do. |
| Data access | ArcGIS REST and Hub APIs called directly, as the web app does | No SDK needed for search, counts and feature queries. The ArcGIS Maps SDK for Unity can be added later if a 3D basemap is wanted. |
| Sign-in | Deferred | Favourites and sources stay on the device, as on the web, until ArcGIS sign-in is designed. |

Alternatives considered:

- **A native shell around the web app**, with the native side supplying the precise position to a web
  view. Reuses everything and iterates fastest, but syncing the camera and pose between native and web
  is fiddly and may bring the jitter back. Worth trying only if the Unity port proves too slow.
- **ARKit geo-tracking.** Apple's equivalent, but iOS-only, limited to a list of cities, and not
  exposed by AR Foundation. Geospatial covers iOS anyway.
- **Separate Swift and Kotlin apps.** Twice the work for no benefit at this stage.

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│  Experience (Unity scenes and UI)                            │
│  World Lens · Community Designer                             │
├──────────────────────────────────────────────────────────────┤
│  Presentation                                                │
│  markers · labels · lines and areas · range rings · sheets   │
├───────────────────────────┬──────────────────────────────────┤
│  Core logic (plain C#,    │  Positioning (one interface)     │
│  no Unity types)          │  ├ Geospatial  (device, outdoors)│
│  ranking · counts ·       │  ├ GPS+compass (fallback)        │
│  sources · label layout · │  ├ Simulated   (editor)          │
│  matching · deck rules    │  └ Replay      (recorded walk)   │
├───────────────────────────┴──────────────────────────────────┤
│  Data: Hub search · feature queries · events · local storage │
└──────────────────────────────────────────────────────────────┘
```

The two parts that matter most for iteration speed:

- **Core logic is plain C#.** It mirrors the tested TypeScript modules one for one, so it runs in
  Unity's edit-mode tests in seconds, without a device or a scene.

  | Web module (`web/src/lens/`) | Does |
  |---|---|
  | `hub.ts` | Finds and ranks Hub sites and layers |
  | `nearby.ts` | Counts features near you, orders layers by that |
  | `sources.ts` | Chosen and favourite sites, and which apply here |
  | `events.ts` | Upcoming Hub events near you |
  | `view.ts` | Marker size and fade with distance, which labels show |
  | `shapes.ts` | Nearest point on a line, inside-an-area test |
  | `smoothing.ts` | Steadies compass and location readings |
  | `calibration.ts` | Fits the scene to markers matched by hand |
  | `designer/rules.ts`, `deck.ts` | Card game scoring |

  `view.ts`, `shapes.ts`, `smoothing.ts` and `calibration.ts` arrive with the AR usability work in
  pull request #3.

- **Positioning is one interface with four sources.** Everything above it asks "where am I, which
  way am I facing, how sure are you" and does not care which source answers. That is what lets most
  work happen in the editor.

Content is data, not code: starter layers, marker styling and the card deck load at run time, so
changing them needs no rebuild or reinstall.

## Working quickly

A device build takes minutes, so the plan is built around not needing one.

1. **Design on the web first.** New interactions are tried in the web prototype and ported once they
   settle.
2. **Port logic with its tests.** The web modules above have unit tests; the same cases are ported as
   Unity edit-mode tests and act as the specification.
3. **Play mode on the Mac.** The simulated source takes a latitude and longitude, like `?lat=&lon=` on
   the web. Everything except positioning accuracy can be worked on this way.
4. **Replay for demos and regression.** A walk recorded on a device (poses and location over time)
   replays in the editor or on a phone indoors, where live positioning does not work. This is also how
   the app is shown in a meeting room.
5. **Builds made by a machine.** A GitHub Action builds iOS on each merge to `main` and uploads to
   TestFlight; a demo is then "install from this link". Local Xcode builds cover the time before that
   is set up.

## Phases

Each phase ends with something that can be shown.

| Phase | What gets built | Done when |
|---|---|---|
| 1. Skeleton on a phone | iOS build module, signing, an empty AR scene on the iPhone; positioning interface with GPS+compass and simulated sources | The app installs on the iPhone and shows a marker at a typed-in location |
| 2. Core logic | The modules in the table above ported to C# with their tests | Edit-mode tests pass; Play mode lists layers near a simulated location with counts |
| 3. World Lens, parity with web | Markers, labels with distance, lines and areas, sources and favourites, events | The lens on the iPhone does what the web lens does, with ARKit motion tracking instead of the compass alone |
| 4. Precise positioning | Geospatial source; terrain heights; fallback when it is unavailable | Outdoors on a street with Street View, a tree's marker sits within about a metre of the tree without matching by hand |
| 5. Occlusion | Building shapes from Geospatial; device depth where the hardware has it | Markers behind a building are hidden or dimmed |
| 6. Distribution and demo | TestFlight pipeline; recorded-walk replay | A tester installs from a link; the lens can be demonstrated indoors |
| 7. Community Designer | Card tracking with ARKit image tracking; rules from the shared deck data | The tabletop game plays on the iPad |

Phases 1–3 need nothing but the Mac and the iPhone. Phase 4 is the first that needs a Google account.

## What is needed before starting

- **Unity iOS Build Support and Xcode.** The Unity install (6000.6.11f1) currently has only the Mac
  and WebGL modules.
- **Apple Developer Program membership** for TestFlight. Without it, builds can still be installed
  from Xcode on your own devices, but expire after a few days.
- **A Google Cloud project with the ARCore API enabled** (phase 4).
- **Missing art.** The Unity project compiles but 39 asset references are missing (image library,
  models, materials, audio, a font); see the README. The lens does not need them; the Community
  Designer does.

## To verify early

These are assumptions, not yet checked:

- That the current ARCore Extensions release supports AR Foundation 6.6 on iOS. If it lags, phase 4
  waits on it or the project pins an older AR Foundation.
- Geospatial coverage and accuracy in the places this will be demonstrated. It depends on Street View
  imagery and works poorly indoors, at night, and where the street has changed.
- ARCore API quotas and terms for the expected number of users.
- Whether the test iPhone and iPad have LiDAR. If so, phase 5 can also hide markers behind nearby
  objects such as cars and people, not only buildings.

## Out of scope for now

- Android builds, until there is a device to test on.
- ArcGIS sign-in and syncing favourites across devices.
- Recognising individual objects (snapping a marker to the nearest real tree trunk).
- Submitting Community Designer layouts to a Hub site.
