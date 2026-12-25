# Almasi 3D Design

Open `/3d-design`. The main navigation and the homepage's "The Building" section link to it.

## What it shows

One building, drawn twice from one description:

| View | Where | What draws it |
| --- | --- | --- |
| The 3D Design page | `/3d-design` | `components/digital-twin/engine/Engine.ts`: sky, site, the building, a furnished tour of every residence |
| The 3D model tab | Homepage "The Building", and `/residences` → 3D building | `components/explore/Building3D.tsx`: the same building, lit for dusk, with every residence tinted by its status |

Both call the same `Building` class (`components/digital-twin/engine/building.ts`), which draws what
`lib/building-model.ts` describes. Change the building there and both views change.

## Where the design comes from

`real-estate-design/ALMASI RESIDENCES update.pdf` — eight sheets: basement and ground site plans, then the
basement, ground, first, typical second-to-third, fourth and roof plan layouts.

`lib/building-model.ts` enters the plans as they are dimensioned: `u` metres east of grid line A, `v` metres
north of grid line 1 (the street side). `planRect` in `@avida/types` turns those into the model's own grid (x east,
z south toward the street, origin in the middle of the building).

| From the plans | In the model |
| --- | --- |
| Footprint about 28 m × 33.5 m on a 5 × 6 column grid | `FOOTPRINT`, each level's `plate` |
| Lift and stair core; atrium void under a glass skylight | `CORE`, `ATRIUM`, `GALLERY`, `ROOF_PLAN.skylight` |
| Every outside wall and its windows, by position and width (the window schedule) | each level's `walls` and their `openings` |
| Balconies: 1.8–2.1 m to the street, 1.5 m to the north, 1.4 m to the east, inset on the west | each level's `balconies`, and `recess` on a west opening |
| Fin screens on the west face and by the south-east kitchens | each level's `screens` |
| Ground floor: reception under a curved canopy, co-working, residents' meeting room, pool terrace, lap pool | `PARTS`, `POOL`, `CANOPY` |
| Basement: 14 parking bays, staff rooms, sauna and massage, gym | `parkingBays`, `PARTS` |
| Roof: slab and parapet, stair overrun, skylight | `ROOF_PLAN` |
| Plot, access drive down the east side, 4 m road reserve, 11.4 m road | `PLOT`, `DRIVE`, `STREET` in `engine/landscape.ts` |

### What the plans do not hold

The PDF has no elevations and no sections. These are the model's own, and should be replaced when the
architect supplies them:

- **Storey height** — `FLOOR_H` (3.4 m). Window heads are drawn at the full storey; the schedule gives 3.0 m.
- **Facade finishes and colour** — white plaster, walnut panels, glass balustrades and the rounded frames on the
  street face follow the supplied exterior render (`public/media/twin/exterior.png`), not a drawing.
- **The name on the roof, the pergola over the east penthouse terrace, planting and furniture** — illustrative.
- **Furniture, fabrics and finishes** — the plans place beds, sofas, kitchens and bathrooms, and the tours follow
  them; what they look like is the model's own.
- **The opened floor** — seen from outside, a lifted floor still shows a generic furnished layout inside each
  home's real outline. The rooms the plans draw are in the tours.

### Residences and the plans

Each floor's volumes are lettered clockwise from the front-left corner, as the floor view shows them: up the
west side from the street, across the north, down the east side, so the labels read A, B, C… in that order.
`packages/types/src/building.ts` declares them and `site.test.ts` holds them to that order. A residence takes
the volume of its letter; the admin can pin any residence to another volume (`modelSlot`) and is offered exactly
these:

| Floors | Volume, in order |
| --- | --- |
| Ground | A west 1-bed (70 m²) · B north-west (122 m²) · C north-east (134 m²) · D east 1-bed (81 m²) |
| 1–3 | A south-west (140 m²) · B west (70 m²) · C north-west (122 m²) · D north-east (134 m²) · E east, north of centre (81 m²) · F east, south of centre (71 m²) · G south-east (130 m²) |
| 4 | PH-A west and south (376 m²) · PH-B north-east (224 m²) · PH-C south-east (174 m²) |

Production's ground floor is coded B–E, so those four are pinned B→A, C→B, D→C, E→D
(`docs/ops/3d-left-to-right.sql`).

The areas in brackets are the plans'. The inventory's own areas differ by a few square metres in places, and
the plans draw fourteen basement bays against twenty-eight residences; both are questions for the sales team,
not something the model settles.

## The engine

Procedural three.js: no model file is downloaded. Geometry is merged into one mesh per material per level, so
a floor can lift away and fade on its own.

