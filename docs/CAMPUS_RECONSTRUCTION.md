> **SUPERSEDED (v0.35.0):** this document describes the obsolete 0.3.1 hand-digitized 14-road campus. Current geometry is real Overture/OSM data at 1 unit = 1 m; see `FORENSIC-CAMPUS-ANALYSIS-v0.35.0.md` and README. `campus-roads.csv` is likewise a 0.3.1 artifact.

# Trine Angola Campus Reconstruction — Build 0.3.1

## What changed in 0.3.1

This pass uses the user's north-up Google satellite screenshots as the geometric reference, with the official Trine interactive map (`https://map.trine.edu/`) as a naming and campus-context reference. Trine's published 2022 campus map supplies the 48-number location key. The live interactive map is not exposed as a downloadable GIS footprint dataset in this workflow, so the geometry remains manual digitization rather than surveyed coordinates.

- All 48 numbered entries from Trine's published campus-map key are represented.
- 39 structures are modeled as building or residence-cluster geometry; fields, golf, tennis, skywalk and other campus destinations are represented as separate map features.
- The 14 road segments were shortened and repositioned against the satellite reference to avoid running through modeled building footprints.
- The player model is 1.95 m tall in world units. Building footprints and heights use the same world scale; doors, windows, collision padding and movement speeds have been adjusted around that scale.
- The camera supports vertical look control; the minimap uses the same world positions and footprints as the 3D world.
- The validator now checks building/building overlaps, road/building intersections, player scale and the player/delivery spawn locations.

## Coordinate reference

The full-campus screenshot supplied in the conversation is 2047 × 1145 pixels. The current transform is:

- World X = (pixel X − 1023.5) × 0.30
- World Z = (pixel Y − 572.5) × 0.30
- North is toward smaller image Y / smaller world Z; east is toward larger image X / larger world X.
- The resulting world extent is approximately 614.1 × 343.5 m.
- Player reference height = 1.95 m.

`src/game/config.js` stores each campus location's source pixel center and approximate roof footprint in `referencePixels`, together with the derived world-space center and dimensions. This makes future alignment corrections straightforward. The companion `docs/campus-locations.csv` contains the same 48 records; `docs/campus-roads.csv` records the 14 road segments.

## Spatial checks

Run:

```bash
npm run validate:campus
```

The validation currently confirms 48 unique map locations, 39 structure footprints, no pairwise building-footprint overlaps, no road/building footprint intersections, a 1.95 m player reference height and clear player-start/delivery positions.

## Accuracy limits

The positions, roof edges, road edges and building heights are hand-digitized visual estimates from the user's supplied screenshots and Trine's published material. They are not survey measurements or a GIS/CAD export. The models are procedural low-poly masses, not detailed architectural reproductions. Combined map entries (for example Cameron / Platt Hall and Conrad / Alwood Hall) are currently shown as grouped residence clusters. Some facilities may have changed since the 2022 campus-map key; verify the current name and location in Trine's interactive map before finalizing the art pass.

The 0.30 m-per-pixel transform is a project scale assumption calibrated to the visible campus extent, not a georeferenced ground-sampling-distance measurement. The next in-game review should compare an overhead screenshot against the current interactive map and confirm the player's apparent height beside known doors and building facades.

## Reference materials

- Trine University interactive campus map: https://map.trine.edu/
- Trine 2022 campus map and 48-location key: https://www.trine.edu/campus-life/images/2022-campus-map.pdf
- Trine campus page: https://www.trine.edu/about/campus/index.aspx
- Trine virtual campus tour: https://trine.edu/admission-aid/visit/virtual.aspx
- User-provided Google Maps satellite screenshots: used as manual geometry references only; no map imagery is bundled as an in-game texture.

