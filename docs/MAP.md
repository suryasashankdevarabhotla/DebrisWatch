# Earth map

Use **••• → Map & places**. With the search field empty, select India, Andhra Pradesh, Kakinada District or Kakinada City. Each opens a different scale. Type Peddapuram to explore a nearby town or enter decimal latitude and longitude, for example `16.97, 82.23`. Use the district or state shown under a name to tell similar results apart. Search supports prefixes and up to 25 matches. Try an alternate English spelling when a local name is missing.

Scroll or pinch to zoom. Drag to explore. At local scales the magnifier reopens search, plus and minus change the scale and the globe returns to orbit. Use the place chip to clear the pin without moving the camera. Returning to whole Earth clears the place and switches to Auto. Satellite filters remain in effect.

## Choose a view

- **Auto** starts on the 3D Earth. Below a camera height of about 610 km it requests street imagery. This is a display setting and has no effect on satellite altitude.
- **Globe** keeps the Earth texture and local geographic layers. Its image has limited resolution. Zooming closer cannot reveal individual buildings in this view.
- **Streets** asks for OpenStreetMap tiles at every scale. Roads, towns, villages, buildings and landmarks appear where mapped. It needs a network connection. Search is local and does not offer address autocomplete or routing.

The two switches control additional DebrisWatch labels and borders. Country lines are gold, state lines pale blue, and Indian district lines pink and dashed. These outlines fade out at street level. The labels and roads printed in online map tiles stay visible. Use Globe and turn off both switches for a clean Earth.

## Coverage and offline use

Worldwide country and first-level administrative coverage varies by source. The extra district outlines cover India using a December 2023 release. Local changes after that release may be missing. Other countries use details available on the street map at the selected scale. The lines are simplified for display. Check local authorities for current legal boundaries, especially around disputed areas. Locality points do not represent village boundaries.

The local search index includes 779,456 GeoNames populated-place records plus a smaller index of regions and major cities. It prioritizes English transliterations and includes a more detailed set for India. Identical names can refer to different locations. The smaller settlements in India can also appear on the offline globe. The amount of detail depends on zoom, screen size and available records.

The production build includes geographic datasets and a service worker. Let its first load finish before going offline. If the street service fails, the globe and local search remain available. Choose Retry in Map & places after reconnecting. Do not expect offline street imagery. An online map request sends the requested tile coordinates to the map service. Use Globe to stay on local imagery.

## Deployment

Serve the build at the web root, including /atlas/ and /cesium/. Serve the .bin files as raw binary bytes. The client inflates these gzip files using DecompressionStream in current browsers. Avoid setting Content-Encoding gzip for the original .bin bytes. Run the frontend production build after changing source so the service-worker asset list is refreshed.

The street layer is designed for low-volume interactive use. Retain visible attribution, ordinary browser caching and a valid referrer. Before public deployment review the [tile service policy](https://operations.osmfoundation.org/policies/tiles/) and configure a suitable provider or your own tiles in frontend/src/components/EarthMap.tsx for sustained traffic. Keep street tiles out of offline bundles. See [credits](ATTRIBUTION.md).
