# Trip Reel

Turn a year of trips into a globe animation video, inspired by mult.dev. Add your flights and drives. The app then flies a plane along realistic flight paths, or drives a car along the road, across a 3D globe. Trips play back to back, with date and place captions and a running distance count. Flights climb out, hold a steady cruising altitude and descend to land. You can save the result as an MP4.

## Install on your phone
1. Copy `TripReel.apk` to your Android phone (Android 10 or newer).
2. Open it. If asked, allow installing apps from that source.
3. Saved videos go to **Movies/Trip Reel** in your gallery.

## Using it
- **Add trip**: type an airport code (`JFK`) or a city (`Lisbon`), then pick a suggestion. Everything works offline: the app carries every airport plus every town of about 1,000 people or more (GeoNames). Add a state or country after a comma to pick the right one (`Portland, OR`, `Paris, TX`). Common other spellings work too (`München`, `Cologne`, `Lisboa`). You can also give a trip its own name (for example "Ski week"), which replaces the automatic one (Quick Hop, Big Flight, Road Trip and so on) in the video.
- **Paste**: add one trip per line, for example `2026-03-20, LHR, CDG` or `2026-02-03 New York -> Boston car`.
- **Lists**: save the trips on screen under a name (for example "Europe summer") and switch between saved lists. Lists are kept on the phone. **Export** writes the list on screen to `Downloads/Trip Reel/<name>.json`, and **Import** opens such a file (from Downloads, Drive, a chat app and so on) as a new saved list. Exported files leave out road routes, which are worked out again on the phone.
- **⚙ Settings**: choose the globe style (Midnight, Atlas, Neon or Desert), the route color, terrain (**Colorful** natural colors, **Shaded** relief in the style's colors, or **Flat**), the camera (**Tilted** or **Top-down**), the format (9:16, 1:1 or 16:9), the speed, km or miles, and 720p or 1080p.
- **Create reel**: preview and scrub through the animation, then tap **Save video**.

Drives follow the major roads and highways, worked out on the phone by a small route finder (`js/roads.js`) over Natural Earth's 1:10m road map (`data/roads.json`). The map has only the main roads, so the first and last few kilometers to a town are drawn straight, and a place with no road link (an island without a ferry on the map, say) gets a smooth line instead.

## Project layout
- `app/src/main/assets/www/` is the whole app (HTML, CSS and JS). It runs in any browser too: serve the folder and open `index.html`.
  - `js/render.js` is the globe animation engine. It draws each frame from the time alone, so preview and export match.
  - `js/export.js` encodes the video frame by frame to H.264 MP4 using WebCodecs and mp4-muxer.
  - `js/places.js` handles airport and city search and road routing.
  - `data/` holds the world map at three levels of detail (Natural Earth 1:110m, 1:50m and 1:10m; the 1:10m is pre-cut into tiles by `tools/build-hi-tiles.js`), plus lakes, rivers and state/province lines (from sane-topojson) the OpenFlights airport list, the GeoNames town list (`data/places.json`, built by `tools/build-places.py`) and the road network (`data/roads.json`, built by `tools/build-roads.py`; each script describes its inputs at the top). `data/relief/` holds the terrain images that the WebGL shader in `render.js` drapes over the globe: color land and ocean textures (built from Natural Earth II by `tools/build-color-terrain.py`), plus shaded relief and elevation. `fonts/` and `css/fonts.css` hold the font pairs offered in settings. `licenses/` holds the full license texts shown in the app's Credits & licenses screen (settings → Credits & licenses, listed in `js/credits.js`); add an entry there when bundling anything new.
- `app/src/main/java/.../MainActivity.kt` is the Android shell. It hosts the app in a WebView and saves videos to the gallery.

## Rebuild
Requires the Android SDK (platform 35) and JDK 17+:
```
./gradlew assembleRelease
```
The APK is written to `app/build/outputs/apk/release/app-release.apk`. It's signed with a debug key, which is fine for personal sideloading.

Map data, color terrain (Natural Earth II) and shaded relief: Natural Earth (public domain). Elevation image: three-globe (MIT, from NASA data). Roads for driving routes: Natural Earth (public domain). Airports: OpenFlights (ODbL). Towns and cities: GeoNames (CC BY 4.0). Fonts (SIL Open Font License, bundled in `www/fonts` by `tools/build-fonts.py` from the @fontsource packages): Playfair Display, Source Sans 3, Fredoka, Nunito, Bebas Neue, Work Sans, Montserrat, Inter, Space Grotesk, Space Mono.