- **Light** — photographed skies by day and at sunset, a painted one at night (`engine/atmosphere.ts`), a sun with
  PCF shadows, ACES tone mapping, environment reflections from the same sky, and bloom. Day, sunset and night
  cross-fade over about two seconds; each hour's colours are one entry in `PRESETS`. The tours keep their own,
  steadier light in `INDOORS`.
- **The still outdoors** — while the camera moves the scene draws live. Once it rests, `engine/accumulate.ts`
  averages 72 drawings, each with the sun, the sky's light and the pixel grid shifted a little, which gives soft
  shadows, contact shade and clean edges. Any touch returns to the live picture.
- **Windows** — `engine/rooms.ts` draws a furnished, lit room behind each pane in the shader, with true depth as
  the view moves and no geometry.
- **The road** — `engine/reflection.ts` mirrors the building in the wet asphalt.
- **Planting** — trees, palms, shrubs and hedges are cards of photographed leaves (`engine/geometry.ts`). Trees are
  kept out of the opening view (`inView` in `engine/landscape.ts`).
- **The city** — `engine/city.ts` sets the plot in a street grid of offices, shops, a hotel and an embassy, with the hills
  built up behind. All the buildings are one draw call: the shader lays out storeys, glass and lit rooms from metres
  along the wall. Any building between the visitor and the residence sinks out of the way, except seen from indoors.
- **Camera** — an opening fly-in to the street view of the brochure render, a damped orbit that carries on after a
  drag and settles, eased flights between places and floors. It does not drift on its own, so the still can
  develop. `prefers-reduced-motion` makes every move immediate.
- **Quality** — `high` or `lite`, chosen from the device (`detect()` in `DigitalTwin.tsx`); integrated GPUs start
  on `lite`. While frames stay slow the engine steps down: ambient occlusion, then resolution, then shadow
  detail, then bloom. Low resolution shows only in motion; the still is drawn at the screen's own. Pixel ratio never exceeds 1.75. `?quality=lite` or `?quality=high` forces one.
- **Loading** — the engine is a dynamic import. Until it is ready the stage shows `public/media/twin/poster.jpg`,
  a still of this model, under the progress mark; the stage has a fixed height, so nothing shifts.
- **Leaving** — geometry, materials, textures and the renderer are disposed when the page unmounts.

Two sets of pictures are stills of this model and go stale when the building or the light changes:
`public/media/twin/poster.jpg` (the opening view, 1600 × 900) and `public/media/twin/places/*.jpg` (one per
destination in the dock, 480 × 320). To refresh them, open `/3d-design?quality=high`, hide the interface, visit
each place and save the frame.

### Photographs

`public/media/twin/textures/*.webp`, about 1.6 MB, all from CC0 (public domain) sources, resized and regraded:

| Files | Source |
| --- | --- |
| `sky-sunset`, `sky-day` | Poly Haven: `kloppenheim_06_puresky`, `kloofendal_48d_partly_cloudy_puresky` |
| `asphalt`, `paving`, `plaster-normal` | Poly Haven: `asphalt_pit_lane`, `concrete_pavement`, `painted_plaster_wall` |
| `foliage`, `bloom`, `leaf`, `grass`, `bark` | ambientCG: `LeafSet024`, `LeafSet022`, `LeafSet004`, `Grass004`, `Bark012` |
| `frond` | Drawn for this page |

The facade's finishes follow `public/media/twin/exterior.png`, except its rounded balcony frames: every front
balcony is a plain slab with a glass rail, at the owner's request. The city around,
its businesses, the hills and the cars are illustrative, not a survey of Kimihurura. Three things stand in their true
direction, brought closer: the embassy to the north, the Convention Centre's dome to the east, downtown to the west.
Neighbours on the north and west are kept low so the homes keep their outlook.

`public/models/almasi/*.glb` and `blender/` belong to an earlier version of this page and are not loaded.
A residence can still be given its own GLB interior: set `model` on its scene in `lib/digital-twin.ts`.

## The page

`DigitalTwin.tsx` and `DigitalTwin.module.css`. The page wears the site's Blue theme whatever the admin chose
for the rest of the site: `<main data-theme="blue">` around a `data-ground="night"` element, so every colour in
the stylesheet is one of that ground's tokens from `styles/themes.css`, or a `color-mix` of them. To have the
page follow the admin's theme instead, remove `data-theme="blue"` from `<main>`. Below 768 px the site's
phone dress (`styles/mobile.css`) applies here as everywhere.

