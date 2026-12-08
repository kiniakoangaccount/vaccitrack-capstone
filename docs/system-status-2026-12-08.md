# VacciTrack System Status

Report date: December 8, 2026

## Summary

The repository was synchronized with `origin/master` at `e8f2d59` before the current working-tree changes.

The production build and lint validation pass. The current working tree removes the 2.5D map and its MapLibre/deck.gl dependencies.

## What changed

### Coverage map

- Added Purok summary and Animals map views.
- Added a ranked purok priority panel based on never-vaccinated and expired animals.
- Added consistent status colors for current, due soon, expired, and never-vaccinated animals.
- Added map search and filtering.
- Added Leaflet fallback handling for the standard basemap.
- Added visible loading and failure feedback for Leaflet tile loading.
- Delayed Leaflet provider fallback until primary tiles have had time to load, avoiding provider switches on a single transient tile error.
- Scaled animal and cluster icons with map zoom while keeping them within readable size bounds.
- Corrected the purok never-vaccinated count to use the canonical vaccination status.
- Removed the disabled heatmap implementation and restored marker clustering with click-to-expand and spiderfying at maximum zoom.
- Removed the 2.5D view and its MapLibre/deck.gl implementation and dependencies.

### Code quality

- Replaced the controlled search synchronization effect that triggered React lint errors.
- Replaced the theme initialization effect that triggered React lint errors.
- Replaced raw profile `<img>` elements with Next.js `Image` components.
- Added Next.js image hostname configuration for Supabase signed URLs.
- Shared the canonical `AnimalStatus` type with workspace and map data.

### Repository integration

- Integrated remote master restructuring with the coverage-map commit.
- Reapplied the feature to the reorganized `_components/maps/LeafletMap.tsx` path.
- Pushed the integrated result to `origin/master`.

## What needs to be changed

### Map loading

- Verify primary and fallback tile loading over HTTP and HTTPS on the deployed environment.
- Confirm visible error feedback when both the primary and fallback basemaps fail.
- Recheck map sizing after navigation, mobile browser address-bar changes, and tab resizing.

### Status and filter consistency

- Confirm status handling across database records, API results, and Leaflet views.
- Keep canonical statuses separate from display labels:
  - Vaccinated or Current
  - Due soon
  - Overdue or Expired
  - Unvaccinated or Never vaccinated

### Runtime and browser validation

- Test the authenticated workspace, because the local browser sessions stopped at "Preparing your workspace" rather than showing the map.
- Test with real Supabase records in desktop and mobile sizes.
- Test portrait and landscape modes.
- Verify that animal markers, approximate-location pins, and ranked purok entries use the same record set.
- Check browser console errors for tile requests.

## System status

| Area | Status |
|---|---|
| Git branch | `master`; 2.5D removal is uncommitted |
| Remote synchronization | `master` was synchronized at `e8f2d59` before current changes |
| Latest pushed commit | `e8f2d59 fix: stabilize coverage map loading and interactions` |
| Production build | Passing |
| ESLint | Passing |
| Leaflet basemap fallback | Committed; visible loading and failure feedback added in working tree |
| Map views | Purok summary and Animals; 2.5D removed in working tree |
| Status model and marker interaction | Canonical status type shared; clustering enabled; heatmap removed |
| Browser visual validation | Not complete because the shared local pages remained on the workspace-loading state |
| Mobile validation | Not complete |

## Map provider

CARTO is the Leaflet fallback basemap provider.

CARTO is suitable for a fallback Leaflet tile provider.

Benefits:

- Clean basemaps.
- CDN delivery.
- Compatible with Leaflet.
- No key for standard public basemap tiles.

Operational concern:

- Review the current public usage terms and avoid assuming an unrestricted production SLA.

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

1. Keep Leaflet for coordinate picking and animal marker interactions.
2. Run authenticated desktop and mobile browser validation with real Supabase records.
3. Monitor public tile usage and move to a configured or self-hosted provider if deployment traffic grows.

## Implementation references

- Map component: `src/app/_components/maps/LeafletMap.tsx`
- Map and layout styles: `src/app/globals.css`
- Purok and coordinate definitions: `src/lib/map-data.ts`
- Purok and coordinate resolution: `src/lib/map-position.ts`
- Package dependencies: `package.json`
