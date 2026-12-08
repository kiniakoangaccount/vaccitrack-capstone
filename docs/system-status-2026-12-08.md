# VacciTrack System Status

Report date: December 8, 2026

## Summary

The repository is currently synchronized with `origin/master`. The latest pushed commit is `f669ff2`, titled "fix: resolve lint and image warnings".

The production build and lint validation pass. One map reliability change is currently uncommitted.

## What changed

### Coverage map

- Added Purok summary, Animals, and 2.5D map views.
- Added a ranked purok priority panel based on never-vaccinated and expired animals.
- Added consistent status colors for current, due soon, expired, and never-vaccinated animals.
- Added map search and filtering.
- Added Leaflet fallback handling for the standard basemap.
- Changed the 2.5D basemap to OpenFreeMap using a MapLibre GL style.

### 2.5D visualization

- Installed MapLibre GL JS and deck.gl.
- Added deck.gl column layers for never-vaccinated animals.
- Added deck.gl column layers for expired animals.
- Added green scatter markers for protected puroks.
- Added ranked-list zooming for the 2.5D map.

### Code quality

- Replaced the controlled search synchronization effect that triggered React lint errors.
- Replaced the theme initialization effect that triggered React lint errors.
- Replaced raw profile `<img>` elements with Next.js `Image` components.
- Added Next.js image hostname configuration for Supabase signed URLs.

### Repository integration

- Integrated remote master restructuring with the coverage-map commit.
- Reapplied the feature to the reorganized `_components/maps/LeafletMap.tsx` path.
- Pushed the integrated result to `origin/master`.

## What needs to be changed

### Map loading

- Commit and push the remaining basemap fallback change in `src/app/_components/maps/LeafletMap.tsx`.
- Verify tile loading over HTTP and HTTPS on the deployed environment.
- Add visible error feedback if both the primary and fallback basemaps fail.
- Recheck map sizing after navigation, mobile browser address-bar changes, and tab resizing.
- Add an explicit loading state for MapLibre and deck.gl initialization.

### 2.5D map

- Verify that deck.gl columns remain aligned with MapLibre after pitch, bearing, and zoom changes.
- Confirm that column heights and positions use the same units and scale as the database counts.
- Verify that selected filters update the 2.5D columns and ranked list together.
- Add click or hover details for 2.5D columns.
- Decide whether 2.5D should remain optional or become the default.

### Status and filter consistency

- Standardize status names across the database, API, Leaflet, and 2.5D views.
- Keep internal statuses separate from display labels:
  - Vaccinated or Current
  - Due soon
  - Overdue or Expired
  - Unvaccinated or Never vaccinated
- Replace the remaining no-state heat and cluster variables with an intentional view implementation or remove unused legacy code.

### Runtime and browser validation

- Test the authenticated workspace, because the local browser sessions stopped at "Preparing your workspace" rather than showing the map.
- Test with real Supabase records in desktop and mobile sizes.
- Test portrait and landscape modes.
- Verify that animal markers, approximate-location pins, and ranked purok entries use the same record set.
- Check browser console errors for MapLibre WebGL, tile requests, and deck.gl.

## System status

| Area | Status |
|---|---|
| Git branch | Clean except for one uncommitted map fallback change |
| Remote synchronization | `master` matches `origin/master` |
| Latest pushed commit | `f669ff2 fix: resolve lint and image warnings` |
| Production build | Passing |
| ESLint | Passing |
| Leaflet basemap fallback | Implemented but uncommitted |
| OpenFreeMap 2.5D style | Implemented but uncommitted |
| Browser visual validation | Not complete because the shared local pages remained on the workspace-loading state |
| Mobile validation | Not complete |
| 2.5D runtime validation | Not complete with real browser WebGL and tile loading |

## Map provider suggestions

### Recommended: OpenFreeMap

OpenFreeMap is the best no-key default for this project.

Benefits:

- No API key or registration for the public instance.
- MapLibre vector style support.
- Data from OpenStreetMap.
- Compatible with MapLibre GL JS and 2.5D deck.gl rendering.
- No account or usage-secret configuration to add to the frontend.

Use for:

- 2.5D coverage visualization.
- Development and public deployments.
- Maps that need panning, pitching, and vector labels.

Operational concern:

- Public services can change or have availability limits. Keep a fallback provider or self-host later for mission-critical use.

### Recommended fallback: CARTO basemaps

CARTO is suitable for a fallback Leaflet tile provider.

Benefits:

- Clean basemaps.
- CDN delivery.
- Compatible with Leaflet.
- No key for standard public basemap tiles.

Operational concern:

- Review the current public usage terms and avoid assuming an unrestricted production SLA.

### Alternative: MapTiler

MapTiler provides polished MapLibre styles and has a free tier.

Benefits:

- Strong basemap customization.
- Vector maps and terrain options.
- Good MapLibre and deck.gl compatibility.

Requirements:

- API key.
- Usage quota and hosted-service configuration.
- Environment variables for local and deployed environments.

### Alternative: Stadia Maps

Stadia Maps offers MapLibre-compatible basemaps and a free development tier.

Benefits:

- Good visual styles.
- Vector basemaps.
- Simple SDK integration.

Requirements:

- API key and domain or usage configuration.
- Quota tracking.

### Alternative: OpenStreetMap direct tiles

OpenStreetMap remains useful as the primary data source or for an educational application.

Benefits:

- Free community map tiles.
- Direct Leaflet support.
- Familiar and widely used.

Requirements:

- Follow the tile usage policy.
- Send a meaningful user-agent or referer.
- Do not use public tiles for heavy production traffic.

## Recommended implementation path

1. Commit and push the basemap fallback change.
2. Keep Leaflet for coordinate picking and familiar marker interactions.
3. Use OpenFreeMap MapLibre GL JS for the 2.5D view.
4. Keep deck.gl as the column-layer renderer.
5. Add a basemap status indicator that reports tile or style loading failures.
6. Run authenticated desktop and mobile browser tests.
7. Add a MapLibre/OpenFreeMap health check and replace public tile URLs with a configured environment variable if deployment traffic grows.

## Implementation references

- Map component: `src/app/_components/maps/LeafletMap.tsx`
- Map and layout styles: `src/app/globals.css`
- Purok and coordinate definitions: `src/lib/map-data.ts`
- Purok and coordinate resolution: `src/lib/map-position.ts`
- Package dependencies: `package.json`
