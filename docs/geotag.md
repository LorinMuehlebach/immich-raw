# Geotagging

Photos from a camera without GPS get their positions from a track: a GPX file from a phone app, a
watch or a bike computer, a KML file (also Google's location history), or a TCX file (Garmin).

1. Select the photos in Immich and click **Geotag with immich-raw** (the pin) in the selection bar.
   It opens the geotag page for them.
2. **Add tracks…**: one or more track files. They are read in the browser and stay in that tab;
   only the positions go to Immich.
3. Check the settings, then **Write … positions to Immich**.

The page shows how many photos get a position, a sketch of the track with the photos on it (blue:
a new position), and a list with each photo's position (a link to OpenStreetMap).

## Settings

- **Camera clock:** a track runs on UTC, a camera on its own clock. Most cameras write the time zone
  they were set to, and Immich keeps it; photos without one use the zone chosen next to it (at
  first the zone most of the photos name, else the browser's own). **Set to one time zone for all
  photos** ignores the zones the photos name, for a camera set to the wrong one.
- **Clock was off by:** added to every capture time, as h:mm:ss. A camera whose clock was two
  minutes slow: `+0:02:00`. A photo of a clock, or of the phone that recorded the track, tells by
  how much.
- **Farthest from the track:** photos are placed between the two track points around their capture
  time. When those are further apart than this (the phone lost its signal, or the app paused), a
  photo takes the nearest point if it is within this time, else it gets no position.
- **Replace positions the photos already have:** off, photos with a position keep it.

When no photo is on the track, the page shows the time span of the photos and of the track (both
in UTC): a difference of whole hours means a wrong time zone.

Immich looks up the place names (city, country) for the new positions itself.