The stage is composed like a film frame: the title names where the visitor stands, the edges darken so type
and controls sit on the scene without panels of their own, and the dock is a strip of stills, one for each
place to go. The residence list starts closed so the building is first seen whole, and opens when a floor is
chosen. A selected residence shows under a still of its own living room (`public/media/twin/homes`).
The opening is the one authored moment: the scene develops out of the poster, the title settles, then the
controls arrive in turn; `prefers-reduced-motion` removes all of it.

Deep links: `?residence=e2` opens onto that home; `&tour=1` walks straight in.

## The tours

Every residence opens onto its own home: its rooms, walls, doors, windows and balconies, traced from its floor's
sheet of the PDF, on its own level and in its own place in the building.

| File | Holds |
| --- | --- |
| `lib/residence-plans.ts` | The ten homes (and the first-floor variant of G), in plan metres `u`, `v`; which volume opens onto which; each home's fabrics and timber |
| `lib/residence-views.json` | Where the camera stands in each room. Generated: run `npx tsx scripts/bake-tour-views.ts` in `apps/web` after any change to a plan |
| `lib/tour-nav.ts` | What a visitor can walk through, and the way from room to room through the doors |
| `lib/tour-walk.ts` | How a visitor walks: pace, turning, glances, the look round on arrival, and where a click leads |
| `engine/lamplight.ts` | The light of a home's lamps, measured once on a grid that its materials read |
| `engine/outlook.ts`, `engine/live.ts` | The view from the windows as a backdrop, and the lean drawing path used on the move |
| `engine/residence.ts` | Floors, walls, glazing, ceilings and balustrades of a home |
| `engine/plan-interior.ts` | Its furniture, kitchens, bathrooms, curtains and lamps, one model per kind of `PlanItem` |

Homes repeat up the building as the plans do: B1, B2 and B3 are one plan on three floors, each with its own
outlook. The show home (`PENTHOUSE` in `lib/digital-twin.ts`, furnished in `engine/penthouse.ts`) is the reference
penthouse of the renders, not the plan of any residence; it opens only when no residence is chosen.

PH-A's sheet also draws a staff suite entered from the common gallery. It has no door to the home, so the tour
leaves it out.

- **Walking** — a click on the floor, a piece of furniture, a wall or through an open door walks the visitor there,
  found through the doors, at 1.15 to 1.75 m a second. They turn before setting off, look to where the path opens,
  glance at the furniture they pass and look a new room over on arrival. Dragging turns the head without stopping
  the walk; another click changes its course; the walking keys take over. A ring on the floor shows where a click
  leads. Reduced motion goes straight there.
- **Guided tour** — walks through every room in turn, looks it over and stands `DWELL` seconds more; any touch takes over.
- **Speed** — indoors the lamps are not real lights but one look-up in a grid (walls shade it), the city is drawn
  once per home and hour into a cube, shadows are drawn only when something changes, and furniture is meshed by
  room so what is behind the visitor is skipped. Add a lamp by pushing to `lights` as before.
- **Resolution** — on the move `walkRatio` follows what the device can keep smooth (0.7 to 1.75 pixels per screen
  pixel), sharpened. At rest indoors it is
  redrawn once at 1.5 to 2 pixels per screen pixel, with ambient occlusion on any device with a mouse, and held
  until something changes.
- **Timber** — five floors (`floorTexture`), each with joinery in the tone that sets it off. A home opens in its
  own; the visitor can change it.

The stills on the residence cards go stale with the plans: `node scripts/render-home-stills.cjs` in `apps/web`
renders them again.

## Verification

```bash
pnpm --filter @avida/types build
pnpm --filter @avida/web typecheck
pnpm --filter @avida/web test                 # tests/building-model.test.ts, tests/digital-twin.test.ts
node scripts/verify-digital-twin.cjs          # needs the web server and the API running
```

`tests/building-model.test.ts` holds the model to the plans' outline: every residence stands on its floor
plate, inside the footprint and clear of the atrium and its neighbours; every window sits inside its wall.

The browser check loads the page, changes the hour, orbits, visits each place, opens a floor, selects a
residence, tours it (rooms, the sharpened still, the guided tour, walk, dollhouse), checks 375 px for sideways scroll and checks the no-WebGL fallback. It prints the
frame rate it saw and writes screenshots to `test-results/digital-twin/`. `E2E_WEB_URL` points it at another
server; `E2E_CHANNEL=chrome` uses the installed Chrome instead of Playwright's Chromium. It does not submit an
enquiry.

First-party analytics receive `tour_started`, `residence_viewed`, `floor_plan_viewed` and `filter_applied`.
Other interactions emit `window` CustomEvents named `almasi:3d` with `{ action, … }`.
