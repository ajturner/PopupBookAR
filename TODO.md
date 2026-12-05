# To do

The running list of next steps. Tick items off as they land and add new ones as they come up.
The reasoning behind the native app items is in [`docs/native-app-plan.md`](docs/native-app-plan.md).

Last reviewed: 4 December 2026.

## Now

The web prototype has never run on a phone. Do this before porting anything, so the port starts from
a design that has been tried in the street.

- [ ] Run the web lens on the iPhone in camera mode (`npm run dev:phone`): location, compass alignment,
      labels, distance rings, areas, match-a-marker
- [ ] Run it in AR mode on an ARCore Android phone, if one can be borrowed: ground finding, world anchor,
      compass averaging
- [ ] Print the card deck at 100% and try card tracking on a table under ordinary indoor light
- [ ] Write down what felt wrong and turn each finding into an item below
- [ ] Deploy `web/dist` somewhere with HTTPS so the prototype can be opened from a link
      (`.github/workflows/web.yml` builds it already)

## Before native work starts

- [ ] Install Unity iOS Build Support for 6000.6.11f1, and Xcode
- [ ] Decide on Apple Developer Program membership (needed for TestFlight)
- [ ] Check that the current ARCore Extensions release supports AR Foundation 6.6 on iOS
- [ ] Find out whether the test iPhone and iPad have LiDAR
- [ ] Check Geospatial (Street View) coverage where the app will be demonstrated

## Native app phases

From the plan. Each ends with something that can be shown.

- [ ] **1. Skeleton on a phone**: signing, an empty AR scene on the iPhone, positioning interface with
      GPS+compass and simulated sources. *Done when a marker shows at a typed-in location.*
- [ ] **2. Core logic**: port `hub`, `nearby`, `sources`, `events`, `view`, `shapes`, `smoothing`,
      `calibration` and the designer `rules`/`deck` to plain C# with their tests as edit-mode tests
- [ ] **3. World Lens parity with web**, using ARKit motion tracking
- [ ] **4. Precise positioning** with the ARCore Geospatial API (needs a Google Cloud project with the
      ARCore API enabled)
- [ ] **5. Occlusion** from Geospatial building shapes, and device depth where available
- [ ] **6. Distribution and demo**: TestFlight from a GitHub Action, recorded-walk replay for indoor demos
- [ ] **7. Community Designer** on the iPad with ARKit image tracking (needs the missing art, below)

## Unity project housekeeping

- [ ] Recover or replace the 39 missing asset references: card reference image library, 3D models,
      materials, audio, TextMesh Pro font (`PopupBookAR ▸ Validate Scenes and Prefabs` lists them)
- [ ] Decide what to keep of the old scripts (`LoadData.cs`, `UIController.cs`, …) once the port begins

## Later

Out of scope for now, but wanted eventually.

- [ ] ArcGIS sign-in, and syncing sources and favourites across devices
- [ ] Submit Community Designer layouts to a Hub site (today **Save design** downloads JSON)
- [ ] Android builds of the native app, once there is a device to test on
- [ ] Snap a marker to the real object it marks (e.g. the nearest tree trunk)
- [ ] Hide markers behind real buildings in the web lens (needs depth sensing)
